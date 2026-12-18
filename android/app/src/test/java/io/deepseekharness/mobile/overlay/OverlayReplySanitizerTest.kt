package io.deepseekharness.mobile.overlay

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OverlayReplySanitizerTest {
    @Test
    fun returnsNullForBlankOrMarkdownOnlyInput() {
        assertNull(OverlayReplySanitizer.summarizeForBubble(null))
        assertNull(OverlayReplySanitizer.summarizeForBubble("   \n\t  "))
        assertNull(OverlayReplySanitizer.summarizeForBubble("```kotlin\n```"))
        assertNull(OverlayReplySanitizer.formatForReader("   "))
    }

    @Test
    fun stripsBidiControlCharsAndRedactsSecrets() {
        val malicious = "结果\u202E反转\u2066已完成，密钥 sk-abc1234567890XYZ 与 Bearer eyJhbGciOiJIUzI1NiJ9"
        val summary = OverlayReplySanitizer.summarizeForBubble(malicious)!!
        assertFalse(summary.contains('\u202E'))
        assertFalse(summary.contains('\u2066'))
        assertFalse(summary.contains("sk-abc1234567890XYZ"))
        assertFalse(summary.contains("eyJhbGciOiJIUzI1NiJ9"))
        assertTrue(summary.contains("[已脱敏]"))
    }

    @Test
    fun redactsPrivateKeyBlocks() {
        val raw = "日志：\n-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj\n-----END PRIVATE KEY-----\n结束"
        val formatted = OverlayReplySanitizer.formatForReader(raw)!!
        assertFalse(formatted.contains("MIIEvQIBADAN"))
        assertTrue(formatted.contains("[已脱敏]"))
        assertTrue(formatted.contains("结束"))
    }

    @Test
    fun simplifiesMarkdownAndRespectsLengthCaps() {
        val markdown = "## 会议总结\n\n- **接口联调** 已完成，详情见 [summary.md](file:///tmp/summary.md)\n- 使用 `gradlew` 验证\n\n\n\n下一步：压测"
        val bubble = OverlayReplySanitizer.summarizeForBubble(markdown, maxChars = 24)!!
        assertTrue(bubble.length <= 24)
        assertTrue(bubble.endsWith("…"))
        assertFalse(bubble.contains("**"))
        assertFalse(bubble.contains("##"))

        val reader = OverlayReplySanitizer.formatForReader(markdown, maxChars = 400)!!
        assertTrue(reader.contains("会议总结"))
        assertTrue(reader.contains("summary.md"))
        assertFalse(reader.contains("file:///tmp/summary.md"))
        assertFalse(reader.contains("\n\n\n"))
    }
}
