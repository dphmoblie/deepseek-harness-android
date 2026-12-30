package io.deepseekharness.mobile.accessibility

import android.content.Context
import io.deepseekharness.mobile.overlay.OverlayBallRingState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlin.math.max

/**
 * 主屏无障碍 / 设备操作任务的阶段枚举（纯 JVM，零 Android 框架依赖，便于单元测试穷举）。
 */
internal enum class MainScreenTaskPhase {
    IDLE,
    OBSERVING,
    ACTING,
    THINKING,
    PAUSED_OR_BLOCKED,
    COMPLETED,
    FAILED,
    CANCELLED,
    ;

    val isActive: Boolean
        get() = this == OBSERVING || this == ACTING || this == THINKING

    val isTerminal: Boolean
        get() = this == COMPLETED || this == FAILED || this == CANCELLED

    fun toRingState(): OverlayBallRingState = when (this) {
        OBSERVING, ACTING, THINKING -> OverlayBallRingState.RUNNING
        PAUSED_OR_BLOCKED -> OverlayBallRingState.PAUSED_OR_AI
        IDLE, COMPLETED, FAILED, CANCELLED -> OverlayBallRingState.IDLE
    }
}

/**
 * 主屏实况胶囊 HUD 的不可变状态快照。
 *
 * 严格遵守隐私边界：所有 `titleKey` 与 `detailKey` 均来自受控本地化词条，
 * 绝不夹带会话正文、用户输入文本、密码或目标应用的界面原文。
 */
internal data class MainScreenTaskHudSnapshot(
    val visible: Boolean = false,
    val phase: MainScreenTaskPhase = MainScreenTaskPhase.IDLE,
    val titleKey: String = "",
    val detailKey: String = "",
    val stepDone: Int = 0,
    val stepTotal: Int? = null,
    val startedAtElapsedMs: Long = 0L,
    val updatedAtElapsedMs: Long = 0L,
    val blockedCode: String? = null,
    val workflowActive: Boolean = false,
    val ledgerActive: Boolean = false,
    val turnActive: Boolean = false,
    val canPause: Boolean = false,
    val canResume: Boolean = false,
    val canStop: Boolean = false,
    val autoDismissAfterMs: Long? = null,
    val tapPoint: Pair<Int, Int>? = null,
    val tapSequence: Long = 0L,
) {
    /** 格式化耗时（MM:SS），供胶囊与通知栏实时秒表复用。 */
    fun formatElapsed(nowElapsedMs: Long): String {
        if (startedAtElapsedMs <= 0L) return "00:00"
        val totalSec = max(0L, (nowElapsedMs - startedAtElapsedMs) / 1_000L)
        val mins = (totalSec / 60L).coerceAtMost(99L)
        val secs = totalSec % 60L
        return "%02d:%02d".format(mins, secs)
    }

    /** 确定性步骤进度比例（0f..1f）；无总步数时返回 null（显示不确定流光轨道）。 */
    val progressFraction: Float?
        get() {
            val total = stepTotal?.takeIf { it > 0 } ?: return null
            return (stepDone.toFloat() / total.toFloat()).coerceIn(0f, 1f)
        }
}

/**
 * 主屏 AI 任务进度的纯状态机（零 Android API，可在 JVM 单测中精确驱动时钟验证所有分支）。
 */
internal class MainScreenTaskMachine {
    private var snapshot = MainScreenTaskHudSnapshot()
    private var turnTouchedMainScreen = false
    private var manuallyDismissedInCurrentRun = false

    fun current(): MainScreenTaskHudSnapshot = snapshot

    @Synchronized
    fun reset(): MainScreenTaskHudSnapshot {
        turnTouchedMainScreen = false
        manuallyDismissedInCurrentRun = false
        snapshot = MainScreenTaskHudSnapshot()
        return snapshot
    }

    /** 用户点按胶囊上的「×」主动收起当前提示；新动作或新受阻事件到来时仍会重新唤醒。 */
    @Synchronized
    fun dismissByUser(): MainScreenTaskHudSnapshot {
        manuallyDismissedInCurrentRun = true
        snapshot = snapshot.copy(visible = false, autoDismissAfterMs = null)
        return snapshot
    }

