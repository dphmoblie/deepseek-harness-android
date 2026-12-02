package io.deepseekharness.mobile

import io.deepseekharness.mobile.runtime.RuntimeFailure
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 会话元数据载荷的白名单与降级语义。
 *
 * 这些用例钉住三件事：
 * 1. 只有 `id`/`title`/`updatedAt`/`depth` 以及可选的 `parentId`/`agentName` 能出去——
 *    正文、`cwd`、路径与未知字段**结构性**消失；分组字段不合法时只丢字段、不丢整条；
 * 2. 读不到时回受控错误字段，**不用空列表冒充「没有会话」**；
 * 3. 条数上限与丢弃规则不会让界面声称「这就是全部」。
 */
class SessionCatalogTest {
    /** 一条访客可能回传的会话条目；`extra` 用来塞多余字段，验证白名单是结构性投影。 */
    private fun entry(id: String, title: String, updatedAt: Long, extra: Map<String, Any> = emptyMap()): JSONObject {
        val json = JSONObject().put("id", id).put("title", title).put("updatedAt", updatedAt)
        extra.forEach { (key, value) -> json.put(key, value) }
        return json
    }

    private fun payload(vararg entries: JSONObject): JSONObject =
        JSONObject().put("sessions", JSONArray(entries.toList())).put("truncated", false)

    private fun assertUnavailable(result: JSONObject, reason: String) {
        assertEquals(setOf("status", "reason"), result.keys().asSequence().toSet())
        assertEquals("unavailable", result.getString("status"))
        assertEquals(reason, result.getString("reason"))
        assertFalse(result.has("sessions"))
        assertFalse(result.has("error"))
    }

    @Test
    fun mapsSessionsAndKeepsTheGuestOrder() {
        val result = SessionCatalogPayload.fromProbe(
            true,
            false,
            payload(entry("session-b", "标题 B", 2000L), entry("session-a", "标题 A", 1000L)).toString() + "\n",
        )
        assertEquals("ready", result.getString("status"))
        assertEquals(setOf("status", "sessions", "truncated"), result.keys().asSequence().toSet())
        val sessions = result.getJSONArray("sessions")
        assertEquals(2, sessions.length())
        assertEquals("session-b", sessions.getJSONObject(0).getString("id"))
        assertEquals("标题 B", sessions.getJSONObject(0).getString("title"))
        assertEquals(2000L, sessions.getJSONObject(0).getLong("updatedAt"))
        assertEquals("session-a", sessions.getJSONObject(1).getString("id"))
        assertFalse(result.getBoolean("truncated"))
    }

    @Test
    fun readsTheLastLineOfTheGuestOutputOnly() {
        val output = "proot: 正在启动\n诊断行\n" + payload(entry("session-a", "标题", 1000L)).toString() + "\n"
        val result = SessionCatalogPayload.fromProbe(true, false, output)
        assertEquals(1, result.getJSONArray("sessions").length())
    }

    @Test
    fun keepsOnlyUniqueValidatedMailboxReferences() {
        val entry = JSONObject().put("root", "outbox").put("path", "结果/报告.tar").put("description", "不会回传")
        val output = JSONObject().put("references", JSONArray(listOf(entry, entry))).put("truncated", true)
        val result = SessionCatalogPayload.mailboxFromProbe(true, false, output.toString())
        val references = result.getJSONArray("references")
        assertEquals(1, references.length())
        assertEquals(setOf("root", "path"), references.getJSONObject(0).keys().asSequence().toSet())
        assertTrue(result.getBoolean("truncated"))
    }

    @Test
    fun rejectsMalformedMailboxReferencesAndDistinguishesFailures() {
        for (path in listOf("./report.tar", "../report.tar", "report.tar/", "/root/report.tar")) {
            val entry = JSONObject().put("root", "inbox").put("path", path)
            val output = JSONObject().put("references", JSONArray(listOf(entry))).put("truncated", false)
            val failure = assertThrows(RuntimeFailure::class.java) {
                SessionCatalogPayload.mailboxFromProbe(true, false, output.toString())
            }
            assertEquals(SessionCatalogPayload.FAILED, failure.code)
        }
        val missing = assertThrows(RuntimeFailure::class.java) {
            SessionCatalogPayload.mailboxFromProbe(false, false, "{\"error\":\"SESSION_CATALOG_MAILBOX_SESSION_NOT_FOUND\"}")
        }
        assertEquals(SessionCatalogPayload.MAILBOX_SESSION_NOT_FOUND, missing.code)
        val timeout = assertThrows(RuntimeFailure::class.java) {
            SessionCatalogPayload.mailboxFromProbe(false, true, "")
        }
        assertEquals(SessionCatalogPayload.TIMEOUT, timeout.code)
    }

    @Test
    fun capsSessionsAtEightyAndFlagsTruncation() {
        // 80 = 50 条未归档 + 20 条已归档（访客脚本按两侧各取，宿主只做上限兜底）。
        val entries = (1..90).map { entry("session-$it", "标题 $it", it.toLong()) }
        val result = SessionCatalogPayload.fromProbe(true, false, payload(*entries.toTypedArray()).toString())
        val sessions = result.getJSONArray("sessions")
        assertEquals(80, sessions.length())
        assertEquals("session-1", sessions.getJSONObject(0).getString("id"))
        assertEquals("session-80", sessions.getJSONObject(79).getString("id"))
        assertTrue(result.getBoolean("truncated"))
    }

