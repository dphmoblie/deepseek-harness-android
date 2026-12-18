package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.WorkflowOcrTarget
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AutomationWorkflowTest {
    private val sample = AutomationWorkflow("demo", "签到流程", "com.example.target", listOf(WorkflowStep("step", "等待", "wait")))

    @Test fun codecRejectsUnknownKeysTypesRangesAndInconsistentActions() {
        assertEquals(sample, AutomationWorkflow.fromJson(JSONObject(sample.toJson().toString())))
        assertThrows(AutomationWorkflowException::class.java) { AutomationWorkflow.fromJson(sample.toJson().put("unknown", true)) }
        assertThrows(AutomationWorkflowException::class.java) { AutomationWorkflow.fromJson(sample.toJson().put("enabled", "true")) }
        val base = sample.steps.single()
        for (step in listOf(base.copy(timeoutMs = 499), base.copy(action = "set_text", textInput = "\n"),
            base.copy(action = "tap", locateMode = "a11y_only"), base.copy(action = "ocr_assert"),
            base.copy(action = "swipe", coordinates = WorkflowCoordinates(x = 4, y = 4)),
            base.copy(ocrTarget = WorkflowOcrTarget("签到", regionHint = listOf(0.0, 0.0, 1.1, 1.0))))) {
            assertThrows(AutomationWorkflowException::class.java) { sample.copy(steps = listOf(step)).validated() }
        }
        assertThrows(AutomationWorkflowException::class.java) { sample.copy(steps = listOf(base, base)).validated() }
        val error = assertThrows(AutomationWorkflowException::class.java) {
            sample.copy(steps = listOf(base.copy(expectOcrText = "[", expectOcrMatchMode = "regex"))).validated()
        }
        assertEquals("AUTOMATION_WORKFLOW_PATTERN_INVALID", error.code)
    }

    @Test fun atomicBatchesAndIsolatedCorruptionPreserveOtherEntries() {
        val backend = MemoryStorage()
        val second = sample.copy(id = "other", packageName = "com.example.other")
        AutomationWorkflowStore.save(backend, "create", sample)
        assertEquals(setOf("index", "wf:demo"), backend.lastKeys)
        backend.fail = true
        assertThrows(AutomationWorkflowException::class.java) { AutomationWorkflowStore.save(backend, "create", second) }
        assertNull(AutomationWorkflowStore.get(backend, "other"))
        backend.fail = false
        AutomationWorkflowStore.save(backend, "create", second)
        backend.entries["wf:demo"] = "损坏"
        val listed = AutomationWorkflowStore.list(backend)
        assertEquals(listOf("other"), listed.workflows.map { it.id })
        assertEquals(1, listed.corruptCount)
        assertEquals("损坏", backend.entries["wf:demo"])
        assertTrue(AutomationWorkflowStore.updateRunOutcome(backend, "other", "completed", 123))
        assertEquals(123L, AutomationWorkflowStore.get(backend, "other")!!.lastRunAtMs)
        assertTrue(AutomationWorkflowStore.delete(backend, "demo"))
        assertEquals(setOf("index", "wf:demo"), backend.lastKeys)
        assertEquals(listOf("com.example.other"), AutomationWorkflowStore.packages(backend))
    }

    private class MemoryStorage : AutomationWorkflowStorage {
        val entries = mutableMapOf<String, String>()
        var fail = false
        var lastKeys = emptySet<String>()
        override fun read(key: String) = entries[key]
        override fun commit(changes: Map<String, String?>): Boolean {
            if (fail) return false
            lastKeys = changes.keys.toSet()
            changes.forEach { (key, value) -> if (value == null) entries.remove(key) else entries[key] = value }
            return true
        }
    }
}