    /** 访客 `turn/start` 信号：标记 AI 对话轮次处于活跃态。 */
    @Synchronized
    fun onTurnStarted(nowMs: Long): MainScreenTaskHudSnapshot {
        turnTouchedMainScreen = false
        manuallyDismissedInCurrentRun = false
        if (snapshot.workflowActive || snapshot.ledgerActive) {
            snapshot = snapshot.copy(turnActive = true)
            return snapshot
        }
        // 仅登记轮次开始，尚未触碰主屏工具前不平白在聊天页顶上弹主屏胶囊；
        // 一旦首个主屏观察/操作命令发出，立即点亮胶囊并复用本轮起始时间。
        snapshot = snapshot.copy(
            turnActive = true,
            startedAtElapsedMs = if (snapshot.phase.isActive && snapshot.startedAtElapsedMs > 0L) snapshot.startedAtElapsedMs else nowMs,
            updatedAtElapsedMs = nowMs,
        )
        return snapshot
    }

    /** 访客 `turn/end` 信号：若本轮涉及主屏操作，立即收口为完成/受阻/出错/取消态。 */
    @Synchronized
    fun onTurnCompleted(reason: String?, nowMs: Long): MainScreenTaskHudSnapshot {
        val wasRelevant = turnTouchedMainScreen || snapshot.visible || snapshot.ledgerActive
        turnTouchedMainScreen = false
        if (!wasRelevant || snapshot.workflowActive) {
            snapshot = snapshot.copy(turnActive = false)
            return snapshot
        }
        val outcomePhase: MainScreenTaskPhase
        val title: String
        val detail: String
        val ttl: Long
        when (reason) {
            "turn-end", null -> {
                outcomePhase = MainScreenTaskPhase.COMPLETED
                title = "主屏任务已完成"
                detail = if (snapshot.stepDone > 0) "本轮共执行步骤已完成，点按可返回对话验收" else "AI 已完成当前轮次处理"
                ttl = COMPLETED_TTL_MS
            }
            "turn-aborted" -> {
                outcomePhase = MainScreenTaskPhase.CANCELLED
                title = "任务已取消"
                detail = "本轮主屏操作已停止"
                ttl = CANCELLED_TTL_MS
            }
            "turn-blocked" -> {
                outcomePhase = MainScreenTaskPhase.PAUSED_OR_BLOCKED
                title = "AI 任务受阻"
                detail = "等待确认或已达步数上限，请返回对话查看"
                ttl = BLOCKED_TTL_MS
            }
            else -> {
                outcomePhase = MainScreenTaskPhase.FAILED
                title = "AI 任务出错"
                detail = "本轮执行异常中断，请返回对话查看详情"
                ttl = FAILED_TTL_MS
            }
        }
        snapshot = snapshot.copy(
            visible = true,
            phase = outcomePhase,
            titleKey = title,
            detailKey = detail,
            updatedAtElapsedMs = nowMs,
            turnActive = false,
            ledgerActive = false,
            canPause = false,
            canResume = false,
            canStop = false,
            autoDismissAfterMs = ttl,
        )
        return snapshot
    }

    /**
     * 主屏观察类命令（`accessibilityTree` / `uiDump` / `screenshot` / `currentApp`）。
     */
    @Synchronized
    fun onObserveCommand(command: String, nowMs: Long): MainScreenTaskHudSnapshot {
        turnTouchedMainScreen = true
        manuallyDismissedInCurrentRun = false
        val started = ensureStartTime(nowMs)
        val detail = when (command) {
            "screenshot" -> "正在截取屏幕画面分析界面"
            "currentApp" -> "正在确认当前前台应用"
            else -> "正在读取当前界面控件树"
        }
        snapshot = snapshot.copy(
            visible = true,
            phase = MainScreenTaskPhase.OBSERVING,
            titleKey = if (snapshot.workflowActive) "无障碍工作流运行中" else "AI 正在观察主屏",
            detailKey = detail,
            startedAtElapsedMs = started,
            updatedAtElapsedMs = nowMs,
            blockedCode = null,
            canStop = true,
            autoDismissAfterMs = STALE_OPERATION_TTL_MS,
        )
        return snapshot
    }

