package io.deepseekharness.mobile.runtime

import android.content.Context
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import io.deepseekharness.mobile.AppAuthenticationState
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticLevel
import java.io.File
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.URL
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

data class HarnessAccess(
    val url: String,
    val username: String,
    val password: String,
    val browserToken: String? = null,
    /** 标记正在运行的客户端，避免页面打开时重新读取已经切换的默认版本。 */
    val independentFrontend: Boolean = false,
) {
    override fun toString(): String = "HarnessAccess(url=<redacted>, username=$username, password=<redacted>)"

    companion object {
        const val USERNAME = "dsh-mobile"
        const val REALM = "DeepSeek Harness Mobile"
    }
}

/**
 * 应用进程被系统回收时，PRoot→node Harness 子进程不会随之退出，会残留并
 * 继续占用本机端口，导致下次启动报 HARNESS_PORT_IN_USE。启动前依据持久化
 * pid 文件及完整环境标记识别残留进程：根进程还需匹配受信任运行器路径，
 * 所有信号发送前均校验 /proc 启动时间，防止 pid 复用误杀无关进程。
 */
internal object HarnessResidual {
    /** 解析持久化的 pid 记录；非法内容与 pid 1（init）一律视为无记录。 */
    fun parsePid(content: String): Int? = content.trim().toIntOrNull()?.takeIf { it > 1 }

    /** 进程 cmdline（NUL 分隔）的首段必须与受信任运行器路径完全一致。 */
    fun isProotProcess(cmdline: String, runnerPath: String): Boolean {
        val executable = cmdline.split('\u0000').firstOrNull() ?: return false
        return executable.isNotEmpty() && executable == runnerPath
    }

    /** 环境变量按 NUL 分隔后的完整条目匹配，避免路径前缀误认其他进程。 */
    fun hasEnvironmentEntry(environment: String, name: String, value: String): Boolean {
        if (name.isEmpty() || name.any { it == '=' || it == '\u0000' } || value.indexOf('\u0000') >= 0) return false
        val expected = "$name=$value"
        return environment.split('\u0000').any { it == expected }
    }
}

private data class HarnessProcessIdentity(val pid: Int, val startedAt: String)

internal class RuntimeStartCancellation {
    private var starting = false
    private var cancellationRequested = false

    @Synchronized
    fun tryBegin(): Boolean {
        if (starting) return false
        starting = true
        cancellationRequested = false
        return true
    }

    @Synchronized
    fun request(): Boolean {
        if (!starting) return false
        cancellationRequested = true
        return true
    }

    @Synchronized
    fun isRequested(): Boolean = starting && cancellationRequested

    @Synchronized
    fun isStarting(): Boolean = starting

    @Synchronized
    fun finish() {
        starting = false
        cancellationRequested = false
    }
}

