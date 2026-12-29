package io.deepseekharness.mobile.launcher

import io.deepseekharness.mobile.accessibility.*
import io.deepseekharness.mobile.runtime.PreserveStore
import io.deepseekharness.mobile.runtime.RuntimeCacheEntries
import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.shizuku.HighRiskCategory
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.file.Files

class NativeManagementTest {
    private class Memory : AutomationWorkflowStorage {
        private val rows = mutableMapOf<String, String>()
        override fun read(key: String) = rows[key]
        override fun commit(changes: Map<String, String?>): Boolean {
            changes.forEach { (k, v) -> if (v == null) rows.remove(k) else rows[k] = v }
            return true
        }
    }

    private fun initial(store: Memory): AutomationWorkflow {
        val draft = WorkflowDraft.create()
        val proposed = draft.original.copy(name = "测试", packageName = "org.example.test", harnessCallable = true,
            createdAtMs = 999, steps = listOf(WorkflowStep("first", "等待", "wait", waitBeforeMs = 1200)))
        return draft.save(store, proposed, 100)
    }

    @Test fun `新建不自动开启或授权且编辑不覆盖元数据`() {
        val store = Memory()
        val first = initial(store)
        assertFalse(first.enabled || first.autoLoadOnStart || first.harnessCallable)
        assertEquals(100L, first.createdAtMs)
        val draft = WorkflowDraft.edit(store, WorkflowSummary(first))
        val next = draft.save(store, first.copy(name = "改名", lastRunStatus = "completed", harnessCallable = true,
            packageName = "org.example.changed", surface = "main_screen"), 200)
        assertEquals(first.packageName, next.packageName)
        assertEquals(first.surface, next.surface)
        assertFalse(next.harnessCallable)
        assertNull(next.lastRunStatus)
        assertEquals("改名", next.name)
        assertEquals(first.steps, next.steps)
        assertThrows(RuntimeFailure::class.java) { draft.save(store, first.copy(name = "过期"), 300) }
        assertThrows(RuntimeFailure::class.java) { draft.revise(store, null) }
        assertEquals(next, AutomationWorkflowStore.get(store, first.id))
    }

    @Test fun `修订回退只允许当前记录中的版本且删除不能重放`() {
        val store = Memory()
        val first = initial(store)
        val second = WorkflowDraft.edit(store, WorkflowSummary(first)).save(store, first.copy(name = "第二版"), 200)
        val draft = WorkflowDraft.edit(store, WorkflowSummary(second))
        assertThrows(IllegalArgumentException::class.java) { draft.revise(store, "r300") }
        draft.revise(store, first.revision)
        val restored = requireNotNull(AutomationWorkflowStore.get(store, first.id))
        assertEquals(first.name, restored.name)
        assertNotEquals(first.revision, restored.revision)
        val removing = WorkflowDraft.edit(store, WorkflowSummary(restored))
        removing.revise(store, null)
        assertNull(AutomationWorkflowStore.get(store, first.id))
        assertThrows(RuntimeFailure::class.java) { removing.revise(store, null) }
    }

    @Test fun `过期暂存确认不能删除同名新副本且界面不接收路径`() {
        val item = PreserveStore.Item("work", "workspace", "不能展示的内部路径", 42, 2)
        val pending = PreserveStore.Pending("a", 1234L, 42L, listOf(item), null)
        val state = PreserveStore.State(listOf(pending))
        val entry = state.summaries().single()
        assertFalse(entry.toString().contains(item.path))
        state.requireCurrent(entry)
        for (stale in listOf(entry.copy(id = "b"), entry.copy(bytes = 41), entry.copy(updatedAtMillis = 1), entry.copy(itemCount = 0))) {
            assertThrows(RuntimeFailure::class.java) { state.requireCurrent(stale) }
        }
        assertThrows(RuntimeFailure::class.java) { PreserveStore.State(emptyList()).requireCurrent(entry) }
    }

    @Test fun `细项开关必须存在且主开关有效时才可修改`() {
        val category = HighRiskCategory.entries.first()
        val item = PolicyChoice(category.wireValue, category.title, false)
        val state = DevicePolicyState(false, false, false, listOf(item))
        assertThrows(IllegalArgumentException::class.java) { state.verify(state, "maximum") }
        assertThrows(IllegalArgumentException::class.java) { state.verify(state, item.key) }
        val enabled = state.copy(root = true, highRisk = true)
        enabled.verify(enabled.copy(availability = "unknown"), item.key)
        enabled.verify(enabled, "maximum")
        assertThrows(IllegalArgumentException::class.java) { enabled.verify(enabled, "other") }
        assertThrows(RuntimeFailure::class.java) { enabled.verify(state, item.key) }
        assertThrows(RuntimeFailure::class.java) { enabled.verify(enabled.copy(categories = listOf(item.copy(allowed = true))), "root") }
    }

