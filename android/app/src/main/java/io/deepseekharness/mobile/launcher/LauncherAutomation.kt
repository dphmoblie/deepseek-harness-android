package io.deepseekharness.mobile.launcher

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Looper
import android.provider.OpenableColumns
import android.provider.Settings
import io.deepseekharness.mobile.accessibility.*
import io.deepseekharness.mobile.overlay.OverlayCoordinator
import io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost
import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.virtualscreen.VirtualScreenActivity
import io.deepseekharness.mobile.virtualscreen.VirtualScreenAgentStarter
import io.deepseekharness.mobile.virtualscreen.VirtualScreenPipController
import io.deepseekharness.mobile.virtualscreen.VirtualScreenPreferences
import io.deepseekharness.mobile.virtualscreen.VirtualScreenService
import io.deepseekharness.mobile.virtualscreen.VirtualScreenStart
import io.deepseekharness.mobile.virtualscreen.VirtualScreenWorkflowRecorder
import org.json.JSONArray
import org.json.JSONObject
import java.io.FilterInputStream

internal data class MaaPackageItem(
    val id: String,
    val title: String,
    val version: String,
    val count: Int,
    val packageName: String = "",
    val builtinNodeCount: Int = 0,
    val externalNodeCount: Int = 0,
    val groupCount: Int = 0,
    val presetCount: Int = 0,
)

internal data class MaaSelection(
    val id: String,
    val target: String,
    val tasks: List<String>,
    val selectedTasks: List<String> = emptyList(),
    val preset: String = "",
)

internal data class MaaGroupSpec(val name: String, val label: String)
internal data class MaaPresetTaskSpec(val name: String, val enabled: Boolean, val option: JSONObject?)
internal data class MaaPresetSpec(val name: String, val label: String, val tasks: List<MaaPresetTaskSpec>)
internal data class MaaTaskEntrySpec(val name: String, val label: String, val groups: List<String>)
internal data class MaaOptionCaseSpec(val name: String, val label: String)
internal data class MaaOptionInputSpec(val name: String, val label: String, val defaultValue: String)
internal data class MaaOptionSpecUi(
    val id: String,
    val type: String,
    val label: String,
    val description: String,
    val cases: List<MaaOptionCaseSpec>,
    val inputs: List<MaaOptionInputSpec>,
    val defaultCaseRaw: Any?,
)
internal data class MaaGraphNodeUi(
    val id: String,
    val recognition: String,
    val action: String,
    val focus: String,
    val next: List<String>,
    val interrupt: List<String>,
    val onError: List<String>,
    val custom: String?,
    val externalCustom: Boolean,
    val overridden: Boolean,
)

internal data class MaaPackageDetail(
    val id: String,
    val title: String,
    val version: String,
    val description: String,
    val task: String,
    val state: JSONObject,
    val tasks: List<MaaTaskEntrySpec>,
    val groups: List<MaaGroupSpec>,
    val presets: List<MaaPresetSpec>,
    val options: Map<String, MaaOptionSpecUi>,
    val activeOptions: List<String>,
    val graph: List<MaaGraphNodeUi>,
    val builtinNodeCount: Int,
    val externalNodeCount: Int,
) {
    fun stateCopy(): JSONObject = JSONObject(state.toString())
}

internal data class MaaLogEntryUi(
    val atMs: Long,
    val task: String,
    val node: String,
    val event: String,
    val tier: String,
    val score: Double?,
    val detail: String,
)

internal data class MaaProgress(
    val id: String?,
    val status: String,
    val task: String,
    val step: String,
    val active: Boolean,
    val mode: String = "single_task",
    val packageName: String = "",
    val focus: String = "",
    val taskIndex: Int = 0,
    val taskTotal: Int = 0,
    val fallbackTier: String = "",
    val candidates: List<String> = emptyList(),
    val logs: List<MaaLogEntryUi> = emptyList(),
)

internal data class MaaConflict(
    val packageId: String,
    val mode: String,
    val task: String?,
    val occupyingPackage: String,
    val requestedPackage: String,
    val width: Int,
    val height: Int,
)

internal data class AutomationRuleSummaryUi(
    val id: String,
    val name: String,
    val enabled: Boolean,
    val actionSummary: String,
    val selectorCount: Int = 1,
    val maxActions: Int = 1,
)

internal data class AppConfigStateUi(
    val packageName: String,
    val config: AccessibilityAppConfig,
    val corruptMessage: String? = null,
    val allowed: Boolean = true,
)

/** 所有导入走运行时的流式校验和原子发布。选择文件不会开启自动化，也不会自行运行。 */
internal class LauncherAutomation(private val app: Context) {
    private val packages get() = MaaResourcePackageStore(app.filesDir)

    fun list(): List<MaaPackageItem> {
        val rows = packages.list()
        return List(rows.length()) { i ->
            val row = rows.getJSONObject(i)
            MaaPackageItem(
                id = row.getString("id"),
                title = row.optString("title", row.getString("id")).take(200),
                version = row.optString("version").take(64),
                count = row.optInt("taskCount"),
                packageName = row.optString("packageName").take(160),
                builtinNodeCount = row.optInt("builtinNodeCount"),
                externalNodeCount = row.optInt("externalNodeCount"),
                groupCount = row.optInt("groupCount"),
                presetCount = row.optInt("presetCount"),
            )
        }
    }