    /**
     * 主屏执行类命令（`launchApp` / `accessibilityAction` / `tap` / `inputText` / `wait`）。
     */
    @Synchronized
    fun onActionCommand(
        actionKind: String,
        nowMs: Long,
        tapX: Int? = null,
        tapY: Int? = null,
        countAsStep: Boolean = true,
    ): MainScreenTaskHudSnapshot {
        turnTouchedMainScreen = true
        manuallyDismissedInCurrentRun = false
        val started = ensureStartTime(nowMs)
        val nextStepDone = if (countAsStep && !snapshot.ledgerActive && !snapshot.workflowActive) {
            snapshot.stepDone + 1
        } else {
            snapshot.stepDone
        }
        val detail = when (actionKind) {
            "launchApp" -> "正在打开目标应用"
            "click", "tap" -> "已执行屏幕点击操作"
            "setText", "inputText" -> "已向输入框填入文本"
            "scroll", "swipe" -> "已滚动当前应用页面"
            "back" -> "已执行返回上一级"
            "wait" -> "正在等待界面加载稳定"
            else -> "已执行主屏交互动作"
        }
        val hasTap = tapX != null && tapY != null && tapX >= 0 && tapY >= 0
        snapshot = snapshot.copy(
            visible = true,
            phase = MainScreenTaskPhase.ACTING,
            titleKey = if (snapshot.workflowActive) "无障碍工作流运行中" else "AI 正在操作主屏",
            detailKey = detail,
            stepDone = nextStepDone,
            startedAtElapsedMs = started,
            updatedAtElapsedMs = nowMs,
            blockedCode = null,
            canStop = true,
            autoDismissAfterMs = STALE_OPERATION_TTL_MS,
            tapPoint = if (hasTap) (tapX to tapY) else snapshot.tapPoint,
            tapSequence = if (hasTap) snapshot.tapSequence + 1L else snapshot.tapSequence,
        )
        return snapshot
    }

    /**
     * 主屏命令遇到受控拦截或失败（例如未开无障碍、未加白名单、密码/支付敏感窗口、目标离开等）。
     * 绝不静默吞掉——直接把可操作的受控原因展示在胶囊上！
     */
    @Synchronized
    fun onCommandBlockedOrFailed(errorCode: String?, nowMs: Long): MainScreenTaskHudSnapshot {
        val code = errorCode?.trim().orEmpty()
        if (code.isEmpty()) return snapshot
        // 高频轻度限流或节点未找到（AI 通常紧接着会重读树重试）只更新辅助说明，不把整颗胶囊打成红灯阻塞。
        if (code == "ACCESSIBILITY_RATE_LIMITED") {
            if (!snapshot.visible) return snapshot
            snapshot = snapshot.copy(
                detailKey = "动作频率受保护限制，稍候自动继续",
                updatedAtElapsedMs = nowMs,
            )
            return snapshot
        }
        if (code == "ACCESSIBILITY_NODE_NOT_FOUND") {
            turnTouchedMainScreen = true
            val started = ensureStartTime(nowMs)
            snapshot = snapshot.copy(
                visible = !manuallyDismissedInCurrentRun,
                phase = MainScreenTaskPhase.THINKING,
                titleKey = "AI 正在重新定位控件",
                detailKey = "目标控件未找到或界面已刷新，正在重新观察",
                startedAtElapsedMs = started,
                updatedAtElapsedMs = nowMs,
                blockedCode = code,
                canStop = true,
                autoDismissAfterMs = STALE_OPERATION_TTL_MS,
            )
            return snapshot
        }

        turnTouchedMainScreen = true
        manuallyDismissedInCurrentRun = false
        val started = ensureStartTime(nowMs)
        val detail = blockedReasonDetail(code)
        snapshot = snapshot.copy(
            visible = true,
            phase = MainScreenTaskPhase.PAUSED_OR_BLOCKED,
            titleKey = "主屏操作受阻",
            detailKey = detail,
            startedAtElapsedMs = started,
            updatedAtElapsedMs = nowMs,
            blockedCode = code,
            canStop = snapshot.ledgerActive || snapshot.workflowActive || snapshot.turnActive,
            autoDismissAfterMs = BLOCKED_TTL_MS,
        )
        return snapshot
    }

