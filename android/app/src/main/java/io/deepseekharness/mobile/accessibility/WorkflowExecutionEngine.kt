package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult
import io.deepseekharness.mobile.virtualscreen.WorkflowOcrMatcher
import kotlin.math.roundToInt

data class SurfaceSession(val sessionId: String, val displayId: Int, val width: Int, val height: Int)
data class A11yActionOutcome(val ok: Boolean, val matchedText: String? = null, val x: Int? = null, val y: Int? = null)

interface WorkflowExecutionHost {
    fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession
    fun captureOcr(session: SurfaceSession): OcrRecognitionResult
    fun captureOcr(session: SurfaceSession, timeoutMs: Long): OcrRecognitionResult = captureOcr(session)
    fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String): A11yActionOutcome
    fun injectTap(session: SurfaceSession, x: Int, y: Int): Boolean
    fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int): Boolean
    fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int): Boolean
    fun injectText(session: SurfaceSession, text: String, submit: Boolean): Boolean
    fun pressBack(session: SurfaceSession): Boolean
    fun launchApp(session: SurfaceSession, packageName: String, componentName: String?): Boolean
    fun sleepInterruptible(ms: Long): Boolean
    fun nowMs(): Long
    fun liveSurface(session: SurfaceSession): SurfaceSession = session
}

data class WorkflowStepOutcome(
    val stepIndex: Int, val stepId: String, val status: String, val matchedBy: String? = null,
    val matchedText: String? = null, val resolvedX: Int? = null, val resolvedY: Int? = null, val errorCode: String? = null,
)

data class WorkflowExecutionResult(val status: String, val errorCode: String? = null, val errorMessage: String? = null)

class WorkflowExecutionControl {
    private val monitor = java.lang.Object()
    @Volatile var paused = false
        private set
    @Volatile var cancelled = false
        private set

    fun pause() = synchronized(monitor) { if (!cancelled) paused = true }
    fun resume() = synchronized(monitor) { paused = false; monitor.notifyAll() }
    fun stop() = synchronized(monitor) { cancelled = true; paused = false; monitor.notifyAll() }

    internal fun checkpoint() = synchronized(monitor) {
        while (paused && !cancelled) monitor.wait()
        if (cancelled) throw WorkflowCancelled()
    }
}

private class WorkflowCancelled : RuntimeException()

class WorkflowExecutionEngine(private val host: WorkflowExecutionHost) {
    private data class Attempt(
        val matchedBy: String? = null, val text: String? = null, val x: Int? = null, val y: Int? = null,
        val error: String? = null, val performed: Boolean = false,
    )

