package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.overlay.OverlayBallRingState
import org.junit.Assert.*
import org.junit.Test

class MainScreenTaskTrackerTest {

    @Test
    fun `纯文字对话不弹主屏胶囊，触碰主屏工具后立即点亮并在空闲期自动切入思考下一步`() {
        val machine = MainScreenTaskMachine()
        val s0 = machine.onTurnStarted(1_000L)
        assertFalse("尚未调用主屏工具前不展示主屏胶囊", s0.visible)
        assertTrue(s0.turnActive)

        val s1 = machine.onObserveCommand("accessibilityTree", 1_500L)
        assertTrue(s1.visible)
        assertEquals(MainScreenTaskPhase.OBSERVING, s1.phase)
        assertEquals(1_000L, s1.startedAtElapsedMs)
        assertEquals(OverlayBallRingState.RUNNING, s1.phase.toRingState())

        val s2 = machine.onActionCommand("click", 2_200L, tapX = 540, tapY = 1200)
        assertEquals(MainScreenTaskPhase.ACTING, s2.phase)
        assertEquals(1, s2.stepDone)
        assertEquals(540 to 1200, s2.tapPoint)
        assertEquals(1L, s2.tapSequence)

        // 动作后超过 1.5s 未收到新工具调用且轮次仍在运行 -> 自动过渡到 THINKING，避免用户以为卡死
        val s3 = machine.onTick(4_000L)
        assertTrue(s3.visible)
        assertEquals(MainScreenTaskPhase.THINKING, s3.phase)
        assertEquals("AI 正在思考下一步", s3.titleKey)
        assertEquals("00:03", s3.formatElapsed(4_000L))

        // 轮次正常结束 -> COMPLETED，并在 TTL 到期后自动收起
        val s4 = machine.onTurnCompleted("turn-end", 6_000L)
        assertTrue(s4.visible)
        assertEquals(MainScreenTaskPhase.COMPLETED, s4.phase)
        assertEquals("主屏任务已完成", s4.titleKey)
        assertEquals(OverlayBallRingState.IDLE, s4.phase.toRingState())

        val s5 = machine.onTick(6_000L + MainScreenTaskMachine.COMPLETED_TTL_MS + 10L)
        assertFalse(s5.visible)
        assertEquals(MainScreenTaskPhase.IDLE, s5.phase)
    }

    @Test
    fun `无障碍未开启、未加白名单或遇到敏感窗口时立即高亮展示具体受阻原因`() {
        val machine = MainScreenTaskMachine()
        val disabled = machine.onCommandBlockedOrFailed("ACCESSIBILITY_SERVICE_DISABLED", 2_000L)
        assertTrue(disabled.visible)
        assertEquals(MainScreenTaskPhase.PAUSED_OR_BLOCKED, disabled.phase)
        assertEquals("请先在系统设置中开启 Harness 无障碍服务", disabled.detailKey)
        assertEquals(OverlayBallRingState.PAUSED_OR_AI, disabled.phase.toRingState())

        val whitelist = machine.onCommandBlockedOrFailed("ACCESSIBILITY_PACKAGE_DENIED", 3_000L)
        assertEquals("当前应用不在无障碍白名单中，请回应用添加授权", whitelist.detailKey)

        val sensitive = machine.onCommandBlockedOrFailed("ACCESSIBILITY_SENSITIVE_WINDOW", 4_000L)
        assertEquals("检测到密码、验证码或支付敏感窗口，已暂停自动操作", sensitive.detailKey)
    }

