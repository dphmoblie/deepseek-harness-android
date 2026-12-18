package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult
import io.deepseekharness.mobile.virtualscreen.OcrRect
import io.deepseekharness.mobile.virtualscreen.OcrTextBlock
import io.deepseekharness.mobile.virtualscreen.WorkflowOcrTarget
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class AutomationWorkflowRunnerTest {
    private val target = OcrTextBlock("签到", OcrRect(20, 40, 60, 60))
    private fun workflow(vararg steps: WorkflowStep) = AutomationWorkflow("sample", "测试", "com.example.target", steps.toList())
    private fun tap(id: String = "tap") = WorkflowStep(id, "点击", "tap", "ocr_first", timeoutMs = 500, retries = 0, settleAfterMs = 0)

    @Test fun waitsForLiveOcrThenChecksExpectedTextWithoutRepeatingClick() {
        val host = Host()
        host.frames.addAll(listOf(emptyList(), listOf(target), emptyList(), listOf(target.copy(text = "签到完成"))))
        val outcomes = mutableListOf<WorkflowStepOutcome>()
        val workflow = workflow(tap().copy(ocrTarget = WorkflowOcrTarget("签到", "exact", offsetXRatio = -.1),
            expectOcrText = "签到.*", expectOcrMatchMode = "regex", settleAfterMs = 200))
        val result = WorkflowExecutionEngine(host).run(workflow, onStep = outcomes::add)
        assertEquals("completed", result.status)
        assertEquals(workflow, host.prepared)
        assertTrue(host.prepared!!.autoLoadOnStart)
        assertEquals(listOf(350L, 200L, 350L), host.delays)
        assertEquals(listOf("tap:20,50"), host.actions)
        assertEquals("ocr", outcomes.last().matchedBy)
    }

    @Test fun usesA11yThenScaledCoordinateAndNeverBlindlyClicksInOcrOnly() {
        val host = Host().apply { a11y = true }
        val selected = tap().copy(ocrTarget = WorkflowOcrTarget("不存在"), selector = WorkflowNodeSelector(text = "备用"),
            coordinates = WorkflowCoordinates(normX = .8, normY = .9))
        val outcomes = mutableListOf<WorkflowStepOutcome>()
        assertEquals("completed", WorkflowExecutionEngine(host).run(workflow(selected), onStep = outcomes::add).status)
        assertEquals("a11y", outcomes.last().matchedBy)
        host.a11y = false
        assertEquals("completed", WorkflowExecutionEngine(host).run(workflow(selected.copy(locateMode = "a11y_first")), onStep = outcomes::add).status)
        assertEquals("coordinate", outcomes.last().matchedBy)
        assertEquals("tap:160,270", host.actions.last())
        val length = host.actions.size
        val optional = selected.copy(locateMode = "ocr_only", optional = true)
        assertEquals("completed", WorkflowExecutionEngine(host).run(workflow(optional), onStep = outcomes::add).status)
        assertEquals("skipped", outcomes.last().status)
        assertEquals(length, host.actions.size)
        assertEquals("failed", WorkflowExecutionEngine(host).run(workflow(optional.copy(optional = false))).status)
        assertEquals(length, host.actions.size)
    }

    @Test fun focusesInputAndDoesNotReplayPerformedInputAfterExpectationTimeout() {
        val host = Host()
        val input = tap().copy(action = "set_text", textInput = "关键词", submitInput = true, retries = 3,
            locateMode = "coordinate", coordinates = WorkflowCoordinates(x = 25, y = 30), expectOcrText = "完成")
        val result = WorkflowExecutionEngine(host).run(workflow(input))
        assertEquals("AUTOMATION_WORKFLOW_EXPECTATION_TIMEOUT", result.errorCode)
        assertEquals(listOf("tap:25,30", "text:关键词:true"), host.actions)
        assertEquals(200L, host.delays.first())
    }

    @Test fun pauseWaitsForResumeAndCancelWakesPausedWorkflow() {
        for (cancel in listOf(false, true)) {
            val host = Host()
            val control = WorkflowExecutionControl()
            val paused = CountDownLatch(1)
            val completed = java.util.concurrent.CompletableFuture<WorkflowExecutionResult>()
            val missing = tap().copy(locateMode = "ocr_only", ocrTarget = WorkflowOcrTarget("缺失"), onFailure = "pause")
            val next = WorkflowStep("next", "返回", "back", settleAfterMs = 0)
            val worker = Thread {
                completed.complete(WorkflowExecutionEngine(host).run(workflow(missing, next), control) {
                    if (it.status == "paused") paused.countDown()
                })
            }.apply { isDaemon = true; start() }
            try {
                assertTrue(paused.await(2, TimeUnit.SECONDS))
                assertTrue(control.paused)
                assertFalse(completed.isDone)
                if (cancel) control.stop() else control.resume()
                assertEquals(if (cancel) "cancelled" else "completed", completed.get(2, TimeUnit.SECONDS).status)
                assertEquals(if (cancel) emptyList<String>() else listOf("back"), host.actions)
            } finally {
                control.stop()
                worker.join(1000)
            }
        }
    }

    @Test fun respectsStartingIndexDisabledStepsAndDirectionSwipes() {
        val host = Host()
        val back = WorkflowStep("back", "返回", "back")
        val swipe = WorkflowStep("swipe", "左滑", "swipe", coordinates = WorkflowCoordinates(direction = "left"))
        val disabled = WorkflowStep("disabled", "返回", "back", enabled = false)
        val outcomes = mutableListOf<WorkflowStepOutcome>()
        val result = WorkflowExecutionEngine(host).run(workflow(back, disabled, swipe), startFromStepIndex = 1, onStep = outcomes::add)
        assertEquals("completed", result.status)
        assertEquals(1, outcomes.first().stepIndex)
        assertEquals("skipped", outcomes.first().status)
        assertEquals(listOf("swipe:100,150,40,150"), host.actions)
    }

    private class Host : WorkflowExecutionHost {
        val frames = ArrayDeque<List<OcrTextBlock>>()
        val actions = mutableListOf<String>()
        val delays = mutableListOf<Long>()
        var prepared: AutomationWorkflow? = null
        var a11y = false
        private var clock = 0L
        override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession {
            prepared = workflow
            return SurfaceSession("test", 4, 100, 150)
        }
        override fun liveSurface(session: SurfaceSession) = session.copy(width = 200, height = 300)
        override fun captureOcr(session: SurfaceSession) =
            OcrRecognitionResult(true, frames.removeFirstOrNull().orEmpty(), session.width, session.height, "测试")
        override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String) =
            A11yActionOutcome(a11y, selector.text)
        override fun injectTap(session: SurfaceSession, x: Int, y: Int) = actions.add("tap:$x,$y")
        override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) = actions.add("long:$x,$y")
        override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) =
            actions.add("swipe:$startX,$startY,$endX,$endY")
        override fun injectText(session: SurfaceSession, text: String, submit: Boolean) = actions.add("text:$text:$submit")
        override fun pressBack(session: SurfaceSession) = actions.add("back")
        override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?) = actions.add("launch")
        override fun sleepInterruptible(ms: Long): Boolean { clock += ms; return delays.add(ms) }
        override fun nowMs() = clock
    }
}