    /**
     * 同步 `AutomationTaskLedger`（`mobile_device_task` 计划式任务台账）快照。
     */
    @Synchronized
    fun onTaskLedgerUpdated(ledger: AutomationTaskSnapshot, nowMs: Long): MainScreenTaskHudSnapshot {
        if (ledger.taskId.isBlank() || ledger.steps.isEmpty()) return snapshot
        turnTouchedMainScreen = true
        manuallyDismissedInCurrentRun = false
        val started = ensureStartTime(nowMs)
        val total = ledger.steps.size
        val done = ledger.settledSteps
        return when (ledger.status) {
            AutomationTaskStatus.PLANNED, AutomationTaskStatus.RUNNING -> {
                val nextAction = ledger.steps.firstOrNull { it.id == ledger.nextStepId }?.action
                val detail = when (nextAction) {
                    "click" -> "计划执行中 · 准备点击目标控件"
                    "setText" -> "计划执行中 · 准备输入文本"
                    "scroll" -> "计划执行中 · 准备滚动页面"
                    "back" -> "计划执行中 · 准备返回上一页"
                    "wait" -> "计划执行中 · 等待界面变化"
                    else -> "按计划逐步校验执行中"
                }
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.ACTING,
                    titleKey = "AI 计划任务运行中",
                    detailKey = detail,
                    stepDone = done,
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    blockedCode = null,
                    ledgerActive = true,
                    canPause = false,
                    canResume = false,
                    canStop = true,
                    autoDismissAfterMs = STALE_OPERATION_TTL_MS,
                )
                snapshot
            }
            AutomationTaskStatus.BLOCKED -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.PAUSED_OR_BLOCKED,
                    titleKey = "计划任务已暂停保护",
                    detailKey = blockedReasonDetail(ledger.lastCode.orEmpty()),
                    stepDone = done,
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    blockedCode = ledger.lastCode,
                    ledgerActive = true,
                    canPause = false,
                    canResume = false,
                    canStop = true,
                    autoDismissAfterMs = BLOCKED_TTL_MS,
                )
                snapshot
            }
            AutomationTaskStatus.DONE -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.COMPLETED,
                    titleKey = "计划任务已完成",
                    detailKey = "全部计划步骤均已校验通过",
                    stepDone = total,
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    blockedCode = null,
                    ledgerActive = false,
                    canPause = false,
                    canResume = false,
                    canStop = false,
                    autoDismissAfterMs = if (snapshot.turnActive) STALE_OPERATION_TTL_MS else COMPLETED_TTL_MS,
                )
                snapshot
            }
            AutomationTaskStatus.CANCELLED -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.CANCELLED,
                    titleKey = "计划任务已取消",
                    detailKey = "剩余未执行步骤已安全跳过",
                    stepDone = done,
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    ledgerActive = false,
                    canPause = false,
                    canResume = false,
                    canStop = false,
                    autoDismissAfterMs = CANCELLED_TTL_MS,
                )
                snapshot
            }
            else -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.FAILED,
                    titleKey = "计划任务未完成",
                    detailKey = blockedReasonDetail(ledger.lastCode.orEmpty()),
                    stepDone = done,
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    blockedCode = ledger.lastCode,
                    ledgerActive = false,
                    canPause = false,
                    canResume = false,
                    canStop = false,
                    autoDismissAfterMs = FAILED_TTL_MS,
                )
                snapshot
            }
        }
    }

    /**
     * 同步原生主屏工作流（`AutomationWorkflowRunner` 当 `surface == "main_screen"`）执行进度。
     */
    @Synchronized
    fun onMainScreenWorkflowUpdated(
        status: String,
        stepDone: Int,
        stepTotal: Int,
        nowMs: Long,
        tapX: Int? = null,
        tapY: Int? = null,
        errorCode: String? = null,
    ): MainScreenTaskHudSnapshot {
        manuallyDismissedInCurrentRun = false
        val started = ensureStartTime(nowMs)
        val total = stepTotal.takeIf { it > 0 }
        val hasTap = tapX != null && tapY != null && tapX >= 0 && tapY >= 0
        when (status) {
            "running" -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.ACTING,
                    titleKey = "主屏工作流运行中",
                    detailKey = "正在按工作流节点自动执行",
                    stepDone = stepDone.coerceAtLeast(0),
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    blockedCode = null,
                    workflowActive = true,
                    canPause = true,
                    canResume = false,
                    canStop = true,
                    autoDismissAfterMs = null,
                    tapPoint = if (hasTap) (tapX to tapY) else snapshot.tapPoint,
                    tapSequence = if (hasTap) snapshot.tapSequence + 1L else snapshot.tapSequence,
                )
            }
            "paused" -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.PAUSED_OR_BLOCKED,
                    titleKey = "主屏工作流已暂停",
                    detailKey = "点按继续可从当前节点恢复执行",
                    stepDone = stepDone.coerceAtLeast(0),
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    workflowActive = true,
                    canPause = false,
                    canResume = true,
                    canStop = true,
                    autoDismissAfterMs = null,
                )
            }
            "waiting_ai" -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.THINKING,
                    titleKey = "等待 AI 协助接手",
                    detailKey = "本地节点未命中，正在等待 AI 限步恢复",
                    stepDone = stepDone.coerceAtLeast(0),
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    workflowActive = true,
                    canPause = true,
                    canResume = false,
                    canStop = true,
                    autoDismissAfterMs = null,
                )
            }
            "completed" -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.COMPLETED,
                    titleKey = "主屏工作流已完成",
                    detailKey = "全部工作流步骤执行结束",
                    stepDone = total ?: stepDone.coerceAtLeast(0),
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    workflowActive = false,
                    canPause = false,
                    canResume = false,
                    canStop = false,
                    autoDismissAfterMs = COMPLETED_TTL_MS,
                )
            }
            "cancelled" -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.CANCELLED,
                    titleKey = "主屏工作流已停止",
                    detailKey = "已响应停止指令终止本轮回放",
                    stepDone = stepDone.coerceAtLeast(0),
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    workflowActive = false,
                    canPause = false,
                    canResume = false,
                    canStop = false,
                    autoDismissAfterMs = CANCELLED_TTL_MS,
                )
            }
            else -> {
                snapshot = snapshot.copy(
                    visible = true,
                    phase = MainScreenTaskPhase.FAILED,
                    titleKey = "主屏工作流未完成",
                    detailKey = if (!errorCode.isNullOrBlank()) blockedReasonDetail(errorCode) else "工作流执行遇到异常停止",
                    stepDone = stepDone.coerceAtLeast(0),
                    stepTotal = total,
                    startedAtElapsedMs = started,
                    updatedAtElapsedMs = nowMs,
                    blockedCode = errorCode,
                    workflowActive = false,
                    canPause = false,
                    canResume = false,
                    canStop = false,
                    autoDismissAfterMs = FAILED_TTL_MS,
                )
            }
        }
        return snapshot
    }

    /**
     * 秒级心跳推进：
     * 1. 当单次观察/动作结束超过 [THINKING_TRANSITION_MS] 且轮次尚未收口时，
     *    自动切换为「AI 正在思考下一步…」，彻底消除“AI 思考 10 秒期间屏幕毫无反应像死机”的盲区；
     * 2. 当收口态或陈旧态到达 `autoDismissAfterMs` 时自动平滑撤下胶囊。
     */
    @Synchronized
    fun onTick(nowMs: Long): MainScreenTaskHudSnapshot {
        if (!snapshot.visible) return snapshot
        val expiredMaxTurn = snapshot.startedAtElapsedMs > 0L && nowMs - snapshot.startedAtElapsedMs >= MAX_TURN_HUD_MS
        val ttl = snapshot.autoDismissAfterMs
        if (expiredMaxTurn || (ttl != null && nowMs - snapshot.updatedAtElapsedMs >= ttl)) {
            // 若轮次仍在活跃思考（turnActive == true），不因单步超时直接隐藏，而是保持 THINKING 状态直到轮次上限。
            if (!expiredMaxTurn && snapshot.turnActive && snapshot.phase.isActive) {
                return snapshot
            }
            val keepTurnRelevance = !expiredMaxTurn && snapshot.turnActive
            if (!keepTurnRelevance) {
                turnTouchedMainScreen = false
            }
            snapshot = snapshot.copy(
                visible = false,
                phase = MainScreenTaskPhase.IDLE,
                turnActive = if (expiredMaxTurn) false else snapshot.turnActive,
                workflowActive = false,
                ledgerActive = false,
                canPause = false,
                canResume = false,
                canStop = false,
                autoDismissAfterMs = null,
            )
            return snapshot
        }
        if (!snapshot.workflowActive &&
            (snapshot.phase == MainScreenTaskPhase.OBSERVING || snapshot.phase == MainScreenTaskPhase.ACTING) &&
            nowMs - snapshot.updatedAtElapsedMs >= THINKING_TRANSITION_MS
        ) {
            snapshot = snapshot.copy(
                phase = MainScreenTaskPhase.THINKING,
                titleKey = "AI 正在思考下一步",
                detailKey = "已采集现场结果，正在推理下一步操作…",
            )
        }
        return snapshot
    }

    private fun ensureStartTime(nowMs: Long): Long =
        if ((snapshot.phase.isActive || snapshot.turnActive || snapshot.workflowActive || snapshot.ledgerActive) &&
            snapshot.startedAtElapsedMs > 0L
        ) {
            snapshot.startedAtElapsedMs
        } else {
            // 新一轮独立主屏任务重开计数
            if (!snapshot.workflowActive && !snapshot.ledgerActive && !snapshot.phase.isActive) {
                snapshot = snapshot.copy(stepDone = 0, stepTotal = null)
            }
            nowMs
        }

    companion object {
        const val THINKING_TRANSITION_MS = 1_500L
        const val COMPLETED_TTL_MS = 4_200L
        const val CANCELLED_TTL_MS = 3_000L
        const val FAILED_TTL_MS = 6_000L
        const val BLOCKED_TTL_MS = 8_000L
        /** 无 `turn/start` 信号兜底时（如旧插件或单步工具），连续 45 秒无任何新工具动作自动淡出。 */
        const val STALE_OPERATION_TTL_MS = 45_000L
        const val MAX_TURN_HUD_MS = 15 * 60_000L

        fun blockedReasonDetail(code: String): String = when (code) {
            "ACCESSIBILITY_SERVICE_DISABLED",
            AutomationTaskCodes.SERVICE_DISCONNECTED,
            -> "请先在系统设置中开启 Harness 无障碍服务"
            "ACCESSIBILITY_PACKAGE_DENIED",
            AutomationTaskCodes.PACKAGE_NOT_ALLOWED,
            "AUTOMATION_APP_NOT_ALLOWED",
            -> "当前应用不在无障碍白名单中，请回应用添加授权"
            "ACCESSIBILITY_SENSITIVE_WINDOW",
            AutomationTaskCodes.SENSITIVE_WINDOW,
            -> "检测到密码、验证码或支付敏感窗口，已暂停自动操作"
            "ACCESSIBILITY_DEVICE_LOCKED",
            AutomationTaskCodes.DEVICE_LOCKED,
            -> "设备处于锁屏状态，解锁后方可继续"
            "ACCESSIBILITY_WINDOW_UNAVAILABLE" -> "当前窗口暂不可读，等待页面加载完成"
            "ACCESSIBILITY_ACTION_REJECTED" -> "目标控件拒绝了此次操作，等待 AI 调整方式"
            AutomationTaskCodes.TARGET_LEFT -> "前台应用已离开目标界面，等待重新确认"
            AutomationTaskCodes.TARGET_STALE,
            AutomationTaskCodes.MANUAL_PREEMPTED,
            -> "界面在执行中发生变化，已暂停并等待重新确认"
            AutomationTaskCodes.TIMEOUT,
            AutomationTaskCodes.NOT_VERIFIED,
            AutomationTaskCodes.NEEDS_CHECK,
            -> "上一步结果未确认生效，已停止盲目重试以防误触"
            "AUTOMATION_MASTER_DISABLED",
            "AUTOMATION_ENABLE_FORBIDDEN",
            -> "自动化总开关未开启，请在自动化设置中启动"
            "AUTOMATION_APP_PAUSED" -> "该应用的自动化已被手动暂停"
            else -> "操作受阻，点按返回对话查看具体原因"
        }
    }
}

