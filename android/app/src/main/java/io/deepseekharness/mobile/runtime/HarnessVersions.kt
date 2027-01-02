package io.deepseekharness.mobile.runtime

import android.content.Context
import android.system.Os
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticLevel
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption
import java.util.concurrent.TimeUnit

private const val VERIFY_TIMEOUT_SECONDS = 300L
private const val PREPARE_TIMEOUT_SECONDS = 180L

/** 只接收 npm 固定格式的官方仓库请求，URL 与日志正文不进入事件、诊断或状态。 */
internal class NpmInstallProgress(
    private val publish: (String, Int, Int?, Int?) -> Unit,
    private val completed: (Stage) -> Unit,
) {
    data class Stage(val name: String, val count: Int?, val elapsedMs: Long, val error: String?)

    private var name = ""
    private var percent = 0
    private var tracking = false
    private var count = 0
    private var retries = 0
    private var terminalError: String? = null
    private var lastRetryError: String? = null
    private var started = 0L
    private var lastSent = 0L
    private var dirty = false
    private var closed = false

    @Synchronized
    fun accept(line: String, now: Long = System.nanoTime()) {
        if (closed || line.length > 2048) return
        val marker = HarnessVersions.progressEvent(line)
        if (marker != null) {
            if (dirty) send(now)
            if (tracking) completed(snapshot(now, false))
            name = marker.first
            percent = marker.second
            tracking = name in NETWORK_STAGES
            count = 0
            retries = 0
            terminalError = null
            lastRetryError = null
            started = now
            send(now)
            return
        }
        if (!tracking) return
        // npm 的最终错误单独识别；成功重试过的网络错误不能冒充这次安装失败的原因。
        val error = TERMINAL_ERROR.matchEntire(line)
        if (error != null) {
            terminalError = error.groupValues[1].takeIf { it in NETWORK_ERRORS || it in INSTALL_ERRORS }
            return
        }
        if (!line.startsWith("npm http ")) return
        val first: Boolean
        val success = SUCCESS.matchEntire(line)
        if (success != null) {
            val retried = (success.groupValues[1].toIntOrNull() ?: 1) > 1
            first = count == 0 || (retried && retries == 0)
            if (count >= MAX_COUNT) return
            count++
            if (retried && retries < MAX_COUNT) retries++
        } else {
            val retry = RETRY.matchEntire(line) ?: return
            val reason = retry.groupValues[2]
            if (reason !in NETWORK_ERRORS && !RETRY_STATUS.matches(reason)) return
            lastRetryError = reason.takeIf { it in NETWORK_ERRORS }
            // npm 每次失败都打印一行，包括最后一次。仅在看到第二次及之后的实际尝试时计数。
            if (retry.groupValues[1].toInt() == 1) return
            first = retries == 0
            if (retries >= MAX_COUNT) return
            retries++
        }
        dirty = true
        if (first || now - lastSent >= TimeUnit.SECONDS.toNanos(1)) send(now)
    }

    @Synchronized
    fun finish(timedOut: Boolean, now: Long = System.nanoTime()): Stage? {
        closed = true
        if (dirty) send(now)
        return if (name.isEmpty()) null else snapshot(now, timedOut)
    }

    private fun snapshot(now: Long, timedOut: Boolean) = Stage(
        name, count.takeIf { tracking }, TimeUnit.NANOSECONDS.toMillis(now - started).coerceAtLeast(0),
        terminalError ?: lastRetryError.takeIf { timedOut },
    )

    private fun send(now: Long) {
        dirty = false
        lastSent = now
        publish(name, percent, count.takeIf { tracking }, retries.takeIf { tracking })
    }

    companion object {
        private const val MAX_COUNT = 100_000
        private val NETWORK_STAGES = setOf("resolve", "lock", "fetch")
        private val NETWORK_ERRORS = setOf("EAI_AGAIN", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "ECONNREFUSED",
            "ENETUNREACH", "EHOSTUNREACH", "EPIPE", "ERR_SOCKET_TIMEOUT", "FETCH_ERROR",
            "ECONNECTIONTIMEOUT", "EIDLETIMEOUT", "ERESPONSETIMEOUT", "ETRANSFERTIMEOUT")
        private val INSTALL_ERRORS = mapOf(
            "ENOSPC" to "存储空间不足，请释放空间后重试",
            "EINTEGRITY" to "依赖包摘要校验失败，请清理运行时缓存后重试",
            "ERESOLVE" to "依赖版本冲突，请尝试其他 Harness 版本",
            "ETARGET" to "官方仓库缺少指定的依赖版本",
            "E404" to "官方仓库中找不到所需的包",
            "E429" to "官方仓库请求过于频繁，请稍后重试",
            "EACCES" to "没有访问安装文件的权限",
            "EBADENGINE" to "依赖与当前 Node.js 版本不兼容",
            "EUSAGE" to "依赖锁与安装配置不匹配",
        )

        fun errorHint(code: String): String? = when (code) {
            in NETWORK_ERRORS -> "请检查网络连接和 DNS 后重试"
            else -> INSTALL_ERRORS[code]
        }

        // 主机后必须紧接斜线；不接受用户信息、端口、查询参数和主机前缀相似的 URL。
        private const val REGISTRY = """https://registry\.npmjs\.org/[A-Za-z0-9@%_~./+-]+"""
        private const val DURATION = """[0-9]{1,12}ms(?: attempt #([1-9][0-9]{0,2}))?"""
        private val SUCCESS = Regex("""npm http fetch GET (?:2[0-9]{2}|304) $REGISTRY $DURATION(?: \(cache (?:miss|revalidated|updated|stale|skip|hit)\))?""")
        private val RETRY = Regex("""npm http fetch GET $REGISTRY attempt ([1-9][0-9]{0,2}) failed with ([A-Z0-9_]{1,32})""")
        private val RETRY_STATUS = Regex("""408|420|429|5[0-9]{2}""")
        private val TERMINAL_ERROR = Regex("""npm (?:error|ERR!) code ([A-Z0-9_]{1,32})""")
    }
}

