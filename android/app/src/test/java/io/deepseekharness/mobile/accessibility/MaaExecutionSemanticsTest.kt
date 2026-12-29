package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult
import io.deepseekharness.mobile.virtualscreen.OcrRect
import io.deepseekharness.mobile.virtualscreen.OcrTextBlock
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MaaExecutionSemanticsTest {
    private val session = SurfaceSession("s1", 57, 1280, 720)
    private val flow = AutomationWorkflow("w", "t", "com.example.app", listOf(WorkflowStep("s", "s", "do_nothing")))
    private val emptyOcr = OcrRecognitionResult(false, emptyList(), 1280, 720, "test")

    private class FakeHost(
        private var frame: WorkflowPixels? = null,
        private val tapOk: (Int) -> Boolean = { true },
        private val frameAfterTap: ((Int) -> WorkflowPixels?)? = null,
        private val ocrBlocks: List<OcrTextBlock> = emptyList(),
    ) : WorkflowExecutionHost {
        var clock = 0L
        var samples = 0
        var taps = 0
        override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession = error("unused")
        override fun captureOcr(session: SurfaceSession) = OcrRecognitionResult(false, emptyList(), 1280, 720, "test")
        override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) = A11yActionOutcome(false)
        override fun injectTap(session: SurfaceSession, x: Int, y: Int): Boolean {
            val count = taps
            taps++
            val ok = tapOk(count)
            val next = if (ok) frameAfterTap?.invoke(count) else null
            if (next != null) frame = next
            return ok
        }
        override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = true
        override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) = true
        override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = true
        override fun pressBack(session: SurfaceSession) = true
        override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = true
        override fun sleepInterruptible(ms: Long): Boolean { clock += ms; return true }
        override fun nowMs() = clock
        override fun sample(session: SurfaceSession, timeoutMs: Long): WorkflowSample {
            samples++
            clock += 5
            val pixels = frame
            return object : WorkflowSample {
                override val ocr: OcrRecognitionResult = OcrRecognitionResult(true, ocrBlocks, 1280, 720, "test")
                override val pixels: WorkflowPixels? = pixels
                override fun ocrIn(area: OcrRect): OcrRecognitionResult =
                    OcrRecognitionResult(true, ocrBlocks.filter { area.contains(it.bounds.centerX, it.bounds.centerY) }, 1280, 720, "test")
            }
        }
    }

    private fun flat(color: Int = 0xFF222222.toInt()) =
        WorkflowPixels(32, 32, IntArray(32 * 32) { color })

    private fun plan(entry: String, vararg nodes: Pair<String, String>): MaaPlan {
        val map = linkedMapOf<String, JSONObject>()
        nodes.forEach { (id, json) -> map[id] = JSONObject(json) }
        return MaaPlan("t", entry, map, map, emptyMap(), emptyList())
    }

    private fun run(
        plan: MaaPlan,
        host: WorkflowExecutionHost,
        policy: JSONObject = JSONObject(),
        watchdog: () -> Boolean = { false },
        events: MutableList<JSONObject> = mutableListOf(),
        limit: Int = 4000,
    ): WorkflowExecutionResult {
        var count = 0
        return MaaPipelineEngine(
            plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"), policy,
            watchdog = watchdog,
            report = {
                events += it
                check(++count < limit) { "执行事件超过 $limit 条仍未结束：${events.takeLast(4)}" }
            },
        ).run()
    }

    @Test fun repeatedTwoNodeCycleFailsInsteadOfLooping() {
        val host = FakeHost(flat())
        val plan = plan(
            "Entry",
            "Entry" to """{"next":["A"],"pre_delay":0,"post_delay":0}""",
            "A" to """{"action":{"type":"Click","param":{"target":[10,10,1,1]}},"next":["B"],"pre_delay":0,"post_delay":0}""",
            "B" to """{"next":["A"],"pre_delay":0,"post_delay":0}""",
        )
        val events = mutableListOf<JSONObject>()
        val result = run(plan, host, events = events)
        assertEquals("failed", result.status)
        assertEquals("MAA_LOOP_DETECTED", result.errorCode)
        assertTrue(result.errorMessage.orEmpty().contains("A"))
        assertTrue("循环应在少量点击内被截断，实际 ${host.taps}", host.taps in 2..5)
        assertTrue(events.any { it.optString("event") == "LOOP_DETECTED" })
    }

    @Test fun repeatedThreeNodeCycleAlsoFails() {
        val host = FakeHost(flat())
        val plan = plan(
            "Entry",
            "Entry" to """{"next":["A"],"pre_delay":0,"post_delay":0}""",
            "A" to """{"action":{"type":"Click","param":{"target":[10,10,1,1]}},"next":["B"],"pre_delay":0,"post_delay":0}""",
            "B" to """{"next":["C"],"pre_delay":0,"post_delay":0}""",
            "C" to """{"next":["A"],"pre_delay":0,"post_delay":0}""",
        )
        val result = run(plan, host)
        assertEquals("failed", result.status)
        assertEquals("MAA_LOOP_DETECTED", result.errorCode)
        assertTrue(host.taps in 2..5)
    }

    @Test fun errorTerminalReturnsFailedWithFocusMessage() {
        val host = FakeHost(flat())
        val plan = plan(
            "Entry",
            "Entry" to """{"next":["Error"],"pre_delay":0,"post_delay":0}""",
            "Error" to """{"focus":"任务出错：示例❌","pre_delay":0,"post_delay":0}""",
        )
        val result = run(plan, host)
        assertEquals("failed", result.status)
        assertEquals("MAA_TASK_ERROR", result.errorCode)
        assertTrue(result.errorMessage.orEmpty().contains("任务出错：示例"))
    }

    @Test fun nestedErrorLeafReturnsToJumpBackParentAndTaskCanFinish() {
        val host = FakeHost(flat(), tapOk = { false })
        val plan = plan(
            "Entry",
            "Entry" to """{"next":["[JumpBack]Child","Done"],"pre_delay":0,"post_delay":0}""",
            "Child" to """{"max_hit":1,"action":{"type":"Click","param":{"target":[10,10,1,1]}},"on_error":["Error"],"pre_delay":0,"post_delay":0}""",
            "Error" to """{"focus":"任务出错：示例❌","pre_delay":0,"post_delay":0}""",
            "Done" to """{"action":{"type":"StopTask"},"focus":"任务完成：父任务✅","pre_delay":0,"post_delay":0}""",
        )
        val events = mutableListOf<JSONObject>()
        val result = run(plan, host, events = events)
        assertEquals("completed", result.status)
        assertTrue(events.any { it.optString("event") == "ACTION_FAILED" })
    }

    @Test fun recognitionBoxOfAndChildIsAvailableToFollowingRoiReference() {
        val blocks = listOf(
            OcrTextBlock("甲", OcrRect(100, 100, 180, 140), 0.95f),
            OcrTextBlock("乙", OcrRect(110, 110, 170, 130), 0.95f),
        )
        val plan = plan(
            "Entry",
            "Entry" to """{"next":["Check"],"timeout":80,"rate_limit":10,"pre_delay":0,"post_delay":0}""",
            "Check" to """{"recognition":{"type":"And","param":{"all_of":["First","Second"]}},"action":{"type":"StopTask"},"focus":"任务完成：示例✅","pre_delay":0,"post_delay":0}""",
            "First" to """{"recognition":{"type":"OCR","param":{"expected":["甲"]}},"pre_delay":0,"post_delay":0}""",
            "Second" to """{"recognition":{"type":"OCR","param":{"expected":["乙"],"roi":"First"}},"pre_delay":0,"post_delay":0}""",
        )
        val result = run(plan, FakeHost(flat(), ocrBlocks = blocks), JSONObject("""{"retries":0,"failure":"stop"}"""))
        assertEquals("completed", result.status)
    }

    @Test fun ocrDefaultThresholdRejectsLowConfidenceMatchesAndHonorsExplicitThreshold() {
        val low = listOf(OcrTextBlock("甲", OcrRect(100, 100, 180, 140), 0.2f))
        fun target(extra: String = "") = plan(
            "Entry",
            "Entry" to """{"next":["Target"],"timeout":80,"rate_limit":10,"pre_delay":0,"post_delay":0}""",
            "Target" to """{"recognition":{"type":"OCR","param":{"expected":["甲"]$extra}},"action":{"type":"StopTask"},"focus":"任务完成：示例✅","pre_delay":0,"post_delay":0}""",
        )
        val rejected = run(target(), FakeHost(flat(), ocrBlocks = low), JSONObject("""{"retries":0,"failure":"stop"}"""))
        assertEquals("failed", rejected.status)

        val accepted = run(
            target(""","threshold":0.1"""),
            FakeHost(flat(), ocrBlocks = low),
            JSONObject("""{"retries":0,"failure":"stop"}"""),
        )
        assertEquals("completed", accepted.status)
    }

    @Test fun nextListWithoutEnabledCandidatesEntersErrorWithoutWaitingForTimeout() {
        val host = FakeHost(flat())
        val plan = plan(
            "Entry",
            "Entry" to """{"next":["Disabled"],"timeout":10000,"rate_limit":100,"pre_delay":0,"post_delay":0}""",
            "Disabled" to """{"enabled":false,"action":{"type":"StopTask"},"focus":"任务完成：示例✅"}""",
        )
        val result = run(plan, host, JSONObject("""{"retries":0,"failure":"stop"}"""))
        assertEquals("failed", result.status)
        assertTrue("没有可用候选节点时应立即报错，实际耗时 ${host.clock}ms", host.clock < 1000)
    }

    @Test fun repeatContinuesAfterIntermediateActionFailure() {
        val host = FakeHost(flat(), tapOk = { it != 0 })
        val plan = plan(
            "Tap",
            "Tap" to """{"action":{"type":"Click","param":{"target":[10,10,1,1]}},"repeat":2,"repeat_delay":0,"focus":"任务完成：示例✅","pre_delay":0,"post_delay":0}""",
        )
        val result = run(plan, host, JSONObject("""{"retries":0,"failure":"stop"}"""))
        assertEquals("completed", result.status)
        assertEquals(2, host.taps)
    }

    @Test fun engineReuseStartsWithFreshHitAndLoopState() {
        val host = FakeHost(flat())
        val plan = plan(
            "Tap",
            "Tap" to """{"max_hit":1,"action":{"type":"Click","param":{"target":[10,10,1,1]}},"focus":"任务完成：示例✅","pre_delay":0,"post_delay":0,"timeout":80,"rate_limit":10}""",
        )
        val engine = MaaPipelineEngine(
            plan, host, WorkflowExecutionControl(), flow, MaaCanvas(1280, 720, session, "fit"),
            JSONObject("""{"retries":0,"failure":"stop"}"""),
        )
        val first = engine.run()
        val second = engine.run()
        assertEquals("completed", first.status)
        assertEquals("completed", second.status)
        assertEquals(2, host.taps)
    }

    @Test fun skipWarningAndUnverifiedTerminalsAreDistinct() {
        val skipHost = FakeHost(flat())
        val skipPlan = plan(
            "Entry",
            "Entry" to """{"next":["Skip"],"pre_delay":0,"post_delay":0}""",
            "Skip" to """{"focus":"非周末，跳过此任务","action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}""",
        )
        val skip = run(skipPlan, skipHost)
        assertEquals("skipped", skip.status)
        assertEquals("MAA_TASK_SKIPPED", skip.errorCode)

        val warningPlan = plan(
            "Entry",
            "Entry" to """{"next":["Warn"],"pre_delay":0,"post_delay":0}""",
            "Warn" to """{"focus":"任务停止：金币不足⚠️","action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}""",
        )
        val warning = run(warningPlan, FakeHost(flat()))
        assertEquals("unverified", warning.status)
        assertEquals("MAA_TASK_UNVERIFIED", warning.errorCode)

        val deadPlan = plan(
            "Entry",
            "Entry" to """{"next":["Dead"],"pre_delay":0,"post_delay":0}""",
            "Dead" to """{"pre_delay":0,"post_delay":0}""",
        )
        val dead = run(deadPlan, FakeHost(flat()))
        assertEquals("unverified", dead.status)
        assertEquals("MAA_UNVERIFIED_END", dead.errorCode)
    }

    @Test fun explicitSuccessMarkerAndPlainStopTaskStayCompleted() {
        val successPlan = plan(
            "Entry",
            "Entry" to """{"next":["Done"],"pre_delay":0,"post_delay":0}""",
            "Done" to """{"focus":"任务完成：示例✅","pre_delay":0,"post_delay":0}""",
        )
        assertEquals("completed", run(successPlan, FakeHost(flat())).status)

        val stopPlan = plan(
            "Entry",
            "Entry" to """{"action":{"type":"StopTask"},"pre_delay":0,"post_delay":0}""",
        )
        assertEquals("completed", run(stopPlan, FakeHost(flat())).status)
    }

    @Test fun completionNamedLeafNodesCountAsCompletedButUnfinishedDoesNot() {
        val finishedPlan = plan(
            "Entry",
            "Entry" to """{"next":["领取奖励结束"],"pre_delay":0,"post_delay":0}""",
            "领取奖励结束" to """{"pre_delay":0,"post_delay":0}""",
        )
        assertEquals("completed", run(finishedPlan, FakeHost(flat())).status)

        val unfinishedPlan = plan(
            "Entry",
            "Entry" to """{"next":["镜界百器任务未完成"],"pre_delay":0,"post_delay":0}""",
            "镜界百器任务未完成" to """{"pre_delay":0,"post_delay":0}""",
        )
        assertEquals("unverified", run(unfinishedPlan, FakeHost(flat())).status)
    }

    @Test fun policyRetriesShareNodeTimeoutBudgetAndReportWaitProgress() {
        val host = FakeHost(flat())
        val plan = plan(
            "Wait",
            "Wait" to """{"timeout":3000,"rate_limit":100,"next":["Never"],"pre_delay":0,"post_delay":0}""",
            "Never" to """{"recognition":{"type":"OCR","param":{"expected":["不存在"]}}}""",
        )
        val events = mutableListOf<JSONObject>()
        val result = run(plan, host, JSONObject("""{"retries":2,"failure":"stop"}"""), events = events)
        assertEquals("failed", result.status)
        assertEquals("MAA_TIMEOUT", result.errorCode)
        assertTrue("节点 timeout 不应被 retries 放大，实际等待 ${host.clock}", host.clock in 3000..3600)
        val retries = events.filter { it.optString("event") == "RETRY" }
        assertEquals(2, retries.size)
        assertEquals(listOf(1, 2), retries.map { it.optInt("waitAttempt") })
        assertTrue(retries.all { it.optInt("waitAttempts") == 3 && it.optInt("waitTimeoutMs") == 3000 })
        val waits = events.filter { it.optString("event") == "WAIT" }
        assertTrue(waits.isNotEmpty())
        assertTrue(waits.any { it.has("waitRemainingMs") && it.has("waitElapsedMs") })
    }

    @Test fun watchdogRescanRunsOnceWhenEnabledAndIsVisibleInTelemetry() {
        val host = FakeHost(flat())
        val plan = plan(
            "Wait",
            "Wait" to """{"timeout":100,"rate_limit":50,"next":["Never"],"pre_delay":0,"post_delay":0}""",
            "Never" to """{"recognition":{"type":"OCR","param":{"expected":["不存在"]}}}""",
        )
        var called = 0
        val events = mutableListOf<JSONObject>()
        val result = run(
            plan,
            host,
            JSONObject("""{"retries":0,"failure":"stop","watchdogEnabled":true}"""),
            watchdog = { called++; true },
            events = events,
        )
        assertEquals("failed", result.status)
        assertEquals(1, called)
        assertTrue(events.any { it.optString("event") == "WATCHDOG_RESCAN" })
    }
}