    @Test
    fun reportsControlledErrorFieldsWhenTheSourceIsUnavailable() {
        val timedOut = SessionCatalogPayload.fromProbe(false, true, "")
        assertUnavailable(timedOut, SessionCatalogPayload.TIMEOUT)
        // 原始输出（可能含访客路径）一律不进回传体。

        val failed = SessionCatalogPayload.fromProbe(false, false, "proot error: 打不开 /root/.dsh/sessions\n")
        assertUnavailable(failed, SessionCatalogPayload.FAILED)

        val guestFailure = SessionCatalogPayload.fromProbe(true, false, "{\"error\":\"SESSION_CATALOG_UNREADABLE\"}\n")
        assertUnavailable(guestFailure, SessionCatalogPayload.FAILED)

        val missingRuntime = SessionCatalogPayload.unavailable(SessionCatalogPayload.NOT_INSTALLED)
        assertUnavailable(missingRuntime, SessionCatalogPayload.NOT_INSTALLED)
    }

    @Test
    fun dropsBodyPathsAndUnknownFields() {
        val body = "ZZ-SESSION-BODY-SENTINEL"
        val hostile = entry(
            "session-a",
            "正常标题",
            1000L,
            mapOf(
                "cwd" to "/root/secret-project",
                "path" to "/root/.dsh/sessions/-root-secret/session-a/session.v4.jsonl.zstd",
                "snippet" to body,
                "content" to body,
                "message" to body,
                "events" to JSONArray().put(JSONObject().put("type", "user/message").put("text", body)),
            ),
        )
        val result = SessionCatalogPayload.fromProbe(true, false, payload(hostile).toString())
        val session = result.getJSONArray("sessions").getJSONObject(0)
        // `depth` 恒在（缺省 0）；`parentId` / `agentName` 是可选字段，没有就不出现。
        assertEquals(setOf("id", "title", "updatedAt", "depth"), session.keys().asSequence().toSet())
        assertEquals(0, session.getInt("depth"))
        val serialized = result.toString()
        for (forbidden in listOf(body, "/root", ".dsh", "cwd", "snippet", "path", "events")) {
            assertFalse("回传体里不得出现 $forbidden", serialized.contains(forbidden))
        }
    }

    @Test
    fun forwardsTheArchiveFlagOnlyWhenItIsReallyTrue() {
        val result = SessionCatalogPayload.fromProbe(
            true,
            false,
            payload(
                entry("session-old", "旧会话", 2000L, mapOf("archived" to true)),
                entry("session-live", "在用会话", 1000L, mapOf("archived" to false)),
                // 字符串标记不算：归档与否不能靠「像 true 的字符串」来决定。
                entry("session-string", "字符串标记", 500L, mapOf("archived" to "true")),
            ).toString(),
        )
        val sessions = result.getJSONArray("sessions")
        assertTrue(sessions.getJSONObject(0).getBoolean("archived"))
        assertFalse(sessions.getJSONObject(1).has("archived"))
        assertFalse(sessions.getJSONObject(2).has("archived"))
    }

    @Test
    fun keepsGroupingFieldsButDropsEachInvalidOneWithoutLosingTheSession() {        val result = SessionCatalogPayload.fromProbe(
            true,
            false,
            payload(
                entry("session-parent", "父会话", 3000L, mapOf("depth" to 0)),
                entry(
                    "session-child",
                    "",
                    2000L,
                    mapOf("depth" to 1, "parentId" to "session-parent", "agentName" to "cordis"),
                ),
                // 三个字段都不合法：深度越界、父 id 带路径片段、预设名带空格与感叹号。
                entry("session-bad", "坏字段", 1000L, mapOf("depth" to 9, "parentId" to "../escape", "agentName" to "bad name!")),
            ).toString(),
        )
        val sessions = result.getJSONArray("sessions")
        val parent = sessions.getJSONObject(0)
        val child = sessions.getJSONObject(1)
        val bad = sessions.getJSONObject(2)

        // 主会话：深度 0，可选字段不出现。
        assertEquals(0, parent.getInt("depth"))
        assertFalse(parent.has("parentId"))
        assertFalse(parent.has("agentName"))

        // 子代理：三个字段原样保留，界面据此折叠进父会话。
        assertEquals(1, child.getInt("depth"))
        assertEquals("session-parent", child.getString("parentId"))
        assertEquals("cordis", child.getString("agentName"))

        // 坏字段只丢字段：整条会话仍然在列表里（少列一条同样是编造「没有这个会话」）。
        assertEquals(0, bad.getInt("depth"))
        assertFalse(bad.has("parentId"))
        assertFalse(bad.has("agentName"))
        assertEquals(3, sessions.length())
    }