/** 读输出的线程只在校验窗口内接受一次 prepare 标记；超时收尾时读到的迟到标记不能改变回退判定。 */
internal class StartupPackageStages {
    private var verificationDeadlineNanos = 0L
    @Volatile var preparationDeadlineNanos: Long? = null
        private set

    fun beginVerification(now: Long = System.nanoTime()) {
        verificationDeadlineNanos = now + TimeUnit.SECONDS.toNanos(VERIFY_TIMEOUT_SECONDS)
    }

    fun beginPreparation(now: Long = System.nanoTime()) {
        if (preparationDeadlineNanos == null && verificationDeadlineNanos - now > 0) {
            preparationDeadlineNanos = now + TimeUnit.SECONDS.toNanos(PREPARE_TIMEOUT_SECONDS)
        }
    }

    fun deadlineNanos(): Long = preparationDeadlineNanos ?: verificationDeadlineNanos
}

/**
 * 独立 Harness 版本库在 rootfs 外保存，更新 Ubuntu 不会删除它。
 * 所有修改由控制器生命周期锁串行化；目录只接受精确版本号，不接受路径或下载链接。
 */
internal class HarnessVersions(private val context: Context, private val store: RuntimeStore) {
    private val home get() = File(store.runtimeParent, "harness-versions")
    private val versions get() = File(home, "versions")
    private val selection get() = File(home, "selection.json")
    private val resolver = RuntimeLaunchResolver(context, store, includeCredentials = false, selectHarness = false)