    fun importPackage(uri: Uri, onProgress: ((Int) -> Unit)? = null) {
        require(uri.scheme == "content" && !uri.authority.isNullOrBlank())
        val resolver = app.contentResolver
        var totalSize = -1L
        resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use {
            if (it.moveToFirst() && !it.isNull(0)) totalSize = it.getLong(0)
        }
        onProgress?.invoke(5)
        val raw = resolver.openInputStream(uri) ?: throw RuntimeFailure("MAA_IMPORT_FAILED", "无法读取配置包")
        var readBytes = 0L
        var lastPct = 5
        val counting = object : FilterInputStream(raw) {
            private fun bump(n: Int) {
                if (n <= 0) return
                readBytes += n
                val pct = if (totalSize > 0L) {
                    (5 + (readBytes.coerceAtMost(totalSize) * 82L / totalSize).toInt()).coerceIn(5, 88)
                } else {
                    (5 + (78.0 * (1.0 - kotlin.math.exp(-readBytes / (1024.0 * 1024.0 * 3.0)))).toInt()).coerceIn(5, 84)
                }
                if (pct > lastPct) {
                    lastPct = pct
                    onProgress?.invoke(pct)
                }
            }
            override fun read(): Int = super.read().also { if (it >= 0) bump(1) }
            override fun read(b: ByteArray, off: Int, len: Int): Int = super.read(b, off, len).also { bump(it) }
        }
        counting.use { packages.importZip(it) }
        onProgress?.invoke(96)
    }

    fun importInboxPackage() {
        packages.importInboxZip(app.filesDir)
    }

