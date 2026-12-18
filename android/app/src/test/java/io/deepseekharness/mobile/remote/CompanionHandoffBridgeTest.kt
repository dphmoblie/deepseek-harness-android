package io.deepseekharness.mobile.remote

import io.deepseekharness.mobile.runtime.RuntimeFailure
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class CompanionHandoffBridgeTest {
    @Test
    fun identityOnlyReturnsLocalDeviceId() {
        val bridge = CompanionHandoffBridge({ "phone" }) { _, _, _, _ -> error("身份查询不访问网络") }
        val response = bridge.execute("""{"action":"identity"}""")
        assertEquals(setOf("device"), response.keys().asSequence().toSet())
        assertEquals(setOf("id"), response.getJSONObject("device").keys().asSequence().toSet())
        assertEquals("phone", response.getJSONObject("device").getString("id"))
    }

    @Test
    fun refusesFileTasksBeforeClaimOrCompletion() {
        val calls = mutableListOf<String>()
        val bridge = CompanionHandoffBridge({ "phone" }) { method, path, _, identity ->
            calls += "$method $path"
            assertEquals("phone", identity)
            JSONObject("""{"task":{"id":"file-task","targetDeviceId":"phone","operation":"files.replace"}}""")
        }
        for (input in listOf(
            """{"action":"claim","taskId":"file-task"}""",
            """{"action":"complete","taskId":"file-task","completion":{"ok":true,"result":{"accepted":true}}}""",
        )) {
            assertEquals("HANDOFF_TASK_DENIED", assertThrows(RuntimeFailure::class.java) { bridge.execute(input) }.code)
        }
        assertEquals(listOf("GET /v1/tasks/file-task", "GET /v1/tasks/file-task"), calls)
    }

    @Test
    fun completionBindsNativeIdentityAndAllowsOnlyHandoffResult() {
        val calls = mutableListOf<String>()
        val bridge = CompanionHandoffBridge({ "phone" }) { method, path, body, identity ->
            calls += "$method $path"
            assertEquals("phone", identity)
            if (method == "GET") {
                JSONObject("""{"task":{"id":"handoff-task","targetDeviceId":"phone","operation":"dsh.prompt"}}""")
            } else {
                assertEquals(setOf("ok", "result", "deviceId"), body!!.keys().asSequence().toSet())
                assertEquals("phone", body.getString("deviceId"))
                assertEquals(true, body.getJSONObject("result").getBoolean("accepted"))
                JSONObject()
            }
        }
        assertEquals("HANDOFF_INVALID", assertThrows(RuntimeFailure::class.java) {
            bridge.execute("""{"action":"complete","taskId":"handoff-task","completion":{"deviceId":"other","ok":true,"result":{"accepted":true}}}""")
        }.code)
        bridge.execute("""{"action":"complete","taskId":"handoff-task","completion":{"ok":true,"result":{"accepted":true}}}""")
        assertEquals(listOf("GET /v1/tasks/handoff-task", "GET /v1/tasks/handoff-task", "POST /v1/tasks/handoff-task/complete"), calls)
    }
}