/**
 * 主屏进度浮窗偏好存储（默认开启，记忆用户的展开/折叠态与拖动偏移）。
 */
internal object MainScreenTaskHudPrefs {
    private const val FILE_NAME = "dsh_main_screen_task_hud"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_COLLAPSED = "collapsed"
    private const val KEY_X = "pos_x"
    private const val KEY_Y = "pos_y"

    fun isEnabled(context: Context): Boolean = runCatching {
        context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_ENABLED, true)
    }.getOrDefault(true)

    fun setEnabled(context: Context, enabled: Boolean) {
        runCatching {
            context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_ENABLED, enabled)
                .apply()
        }
        MainScreenTaskTracker.onPreferenceChanged(context, enabled)
    }

    fun isCollapsed(context: Context): Boolean = runCatching {
        context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_COLLAPSED, false)
    }.getOrDefault(false)

    fun setCollapsed(context: Context, collapsed: Boolean) {
        runCatching {
            context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_COLLAPSED, collapsed)
                .apply()
        }
    }

    fun readPosition(context: Context): Pair<Int, Int>? = runCatching {
        val prefs = context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
        if (!prefs.contains(KEY_X) || !prefs.contains(KEY_Y)) null
        else prefs.getInt(KEY_X, 0) to prefs.getInt(KEY_Y, 0)
    }.getOrNull()

    fun writePosition(context: Context, x: Int, y: Int) {
        runCatching {
            context.applicationContext.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)
                .edit()
                .putInt(KEY_X, x)
                .putInt(KEY_Y, y)
                .apply()
        }
    }
}