    fun importWorkflowUri(uri: Uri, onProgress: ((Int) -> Unit)? = null) {
        require(uri.scheme == "content" && !uri.authority.isNullOrBlank())
        onProgress?.invoke(15)
        val raw = app.contentResolver.openInputStream(uri)?.use { stream ->
            val out = java.io.ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
                val n = stream.read(buf)
                if (n < 0) break
                total += n
                if (total > MAX_WORKFLOW_BUNDLE_BYTES) {
                    throw RuntimeFailure("AUTOMATION_WORKFLOW_INVALID", "工作流文件过大")
                }
                out.write(buf, 0, n)
            }
            onProgress?.invoke(65)
            out.toByteArray().toString(Charsets.UTF_8)
        } ?: throw RuntimeFailure("AUTOMATION_WORKFLOW_INVALID", "无法读取工作流文件")
        WorkflowBundleImporter.importJson(AutomationWorkflowPreferences.from(app), raw, disallowPackage = app.packageName)
        onProgress?.invoke(100)
    }

    fun importStagedWorkflowsIfPresent() {
        val dir = java.io.File(app.filesDir, "pending_workflow_imports")
        if (!dir.isDirectory || java.nio.file.Files.isSymbolicLink(dir.toPath())) return
        val store = AutomationWorkflowPreferences.from(app)
        val files = dir.listFiles()
            ?.filter { !java.nio.file.Files.isSymbolicLink(it.toPath()) && it.isFile && it.name.endsWith(".json") }
            ?.sortedBy { it.name }
            .orEmpty()
        for (file in files) {
            runCatching {
                if (file.length() in 2L..MAX_WORKFLOW_BUNDLE_BYTES) {
                    WorkflowBundleImporter.importJson(store, file.readText(Charsets.UTF_8), disallowPackage = app.packageName)
                }
            }
            file.delete()
        }
        if (dir.listFiles().isNullOrEmpty()) dir.delete()
    }

    fun selection(id: String): MaaSelection {
        val store = packages
        val parser = MaaPipelineParser(store.directory(id))
        val state = store.state(id)
        val allTasks = parser.tasks.keys.toList()
        val chosen = state.optJSONArray("selected")?.let { arr ->
            List(arr.length()) { arr.optString(it) }.filter { it.isNotBlank() && it in parser.tasks }.toSet()
        }.orEmpty()
        val ordered = state.optJSONArray("order")?.let { arr ->
            List(arr.length()) { arr.optString(it) }.filter { it in chosen }
        }.orEmpty().ifEmpty { allTasks.filter { it in chosen } }
        return MaaSelection(
            id = id,
            target = state.optString("packageName"),
            tasks = allTasks,
            selectedTasks = ordered,
            preset = state.optString("preset").take(80),
        )
    }

    fun detail(id: String, task: String? = null, draft: JSONObject? = null): MaaPackageDetail {
        val raw = packages.detail(id, task, draft)
        val state = raw.optJSONObject("state") ?: JSONObject()
        val tasksArr = raw.optJSONArray("tasks") ?: JSONArray()
        val tasks = List(tasksArr.length()) { i ->
            val obj = tasksArr.getJSONObject(i)
            val name = obj.optString("name")
            val label = obj.optString("label").ifBlank { name }
            val gRaw = obj.opt("group")
            val groups = when (gRaw) {
                is String -> if (gRaw.isNotBlank()) listOf(gRaw) else emptyList()
                is JSONArray -> List(gRaw.length()) { j -> gRaw.optString(j) }.filter { it.isNotBlank() }
                else -> emptyList()
            }
            MaaTaskEntrySpec(name, label, groups)
        }
        val groupsArr = raw.optJSONArray("groups") ?: JSONArray()
        val groups = List(groupsArr.length()) { i ->
            val obj = groupsArr.getJSONObject(i)
            val name = obj.optString("name")
            MaaGroupSpec(name, obj.optString("label").ifBlank { name })
        }
        val presetsArr = raw.optJSONArray("presets") ?: JSONArray()
        val presets = List(presetsArr.length()) { i ->
            val obj = presetsArr.getJSONObject(i)
            val name = obj.optString("name")
            val tArr = obj.optJSONArray("task") ?: JSONArray()
            val pTasks = List(tArr.length()) { j ->
                val item = tArr.optJSONObject(j)
                MaaPresetTaskSpec(
                    name = item?.optString("name").orEmpty(),
                    enabled = item?.optBoolean("enabled", true) ?: true,
                    option = item?.optJSONObject("option"),
                )
            }.filter { it.name.isNotBlank() }
            MaaPresetSpec(name, obj.optString("label").ifBlank { name }, pTasks)
        }
        val optionsObj = raw.optJSONObject("options") ?: JSONObject()
        val options = linkedMapOf<String, MaaOptionSpecUi>()
        val optKeys = optionsObj.keys()
        while (optKeys.hasNext()) {
            val optId = optKeys.next()
            val spec = optionsObj.optJSONObject(optId) ?: continue
            val casesArr = spec.optJSONArray("cases") ?: JSONArray()
            val cases = List(casesArr.length()) { j ->
                val c = casesArr.optJSONObject(j)
                val cname = c?.optString("name").orEmpty()
                MaaOptionCaseSpec(cname, c?.optString("label").orEmpty().ifBlank { cname })
            }.filter { it.name.isNotBlank() }
            val inputsArr = spec.optJSONArray("inputs") ?: JSONArray()
            val inputs = List(inputsArr.length()) { j ->
                val inp = inputsArr.optJSONObject(j)
                val iname = inp?.optString("name").orEmpty()
                MaaOptionInputSpec(
                    name = iname,
                    label = inp?.optString("label").orEmpty().ifBlank { iname },
                    defaultValue = inp?.optString("default").orEmpty(),
                )
            }.filter { it.name.isNotBlank() }
            options[optId] = MaaOptionSpecUi(
                id = optId,
                type = spec.optString("type").ifBlank { "select" },
                label = spec.optString("label").ifBlank { optId },
                description = spec.optString("description"),
                cases = cases,
                inputs = inputs,
                defaultCaseRaw = spec.opt("default_case"),
            )
        }
        val activeArr = raw.optJSONArray("active") ?: JSONArray()
        val activeOptions = List(activeArr.length()) { activeArr.optString(it) }.filter { it.isNotBlank() }
        val graphArr = raw.optJSONArray("graph") ?: JSONArray()
        val graph = List(graphArr.length()) { i ->
            val node = graphArr.getJSONObject(i)
            fun strList(key: String) = node.optJSONArray(key)?.let { a -> List(a.length()) { a.optString(it) }.filter { it.isNotBlank() } }.orEmpty()
            val sources = strList("sources")
            MaaGraphNodeUi(
                id = node.optString("id"),
                recognition = node.optString("recognition"),
                action = node.optString("action"),
                focus = node.optString("focus"),
                next = strList("next"),
                interrupt = strList("interrupt"),
                onError = strList("on_error"),
                custom = node.optString("custom").takeIf { it.isNotBlank() && it != "null" },
                externalCustom = node.optBoolean("externalCustom", false),
                overridden = sources.isNotEmpty(),
            )
        }
        return MaaPackageDetail(
            id = id,
            title = raw.optString("title", id).take(200),
            version = raw.optString("version").take(64),
            description = raw.optString("description").take(500),
            task = raw.optString("task"),
            state = state,
            tasks = tasks,
            groups = groups,
            presets = presets,
            options = options,
            activeOptions = activeOptions,
            graph = graph,
            builtinNodeCount = raw.optInt("builtinNodeCount"),
            externalNodeCount = raw.optInt("externalNodeCount"),
        )
    }

    fun saveMaaState(id: String, state: JSONObject?) {
        packages.save(id, state)
    }

    fun deleteMaaPackage(id: String) {
        if (MaaAutomationRunner.isRunning()) throw RuntimeFailure("WORKFLOW_BUSY", "请先停止正在执行的任务")
        packages.delete(id)
    }

    fun runMaa(id: String, mode: String, task: String?, forceSwitch: Boolean): MaaConflict? {
        requireEnabled()
        if (MaaAutomationRunner.isRunning()) throw RuntimeFailure("WORKFLOW_BUSY", "请先停止正在执行的任务")
        val result = MaaAutomationRunner.startSingle(
            context = app,
            packageId = id,
            taskName = task,
            mode = mode,
            showOverlay = true,
            forceSwitch = forceSwitch,
        )
        val conflict = result.optJSONObject("conflict") ?: return null
        return MaaConflict(
            packageId = id,
            mode = mode,
            task = task,
            occupyingPackage = conflict.optString("occupyingPackage"),
            requestedPackage = conflict.optString("requestedPackage"),
            width = conflict.optInt("width", 0),
            height = conflict.optInt("height", 0),
        )
    }

    fun controlMaa(action: String) {
        synchronized(workflowActivityLock) {
            when (action) {
                "pause" -> MaaAutomationRunner.pause()
                "resume" -> { requireEnabled(); MaaAutomationRunner.resume() }
                "stop" -> MaaAutomationRunner.stop()
                "skip" -> MaaAutomationRunner.skipCurrent()
                else -> throw RuntimeFailure("WORKFLOW_INVALID", "无效操作")
            }
        }
    }

    fun runs(packageId: String? = null): List<PastRun> {
        val rows = MaaAutomationRunner.history(app, packageId, 60).getJSONArray("runs")
        return List(rows.length()) { i -> AutomationHistory.row(rows.getJSONObject(i)) }
    }

    fun events(id: String): RunDetail = AutomationHistory.detail(id, MaaAutomationRunner.historyDetail(app, id, 600))

    fun failureFrameBytes(runId: String, index: Int): ByteArray? {
        val payload = MaaAutomationRunner.failureFrame(app, runId, index)
        val b64 = payload.optString("base64").ifBlank { payload.optString("imageBase64") }
        if (b64.isBlank()) return null
        return runCatching { android.util.Base64.decode(b64, android.util.Base64.DEFAULT) }.getOrNull()
    }

    fun progress(): MaaProgress = synchronized(workflowActivityLock) {
        val row = MaaAutomationRunner.snapshotJson()
        val cArr = row.optJSONArray("candidates") ?: JSONArray()
        val candidates = List(cArr.length()) { cArr.optString(it) }.filter { it.isNotBlank() }
        val lArr = row.optJSONArray("logs") ?: JSONArray()
        val logs = List(lArr.length()) { i ->
            val e = lArr.optJSONObject(i)
            MaaLogEntryUi(
                atMs = e?.optLong("atMs") ?: 0L,
                task = e?.optString("task").orEmpty(),
                node = e?.optString("node").orEmpty(),
                event = e?.optString("event").orEmpty(),
                tier = e?.optString("tier").orEmpty(),
                score = if (e != null && e.has("score") && !e.isNull("score")) e.optDouble("score") else null,
                detail = e?.optString("detail").orEmpty(),
            )
        }
        MaaProgress(
            id = MaaAutomationRunner.activeRunId(),
            status = row.optString("status", "idle"),
            task = row.optString("taskName").take(200),
            step = row.optString("activeNode").take(200),
            active = row.optBoolean("active", false),
            mode = row.optString("mode", "single_task"),
            packageName = row.optString("packageName"),
            focus = row.optString("focus"),
            taskIndex = row.optInt("taskIndex", 0),
            taskTotal = row.optInt("taskTotal", 0),
            fallbackTier = row.optString("fallbackTier"),
            candidates = candidates,
            logs = logs,
        )
    }

    fun resolveLiveSurfaceHost(): String {
        val service = VirtualScreenService.current
        val active = service?.state()?.optBoolean("active") == true
        val resolved = when {
            service != null && service.isOverlayVisible() -> VirtualScreenSurfaceHost.OVERLAY
            VirtualScreenActivity.isActiveInPip() -> VirtualScreenSurfaceHost.PIP
            VirtualScreenActivity.isActiveFullscreen() -> VirtualScreenSurfaceHost.FULLSCREEN
            !active && (OverlayCoordinator.activeHost == VirtualScreenSurfaceHost.OVERLAY ||
                OverlayCoordinator.activeHost == VirtualScreenSurfaceHost.PIP) -> {
                OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE)
                VirtualScreenSurfaceHost.INLINE
            }
            else -> VirtualScreenSurfaceHost.INLINE
        }
        return resolved.wire
    }

    fun validateHostPreconditions(hostWire: String) {
        val host = VirtualScreenSurfaceHost.entries.firstOrNull { it.wire == hostWire } ?: VirtualScreenSurfaceHost.INLINE
        when (host) {
            VirtualScreenSurfaceHost.OVERLAY -> {
                if (Build.VERSION.SDK_INT < 29) {
                    throw RuntimeFailure("VIRTUAL_SCREEN_UNSUPPORTED", "副屏需要 Android 10 或更高版本")
                }
                if (!Settings.canDrawOverlays(app)) {
                    throw RuntimeFailure("OVERLAY_PERMISSION_REQUIRED", "请先授予悬浮窗权限")
                }
            }
            VirtualScreenSurfaceHost.PIP -> {
                if (Build.VERSION.SDK_INT < 29) {
                    throw RuntimeFailure("VIRTUAL_SCREEN_UNSUPPORTED", "副屏需要 Android 10 或更高版本")
                }
                if (!VirtualScreenPipController.isSupported(app)) {
                    throw RuntimeFailure("PIP_UNAVAILABLE", "当前设备不支持画中画模式")
                }
            }
            VirtualScreenSurfaceHost.FULLSCREEN -> {
                if (Build.VERSION.SDK_INT < 29) {
                    throw RuntimeFailure("VIRTUAL_SCREEN_UNSUPPORTED", "副屏需要 Android 10 或更高版本")
                }
            }
            VirtualScreenSurfaceHost.INLINE -> Unit
        }
    }

    fun needsVirtualScreenStart(hostWire: String): Boolean {
        val host = VirtualScreenSurfaceHost.entries.firstOrNull { it.wire == hostWire } ?: VirtualScreenSurfaceHost.INLINE
        if (host != VirtualScreenSurfaceHost.OVERLAY && host != VirtualScreenSurfaceHost.PIP) return false
        return VirtualScreenService.current?.state()?.optBoolean("active") != true
    }

    fun ensureVirtualScreenReady(targetPackage: String?, widthPx: Int, heightPx: Int) {
        if (VirtualScreenService.current?.state()?.optBoolean("active") == true) return
        val pkg = targetPackage?.trim().orEmpty()
        if (pkg.isBlank()) {
            throw RuntimeFailure("VIRTUAL_SCREEN_NOT_RUNNING", "副屏尚未启动")
        }
        val spec = if (widthPx > 0 && heightPx > 0) {
            VirtualScreenStart.workflow(widthPx, heightPx, VirtualScreenPreferences.read(app))
        } else null
        val params = JSONObject()
            .put("packageName", pkg)
            .put("switchIfActive", false)
            .put("showOverlay", false)
            .put("waitReadyMs", 8_000)
        val result = VirtualScreenAgentStarter.start(app, params.toString(), spec)
        if (!result.ok) {
            throw RuntimeFailure(
                result.errorCode?.takeIf { it.isNotBlank() } ?: "VIRTUAL_SCREEN_NOT_RUNNING",
                result.text.ifBlank { "副屏启动未完成" },
            )
        }
        if (VirtualScreenService.current?.state()?.optBoolean("active") != true) {
            throw RuntimeFailure("VIRTUAL_SCREEN_NOT_RUNNING", "副屏尚未就绪")
        }
    }

    fun applySurfaceHostOnMain(activity: Activity?, hostWire: String): String {
        check(Looper.myLooper() == Looper.getMainLooper())
        val host = VirtualScreenSurfaceHost.entries.firstOrNull { it.wire == hostWire } ?: VirtualScreenSurfaceHost.INLINE
        val service = VirtualScreenService.current
        when (host) {
            VirtualScreenSurfaceHost.OVERLAY -> {
                if (!Settings.canDrawOverlays(app)) {
                    OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE)
                    throw RuntimeFailure("OVERLAY_PERMISSION_REQUIRED", "请先授予悬浮窗权限")
                }
                val liveService = service?.takeIf { it.state().optBoolean("active") } ?: run {
                    OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE)
                    throw RuntimeFailure("VIRTUAL_SCREEN_NOT_RUNNING", "副屏尚未启动")
                }
                OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.OVERLAY)
                VirtualScreenActivity.dismissIfActive()
                try {
                    liveService.showOverlay()
                } catch (error: Throwable) {
                    OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE)
                    val msg = error.message.orEmpty()
                    val code = when {
                        "悬浮窗权限" in msg -> "OVERLAY_PERMISSION_REQUIRED"
                        "尚未就绪" in msg -> "VIRTUAL_SCREEN_NOT_RUNNING"
                        else -> "VIRTUAL_SCREEN_UNAVAILABLE"
                    }
                    throw RuntimeFailure(code, msg.ifBlank { "无法打开副屏悬浮小窗" }, error)
                }
                if (!liveService.isOverlayVisible()) {
                    OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE)
                    throw RuntimeFailure("VIRTUAL_SCREEN_UNAVAILABLE", "副屏悬浮小窗未能显示")
                }
                return VirtualScreenSurfaceHost.OVERLAY.wire
            }
            VirtualScreenSurfaceHost.FULLSCREEN -> {
                val act = activity ?: throw RuntimeFailure("ACTIVITY_UNAVAILABLE", "当前没有可用的页面")
                service?.hideOverlay(VirtualScreenSurfaceHost.FULLSCREEN)
                OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.FULLSCREEN)
                act.startActivity(Intent(act, VirtualScreenActivity::class.java))
                return VirtualScreenSurfaceHost.FULLSCREEN.wire
            }
            VirtualScreenSurfaceHost.PIP -> {
                if (!VirtualScreenPipController.isSupported(app)) {
                    OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE)
                    throw RuntimeFailure("PIP_UNAVAILABLE", "当前设备不支持画中画模式")
                }
                val liveService = service?.takeIf { it.state().optBoolean("active") } ?: run {
                    OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE)
                    throw RuntimeFailure("VIRTUAL_SCREEN_NOT_RUNNING", "副屏尚未启动")
                }
                liveService.hideOverlay(VirtualScreenSurfaceHost.PIP)
                OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.PIP)
                if (!VirtualScreenActivity.requestPipIfActive()) {
                    val act = activity ?: run {
                        OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE)
                        throw RuntimeFailure("ACTIVITY_UNAVAILABLE", "当前没有可用的页面")
                    }
                    act.startActivity(
                        Intent(act, VirtualScreenActivity::class.java)
                            .putExtra(VirtualScreenActivity.EXTRA_ENTER_PIP, true),
                    )
                }
                return VirtualScreenSurfaceHost.PIP.wire
            }
            VirtualScreenSurfaceHost.INLINE -> {
                service?.hideOverlay(VirtualScreenSurfaceHost.INLINE)
                VirtualScreenActivity.dismissIfActive()
                OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE)
                return VirtualScreenSurfaceHost.INLINE.wire
            }
        }
    }

    // ── 自建工作流队列、录制、修订补丁、多应用批跑与规则 ──────────────────────────

    fun getAppQueue(packageName: String): AutomationAppQueueConfig =
        AutomationWorkflowStore.getQueue(AutomationWorkflowPreferences.from(app), packageName)

    fun saveAppQueue(config: AutomationAppQueueConfig): AutomationAppQueueConfig =
        AutomationWorkflowStore.saveQueue(AutomationWorkflowPreferences.from(app), config)

    fun startAppQueue(packageName: String): JSONObject {
        requireEnabled()
        return AutomationWorkflowRunner.startQueue(app, packageName, showOverlay = true)
    }

    fun skipWorkflowQueue(): JSONObject = AutomationWorkflowRunner.skipCurrentWorkflowInQueue()

    fun getWorkflow(id: String): AutomationWorkflow? =
        AutomationWorkflowStore.get(AutomationWorkflowPreferences.from(app), id)

    fun toggleWorkflowEnabled(id: String, enabled: Boolean): AutomationWorkflow {
        val store = AutomationWorkflowPreferences.from(app)
        val current = AutomationWorkflowStore.get(store, id) ?: throw RuntimeFailure("WORKFLOW_CHANGED", "工作流已变更，请刷新")
        return AutomationWorkflowStore.save(
            store,
            AutomationWorkflowStore.MODE_UPDATE,
            current.copy(enabled = enabled, updatedAtMs = System.currentTimeMillis()),
        )
    }

    fun deleteWorkflow(id: String) {
        if (AutomationWorkflowRunner.isRunning()) throw RuntimeFailure("WORKFLOW_BUSY", "请先停止正在执行的任务")
        AutomationWorkflowStore.delete(AutomationWorkflowPreferences.from(app), id)
    }

    fun listWorkflowRevisions(id: String): List<WorkflowRevision> =
        AutomationWorkflowStore.listRevisions(AutomationWorkflowPreferences.from(app), id)

    fun rollbackWorkflow(id: String, targetRevision: String): AutomationWorkflow =
        AutomationWorkflowStore.rollback(AutomationWorkflowPreferences.from(app), id, targetRevision)

    fun resolveWorkflowPatch(id: String, patchId: String, action: String): AutomationWorkflow =
        AutomationWorkflowStore.resolvePatch(AutomationWorkflowPreferences.from(app), id, patchId, action)

    fun revertWorkflowPatch(id: String, revision: String): AutomationWorkflow =
        AutomationWorkflowStore.revertPatch(AutomationWorkflowPreferences.from(app), id, revision)

    fun recordingState(): JSONObject = VirtualScreenWorkflowRecorder.stateJson()

    fun startRecording(
        packageName: String,
        workflowName: String?,
        width: Int,
        height: Int,
        showOverlay: Boolean,
        openPreview: Boolean,
        activity: Activity?,
    ): JSONObject {
        val cleanPkg = packageName.trim()
        if (!AccessibilityAutomationPolicy.validPackage(cleanPkg) || cleanPkg == app.packageName) {
            throw RuntimeFailure("AUTOMATION_WORKFLOW_INVALID", "目标应用包名无效")
        }
        if (!AccessibilityAutomationStore.packageAllowed(app, cleanPkg)) {
            throw RuntimeFailure("AUTOMATION_APP_NOT_ALLOWED", "目标应用不在授权白名单内")
        }
        val canvas = if (width <= 0 && height <= 0) null else {
            VirtualScreenStart.workflow(width, height, VirtualScreenPreferences.read(app))
                ?: throw RuntimeFailure("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", "副屏画布尺寸无效")
        }
        val state = VirtualScreenWorkflowRecorder.startCurrent(
            app,
            workflowName?.trim()?.takeIf { it.isNotEmpty() },
            cleanPkg,
            startIfNeeded = true,
            showOverlay = showOverlay,
            canvas = canvas,
        )
        if (openPreview && activity != null) {
            activity.runOnUiThread {
                runCatching { activity.startActivity(Intent(activity, VirtualScreenActivity::class.java)) }
            }
        }
        return state
    }

    fun stopRecording(save: Boolean, discard: Boolean, workflowName: String?): Pair<JSONObject, AutomationWorkflow?> {
        val saved = VirtualScreenWorkflowRecorder.stop(
            app,
            save = save,
            workflowName = workflowName?.trim()?.takeIf { it.isNotEmpty() },
            description = null,
            discard = discard,
        )
        return VirtualScreenWorkflowRecorder.stateJson() to saved
    }

    fun preflightMultiApp(selectedPackages: List<String>, maaPackages: List<MaaPackageItem>): JSONObject {
        val rawItems = selectedPackages.map { pkg ->
            val maa = maaPackages.firstOrNull { it.packageName == pkg }
            if (maa != null) MultiAppBatchItem(packageName = pkg, kind = "maa", packageId = maa.id)
            else MultiAppBatchItem(packageName = pkg, kind = "native")
        }
        val resolved = MaaAutomationRunner.resolveBatchItems(app, rawItems)
        return MaaAutomationRunner.preflightBatch(app, resolved).toJson()
    }

    fun startMultiAppBatch(selectedPackages: List<String>, maaPackages: List<MaaPackageItem>, policyWire: String): JSONObject {
        requireEnabled()
        val rawItems = selectedPackages.map { pkg ->
            val maa = maaPackages.firstOrNull { it.packageName == pkg }
            if (maa != null) MultiAppBatchItem(packageName = pkg, kind = "maa", packageId = maa.id)
            else MultiAppBatchItem(packageName = pkg, kind = "native")
        }
        val policy = AutomationFallbackPolicy(multiAppPolicy = policyWire)
        return MaaAutomationRunner.startBatch(app, rawItems, policy, showOverlay = true)
    }

    fun readServiceStatus(): String = AccessibilityAutomationStore.serviceStatus(app)

    fun readRulePackages(): List<String> = AutomationRuleStore.packages(AutomationRulePreferences.from(app))

    fun readAppConfigState(packageName: String): AppConfigStateUi {
        val allowed = AccessibilityAutomationStore.packageAllowed(app, packageName)
        return when (val r = AccessibilityAppConfigStore.read(app, packageName)) {
            is AccessibilityAppConfigRead.Ok -> AppConfigStateUi(packageName, r.config, null, allowed)
            is AccessibilityAppConfigRead.Corrupt -> AppConfigStateUi(packageName, r.config, r.message, allowed)
        }
    }

    fun saveAppConfigState(packageName: String, config: AccessibilityAppConfig): AppConfigStateUi {
        AccessibilityAppConfigStore.write(app, packageName, config)
        return readAppConfigState(packageName)
    }

    fun readAppAutomationPaused(packageName: String): Boolean = readAppConfigState(packageName).config.paused

    fun setAppAutomationPaused(packageName: String, paused: Boolean): Boolean {
        val current = readAppConfigState(packageName).config
        AccessibilityAppConfigStore.write(app, packageName, current.copy(paused = paused))
        return paused
    }

    fun readAppRules(packageName: String): List<AutomationRuleSummaryUi> {
        val store = AutomationRulePreferences.from(app)
        return when (val r = AutomationRuleStore.readPackage(store, packageName)) {
            is AutomationRuleStore.PackageRead.Ok -> r.rules.map { rule ->
                AutomationRuleSummaryUi(
                    id = rule.id,
                    name = rule.id,
                    enabled = rule.enabled,
                    actionSummary = rule.action.type,
                    selectorCount = rule.selectors.size,
                    maxActions = rule.maxActions,
                )
            }
            is AutomationRuleStore.PackageRead.Corrupt -> emptyList()
        }
    }

    fun readAppRuleFull(packageName: String, ruleId: String): AutomationRule? {
        val store = AutomationRulePreferences.from(app)
        return when (val r = AutomationRuleStore.readPackage(store, packageName)) {
            is AutomationRuleStore.PackageRead.Ok -> r.rules.firstOrNull { it.id == ruleId }
            is AutomationRuleStore.PackageRead.Corrupt -> null
        }
    }

    fun saveAppRule(packageName: String, mode: String, rule: AutomationRule): List<AutomationRuleSummaryUi> {
        val store = AutomationRulePreferences.from(app)
        val current = when (val r = AutomationRuleStore.readPackage(store, packageName)) {
            is AutomationRuleStore.PackageRead.Ok -> r.rules
            is AutomationRuleStore.PackageRead.Corrupt -> emptyList()
        }
        val validated = rule.validated()
        val updated = if (mode == "update") {
            current.map { if (it.id == validated.id) validated else it }
        } else {
            if (current.any { it.id == validated.id }) {
                throw AutomationRuleException(AutomationRuleCodes.FIELD_INVALID, "规则标识已存在：${validated.id}")
            }
            current + validated
        }
        AutomationRuleStore.savePackage(store, packageName, updated)
        return readAppRules(packageName)
    }

    fun readSessionRuns(): JSONObject {
        val service = DeepSeekAccessibilityService.current()
        val runs = JSONArray()
        for (record in service?.automationRunSnapshot(null, AutomationRunLogPolicy.MAX_RECORDS_PER_PACKAGE).orEmpty()) {
            runs.put(
                JSONObject()
                    .put("atMs", record.atMs)
                    .put("ruleId", record.ruleId)
                    .put("action", record.action)
                    .put("code", record.code)
                    .put("message", AutomationSkipMessages.messageOrNull(record.code) ?: JSONObject.NULL)
                    .put("ok", record.ok)
                    .put("performed", record.performed)
                    .put("degraded", record.degraded),
            )
        }
        val blocked = JSONArray()
        for (entry in service?.automationBlockedSnapshot(null, AutomationRunLogPolicy.MAX_BLOCKED_CODES).orEmpty()) {
            blocked.put(
                JSONObject()
                    .put("code", entry.code)
                    .put("count", entry.count)
                    .put("message", AutomationSkipMessages.messageOrNull(entry.code) ?: JSONObject.NULL),
            )
        }
        return JSONObject()
            .put("connected", service != null)
            .put("nowElapsedMs", android.os.SystemClock.elapsedRealtime())
            .put("dropped", service?.automationDroppedCount() ?: 0)
            .put("runs", runs)
            .put("blocked", blocked)
    }

    fun readAutomationTaskState(): JSONObject {
        val service = DeepSeekAccessibilityService.current()
        val task = service?.currentAutomationTask()?.takeIf { it.taskId.isNotEmpty() }
        return JSONObject()
            .put("connected", service != null)
            .put("task", task?.let {
                JSONObject()
                    .put("taskId", it.taskId)
                    .put("status", it.status)
                    .put("packageName", it.packageName)
                    .put("stepCount", it.steps.size)
            } ?: JSONObject.NULL)
    }

    fun cancelAutomationTask(): JSONObject {
        DeepSeekAccessibilityService.current()?.cancelAutomationTask()
        return readAutomationTaskState()
    }

    fun setAppRuleEnabled(packageName: String, ruleId: String, enabled: Boolean): List<AutomationRuleSummaryUi> {
        val store = AutomationRulePreferences.from(app)
        val current = when (val r = AutomationRuleStore.readPackage(store, packageName)) {
            is AutomationRuleStore.PackageRead.Ok -> r.rules
            is AutomationRuleStore.PackageRead.Corrupt -> emptyList()
        }
        val updated = current.map { if (it.id == ruleId) it.copy(enabled = enabled) else it }
        AutomationRuleStore.savePackage(store, packageName, updated)
        return readAppRules(packageName)
    }

    fun deleteAppRule(packageName: String, ruleId: String): List<AutomationRuleSummaryUi> {
        val store = AutomationRulePreferences.from(app)
        val current = when (val r = AutomationRuleStore.readPackage(store, packageName)) {
            is AutomationRuleStore.PackageRead.Ok -> r.rules
            is AutomationRuleStore.PackageRead.Corrupt -> emptyList()
        }
        val updated = current.filterNot { it.id == ruleId }
        AutomationRuleStore.savePackage(store, packageName, updated)
        return readAppRules(packageName)
    }

    fun operate(action: String, id: String, value: String?, current: MaaSelection?) {
        if (action in setOf("stop", "pause", "resume", "skip")) {
            controlMaa(action)
            return
        }
        if (MaaAutomationRunner.isRunning()) throw RuntimeFailure("WORKFLOW_BUSY", "请先停止正在执行的任务")
        val store = packages
        if (action == "delete") { store.delete(id); return }
        require(current != null && current.id == id && selection(id) == current)
        when (action) {
            "target" -> {
                require(value != null && AccessibilityAutomationPolicy.validPackage(value))
                store.save(id, store.state(id).put("packageName", value))
            }
            "start" -> {
                requireEnabled()
                require(value != null && value in current.tasks && current.target.isNotBlank())
                val result = MaaAutomationRunner.startSingle(app, id, value, "single_task", showOverlay = true, forceSwitch = false)
                if (result.has("conflict")) throw RuntimeFailure("VIRTUAL_SCREEN_CONFLICT", "副屏正在使用中")
            }
            "start_selected" -> {
                requireEnabled()
                require(current.selectedTasks.isNotEmpty() && current.target.isNotBlank())
                val result = MaaAutomationRunner.startSingle(app, id, null, "single_app", showOverlay = true, forceSwitch = false)
                if (result.has("conflict")) throw RuntimeFailure("VIRTUAL_SCREEN_CONFLICT", "副屏正在使用中")
            }
            else -> throw RuntimeFailure("WORKFLOW_INVALID", "无效操作")
        }
    }

    private fun requireEnabled() {
        if (!AutomationControlPolicy.admits(AutomationControlStore.runtime(app))) throw RuntimeFailure("AUTOMATION_DISABLED", "请先开启自动化")
    }

    companion object {
        private const val MAX_WORKFLOW_BUNDLE_BYTES = 16 * 1024 * 1024
    }
}