    fun run(
        workflow: AutomationWorkflow, control: WorkflowExecutionControl = WorkflowExecutionControl(), startFromStepIndex: Int = 0,
        onStep: (WorkflowStepOutcome) -> Unit = {},
    ): WorkflowExecutionResult {
        return try {
            val validated = workflow.validated()
            if (!validated.enabled || startFromStepIndex !in validated.steps.indices) workflowInvalid("运行起点或启用状态")
            control.checkpoint()
            val session = host.prepareSurface(validated)
            for (index in startFromStepIndex until validated.steps.size) {
                control.checkpoint()
                val step = validated.steps[index]
                if (!step.enabled) {
                    onStep(WorkflowStepOutcome(index, step.id, "skipped"))
                    continue
                }
                onStep(WorkflowStepOutcome(index, step.id, "running"))
                sleep(step.waitBeforeMs.toLong(), control)
                var outcome = Attempt(error = ACTION_FAILED)
                for (retry in 0..step.retries) {
                    control.checkpoint()
                    outcome = execute(host.liveSurface(session), validated, step, control)
                    if (outcome.error == null) {
                        sleep(step.settleAfterMs.toLong(), control)
                        val expected = step.expectOcrText
                        if (!expected.isNullOrEmpty() && poll(session, step.timeoutMs, control) {
                                WorkflowOcrMatcher.matchesExpectation(expected, step.expectOcrMatchMode, it)
                            } == null) outcome = outcome.copy(error = EXPECTATION_TIMEOUT, performed = true)
                    }
                    if (outcome.error == null || outcome.performed) break
                    if (retry < step.retries) sleep(350, control)
                }
                val error = outcome.error
                val skip = error != null && (step.onFailure == "skip" || step.optional && error == TARGET_TIMEOUT)
                if (error != null && !skip && step.onFailure == "pause") control.pause()
                onStep(WorkflowStepOutcome(index, step.id, when {
                    error == null -> "completed"
                    skip -> "skipped"
                    step.onFailure == "pause" -> "paused"
                    else -> "failed"
                }, outcome.matchedBy, outcome.text, outcome.x, outcome.y, error))
                if (error != null && !skip) {
                    if (step.onFailure == "pause") control.checkpoint()
                    else return WorkflowExecutionResult("failed", error, errorMessage(error))
                }
            }
            control.checkpoint()
            WorkflowExecutionResult("completed")
        } catch (_: WorkflowCancelled) {
            WorkflowExecutionResult("cancelled")
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            WorkflowExecutionResult("cancelled")
        } catch (failure: AutomationWorkflowException) {
            WorkflowExecutionResult("failed", failure.code, failure.message)
        } catch (_: Exception) {
            WorkflowExecutionResult("failed", ACTION_FAILED, errorMessage(ACTION_FAILED))
        }
    }

    private fun execute(session: SurfaceSession, workflow: AutomationWorkflow, step: WorkflowStep, control: WorkflowExecutionControl): Attempt {
        when (step.action) {
            "back" -> return direct(host.pressBack(session))
            "launch" -> return direct(host.launchApp(session, workflow.packageName, workflow.componentName))
            "wait" -> return direct(true)
            "ocr_assert" -> return ocr(session, step, control) ?: Attempt(error = TARGET_TIMEOUT)
            "swipe" -> {
                if (step.ocrTarget != null && step.locateMode in setOf("ocr_only", "ocr_first", "a11y_first")) {
                    if (ocr(session, step, control) == null) return Attempt(error = TARGET_TIMEOUT)
                }
                return swipe(host.liveSurface(session), checkNotNull(step.coordinates))
            }
        }
        val hasTarget = step.ocrTarget != null || step.selector != null || step.coordinates != null
        if (step.action == "set_text" && !hasTarget) {
            return direct(host.injectText(session, checkNotNull(step.textInput), step.submitInput)).copy(performed = true)
        }
        val modes = when (step.locateMode) {
            "ocr_first" -> listOf("ocr", "a11y", "coordinate")
            "a11y_first" -> listOf("a11y", "ocr", "coordinate")
            "ocr_only" -> listOf("ocr")
            "a11y_only" -> listOf("a11y")
            else -> listOf("coordinate")
        }
        var last = Attempt(error = TARGET_TIMEOUT)
        for (mode in modes) {
            control.checkpoint()
            val live = host.liveSurface(session)
            val found = when (mode) {
                "ocr" -> ocr(live, step, control)
                "a11y" -> step.selector?.let {
                    val match = host.performA11yAction(live, it, if (step.action == "long_press") "long_press" else "tap")
                    if (match.ok) Attempt(mode, match.matchedText, match.x, match.y, performed = true) else null
                }
                else -> step.coordinates?.let { point(it, live, end = false) }?.let { Attempt(mode, x = it.first, y = it.second) }
            } ?: continue
            control.checkpoint()
            val clicked = found.performed || if (step.action == "long_press") {
                host.injectLongPress(session, checkNotNull(found.x), checkNotNull(found.y), step.coordinates?.durationMs ?: 600)
            } else host.injectTap(session, checkNotNull(found.x), checkNotNull(found.y))
            if (!clicked) {
                last = found.copy(error = ACTION_FAILED)
                continue
            }
            if (step.action != "set_text") return found.copy(performed = true)
            sleep(200, control)
            return found.copy(performed = true, error = ACTION_FAILED.takeUnless {
                host.injectText(session, checkNotNull(step.textInput), step.submitInput)
            })
        }
        return last
    }