/**
 * 进程级主屏 AI 任务实况协调中心：
 * - 汇总 `DeviceBridgeServer`、`DeepSeekAccessibilityService`、`AutomationWorkflowRunner` 与 `TaskNotification` 的主屏状态；
 * - 驱动无障碍顶层实况胶囊 `AccessibilityTaskHud`（零额外权限）或悬浮窗回退宿主；
 * - 同步悬浮球状态环 `OverlayBallService.updateAutomationRing` 与后台通知副标题。
 */
internal object MainScreenTaskTracker {
    private val machine = MainScreenTaskMachine()
    private val stateFlow = MutableStateFlow(MainScreenTaskHudSnapshot())
    @Volatile private var userStoppedCurrentTurn = false
    @Volatile private var userStopUntilElapsedMs = 0L

    private const val USER_STOP_COOLDOWN_MS = 15_000L

    /** 供原生启动器首页与运行控制页实时订阅展示。 */
    val state: StateFlow<MainScreenTaskHudSnapshot> = stateFlow.asStateFlow()

    /** 兼容纯 JVM 单元测试（`SystemClock.elapsedRealtime()` 未 mock 时回退到 JVM 单调时钟）。 */
    fun safeElapsedRealtimeMs(): Long =
        runCatching { android.os.SystemClock.elapsedRealtime() }
            .getOrElse { System.nanoTime() / 1_000_000L }

