package io.deepseekharness.mobile.runtime.diagnostics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset

class ClientIncidentLogTest {
    private val fixedInstant: Instant = Instant.parse("2026-09-12T10:20:30Z")
    private val fixedClock: Clock = Clock.fixed(fixedInstant, ZoneOffset.UTC)

    @Test
    fun sanitizeDetailScrubsCredentialsJwtQuerySecretsAndDevicePaths() {
        val sample = "sk-" + "x".repeat(20)
        val raw = "Authorization: Bearer my-secret-token-1234 " +
            "$sample " +
            "https://host/api?token=abcd&x=1 " +
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig999 " +
            "/data/user/0/io.deepseekharness.mobile/files/key.json " +
            "/storage/emulated/0/Documents/secret.txt|pipe\nnewline"
        val cleaned = ClientIncidentLog.sanitizeDetail(raw, 400)
        assertFalse(cleaned.contains("my-secret-token-1234"))
        assertFalse(cleaned.contains(sample))
        assertFalse(cleaned.contains("token=abcd"))
        assertFalse(cleaned.contains("eyJhbGciOiJIUzI1NiJ9"))
        assertFalse(cleaned.contains("/data/user/0/"))
        assertFalse(cleaned.contains("/storage/emulated/0/"))
        assertFalse(cleaned.contains('|'))
        assertFalse(cleaned.contains('\n'))
        assertTrue(cleaned.contains("<redacted"))
        assertTrue(cleaned.contains("<path>"))
    }

    @Test
    fun parseSessionErrorPayloadValidatesSchemaAndScrubsSummary() {
        val valid = """{"session":"0123456789abcdef","category":"turn_error","code":"LLM_PAYMENT_REQUIRED","status":402,"tool":"bash","summary":"Balance empty sk-secret1234567890"}"""
        val parsed = ClientIncidentLog.parseSessionErrorPayload(valid)
        assertNotNull(parsed)
        assertEquals("turn_error", parsed!!.category)
        assertEquals("LLM_PAYMENT_REQUIRED", parsed.code)
        assertEquals(402, parsed.status)
        assertEquals("tool_bash", parsed.component)
        assertFalse(parsed.summary.contains("sk-secret1234567890"))

        // 非法 session 摘要或超长载荷必须拒收。
        assertNull(ClientIncidentLog.parseSessionErrorPayload("""{"session":"not-a-digest","code":"SESSION_ERROR"}"""))
        assertNull(ClientIncidentLog.parseSessionErrorPayload("x".repeat(ClientIncidentLog.MAX_SESSION_ERROR_PARAM_CHARS + 1)))
        assertNull(ClientIncidentLog.parseSessionErrorPayload("not json"))
    }

    @Test
    fun parseHarnessConsoleDiagnosticHandlesStructuredTagAndErrorLogs() {
        val structured = """[dsh-webview-diag] {"kind":"http_error","status":402,"path":"/api/chat","msg":"Payment Required"}"""
        val parsed = ClientIncidentLog.parseHarnessConsoleDiagnostic(structured, "ERROR")
        assertNotNull(parsed)
        assertEquals(DiagnosticEvent.SESSION_ERROR, parsed!!.event)
        assertEquals("WEBVIEW_HTTP_402", parsed.code)
        assertEquals(402, parsed.status)
        assertTrue(parsed.detail.contains("/api/chat"))

        // 非 ERROR 普通 console.log 忽略，避免污染记录。
        assertNull(ClientIncidentLog.parseHarnessConsoleDiagnostic("ordinary info message", "LOG"))
        val rawErr = ClientIncidentLog.parseHarnessConsoleDiagnostic("ChunkLoadError: Loading chunk 42 failed", "ERROR")
        assertNotNull(rawErr)
        assertEquals("CHUNK_LOAD_FAILED", rawErr!!.code)
    }