internal data class PastRun(
    val id: String,
    val name: String,
    val status: String,
    val started: Long,
    val count: Int,
    val packageId: String = "",
    val failureCount: Int = 0,
    val durationMs: Long = 0L,
)
internal data class RunDetail(
    val id: String,
    val events: List<RunLine>,
    val truncated: Boolean,
    val failures: Int,
    val eventCount: Int = events.size,
)
internal data class RunLine(
    val at: Long,
    val node: String,
    val status: String,
    val task: String = "",
    val tier: String = "",
    val detail: String = "",
    val score: Double? = null,
)

/** 历史页只读摘要，保留节点统计与受控失败现场索引。 */
internal object AutomationHistory {
    private val idPattern = Regex("[A-Za-z0-9_-]{6,64}")
    private val codePattern = Regex("[A-Za-z0-9_-]{1,40}")
    private fun label(value: String) = value.take(100).filterNot(Char::isISOControl)
        .takeUnless { it.contains("://") || it.contains('/') || it.contains('\\') || it.contains('=') }.orEmpty()
    private fun code(value: String) = value.takeIf(codePattern::matches).orEmpty()

    fun row(raw: JSONObject): PastRun {
        val id = raw.getString("runId").also { require(idPattern.matches(it)) }
        val started = raw.optLong("startedAtMs").coerceAtLeast(0L)
        val finished = raw.optLong("finishedAtMs", 0L)
        val duration = if (finished > started) finished - started else 0L
        return PastRun(
            id = id,
            name = label(raw.optString("taskName")),
            status = code(raw.optString("status")),
            started = started,
            count = raw.optInt("eventCount").coerceAtLeast(0),
            packageId = raw.optString("packageId").take(64),
            failureCount = raw.optInt("failureCount").coerceAtLeast(0),
            durationMs = duration,
        )
    }