    fun snapshot(): MainScreenTaskHudSnapshot = stateFlow.value

    fun reset(context: Context? = null) {
        clearUserStopLatch()
        publish(context, machine.reset())
    }

    fun clearUserStopLatch() {
        userStoppedCurrentTurn = false
        userStopUntilElapsedMs = 0L
    }

    fun markUserStopRequested(nowElapsedMs: Long = safeElapsedRealtimeMs()) {
        userStoppedCurrentTurn = true
        userStopUntilElapsedMs = nowElapsedMs + USER_STOP_COOLDOWN_MS
    }

    fun isUserStopBlockingActions(nowElapsedMs: Long = safeElapsedRealtimeMs()): Boolean {
        if (!userStoppedCurrentTurn) return false
        if (stateFlow.value.turnActive || nowElapsedMs < userStopUntilElapsedMs) return true
        clearUserStopLatch()
        return false
    }

    fun dismissByUser(context: Context? = null) {
        publish(context, machine.dismissByUser())
    }

    fun onTurnStarted(context: Context?, nowElapsedMs: Long) {
        clearUserStopLatch()
        publish(context, machine.onTurnStarted(nowElapsedMs))
    }

    fun onTurnCompleted(context: Context?, reason: String?, nowElapsedMs: Long) {
        val next = machine.onTurnCompleted(reason, nowElapsedMs)
        publish(context, next)
    }

