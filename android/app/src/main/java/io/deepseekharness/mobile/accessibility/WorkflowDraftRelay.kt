package io.deepseekharness.mobile.accessibility

import android.content.Context
import android.os.SystemClock
import io.deepseekharness.mobile.virtualscreen.VirtualScreenService
import io.deepseekharness.mobile.virtualscreen.VirtualScreenWorkflowRecorder
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** 用户从录制台发起的一次性委托。只在内存保留新增节点，授权不写入成品或版本历史。 */
internal object WorkflowDraftRelay {
    internal class Draft(val id: String, val pkg: String, val session: String, val screen: String, val goal: String,
                         val limit: Int, val expires: Long) {
        var status = "pending"
        val steps = mutableListOf<WorkflowStep>()
        var submitting = false
        fun snapshot() = workflowJson("id" to id, "status" to status, "steps" to JSONArray(steps.map { it.toJson() }))
        fun authorize(id: String, session: String, screen: String) {
            if (this.id != id || this.session != session || this.screen != screen || status != "accepted" ||
                steps.size >= limit || submitting) workflowInvalid("代录授权或副屏会话")
        }
    }
    private var current: Draft? = null
    private fun active(): Draft? {
        if (current?.let { SystemClock.elapsedRealtime() >= it.expires } == true) current = null
        return current
    }
    fun isBusy() = synchronized(workflowActivityLock) { active() != null }
    fun cancel() = synchronized(workflowActivityLock) { current = null }

    private fun screen(pkg: String): String {
        val state = VirtualScreenService.current?.state() ?: workflowInvalid("录制副屏未启动")
        if (!state.optBoolean("active") || state.optString("targetPackage", state.optString("packageName")) != pkg) workflowInvalid("录制副屏应用")
        return state.optString("sessionId").takeIf { it.isNotBlank() } ?: workflowInvalid("录制副屏会话")
    }

    /** 仅应用内桥可以创建、取回或取消草稿；设备工具没有该入口。 */
    fun manage(app: Context, input: JSONObject): JSONObject = synchronized(workflowActivityLock) {
        val op = input.optString("op")
        if (op == "start") {
            val f = WorkflowFields(input, "代录", "op", "packageName", "sessionId", "screenId", "goal", "limit")
            val pkg = f.string("packageName", 1, 160).takeIf(AccessibilityAutomationPolicy::validPackage) ?: f.fail("packageName")
            val session = f.string("sessionId", 1, 200).takeIf { Regex("[A-Za-z0-9_-][A-Za-z0-9._-]*").matches(it) } ?: f.fail("sessionId")
            val goal = f.string("goal", 1, 500).takeIf { it.isNotBlank() } ?: f.fail("goal")
            requireWorkflowAccess(app, pkg)
            if (isBusy() || AutomationWorkflowRunner.isRunning() || VirtualScreenWorkflowRecorder.isBusy()) workflowBusy()
            val screenId = f.identifier("screenId")
            WorkflowCanvas.requireCanvasSession(screenId, screen(pkg))
            val item = Draft(UUID.randomUUID().toString(), pkg, session, screenId, goal, f.int("limit", 1..60),
                SystemClock.elapsedRealtime() + 10 * 60_000L)
            current = item
            return@synchronized item.snapshot()
        }
        val f = WorkflowFields(input, "代录", "op", "id")
        val item = active()?.takeIf { it.id == f.identifier("id") } ?: workflowInvalid("代录已结束或过期")
        when (op) {
            "read" -> requireWorkflowAccess(app, item.pkg)
            "finish", "cancel" -> current = null
            else -> f.fail("op")
        }
        item.snapshot()
    }

    /** 认证插件只领取一次。投递结果不明时不重发用户指令。 */
    fun claim(app: Context): JSONObject = synchronized(workflowActivityLock) {
        val item = active()?.takeIf { it.status == "pending" } ?: return@synchronized workflowJson("pending" to false)
        requireWorkflowAccess(app, item.pkg)
        if (screen(item.pkg) != item.screen) workflowInvalid("录制副屏已切换")
        item.status = "sending"
        workflowJson("pending" to true, "id" to item.id, "packageName" to item.pkg,
            "sessionId" to item.session, "goal" to item.goal, "limit" to item.limit)
    }
    fun delivered(id: String, ok: Boolean): JSONObject = synchronized(workflowActivityLock) {
        val item = active()?.takeIf { it.id == id && it.status == "sending" } ?: workflowInvalid("代录委托")
        item.status = if (ok) "accepted" else "failed"
        workflowJson("accepted" to ok)
    }

    fun append(app: Context, input: JSONObject): JSONObject {
        val f = WorkflowFields(input, "代录节点", "op", "workflowId", "sessionId", "step", "cropRect", "greenMaskRects")
        val id = f.identifier("workflowId")
        val session = f.string("sessionId", 1, 200)
        val item = synchronized(workflowActivityLock) {
            val draft = active() ?: workflowInvalid("代录委托")
            requireWorkflowAccess(app, draft.pkg)
            draft.authorize(id, session, screen(draft.pkg))
            draft.submitting = true
            draft
        }
        try {
            val raw = f.obj("step") ?: f.fail("step")
            if (raw.has("templateTarget") && !raw.isNull("templateTarget")) f.fail("templateTarget")
            if (input.has("cropRect")) {
                val crop = workflowJson("packageName" to item.pkg, "cropRect" to input.opt("cropRect"), "verifyMatch" to true)
                if (input.has("greenMaskRects")) crop.put("greenMaskRects", input.opt("greenMaskRects"))
                val image = WorkflowCanvas.crop(app, crop)
                if (!image.getBoolean("verified")) workflowInvalid("模板未通过匹配验证")
                raw.put("templateTarget", WorkflowTemplateTarget(listOf(image.getString("templateName")), greenMask = image.getBoolean("greenMask")).toJson())
                if (!raw.has("locateMode")) raw.put("locateMode", "template_only")
            }
            if (!raw.has("locateMode")) raw.put("locateMode", when {
                raw.optJSONObject("ocrTarget") != null -> "ocr_only"
                raw.optJSONObject("selector") != null -> "a11y_only"
                else -> "coordinate"
            })
            // 代录只产出步骤，不能代替用户选择将来的接手权限。
            val step = AutomationWorkflowCodec.step(raw).copy(aiRecoveryMode = null, aiMaxSteps = null)
            return synchronized(workflowActivityLock) {
                requireWorkflowAccess(app, item.pkg)
                if (active() !== item || screen(item.pkg) != item.screen || item.steps.any { it.id == step.id }) workflowInvalid("代录节点或会话")
                item.steps.add(step)
                workflowJson("workflowId" to item.id, "stepId" to step.id, "count" to item.steps.size)
            }
        } finally { synchronized(workflowActivityLock) { item.submitting = false } }
    }
}