    @Test
    fun `计划式任务台账同步精确步数比例与阻塞保护状态`() {
        val machine = MainScreenTaskMachine()
        val ledger = AutomationTaskLedger()
        val steps = listOf(
            AutomationTaskStepSpec("s1", "click", "com.example:id/a", "windowChanged", 5000L, 1),
            AutomationTaskStepSpec("s2", "setText", "com.example:id/b", "textApplied", 5000L, 1),
            AutomationTaskStepSpec("s3", "click", "com.example:id/c", "none", 5000L, 1),
        )
        assertTrue(ledger.plan("task1", "com.example", "d1", steps) is AutomationTaskGate.Proceed)
        val snap0 = machine.onTaskLedgerUpdated(ledger.snapshot(), 1_000L)
        assertTrue(snap0.visible)
        assertEquals(0, snap0.stepDone)
        assertEquals(3, snap0.stepTotal)
        assertEquals(0f, snap0.progressFraction ?: -1f, 0.001f)

        val gate1 = ledger.gate("s1", AutomationTaskFacts("com.example", "d1"), 1_100L) as AutomationTaskGate.Proceed
        ledger.record("s1", gate1.attempt, AutomationTaskStepOutcome(ok = true, verified = true), 1_500L)
        val snap1 = machine.onTaskLedgerUpdated(ledger.snapshot(), 1_500L)
        assertEquals(1, snap1.stepDone)
        assertEquals(3, snap1.stepTotal)
        assertEquals(1f / 3f, snap1.progressFraction ?: -1f, 0.001f)

        // 外部界面切换导致阻塞
        ledger.markExternalChange()
        val blocked = machine.onTaskLedgerUpdated(ledger.snapshot(), 2_000L)
        assertEquals(MainScreenTaskPhase.PAUSED_OR_BLOCKED, blocked.phase)
        assertEquals("计划任务已暂停保护", blocked.titleKey)
    }

    @Test
    fun `主屏原生工作流同步运行、暂停、恢复与完成状态`() {
        val machine = MainScreenTaskMachine()
        val running = machine.onMainScreenWorkflowUpdated("running", 2, 5, 1_000L, tapX = 300, tapY = 600)
        assertTrue(running.visible)
        assertTrue(running.canPause)
        assertTrue(running.canStop)
        assertFalse(running.canResume)
        assertEquals(0.4f, running.progressFraction ?: -1f, 0.001f)
        assertEquals(300 to 600, running.tapPoint)

        val paused = machine.onMainScreenWorkflowUpdated("paused", 2, 5, 2_000L)
        assertEquals(MainScreenTaskPhase.PAUSED_OR_BLOCKED, paused.phase)
        assertTrue(paused.canResume)
        assertFalse(paused.canPause)

        val done = machine.onMainScreenWorkflowUpdated("completed", 5, 5, 4_000L)
        assertEquals(MainScreenTaskPhase.COMPLETED, done.phase)
        assertEquals(1f, done.progressFraction ?: -1f, 0.001f)
        assertFalse(done.workflowActive)
    }

    @Test
    fun `受阻提示超时自动收起后光环回落空闲且活跃轮次结束仍能补发收口提示`() {
        val machine = MainScreenTaskMachine()
        machine.onTurnStarted(1_000L)
        val blocked = machine.onCommandBlockedOrFailed("ACCESSIBILITY_PACKAGE_DENIED", 2_000L)
        assertTrue(blocked.visible)
        assertEquals(MainScreenTaskPhase.PAUSED_OR_BLOCKED, blocked.phase)
        assertEquals(OverlayBallRingState.PAUSED_OR_AI, blocked.phase.toRingState())

        // 受阻提示超过 BLOCKED_TTL_MS 自动隐藏时，phase 必须回到 IDLE 以复位悬浮球光环，且保留本轮主屏关联标记
        val dismissed = machine.onTick(2_000L + MainScreenTaskMachine.BLOCKED_TTL_MS + 50L)
        assertFalse(dismissed.visible)
        assertEquals(MainScreenTaskPhase.IDLE, dismissed.phase)
        assertEquals(OverlayBallRingState.IDLE, dismissed.phase.toRingState())
        assertTrue(dismissed.turnActive)

        val finished = machine.onTurnCompleted("turn-end", 12_000L)
        assertTrue("轮次结束时仍应正常给出收口反馈", finished.visible)
        assertEquals(MainScreenTaskPhase.COMPLETED, finished.phase)
    }

    @Test
    fun `用户点击胶囊停止后拦截本轮残余主屏动作直到新一轮对话开始`() {
        MainScreenTaskTracker.reset()
        try {
            MainScreenTaskTracker.onTurnStarted(null, 1_000L)
            assertFalse(MainScreenTaskTracker.isUserStopBlockingActions(1_100L))

            MainScreenTaskTracker.markUserStopRequested(2_000L)
            assertTrue(MainScreenTaskTracker.isUserStopBlockingActions(2_500L))

            // 新一轮对话启动后自动解除上一轮停止门闩
            MainScreenTaskTracker.onTurnStarted(null, 5_000L)
            assertFalse(MainScreenTaskTracker.isUserStopBlockingActions(5_100L))
        } finally {
            MainScreenTaskTracker.reset()
        }
    }
}
