package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.WorkflowOcrMatcher
import io.deepseekharness.mobile.virtualscreen.WorkflowOcrTarget
import org.json.JSONArray
import org.json.JSONObject

object AutomationWorkflowLimits {
    const val SCHEMA = 1
    const val MAX_WORKFLOWS = 100
    const val MAX_STEPS_PER_WORKFLOW = 60
    const val MAX_WORKFLOW_JSON_BYTES = 256 * 1024
    const val MAX_TOTAL_JSON_BYTES = 2 * 1024 * 1024
    const val MAX_NAME_CHARS = 80
    const val MAX_TITLE_CHARS = 100
    const val MAX_DESCRIPTION_CHARS = 500
    const val MAX_TEXT_INPUT_CHARS = 512
    const val MAX_OCR_TEXT_CHARS = 200
    const val MAX_OCR_ALTERNATIVES = 15
    const val MAX_CONTEXT_ANCHORS = 4
    const val MIN_WAIT_BEFORE_MS = 0
    const val MAX_WAIT_BEFORE_MS = 30_000
    const val MIN_TIMEOUT_MS = 500
    const val MAX_TIMEOUT_MS = 60_000
    const val MIN_SETTLE_AFTER_MS = 0
    const val MAX_SETTLE_AFTER_MS = 10_000
    const val MIN_RETRIES = 0
    const val MAX_RETRIES = 5
    const val MIN_DURATION_MS = 50
    const val MAX_DURATION_MS = 10_000
}

class AutomationWorkflowException(val code: String, message: String) : IllegalArgumentException(message)

internal fun workflowInvalid(field: String): Nothing =
    throw AutomationWorkflowException("AUTOMATION_WORKFLOW_INVALID", "工作流字段不合法：$field")

internal val workflowIdPattern = Regex("[A-Za-z0-9._-]{1,64}")
internal val workflowRunStatuses = setOf("completed", "failed", "cancelled")

internal fun workflowJson(vararg fields: Pair<String, Any?>): JSONObject = JSONObject().apply {
    fields.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) }
}

data class AutomationWorkflow(
    val id: String, val name: String, val packageName: String, val steps: List<WorkflowStep>,
    val schema: Int = AutomationWorkflowLimits.SCHEMA, val description: String = "", val componentName: String? = null,
    val enabled: Boolean = true, val surface: String = "virtual_screen", val autoLoadOnStart: Boolean = true,
    val screenWidth: Int = 0, val screenHeight: Int = 0, val createdAtMs: Long = 0, val updatedAtMs: Long = 0,
    val lastRunStatus: String? = null, val lastRunAtMs: Long? = null,
    val harnessCallable: Boolean = false, val isWatchdog: Boolean = false, val isHoming: Boolean = false,
    val aiRecoveryMode: String = "off", val aiMaxSteps: Int = 3, val aiSavePatch: Boolean = false,
    val revision: String = "r1", val pendingPatches: List<WorkflowNodePatch> = emptyList(),
) {
    fun toJson() = workflowJson(
        "schema" to schema, "id" to id, "name" to name, "description" to description, "packageName" to packageName,
        "componentName" to componentName, "enabled" to enabled, "surface" to surface, "autoLoadOnStart" to autoLoadOnStart,
        "screenWidth" to screenWidth, "screenHeight" to screenHeight, "createdAtMs" to createdAtMs, "updatedAtMs" to updatedAtMs,
        "lastRunStatus" to lastRunStatus, "lastRunAtMs" to lastRunAtMs, "steps" to JSONArray(steps.map(WorkflowStep::toJson)),
        "harnessCallable" to harnessCallable, "isWatchdog" to isWatchdog, "isHoming" to isHoming,
        "aiRecoveryMode" to aiRecoveryMode, "aiMaxSteps" to aiMaxSteps, "aiSavePatch" to aiSavePatch,
        "revision" to revision, "pendingPatches" to JSONArray(pendingPatches.map(WorkflowNodePatch::toJson)),
    )

    // 空值继承工作流设置；关闭运行期授权时必须同时清掉节点覆盖，守护与试执行也不能越权。
    fun hasAiRecovery() = steps.any { it.enabled && (it.aiRecoveryMode ?: aiRecoveryMode) != "off" }
    fun withoutAiRecovery() = copy(aiRecoveryMode = "off", steps = steps.map { it.copy(aiRecoveryMode = null) })

    // 读取旧版配置时仍允许展示和编辑旧语法，运行前才检查安全引擎支持的子集，避免半途执行。
    internal fun checkExecutionTargets() {
        if (surface == "virtual_screen" && (screenWidth == 0) != (screenHeight == 0)) {
            throw AutomationWorkflowException("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", "副屏画布的宽高必须同时指定，或都跟随副屏设置")
        }
        for ((index, step) in steps.withIndex()) {
            if (!step.enabled) continue
            val target = step.ocrTarget
            if (step.locateMode == "ocr_only" && target == null) workflowInvalid("第 ${index + 1} 步缺少文字目标")
            val invalidTarget = target?.matchMode == "regex" && (listOf(target.text) + target.alternatives).any { !WorkflowOcrMatcher.supportsPattern(it) }
            val invalidExpected = step.expectOcrMatchMode == "regex" && !step.expectOcrText.isNullOrEmpty() &&
                !WorkflowOcrMatcher.supportsPattern(step.expectOcrText)
            if (invalidTarget || invalidExpected) throw AutomationWorkflowException("AUTOMATION_WORKFLOW_PATTERN_UNSUPPORTED",
                "第 ${index + 1} 步正则过于复杂或含不支持的语法，请改用候选文字或简化正则")
        }
    }

    fun validated(): AutomationWorkflow {
        try {
            return fromJson(toJson())
        } catch (failure: org.json.JSONException) {
            workflowInvalid("数值")
        }
    }

    companion object {
        fun fromJson(json: JSONObject): AutomationWorkflow = AutomationWorkflowCodec.decode(json)
    }
}

