package io.deepseekharness.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URI

class HarnessPageSessionTest {
    @Test
    fun onlyTheFirstCommitOfAnAcceptedOpenCounts() {
        val gate = HarnessPageLoadGate(openedAt = 100)
        assertNull(gate.firstCommitMillis(110))
        gate.onCookieStored(true)
        assertEquals(45L, gate.firstCommitMillis(145))
        assertNull(gate.firstCommitMillis(150))

        val cancelled = HarnessPageLoadGate(openedAt = 200)
        cancelled.onCookieStored(true)
        cancelled.cancel()
        assertNull(cancelled.firstCommitMillis(250))
        val restored = HarnessPageLoadGate()
        restored.onCookieStored(true)
        assertNull(restored.firstCommitMillis(320))
        val rejected = HarnessPageLoadGate(openedAt = 400)
        rejected.onCookieStored(false)
        assertNull(rejected.firstCommitMillis(450))
    }

    @Test
    fun acceptedCookieAllowsExactlyOnePageLoad() {
        val gate = HarnessPageLoadGate()

        assertEquals(CookieLoadDecision.LOAD, gate.onCookieStored(true))
        assertEquals(CookieLoadDecision.IGNORE, gate.onCookieStored(true))
    }

    @Test
    fun rejectedAndLateCookieCallbacksNeverLoadThePage() {
        val rejected = HarnessPageLoadGate()
        assertEquals(CookieLoadDecision.REJECT, rejected.onCookieStored(false))
        assertEquals(CookieLoadDecision.IGNORE, rejected.onCookieStored(true))

        val destroyed = HarnessPageLoadGate()
        destroyed.cancel()
        assertEquals(CookieLoadDecision.IGNORE, destroyed.onCookieStored(true))
    }

    @Test
    fun restartingCreatesANewGateAndCannotLoadFromTheOldCookieCallback() {
        val previous = HarnessPageLoadGate()
        previous.cancel()
        val restarted = HarnessPageLoadGate()

        assertEquals(CookieLoadDecision.IGNORE, previous.onCookieStored(true))
        assertEquals(CookieLoadDecision.LOAD, restarted.onCookieStored(true))
        assertEquals(CookieLoadDecision.IGNORE, previous.onCookieStored(false))
        assertEquals(CookieLoadDecision.IGNORE, restarted.onCookieStored(true))
    }

    @Test
    fun cookieIsHostOnlyHttpOnlyAndRejectsHeaderInjection() {
        val cookie = HarnessSessionCookie.authenticated("A".repeat(43))

        assertTrue(cookie.contains("HttpOnly"))
        assertTrue(cookie.contains("SameSite=Strict"))
        assertTrue(!cookie.contains("Domain="))
        assertThrows(IllegalArgumentException::class.java) {
            HarnessSessionCookie.authenticated("invalid; Domain=example.invalid")
        }
    }

    @Test
    fun cookieOriginOnlyAcceptsHarnessPortRange() {
        assertEquals("http://127.0.0.1:3080", HarnessSessionCookie.origin(3080))
        assertThrows(IllegalArgumentException::class.java) { HarnessSessionCookie.origin(80) }
        assertThrows(IllegalArgumentException::class.java) { HarnessSessionCookie.origin(65536) }
    }

    @Test
    fun harnessEntryUrlIncludesValidatedApplicationVersion() {
        // 运行时版本未知时不留空档：固定回退值同样占住第二个版本维度。
        assertEquals(
            "http://127.0.0.1:3080/?appVersion=0.1.8&runtimeVersion=none",
            HarnessPageUrl.withAppVersion("http://127.0.0.1:3080/", "0.1.8"),
        )
        assertThrows(IllegalArgumentException::class.java) {
            HarnessPageUrl.withAppVersion("https://example.invalid/", "0.1.8")
        }
        assertThrows(IllegalArgumentException::class.java) {
            HarnessPageUrl.withAppVersion("http://127.0.0.1:3080/", "0.1.8&unsafe=true")
        }
    }

    @Test
    fun authenticatedHarnessEntryRetainsTokenWhileAddingApplicationVersion() {
        val token = "A".repeat(41) + "_-"
        val entry = "http://127.0.0.1:3080/?token=$token"
        val page = URI(HarnessPageUrl.withAppVersion(entry, "0.1.9-mobile.5"))

        assertEquals(entry, HarnessPageUrl.parseEntryUrl(entry)?.toASCIIString())
        assertEquals("http", page.scheme)
        assertEquals("127.0.0.1", page.host)
        assertEquals(3080, page.port)
        assertEquals("/", page.rawPath)
        assertEquals("token=$token&appVersion=0.1.9-mobile.5&runtimeVersion=none", page.rawQuery)
        assertNull(page.rawFragment)
    }

