package io.deepseekharness.mobile.accessibility

import android.content.Context
import io.deepseekharness.mobile.virtualscreen.VirtualScreenWorkflowRecorder

/** 仅供用户操作的两个管理入口共用，不向设备桥暴露启用能力。 */
internal object UserAutomationControl {
    @Synchronized fun change(context: Context, action: AutomationControlAction, version: Any?) {
        if (action == AutomationControlAction.START || action == AutomationControlAction.RESUME) {
            AutomationControlStore.acknowledge(context, version)
        }
        try {
            DeepSeekAccessibilityService.current()?.applyAutomationRuntime(action) ?: AutomationControlStore.apply(context, action)
        } finally {
            // 紧急停止也必须覆盖正在执行的配置包，不改变无障碍服务的系统授权。
            when (action) {
                AutomationControlAction.EMERGENCY_STOP -> {
                    val now = MainScreenTaskTracker.safeElapsedRealtimeMs()
                    MainScreenTaskTracker.markUserStopRequested(now)
                    DeepSeekAccessibilityService.current()?.cancelAutomationTask()
                    WorkflowDraftRelay.cancel()
                    AutomationWorkflowRunner.stop()
                    if (MaaAutomationRunner.isRunning()) MaaAutomationRunner.stop()
                    VirtualScreenWorkflowRecorder.discardCurrent()
                    MainScreenTaskTracker.onTurnCompleted(context, "turn-aborted", now)
                }
                AutomationControlAction.PAUSE -> {
                    WorkflowDraftRelay.cancel()
                    AutomationWorkflowRunner.pause()
                    if (MaaAutomationRunner.isRunning()) MaaAutomationRunner.pause()
                }
                else -> Unit
            }
        }
    }
}