data class WorkflowStep(
    val id: String, val title: String, val action: String, val locateMode: String = "coordinate",
    val description: String = "", val enabled: Boolean = true, val ocrTarget: WorkflowOcrTarget? = null,
    val selector: WorkflowNodeSelector? = null, val coordinates: WorkflowCoordinates? = null,
    val textInput: String? = null, val submitInput: Boolean = false, val waitBeforeMs: Int = 0,
    val timeoutMs: Int = 8000, val settleAfterMs: Int = 500, val retries: Int = 1,
    val optional: Boolean = false, val onFailure: String = "stop", val expectOcrText: String? = null,
    val expectOcrMatchMode: String = "contains", val recordedMeta: WorkflowStepRecordedMeta? = null,
    val templateTarget: WorkflowTemplateTarget? = null, val targetOffset: WorkflowTargetOffset? = null,
    val nextSteps: List<WorkflowNextEdge> = emptyList(), val maxHits: Int = 1, val onErrorStepId: String? = null,
    val waitFreezesMs: Int = 0, val separateTarget: Boolean = false,
    val aiRecoveryMode: String? = null, val aiMaxSteps: Int? = null,
) {
    fun toJson() = workflowJson(
        "id" to id, "title" to title, "action" to action, "locateMode" to locateMode, "description" to description,
        "enabled" to enabled, "ocrTarget" to ocrTarget?.toJson(), "selector" to selector?.toJson(),
        "coordinates" to coordinates?.toJson(), "textInput" to textInput, "submitInput" to submitInput,
        "waitBeforeMs" to waitBeforeMs, "timeoutMs" to timeoutMs, "settleAfterMs" to settleAfterMs, "retries" to retries,
        "optional" to optional, "onFailure" to onFailure, "expectOcrText" to expectOcrText,
        "expectOcrMatchMode" to expectOcrMatchMode, "recordedMeta" to recordedMeta?.toJson(),
        "templateTarget" to templateTarget?.toJson(), "targetOffset" to targetOffset?.toJson(),
        "nextSteps" to JSONArray(nextSteps.map(WorkflowNextEdge::toJson)), "maxHits" to maxHits,
        "onErrorStepId" to onErrorStepId, "waitFreezesMs" to waitFreezesMs, "separateTarget" to separateTarget,
        "aiRecoveryMode" to aiRecoveryMode, "aiMaxSteps" to aiMaxSteps,
    )
}

data class WorkflowNodeSelector(
    val viewId: String? = null, val text: String? = null, val textContains: String? = null,
    val desc: String? = null, val className: String? = null,
) {
    fun toJson() = workflowJson("viewId" to viewId, "text" to text, "textContains" to textContains, "desc" to desc, "className" to className)
}