    /**
     * 列出本地版本。运行中的 Harness 不能同时做 environment 探测：探测会刷新访客脚本，
     * 与正在使用的 rootfs 并发写入没有价值。此时返回 environmentAvailable=false，
     * 版本页在停止后刷新或实际切换时再判断 ABI。
     */
    fun list(probeEnvironment: Boolean = true): JSONObject {
        // 选择文件损坏时也要能把列表显示出来，否则用户没有入口切回内置版本。
        val current = selectedOrBundled(store)
        val environment = if (probeEnvironment) runCatching { run("environment") }.getOrNull() else null
        val entries = JSONArray()
        versions.listFiles()?.filter { HarnessPackageCatalog.VERSION.matches(it.name) && it.name.length <= 96 }
            ?.sortedWith { left, right -> HarnessPackageCatalog.compareVersions(right.name, left.name) }
            ?.forEach { directory ->
                val ready = runCatching { ready(directory) }.getOrNull()
                val valid = ready != null
                val compatible = valid && environment != null &&
                    ready!!.optString("abi") == environment.optString("abi") &&
                    ready.optString("arch") == environment.optString("arch")
                entries.put(JSONObject()
                    .put("version", directory.name)
                    .put("bytes", ready?.optLong("bytes", 0)?.coerceAtLeast(0) ?: 0)
                    .put("compatible", compatible)
                    .put("invalid", !valid)
                    .put("active", current == directory.name))
            }
        val bundledVersion = store.installedManifest()?.dshVersion ?: RuntimeDshVersion.read(store.currentRoot)
        return JSONObject().put("active", current).put("installed", entries)
            .put("environmentAvailable", environment != null)
            .put("bundledVersion", bundledVersion ?: JSONObject.NULL)
            .put("pluginBindings", pluginBindings())
    }

    // 只在用户查看版本列表时读取小索引；损坏不阻断手动管理，切换仍以访客实际校验为准。
    private fun pluginBindings(): JSONArray = runCatching {
        val file = File(store.currentRoot, "root/.dsh-mobile/plugin-manager/store-v1.json")
        requirePlainPath(store.currentRoot, file, allowMissing = true)
        val index = read(file) ?: return@runCatching JSONArray()
        PluginStoreCatalog.load(context).bindings(index)
    }.getOrElse { JSONArray() }