class RuntimeSupervisor(
    context: Context,
    private val store: RuntimeStore,
    private val status: RuntimeStatus,
) {
    private val appContext = context.applicationContext
    private val launchResolver = RuntimeLaunchResolver(appContext, store)
    private val lock = Any()
    private val startCancellation = RuntimeStartCancellation()
    private val startCancellationEpoch = AtomicLong(0)
    private var harnessProcess: Process? = null

    /*
     * 输出尾部与其留存快照都声明为 @Volatile：写入始终发生在 lock 内，
     * 但读取（界面「运行日志」）刻意不抢 lock —— startHarness 与 stop 会在持锁期间
     * 等待最长数十秒，若读取也去排队，WebView 桥接线程会被一起拖住。
     */
    @Volatile private var harnessOutput: ProcessOutputTail? = null
    @Volatile private var lastHarnessOutput: String? = null
    @Volatile private var harnessAccess: HarnessAccess? = null
    private var deviceBridgeAccess: DeviceBridgeAccess? = null
    private var staleHarnessReapedWhileIdle = false
    @Volatile private var nextBundledPluginsVerified: Boolean? = null

    internal fun hintBundledPluginsVerified(verified: Boolean?) {
        nextBundledPluginsVerified = verified
    }

    init {
        // 桥接层（io.deepseekharness.mobile.MobileRuntimePlugin）拿不到本类的引用：
        // supervisor 由 MobileRuntimeController 私有持有。这里把只读出口登记到进程级发布点，
        // 由 RuntimeHost 在运行时释放时清空，登记项不会长期持有本实例。
        HarnessOutputTailSource.register(::harnessOutputTail)
    }

    fun configureDeviceBridge(access: DeviceBridgeAccess) = synchronized(lock) {
        if (harnessProcess?.isAlive == true) throw RuntimeFailure("RUNTIME_BUSY", "Harness 运行时不能更改设备桥")
        deviceBridgeAccess = access
    }

    fun startHarness(
        expectedStartEpoch: Long? = null,
        timings: HarnessStartTimings? = null,
        selectedVersion: String? = null,
    ): RuntimeStateSnapshot {
        val bundledPluginsVerified = nextBundledPluginsVerified
        nextBundledPluginsVerified = null
        val startEpoch = expectedStartEpoch ?: startCancellationEpoch.get()
        if (expectedStartEpoch != null && startCancellationEpoch.get() != startEpoch) {
            throw RuntimeFailure(START_CANCELLED_CODE, "Harness 启动已取消")
        }
        if (!startCancellation.tryBegin()) return status.snapshot()
        // 启动事务边界：本次启动里 `verifyGuest` 与 `launch` 都要「准备运行时」，
        // 允许它们复用同一份准备结果（见 RuntimePreparationReuse）。事务外不缓存。
        launchResolver.beginStart()
        try {
            if (startCancellationEpoch.get() != startEpoch) {
                throw RuntimeFailure(START_CANCELLED_CODE, "Harness 启动已取消")
            }
            return synchronized(lock) {
        val existing = harnessProcess
        if (existing?.isAlive == true && harnessAccess != null) return@synchronized status.snapshot()
        // 先回收上次启动残留的 Harness 进程树（应用被回收时子进程不会随退），
        // 再清理状态，否则 clearHarnessState 会先删掉用于识别残留的 pid 文件；
        // 若同一次冷启动里 preparePluginManagement() 刚刚回收过，不再重复全表扫描 /proc。
        if (!staleHarnessReapedWhileIdle) {
            reapStaleHarness(store.installedManifest()?.harnessPort)
        }
        clearHarnessState()

        // 前置校验失败不改变运行时阶段（它本来就是「未安装 / 已损坏」，不是本次启动把它弄坏的），
        // 但仍然是一次失败的启动：统一出口会把它记进诊断时间线，
        // 用户导出日志时才能看到「点了打开 Harness，但运行时没装好」。
        val manifest = store.installedManifest()
            ?: failStart(RuntimeFailure("RUNTIME_NOT_INSTALLED", "Ubuntu 运行时尚未安装"), updatePhase = false)
        try {
            RootfsIntegrity.verifyLinks(store.currentRoot, "RUNTIME_CORRUPTED")
        } catch (failure: RuntimeFailure) {
            failStart(failure, updatePhase = false)
        }
        throwIfStartCancelled()
        try {
            // `dsh --version` starts through the embedded Node.js binary, so it validates both
            // layers in one PRoot process. A separate `node --version` doubles cold-start work.
            timings.measureStage(HarnessStartTimings.Stage.PREFLIGHT) {
                launchResolver.verifyGuest(
                    HARNESS_PROBE_ENTRYPOINT,
                    "HARNESS_PREFLIGHT_FAILED",
                    "Harness 命令未通过启动自检",
                    HARNESS_PROBE_TIMEOUT_SECONDS,
                    startCancellation::isRequested,
                )
            }
            throwIfStartCancelled()
            ensurePortAvailable(manifest.harnessPort)
        } catch (failure: RuntimeFailure) {
            // 用户取消不是失败：交给外层的取消分支收尾，不改阶段也不记失败记录。
            if (failure.code == START_CANCELLED_CODE) throw failure
            failStart(failure)
        }

        val password = generateToken()
        val browserToken = generateToken()
        val taskRunId = java.util.UUID.randomUUID().toString().replace("-", "").take(16)
        // 普通启动和切换复用控制器已确认的版本，回滚和配置重启才读取恢复后的选择。
        val independentFrontend = (selectedVersion ?: HarnessVersions.selectedOrBundled(store)) != HarnessVersions.BUNDLED
        if (!independentFrontend) {
            // 此时 prepareRuntime 已刷新完毕；在后台与 Keystore 解密、补丁落盘并行计算模块树指纹。
            launchResolver.prefetchModuleInventory(bundledPluginsVerified)
        }
        val launch = try {
            val configuredProviders = store.providerApiKeys().keys
            val providerPatchPath = store.prepareProviderPatch(configuredProviders)
            val providerEntrypoint = RuntimeCommand.withProviderPatch(manifest.harnessArgv, providerPatchPath)
            val pluginPatch = File(store.currentRoot, "root/.dsh-mobile/launcher-plugins.patch.json")
            val harnessEntrypoint = RuntimeCommand.withNoOpen(
                RuntimeCommand.withPatch(
                    providerEntrypoint,
                    if (pluginPatch.isFile) "/root/.dsh-mobile/launcher-plugins.patch.json" else null,
                ),
            )
            launchResolver.launch(
                harnessEntrypoint,
                password,
                browserToken,
                deviceBridgeAccess?.copy(taskRunId = taskRunId),
                startCancellation::isRequested,
            )
        } catch (failure: RuntimeFailure) {
            // 启动器装配失败（写不进补丁文件、设备桥不可用等）同样算启动失败。
            if (failure.code == START_CANCELLED_CODE) throw failure
            failStart(failure)
        }
        throwIfStartCancelled()
        // 记录本次启动实际投递的模型凭据**条数**，不记录变量名与取值。
        // 用途：导出诊断日志后即可区分「App 没有可投递的凭据」与「dsh 侧没有用上」。
        // 条数由投递计划给出（`RuntimeSecretDelivery.modelCredentialCount`）：修复后 argv 里
        // 不再出现任何凭据赋值，因此不能再从命令行里数 `_API_KEY=` 形态。
        val credentialCount = launch.modelCredentialCount
        store.diagnostics.record(
            DiagnosticLevel.INFO,
            DiagnosticEvent.CREDENTIALS,
            mapOf(
                "result" to if (credentialCount > 0) "ok" else "skipped",
                "count" to credentialCount.toString(),
            ),
        )
        // 在进程真正可见前登记代次，避免 dsh 启动后立即产生的第一轮信号落在空窗口。
        TaskNotification.setHarnessRun(appContext, taskRunId)
        val process = try {
            ProcessBuilder(harnessLaunchArgv(launch.argv))
                .directory(store.currentRoot)
                .redirectErrorStream(true)
                .also { builder ->
                    builder.environment().clear()
                    builder.environment().putAll(launch.environment)
                    builder.environment().put(PID_FILE_ENV, store.harnessPidFile.absolutePath)
                }
                .start()
        } catch (error: Exception) {
            failStart(RuntimeFailure("HARNESS_START_FAILED", "无法启动 Harness", error))
        }
        harnessProcess = process
        // 缓冲区按界面可选窗口的最大档分配：先留住内容，事后才可能放大查看。
        val output = ProcessOutputTail.drain(
            process,
            "dsh-harness-output",
            manifest.harnessPort,
            HARNESS_OUTPUT_TAIL_MAX_BYTES,
        )
        harnessOutput = output

        val launchUrl = try {
            timings.measureStage(HarnessStartTimings.Stage.READY) {
                waitForHarness(process, manifest.harnessPort, output)
            }
        } catch (error: RuntimeFailure) {
            if (error.code == START_CANCELLED_CODE) {
                terminate(process, manifest.harnessPort)
                clearHarnessState()
                throw error
            }
            // 回收进程放在统一出口里执行：先置阶段并写诊断记录，再回收。
            // terminate 自己可能抛（HARNESS_STOP_TIMEOUT），那条异常会盖掉真正的启动失败原因，
            // 所以失败码必须已经落进诊断时间线。
            failStart(error, cleanup = {
                terminate(process, manifest.harnessPort)
                clearHarnessState()
            })
        }
        throwIfStartCancelled()
        // Credentials remain native/in-memory; status snapshots retain the public manifest URL.
        harnessAccess = HarnessAccess(launchUrl, HarnessAccess.USERNAME, password, browserToken, independentFrontend)
        status.update(
            RuntimePhase.RUNNING,
            downloaded = manifest.rootfs.compressedBytes,
            total = manifest.rootfs.compressedBytes,
            nextHarnessUrl = manifest.harnessUri.toASCIIString(),
            )
        // 启动成功之后才登记退出观察者：阶段已是 RUNNING，它才知道「自行退出」该怎么收尾。
        watchHarnessProcess(process, manifest)
        // 到这一步才算「这次启动真的可用」：PRoot、node、dsh 与网页鉴权入口全部通过。
        // 自检缓存只认这个信号（探测通过不算，见 RuntimeLaunchResolver.verifyGuest），
        // 下一次启动才允许跳过那次 1~3 秒的 `dsh --version`。
        launchResolver.markGuestVerified()
        launchResolver.confirmModuleCache(password)
        // 显式取一次快照作为本次启动的返回值：上面的登记语句让代码块不再以 update() 结尾，
        // 而「启动成功返回运行中快照」这件事必须由这里写明，不能依赖隐式返回值。
        status.snapshot()
            }
        } catch (failure: RuntimeFailure) {
            if (failure.code != START_CANCELLED_CODE) {
                // 任何一次启动失败都必须让「已验证」缓存失效：失败可能就来自运行时损坏，
                // 若继续信任缓存，下一次启动会跳过自检，把「用户每次都要重试一次才发现」
                // 变成常态。失效后下一次启动照旧探测，并给出受控错误码。
                launchResolver.invalidateGuestVerification()
                throw failure
            }
            return synchronized(lock) {
                harnessProcess?.takeIf { it.isAlive }?.let { process ->
                    terminate(process, store.installedManifest()?.harnessPort)
                }
                clearHarnessState()
                status.refreshIdle()
            }
        } catch (failure: Throwable) {
            TaskNotification.setHarnessRun(appContext, null)
            // 非受控异常（编程错误、系统异常）同样不能继续被缓存信任。
            launchResolver.invalidateGuestVerification()
            throw failure
        } finally {
            // 无论成功、失败还是取消，启动事务都结束：下一次启动必须重新准备 DNS/hosts。
            launchResolver.endStart()
            startCancellation.finish()
        }
    }

    /**
     * 启动失败的统一出口：置阶段为 ERROR、写一条受控诊断记录，执行收尾，然后抛出。
     *
     * 为什么集中在一处：启动流程能从近十个环节失败（前置校验、Node 自检、dsh 自检、
     * 端口占用、启动器装配、拉起进程、等待就绪、等待被中断……），分散记录必然漏掉新增路径。
     * 漏记的后果很具体：用户导出诊断日志后只看到成功时的 `HARNESS_START|result=ok`，
     * 「dsh 为什么没起来」在设备上无法复盘。
     *
     * 记录内容由 [HarnessStartFailurePolicy] 决定：只有 `result=failed` 与受控错误码，
     * 不含访客输出、路径、端口或凭据（见 docs/design/诊断日志.md 的隐私边界）。
     *
     * @param updatePhase 为 false 只用于「还没碰到运行时状态」的前置校验失败
     *   （运行时未安装、rootfs 校验不过）：它们不改变运行时阶段，但同样是一次失败的启动。
     * @param cleanup 收尾动作（回收刚拉起的进程等）。它在阶段与诊断记录**之后**执行：
     *   收尾自己可能抛（例如 HARNESS_STOP_TIMEOUT），那条异常不该盖掉真正的失败原因。
     */
    private fun failStart(
        failure: RuntimeFailure,
        updatePhase: Boolean = true,
        cleanup: () -> Unit = {},
    ): Nothing {
        TaskNotification.setHarnessRun(appContext, null)
        if (updatePhase) {
            status.update(RuntimePhase.ERROR, nextHarnessUrl = null, nextErrorCode = failure.code)
        }
        store.diagnostics.record(
            HarnessStartFailurePolicy.LEVEL,
            HarnessStartFailurePolicy.EVENT,
            HarnessStartFailurePolicy.fields(failure.code),
        )
        cleanup()
        throw failure
    }

    fun requestStartCancellation(): Boolean {
        startCancellationEpoch.incrementAndGet()
        return startCancellation.request()
    }

    /** 返回启动代次；恢复入口用它把「确认控制器」与「实际启动」连接起来。 */
    fun currentStartEpoch(): Long = startCancellationEpoch.get()

    fun isStarting(): Boolean = startCancellation.isStarting()

    fun stop(): RuntimeStateSnapshot = synchronized(lock) {
        // 终止进程可能需要等待，此时不再允许尚未挂载的助理小窗继续使用旧凭据。
        AppAuthenticationState.revokeHarness()
        harnessAccess = null
        TaskNotification.setHarnessRun(appContext, null)
        status.update(RuntimePhase.STOPPING, nextHarnessUrl = null)
        try {
            val process = harnessProcess
            val harnessPort = store.installedManifest()?.harnessPort
            if (process == null || !process.isAlive) {
                reapStaleHarness(harnessPort)
            } else {
                terminate(process, harnessPort)
            }
            harnessPort?.let { waitForPortRelease(it) }
            clearHarnessState()
            // 正常停止已经完成残留进程和端口回收，下一次冷启动不必再次扫描 /proc。
            staleHarnessReapedWhileIdle = true
            return@synchronized status.refreshIdle()
        } catch (failure: RuntimeFailure) {
            status.update(RuntimePhase.ERROR, nextHarnessUrl = null, nextErrorCode = failure.code)
            throw failure
        }
    }

    fun isRunning(): Boolean = synchronized(lock) {
        val running = harnessProcess?.isAlive == true
        running
    }

    /**
     * Harness 进程输出（stdout 与 stderr 已合并）的尾部快照，最多 [maxBytes] 个 UTF-8 字节。
     *
     * 用途：设置页的「运行日志」。工具调用失败时界面往往只有一句没有栈的报错
     * （例如 Cannot read properties of undefined），而 dsh 自己打印的完整异常就落在这段输出里。
     *
     * 取值顺序：优先读正在运行的进程缓冲区；进程已结束（自行退出、启动失败或被停止）时
     * 回退到 [clearHarnessState] 在关闭前留存的最后一次快照。两者都没有时返回 null，
     * 由调用方如实显示「没有可用的运行日志」。
     *
     * 线程模型：刻意**不抢** [lock]。`startHarness` 与 `stop` 会在持锁期间等待最长数十秒，
     * 这里若也去排队，WebView 桥接线程会被一起拖住（用户点开日志就会卡住界面）。
     * 读取只用 @Volatile 字段 + 缓冲区自身的 @Synchronized：单次拷贝上限 256 KB，
     * 与写线程互斥但不会长时间阻塞。
     *
     * 隐私边界：返回的文本可能包含会话内容。它只用于设备上的界面展示：
     * 不落盘、不写诊断日志、不随诊断日志导出。
     */
    fun harnessOutputTail(maxBytes: Int = HARNESS_OUTPUT_TAIL_BYTES): String? {
        // 竞态窗口：clearHarnessState 可能刚清空缓冲区再置空引用，此时读到的是空串；
        // 那与「进程还没有任何输出」是同一种情况，一并回退到留存快照。
        val live = harnessOutput?.snapshot()?.takeIf { it.isNotEmpty() }
        val text = live ?: lastHarnessOutput ?: return null
        return utf8TailWithin(text, maxBytes).takeIf { it.isNotEmpty() }
    }

    /**
     * 是否存在本进程未持有、但仍在运行的 Harness 残留进程。
     *
     * 应用进程被系统回收（强制停止、内存回收、厂商后台清理）时，PRoot→node 子进程
     * 不会随之退出，pid 文件也会保留；但本进程内存里的临时 Basic Auth 凭据已经消失，
     * 旧会话无法恢复。此处只做只读判定，不发送信号、不启动进程：
     * pid 文件缺失、进程已退出或身份与受信任运行器不符时一律返回 false。
     */
    fun hasResidualHarness(): Boolean = synchronized(lock) {
        if (harnessProcess?.isAlive == true) return@synchronized false
        val pid = try {
            HarnessResidual.parsePid(store.harnessPidFile.readText())
        } catch (_: Exception) {
            null
        } ?: return@synchronized false
        if (!isPidAlive(pid)) return@synchronized false
        HarnessResidual.isProotProcess(readProcCmdline(pid), store.launchRunnerFile.absolutePath)
    }

    /** 修改插件前回收旧进程，并确认监听端口已释放。 */
    fun preparePluginManagement() = synchronized(lock) {
        if (harnessProcess?.isAlive == true || isStarting()) throw RuntimeFailure("RUNTIME_BUSY", "请先停止 Harness")
        if (staleHarnessReapedWhileIdle) return@synchronized
        val port = store.installedManifest()?.harnessPort
        reapStaleHarness(port)
        port?.let { waitForPortRelease(it) }
        staleHarnessReapedWhileIdle = true
    }

    fun access(): HarnessAccess = synchronized(lock) {
        if (harnessProcess?.isAlive != true) {
            throw RuntimeFailure("HARNESS_NOT_RUNNING", "Harness 尚未运行")
        }
        harnessAccess ?: throw RuntimeFailure("HARNESS_AUTH_UNAVAILABLE", "Harness 临时凭据不可用")
    }

    /** 主线程只复核已在后台取得的凭据是否还属于同一次运行，不在这里取锁或签发授权。 */
    internal fun stillOwnsAccess(access: HarnessAccess): Boolean = harnessAccess === access

    /**
     * 读取并发布当前运行周期的访问凭据，发布也必须在同一把锁内完成。
     *
     * 退出观察线程会在这把锁内撤销旧周期的授权；如果先在锁内读取、再在锁外发布，
     * 观察线程就能插入并清理后让旧凭据重新成为全局有效凭据。
     */
    internal fun authorizeAccess(
        expected: HarnessAccess? = null,
        stillValid: () -> Boolean = { true },
    ): AppAuthenticationState.HarnessAuthorization = synchronized(lock) {
        val current = access()
        if (expected != null && expected != current) {
            throw RuntimeFailure("HARNESS_AUTH_CHANGED", "Harness 运行周期已改变")
        }
        if (!stillValid()) {
            throw RuntimeFailure("HARNESS_OPEN_CANCELLED", "打开请求已取消")
        }
        AppAuthenticationState.authorizeHarnessLaunch(current)
    }

    private fun clearHarnessState() {
        staleHarnessReapedWhileIdle = false
        // Harness 临时 Basic Auth 与进程周期绑定。停止、自动重启、异常退出和释放运行时
        // 都经过这里；先撤销 App 侧入口授权，避免通知或悬浮球继续重放上一周期的 access。
        AppAuthenticationState.revokeHarness()
        harnessAccess = null
        TaskNotification.setHarnessRun(appContext, null)
        harnessProcess = null
        // 关闭前留存最后一次输出：进程自行退出或启动失败时，错误码之外的唯一线索就在这里，
        // 而 close() 会清空缓冲区，错过这一次就再也读不到了。
        // 它随本实例（即当前运行时）存在：运行时释放时登记项被清空，本实例随即不可达。
        harnessOutput?.snapshot()?.takeIf { it.isNotEmpty() }?.let { lastHarnessOutput = it }
        harnessOutput?.close()
        harnessOutput = null
        deleteHarnessPid()
        // 临时令牌只在一次运行内有意义：停止运行环境即从访客文件系统里抹掉，
        // 不等待下一次启动覆盖（下一次启动无论如何都会整份重写）。
        store.deleteRuntimeSecrets()
    }

    /**
     * 观察启动成功的 Harness 进程**自行退出**（空闲自动停止、崩溃、被系统结束）。
     *
     * 为什么必须有它：在此之前没有任何人观察启动完成后的进程 —— [RuntimeStatus] 只在阶段
     * 变化时推送事件，而 dsh 因空闲自行退出不会经过本类的任何路径。结果是界面一直显示「运行中」，
     * 直到某次拉取快照才发现；用户看到的只是端口与临时凭据悄悄变了。
     *
     * 这个线程只做三件事：等进程退出、在「它仍然是当前进程」时按停止收尾并推送一次阶段变化、
     * 记一条受控诊断（`RECOVERY|reason=harness-exited`）。它不读输出内容、不持有凭据，
     * 也不复用为心跳或保活手段 —— 系统仍然可以随时结束本应用进程。
     */
    private fun watchHarnessProcess(process: Process, manifest: RuntimeManifest) {
        val watcher = Thread({
            try {
                process.waitFor()
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                return@Thread
            }
            onHarnessExited(process, manifest)
        }, "dsh-harness-watch")
        watcher.isDaemon = true
        watcher.start()
    }

    /**
     * 自行退出的收尾：与 [stop] 串行（同一个锁），因此**用户主动停止不会被记成自行退出** ——
     * stop 会先把进程引用清空，观察者拿到锁时已经认不出它是当前进程，直接返回。
     */
    private fun onHarnessExited(process: Process, manifest: RuntimeManifest) = synchronized(lock) {
        if (harnessProcess !== process) return@synchronized
        // 退出前所处的阶段要在 update 之前取：它决定通知文案是「已停止」还是「未能启动」
        // （见 TaskNotificationPolicy.forHarnessExit）。
        val previousPhase = status.snapshot().phase
        // 清理、阶段事件和通知必须与新启动/停止串行，旧观察者不能覆盖新一代状态。
        clearHarnessState()
        store.diagnostics.record(
            DiagnosticLevel.WARN,
            DiagnosticEvent.RECOVERY,
            // `reason` 与 `count` 都在字段白名单内；分词符不能用下划线（取值形态只允许 [a-z0-9._-]）。
            mapOf("reason" to "harness-exited", "count" to "1"),
        )
        // 阶段回落到「已安装未运行」，并通过 update() 推送一次事件：界面据此提示
        // 「运行环境已自行停止」，而不是继续显示运行中。update 的字节数沿用启动时的口径。
        status.update(
            RuntimePhase.READY,
            downloaded = manifest.rootfs.compressedBytes,
            total = manifest.rootfs.compressedBytes,
            nextHarnessUrl = null,
        )
        // 界面提示只在用户看着界面时有用；自行退出往往发生在他已经切走之后（登记册 §5.5）。
        // 这里只发一条，不做任何重试与保活 —— 通知不是保活手段。
        TaskNotification.postHarnessStopped(
            appContext,
            TaskNotificationPolicy.forHarnessExit(previousPhase),
        )
    }

    /** 回收上次启动残留的 Harness 进程树；pid 文件缺失或进程已退出时仅清理记录。 */
    private fun reapStaleHarness(port: Int? = null) {
        val markedProcesses = (findMarkedHarnessProcesses() +
            port?.let(::findListeningProcessIdentities).orEmpty()).distinctBy { it.pid }
        if (markedProcesses.isNotEmpty()) {
            signalProcesses(markedProcesses, OsConstants.SIGKILL)
            waitForProcessExit(markedProcesses, REAP_WAIT_TIMEOUT_MS)
            // 残留回收是「进程曾被系统回收」最直接的证据，值得进诊断时间线。
            store.diagnostics.record(
                DiagnosticLevel.WARN,
                DiagnosticEvent.RECOVERY,
                mapOf("reason" to "reaped_residual", "count" to markedProcesses.size.toString()),
            )
        }
        val pidFile = store.harnessPidFile
        if (!pidFile.isFile) return
        val content = try {
            pidFile.readText()
        } catch (_: Exception) {
            deleteHarnessPid()
            return
        }
        val pid = HarnessResidual.parsePid(content)
        if (pid == null || !isPidAlive(pid)) {
            deleteHarnessPid()
            return
        }
        // 仅当残留进程身份与受信任运行器一致时才回收，防止 pid 复用误杀无关进程
        if (HarnessResidual.isProotProcess(readProcCmdline(pid), store.launchRunnerFile.absolutePath)) {
            store.diagnostics.record(
                DiagnosticLevel.WARN,
                DiagnosticEvent.RECOVERY,
                mapOf("reason" to "reaped_pid_file", "count" to "1"),
            )
            killProcessTree(pid)
            waitForPidExit(pid)
        }
        deleteHarnessPid()
    }

    /**
     * 用 /system/bin/sh 包一层启动：shell 先把自身 pid 写入 DSH_PIDFILE 再 exec
     * 原命令（pid 不变，argv[0] 保留原值）。即使应用在启动瞬间崩溃，残留进程
     * 的 pid 也已落盘，下次启动可以回收。
     */
    private fun harnessLaunchArgv(original: List<String>): List<String> {
        if (original.isEmpty()) {
            throw RuntimeFailure("HARNESS_LAUNCH_ARGV_INVALID", "Harness 启动参数无效")
        }
        return listOf(
            "/system/bin/sh",
            "-c",
            "echo \$\$ > \"\$DSH_PIDFILE\"; exec \"\$0\" \"\$@\"",
            original.first(),
        ) + original.drop(1)
    }

    private fun deleteHarnessPid() {
        try {
            store.harnessPidFile.delete()
        } catch (_: Exception) {
            // 删除失败留给下次启动的残留回收兜底
        }
    }

    private fun isPidAlive(pid: Int): Boolean = try {
        Os.kill(pid, 0)
        true
    } catch (error: ErrnoException) {
        // EPERM 表示进程存在但无权发信号，同样视为存活
        error.errno != OsConstants.ESRCH
    }

    private fun readProcCmdline(pid: Int): String = try {
        File("/proc/$pid/cmdline").readText()
    } catch (_: Exception) {
        ""
    }

    private fun readProcEnvironment(pid: Int): String = try {
        String(File("/proc/$pid/environ").readBytes(), Charsets.ISO_8859_1)
    } catch (_: Exception) {
        ""
    }

    /** 自底向上 SIGKILL 整棵进程树，覆盖 PRoot 之外的残留 guest 进程。 */
    private fun killProcessTree(pid: Int) {
        readChildPids(pid).forEach { child -> killProcessTree(child) }
        try {
            Os.kill(pid, OsConstants.SIGKILL)
        } catch (error: ErrnoException) {
            if (error.errno == OsConstants.ESRCH) return
            // 回收失败不阻断启动：后续 ensurePortAvailable 仍会给出明确的端口占用错误
        }
    }

    private fun readChildPids(pid: Int): List<Int> {
        return try {
            File("/proc/$pid/task").listFiles().orEmpty().flatMap { task ->
                try {
                    File(task, "children").readText().trim().split(WHITESPACE)
                        .mapNotNull { it.toIntOrNull()?.takeIf { child -> child > 1 } }
                } catch (_: Exception) {
                    emptyList()
                }
            }.distinct()
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun waitForPidExit(pid: Int) {
        val deadline = System.currentTimeMillis() + REAP_WAIT_TIMEOUT_MS
        while (System.currentTimeMillis() < deadline) {
            if (!isPidAlive(pid)) return
            try {
                Thread.sleep(REAP_POLL_INTERVAL_MS)
            } catch (error: InterruptedException) {
                Thread.currentThread().interrupt()
                return
            }
        }
    }

    /**
     * PRoot 退出时 guest 进程可能被重新挂到其他父进程。启动器注入的 pid 文件路径
     * 对当前 App 安装唯一，扫描完整环境条目可在失去父子关系后继续识别这些进程。
     */
    private fun findMarkedHarnessProcesses(): List<HarnessProcessIdentity> {
        return File("/proc").listFiles().orEmpty().mapNotNull { entry ->
            val pid = entry.name.toIntOrNull()?.takeIf { it > 1 } ?: return@mapNotNull null
            if (!isOwnedByApp(pid)) return@mapNotNull null
            if (!HarnessResidual.hasEnvironmentEntry(
                    readProcEnvironment(pid),
                    PID_FILE_ENV,
                    store.harnessPidFile.absolutePath,
                )
            ) {
                return@mapNotNull null
            }
            processIdentity(pid)
        }
    }

    /** 捕获当前进程树并按叶子到根排序，避免先终止 PRoot 后丢失其 tracee。 */
    private fun processTree(rootPid: Int): List<HarnessProcessIdentity> {
        val result = mutableListOf<HarnessProcessIdentity>()
        val visited = mutableSetOf<Int>()
        fun collect(pid: Int) {
            if (!visited.add(pid)) return
            readChildPids(pid).forEach(::collect)
            processIdentity(pid)?.let(result::add)
        }
        collect(rootPid)
        return result
    }

    private fun processIdentity(pid: Int): HarnessProcessIdentity? {
        val startedAt = processStartTime(pid)
        return startedAt.takeIf { it.isNotEmpty() }?.let { HarnessProcessIdentity(pid, it) }
    }

    private fun isSameProcess(identity: HarnessProcessIdentity): Boolean =
        identity.startedAt.isNotEmpty() && processStartTime(identity.pid) == identity.startedAt

    private fun signalProcesses(processes: List<HarnessProcessIdentity>, signal: Int) {
        processes.distinctBy { it.pid }.forEach { identity ->
            if (!isSameProcess(identity)) return@forEach
            try {
                Os.kill(identity.pid, signal)
            } catch (error: ErrnoException) {
                if (error.errno != OsConstants.ESRCH) {
                    throw RuntimeFailure("HARNESS_STOP_FAILED", "无法停止 Harness 进程", error)
                }
            }
        }
    }

    private fun waitForProcessExit(processes: List<HarnessProcessIdentity>, timeoutMillis: Long) {
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMillis)
        while (processes.any(::isSameProcess) && System.nanoTime() < deadline) {
            pauseWhileStopping(REAP_POLL_INTERVAL_MS)
        }
    }

    private fun waitForHarness(process: Process, port: Int, output: ProcessOutputTail): String {
        val startedAtNanos = System.nanoTime()
        val deadline = startedAtNanos + TimeUnit.SECONDS.toNanos(START_TIMEOUT_SECONDS)
        while (System.nanoTime() < deadline) {
            throwIfStartCancelled()
            if (!process.isAlive) {
                throwHarnessExit(output)
            }

            val launchUrl = output.harnessLaunchUrl()
            if (launchUrl != null && hasExpectedAuthChallenge(port)) {
                // 复核窗口的语义见 HarnessStartupTimingPolicy：确认「没马上挂」，不是等启动。
                // 进程仍存活且已打印启动 URL 并通过回环 401 鉴权时，不得按输出关键词把可选插件的
                // 非致命告警（例如第三方插件缺模块或 cordis-plugin-loader 堆栈）误判成启动崩溃。
                pauseWhileStarting(HarnessStartupTimingPolicy.STABILITY_MS)
                if (!process.isAlive) throwHarnessExit(output)
                val confirmedUrl = output.harnessLaunchUrl()
                if (confirmedUrl != null && hasExpectedAuthChallenge(port)) return confirmedUrl
            }
            // 自适应轮询：冷启动早期探得勤（100ms），超过窗口后退到 200ms。
            // 用「启动已过去多久」而不是轮询次数，单次探测本身的耗时才不会把窗口算歪；
            // 尚未捕获启动 URL 时用输出信号等待，dsh 打印入口行瞬间即可唤醒。
            waitForHarnessSignal(
                output,
                HarnessStartupTimingPolicy.pollIntervalMillis(
                    TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAtNanos),
                ),
            )
        }
        if (output.harnessLaunchUrl() == null && hasExpectedAuthChallenge(port)) {
            throw RuntimeFailure("HARNESS_AUTH_UNAVAILABLE", "Harness 未提供有效的网页认证入口")
        }
        throw RuntimeFailure("HARNESS_START_TIMEOUT", "Harness 未在限定时间内启动")
    }

    private fun hasExpectedAuthChallenge(port: Int): Boolean {
        val connection = try {
            URL("http://127.0.0.1:$port/").openConnection(java.net.Proxy.NO_PROXY) as HttpURLConnection
        } catch (_: Exception) {
            return false
        }
        return try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = HTTP_PROBE_TIMEOUT_MS
            connection.readTimeout = HTTP_PROBE_TIMEOUT_MS
            connection.requestMethod = "GET"
            connection.setRequestProperty("Accept", "text/html")
            connection.setRequestProperty("Connection", "close")
            connection.responseCode == HttpURLConnection.HTTP_UNAUTHORIZED &&
                connection.getHeaderField("WWW-Authenticate") == EXPECTED_AUTH_CHALLENGE
        } catch (_: Exception) {
            false
        } finally {
            connection.disconnect()
        }
    }

    private fun throwHarnessExit(output: ProcessOutputTail): Nothing {
        output.awaitClosed(OUTPUT_DRAIN_TIMEOUT_MS)
        val failure = RuntimeDiagnostics.harnessFailure(output.snapshot())
        // The bounded tail may begin inside a credential, so log only the classified failure.
        android.util.Log.w("dsh-runtime", "harness exited code=${failure.code}")
        throw RuntimeFailure(failure.code, failure.message)
    }

    private fun pauseWhileStarting(milliseconds: Long) {
        try {
            Thread.sleep(milliseconds)
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            throw RuntimeFailure("HARNESS_START_INTERRUPTED", "Harness 启动等待被中断", error)
        }
    }

    private fun waitForHarnessSignal(output: ProcessOutputTail, milliseconds: Long) {
        try {
            if (output.harnessLaunchUrl() == null) {
                output.awaitLaunchSignal(milliseconds)
            } else {
                Thread.sleep(milliseconds)
            }
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            throw RuntimeFailure("HARNESS_START_INTERRUPTED", "Harness 启动等待被中断", error)
        }
    }

    private fun ensurePortAvailable(port: Int) {
        try {
            ServerSocket().use { socket ->
                // 必须与真实 Harness 的监听行为对齐：node 的监听 socket 默认启用
                // SO_REUSEADDR，可越过仅剩 TIME_WAIT 连接的端口（虚拟机暂停会冻结
                // TIME_WAIT 计时器，残留条目能存活很久）。探测若不设 REUSEADDR，
                // 会在端口实际空闲时误报 EADDRINUSE；真正有进程在监听时 bind
                // 依然失败，不会漏报。
                socket.reuseAddress = true
                socket.bind(InetSocketAddress("127.0.0.1", port), 1)
            }
        } catch (error: Exception) {
            throw RuntimeFailure("HARNESS_PORT_IN_USE", "Harness 本机端口已被占用", error)
        }
    }

    private fun terminate(process: Process, port: Int?) {
        val rootPid = try { HarnessResidual.parsePid(store.harnessPidFile.readText()) } catch (_: Exception) { null }
        val trustedRoot = rootPid?.takeIf {
            HarnessResidual.isProotProcess(readProcCmdline(it), store.launchRunnerFile.absolutePath)
        }?.let(::processIdentity)
        val observed = linkedMapOf<Int, HarnessProcessIdentity>()

        fun discover(): List<HarnessProcessIdentity> {
            val tree = trustedRoot?.takeIf(::isSameProcess)?.let { processTree(it.pid) }.orEmpty()
            val treePids = tree.mapTo(mutableSetOf()) { it.pid }
            val marked = findMarkedHarnessProcesses().filterNot { it.pid in treePids }
            val listeners = port?.let(::findListeningProcessIdentities).orEmpty()
                .filterNot { it.pid in treePids || marked.any { markedProcess -> markedProcess.pid == it.pid } }
            return (tree + marked + listeners).also { current ->
                current.forEach { identity -> observed[identity.pid] = identity }
            }
        }

        // PRoot may wait for its tracees. Signal leaves before the tracer/root.
        signalProcesses(discover(), OsConstants.SIGTERM)
        process.destroy()
        val gracefulDeadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(GRACEFUL_STOP_TIMEOUT_MS)
        while (System.nanoTime() < gracefulDeadline) {
            discover()
            if (!process.isAlive && observed.values.none(::isSameProcess)) return
            pauseWhileStopping(REAP_POLL_INTERVAL_MS)
        }

        val forceDeadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(FORCE_STOP_TIMEOUT_MS)
        do {
            signalProcesses(discover(), OsConstants.SIGKILL)
            if (process.isAlive) process.destroyForcibly()
            if (!process.isAlive && observed.values.none(::isSameProcess) && findMarkedHarnessProcesses().isEmpty()) return
            pauseWhileStopping(REAP_POLL_INTERVAL_MS)
        } while (System.nanoTime() < forceDeadline)

        if (observed.values.any(::isSameProcess) || findMarkedHarnessProcesses().isNotEmpty() || process.isAlive) {
            throw RuntimeFailure("HARNESS_STOP_TIMEOUT", "Harness 进程未在限定时间内结束")
        }
    }

    private fun throwIfStartCancelled() {
        if (startCancellation.isRequested()) {
            throw RuntimeFailure(START_CANCELLED_CODE, "Harness 启动已取消")
        }
    }

    private fun processStartTime(pid: Int): String = try {
        val stat = File("/proc/$pid/stat").readText()
        val fields = stat.substringAfterLast(") ").split(' ')
        if (fields.getOrNull(0) == "Z") "" else fields.getOrNull(19).orEmpty()
    } catch (_: Exception) { "" }

    private fun waitForPortRelease(port: Int) {
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(PORT_RELEASE_TIMEOUT_MS)
        while (true) {
            try { ensurePortAvailable(port); return } catch (error: RuntimeFailure) {
                if (System.nanoTime() >= deadline) throw RuntimeFailure("HARNESS_STOP_TIMEOUT", "Harness 端口尚未释放，请稍后重试停止", error)
                // PRoot 根退出后仍可能出现刚被重挂父进程的 guest，按唯一环境标记再次回收。
                signalProcesses(findMarkedHarnessProcesses(), OsConstants.SIGKILL)
            }
            pauseWhileStopping(REAP_POLL_INTERVAL_MS)
        }
    }

    /**
     * PRoot tracees can outlive the tracer and lose their parent relationship. Locate
     * listeners for the fixed loopback Harness port through /proc and return only
     * processes owned by this app, avoiding interference with other applications.
     */
    private fun findListeningProcessIdentities(port: Int): List<HarnessProcessIdentity> {
        if (port !in 1024..65535) return emptyList()
        val inodes = buildSet {
            listOf("/proc/net/tcp", "/proc/net/tcp6").forEach { path ->
                try {
                    File(path).useLines { lines ->
                        addAll(parseListeningSocketInodes(lines, port))
                    }
                } catch (_: Exception) {
                    // /proc entries may disappear while processes exit.
                }
            }
        }
        if (inodes.isEmpty()) return emptyList()
        return File("/proc").listFiles().orEmpty().mapNotNull { entry ->
            val pid = entry.name.toIntOrNull()?.takeIf { it > 1 } ?: return@mapNotNull null
            if (!isOwnedByApp(pid)) return@mapNotNull null
            val fdDir = File(entry, "fd")
            val ownsSocket = try {
                fdDir.listFiles().orEmpty().any { fd ->
                    val target = try { Os.readlink(fd.absolutePath) } catch (_: Exception) { "" }
                    target.startsWith("socket:[") && target.removePrefix("socket:[").removeSuffix("]") in inodes
                }
            } catch (_: Exception) {
                false
            }
            if (ownsSocket) processIdentity(pid) else null
        }
    }

    private fun isOwnedByApp(pid: Int): Boolean {
        val myUid = android.os.Process.myUid()
        try {
            return Os.lstat("/proc/$pid").st_uid == myUid
        } catch (_: Throwable) {
            // 个别内核/ROM 若不允许直接 stat /proc/<pid>，回退到读取 status 首行。
        }
        return try {
            val uidLine = File("/proc/$pid/status").useLines { lines -> lines.firstOrNull { it.startsWith("Uid:") } }
            uidLine?.trim()?.split(WHITESPACE)?.getOrNull(1)?.toIntOrNull() == myUid
        } catch (_: Exception) {
            false
        }
    }

    private fun pauseWhileStopping(milliseconds: Long) {
        try {
            Thread.sleep(milliseconds)
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            throw RuntimeFailure("HARNESS_STOP_INTERRUPTED", "Harness 停止等待被中断", error)
        }
    }

    private fun generateToken(): String {
        val bytes = ByteArray(TOKEN_BYTES)
        secureRandom.nextBytes(bytes)
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }

    companion object {
        private val HARNESS_PROBE_ENTRYPOINT = listOf("/usr/local/bin/dsh", "--version")
        private const val REAP_WAIT_TIMEOUT_MS = 5_000L
        private const val REAP_POLL_INTERVAL_MS = 100L
        private val WHITESPACE = Regex("\\s+")
        private const val PID_FILE_ENV = "DSH_PIDFILE"
        internal const val START_CANCELLED_CODE = "HARNESS_START_CANCELLED"
        private const val START_TIMEOUT_SECONDS = 120L
        private const val GRACEFUL_STOP_TIMEOUT_MS = 2_000L
        private const val FORCE_STOP_TIMEOUT_MS = 5_000L
        private const val PORT_RELEASE_TIMEOUT_MS = 5_000L
        private const val HARNESS_PROBE_TIMEOUT_SECONDS = 30L
        private const val HTTP_PROBE_TIMEOUT_MS = 300
        private const val OUTPUT_DRAIN_TIMEOUT_MS = 750L
        private const val TOKEN_BYTES = 32
        private const val EXPECTED_AUTH_CHALLENGE = "Basic realm=\"${HarnessAccess.REALM}\", charset=\"UTF-8\""
        private val secureRandom = SecureRandom()

        /**
         * 解析 Linux `/proc/net/tcp{,6}` 监听套接字的 inode 集合。
         * 内核以 4 位零填充十六进制输出端口（如 3080 -> `0C08`），且 `inode` 位于第 10 列（下标 9）。
         */
        internal fun parseListeningSocketInodes(lines: Sequence<String>, port: Int): Set<String> {
            if (port !in 1024..65535) return emptySet()
            val targetPort = "%04X".format(java.util.Locale.ROOT, port)
            return buildSet {
                lines.drop(1).forEach { line ->
                    val fields = line.trim().split(WHITESPACE)
                    if (fields.size > 9 && fields[3] == "0A" &&
                        fields[1].substringAfter(':', "").equals(targetPort, ignoreCase = true)
                    ) {
                        val inode = fields[9]
                        if (inode.isNotEmpty() && inode != "0" && inode.all { it.isDigit() }) add(inode)
                    }
                }
            }
        }
    }
}