    @Test fun `子页保留各层父页而底栏切换不会串入上一个分支`() {
        val settings = listOf(Page.HOME).navigating(Page.SETTINGS)
        val workflows = settings.navigating(Page.WORKFLOWS)
        val nested = workflows.navigating(Page.MAA)
        assertEquals(workflows, nested.dropLast(1))
        assertEquals(settings, nested.dropLast(2))
        assertEquals(settings, nested.navigating(Page.SETTINGS))
        assertEquals(listOf(Page.HOME, Page.PLUGINS), nested.navigating(Page.PLUGINS))
        assertEquals(listOf(Page.HOME), nested.navigating(Page.HOME))
        assertEquals(nested, nested.navigating(Page.MAA))
    }

    @Test fun `首页在线更新检查节流并在版本变化或已有内置更新时立即失效`() {
        val tracker = OnlineRuntimeUpdateTracker(recheckIntervalMs = 1_000L)
        assertFalse(tracker.shouldCheck(null, true, false, 100L))
        assertFalse(tracker.shouldCheck("0.4.9", false, false, 100L))
        assertFalse(tracker.shouldCheck("0.4.9", true, true, 100L))
        assertTrue(tracker.shouldCheck("0.4.9", true, false, 100L))

        // 同版本不提示，新版本提示并进入节流窗口。
        assertNull(tracker.recordChecked("0.4.9", 100L, "0.4.9"))
        assertFalse(tracker.shouldCheck("0.4.9", true, false, 500L))
        assertTrue(tracker.shouldCheck("0.4.9", true, false, 1_100L))

        val suggested = tracker.recordChecked("0.4.9", 1_100L, "0.5.0")
        assertEquals("0.5.0", suggested)
        assertEquals("0.5.0", tracker.reconcile("0.4.9", false, suggested))
        assertNull(tracker.reconcile("0.4.9", true, suggested))
        assertNull(tracker.reconcile("0.5.0", false, suggested))
        assertNull(tracker.reconcile(null, false, suggested))
        assertTrue(tracker.shouldCheck("0.5.0", true, false, 1_200L))

        tracker.reset()
        assertTrue(tracker.shouldCheck("0.4.9", true, false, 1_200L))
    }

    @Test fun `插件与缓存清理摘要只采信白名单目录并规范化负值`() {
        val raw = JSONObject()
            .put("ledger", "ok")
            .put("checked", 2)
            .put("packages", JSONArray()
                .put(JSONObject().put("id", "@scope/tool").put("present", true).put("files", 3).put("bytes", 512L))
                .put(JSONObject().put("id", "empty-pkg").put("present", false).put("files", -5).put("bytes", -10L))
                .put(JSONObject().put("id", "   ").put("present", true)))
        val (ledger, checked, packages) = parsePluginCleanupState(raw)
        assertEquals("ok", ledger)
        assertEquals(2, checked)
        assertEquals(2, packages.size)
        assertEquals("@scope/tool", packages[0].id)
        assertTrue(packages[0].present)
        assertEquals(3, packages[0].files)
        assertEquals(512L, packages[0].bytes)
        assertEquals(0, packages[1].files)
        assertEquals(0L, packages[1].bytes)

        // 仅 null 表示清理全部；空白或账本外包名一律拒绝，绝不降级成全量清理。
        val allowedIds = packages.map { it.id }
        assertNull(validatePluginCleanupTarget(null, allowedIds))
        assertEquals("@scope/tool", validatePluginCleanupTarget("@scope/tool", allowedIds))
        assertThrows(RuntimeFailure::class.java) { validatePluginCleanupTarget("", allowedIds) }
        assertThrows(RuntimeFailure::class.java) { validatePluginCleanupTarget("   ", allowedIds) }
        assertThrows(RuntimeFailure::class.java) { validatePluginCleanupTarget("unknown-pkg", allowedIds) }

        val temp = Files.createTempDirectory("dsh-cleanup-test").toFile()
        try {
            File(temp, "diagnostics").apply { mkdirs(); File(this, "a.txt").writeText("1234") }
            File(temp, "pending-update").apply { mkdirs(); File(this, "keep.apk").writeText("1234567890") }
            val (entries, files, bytes) = inspectCacheCleanup(temp)
            assertEquals(RuntimeCacheEntries.CLEARABLE.toList(), entries.map { it.name })
            assertTrue(entries.none { it.name == "pending-update" })
            assertTrue(entries.single { it.name == "diagnostics" }.present)
            assertFalse(entries.single { it.name == "proot-tmp" }.present)
            assertTrue(files >= 1)
            assertTrue(bytes >= 4L)
        } finally {
            temp.deleteRecursively()
        }
    }
}