    @Test
    fun recordReadCompactAndClearWorkWithinBoundedFile() {
        val dir = Files.createTempDirectory("incident-log-test")
        try {
            val log = ClientIncidentLog(
                noBackupFilesDir = dir,
                clock = fixedClock,
                chmodOriginal = { _, _ -> },
            )
            assertFalse(log.hasContent())
            log.record(
                level = DiagnosticLevel.ERROR,
                source = "session",
                code = "LLM_RATE_LIMITED",
                component = "dsh_session",
                action = "llm_error",
                status = 429,
                detail = "rate limit exceeded",
            )
            assertTrue(log.hasContent())
            val read = log.read(64 * 1024)
            assertTrue(read.text.contains("code=LLM_RATE_LIMITED"))
            assertTrue(read.text.contains("status=429"))
            assertFalse(read.truncated)

            log.clear()
            assertFalse(log.hasContent())
            assertEquals("", log.read(64 * 1024).text)
        } finally {
            dir.toFile().deleteRecursively()
        }
    }

    @Test
    fun diagnosticPolicyAcceptsNewEventsAndKeysWhileRejectingHostileValues() {
        val okLine = DiagnosticPolicy.recordLine(
            instant = fixedInstant,
            level = DiagnosticLevel.ERROR,
            event = DiagnosticEvent.SESSION_ERROR,
            fields = mapOf(
                "code" to "LLM_AUTH_FAILED",
                "component" to "dsh_session",
                "action" to "turn_error",
                "status" to "401",
            ),
        )
        assertTrue(okLine.contains("|ERROR|SESSION_ERROR|"))
        assertTrue(okLine.contains("code=LLM_AUTH_FAILED"))
        assertTrue(okLine.contains("component=dsh_session"))
        assertTrue(okLine.contains("action=turn_error"))
        assertTrue(okLine.contains("status=401"))

        val hostileLine = DiagnosticPolicy.recordLine(
            instant = fixedInstant,
            level = DiagnosticLevel.ERROR,
            event = DiagnosticEvent.UI_ERROR,
            fields = mapOf(
                "component" to "/data/user/0/secret",
                "action" to "has space",
                "status" to "not-a-number",
            ),
        )
        assertEquals("2026-09-12T10:20:30Z|ERROR|UI_ERROR\n", hostileLine)
    }

    @Test
    fun shouldExportIncludesIncidentLogEvenWithoutDiagnosticFilesOrHarnessLog() {
        assertFalse(
            DiagnosticPolicy.shouldExport(
                hasDiagnosticEntries = false,
                includeHarnessLog = false,
                harnessLog = null,
                incidentLog = null,
            ),
        )
        assertFalse(
            DiagnosticPolicy.shouldExport(
                hasDiagnosticEntries = false,
                includeHarnessLog = false,
                harnessLog = null,
                incidentLog = "   \n",
            ),
        )
        val formatted = ClientIncidentLog.formatIncidentLine(
            instant = fixedInstant,
            level = DiagnosticLevel.ERROR,
            source = "shell",
            code = "UI_DEAD_CLICK",
            component = "home_button",
            action = "dead_click",
            detail = "Authorization: Bearer leak123 path=/data/user/0/app/a.txt",
        )
        assertTrue(
            DiagnosticPolicy.shouldExport(
                hasDiagnosticEntries = false,
                includeHarnessLog = false,
                harnessLog = null,
                incidentLog = formatted,
            ),
        )
        val scrubbedForExport = DiagnosticPolicy.scrubExport(formatted)
        assertTrue(DiagnosticPolicy.INCIDENT_SECTION_HEADER.contains("前端与会话异常记录"))
        assertTrue(scrubbedForExport.contains("code=UI_DEAD_CLICK"))
        assertTrue(scrubbedForExport.contains("auth_header=<redacted>"))
        assertTrue(scrubbedForExport.contains("<path>"))
        assertFalse(scrubbedForExport.contains("leak123"))
        assertFalse(scrubbedForExport.contains("/data/user/0/"))
    }
}