data class WorkflowCoordinates(
    val x: Int? = null, val y: Int? = null, val endX: Int? = null, val endY: Int? = null,
    val normX: Double? = null, val normY: Double? = null, val normEndX: Double? = null, val normEndY: Double? = null,
    val direction: String? = null, val durationMs: Int? = null,
) {
    fun toJson() = workflowJson("x" to x, "y" to y, "endX" to endX, "endY" to endY, "normX" to normX, "normY" to normY,
        "normEndX" to normEndX, "normEndY" to normEndY, "direction" to direction, "durationMs" to durationMs)
}

data class WorkflowStepRecordedMeta(val capturedAtMs: Long, val ocrSnippet: String? = null, val recognizedBy: String) {
    fun toJson() = workflowJson("capturedAtMs" to capturedAtMs, "ocrSnippet" to ocrSnippet, "recognizedBy" to recognizedBy)
}

private fun WorkflowOcrTarget.toJson() = workflowJson(
    "text" to text, "matchMode" to matchMode, "occurrence" to occurrence, "preferNearest" to preferNearest,
    "regionHint" to regionHint?.let(::JSONArray), "offsetXRatio" to offsetXRatio, "offsetYRatio" to offsetYRatio,
    "contextAnchors" to JSONArray(contextAnchors),
).apply {
    // 旧工作流不补写新字段，保留旧版的序列化结果与历史版本。
    if (strictRegion) put("strictRegion", true)
    if (alternatives.isNotEmpty()) put("alternatives", JSONArray(alternatives))
}

internal class WorkflowFields(private val json: JSONObject, private val scope: String, vararg keys: String) {
    init {
        val allowed = keys.toSet()
        if (json.keys().asSequence().any { it !in allowed }) workflowInvalid("$scope（未知字段）")
    }

    fun fail(key: String): Nothing = workflowInvalid("$scope.$key")
    private fun raw(key: String) = json.opt(key)?.takeUnless { it === JSONObject.NULL }
    fun stringOrNull(key: String, min: Int, max: Int): String? = raw(key)?.let {
        (it as? String)?.takeIf { value -> value.length in min..max && value.none(Char::isISOControl) } ?: fail(key)
    }
    fun string(key: String, min: Int, max: Int, default: String? = null): String =
        if (!json.has(key) && default != null) default else stringOrNull(key, min, max) ?: fail(key)
    fun boolean(key: String, default: Boolean): Boolean = if (!json.has(key)) default else raw(key) as? Boolean ?: fail(key)
    fun longOrNull(key: String, min: Long = 0, max: Long = Long.MAX_VALUE): Long? = raw(key)?.let {
        val value = when (it) {
            is Int -> it.toLong()
            is Long -> it
            else -> fail(key)
        }
        value.takeIf { it in min..max } ?: fail(key)
    }
    fun long(key: String, default: Long? = null): Long =
        if (!json.has(key) && default != null) default else longOrNull(key) ?: fail(key)
    fun int(key: String, range: IntRange, default: Int? = null): Int =
        if (!json.has(key) && default != null) default else intOrNull(key, range) ?: fail(key)
    fun intOrNull(key: String, range: IntRange) = longOrNull(key, range.first.toLong(), range.last.toLong())?.toInt()
    fun ratio(key: String, range: ClosedFloatingPointRange<Double>): Double? = raw(key)?.let { ratioValue(key, it, range) }
    fun ratioValue(key: String, value: Any?, range: ClosedFloatingPointRange<Double>): Double =
        (value as? Number)?.toDouble()?.takeIf { it.isFinite() && it in range } ?: fail(key)
    fun array(key: String, range: IntRange, required: Boolean = false): JSONArray? {
        val value = raw(key) ?: if (required) fail(key) else return null
        return (value as? JSONArray)?.takeIf { it.length() in range } ?: fail(key)
    }
    fun obj(key: String): JSONObject? = raw(key)?.let { it as? JSONObject ?: fail(key) }
    fun choice(key: String, choices: Set<String>, default: String? = null): String =
        string(key, 1, 32, default).takeIf { it in choices } ?: fail(key)
    fun optionalChoice(key: String, choices: Set<String>): String? = stringOrNull(key, 1, 32)?.let {
        it.takeIf { value -> value in choices } ?: fail(key)
    }
    fun identifier(key: String) = string(key, 1, 64).takeIf(workflowIdPattern::matches) ?: fail(key)
    fun id() = identifier("id")
    fun <T> objects(key: String, max: Int, decode: (JSONObject) -> T): List<T> {
        val entries = array(key, 0..max, json.has(key)) ?: return emptyList()
        return List(entries.length()) { decode(entries.optJSONObject(it) ?: fail(key)) }
    }
}

