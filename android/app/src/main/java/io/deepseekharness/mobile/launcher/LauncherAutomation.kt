package io.deepseekharness.mobile.launcher

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import io.deepseekharness.mobile.accessibility.*
import io.deepseekharness.mobile.runtime.RuntimeFailure

internal data class MaaPackageItem(val id: String, val title: String, val version: String, val count: Int)
internal data class MaaSelection(val id: String, val target: String, val tasks: List<String>)
internal data class MaaProgress(val id: String?, val status: String, val task: String, val step: String, val active: Boolean)

/** 所有导入走运行时的流式校验和原子发布。选择文件不会开启自动化，也不会自行运行。 */
internal class LauncherAutomation(private val app: Context) {
    private val packages get() = MaaResourcePackageStore(app.filesDir)

    fun list(): List<MaaPackageItem> {
        val rows = packages.list()
        return List(rows.length()) { i ->
            val row = rows.getJSONObject(i)
            MaaPackageItem(row.getString("id"), row.getString("title").take(200), row.optString("version").take(64), row.optInt("taskCount"))
        }
    }

    fun importPackage(uri: Uri) {
        require(uri.scheme == "content" && !uri.authority.isNullOrBlank())
        val stream = app.contentResolver.openInputStream(uri) ?: throw RuntimeFailure("MAA_IMPORT_FAILED", "无法读取配置包")
        stream.use { packages.importZip(it) }
    }

    fun selection(id: String): MaaSelection {
        val store = packages
        val parser = MaaPipelineParser(store.directory(id))
        return MaaSelection(id, store.state(id).getString("packageName"), parser.tasks.keys.toList())
    }

    fun runs(): List<PastRun> {
        val rows = MaaAutomationRunner.history(app, null, 60).getJSONArray("runs")
        return List(rows.length()) { i -> AutomationHistory.row(rows.getJSONObject(i)) }
    }

    fun events(id: String): RunDetail = AutomationHistory.detail(id, MaaAutomationRunner.historyDetail(app, id, 400))

    fun progress(): MaaProgress = synchronized(workflowActivityLock) {
        val row = MaaAutomationRunner.snapshotJson()
        MaaProgress(MaaAutomationRunner.activeRunId(), row.getString("status"), row.optString("taskName").take(200),
            row.optString("activeNode").take(200), row.getBoolean("active"))
    }

    fun operate(action: String, id: String, value: String?, current: MaaSelection?) {
        if (action in setOf("stop", "pause", "resume")) {
            synchronized(workflowActivityLock) {
                require(id.isNotBlank() && id == MaaAutomationRunner.activeRunId())
                when (action) {
                    "pause" -> MaaAutomationRunner.pause()
                    "stop" -> MaaAutomationRunner.stop()
                    else -> { requireEnabled(); MaaAutomationRunner.resume() }
                }
            }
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
            else -> throw RuntimeFailure("WORKFLOW_INVALID", "无效操作")
        }
    }

    private fun requireEnabled() {
        if (!AutomationControlPolicy.admits(AutomationControlStore.runtime(app))) throw RuntimeFailure("AUTOMATION_DISABLED", "请先开启自动化")
    }
}

internal data class PastRun(val id: String, val name: String, val status: String, val started: Long, val count: Int)
internal data class RunDetail(val id: String, val events: List<RunLine>, val truncated: Boolean, val failures: Int)
internal data class RunLine(val at: Long, val node: String, val status: String)

/** 历史页只读摘要，不读取失败截图，也不把原始日志、脚本或异常传入界面。 */
internal object AutomationHistory {
    private val idPattern = Regex("[A-Za-z0-9_-]{6,64}")
    private val codePattern = Regex("[A-Za-z0-9_-]{1,40}")
    private fun label(value: String) = value.take(100).filterNot(Char::isISOControl)
        .takeUnless { it.contains("://") || it.contains('/') || it.contains('\\') || it.contains('=') }.orEmpty()
    private fun code(value: String) = value.takeIf(codePattern::matches).orEmpty()

    fun row(raw: JSONObject): PastRun {
        val id = raw.getString("runId").also { require(idPattern.matches(it)) }
        return PastRun(id, label(raw.optString("taskName")), code(raw.optString("status")),
            raw.optLong("startedAtMs").coerceAtLeast(0L), raw.optInt("eventCount").coerceAtLeast(0))
    }

    fun detail(id: String, raw: JSONObject): RunDetail {
        require(idPattern.matches(id) && raw.getString("runId") == id)
        val rows = raw.getJSONArray("events")
        val start = (rows.length() - 400).coerceAtLeast(0)
        val events = (start until rows.length()).map { i ->
            val item = rows.getJSONObject(i)
            RunLine(item.optLong("atMs").coerceAtLeast(0L), label(item.optString("node")), code(item.optString("event")))
        }
        return RunDetail(id, events, start > 0 || raw.optBoolean("eventsTruncated"), raw.optJSONArray("failures")?.length() ?: 0)
    }
}
