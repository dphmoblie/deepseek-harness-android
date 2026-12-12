package io.deepseekharness.mobile.accessibility

import org.json.JSONArray
import org.json.JSONObject

/** 应用内匹配试运行。只接受显式草稿和一个模拟节点，调用方拿不到可执行的决策。 */
internal object AutomationRuleTrial {
    private const val MAX_PATTERNS_PER_LIST = 16
    private const val MAX_SIZE = 16_384
    private const val INVALID = "INVALID_INPUT"
    private const val UNAVAILABLE = "UNAVAILABLE"
    private val requestFields = setOf("packageName", "rule", "sample")
    private val sampleFields = setOf(
        "activityName", "className", "text", "viewId", "desc", "clickable", "enabled", "editable", "width", "height",
    )
    private val classNamePattern = Regex("""\.?[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*""")

    // 仅为手填样本限定正则复杂度。允许类名、锚点、分支、转义点和美元符，以及最多两处 .* 或 .+。
    // 不改写表达式；符合条件的原文仍由规则解析器校验、原生匹配器判定。
    private val trialPattern = Regex("""(?:[A-Za-z0-9_^$|]|\.[*+]?|\\[.$])+""")

    fun evaluate(data: JSONObject): String = try {
        require(data.length() == requestFields.size && data.keys().asSequence().all(requestFields::contains))
        val owner = requireNotNull(data.opt("packageName") as? String)
        require(AccessibilityAutomationPolicy.validPackage(owner))
        val sample = requireNotNull(data.opt("sample") as? JSONObject)
        val node = sampleNode(sample)
        val draft = requireNotNull(data.opt("rule") as? JSONObject)
        if (!checkDraft(draft)) {
            "UNSUPPORTED_PATTERN"
        } else {
            val rule = AutomationRule.fromJson(draft)
            require(rule.packageName == owner)
            require(jsonUtf8Bytes(draft.toString()) <= AutomationRuleLimits.MAX_PACKAGE_JSON_BYTES)
            // 每次只评估首个窗口事件。保留停用、延迟和所有选择器，不提交任何计数。
            val result = AutomationRuleMatcher.match(
                root = node,
                screen = AutomationScreenInfo(owner, sample.opt("activityName") as? String),
                rules = listOf(rule),
                state = AutomationMatchState(),
            )
            val code = result.decisions.singleOrNull()?.code ?: result.skipped.singleOrNull()?.code ?: UNAVAILABLE
            when (code) {
                AutomationSkipCodes.MATCHED, AutomationSkipCodes.CLICK_CENTER_FALLBACK,
                AutomationSkipCodes.RULE_DISABLED, AutomationSkipCodes.ACTIVITY_UNKNOWN,
                AutomationSkipCodes.ACTIVITY_NOT_ALLOWED, AutomationSkipCodes.ACTIVITY_EXCLUDED,
                AutomationSkipCodes.MATCH_DELAY_PENDING, AutomationSkipCodes.NODE_NOT_FOUND -> code
                else -> UNAVAILABLE
            }
        }
    } catch (_: IllegalArgumentException) {
        // 规则校验异常可能含输入原文，只保留受控结论。
        INVALID
    } catch (_: Exception) {
        UNAVAILABLE
    }

    /** 先限制容器和字符串，再交给 AutomationRule.fromJson 严格校验字段、类型、取值和动作。 */
    private fun checkDraft(draft: JSONObject): Boolean {
        // 只接受当前表单完整的 11 个字段，缺失时不能套用解析器的启用、延迟等默认值。
        require(draft.length() == 11)
        checkFields(draft, setOf("allowActivities", "denyActivities", "selectors", "action"))
        checkFields(requireNotNull(draft.opt("action") as? JSONObject))
        val selectors = requireNotNull(draft.opt("selectors") as? JSONArray)
        require(selectors.length() in 1..AutomationRuleLimits.MAX_SELECTORS)
        for (index in 0 until selectors.length()) {
            checkFields(requireNotNull(selectors.opt(index) as? JSONObject))
        }
        for (field in listOf("allowActivities", "denyActivities")) {
            val patterns = requireNotNull(draft.opt(field) as? JSONArray)
            require(patterns.length() <= MAX_PATTERNS_PER_LIST)
            for (index in 0 until patterns.length()) {
                val pattern = requireNotNull(patterns.opt(index) as? String)
                checkText(pattern)
                if (pattern.count { it == '*' || it == '+' } > 2 || !trialPattern.matches(pattern)) return false
            }
        }
        return true
    }

    private fun checkFields(json: JSONObject, containers: Set<String> = emptySet()) {
        require(json.length() <= 13)
        for (key in json.keys()) {
            require(key.length <= 32)
            if (key in containers) continue
            when (val value = json.opt(key)) {
                is String -> checkText(value)
                is Boolean, is Int, is Long -> Unit
                else -> throw IllegalArgumentException()
            }
        }
    }

    private fun checkText(text: String) {
        require(text.length in 1..AutomationRuleLimits.MAX_STRING_CHARS && text.isNotBlank())
        require(text.none { it.isISOControl() || it in '\u2028'..'\u202e' || it in '\u2066'..'\u2069' })
    }

    private fun sampleNode(sample: JSONObject): AutomationNode {
        require(sample.length() <= sampleFields.size && sample.keys().asSequence().all(sampleFields::contains))
        fun sampleText(key: String): String? {
            if (!sample.has(key)) return null
            return requireNotNull(sample.opt(key) as? String).also(::checkText)
        }
        fun flag(key: String) = requireNotNull(sample.opt(key) as? Boolean)
        fun size(key: String) = requireNotNull(sample.opt(key) as? Int).also { require(it in 0..MAX_SIZE) }

        sampleText("activityName")?.let { require(classNamePattern.matches(it)) }
        val className = sampleText("className")?.also { require(classNamePattern.matches(it)) }
        val viewId = sampleText("viewId")?.let { Selector.fromJson(JSONObject().put("id", it)).id }
        val text = sampleText("text")
        val desc = sampleText("desc")
        require(className != null || viewId != null || text != null || desc != null)
        return AutomationNode(
            className = className, text = text, viewId = viewId, desc = desc,
            clickable = flag("clickable"), enabled = flag("enabled"), editable = flag("editable"),
            bounds = AutomationBounds(0, 0, size("width"), size("height")),
        )
    }
}