internal object AutomationWorkflowCodec {
    private val modes = setOf("ocr_first", "a11y_first", "ocr_only", "a11y_only", "coordinate", "template_only", "template_first", "template_and_ocr")
    private val actions = setOf("tap", "long_press", "swipe", "set_text", "back", "wait", "launch", "ocr_assert", "do_nothing", "stop_task")
    private val matches = setOf("exact", "contains", "regex")
    private val componentClass = Regex("\\.?[A-Za-z_$][A-Za-z0-9_$]*(?:\\.[A-Za-z_$][A-Za-z0-9_$]*)*")

    fun decode(json: JSONObject): AutomationWorkflow = with(AutomationWorkflowLimits) {
        if (json.toString().toByteArray(Charsets.UTF_8).size > MAX_WORKFLOW_JSON_BYTES) workflowInvalid("JSON 大小")
        val fields = WorkflowFields(json, "workflow", "schema", "id", "name", "description", "packageName", "componentName",
            "enabled", "surface", "autoLoadOnStart", "screenWidth", "screenHeight", "createdAtMs", "updatedAtMs", "lastRunStatus",
            "lastRunAtMs", "steps", "harnessCallable", "isWatchdog", "isHoming", "aiRecoveryMode", "aiMaxSteps", "aiSavePatch",
            "revision", "pendingPatches")
        val packageName = fields.string("packageName", 1, 255)
        if (!AccessibilityAutomationPolicy.validPackage(packageName)) fields.fail("packageName")
        val component = fields.stringOrNull("componentName", 1, 512)
        if (component != null && (!component.startsWith("$packageName/") || !componentClass.matches(component.substringAfter('/')))) {
            fields.fail("componentName")
        }
        val entries = checkNotNull(fields.array("steps", 1..MAX_STEPS_PER_WORKFLOW, required = true))
        val steps = List(entries.length()) { index -> step(entries.opt(index) as? JSONObject ?: fields.fail("steps")) }
        if (steps.map(WorkflowStep::id).toSet().size != steps.size) fields.fail("steps.id")
        val ids = steps.map { it.id }.toSet()
        if (steps.any { step -> step.nextSteps.any { it.stepId !in ids } || step.onErrorStepId?.let { it !in ids } == true }) {
            fields.fail("步骤引用")
        }
        val patches = fields.objects("pendingPatches", 60, WorkflowNodePatch::fromJson)
        if (patches.any { it.stepId !in ids } || patches.distinctBy { it.patchId }.size != patches.size) fields.fail("pendingPatches")
        AutomationWorkflow(fields.id(), fields.string("name", 1, MAX_NAME_CHARS), packageName, steps,
            fields.int("schema", SCHEMA..SCHEMA), fields.string("description", 0, MAX_DESCRIPTION_CHARS, ""), component,
            fields.boolean("enabled", true), fields.choice("surface", setOf("virtual_screen", "main_screen"), "virtual_screen"),
            fields.boolean("autoLoadOnStart", true), fields.int("screenWidth", 0..Int.MAX_VALUE, 0),
            fields.int("screenHeight", 0..Int.MAX_VALUE, 0), fields.long("createdAtMs", 0), fields.long("updatedAtMs", 0),
            fields.optionalChoice("lastRunStatus", workflowRunStatuses), fields.longOrNull("lastRunAtMs"),
            fields.boolean("harnessCallable", false), fields.boolean("isWatchdog", false), fields.boolean("isHoming", false),
            fields.choice("aiRecoveryMode", setOf("off", "manual", "auto"), "off"), fields.int("aiMaxSteps", 1..10, 3),
            fields.boolean("aiSavePatch", false), workflowRevision(fields.string("revision", 2, 10, "r1")), patches)
    }