    @Test
    fun harnessEntryCacheKeyIncludesRuntimeVersion() {
        assertEquals(
            "http://127.0.0.1:3080/?appVersion=0.1.21-preview&runtimeVersion=0.1.12",
            HarnessPageUrl.withVersions("http://127.0.0.1:3080/", "0.1.21-preview", "0.1.12"),
        )
        assertThrows(IllegalArgumentException::class.java) {
            HarnessPageUrl.withVersions("http://127.0.0.1:3080/", "0.1.21-preview", "bad&value")
        }
        assertTrue(
            HarnessPageUrl.withVersions("http://127.0.0.1:3080/", "0.1.21-preview", "v".repeat(96))
                .contains("runtimeVersion="),
        )
        assertThrows(IllegalArgumentException::class.java) {
            HarnessPageUrl.withVersions("http://127.0.0.1:3080/", "0.1.21-preview", "v".repeat(97))
        }
    }

    @Test
    fun harnessEntriesRejectUnexpectedOriginsPortsAndNoncanonicalPaths() {
        val tokenQuery = "?token=${"A".repeat(43)}"
        val invalidRoots = listOf(
            "https://127.0.0.1:3080/",
            "http://localhost:3080/",
            "http://127.0.0.1.example.invalid:3080/",
            "http://127.0.0.1:3080@example.invalid/",
            "http://user@127.0.0.1:3080/",
            "http://127.0.0.1:1023/",
            "http://127.0.0.1:65536/",
            "http://127.0.0.1:03080/",
            "http://127.0.0.1:3080",
            "http://127.0.0.1:3080//",
            "http://127.0.0.1:3080/%2f",
            "http://127.0.0.1:3080/../",
            "http://127.0.0.1:3080/\n",
        )
        invalidRoots.flatMap { listOf(it, it + tokenQuery) }.forEach { entry ->
            assertNull(HarnessPageUrl.parseEntryUrl(entry))
            assertThrows(IllegalArgumentException::class.java) {
                HarnessPageUrl.withAppVersion(entry, "0.1.9")
            }
        }
    }

    @Test
    fun harnessEntriesRejectExtraOrEncodedAuthenticationParameters() {
        val token = "A".repeat(43)
        val invalidSuffixes = listOf(
            "?",
            "?other=$token",
            "?token=",
            "?token=${"A".repeat(42)}",
            "?token=${"A".repeat(44)}",
            "?token=$token&token=$token",
            "?token=$token&appVersion=0.1.9",
            "?token=$token;other=value",
            "?token=$token#fragment",
            "?token=$token&",
            "?token=%41${"A".repeat(42)}",
            "?%74oken=$token",
            "?token=$token\r\n",
        )
        invalidSuffixes.forEach { suffix ->
            val entry = "http://127.0.0.1:3080/$suffix"
            assertNull(HarnessPageUrl.parseEntryUrl(entry))
            val failure = assertThrows(IllegalArgumentException::class.java) {
                HarnessPageUrl.withAppVersion(entry, "0.1.9")
            }
            assertTrue(failure.message?.contains(token) != true)
        }
    }

    @Test
    fun harnessEntryUrlIncludesValidatedSessionId() {
        assertEquals(
            "http://127.0.0.1:3080/?appVersion=0.1.21&runtimeVersion=0.1.12&sessionId=session-xyz_123.4",
            HarnessPageUrl.withVersions(
                "http://127.0.0.1:3080/",
                "0.1.21",
                "0.1.12",
                sessionId = "session-xyz_123.4",
            ),
        )
        // null 或空串的 sessionId 不拼接参数
        assertEquals(
            "http://127.0.0.1:3080/?appVersion=0.1.21&runtimeVersion=0.1.12",
            HarnessPageUrl.withVersions(
                "http://127.0.0.1:3080/",
                "0.1.21",
                "0.1.12",
                sessionId = null,
            ),
        )
        // 带空格、元字符或超长的非法 sessionId 一律抛 IllegalArgumentException
        assertThrows(IllegalArgumentException::class.java) {
            HarnessPageUrl.withVersions("http://127.0.0.1:3080/", "0.1.21", "0.1.12", sessionId = "bad session id")
        }
        assertThrows(IllegalArgumentException::class.java) {
            HarnessPageUrl.withVersions("http://127.0.0.1:3080/", "0.1.21", "0.1.12", sessionId = "id&evil=true")
        }
        assertThrows(IllegalArgumentException::class.java) {
            HarnessPageUrl.withVersions("http://127.0.0.1:3080/", "0.1.21", "0.1.12", sessionId = "s".repeat(201))
        }
    }
}
