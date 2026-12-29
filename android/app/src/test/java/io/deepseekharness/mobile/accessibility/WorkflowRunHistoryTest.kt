package io.deepseekharness.mobile.accessibility

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import javax.crypto.spec.SecretKeySpec

class WorkflowRunHistoryTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun runHistorySurvivesNewStoreInstanceWithPerRunIsolation() {
        val store = WorkflowRunHistoryStore(folder.root)
        store.begin("run-aaa", JSONObject("""{"mode":"single_task","packageName":"com.example.app","packageId":"pkg1","startedAtMs":1000}"""))
        store.append("run-aaa", JSONObject("""{"atMs":1001,"task":"任务","node":"A","event":"HIT","tier":"","detail":""}"""))
        store.append("run-aaa", JSONObject("""{"atMs":1002,"task":"任务","node":"B","event":"TASK_ERROR","tier":"L2","detail":"任务出错：任务❌"}"""))
        store.finish("run-aaa", "failed", "MAA_TASK_ERROR", "任务出错：任务❌", finishedAtMs = 2000)

        // 新的 store 实例等价于应用进程重启后重新读取。
        val restarted = WorkflowRunHistoryStore(folder.root)
        val listed = restarted.list()
        assertEquals(1, listed.length())
        val summary = listed.getJSONObject(0)
        assertEquals("run-aaa", summary.getString("runId"))
        assertEquals("failed", summary.getString("status"))
        assertEquals("MAA_TASK_ERROR", summary.getString("errorCode"))
        assertEquals(2, summary.getInt("eventCount"))
        assertEquals(false, summary.getBoolean("interrupted"))

        val detail = restarted.read("run-aaa")
        assertNotNull(detail)
        assertEquals(2, detail!!.getJSONArray("events").length())
        assertEquals("TASK_ERROR", detail.getJSONArray("events").getJSONObject(1).getString("event"))

        store.begin("run-bbb", JSONObject("""{"mode":"multi_app","startedAtMs":3000}"""))
        restarted.begin("run-ccc", JSONObject("""{"mode":"single_task","startedAtMs":4000}"""))
        assertEquals(1, restarted.list(packageId = "pkg1").length())
    }

    @Test fun unfinishedRunIsShownAsInterruptedAfterProcessExit() {
        val store = WorkflowRunHistoryStore(folder.root)
        store.begin("run-crash", JSONObject("""{"mode":"single_task","startedAtMs":1000}"""))
        store.append("run-crash", JSONObject("""{"atMs":1001,"task":"","node":"A","event":"HIT"}"""))
        val detail = WorkflowRunHistoryStore(folder.root).read("run-crash")
        assertNotNull(detail)
        assertEquals("interrupted", detail!!.getString("status"))
        assertTrue(detail.getBoolean("interrupted"))
        assertEquals(1, detail.getInt("eventCount"))
        // 正在运行中的同一条记录不能被误报为中断。
        val live = WorkflowRunHistoryStore(folder.root).read("run-crash", activeRunId = "run-crash")
        assertEquals("running", live!!.getString("status"))
    }

    @Test fun runIdTraversalAndMalformedEventsAreRejected() {
        val store = WorkflowRunHistoryStore(folder.root)
        for (id in listOf("../escape", "a/b", "", "run id", "x")) {
            var rejected = false
            try { store.begin(id, JSONObject()) } catch (_: IllegalArgumentException) { rejected = true }
            assertTrue("应拒绝非法运行标识：$id", rejected)
        }
        store.begin("run-bad", JSONObject("""{"mode":"single_task","startedAtMs":1}"""))
        val file = folder.root.resolve("automation_runs/run-bad/events.jsonl")
        file.appendText("{broken\n" + JSONObject("""{"atMs":1,"event":"HIT"}""").toString() + "\n")
        val detail = store.read("run-bad", activeRunId = "run-bad")
        assertEquals(1, detail!!.getJSONArray("events").length())
    }

    @Test fun oldRunsArePrunedButNewestKept() {
        val store = WorkflowRunHistoryStore(folder.root, maxRuns = 2)
        store.begin("run-old-1", JSONObject("""{"startedAtMs":100}"""))
        store.finish("run-old-1", "completed", finishedAtMs = 150)
        store.begin("run-old-2", JSONObject("""{"startedAtMs":200}"""))
        store.finish("run-old-2", "completed", finishedAtMs = 250)
        store.begin("run-new-3", JSONObject("""{"startedAtMs":300}"""))
        store.finish("run-new-3", "completed", finishedAtMs = 350)
        val ids = (0 until store.list().length()).map { store.list().getJSONObject(it).getString("runId") }
        assertEquals(listOf("run-new-3", "run-old-2"), ids)
    }

    @Test fun failureFramesAreEncryptedAndTamperEvident() {
        val key = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        val store = WorkflowFailureStore(folder.root, { key })
        val image = ByteArray(512) { it.toByte() }
        assertTrue(store.save("run-fail", 0, JSONObject("""{"event":"LOOP_DETECTED","node":"A","score":0.93,"reason":"重复路径"}"""), image))
        val bin = folder.root.resolve("automation_runs/run-fail/failures/failure-0.bin")
        assertTrue(bin.isFile)
        val raw = bin.readBytes()
        assertFalse("失败帧必须以密文落盘", raw.take(image.size).toByteArray().contentEquals(image))
        val listed = store.list("run-fail")
        assertEquals(1, listed.length())
        assertEquals("LOOP_DETECTED", listed.getJSONObject(0).getString("event"))
        assertTrue(listed.getJSONObject(0).getBoolean("frameEncrypted"))
        assertArrayEquals(image, store.readFrame("run-fail", 0))

        raw[raw.size - 1] = (raw[raw.size - 1].toInt() xor 0x5A).toByte()
        bin.writeBytes(raw)
        assertNull("被篡改的失败帧不能解出", store.readFrame("run-fail", 0))
    }

    @Test fun failureStoreRejectsTraversalAndOutOfRangeIndex() {
        val key = SecretKeySpec(ByteArray(32) { 3 }, "AES")
        val store = WorkflowFailureStore(folder.root, { key })
        assertFalse(store.save("../escape", 0, JSONObject(), ByteArray(8)))
        assertFalse(store.save("run-fail", 99, JSONObject(), ByteArray(8)))
        assertNull(store.readFrame("../escape", 0))
        assertNull(store.readFrame("run-fail", 99))
    }
}