    fun step(json: JSONObject): WorkflowStep = with(AutomationWorkflowLimits) {
        val fields = WorkflowFields(json, "step", "id", "title", "description", "enabled", "action", "locateMode", "ocrTarget",
            "selector", "coordinates", "textInput", "submitInput", "waitBeforeMs", "timeoutMs", "settleAfterMs", "retries",
            "optional", "onFailure", "expectOcrText", "expectOcrMatchMode", "recordedMeta", "templateTarget", "targetOffset",
            "nextSteps", "maxHits", "onErrorStepId", "waitFreezesMs", "separateTarget", "aiRecoveryMode", "aiMaxSteps")
        val action = fields.choice("action", actions)
        val mode = fields.choice("locateMode", modes)
        val target = fields.obj("ocrTarget")?.let(::target)
        val selector = fields.obj("selector")?.let(::selector)
        val coordinates = fields.obj("coordinates")?.let(::coordinates)
        val template = fields.obj("templateTarget")?.let(WorkflowTemplateTarget::fromJson)
        if (mode.startsWith("template_") && template == null) fields.fail("templateTarget")
        if (mode == "template_and_ocr" && target?.strictRegion != true) fields.fail("ocrTarget.strictRegion")
        val edges = fields.objects("nextSteps", MAX_STEPS_PER_WORKFLOW) {
            val edge = WorkflowFields(it, "后续节点", "stepId", "jumpBack")
            WorkflowNextEdge(edge.identifier("stepId"), edge.boolean("jumpBack", false))
        }
        if (edges.distinctBy { it.stepId }.size != edges.size) fields.fail("nextSteps")
        val input = fields.stringOrNull("textInput", 0, MAX_TEXT_INPUT_CHARS)
        val expected = fields.stringOrNull("expectOcrText", 0, MAX_OCR_TEXT_CHARS)
        val expectedMode = fields.choice("expectOcrMatchMode", matches, "contains")
        if (action == "set_text" && input.isNullOrEmpty()) fields.fail("textInput")
        if ((action == "ocr_assert" || mode == "ocr_only" && action in setOf("tap", "long_press")) && target == null) fields.fail("ocrTarget")
        if (mode == "a11y_only" && action in setOf("tap", "long_press") && selector == null) fields.fail("selector")
        if (action == "swipe" && (coordinates == null || coordinates.direction == null &&
                ((coordinates.x == null && coordinates.normX == null) || (coordinates.endX == null && coordinates.normEndX == null)))) {
            fields.fail("coordinates")
        }
        validatePattern(expectedMode, expected)
        WorkflowStep(fields.id(), fields.string("title", 1, MAX_TITLE_CHARS), action, mode,
            fields.string("description", 0, MAX_DESCRIPTION_CHARS, ""), fields.boolean("enabled", true), target, selector, coordinates,
            input, fields.boolean("submitInput", false), fields.int("waitBeforeMs", MIN_WAIT_BEFORE_MS..MAX_WAIT_BEFORE_MS, 0),
            fields.int("timeoutMs", MIN_TIMEOUT_MS..MAX_TIMEOUT_MS, 8000), fields.int("settleAfterMs", MIN_SETTLE_AFTER_MS..MAX_SETTLE_AFTER_MS, 500),
            fields.int("retries", MIN_RETRIES..MAX_RETRIES, 1), fields.boolean("optional", false),
            fields.choice("onFailure", setOf("stop", "skip", "pause"), "stop"), expected, expectedMode, fields.obj("recordedMeta")?.let(::meta),
            template, fields.obj("targetOffset")?.let {
                val offset = WorkflowFields(it, "点击偏移", "x", "y")
                WorkflowTargetOffset(offset.int("x", -16384..16384), offset.int("y", -16384..16384))
            }, edges, fields.int("maxHits", 1..99, 1), fields.stringOrNull("onErrorStepId", 1, 64)?.also {
                if (!workflowIdPattern.matches(it)) fields.fail("onErrorStepId")
            }, fields.int("waitFreezesMs", 0..5000, 0), fields.boolean("separateTarget", false),
            fields.optionalChoice("aiRecoveryMode", setOf("off", "manual", "auto")), fields.intOrNull("aiMaxSteps", 1..10))
    }