    fun onObserveCommand(context: Context?, command: String, nowElapsedMs: Long) {
        publish(context, machine.onObserveCommand(command, nowElapsedMs))
    }

    fun onActionCommand(
        context: Context?,
        actionKind: String,
        nowElapsedMs: Long,
        tapX: Int? = null,
        tapY: Int? = null,
        countAsStep: Boolean = true,
    ) {
        publish(context, machine.onActionCommand(actionKind, nowElapsedMs, tapX, tapY, countAsStep))
    }

    fun onCommandBlockedOrFailed(context: Context?, errorCode: String?, nowElapsedMs: Long) {
        publish(context, machine.onCommandBlockedOrFailed(errorCode, nowElapsedMs))
    }

    fun onTaskLedgerUpdated(context: Context?, ledger: AutomationTaskSnapshot, nowElapsedMs: Long) {
        if (ledger.status == AutomationTaskStatus.PLANNED) clearUserStopLatch()
        publish(context, machine.onTaskLedgerUpdated(ledger, nowElapsedMs))
    }

    fun onMainScreenWorkflowUpdated(
        context: Context?,
        status: String,
        stepDone: Int,
        stepTotal: Int,
        nowElapsedMs: Long,
        tapX: Int? = null,
        tapY: Int? = null,
        errorCode: String? = null,
    ) {
        if (status == "running") clearUserStopLatch()
        publish(context, machine.onMainScreenWorkflowUpdated(status, stepDone, stepTotal, nowElapsedMs, tapX, tapY, errorCode))
    }

    fun onTick(context: Context?, nowElapsedMs: Long): MainScreenTaskHudSnapshot {
        val next = machine.onTick(nowElapsedMs)
        publish(context, next, fromTick = true)
        return next
    }

    fun onPreferenceChanged(context: Context, enabled: Boolean) {
        runCatching {
            if (!enabled) {
                AccessibilityTaskHudController.hideAll()
            } else {
                AccessibilityTaskHudController.render(context, stateFlow.value)
            }
        }
    }

    /** 用户在实况胶囊上点击「暂停」或「继续」或「停止」。 */
    fun performUserControl(context: Context, action: String) {
        when (action) {
            "pause" -> {
                AutomationWorkflowRunner.pause()
                if (MaaAutomationRunner.isRunning()) MaaAutomationRunner.pause()
            }
            "resume" -> {
                runCatching { AutomationWorkflowRunner.resume() }
                if (MaaAutomationRunner.isRunning()) runCatching { MaaAutomationRunner.resume() }
            }
            "stop" -> {
                val now = safeElapsedRealtimeMs()
                markUserStopRequested(now)
                DeepSeekAccessibilityService.current()?.cancelAutomationTask()
                AutomationWorkflowRunner.stop()
                if (MaaAutomationRunner.isRunning()) MaaAutomationRunner.stop()
                WorkflowDraftRelay.cancel()
                publish(context, machine.onTurnCompleted("turn-aborted", now))
            }
        }
    }

    private fun publish(context: Context?, next: MainScreenTaskHudSnapshot, fromTick: Boolean = false) {
        val prev = stateFlow.value
        stateFlow.value = next
        if (prev.phase != next.phase) {
            runCatching {
                io.deepseekharness.mobile.OverlayBallService.updateAutomationRing(next.phase.toRingState())
            }
        }
        val liveContext = runCatching {
            context?.applicationContext ?: DeepSeekAccessibilityService.current()?.applicationContext
        }.getOrNull()
        if (liveContext != null) {
            runCatching { AccessibilityTaskHudController.render(liveContext, next) }
            if (!fromTick && (prev.stepDone != next.stepDone || prev.phase != next.phase)) {
                runCatching { io.deepseekharness.mobile.runtime.TaskNotification.refreshTaskStatus(liveContext) }
            }
        }
    }
}
