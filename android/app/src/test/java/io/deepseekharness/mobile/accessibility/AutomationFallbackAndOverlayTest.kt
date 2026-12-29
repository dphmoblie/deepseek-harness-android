package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.overlay.OverlayBallRingState
import io.deepseekharness.mobile.overlay.OverlayCoordinator
import io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost
import io.deepseekharness.mobile.virtualscreen.VirtualScreenDisplayPolicy
import io.deepseekharness.mobile.virtualscreen.VirtualScreenPipController
import io.deepseekharness.mobile.virtualscreen.VirtualScreenSpec
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class AutomationFallbackAndOverlayTest {
    @Test fun fallbackEnforcesAiReadinessAndHomingSafety() {
        val policy = AutomationFallbackPolicy(
            retries = 2,
            watchdogEnabled = true,
            externalStrategy = "ai",
            failureStrategy = "skip_with_homing",
            homingOnSkip = true,
            restartOnceEnabled = true,
            multiAppPolicy = "isolate_continue",
        )
        // L1 escalation order
        assertEquals(FallbackAction.WAIT_AND_RETRY, AutomationFallbackMachine.decideL1(0, 2, true, false, true)?.action)
        assertEquals(FallbackAction.WATCHDOG_RESCAN, AutomationFallbackMachine.decideL1(2, 2, true, false, true)?.action)
        assertEquals(FallbackAction.FOLLOW_ON_ERROR, AutomationFallbackMachine.decideL1(2, 2, true, true, true)?.action)
        assertNull(AutomationFallbackMachine.decideL1(2, 2, true, true, false))

        // AI readiness gate
        assertFalse(AutomationFallbackMachine.canAiTakeover(harnessRunning = false, externallyAuthorized = true, recoverySessionId = "s1"))
        assertFalse(AutomationFallbackMachine.canAiTakeover(harnessRunning = true, externallyAuthorized = false, recoverySessionId = "s1"))
        assertFalse(AutomationFallbackMachine.canAiTakeover(harnessRunning = true, externallyAuthorized = true, recoverySessionId = null))
        assertTrue(AutomationFallbackMachine.canAiTakeover(harnessRunning = true, externallyAuthorized = true, recoverySessionId = "s1"))

        // External custom degrades to pause when AI not ready
        val extPause = AutomationFallbackMachine.decideL2(policy, externalCustom = true, aiReady = false, homingAvailable = true, homingSucceeded = null, restartsUsed = 0)
        assertEquals(FallbackAction.MANUAL_PAUSE, extPause.action)
        assertTrue(extPause.degradedFromAi)

        // Failed homing must NEVER blind-continue: first tries L3 restart once, then forces manual pause
        val retryRestart = AutomationFallbackMachine.decideL2(policy, externalCustom = false, aiReady = false, homingAvailable = true, homingSucceeded = false, restartsUsed = 0)
        assertEquals(FallbackTier.L3, retryRestart.tier)
        assertEquals(FallbackAction.RESTART_APP_ONCE, retryRestart.action)
        val forcePause = AutomationFallbackMachine.decideL2(policy, externalCustom = false, aiReady = false, homingAvailable = true, homingSucceeded = false, restartsUsed = 1)
        assertEquals(FallbackAction.MANUAL_PAUSE, forcePause.action)

        // L3 crash restart cap and multi-app isolation
        assertEquals(FallbackAction.RESTART_APP_ONCE, AutomationFallbackMachine.decideL3(policy, appCrashedOrHung = true, restartsUsed = 0, isMultiApp = true).action)
        assertEquals(FallbackAction.ISOLATE_NEXT_APP, AutomationFallbackMachine.decideL3(policy, appCrashedOrHung = true, restartsUsed = 1, isMultiApp = true).action)
        assertEquals(FallbackAction.MANUAL_PAUSE, AutomationFallbackMachine.decideL3(policy, appCrashedOrHung = false, restartsUsed = 1, isMultiApp = false).action)

        // L4 fail-closed hard gates
        assertTrue(AutomationFallbackMachine.isHardGate("LOCKSCREEN"))
        assertTrue(AutomationFallbackMachine.isHardGate("EMERGENCY_STOP"))
        assertFalse(AutomationFallbackMachine.isHardGate("MAA_TIMEOUT"))
    }

    @Test fun preflightAndConflictChecksAreExplicit() {
        val conflict = detectVirtualScreenConflict(true, "com.other.app", 726, 1600, "com.target.game", forceSwitch = false)
        assertNotNull(conflict)
        assertEquals("com.other.app", conflict!!.occupyingPackage)
        assertNull(detectVirtualScreenConflict(true, "com.other.app", 726, 1600, "com.target.game", forceSwitch = true))
        assertNull(detectVirtualScreenConflict(true, "com.target.game", 1280, 720, "com.target.game", forceSwitch = false))

        val report = preflightMultiApp(
            items = listOf(
                MultiAppBatchItem("com.ok.game", "maa", "id1", "virtual_screen", 1280, 720, 4),
                MultiAppBatchItem("com.paused.app", "native", null, "main_screen", 726, 1600, 1),
                MultiAppBatchItem("com.empty.app", "native", null, "virtual_screen", 726, 1600, 0),
            ),
            masterRunning = true,
            isAllowed = { it != "com.blocked.app" },
            isPaused = { it == "com.paused.app" },
        )
        assertFalse(report.ok)
        assertTrue(report.issues.any { it.packageName == "com.paused.app" && it.code == "AUTOMATION_APP_PAUSED" })
        assertTrue(report.issues.any { it.packageName == "com.empty.app" && it.code == "AUTOMATION_NO_TASKS" })
        assertEquals(listOf("com.paused.app"), report.mainScreenPackages)
    }

    @Test fun maaCanvasElasticScalingAndSpecsPreserveOriginals() {
        assertEquals(VirtualScreenSpec(726, 1600, 320), VirtualScreenSpec.PORTRAIT)
        assertEquals(VirtualScreenSpec(1280, 580, 256), VirtualScreenSpec.LANDSCAPE)
        assertEquals(VirtualScreenSpec(1280, 720, 240), VirtualScreenSpec.LANDSCAPE_16_9)

        val session = SurfaceSession("s1", 2, 1280, 580)
        val canvas = MaaCanvas(1280, 720, session, "fit")
        val mapped = canvas.rect(JSONArray("[0,0,1280,720]"), null, emptyMap(), null)!!
        assertTrue(mapped.left >= 0 && mapped.right <= 1280 && mapped.top == 0 && mapped.bottom == 580)
        assertEquals(mapped.width.toDouble() / mapped.height, 16.0 / 9.0, 0.05)
        assertThrows(AutomationWorkflowException::class.java) { MaaCanvas(1280, 720, session, "strict") }
    }

    @Test fun pipAspectRatioClampsAndOverlayAvoidsOverlap() {
        val wide = VirtualScreenPipController.clampAspectRatio(3000, 500)
        assertEquals(239, wide.numerator)
        assertEquals(100, wide.denominator)
        val tall = VirtualScreenPipController.clampAspectRatio(500, 3000)
        assertEquals(100, tall.numerator)
        assertEquals(239, tall.denominator)
        val invalid = VirtualScreenPipController.clampAspectRatio(0, 0)
        assertEquals(16, invalid.numerator)
        assertEquals(9, invalid.denominator)

        val portrait = OverlayCoordinator.avoidanceLayout(1080, 2400, 80, 60, 16.0 / 9.0, 80, 16, 16)
        assertTrue(portrait.stackedVertically)
        assertFalse(portrait.virtualOverlay.overlaps(portrait.conversationOverlay))

        val landscape = OverlayCoordinator.avoidanceLayout(2400, 1080, 0, 48, 16.0 / 9.0, 80, 16, 16)
        assertFalse(landscape.stackedVertically)
        assertFalse(landscape.virtualOverlay.overlaps(landscape.conversationOverlay))

        assertTrue(OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.PIP).hideOverlay)
        assertTrue(OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.OVERLAY).bringBallToFront)
        assertFalse(OverlayCoordinator.transitionTo(VirtualScreenSurfaceHost.INLINE).pauseInlinePreview)
        assertEquals(OverlayBallRingState.RUNNING, OverlayCoordinator.ringForAutomationStatus("running"))
        assertEquals(OverlayBallRingState.PAUSED_OR_AI, OverlayCoordinator.ringForAutomationStatus("paused"))

        assertTrue(VirtualScreenDisplayPolicy.shouldTouchLock("running"))
        assertFalse(VirtualScreenDisplayPolicy.shouldTouchLock("paused"))
    }

    @Test fun taskLogBufferCapsAndStripsControlChars() {
        val buffer = AutomationTaskLogBuffer(3)
        repeat(5) { i -> buffer.record("task$i", "node$i", "SCAN", detail = "ok\nline") }
        val snap = buffer.snapshot()
        assertEquals(3, snap.length())
        assertEquals("task2", snap.getJSONObject(0).getString("task"))
        assertFalse(snap.getJSONObject(0).getString("detail").contains("\n"))
    }

    @Test fun maaEngineBuiltInCustomAndExternalFallbackWork() {
        val plan = MaaPlan(
            task = "t",
            entry = "A",
            nodes = mapOf(
                "A" to JSONObject("""{"recognition":{"type":"Custom","param":{"custom_recognition":"Count","custom_recognition_param":{"target":1}}},"next":["B"],"max_hit":5}"""),
                "B" to JSONObject("""{"recognition":{"type":"Custom","param":{"custom_recognition":"my_3v3_fight"}},"next":["C"]}"""),
                "C" to JSONObject("""{"action":{"type":"StopTask"}}"""),
            ),
            original = emptyMap(),
            sources = emptyMap(),
            active = emptyList(),
        )
        val events = mutableListOf<String>()
        val host = object : WorkflowExecutionHost {
            override fun prepareSurface(workflow: AutomationWorkflow) = SurfaceSession("s", 1, 1280, 720)
            override fun captureOcr(session: SurfaceSession) = io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult(true, emptyList(), 1280, 720, "fake")
            override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = A11yActionOutcome(false)
            override fun injectTap(session: SurfaceSession, x: Int, y: Int) = true
            override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = true
            override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) = true
            override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = true
            override fun pressBack(session: SurfaceSession) = true
            override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = true
            override fun sleepInterruptible(ms: Long) = true
            override fun nowMs() = 1_000L
        }
        val flow = AutomationWorkflow("w1", "t", "com.example.game", listOf(WorkflowStep("s1", "s", "do_nothing")))
        val engine = MaaPipelineEngine(
            plan = plan,
            host = host,
            control = WorkflowExecutionControl(),
            flow = flow,
            canvas = MaaCanvas(1280, 720, SurfaceSession("s", 1, 1280, 720), "fit"),
            policy = AutomationFallbackPolicy(externalStrategy = "skip").toJson(),
            report = { events += it.optString("event") },
        )
        val result = engine.run()
        assertEquals("completed", result.status)
        assertTrue(events.contains("EXTERNAL_UNSUPPORTED"))
        assertTrue(events.contains("HIT"))
    }

    @Test fun maaEngineEntersWaitingAiAndResumesAfterBoundedAction() {
        val control = WorkflowExecutionControl()
        var recoveredByAi = false
        var actionTaken = false
        val plan = MaaPlan(
            task = "t",
            entry = "Entry",
            nodes = mapOf(
                "Entry" to JSONObject("""{"timeout":100,"rate_limit":50,"next":["Goal"]}"""),
                "Goal" to JSONObject("""{"recognition":{"type":"OCR","param":{"expected":["目标出现"]}},"action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}"""),
            ),
            original = emptyMap(),
            sources = emptyMap(),
            active = emptyList(),
        )
        val host = object : WorkflowExecutionHost {
            private var clock = 0L
            override fun prepareSurface(workflow: AutomationWorkflow) = SurfaceSession("s", 1, 1280, 720)
            override fun captureOcr(session: SurfaceSession): io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult {
                val blocks = if (recoveredByAi) {
                    listOf(io.deepseekharness.mobile.virtualscreen.OcrTextBlock("目标出现", io.deepseekharness.mobile.virtualscreen.OcrRect(10, 10, 80, 40), 0.95f))
                } else emptyList()
                return io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult(true, blocks, 1280, 720, "fake")
            }
            override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = A11yActionOutcome(false)
            override fun injectTap(session: SurfaceSession, x: Int, y: Int) = true
            override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = true
            override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) = true
            override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = true
            override fun pressBack(session: SurfaceSession) = true
            override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = true
            override fun sleepInterruptible(ms: Long): Boolean {
                clock += ms
                val rec = control.recovery
                if (rec != null && !actionTaken) {
                    assertEquals("Entry", rec.stepId)
                    assertEquals(listOf("Goal"), rec.anchorIds)
                    actionTaken = true
                    rec.beginAction()
                    recoveredByAi = true
                    rec.endAction()
                }
                return true
            }
            override fun nowMs() = clock
        }
        val flow = AutomationWorkflow(
            "maa_test",
            "t",
            "com.example.game",
            listOf(WorkflowStep("s1", "s", "do_nothing")),
            harnessCallable = true,
            aiRecoveryMode = "auto",
            aiMaxSteps = 2,
        )
        val engine = MaaPipelineEngine(
            plan = plan,
            host = host,
            control = control,
            flow = flow,
            canvas = MaaCanvas(1280, 720, SurfaceSession("s", 1, 1280, 720), "fit"),
            policy = AutomationFallbackPolicy(retries = 0, failureStrategy = "ai", harnessCallable = true).toJson(),
            aiReady = { true },
        )
        val result = engine.run()
        assertTrue(actionTaken)
        assertEquals("completed", result.status)
        assertNull(control.recovery)
    }
}
