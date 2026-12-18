package io.deepseekharness.mobile.runtime.diagnostics

import android.content.Context
import android.system.Os
import io.deepseekharness.mobile.runtime.utf8TailWithin
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.charset.StandardCharsets
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.BasicFileAttributes
import java.time.Clock
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale
import org.json.JSONObject

/**
 * 脱敏后的前端、WebView 与会话异常记录本。
 *
 * 与 [DiagnosticLog] 的分工：
 * - [DiagnosticLog] 保持**纯受控枚举 + 计数**时间线（`diagnostic-YYYY-MM-DD.log`），零自由文本；
 * - 本类存放经过严格凭据与路径脱敏的短上下文（组件名、交互动作、HTTP 状态、错误类名、截断后的脱敏摘要与面包屑），
 *   补齐此前「会话回合报错、WebView 报错、前端组件静默失败与无报错交互卡死」在诊断日志中完全缺席的盲区。
 *
 * 存储：`noBackupFilesDir/diagnostics/incidents.log`（不匹配 `diagnostic-YYYY-MM-DD.log`，
 * 不会干扰按日保留策略），单文件硬上限 192 KiB，超出时按 UTF-8 行边界裁剪保留最新 128 KiB。
 */
class ClientIncidentLog internal constructor(
    noBackupFilesDir: Path,
    private val clock: Clock = Clock.systemUTC(),
    private val chmodOriginal: (String, Int) -> Unit = Os::chmod,
    private val deleteOriginal: (Path) -> Boolean = Files::deleteIfExists,
) {
    constructor(context: Context) : this(context.applicationContext.noBackupFilesDir.toPath())

    private val directory = noBackupFilesDir.resolve(DIAGNOSTIC_DIRECTORY_NAME)
    private val file = directory.resolve(FILE_NAME)

    fun record(
        level: DiagnosticLevel,
        source: String,
        code: String,
        component: String? = null,
        action: String? = null,
        status: Int? = null,
        detail: String? = null,
        instant: Instant = clock.instant(),
    ) {
        val line = formatIncidentLine(
            instant = instant,
            level = level,
            source = source,
            code = code,
            component = component,
            action = action,
            status = status,
            detail = detail,
        )
        synchronized(PROCESS_LOCK) {
            try {
                ensurePrivateDirectory()
                appendBounded(line)
            } catch (_: Throwable) {
                // 诊断记录绝不能影响被观测的业务路径或向外扩散异常。
            }
        }
    }

    fun hasContent(): Boolean = synchronized(PROCESS_LOCK) {
        try {
            val attrs = Files.readAttributes(file, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
            attrs.isRegularFile && !attrs.isSymbolicLink && attrs.size() > 0L
        } catch (_: Throwable) {
            false
        }
    }

    fun read(maxBytes: Int = DiagnosticPolicy.DEFAULT_READ_BYTES): DiagnosticText = synchronized(PROCESS_LOCK) {
        val budget = DiagnosticPolicy.clampReadBytes(maxBytes)
        val raw = try {
            val attrs = Files.readAttributes(file, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
            if (!attrs.isRegularFile || attrs.isSymbolicLink) "" else Files.readAllBytes(file).toString(StandardCharsets.UTF_8)
        } catch (_: Throwable) {
            ""
        }
        val total = raw.toByteArray(StandardCharsets.UTF_8).size.toLong()
        DiagnosticText(
            text = utf8TailWithin(raw, budget),
            maxBytes = budget,
            totalBytes = total,
            truncated = total > budget,
        )
    }

    fun clear() = synchronized(PROCESS_LOCK) {
        try {
            deleteOriginal(file)
        } catch (_: Throwable) {
            // 清理失败不阻断后续状态返回。
        }
    }

    private fun ensurePrivateDirectory() {
        val attributes = try {
            Files.readAttributes(directory, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
        } catch (_: NoSuchFileException) {
            try {
                Files.createDirectory(directory)
            } catch (_: FileAlreadyExistsException) {
                // 并发创建已由同进程完成。
            }
            Files.readAttributes(directory, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
        }
        if (!attributes.isDirectory || attributes.isSymbolicLink) {
            throw IOException("Invalid diagnostics directory")
        }
        chmodOriginal(directory.toString(), DIRECTORY_MODE)
    }

    private fun appendBounded(line: String) {
        val lineBytes = line.toByteArray(StandardCharsets.UTF_8)
        if (Files.exists(file, LinkOption.NOFOLLOW_LINKS)) {
            val attrs = Files.readAttributes(file, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
            if (!attrs.isRegularFile || attrs.isSymbolicLink) throw IOException("Invalid incident log file")
            if (attrs.size() + lineBytes.size > MAX_FILE_BYTES) {
                val existing = Files.readAllBytes(file).toString(StandardCharsets.UTF_8)
                val trimmed = trimToLineBoundary(utf8TailWithin(existing + line, COMPACT_TARGET_BYTES))
                writeWhole(trimmed.toByteArray(StandardCharsets.UTF_8))
                return
            }
            FileChannel.open(
                file,
                StandardOpenOption.WRITE,
                StandardOpenOption.APPEND,
                LinkOption.NOFOLLOW_LINKS,
            ).use { channel ->
                chmodOriginal(file.toString(), FILE_MODE)
                val buffer = ByteBuffer.wrap(lineBytes)
                while (buffer.hasRemaining()) channel.write(buffer)
                channel.force(true)
            }
        } else {
            writeWhole(lineBytes)
        }
    }

    private fun writeWhole(bytes: ByteArray) {
        FileChannel.open(
            file,
            StandardOpenOption.CREATE,
            StandardOpenOption.TRUNCATE_EXISTING,
            StandardOpenOption.WRITE,
            LinkOption.NOFOLLOW_LINKS,
        ).use { channel ->
            chmodOriginal(file.toString(), FILE_MODE)
            val buffer = ByteBuffer.wrap(bytes)
            while (buffer.hasRemaining()) channel.write(buffer)
            channel.force(true)
        }
    }

    /** 结构化会话错误载荷（来自访客插件 `report-session-error`）。 */
    data class SessionErrorReport(
        val category: String,
        val code: String,
        val status: Int?,
        val component: String,
        val summary: String,
    )

    /** 结构化 Harness WebView 控制台诊断（来自 [HarnessDiagnostics] 或 console.error）。 */
    data class WebViewConsoleDiagnostic(
        val level: DiagnosticLevel,
        val event: DiagnosticEvent,
        val code: String,
        val reason: String,
        val component: String,
        val status: Int?,
        val detail: String,
    )

    companion object {
        const val FILE_NAME = "incidents.log"
        const val MAX_FILE_BYTES = 512L * 1024
        const val COMPACT_TARGET_BYTES = 384 * 1024
        const val MAX_DETAIL_CHARS = 800
        const val MAX_SESSION_ERROR_PARAM_CHARS = 1536
        private const val DIRECTORY_MODE = 0b111_000_000
        private const val FILE_MODE = 0b110_000_000
        private val PROCESS_LOCK = Any()

        private val ALLOWED_SOURCES = setOf("shell", "bridge", "webview", "session", "native")
        private val ALLOWED_CATEGORIES = setOf(
            "turn_error", "turn_blocked", "turn_aborted", "turn_other",
            "llm_error", "tool_error", "session_error", "stream_error",
        )
        private val CODE_PATTERN = Regex("^[A-Z][A-Z0-9_]{0,47}$")
        private val TOKEN_PATTERN = Regex("^[a-z0-9][a-z0-9._-]{0,47}$")
        private val SESSION_DIGEST_PATTERN = Regex("^[0-9a-f]{16}$")

        // 凭据、令牌与本机隐私路径的纵深脱敏规则。
        private val BIDI_OR_CONTROL = Regex("[\\u0000-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2069\\uFEFF]")
        private val AUTH_HEADER = Regex("(?i)\\b(authorization|proxy-authorization)\\b\\s*[:=]\\s*(?:(?:bearer|basic|token|digest)\\s+)?[^\\s,;|]+")
        private val API_KEY_PREFIX = Regex("\\b(?:sk|rk|pk|gsk|xai|ghp|gho|ghu|ghs|ghr|glpat|xox[baprs])-[A-Za-z0-9._-]{8,}")
        private val GOOGLE_API_KEY = Regex("\\bAIza[0-9A-Za-z_-]{16,}")
        private val JWT_TOKEN = Regex("\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}(?:\\.[A-Za-z0-9_-]{4,})?")
        private val QUERY_SECRET = Regex("(?i)([?&](?:token|key|api_key|apikey|code|secret|auth|password|sig)=)[^&\\s]+")
        private val DEVICE_PATH = Regex("(?:(?:/data/(?:user/\\d+|data)/[^\\s'\")\\]]+)|(?:/storage/emulated/\\d+/[^\\s'\")\\]]+)|(?:/sdcard/[^\\s'\")\\]]+)|(?:/root/\\.dsh/[^\\s'\")\\]]+))")
        private val WHITESPACE = Regex("\\s+")

        /** 清洗自由文本：去控制符与 Bidi、脱敏密钥/令牌/设备路径、单行有界截断。 */
        fun sanitizeDetail(raw: String?, maxChars: Int = MAX_DETAIL_CHARS): String {
            if (raw.isNullOrBlank()) return ""
            val singleLine = raw
                .replace(BIDI_OR_CONTROL, " ")
                .replace('|', '/')
                .replace(WHITESPACE, " ")
                .trim()
            if (singleLine.isEmpty()) return ""
            val authRedacted = singleLine.replace(AUTH_HEADER, "auth_header=<redacted>")
            val scrubbed = DiagnosticPolicy.scrubExport(authRedacted)
                .replace(API_KEY_PREFIX, "<redacted-key>")
                .replace(GOOGLE_API_KEY, "<redacted-key>")
                .replace(JWT_TOKEN, "<redacted-jwt>")
                .replace(QUERY_SECRET) { "${it.groupValues[1]}<redacted>" }
                .replace(DEVICE_PATH, "<path>")
            return if (scrubbed.length <= maxChars) scrubbed else scrubbed.take(maxChars - 1) + "…"
        }

        fun normalizeCode(raw: String?, fallback: String = "UNKNOWN_ERROR"): String {
            val cleaned = raw?.trim()?.uppercase(Locale.ROOT)
                ?.replace(Regex("[^A-Z0-9_]"), "_")
                ?.replace(Regex("_+"), "_")
                ?.trim('_')
                ?.take(48)
                .orEmpty()
            return if (CODE_PATTERN.matches(cleaned)) cleaned else fallback
        }

        fun normalizeToken(raw: String?, fallback: String? = null): String? {
            val cleaned = raw?.trim()?.lowercase(Locale.ROOT)
                ?.replace(Regex("[^a-z0-9._-]"), "_")
                ?.replace(Regex("_+"), "_")
                ?.trim('_', '.', '-')
                ?.take(48)
                .orEmpty()
            return if (TOKEN_PATTERN.matches(cleaned)) cleaned else fallback
        }

        fun formatIncidentLine(
            instant: Instant,
            level: DiagnosticLevel,
            source: String,
            code: String,
            component: String? = null,
            action: String? = null,
            status: Int? = null,
            detail: String? = null,
        ): String {
            val safeSource = source.lowercase(Locale.ROOT).takeIf { it in ALLOWED_SOURCES } ?: "shell"
            val safeCode = normalizeCode(code)
            val safeComponent = normalizeToken(component)
            val safeAction = normalizeToken(action)
            val safeDetail = sanitizeDetail(detail)
            val builder = StringBuilder(128)
            builder.append(DateTimeFormatter.ISO_INSTANT.format(instant))
                .append('|').append(level.name)
                .append('|').append(safeSource)
                .append("|code=").append(safeCode)
            if (safeComponent != null) builder.append("|component=").append(safeComponent)
            if (safeAction != null) builder.append("|action=").append(safeAction)
            if (status != null && status in 0..999_999) builder.append("|status=").append(status)
            if (safeDetail.isNotEmpty()) builder.append("|detail=").append(safeDetail)
            builder.append('\n')
            return builder.toString()
        }

        /** 解析访客插件经 `/device-command` 上报的 `report-session-error` 载荷。 */
        fun parseSessionErrorPayload(param: String): SessionErrorReport? {
            if (param.isEmpty() || param.length > MAX_SESSION_ERROR_PARAM_CHARS) return null
            val json = try {
                JSONObject(param)
            } catch (_: Throwable) {
                return null
            }
            val session = json.optString("session", "")
            if (session.isNotEmpty() && !SESSION_DIGEST_PATTERN.matches(session)) return null
            val category = normalizeToken(json.optString("category", ""), "session_error")
                ?.takeIf { it in ALLOWED_CATEGORIES } ?: "session_error"
            val code = normalizeCode(json.optString("code", ""), "SESSION_ERROR")
            val rawStatus = json.opt("status")
            val status = when (rawStatus) {
                is Int -> rawStatus.takeIf { it in 100..599 }
                is Long -> rawStatus.toInt().takeIf { it in 100..599 }
                else -> null
            }
            val tool = normalizeToken(json.optString("tool", ""))
            val component = if (tool != null) "tool_$tool".take(48) else "dsh_session"
            val summary = sanitizeDetail(json.optString("summary", ""), 600)
            return SessionErrorReport(
                category = category,
                code = code,
                status = status,
                component = component,
                summary = summary,
            )
        }

        /** 解析 Harness WebView 的 console 消息（结构化 `[dsh-webview-diag]` 或原始 ERROR）。 */
        fun parseHarnessConsoleDiagnostic(message: String?, levelName: String): WebViewConsoleDiagnostic? {
            val raw = message?.trim().orEmpty()
            if (raw.isEmpty()) return null
            val prefix = "[dsh-webview-diag]"
            if (raw.startsWith(prefix)) {
                val body = raw.removePrefix(prefix).trim()
                val json = try {
                    JSONObject(body)
                } catch (_: Throwable) {
                    return null
                }
                val kind = normalizeToken(json.optString("kind", ""), "js_error") ?: "js_error"
                val status = (json.opt("status") as? Number)?.toInt()?.takeIf { it in 0..999_999 }
                val code = normalizeCode(json.optString("code", ""), when (kind) {
                    "fetch_error", "http_error" -> if (status != null) "WEBVIEW_HTTP_$status" else "WEBVIEW_FETCH_ERROR"
                    "ws_error", "ws_close" -> "WEBVIEW_WS_ERROR"
                    "unhandled_rejection" -> "WEBVIEW_UNHANDLED_REJECTION"
                    "resource_error" -> "WEBVIEW_RESOURCE_ERROR"
                    else -> "WEBVIEW_JS_ERROR"
                })
                val pathBucket = sanitizeDetail(json.optString("path", ""), 80)
                val msg = sanitizeDetail(json.optString("msg", ""), 180)
                val detail = listOf(pathBucket, msg).filter { it.isNotEmpty() }.joinToString(" - ")
                val isSessionLike = kind == "fetch_error" || kind == "http_error" || kind == "ws_error" || kind == "ws_close"
                return WebViewConsoleDiagnostic(
                    level = if (status != null && status in 400..499 && status != 401 && status != 402) DiagnosticLevel.WARN else DiagnosticLevel.ERROR,
                    event = if (isSessionLike) DiagnosticEvent.SESSION_ERROR else DiagnosticEvent.WEBVIEW_ERROR,
                    code = code,
                    reason = kind,
                    component = "harness_webview",
                    status = status,
                    detail = detail,
                )
            }
            if (levelName != "ERROR") return null
            val cleaned = sanitizeDetail(raw, 200)
            if (cleaned.isEmpty()) return null
            val classifiedCode = when {
                cleaned.contains("ChunkLoadError", ignoreCase = true) ||
                    cleaned.contains("Loading chunk", ignoreCase = true) -> "CHUNK_LOAD_FAILED"
                cleaned.contains("is not a function", ignoreCase = true) -> "WEBVIEW_API_MISSING"
                cleaned.contains("WebSocket", ignoreCase = true) -> "WEBVIEW_WS_ERROR"
                cleaned.contains("401", ignoreCase = true) || cleaned.contains("Unauthorized", ignoreCase = true) -> "WEBVIEW_HTTP_401"
                cleaned.contains("402", ignoreCase = true) -> "LLM_PAYMENT_REQUIRED"
                cleaned.contains("429", ignoreCase = true) -> "LLM_RATE_LIMITED"
                else -> "WEBVIEW_CONSOLE_ERROR"
            }
            return WebViewConsoleDiagnostic(
                level = DiagnosticLevel.ERROR,
                event = DiagnosticEvent.WEBVIEW_ERROR,
                code = classifiedCode,
                reason = "console_error",
                component = "harness_webview",
                status = null,
                detail = cleaned,
            )
        }

        private fun trimToLineBoundary(text: String): String {
            val firstNewline = text.indexOf('\n')
            return if (firstNewline >= 0 && firstNewline + 1 < text.length) {
                text.substring(firstNewline + 1)
            } else {
                text
            }
        }
    }
}