    private fun ocr(session: SurfaceSession, step: WorkflowStep, control: WorkflowExecutionControl): Attempt? {
        val target = step.ocrTarget ?: return null
        return poll(session, step.timeoutMs, control) { WorkflowOcrMatcher.locateTarget(target, it) }
            ?.let { Attempt("ocr", it.block.text.take(200), it.resolvedX, it.resolvedY) }
    }

    private fun <T : Any> poll(session: SurfaceSession, timeoutMs: Int, control: WorkflowExecutionControl,
                                match: (OcrRecognitionResult) -> T?): T? {
        val deadline = host.nowMs() + timeoutMs
        do {
            control.checkpoint()
            val capture = host.captureOcr(host.liveSurface(session), (deadline - host.nowMs()).coerceAtLeast(1))
            control.checkpoint()
            if (host.nowMs() > deadline || !capture.ok && capture.error != "AUTOMATION_WORKFLOW_FRAME_PENDING") return null
            if (capture.ok) match(capture)?.let { return it }
            val remaining = deadline - host.nowMs()
            if (remaining <= 0) return null
            sleep(minOf(remaining, 350), control)
        } while (host.nowMs() < deadline)
        return null
    }

    private fun swipe(session: SurfaceSession, coordinates: WorkflowCoordinates): Attempt {
        val direction = coordinates.direction
        val start = point(coordinates, session, end = false) ?: (session.width / 2 to session.height / 2)
        val end = point(coordinates, session, end = true) ?: when (direction) {
            "up" -> start.first to session.height / 5
            "down" -> start.first to session.height * 4 / 5
            "left" -> session.width / 5 to start.second
            "right" -> session.width * 4 / 5 to start.second
            else -> return Attempt(error = TARGET_TIMEOUT)
        }
        if (session.width <= 0 || session.height <= 0) return Attempt(error = ACTION_FAILED)
        val ok = host.injectSwipe(session, start.first, start.second, end.first, end.second, coordinates.durationMs ?: 400)
        return Attempt("coordinate", x = start.first, y = start.second, error = ACTION_FAILED.takeUnless { ok }, performed = ok)
    }

    private fun point(coordinates: WorkflowCoordinates, session: SurfaceSession, end: Boolean): Pair<Int, Int>? {
        if (session.width <= 0 || session.height <= 0) return null
        val relativeX = if (end) coordinates.normEndX else coordinates.normX
        val relativeY = if (end) coordinates.normEndY else coordinates.normY
        val x = relativeX?.let { (it * session.width).roundToInt() } ?: (if (end) coordinates.endX else coordinates.x) ?: return null
        val y = relativeY?.let { (it * session.height).roundToInt() } ?: (if (end) coordinates.endY else coordinates.y) ?: return null
        return x.coerceIn(0, session.width - 1) to y.coerceIn(0, session.height - 1)
    }

    private fun direct(ok: Boolean) = Attempt("direct", error = ACTION_FAILED.takeUnless { ok }, performed = ok)

    private fun sleep(ms: Long, control: WorkflowExecutionControl) {
        control.checkpoint()
        if (ms > 0 && !host.sleepInterruptible(ms)) throw WorkflowCancelled()
        control.checkpoint()
    }

    private companion object {
        const val ACTION_FAILED = "AUTOMATION_WORKFLOW_ACTION_FAILED"
        const val TARGET_TIMEOUT = "AUTOMATION_WORKFLOW_TARGET_TIMEOUT"
        const val EXPECTATION_TIMEOUT = "AUTOMATION_WORKFLOW_EXPECTATION_TIMEOUT"
        fun errorMessage(code: String) = when (code) {
            TARGET_TIMEOUT -> "等待工作流目标超时"
            EXPECTATION_TIMEOUT -> "等待步骤完成标记超时"
            else -> "工作流动作执行失败"
        }
    }
}