    /**
     * 安装一个上游 npm 版本。
     *
     * [onProgress] 收到的是阶段进度（阶段名 + 该阶段完成度），不是字节进度：npm 解析依赖、
     * 下 tarball 时不吐可用百分比，界面按阶段画条并显示已用时间。
     */
    fun install(version: String, onProgress: (String, Int, Int?, Int?) -> Unit) {
        HarnessPackageCatalog.requireVersion(version)
        if (ready(File(versions, version)) != null) {
            onProgress("verify", 90, null, null)
            verify(version)
            onProgress("done", 100, null, null)
            return
        }
        var registryAddress: java.net.InetAddress? = null
        val http = RuntimeHttp.forHarnessInstall { registryAddress = it }
        val entry = HarnessPackageCatalog.list(http).firstOrNull { it.version == version }
            ?: throw RuntimeFailure("HARNESS_VERSION_UNAVAILABLE", "该版本没有官方 npm 安装包")
        HarnessInstallFiles(context.cacheDir).use { files ->
            files.prepare(entry, registryAddress, context.assets::open)
            run("install", version, entry.integrity, installFiles = files, onProgress = onProgress)
            files.installed = true
        }
        val directory = File(versions, version)
        val metadata = ready(directory) ?: throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "安装结果不完整")
        write(File(directory, "ready.json"), metadata)
    }

    fun verify(version: String) {
        requireInstalledVersion(version)
        run("verify", version)
    }

    private fun requireInstalledVersion(version: String): JSONObject {
        HarnessPackageCatalog.requireVersion(version)
        val directory = File(versions, version)
        requirePlainPath(store.runtimeParent, directory)
        return ready(directory) ?: throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "Harness 包缺失或未安装完成")
    }

    /** 普通启动只读小清单和入口的文件属性；中断的适配必须先让原校验器完成或拒绝。 */
    private fun requireLaunchable(version: String, cancelled: () -> Boolean) {
        val metadata = requireInstalledVersion(version)
        if (metadata.has("pendingAdaptation") || metadata.has("pendingBridge")) {
            run("verify", version, cancelled = cancelled)
        }
        requireEntryFiles(File(versions, version))
    }

    fun prepareForStart(version: String, cancelled: () -> Boolean) {
        requireLaunchable(version, cancelled)
        // 切换时已经接好两个 profile。只有更换 rootfs、链接缺失等异常才需要重建。
        if (needsProfileRepair(store.currentRoot)) prepareProfile(cancelled)
    }

    /** 直接启动失败后复核一次。准备阶段报错、取消和探测超时都不能当作安装包损坏。 */
    fun verifyAfterFailure(version: String, cancelled: () -> Boolean) {
        val stages = StartupPackageStages()
        requireInstalledVersion(version)
        run("verifyAndPrepare", version, selected = true, stages = stages, cancelled = cancelled)
    }

    /** 先记旧默认值再切换；进程意外退出时下一次启动先恢复旧值。 */
    fun beginSwitch(version: String, cancelled: () -> Boolean) {
        if (version != BUNDLED) requireLaunchable(version, cancelled)
        RuntimeModuleCache.invalidate(context)
        prepareDirectories(store)
        write(selection, JSONObject().put("active", version).put("previous", selectedOrBundled(store)).put("pending", true))
    }

    fun commitSwitch() {
        val state = read(selection) ?: throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "Harness 切换记录缺失")
        write(selection, JSONObject().put("active", state.getString("active")))
    }

    /** 进程在切换事务中断后，供控制器入口判断是否需要先做恢复。 */
    fun hasPendingSwitch(): Boolean = runCatching {
        read(selection)?.optBoolean("pending", false) == true
    }.getOrDefault(false)

    /**
     * 回到切换前的默认值，保留 pending，等 profile 重建也成功后再提交；
     * 否则 profile 重建失败会留下「选择已回滚、链接仍指向新包」的半套状态。
     */
    fun rollbackSwitch(): Boolean {
        val state = read(selection) ?: return false
        if (!state.optBoolean("pending")) return false
        val previous = state.optString("previous", BUNDLED)
        val restored = if (previous == BUNDLED) BUNDLED else
            runCatching { HarnessPackageCatalog.requireVersion(previous) }.getOrDefault(BUNDLED)
        write(selection, JSONObject().put("active", restored).put("previous", restored).put("pending", true))
        return true
    }

    fun remove(version: String) {
        HarnessPackageCatalog.requireVersion(version)
        if (selectedOrBundled(store) == version) throw RuntimeFailure("HARNESS_VERSION_BUSY", "不能删除默认 Harness 版本")
        run("remove", version)
    }

    /** 重建 profile 对当前核心包的链接，用户插件实体和配置保留。 */
    fun prepareProfile(cancelled: () -> Boolean = { false }) {
        val version = active(store).takeUnless { it == BUNDLED }
        // 回滚到 previous 时不会经过 beginSwitch，先完成旧包中断的设备桥或适配事务。
        if (version != null) requireLaunchable(version, cancelled)
        run("prepare", version, selected = true, cancelled = cancelled)
    }

    private fun run(
        operation: String,
        version: String? = null,
        integrity: String? = null,
        selected: Boolean = false,
        stages: StartupPackageStages? = null,
        cancelled: () -> Boolean = { false },
        installFiles: HarnessInstallFiles? = null,
        onProgress: (String, Int, Int?, Int?) -> Unit = { _, _, _, _ -> },
    ): JSONObject {
        if (store.installedManifest() == null) throw RuntimeFailure("RUNTIME_NOT_INSTALLED", "请先安装 Ubuntu 运行时")
        prepareDirectories(store)
        val scripts = File(store.currentRoot, "root/.dsh-mobile")
        val script = File(scripts, "harness-packages.cjs")
        requirePlainPath(store.currentRoot, script, allowMissing = true)
        val scriptBytes = context.assets.open("support/harness-packages.cjs").use { it.readBytes() }
        if (Files.isRegularFile(script.toPath(), LinkOption.NOFOLLOW_LINKS) &&
            runCatching {
                script.length() == scriptBytes.size.toLong() &&
                    script.readBytes().contentEquals(scriptBytes)
            }.getOrDefault(false)
        ) {
            Os.chmod(script.path, 0x180)
        } else {
            val pending = Files.createTempFile(scripts.toPath(), ".harness-packages-", ".tmp").toFile()
            try {
                Os.chmod(pending.path, 0x180)
                pending.writeBytes(scriptBytes)
                Os.rename(pending.path, script.path)
            } finally { pending.delete() }
        }
        val argv = listOf("/opt/node/bin/node", "/root/.dsh-mobile/harness-packages.cjs", operation) +
            listOfNotNull(version, integrity, installFiles?.lockDigest)
        val launcher = if (selected) RuntimeLaunchResolver(context, store, includeCredentials = false, harnessVersion = version) else resolver
        val spec = if (installFiles == null) launcher.launch(argv, externalCancellation = cancelled) else {
            val mountPoint = File(store.currentRoot, HarnessInstallFiles.GUEST_PATH.removePrefix("/"))
            requirePlainPath(store.currentRoot, mountPoint, allowMissing = true)
            if (!mountPoint.isDirectory && !mountPoint.mkdir()) throw RuntimeFailure("HARNESS_PATH_INVALID", "无法创建安装挂载点")
            launcher.launchInstaller(argv, installFiles)
        }
        stages?.beginVerification()
        val npmProgress = if (operation == "install") NpmInstallProgress(onProgress) { stage ->
            store.diagnostics.record(
                DiagnosticLevel.INFO, DiagnosticEvent.RUNTIME_PHASE,
                mapOf("phase" to "harness-package", "action" to stage.name, "result" to "ok",
                    "count" to stage.count.toString(), "elapsed_ms" to stage.elapsedMs.toString()),
            )
        } else null
        val result = ProcessProbe.run(
            spec = spec,
            workingDirectory = store.currentRoot,
            externalCancellation = cancelled,
            // verify 在首次适配设备桥或前端时要为每次原子替换预计算新指纹，
            // 低端机上也别因为超时把可用版本判成不可用；安装本身的超时另有更长的上限。
            timeoutSeconds = when (operation) {
                "install" -> 1200
                "verify", "verifyAndPrepare" -> VERIFY_TIMEOUT_SECONDS
                "environment" -> 30
                else -> PREPARE_TIMEOUT_SECONDS
            },
            outputLimit = 16384,
            phaseDeadlineNanos = stages?.let { it::deadlineNanos },
        ) { line ->
            if (npmProgress != null) npmProgress.accept(line)
            else progressEvent(line)?.let { (stage, percent) ->
                if (stage == "prepare") stages?.beginPreparation()
                onProgress(stage, percent, null, null)
            }
        }
        val payload = runCatching { JSONObject(result.output.trimEnd().lineSequence().lastOrNull().orEmpty()) }.getOrNull()
        val detail = safeProcessDetail(payload?.optString("detail").orEmpty())
        val timedOut = result.timedOut || (npmProgress != null && detail.contains(" error=ETIMEDOUT "))
        val lastStage = npmProgress?.finish(timedOut)
        if (!result.succeeded || payload == null || payload.has("error")) {
            val code = packageFailureCode(
                payload?.optString("error"), timedOut,
                preparing = operation == "prepare" || stages?.preparationDeadlineNanos != null,
            )
            val stage = payload?.optString("stage")?.takeIf { it in STAGE_LABELS } ?: lastStage?.name
            val npmError = lastStage?.error?.takeIf {
                lastStage.name == stage && code in setOf("HARNESS_INSTALL_FAILED", "HARNESS_PACKAGE_TIMEOUT", "HARNESS_PACKAGE_FAILED")
            }
            val message = when (code) {
                "HARNESS_ABI_MISMATCH" -> "该 Harness 版本与当前 Node.js 不兼容"
                "HARNESS_DEPENDENCY_MISMATCH" -> "上游核心依赖版本不一致，未激活此版本"
                "HARNESS_INTEGRITY_INVALID" -> "Harness 包完整性校验失败"
                "HARNESS_PROFILE_CONFLICT" -> "会话配置目录存在独立核心包，请先修复插件依赖"
                "HARNESS_PREPARE_FAILED" -> "Harness 依赖链接准备失败，请检查插件配置"
                "HARNESS_PACKAGE_TIMEOUT" -> "Harness 包操作超时，原版本仍保留"
                else -> "Harness 包操作失败，原版本仍保留；请查看运行时诊断后重试"
            }
            val prefix = STAGE_LABELS[stage]?.let { "停在「$it」阶段：" } ?: ""
            val text = buildString {
                append(prefix).append(message)
                if (npmError != null) {
                    append("。npm ").append(npmError).append("，").append(NpmInstallProgress.errorHint(npmError))
                } else if (detail.isNotEmpty()) {
                    append("（").append(detail).append("）")
                }
            }
            store.diagnostics.record(
                DiagnosticLevel.WARN,
                DiagnosticEvent.RUNTIME_PHASE,
                buildMap {
                    put("phase", "harness-package")
                    put("result", "failed")
                    put("code", code)
                    stage?.let { put("action", it) }
                    lastStage?.let {
                        put("elapsed_ms", it.elapsedMs.toString())
                        it.count?.let { completed -> put("count", completed.toString()) }
                    }
                    npmError?.let { put("reason", it.lowercase(java.util.Locale.ROOT)) }
                },
            )
            throw RuntimeFailure(code, text)
        }
        return payload
    }

    companion object {
        const val BUNDLED = "bundled"
        const val GUEST_HOME = "/root/.dsh-mobile/harness-versions"
        private val ERRORS = setOf("HARNESS_ABI_MISMATCH", "HARNESS_DEPENDENCY_MISMATCH", "HARNESS_INTEGRITY_INVALID", "HARNESS_PROFILE_CONFLICT", "HARNESS_INSTALL_FAILED", "HARNESS_PACKAGE_FAILED", "HARNESS_PATH_INVALID", "HARNESS_PACKAGE_INVALID", "HARNESS_PACKAGE_TOO_LARGE", "HARNESS_VERSION_INVALID")

        fun active(store: RuntimeStore): String {
            val home = File(store.runtimeParent, "harness-versions")
            val selected = read(File(home, "selection.json"))?.optString("active", BUNDLED) ?: return BUNDLED
            if (selected == BUNDLED) return BUNDLED
            HarnessPackageCatalog.requireVersion(selected)
            val metadata = ready(File(home, "versions/$selected"))
                ?: throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "默认 Harness 包不可用，请切回内置版本")
            return selected
        }

        /**
         * 宽松读取：只给启动、代次指纹和列表用。选择文件损坏、或选中的包目录已被外部删除时退回内置，
         * 否则一个坏 JSON 会同时挡住 Harness 启动和「切回内置」的设置页入口。
         * 切换时也先恢复旧选择；目标包由 [requireLaunchable] 检查，启动异常再复核。
         */
        fun selectedOrBundled(store: RuntimeStore): String = selectedOrBundled(
            readActive = { active(store) },
            fallBack = { fallBackToBundled(store) },
        )

        internal fun selectedOrBundled(readActive: () -> String, fallBack: () -> Unit): String = try {
            readActive()
        } catch (error: Exception) {
            // 元数据损坏时顺手把选择退回内置，让严格的版本管理入口重新可用。
            if (error is RuntimeFailure && error.code in setOf("HARNESS_PACKAGE_INVALID", "HARNESS_VERSION_INVALID")) {
                runCatching(fallBack)
            }
            BUNDLED
        }

        /** 先标记回退内置；控制器重建 profile 后才提交，失败时下次继续恢复。 */
        fun fallBackToBundled(store: RuntimeStore) {
            write(File(File(store.runtimeParent, "harness-versions"), "selection.json"),
                JSONObject().put("active", BUNDLED).put("previous", BUNDLED).put("pending", true))
        }


        private const val PROGRESS_PREFIX = "HARNESS-PROGRESS "

        // 只显示固定格式的退出状态和字节数，npm 原始 stderr（含主机、路径）不能进入 WebView 或诊断。
        private val PROCESS_DETAIL = Regex("""^exit=(?:null|-?[0-9]{1,5}) signal=(?:-|SIG[A-Z]{1,10}) error=(?:-|ETIMEDOUT|ENOBUFS|ENOENT|EACCES|ENOMEM|EAGAIN) stdout=[0-9]{1,12}B(?: stderr=[0-9]{1,12}B)?(?= |$)""")
        internal fun safeProcessDetail(value: String): String = PROCESS_DETAIL.find(value.take(300))?.value.orEmpty()

        /** 访客脚本打了哪几个阶段就认哪几个；陌生阶段名一律丢弃，界面不会显示未翻译的键。 */
        private val STAGE_LABELS = mapOf(
            "prepare" to "准备安装目录",
            "resolve" to "解析依赖版本",
            "lock" to "校验依赖锁定",
            "fetch" to "下载并安装依赖",
            "bridge" to "复制安卓桥接插件",
            "native" to "准备原生模块",
            "smoke" to "冒烟测试",
            "record" to "校验并记录指纹",
            "verify" to "复核已安装版本",
            "done" to "完成",
        )

        /** 解析一行阶段输出；其余输出（npm 日志、最终 JSON）返回 null。 */
        internal fun progressEvent(line: String): Pair<String, Int>? {
            if (!line.startsWith(PROGRESS_PREFIX)) return null
            val payload = runCatching { JSONObject(line.removePrefix(PROGRESS_PREFIX)) }.getOrNull() ?: return null
            val stage = payload.optString("stage").takeIf { it in STAGE_LABELS } ?: return null
            return stage to payload.optInt("percent", 0).coerceIn(0, 100)
        }

        fun prepareDirectories(store: RuntimeStore) {
            for (base in listOf(File(store.runtimeParent, "harness-versions"), File(store.runtimeParent, "harness-versions/versions"),
                File(store.currentRoot, "root/.dsh-mobile"), File(store.currentRoot, "root/.dsh-mobile/harness-versions"), File(store.currentRoot, "opt/dsh-bundled"))) {
                val boundary = if (base.toPath().startsWith(store.currentRoot.toPath())) store.currentRoot else store.runtimeParent
                requirePlainPath(boundary, base, allowMissing = true)
                if (!base.isDirectory && !base.mkdirs()) throw RuntimeFailure("HARNESS_PATH_INVALID", "无法准备 Harness 版本目录")
                Os.chmod(base.path, 0x1c0)
            }
        }

        fun mounts(store: RuntimeStore, selected: Boolean, harnessVersion: String? = null): List<ProotBindMount> {
            val home = File(store.runtimeParent, "harness-versions")
            val result = mutableListOf(ProotBindMount(home.absolutePath, GUEST_HOME), ProotBindMount(File(store.currentRoot, "opt/dsh").absolutePath, "/opt/dsh-bundled"))
            if (selected) {
                val version = harnessVersion?.let(HarnessPackageCatalog::requireVersion) ?: selectedOrBundled(store)
                if (version != BUNDLED) {
                    val directory = File(home, "versions/$version")
                    requirePlainPath(home, directory)
                    result += ProotBindMount(directory.absolutePath, "/opt/dsh")
                }
            }
            return result
        }

        internal fun packageFailureCode(error: String?, timedOut: Boolean, preparing: Boolean): String = when {
            timedOut -> "HARNESS_PACKAGE_TIMEOUT"
            // prepare 还会读第三方 profile 的清单，不能因此把已经验证的安装包判坏。
            preparing && error == "HARNESS_PACKAGE_INVALID" -> "HARNESS_PREPARE_FAILED"
            error != null && error in ERRORS -> error
            else -> "HARNESS_PACKAGE_FAILED"
        }

        // 宿主只核对固定路径，不读取 inventory 正文，也不跟随用户目录中的链接。
        internal fun requireEntryFiles(directory: File) {
            for (relative in listOf("inventory.json", "node_modules/@deepseek-ai/dsh/lib/bin.js")) {
                val file = File(directory, relative)
                requirePlainPath(directory, file, allowMissing = true)
                if (!Files.isRegularFile(file.toPath(), LinkOption.NOFOLLOW_LINKS) || file.length() !in 1L..(32L * 1024 * 1024)) {
                    throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "Harness 包缺失或未安装完成")
                }
            }
        }

        internal fun needsProfileRepair(root: File): Boolean {
            // PRoot 中的绝对链接在 Android 上本来就无法解析；不要用 exists() 判悬空。
            for (modules in listOf("root/.dsh/profiles/node_modules", "root/.dsh/profiles/web/node_modules")) {
                val scope = File(root, "$modules/@deepseek-ai")
                requirePlainPath(root, scope, allowMissing = true)
                val link = File(scope, "dsh").toPath()
                if (!Files.isSymbolicLink(link) ||
                    Files.readSymbolicLink(link).toString() != "/opt/dsh/node_modules/@deepseek-ai/dsh") return true
            }
            // 官方插件页可在两次启动之间重新安装浅层依赖，仍由访客脚本按包清单判定能否接链。
            val web = File(root, "root/.dsh/profiles/web/node_modules/@deepseek-ai")
            return listOf("dsh-brand", "dsh-tool-subagent", "dsh-sdk-protocol").any {
                Files.isDirectory(File(web, it).toPath(), LinkOption.NOFOLLOW_LINKS)
            }
        }

        private fun ready(directory: File): JSONObject? {
            if (Files.isSymbolicLink(directory.toPath())) return null
            return read(File(directory, "ready.json"))?.takeIf {
                it.optString("version") == directory.name && it.optLong("bytes", -1) in 1L..(3L * 1024 * 1024 * 1024) &&
                    it.optString("sha256").matches(Regex("[0-9a-f]{64}")) &&
                    it.optString("abi").matches(Regex("[0-9]{1,6}")) && it.optString("arch") in setOf("arm64", "x64")
            }
        }

        private fun read(file: File): JSONObject? {
            if (!Files.exists(file.toPath(), LinkOption.NOFOLLOW_LINKS)) return null
            val parent = file.parentFile ?: throw RuntimeFailure("HARNESS_PATH_INVALID", "Harness 元数据路径无效")
            requirePlainPath(parent.parentFile ?: parent, file)
            if (!file.isFile || file.length() > 65536) throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "Harness 元数据不可用")
            return try { JSONObject(file.readText()) } catch (error: Exception) {
                throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "Harness 元数据损坏", error)
            }
        }

        private fun write(file: File, value: JSONObject) {
            val parent = file.parentFile ?: throw RuntimeFailure("HARNESS_PATH_INVALID", "Harness 状态路径无效")
            requirePlainPath(parent.parentFile ?: parent, file, allowMissing = true)
            if (!parent.isDirectory && !parent.mkdirs()) throw RuntimeFailure("HARNESS_PATH_INVALID", "无法创建 Harness 状态目录")
            val pending = Files.createTempFile(parent.toPath(), ".harness-state-", ".tmp").toFile()
            try {
                Os.chmod(pending.path, 0x180)
                java.io.FileOutputStream(pending).use { it.write(value.toString().toByteArray()); it.fd.sync() }
                Os.rename(pending.path, file.path)
            } finally { pending.delete() }
        }

        private fun requirePlainPath(root: File, target: File, allowMissing: Boolean = false) {
            val boundary = root.toPath().toAbsolutePath().normalize()
            val path = target.toPath().toAbsolutePath().normalize()
            if (!path.startsWith(boundary)) throw RuntimeFailure("HARNESS_PATH_INVALID", "Harness 路径无效")
            var cursor = boundary
            for (part in boundary.relativize(path)) {
                cursor = cursor.resolve(part)
                if (Files.isSymbolicLink(cursor) || (!allowMissing && !Files.exists(cursor, LinkOption.NOFOLLOW_LINKS))) {
                    throw RuntimeFailure("HARNESS_PATH_INVALID", "Harness 路径不可用")
                }
            }
        }
    }
}