    fun detail(id: String, raw: JSONObject): RunDetail {
        require(idPattern.matches(id) && raw.getString("runId") == id)
        val rows = raw.getJSONArray("events")
        val start = (rows.length() - 400).coerceAtLeast(0)
        val events = (start until rows.length()).map { i ->
            val item = rows.getJSONObject(i)
            RunLine(
                at = item.optLong("atMs").coerceAtLeast(0L),
                node = label(item.optString("node")),
                status = code(item.optString("event")),
                task = label(item.optString("task")),
                tier = code(item.optString("tier")),
                detail = item.optString("detail").take(140).filterNot(Char::isISOControl),
                score = if (item.has("score") && !item.isNull("score")) item.optDouble("score") else null,
            )
        }
        return RunDetail(
            id = id,
            events = events,
            truncated = start > 0 || raw.optBoolean("eventsTruncated"),
            failures = raw.optJSONArray("failures")?.length() ?: 0,
            eventCount = raw.optInt("eventCount", rows.length()).coerceAtLeast(events.size),
        )
    }
}

/** 校验并导入单个工作流 JSON（支持 `{ workflow, templates }` 打包格式与纯工作流 JSON），使用本应用独立密钥加密落盘。 */
internal object WorkflowBundleImporter {
    private const val MAX_TEMPLATES = 64
    private const val MAX_TEMPLATE_IMAGE_BYTES = 2 * 1024 * 1024

