package io.deepseekharness.mobile.accessibility

/** 启动前一次性解析队列、归位流和守护流；运行中不再从存储重读节点。 */
internal data class WorkflowQueuePlan(
    val items: List<AutomationWorkflow>, val config: AutomationAppQueueConfig? = null,
    val homing: AutomationWorkflow? = null, val watchdogs: List<AutomationWorkflow> = emptyList(),
) {
    val first get() = items.first()
    val all get() = items + listOfNotNull(homing) + watchdogs

    /** 队列共用一块副屏，首项未录制尺寸时继承队列画布或应用偏好方向；冲突必须在第一条动作前暴露。 */
    fun surfaceRequest(): AutomationWorkflow {
        if (first.surface != "virtual_screen") return first
        val sizes = all.filter { it.screenWidth > 0 && it.screenHeight > 0 }.map { it.screenWidth to it.screenHeight }.distinct()
        if (sizes.size > 1) throw AutomationWorkflowException("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", "队列、归位流或守护流的副屏画布尺寸不一致")
        val (width, height) = sizes.firstOrNull()
            ?: config?.takeIf { it.preferredWidth > 0 && it.preferredHeight > 0 }?.let { it.preferredWidth to it.preferredHeight }
            ?: return first
        return first.copy(screenWidth = width, screenHeight = height)
    }

    companion object {
        fun load(store: AutomationWorkflowStorage, id: String?, pkg: String?, external: Boolean): WorkflowQueuePlan =
            synchronized(AutomationWorkflowStore.lock) {
                fun read(key: String) = AutomationWorkflowStore.get(store, key) ?: AutomationWorkflowStore.missing()
                val config = pkg?.let { AutomationWorkflowStore.getQueue(store, it) }
                val items = if (config == null) listOf(read(checkNotNull(id))) else
                    config.orderedWorkflowIds.filter { it in config.selectedWorkflowIds }.map(::read)
                val first = items.firstOrNull() ?: workflowInvalid("队列未选择工作流")
                val home = config?.homingWorkflowId?.let(::read)
                if (home?.isHoming == false || pkg != null && pkg != first.packageName ||
                    (items + listOfNotNull(home)).any { !it.enabled || it.packageName != first.packageName || it.surface != first.surface }) {
                    workflowInvalid("队列的目标应用、执行面或启用状态")
                }
                if (external && (config?.harnessCallable == false || (items + listOfNotNull(home)).any { !it.harnessCallable })) {
                    throw AutomationWorkflowException("AUTOMATION_WORKFLOW_NOT_CALLABLE", "未授权外部调用该工作流或队列")
                }
                val guards = AutomationWorkflowStore.list(store, first.packageName).workflows.filter {
                    it.enabled && it.isWatchdog && it.surface == first.surface && (!external || it.harnessCallable)
                }.map { read(it.id) }
                WorkflowQueuePlan(items, config, home, guards)
            }
    }
}

internal class WorkflowQueueExecutor(private val host: WorkflowExecutionHost, private val control: WorkflowExecutionControl) {
    fun execute(plan: WorkflowQueuePlan, startIndex: Int = 0,
                entered: (Int, AutomationWorkflow, Boolean, SurfaceSession) -> Unit = { _, _, _, _ -> },
                outcome: (WorkflowStepOutcome) -> Unit = {},
                finished: (AutomationWorkflow, WorkflowExecutionResult) -> Unit = { _, _ -> }): WorkflowExecutionResult {
        plan.all.forEach { it.checkExecutionTargets() }
        val session = control.prepareQueue { host.prepareSurface(plan.surfaceRequest()) }
        var result = WorkflowExecutionResult("completed")
        var forceHoming = false
        for ((index, item) in plan.items.withIndex()) {
            try {
                control.checkpoint()
                fun engine(flow: AutomationWorkflow) = WorkflowExecutionEngine(host, session, plan.watchdogs.filter { it.id != flow.id })
                fun play(flow: AutomationWorkflow, engine: WorkflowExecutionEngine, homing: Boolean, start: Int = 0): WorkflowExecutionResult {
                    entered(index, flow, homing, session)
                    val status = engine.run(flow, control, start, outcome)
                    finished(flow, status)
                    control.checkpoint()
                    return status
                }
                val next = engine(item)
                if (index > 0 && plan.homing != null && (forceHoming || !next.matchesEntry(item, session, control))) {
                    val home = play(plan.homing, engine(plan.homing), true)
                    if (home.status != "completed") return home
                }
                forceHoming = false
                result = play(item, next, false, if (index == 0) startIndex else 0)
                if (result.status != "completed") {
                    if (result.status == "cancelled" || plan.config == null) return result
                    when (plan.config.onFailure) {
                        "stop_queue" -> return result
                        "pause_queue" -> { control.pause(); control.checkpoint() }
                    }
                }
            } catch (cancel: WorkflowCancelled) {
                if (!control.consumeSkip() || control.cancelled) return WorkflowExecutionResult("cancelled")
                forceHoming = true
                result = WorkflowExecutionResult("completed")
            }
        }
        return result
    }
}
