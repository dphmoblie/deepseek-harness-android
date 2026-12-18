package io.deepseekharness.mobile.overlay

/**
 * 悬浮球「AI 回复直显气泡 / 原地快读卡」的纯文本安全净化器（零 Android 依赖，可 JVM 单测）。
 *
 * 仅在用户主动开启「直显 AI 回复」且设备亮屏解锁时用于清洗宿主本地读到的本轮助手回复：
 * 1. 剔除 Bidi 方向控制字符与不可见控制字符，防止视觉欺骗；
 * 2. 脱敏常见 API Key、Bearer Token 与私钥块；
 * 3. 轻量清理 Markdown 语法噪声，分别生成紧凑气泡摘要（≤120 字）与分段快读正文（≤1200 字）。
 */
object OverlayReplySanitizer {
    const val MAX_BUBBLE_CHARS = 120
    const val MAX_READER_CHARS = 1200
    private const val REDACTED = "[已脱敏]"

    private val BIDI_AND_CONTROL = Regex(
        "[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]",
    )
    private val PRIVATE_KEY_BLOCK = Regex(
        "-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\\s\\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)",
    )
    private val SECRET_TOKENS = Regex(
        "(?i)(?:\\bBearer\\s+[A-Za-z0-9._~+/=-]{8,}|\\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}|\\bgh[pousr]_[A-Za-z0-9]{16,}|\\bAIza[0-9A-Za-z_-]{20,})",
    )
    private val CODE_FENCE_LINE = Regex("(?m)^\\s*```[^\\n]*$")
    private val MARKDOWN_LINK = Regex("\\[([^\\]]+)]\\(([^)]+)\\)")
    private val HEADING_OR_QUOTE = Regex("(?m)^\\s*(?:#{1,6}\\s+|>+\\s*)")
    private val INLINE_MARKDOWN = Regex("(\\*\\*|__|~~|`)")
    private val HORIZONTAL_SPACE = Regex("[ \\t\\r]+")
    private val EXCESS_NEWLINES = Regex("\\n{3,}")
    private val ALL_WHITESPACE = Regex("\\s+")

    fun stripBidiAndControl(text: String): String =
        BIDI_AND_CONTROL.replace(text, "")

    fun redactSecrets(text: String): String {
        val noKey = PRIVATE_KEY_BLOCK.replace(text, REDACTED)
        return SECRET_TOKENS.replace(noKey, REDACTED)
    }

    fun stripMarkdownLight(text: String): String {
        var out = text.replace("\r\n", "\n").replace('\r', '\n')
        out = CODE_FENCE_LINE.replace(out, "")
        out = MARKDOWN_LINK.replace(out, "$1")
        out = HEADING_OR_QUOTE.replace(out, "")
        out = INLINE_MARKDOWN.replace(out, "")
        return out
    }

    /** 生成紧凑气泡摘要：压成单段纯文本并按上限截断；清洗后为空则返回 null 供调用方回落固定文案。 */
    fun summarizeForBubble(raw: String?, maxChars: Int = MAX_BUBBLE_CHARS): String? {
        if (raw.isNullOrBlank() || maxChars <= 0) return null
        val cleaned = ALL_WHITESPACE.replace(sanitizeCore(raw), " ").trim()
        if (cleaned.isEmpty()) return null
        return truncateWithEllipsis(cleaned, maxChars)
    }

    /** 生成原地快读卡正文：保留段落与列表换行，按上限截断；清洗后为空则返回 null。 */
    fun formatForReader(raw: String?, maxChars: Int = MAX_READER_CHARS): String? {
        if (raw.isNullOrBlank() || maxChars <= 0) return null
        val lines = sanitizeCore(raw)
            .split('\n')
            .map { HORIZONTAL_SPACE.replace(it, " ").trim() }
            .joinToString("\n")
        val normalized = EXCESS_NEWLINES.replace(lines, "\n\n").trim()
        if (normalized.isEmpty()) return null
        return truncateWithEllipsis(normalized, maxChars)
    }

    private fun sanitizeCore(raw: String): String =
        stripMarkdownLight(redactSecrets(stripBidiAndControl(raw)))

    private fun truncateWithEllipsis(text: String, maxChars: Int): String {
        if (text.length <= maxChars) return text
        if (maxChars == 1) return "…"
        return text.substring(0, maxChars - 1).trimEnd() + "…"
    }
}
