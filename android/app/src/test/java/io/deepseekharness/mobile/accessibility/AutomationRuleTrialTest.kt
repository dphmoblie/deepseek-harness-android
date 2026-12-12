package io.deepseekharness.mobile.accessibility

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class AutomationRuleTrialTest {
    private val owner = "com.example.reader"
    private val rule = AutomationRule(
        id = "reader", packageName = owner,
        selectors = listOf(
            Selector(text = "阅读", textStartsWith = "阅", textEndsWith = "读", descContains = "按钮"),
            Selector(id = ":id/start", className = "android.widget.Button", enabled = true, editable = false,
                minWidth = 72, minHeight = 36),
        ),
        action = AutomationAction("click"),
    )

    private fun request(draft: AutomationRule = rule): JSONObject = JSONObject()
        .put("packageName", owner)
        .put("rule", draft.toJson())
        .put("sample", JSONObject()
            .put("activityName", "$owner.ReaderActivity")
            .put("text", "阅读").put("viewId", "$owner:id/start").put("desc", "阅读按钮")
            .put("className", "android.widget.Button")
            .put("clickable", true).put("enabled", true).put("editable", false)
            .put("width", 72).put("height", 36))

    @Test
    fun `每次只评估首个事件 不消耗次数 不更改输入 不返回原文或坐标`() {
        val data = request()
        val before = data.toString()
        repeat(3) { assertEquals("MATCHED", AutomationRuleTrial.evaluate(data)) }
        assertEquals(before, data.toString())
        data.getJSONObject("sample").put("clickable", false)
        assertEquals("CLICK_CENTER_FALLBACK", AutomationRuleTrial.evaluate(data))
        data.put("rule", rule.copy(action = AutomationAction("launch", uri = "https://example.com/page")).toJson())
        assertEquals("MATCHED", AutomationRuleTrial.evaluate(data))
    }

    @Test
    fun `同一节点必须满足每个选择器且不修剪样本文本`() {
        for ((key, value) in listOf(
            "text" to " 阅读 ", "viewId" to "$owner:id/restart", "desc" to "阅读",
            "className" to "android.widget.TextView", "enabled" to false, "editable" to true,
            "width" to 71, "height" to 35,
        )) {
            val data = request()
            data.getJSONObject("sample").put(key, value)
            assertEquals(key, "NODE_NOT_FOUND", AutomationRuleTrial.evaluate(data))
        }
    }

    @Test
    fun `停用 延迟和页面限制沿用匹配器的判定顺序`() {
        val restricted = rule.copy(
            allowActivities = listOf("""^com\.example\.reader\..*Activity$"""),
            denyActivities = listOf(".*OtherActivity"),
        )
        assertEquals("MATCHED", AutomationRuleTrial.evaluate(request(restricted)))
        assertEquals("RULE_DISABLED", AutomationRuleTrial.evaluate(request(rule.copy(enabled = false))))
        assertEquals("MATCH_DELAY_PENDING", AutomationRuleTrial.evaluate(request(rule.copy(matchDelayMs = 5000))))
        val data = request(restricted)
        val sample = data.getJSONObject("sample")
        sample.remove("activityName")
        assertEquals("ACTIVITY_UNKNOWN", AutomationRuleTrial.evaluate(data))
        sample.put("activityName", "Unlisted")
        assertEquals("ACTIVITY_NOT_ALLOWED", AutomationRuleTrial.evaluate(data))
        sample.put("activityName", "$owner.OtherActivity")
        assertEquals("ACTIVITY_EXCLUDED", AutomationRuleTrial.evaluate(data))
    }

    @Test
    fun `拒绝附加开关 嵌套树 缺字段 包名错配和非法草稿`() {
        fun reject(modify: (JSONObject) -> Unit) {
            val data = request()
            modify(data)
            assertEquals("INVALID_INPUT", AutomationRuleTrial.evaluate(data))
        }
        reject { it.put("apply", true) }
        reject { it.put("packageName", "com.example.other") }
        reject { it.getJSONObject("sample").put("children", JSONArray()) }
        reject { it.getJSONObject("sample").remove("enabled") }
        reject { it.getJSONObject("rule").remove("enabled") }
        reject { it.getJSONObject("rule").put("unknown", true) }
        reject { it.getJSONObject("rule").put("selectors", JSONArray().put(JSONObject())) }
        reject { it.getJSONObject("rule").getJSONObject("action").put("uri", "https://example.com") }
        reject { it.getJSONObject("rule").getJSONObject("action").put("type", "异常中不应透传的原文") }
        reject { data ->
            val sample = data.getJSONObject("sample")
            listOf("text", "desc", "viewId", "className").forEach { sample.remove(it) }
        }
    }

    @Test
    fun `文本 尺寸和标识严格限长限型`() {
        for ((key, value) in listOf(
            "clickable" to "true", "editable" to 0, "width" to -1, "width" to 1.5, "height" to 16385,
            "text" to "字".repeat(201), "desc" to "\u0000", "desc" to "\u202e反向",
            "text" to "   ", "viewId" to "start", "activityName" to ".*Activity", "className" to JSONObject.NULL,
        )) {
            val data = request()
            data.getJSONObject("sample").put(key, value)
            assertEquals(key, "INVALID_INPUT", AutomationRuleTrial.evaluate(data))
        }
        val data = request()
        data.getJSONObject("sample").put("width", 16384).put("desc", "字".repeat(198) + "按钮")
        assertEquals("MATCHED", AutomationRuleTrial.evaluate(data))
    }

    @Test
    fun `单项合规但规则整体超过字节上限时拒绝`() {
        val text = "字".repeat(200)
        val selector = Selector(
            text = text, textContains = text, textStartsWith = text, textEndsWith = text,
            desc = text, descContains = text, className = text,
        )
        val data = request(rule.copy(selectors = List(16) { selector }))
        assertEquals("INVALID_INPUT", AutomationRuleTrial.evaluate(data))
    }

    @Test
    fun `名单在编译前限量 超出试运行范围的正则不执行也不改写`() {
        for (patterns in listOf(List(17) { "Reader" }, listOf("a".repeat(201)), listOf("Reader\n"))) {
            assertEquals("INVALID_INPUT", AutomationRuleTrial.evaluate(request(rule.copy(denyActivities = patterns))))
        }
        for (pattern in listOf("[", "(Reader)+", ".*a.*b.*")) {
            assertEquals("UNSUPPORTED_PATTERN", AutomationRuleTrial.evaluate(request(rule.copy(allowActivities = listOf(pattern)))))
        }
    }
}