    fun importJson(
        store: AutomationWorkflowStorage,
        raw: String,
        disallowPackage: String? = null,
    ): AutomationWorkflow {
        val root = runCatching { JSONObject(raw) }.getOrNull()
            ?: throw AutomationWorkflowException("AUTOMATION_WORKFLOW_INVALID", "工作流 JSON 格式无效")
        val workflowJson = root.optJSONObject("workflow") ?: root
        // 先校验工作流正文并剥离外部 JSON 里的提权/自动启停标志，再写模板文件，避免畸形包遗留孤儿图片。
        val parsed = AutomationWorkflow.fromJson(workflowJson)
        if (!disallowPackage.isNullOrBlank() && parsed.packageName == disallowPackage) {
            throw AutomationWorkflowException("AUTOMATION_WORKFLOW_INVALID", "不允许导入指向本应用自身的工作流")
        }
        val decodedTemplates = mutableListOf<Pair<String, ByteArray>>()
        val templates = root.optJSONObject("templates")
        if (templates != null) {
            val keys = templates.keys()
            while (keys.hasNext()) {
                if (decodedTemplates.size >= MAX_TEMPLATES) {
                    throw AutomationWorkflowException("AUTOMATION_WORKFLOW_INVALID", "模板图片数量超过上限")
                }
                val expectedName = keys.next()
                val encoded = templates.optString(expectedName)
                if (encoded.isBlank()) continue
                if (encoded.length > MAX_TEMPLATE_IMAGE_BYTES * 2) {
                    throw AutomationWorkflowException("AUTOMATION_WORKFLOW_INVALID", "模板图片过大")
                }
                val bytes = runCatching { java.util.Base64.getDecoder().decode(encoded) }.getOrNull()
                    ?: throw AutomationWorkflowException("AUTOMATION_WORKFLOW_INVALID", "模板图片编码无效")
                if (bytes.size > MAX_TEMPLATE_IMAGE_BYTES) {
                    throw AutomationWorkflowException("AUTOMATION_WORKFLOW_INVALID", "模板图片过大")
                }
                decodedTemplates.add(expectedName to bytes)
            }
        }
        return synchronized(workflowActivityLock) {
            if (AutomationWorkflowRunner.isRunning()) {
                throw RuntimeFailure("WORKFLOW_BUSY", "请先停止正在执行的任务")
            }
            val files = store.files
            if (files != null) {
                for ((expectedName, bytes) in decodedTemplates) {
                    val savedName = files.saveImage(bytes)
                    if (savedName != expectedName) {
                        throw AutomationWorkflowException("AUTOMATION_WORKFLOW_INVALID", "模板校验名不匹配")
                    }
                }
            }
            val existing = AutomationWorkflowStore.get(store, parsed.id)
            val now = System.currentTimeMillis()
            // 保持与 WorkflowDraft 一致的安全边界：外部导入不得自带自动启用、AI 调用授权或高危恢复开关。
            val prepared = parsed.copy(
                enabled = false,
                autoLoadOnStart = false,
                harnessCallable = false,
                isWatchdog = false,
                isHoming = false,
                aiRecoveryMode = "off",
                aiSavePatch = false,
                createdAtMs = if (existing != null) existing.createdAtMs else parsed.createdAtMs.takeIf { it > 0L } ?: now,
                updatedAtMs = now,
                lastRunStatus = existing?.lastRunStatus,
                lastRunAtMs = existing?.lastRunAtMs,
                pendingPatches = emptyList(),
            )
            val mode = if (existing == null) AutomationWorkflowStore.MODE_CREATE else AutomationWorkflowStore.MODE_UPDATE
            AutomationWorkflowStore.save(store, mode, prepared)
        }
    }
}
