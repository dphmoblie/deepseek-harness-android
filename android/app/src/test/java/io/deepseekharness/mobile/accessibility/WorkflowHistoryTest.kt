package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.WorkflowOcrTarget
import org.junit.Assert.*
import org.junit.Test
import org.junit.Rule
import org.junit.rules.TemporaryFolder
import java.io.File
import javax.crypto.KeyGenerator

class WorkflowHistoryTest {
    private val store = Memory()
    private val repo = AutomationWorkflowStore
    private val step = WorkflowStep("start", "首页入口", "tap", "ocr_only", ocrTarget = WorkflowOcrTarget("首页"))
    private val flow = AutomationWorkflow("reader", "返回首页归位流", "com.example.reader", listOf(step),
        harnessCallable = true, aiSavePatch = true)
    private val image = WorkflowTemplateImage("tpl_012345abcdef.png", 25, 14, true)
    private val patch = WorkflowNodePatch("fix", "start", 100, "更新首页入口", image, "返回首页", listOf(0.0, 0.0, .5, .5))

    @Test fun `新增编辑和回退均生成新修订，运行记录不挤占二十个历史名额`() {
        val first = repo.save(store, "create", flow)
        val raw = store.entries["rev:reader:r1"]
        val second = repo.save(store, "update", first.copy(name = "应用签到流程"))
        assertEquals("r2", second.revision)
        assertEquals(raw, store.entries["rev:reader:r1"])
        repo.updateRunOutcome(store, first.id, "completed", 456)
        val restored = repo.rollback(store, first.id, "r1")
        assertEquals("r3", restored.revision)
        assertEquals(first.name, restored.name)
        assertEquals(456L, restored.lastRunAtMs)
        assertEquals("r2", repo.listRevisions(store, first.id).first().parentRevision)
        repeat(19) { repo.save(store, "update", restored.copy(description = "编辑记录 $it")) }
        val history = repo.listRevisions(store, first.id)
        assertEquals(20, history.size)
        assertEquals("r22", history.first().revision)
        assertEquals("r3", history.last().revision)
        assertNull(store.entries["rev:reader:r2"])
        assertThrows(AutomationWorkflowException::class.java) { repo.rollback(store, first.id, "r1") }
    }

    @Test fun `旧版首次修订前留存原状，写入失败不发布半成品`() {
        store.entries["index"] = "[\"reader\"]"
        store.entries["wf:reader"] = flow.toJson().apply { remove("revision"); remove("pendingPatches") }.toString()
        store.failHead = true
        assertThrows(AutomationWorkflowException::class.java) { repo.save(store, "update", flow.copy(name = "修改入口")) }
        assertEquals(flow, repo.get(store, flow.id))
        assertNull(store.entries["rev:reader:r2"])
        assertEquals(flow, repo.listRevisions(store, flow.id).single().workflow)
    }

    @Test fun `候选补丁不自动合入，精准撤回保留之后的其他编辑`() {
        val original = repo.save(store, "create", flow)
        val proposed = repo.proposePatch(store, original.id, "r1", patch)
        assertEquals(listOf(patch), proposed.pendingPatches)
        assertEquals(original.steps, proposed.steps)
        assertEquals("r1", proposed.revision)
        val merged = repo.resolvePatch(store, flow.id, "fix", "merge")
        assertEquals("r2", merged.revision)
        assertTrue(merged.pendingPatches.isEmpty())
        val updated = merged.steps.single()
        assertEquals(listOf(image.templateName), updated.templateTarget!!.templates)
        assertEquals("返回首页", updated.ocrTarget!!.text)
        val revision = repo.listRevisions(store, flow.id).first()
        assertEquals("ai_patch", revision.author)
        assertEquals(listOf("start"), revision.changedStepIds)
        val changed = repo.save(store, "update", merged.copy(steps = listOf(updated.copy(title = "打开首页"),
            WorkflowStep("finish", "结束流程", "stop_task"))))
        val reverted = repo.revertPatch(store, flow.id, "r2")
        assertEquals("r4", reverted.revision)
        assertEquals(step.copy(title = "打开首页"), reverted.steps.first())
        assertEquals(changed.steps.last(), reverted.steps.last())
        assertThrows(AutomationWorkflowException::class.java) { repo.revertPatch(store, flow.id, "r3") }
        assertThrows(AutomationWorkflowException::class.java) { repo.proposePatch(store, original.id, "r1", patch) }
        repo.proposePatch(store, original.id, "r4", patch)
        assertEquals(reverted, repo.resolvePatch(store, flow.id, patch.patchId, "discard"))
    }