    @Test
    fun dropsEntriesWithUnusableIdentifiersOrTimestamps() {
        val result = SessionCatalogPayload.fromProbe(
            true,
            false,
            payload(
                entry("session-a", "标题 A", 1000L),
                entry("会话-一", "中文 id 是合法形态", 1000L),
                entry("../etc/passwd", "越界 id", 1000L),
                entry("session/b", "带斜杠的 id", 1000L),
                entry("session\\b", "带反斜杠的 id", 1000L),
                entry("session b", "带空格的 id", 1000L),
                entry(".hidden", "点开头的 id", 1000L),
                entry("", "空 id", 1000L),
                entry("session-c", "负时间", -5L),
                entry("session-d", "越界时间", SessionCatalogPayload.MAX_TIMESTAMP_MILLIS + 1),
            ).toString(),
        )
        val sessions = result.getJSONArray("sessions")
        assertEquals(2, sessions.length())
        assertEquals("session-a", sessions.getJSONObject(0).getString("id"))
        assertEquals("会话-一", sessions.getJSONObject(1).getString("id"))
        // 丢过条目就不能声称「这就是全部」。
        assertTrue(result.getBoolean("truncated"))
    }

    @Test
    fun treatsAPayloadWhereEveryEntryIsUnusableAsUnavailableInsteadOfEmpty() {
        val result = SessionCatalogPayload.fromProbe(true, false, payload(entry("session/a", "x", 1L)).toString())
        assertUnavailable(result, SessionCatalogPayload.FAILED)
    }

    @Test
    fun doesNotCoerceIdentifierOrTimestampTypes() {
        val invalidValues = listOf(123, true, JSONObject.NULL, JSONObject(), JSONArray())
        for (id in invalidValues) {
            val invalid = entry("session-a", "标题", 1000L).put("id", id)
            val result = SessionCatalogPayload.fromProbe(true, false, payload(invalid).toString())
            assertUnavailable(result, SessionCatalogPayload.FAILED)
        }
        for (updatedAt in listOf("1000", 1000.5, true, JSONObject.NULL, JSONObject(), JSONArray())) {
            val invalid = entry("session-a", "标题", 1000L).put("updatedAt", updatedAt)
            val result = SessionCatalogPayload.fromProbe(true, false, payload(invalid).toString())
            assertUnavailable(result, SessionCatalogPayload.FAILED)
        }
        val valid = SessionCatalogPayload.fromProbe(
            true,
            false,
            payload(entry("session-a", "标题", 0L), entry("session-b", "标题", SessionCatalogPayload.MAX_TIMESTAMP_MILLIS)).toString(),
        )
        assertEquals(2, valid.getJSONArray("sessions").length())
    }

    @Test
    fun blanksNonStringTitlesWithoutLeakingTheirContents() {
        for (title in listOf(123, true, JSONObject.NULL, JSONObject().put("body", "BODY-SENTINEL"), JSONArray())) {
            val invalid = entry("session-a", "标题", 1000L).put("title", title)
            val result = SessionCatalogPayload.fromProbe(true, false, payload(invalid).toString())
            assertEquals("", result.getJSONArray("sessions").getJSONObject(0).getString("title"))
            assertFalse(result.toString().contains("BODY-SENTINEL"))
        }
    }

    @Test
    fun blanksUnusableTitlesButKeepsTheSession() {
        val result = SessionCatalogPayload.fromProbe(
            true,
            false,
            payload(
                entry("session-a", "带\u0007控制字符", 1000L),
                entry("session-b", "x".repeat(SessionCatalogPayload.MAX_TITLE_CHARS + 1), 1000L),
                entry("session-c", "", 1000L),
                entry("session-d", "真正好标题", 1000L),
            ).toString(),
        )
        val sessions = result.getJSONArray("sessions")
        assertEquals(4, sessions.length())
        assertEquals("", sessions.getJSONObject(0).getString("title"))
        assertEquals("", sessions.getJSONObject(1).getString("title"))
        assertEquals("", sessions.getJSONObject(2).getString("title"))
        assertEquals("真正好标题", sessions.getJSONObject(3).getString("title"))
        assertFalse(result.getBoolean("truncated"))
    }

    @Test
    fun rejectsOversizedGarbageAndStructurallyInvalidPayloads() {
        val cases = listOf(
            "x".repeat(SessionCatalogPayload.MAX_PAYLOAD_CHARS + 1),
            "",
            "   ",
            "not json",
            JSONObject().put("truncated", false).toString(),
            JSONObject().put("sessions", "不是数组").toString(),
            JSONObject().put("sessions", JSONArray().put("不是对象")).toString(),
        )
        for (output in cases) {
            val result = SessionCatalogPayload.fromProbe(true, false, output)
            assertUnavailable(result, SessionCatalogPayload.FAILED)
        }
        // 全是空数组是合法载荷（真的没有会话），与「读不到」必须区分开。
        val empty = SessionCatalogPayload.fromProbe(true, false, JSONObject().put("sessions", JSONArray()).toString())
        assertEquals(0, empty.getJSONArray("sessions").length())
        assertEquals("ready", empty.getString("status"))
        assertFalse(empty.has("error"))
    }
}
