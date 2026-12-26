package io.deepseekharness.mobile.accessibility

import org.json.JSONArray
import org.json.JSONObject

internal val templateNamePattern = Regex("tpl_[0-9a-f]{12}\\.png")
internal fun workflowRevision(value: String) = value.takeIf { Regex("r[1-9][0-9]{0,8}").matches(it) } ?: workflowInvalid("修订号")

internal fun WorkflowFields.rectangle(key: String, max: Double = 1.0): List<Double>? = array(key, 4..4)?.let { raw ->
    List(4) { ratioValue(key, raw.opt(it), 0.0..max) }.also {
        if (it[0] >= it[2] || it[1] >= it[3]) fail(key)
    }
}

internal fun WorkflowFields.names(key: String, range: IntRange, pattern: Regex = workflowIdPattern): List<String> {
    val values = array(key, range, true) ?: fail(key)
    return List(values.length()) { (values.opt(it) as? String)?.takeIf(pattern::matches) ?: fail(key) }.also {
        if (it.distinct().size != it.size) fail(key)
    }
}

data class WorkflowNextEdge(val stepId: String, val jumpBack: Boolean = false) {
    fun toJson() = workflowJson("stepId" to stepId, "jumpBack" to jumpBack)
}

/** 相对于模板中心的原始像素偏移；显式点击坐标优先。 */
data class WorkflowTargetOffset(val x: Int, val y: Int) {
    fun toJson() = workflowJson("x" to x, "y" to y)
}

data class WorkflowTemplateTarget(
    val templates: List<String>, val roi: List<Double>? = null, val threshold: Double = 0.82, val greenMask: Boolean = false,
) {
    fun toJson() = workflowJson("templates" to JSONArray(templates), "roi" to roi?.let(::JSONArray),
        "threshold" to threshold, "greenMask" to greenMask)
    companion object {
        fun fromJson(json: JSONObject): WorkflowTemplateTarget {
            val fields = WorkflowFields(json, "模板定位", "templates", "roi", "threshold", "greenMask")
            return WorkflowTemplateTarget(fields.names("templates", 1..8, templateNamePattern), fields.rectangle("roi"),
                if (json.has("threshold")) fields.ratioValue("threshold", json.opt("threshold"), 0.5..0.99) else 0.82,
                fields.boolean("greenMask", false))
        }
    }
}

data class WorkflowTemplateImage(val templateName: String, val width: Int, val height: Int, val greenMask: Boolean = false) {
    fun toJson() = workflowJson("templateName" to templateName, "width" to width, "height" to height, "greenMask" to greenMask)
    companion object {
        fun fromJson(json: JSONObject): WorkflowTemplateImage {
            val fields = WorkflowFields(json, "候选模板", "templateName", "width", "height", "greenMask")
            val name = fields.string("templateName", 20, 20).takeIf(templateNamePattern::matches) ?: fields.fail("templateName")
            return WorkflowTemplateImage(name, fields.int("width", 1..2048), fields.int("height", 1..2048), fields.boolean("greenMask", false))
        }
    }
}

data class WorkflowNodePatch(
    val patchId: String, val stepId: String, val createdAtMs: Long, val summary: String,
    val candidateTemplate: WorkflowTemplateImage? = null, val candidateOcrText: String? = null, val candidateRoi: List<Double>? = null,
) {
    fun toJson() = workflowJson("patchId" to patchId, "stepId" to stepId, "createdAtMs" to createdAtMs, "summary" to summary).apply {
        candidateTemplate?.let { put("candidateTemplate", it.toJson()) }
        candidateOcrText?.let { put("candidateOcrText", it) }
        candidateRoi?.let { put("candidateRoi", JSONArray(it)) }
    }
    companion object {
        fun fromJson(json: JSONObject): WorkflowNodePatch {
            val fields = WorkflowFields(json, "候选补丁", "patchId", "stepId", "createdAtMs", "summary", "candidateTemplate",
                "candidateOcrText", "candidateRoi")
            val template = fields.obj("candidateTemplate")?.let(WorkflowTemplateImage::fromJson)
            val text = fields.stringOrNull("candidateOcrText", 1, 200)
            val roi = fields.rectangle("candidateRoi")
            if (text?.isBlank() == true || template == null && text == null && roi == null) fields.fail("候选内容")
            return WorkflowNodePatch(fields.identifier("patchId"), fields.identifier("stepId"), fields.long("createdAtMs"),
                fields.string("summary", 1, 500), template, text, roi)
        }
    }
}

data class AutomationAppQueueConfig(
    val packageName: String, val orderedWorkflowIds: List<String> = emptyList(), val selectedWorkflowIds: List<String> = emptyList(),
    val homingWorkflowId: String? = null, val onFailure: String = "homing_and_continue", val harnessCallable: Boolean = false,
    val preferredWidth: Int = 0, val preferredHeight: Int = 0,
) {
    fun toJson() = workflowJson("packageName" to packageName, "orderedWorkflowIds" to JSONArray(orderedWorkflowIds),
        "selectedWorkflowIds" to JSONArray(selectedWorkflowIds), "homingWorkflowId" to homingWorkflowId,
        "onFailure" to onFailure, "harnessCallable" to harnessCallable).apply {
        if (preferredWidth > 0 && preferredHeight > 0) {
            put("preferredWidth", preferredWidth)
            put("preferredHeight", preferredHeight)
        }
    }
    companion object {
        fun fromJson(json: JSONObject): AutomationAppQueueConfig {
            val fields = WorkflowFields(json, "应用队列", "packageName", "orderedWorkflowIds", "selectedWorkflowIds",
                "homingWorkflowId", "onFailure", "harnessCallable", "preferredWidth", "preferredHeight")
            val pkg = fields.string("packageName", 1, 255).takeIf(AccessibilityAutomationPolicy::validPackage) ?: fields.fail("packageName")
            val ordered = fields.names("orderedWorkflowIds", 0..AutomationWorkflowLimits.MAX_WORKFLOWS)
            val selected = fields.names("selectedWorkflowIds", 0..AutomationWorkflowLimits.MAX_WORKFLOWS)
            if (!ordered.containsAll(selected)) fields.fail("selectedWorkflowIds")
            val homing = fields.stringOrNull("homingWorkflowId", 1, 64)
            if (homing != null && !workflowIdPattern.matches(homing)) fields.fail("homingWorkflowId")
            val pw = fields.int("preferredWidth", 0..2560, 0)
            val ph = fields.int("preferredHeight", 0..2560, 0)
            if ((pw == 0) != (ph == 0) || (pw > 0 && (pw < 320 || ph < 320 || pw.toLong() * ph > 2_073_600L))) {
                fields.fail("preferredWidth")
            }
            return AutomationAppQueueConfig(pkg, ordered, selected, homing, fields.choice("onFailure",
                setOf("homing_and_continue", "pause_queue", "stop_queue"), "homing_and_continue"),
                fields.boolean("harnessCallable", false), pw, ph)
        }
    }
}
