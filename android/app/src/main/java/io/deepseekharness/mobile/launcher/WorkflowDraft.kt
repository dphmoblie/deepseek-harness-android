package io.deepseekharness.mobile.launcher

import io.deepseekharness.mobile.accessibility.*
import io.deepseekharness.mobile.runtime.RuntimeFailure
import java.util.UUID
import androidx.compose.runtime.mutableStateOf

/** 草稿只驻留内存。新建默认停用、不自动加载，不开放给助手调用。 */
internal class WorkflowDraft private constructor(
    val original: AutomationWorkflow, val creating: Boolean, val revisions: List<String>,
) {
    // 随 ViewModel 跨配置变化保留编辑中的字段；不将包含输入参数的步骤写入系统恢复包。
    val name = mutableStateOf(original.name)
    val packageName = mutableStateOf(original.packageName)
    val description = mutableStateOf(original.description)
    val enabled = mutableStateOf(original.enabled)
    val surface = mutableStateOf(original.surface)
    val steps = mutableStateOf(original.steps)
    val selected = mutableStateOf(0)

    fun deletable(id: String) = steps.value.any { it.id == id } && original.pendingPatches.none { it.stepId == id } &&
        steps.value.none { step ->
            (step.id == id && (step.nextSteps.isNotEmpty() || step.onErrorStepId != null)) ||
                step.nextSteps.any { it.stepId == id } || step.onErrorStepId == id
        }

    companion object {
        fun create() = WorkflowDraft(AutomationWorkflow(UUID.randomUUID().toString(), "", "", emptyList(),
            enabled = false, autoLoadOnStart = false), true, emptyList())

        fun edit(store: AutomationWorkflowStorage, row: WorkflowSummary): WorkflowDraft = synchronized(AutomationWorkflowStore.lock) {
            val current = AutomationWorkflowStore.get(store, row.id) ?: changed()
            if (WorkflowSummary(current) != row) changed()
            val revisions = AutomationWorkflowStore.listRevisions(store, row.id).map { it.revision }
            WorkflowDraft(current, false, revisions)
        }

        private fun changed(): Nothing = throw RuntimeFailure("WORKFLOW_CHANGED", "工作流已变更，请刷新")
    }

    /** 与执行器一致，先拿运行活动锁再拿数据锁；检查和修改之间不允许插入另一份修订。 */
    private fun <T> update(store: AutomationWorkflowStorage, operation: () -> T): T = synchronized(workflowActivityLock) {
        if (AutomationWorkflowRunner.isRunning()) throw RuntimeFailure("WORKFLOW_BUSY", "请先停止正在执行的任务")
        synchronized(AutomationWorkflowStore.lock) {
            val live = AutomationWorkflowStore.get(store, original.id)
            if (if (creating) live != null else live != original) changed()
            operation()
        }
    }

    fun save(store: AutomationWorkflowStorage, candidate: AutomationWorkflow, now: Long) = update(store) {
        require(candidate.id == original.id && candidate.name.isNotBlank() && candidate.steps.none { it.title.isBlank() })
        // 界面只能提交可编辑字段，禁止通过旧草稿修改运行记录、助手授权和其他元数据。
        val next = original.copy(name = candidate.name.trim(), description = candidate.description, enabled = candidate.enabled,
            packageName = if (creating) candidate.packageName else original.packageName,
            surface = if (creating) candidate.surface else original.surface, steps = candidate.steps,
            createdAtMs = if (creating) now else original.createdAtMs, updatedAtMs = now)
        AutomationWorkflowStore.save(store, if (creating) AutomationWorkflowStore.MODE_CREATE else AutomationWorkflowStore.MODE_UPDATE, next)
    }

    fun revise(store: AutomationWorkflowStorage, revision: String?) = update(store) {
        require(!creating)
        if (revision == null) {
            if (!AutomationWorkflowStore.delete(store, original.id)) changed()
        } else {
            require(revision in revisions && revision != original.revision)
            AutomationWorkflowStore.rollback(store, original.id, revision)
        }
        Unit
    }
}
