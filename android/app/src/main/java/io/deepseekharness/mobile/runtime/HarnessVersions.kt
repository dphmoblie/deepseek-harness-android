package io.deepseekharness.mobile.runtime

import android.content.Context
import android.system.Os
import androidx.webkit.WebViewCompat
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

    fun supportsIndependentFrontend(): Boolean =
        supportsIndependentFrontend(runCatching { WebViewCompat.getCurrentWebViewPackage(context)?.versionName }.getOrNull())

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
        return JSONObject().put("active", current).put("installed", entries)
            .put("environmentAvailable", environment != null)
            .put("bundledVersion", store.installedManifest()?.dshVersion ?: JSONObject.NULL)
    }

    /**
     * 安装一个上游 npm 版本。
     *
     * [onProgress] 收到的是阶段进度（阶段名 + 该阶段完成度），不是字节进度：npm 解析依赖、
     * 下 tarball 时不吐可用百分比，界面按阶段画条并显示已用时间。
     */
    fun install(version: String, onProgress: (String, Int) -> Unit = { _, _ -> }) {
        HarnessPackageCatalog.requireVersion(version)
        if (ready(File(versions, version)) != null) {
            onProgress("verify", 90)
            verify(version)
            onProgress("done", 100)
            return
        }
        val entry = HarnessPackageCatalog.list().firstOrNull { it.version == version }
            ?: throw RuntimeFailure("HARNESS_VERSION_UNAVAILABLE", "该版本没有官方 npm 安装包")
        run("install", version, entry.integrity, onProgress = onProgress)
        val directory = File(versions, version)
        val metadata = ready(directory) ?: throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "安装结果不完整")
        write(File(directory, "ready.json"), metadata)
    }

    fun verify(version: String) {
        requireInstalledVersion(version)
        run("verify", version)
    }

    private fun requireInstalledVersion(version: String) {
        HarnessPackageCatalog.requireVersion(version)
        if (ready(File(versions, version)) == null) throw RuntimeFailure("HARNESS_PACKAGE_INVALID", "Harness 包缺失或未安装完成")
    }

    /** 返回 false 时由控制器回到内置版本。校验通过后，接链错误仍交给用户处理。 */
    fun verifyAndPrepareForStart(version: String): Boolean {
        val stages = StartupPackageStages()
        return try {
            requireInstalledVersion(version)
            run("verifyAndPrepare", version, selected = true, stages = stages)
            true
        } catch (error: RuntimeFailure) {
            if (error.code == RuntimeSupervisor.START_CANCELLED_CODE) throw error
            if (stages.preparationDeadlineNanos != null) throw error
            false
        } catch (error: Exception) {
            if (stages.preparationDeadlineNanos != null) throw error
            false
        }
    }

    /** 先记旧默认值再切换；进程意外退出时下一次启动先恢复旧值。 */
    fun beginSwitch(version: String) {
        if (version != BUNDLED) verify(version)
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
    fun prepareProfile() { run("prepare", selected = true) }

    private fun run(
        operation: String,
        version: String? = null,
        integrity: String? = null,
        selected: Boolean = false,
        stages: StartupPackageStages? = null,
        onProgress: (String, Int) -> Unit = { _, _ -> },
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
        val argv = listOf("/opt/node/bin/node", "/root/.dsh-mobile/harness-packages.cjs", operation) + listOfNotNull(version, integrity)
        val launcher = if (selected) RuntimeLaunchResolver(context, store, includeCredentials = false, harnessVersion = version) else resolver
        val spec = launcher.launch(argv)
        stages?.beginVerification()
        val result = ProcessProbe.run(
            spec = spec,
            workingDirectory = store.currentRoot,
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
            progressEvent(line)?.let { (stage, percent) ->
                if (stage == "prepare") stages?.beginPreparation()
                onProgress(stage, percent)
            }
        }
        val payload = runCatching { JSONObject(result.output.trimEnd().lineSequence().lastOrNull().orEmpty()) }.getOrNull()
        if (!result.succeeded || payload == null || payload.has("error")) {
            val code = payload?.optString("error").takeIf { it in ERRORS } ?: "HARNESS_PACKAGE_FAILED"
            val stage = payload?.optString("stage").orEmpty()
            val message = when (code) {
                "HARNESS_ABI_MISMATCH" -> "该 Harness 版本与当前 Node.js 不兼容"
                "HARNESS_DEPENDENCY_MISMATCH" -> "上游核心依赖版本不一致，未激活此版本"
                "HARNESS_INTEGRITY_INVALID" -> "Harness 包完整性校验失败"
                "HARNESS_PROFILE_CONFLICT" -> "会话配置目录存在独立核心包，请先修复插件依赖"
                else -> "Harness 包操作失败，原版本仍保留；请查看运行时诊断后重试"
            }
            // 访客侧已把 npm 输出压成一行、抹掉 URL 与路径；带出来用户和诊断日志才看得到原因。
            val detail = payload?.optString("detail").orEmpty().trim().take(300)
            val prefix = STAGE_LABELS[stage]?.let { "停在「$it」阶段：" } ?: ""
            val text = if (detail.isEmpty()) "$prefix$message" else "$prefix$message（$detail）"
            store.diagnostics.record(
                DiagnosticLevel.WARN,
                DiagnosticEvent.RUNTIME_PHASE,
                buildMap {
                    put("phase", "harness-package")
                    put("result", "failed")
                    put("code", code)
                    if (stage.isNotEmpty()) put("stage", stage)
                    if (detail.isNotEmpty()) put("detail", detail)
                },
            )
            throw RuntimeFailure(if (result.timedOut) "HARNESS_PACKAGE_TIMEOUT" else code, text)
        }
        return payload
    }

    companion object {
        /** npm 前端不经打包降级，当前官方产物里的静态初始化块要求 Chromium 94。 */
        internal fun supportsIndependentFrontend(version: String?): Boolean =
            version?.substringBefore('.')?.toIntOrNull()?.let { it >= 94 } == true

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
         * 切换时也先恢复旧选择；目标包仍由 [verify] 严格校验。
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

        private fun ready(directory: File): JSONObject? {
            if (Files.isSymbolicLink(directory.toPath())) return null
            return read(File(directory, "ready.json"))?.takeIf { it.optString("version") == directory.name && it.optLong("bytes", -1) >= 0 }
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
