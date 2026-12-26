package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.WorkflowOcrTarget
import org.json.JSONArray
import org.json.JSONObject

internal fun AutomationWorkflow.imageNames() = steps.flatMap { it.templateTarget?.templates.orEmpty() } +
    pendingPatches.mapNotNull { it.candidateTemplate?.templateName }

internal fun WorkflowNodePatch.mergeInto(step: WorkflowStep): WorkflowStep {
    val old = step.templateTarget
    val template = candidateTemplate?.let {
        WorkflowTemplateTarget((old?.templates.orEmpty() + it.templateName).distinct(), candidateRoi ?: old?.roi,
            old?.threshold ?: 0.82, it.greenMask || old?.greenMask == true)
    } ?: old?.copy(roi = candidateRoi ?: old.roi)
    val ocr = candidateOcrText?.let { text ->
        (step.ocrTarget ?: WorkflowOcrTarget(text)).copy(text = text, matchMode = "contains", regionHint = candidateRoi ?: step.ocrTarget?.regionHint)
    } ?: step.ocrTarget?.let { if (template == null && candidateRoi != null) it.copy(regionHint = candidateRoi) else it }
    val mode = when {
        step.locateMode == "template_and_ocr" -> step.locateMode
        template != null && (candidateOcrText != null || !step.locateMode.startsWith("template_")) -> "template_first"
        template == null && candidateOcrText != null && !step.locateMode.startsWith("ocr_") -> "ocr_first"
        else -> step.locateMode
    }
    return step.copy(templateTarget = template, ocrTarget = ocr, locateMode = mode).also {
        if (it == step) workflowInvalid("候选补丁没有变化")
    }
}

// 三方比较：只撤销该次新增的图以及此后没有被手动改写的字段。
internal fun revertNode(current: WorkflowStep, before: WorkflowStep, after: WorkflowStep): WorkflowStep {
    val added = after.templateTarget?.templates.orEmpty() - before.templateTarget?.templates.orEmpty().toSet()
    val target = current.templateTarget?.let { now ->
        val remaining = now.templates - added.toSet()
        when {
            remaining.isEmpty() -> null
            now == after.templateTarget -> before.templateTarget
            else -> now.copy(templates = remaining,
                roi = if (now.roi == after.templateTarget?.roi && before.templateTarget != null) before.templateTarget.roi else now.roi)
        }
    }
    val ocr = if (current.ocrTarget == after.ocrTarget) before.ocrTarget else current.ocrTarget
    val mode = if (current.locateMode == after.locateMode && target == before.templateTarget && ocr == before.ocrTarget)
        before.locateMode else current.locateMode
    return current.copy(templateTarget = target, ocrTarget = ocr, locateMode = mode).also {
        if (it == current) workflowInvalid("补丁已撤回或节点已另行修改")
    }
}

data class WorkflowRevision(
    val workflow: AutomationWorkflow, val parentRevision: String?, val createdAtMs: Long, val author: String,
    val summary: String, val changedStepIds: List<String>, val previousStep: WorkflowStep? = null,
) {
    val revision get() = workflow.revision
    fun toJson() = workflowJson("revision" to revision, "parentRevision" to parentRevision, "createdAtMs" to createdAtMs,
        "author" to author, "summary" to summary, "changedStepIds" to JSONArray(changedStepIds))
    internal fun snapshot() = toJson().put("workflow", workflow.toJson()).put("previousStep", previousStep?.toJson())
}

internal class WorkflowHistory(private val store: AutomationWorkflowStorage, private val id: String) {
    private val files = store.files
    private fun key(rev: String) = "rev:$id:$rev"
    private fun read(rev: String): WorkflowRevision? {
        val raw = if (files == null) store.read(key(rev)) else files.readRevision(id, rev)
        if (raw == null) return null
        val json = JSONObject(raw)
        val workflow = AutomationWorkflow.fromJson(json.getJSONObject("workflow"))
        if (workflow.id != id || workflow.revision != rev || json.getString("revision") != rev) workflowInvalid("快照标识")
        val changed = json.getJSONArray("changedStepIds")
        return WorkflowRevision(workflow, json.opt("parentRevision") as? String, json.getLong("createdAtMs"),
            json.getString("author"), json.getString("summary"), List(changed.length()) { changed.getString(it) },
            json.optJSONObject("previousStep")?.let(AutomationWorkflowCodec::step))
    }

    private fun write(rev: String, value: String?) {
        if (files != null) files.writeRevision(id, rev, value)
        else if (!store.commit(mapOf(key(rev) to value))) throw AutomationWorkflowException("AUTOMATION_WORKFLOW_STORAGE_FAILED", "无法保存工作流修订")
    }

    fun migrate(head: AutomationWorkflow) {
        if (head.revision == "r1" && read("r1") == null) {
            write("r1", WorkflowRevision(head, null, head.updatedAtMs, "user", "原始工作流", head.steps.map { it.id }).snapshot().toString())
        }
    }

    fun publish(workflow: AutomationWorkflow, previous: AutomationWorkflow?, author: String, summary: String, commit: () -> Unit) {
        val before = previous?.steps.orEmpty().withIndex().associateBy { it.value.id }
        val after = workflow.steps.withIndex().associateBy { it.value.id }
        val changed = (before.keys + after.keys).filter { before[it] != after[it] }
        val previousStep = if (author == "ai_patch") before.getValue(changed.single()).value else null
        val snapshot = WorkflowRevision(workflow, previous?.revision, System.currentTimeMillis(), author, summary, changed, previousStep)
        // 先写不可变文件，再原子推进现行指针；崩溃残留的未发布版本不能被列出或回退。
        val rev = workflow.revision
        write(rev, snapshot.snapshot().toString())
        try { commit() } catch (error: Exception) {
            runCatching { write(rev, null) }
            throw error
        }
        val expired = rev.drop(1).toInt() - 20
        if (expired > 0) runCatching { write("r$expired", null) }
    }

    private fun range(head: AutomationWorkflow): IntProgression {
        val latest = head.revision.drop(1).toInt()
        return latest downTo maxOf(1, latest - 19)
    }

    fun list(head: AutomationWorkflow): List<WorkflowRevision> {
        migrate(head)
        return range(head).map { read("r$it") ?: throw AutomationWorkflowException("AUTOMATION_WORKFLOW_CORRUPT", "工作流修订缺失") }
    }

    fun requireRevision(head: AutomationWorkflow, revision: String): WorkflowRevision {
        if (workflowRevision(revision).drop(1).toInt() !in range(head)) workflowInvalid("修订号")
        migrate(head)
        return read(revision) ?: workflowInvalid("修订号")
    }

    fun clear(previous: AutomationWorkflow?) {
        if (files != null) files.clearRevisions(id)
        else if (previous != null) range(previous).forEach { write("r$it", null) }
    }
}