    private fun target(json: JSONObject): WorkflowOcrTarget = with(AutomationWorkflowLimits) {
        val fields = WorkflowFields(json, "ocrTarget", "text", "matchMode", "occurrence", "preferNearest", "regionHint",
            "offsetXRatio", "offsetYRatio", "contextAnchors", "strictRegion", "alternatives")
        val text = fields.string("text", 1, MAX_OCR_TEXT_CHARS)
        val mode = fields.choice("matchMode", matches, "contains")
        if (WorkflowOcrMatcher.normalize(text).isEmpty()) fields.fail("text")
        validatePattern(mode, text)
        val region = fields.array("regionHint", 4..4)?.let { array ->
            List(4) { fields.ratioValue("regionHint", array.opt(it), 0.0..1.0) }.also {
                if (it[0] > it[2] || it[1] > it[3]) fields.fail("regionHint")
            }
        }
        val strict = fields.boolean("strictRegion", false)
        if (strict && (region == null || region[0] >= region[2] || region[1] >= region[3])) fields.fail("regionHint")
        val alternatives = fields.array("alternatives", 0..MAX_OCR_ALTERNATIVES)?.let { array ->
            List(array.length()) { index ->
                val option = (array.opt(index) as? String)?.takeIf { it.length in 1..MAX_OCR_TEXT_CHARS &&
                    it.none(Char::isISOControl) && WorkflowOcrMatcher.normalize(it).isNotEmpty() } ?: fields.fail("alternatives")
                validatePattern(mode, option)
                option
            }
        }.orEmpty()
        val anchors = fields.array("contextAnchors", 0..MAX_CONTEXT_ANCHORS)?.let { array ->
            List(array.length()) { index ->
                (array.opt(index) as? String)?.takeIf { it.length in 1..24 && it.isNotBlank() && it.none(Char::isISOControl) }
                    ?: fields.fail("contextAnchors")
            }
        }.orEmpty()
        WorkflowOcrTarget(text, mode, fields.int("occurrence", -1..Int.MAX_VALUE, 0), fields.boolean("preferNearest", true),
            region, fields.ratio("offsetXRatio", -0.5..0.5) ?: 0.0, fields.ratio("offsetYRatio", -0.5..0.5) ?: 0.0, anchors, alternatives, strict)
    }

    private fun selector(json: JSONObject): WorkflowNodeSelector {
        val fields = WorkflowFields(json, "selector", "viewId", "text", "textContains", "desc", "className")
        val selector = WorkflowNodeSelector(fields.stringOrNull("viewId", 1, 256), fields.stringOrNull("text", 1, 200),
            fields.stringOrNull("textContains", 1, 200), fields.stringOrNull("desc", 1, 200), fields.stringOrNull("className", 1, 256))
        if (listOf(selector.viewId, selector.text, selector.textContains, selector.desc, selector.className).all { it.isNullOrBlank() }) {
            fields.fail("空选择器")
        }
        return selector
    }

    private fun coordinates(json: JSONObject): WorkflowCoordinates {
        val fields = WorkflowFields(json, "coordinates", "x", "y", "endX", "endY", "normX", "normY", "normEndX", "normEndY", "direction", "durationMs")
        return WorkflowCoordinates(fields.intOrNull("x", 0..Int.MAX_VALUE), fields.intOrNull("y", 0..Int.MAX_VALUE),
            fields.intOrNull("endX", 0..Int.MAX_VALUE), fields.intOrNull("endY", 0..Int.MAX_VALUE),
            fields.ratio("normX", 0.0..1.0), fields.ratio("normY", 0.0..1.0), fields.ratio("normEndX", 0.0..1.0), fields.ratio("normEndY", 0.0..1.0),
            fields.optionalChoice("direction", setOf("up", "down", "left", "right")),
            fields.intOrNull("durationMs", AutomationWorkflowLimits.MIN_DURATION_MS..AutomationWorkflowLimits.MAX_DURATION_MS)).also {
            if ((it.x == null) != (it.y == null) || (it.endX == null) != (it.endY == null) ||
                (it.normX == null) != (it.normY == null) || (it.normEndX == null) != (it.normEndY == null)) fields.fail("坐标对")
        }
    }

    private fun meta(json: JSONObject): WorkflowStepRecordedMeta {
        val fields = WorkflowFields(json, "recordedMeta", "capturedAtMs", "ocrSnippet", "recognizedBy")
        return WorkflowStepRecordedMeta(fields.long("capturedAtMs"), fields.stringOrNull("ocrSnippet", 0, 200),
            fields.choice("recognizedBy", setOf("ocr", "a11y", "both", "coordinate", "manual")))
    }

    private fun validatePattern(mode: String, text: String?) {
        if (mode == "regex" && text != null && runCatching { Regex(text) }.isFailure) {
            throw AutomationWorkflowException("AUTOMATION_WORKFLOW_PATTERN_INVALID", "工作流正则表达式不合法")
        }
    }
}