    @Test fun `队列按保存顺序锁定快照并拒绝跨包跨执行面和未授权调用`() {
        val first = repo.save(store, "create", flow)
        val second = repo.save(store, "create", flow.copy(id = "second", harnessCallable = false))
        val home = repo.save(store, "create", flow.copy(id = "home", isHoming = true))
        val queue = AutomationAppQueueConfig(flow.packageName, listOf(first.id, second.id), listOf(second.id, first.id), home.id, harnessCallable = true)
        assertEquals(queue, repo.saveQueue(store, queue))
        assertThrows(AutomationWorkflowException::class.java) { WorkflowQueuePlan.load(store, null, flow.packageName, true) }
        val plan = WorkflowQueuePlan.load(store, null, flow.packageName, false)
        assertEquals(listOf(first, second), plan.items)
        assertEquals(home, plan.homing)
        repo.save(store, "update", second.copy(surface = "main_screen"))
        assertEquals("r1", plan.items.last().revision)
        assertThrows(AutomationWorkflowException::class.java) { repo.saveQueue(store, queue) }
        repo.save(store, "update", second.copy(packageName = "com.example.app"))
        assertThrows(AutomationWorkflowException::class.java) { WorkflowQueuePlan.load(store, null, flow.packageName, false) }
        assertThrows(AutomationWorkflowException::class.java) { repo.saveQueue(store, queue.copy(homingWorkflowId = first.id)) }
    }

    @Test fun `辅助录制只允许追加同构节点并生成独立修订`() {
        val first = repo.save(store, "create", flow)
        val draft = repo.appendDraftNode(store, first, WorkflowStep("close", "关闭提示弹窗", "back"))
        assertEquals("r2", draft.revision)
        assertEquals("ai_record", repo.listRevisions(store, first.id).first().author)
        assertThrows(AutomationWorkflowException::class.java) { repo.appendDraftNode(store, first, step) }
        assertEquals(first.steps, draft.steps.take(1))
    }

    @get:Rule val temp = TemporaryFolder()

    @Test fun `磁盘快照与模板加密存储，同内容复用且直到最后一个历史引用消失才回收`() {
        val secret = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val files = WorkflowFiles(temp.root) { secret }
        val disk = Memory(files)
        val data = "应用图标采样".toByteArray()
        val name = files.saveImage(data)
        val file = File(temp.root, "automation_workflows/images/$name")
        val content = file.readBytes()
        assertFalse(content.contentEquals(data))
        assertEquals(name, files.saveImage(data))
        assertArrayEquals(content, file.readBytes())
        assertArrayEquals(data, files.readImage(name))
        val first = repo.save(disk, "create", flow.copy(steps = listOf(step.copy(templateTarget = WorkflowTemplateTarget(listOf(name))))))
        val snapshot = File(temp.root, "automation_workflows/revisions/reader/r1.json").readBytes()
        assertFalse(String(snapshot).contains(first.name))
        assertEquals(first, repo.listRevisions(disk, first.id).single().workflow)
        repo.save(disk, "update", flow)
        repo.collectImages(disk)
        assertTrue(file.exists())
        assertArrayEquals(snapshot, File(temp.root, "automation_workflows/revisions/reader/r1.json").readBytes())
        repeat(19) { repo.save(disk, "update", flow) }
        assertFalse(file.exists())
        assertEquals(20, File(temp.root, "automation_workflows/revisions/reader").listFiles()!!.size)
    }

    @Test fun `待审补丁与在途快照分别保护模板，丢弃不生成修订`() {
        val secret = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val files = WorkflowFiles(temp.root) { secret }
        val disk = Memory(files)
        repo.save(disk, "create", flow)
        val name = files.saveImage("候选入口".toByteArray())
        repo.proposePatch(disk, flow.id, "r1", patch.copy(candidateTemplate = image.copy(templateName = name)))
        repo.collectImages(disk)
        assertNotNull(files.readImage(name))
        WorkflowFiles.pinned.add(name)
        try {
            repo.resolvePatch(disk, flow.id, patch.patchId, "discard")
            assertNotNull(files.readImage(name))
        } finally { WorkflowFiles.pinned.remove(name) }
        assertEquals(1, repo.listRevisions(disk, flow.id).size)
        repo.collectImages(disk)
        assertNull(files.readImage(name))
    }

    private class Memory(override val files: WorkflowFiles? = null) : AutomationWorkflowStorage {
        val entries = mutableMapOf<String, String>()
        var failHead = false
        override fun read(key: String) = entries[key]
        override fun commit(changes: Map<String, String?>): Boolean {
            if (failHead && changes.keys.any { it.startsWith("wf:") }) return false
            changes.forEach { (key, value) -> if (value == null) entries.remove(key) else entries[key] = value }
            return true
        }
    }
}
