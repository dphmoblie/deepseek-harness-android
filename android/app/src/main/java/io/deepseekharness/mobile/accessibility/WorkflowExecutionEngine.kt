package io.deepseekharness.mobile.accessibility

import io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult
import io.deepseekharness.mobile.virtualscreen.OcrRect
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
    fun sample(session: SurfaceSession, timeoutMs: Long): WorkflowSample = object : WorkflowSample {
        override val ocr by lazy { captureOcr(session, timeoutMs) }
    }
    fun template(name: String): WorkflowPixels? = null
}

/** 每次分支扫描共享同一帧，按需识别；探测无障碍条件时不能发送动作。 */
interface WorkflowSample : AutoCloseable {
    val ocr: OcrRecognitionResult
    fun ocrIn(area: OcrRect): OcrRecognitionResult = ocr
    fun outlinedOcrIn(area: OcrRect): OcrRecognitionResult? = null
    val pixels: WorkflowPixels? get() = null
    fun probe(selector: WorkflowNodeSelector): A11yActionOutcome? = null
    override fun close() = Unit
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

    @Volatile private var skipping = false
    private var preparingQueue = false
    internal fun <T> prepareQueue(action: () -> T): T {
        preparingQueue = true
        return try { action() } finally { preparingQueue = false }
    }
    internal fun skip() = synchronized(monitor) { skipping = true; paused = false; monitor.notifyAll() }
    internal fun consumeSkip() = synchronized(monitor) { skipping.also { skipping = false } }
    internal var onRecovered: ((String) -> Unit)? = null
    @Volatile var recovery: WorkflowRecovery? = null
        private set
    internal fun waitForAi(stepId: String, anchors: List<String>, workflow: AutomationWorkflow) = synchronized(monitor) {
        if (cancelled) throw WorkflowCancelled()
        if (workflow.aiRecoveryMode == "manual") paused = true
        WorkflowRecovery(stepId, anchors, workflow.aiMaxSteps, workflow.aiRecoveryMode).also { recovery = it }
    }
    internal fun finishRecovery() = synchronized(monitor) { recovery = null }

    fun pause() = synchronized(monitor) { if (!cancelled) paused = true }
    fun resume() = synchronized(monitor) { paused = false; monitor.notifyAll() }
    fun stop() = synchronized(monitor) { cancelled = true; paused = false; monitor.notifyAll() }

    internal fun checkpoint() = synchronized(monitor) {
        while (paused && !cancelled && !skipping) monitor.wait()
        if (cancelled || skipping && !preparingQueue) throw WorkflowCancelled()
    }
}

class WorkflowRecovery(val stepId: String, val anchorIds: List<String>, val limit: Int, val mode: String) {
    val id = java.util.UUID.randomUUID().toString()
    @Volatile var used = 0
        private set
    private var busy = false
    private var needsScan = false
    private var finished = false

    @Synchronized fun beginAction() {
        if (finished || busy || needsScan || used >= limit) {
            throw AutomationWorkflowException("AUTOMATION_RECOVERY_LIMIT", "接手动作未获准、正在复核或已达到限步")
        }
        busy = true
        used++
    }
    @Synchronized fun endAction() { busy = false; needsScan = true }
    @Synchronized fun beginScan(): Int? = used.takeUnless { busy || finished }
    @Synchronized fun completeScan(generation: Int, matched: Boolean): Boolean {
        if (busy || generation != used || finished) return false
        needsScan = false
        finished = matched
        return matched
    }
}

internal class WorkflowCancelled : RuntimeException()

class WorkflowExecutionEngine(
    private val host: WorkflowExecutionHost, private val prepared: SurfaceSession? = null,
    private val watchdogs: List<AutomationWorkflow> = emptyList(),
) {
    private var lastWatchdog = -1500L
    private var probeError: String? = null
    private var runningSurface: SurfaceSession? = null
    private data class Attempt(
        val matchedBy: String? = null, val text: String? = null, val x: Int? = null, val y: Int? = null,
        val error: String? = null, val performed: Boolean = false, val frame: SurfaceSession? = null,
    )

    fun run(
        workflow: AutomationWorkflow, control: WorkflowExecutionControl = WorkflowExecutionControl(), startFromStepIndex: Int = 0,
        onStep: (WorkflowStepOutcome) -> Unit = {},
    ): WorkflowExecutionResult {
        return try {
            val validated = workflow.validated()
            validated.checkExecutionTargets()
            if (!validated.enabled || startFromStepIndex !in validated.steps.indices) workflowInvalid("运行起点或启用状态")
            control.checkpoint()
            val session = prepared ?: host.prepareSurface(validated)
            runningSurface = session
            graph(validated, session, control, startFromStepIndex, onStep)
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

    private var entryMatch: Pair<WorkflowStep, Attempt>? = null

    private data class Route(val index: Int, val jumpBack: Boolean = false, val match: Attempt? = null)

    private fun graph(flow: AutomationWorkflow, session: SurfaceSession, control: WorkflowExecutionControl,
                      start: Int, onStep: (WorkflowStepOutcome) -> Unit): WorkflowExecutionResult {
        val steps = flow.steps
        val byId = steps.indices.associateBy { steps[it].id }
        val hits = IntArray(steps.size)
        val parents = ArrayDeque<Int>()
        var route = Route(start)
        var rescan = false
        fun available(i: Int) = steps[i].enabled && hits[i] < steps[i].maxHits
        fun done() = WorkflowExecutionResult("completed")
        while (true) {
            control.checkpoint()
            val i = route.index
            val step = steps[i]
            var outcome = Attempt()
            if (!rescan) {
                if (!step.enabled) onStep(WorkflowStepOutcome(i, step.id, "skipped"))
                else {
                    if (!available(i)) return WorkflowExecutionResult("failed", "AUTOMATION_WORKFLOW_HIT_LIMIT", "节点已达到执行上限")
                    hits[i]++
                    onStep(WorkflowStepOutcome(i, step.id, "running"))
                    val entry = entryMatch?.takeIf { it.first == step }?.second
                    entryMatch = null
                    outcome = perform(flow, session, step, control, route.match ?: entry)
                }
            }
            val edges = step.nextSteps.map { Route(byId.getValue(it.stepId), it.jumpBack) }.filter { available(it.index) }
            val branches = step.enabled && step.nextSteps.isNotEmpty()
            val stop = step.enabled && step.action == "stop_task" && outcome.error == null
            var next: Route? = null
            if (!stop && outcome.error == null && edges.isNotEmpty() && branches) {
                next = scan(session, steps, edges, step.timeoutMs, control)
                if (next == null) outcome = outcome.copy(error = probeError ?: TARGET_TIMEOUT)
            }
            val error = outcome.error
            val targetMiss = error == TARGET_TIMEOUT || error == REGION_MISS || error == CONFIRM_MISS || error == OCR_UNAVAILABLE
            val timeout = targetMiss || error == EXPECTATION_TIMEOUT
            val fallback = step.onErrorStepId?.let(byId::getValue)?.takeIf { available(it) && timeout }
            val skip = error != null && fallback == null && (step.onFailure == "skip" || step.optional && targetMiss)
            val mode = step.aiRecoveryMode ?: flow.aiRecoveryMode
            val recover = timeout && fallback == null && !skip && mode != "off"
            val pause = error != null && fallback == null && !skip && !recover && step.onFailure == "pause"
            if (pause) control.pause()
            if (!rescan || error != null) onStep(WorkflowStepOutcome(i, step.id, when {
                error == null -> "completed"
                skip -> "skipped"
                pause || recover -> "paused"
                else -> "failed"
            }, outcome.matchedBy, outcome.text, outcome.x, outcome.y, error))
            control.checkpoint()
            if (stop) return done()
            val linear = if (!branches && parents.isEmpty() && i + 1 < steps.size) Route(i + 1) else null
            when {
                fallback != null -> next = Route(fallback)
                recover -> {
                    val downstream = if (branches) edges else listOfNotNull(linear?.let {
                        (it.index until steps.size).firstOrNull(::available)?.let { index -> Route(index) }
                    })
                    val anchors = downstream.filter { available(it.index) && identifiable(steps[it.index]) }
                    next = recover(flow.copy(aiRecoveryMode = mode, aiMaxSteps = step.aiMaxSteps ?: flow.aiMaxSteps),
                        step, session, anchors, control)
                    if (next == null) return WorkflowExecutionResult("failed", error, errorMessage(checkNotNull(error)))
                }
                error != null && !skip && !pause -> return WorkflowExecutionResult("failed", error, errorMessage(error))
                !branches -> next = linear
            }
            // 子链末端只返回父节点的识别阶段，不能重复发送父动作或误入同级分支。
            if (next == null) {
                if (parents.isEmpty()) return done()
                route = Route(parents.removeLast())
                rescan = true
            } else {
                if (next.jumpBack) parents.addLast(i)
                route = next
                rescan = false
            }
        }
    }

    private fun perform(flow: AutomationWorkflow, session: SurfaceSession, step: WorkflowStep,
                        control: WorkflowExecutionControl, initial: Attempt?): Attempt {
        sleep(step.waitBeforeMs.toLong(), control)
        var outcome = Attempt(error = ACTION_FAILED)
        for (retry in 0..step.retries) {
            control.checkpoint()
            outcome = execute(host.liveSurface(session), flow, step, control, if (retry == 0) initial else null)
            if (outcome.error == null) {
                sleep(step.settleAfterMs.toLong(), control)
                if (step.waitFreezesMs > 0) awaitStable(session, step.waitFreezesMs, control)
                val expected = step.expectOcrText
                if (!expected.isNullOrEmpty() && poll(session, step.timeoutMs, control) {
                        WorkflowOcrMatcher.matchesExpectation(expected, step.expectOcrMatchMode, it)
                    } == null) outcome = outcome.copy(error = EXPECTATION_TIMEOUT, performed = true)
            }
            if (outcome.error == null || outcome.performed) break
            if (retry < step.retries) sleep(350, control)
        }
        return outcome
    }

    private fun awaitStable(session: SurfaceSession, timeout: Int, control: WorkflowExecutionControl) {
        val deadline = host.nowMs() + timeout
        var previous: WorkflowPixels? = null
        while (host.nowMs() < deadline) {
            control.checkpoint()
            val frame = host.sample(host.liveSurface(session), (deadline - host.nowMs()).coerceAtLeast(1)).use { it.pixels }
            if (previous != null && frame != null && WorkflowTemplateMatcher.stable(previous, frame)) return
            previous = frame
            sleep((deadline - host.nowMs()).coerceIn(0, 100), control)
        }
    }

    private fun identifiable(step: WorkflowStep) = when (step.locateMode) {
        "template_only", "template_first", "template_and_ocr" -> step.templateTarget != null
        "ocr_only" -> step.ocrTarget != null
        "a11y_only" -> step.selector != null
        "coordinate" -> step.action == "ocr_assert" && step.ocrTarget != null
        else -> step.ocrTarget != null || step.selector != null
    }

    fun matchesEntry(flow: AutomationWorkflow, session: SurfaceSession, control: WorkflowExecutionControl): Boolean {
        entryMatch = null
        val first = flow.steps.firstOrNull { it.enabled } ?: return false
        if (!identifiable(first)) return false
        val match = scan(session, listOf(first), listOf(Route(0)), 0, control)?.match ?: return false
        if (first.waitBeforeMs == 0) entryMatch = first to match
        return true
    }

    private fun scan(session: SurfaceSession, steps: List<WorkflowStep>, routes: List<Route>, timeout: Int,
                     control: WorkflowExecutionControl): Route? {
        probeError = null
        val deadline = host.nowMs() + timeout
        do {
            control.checkpoint()
            val live = host.liveSurface(session)
            host.sample(live, if (timeout == 0) 1500L else (deadline - host.nowMs()).coerceAtLeast(1)).use { sample ->
                for (route in routes) {
                    control.checkpoint()
                    if (timeout > 0 && host.nowMs() > deadline) return null
                    val match = probe(sample, steps[route.index], live, control) ?: continue
                    control.checkpoint()
                    if (timeout == 0 || host.nowMs() <= deadline) return route.copy(match = match.copy(frame = live))
                }
            }
            val remaining = deadline - host.nowMs()
            if (remaining <= 0) break
            sleep(minOf(remaining, 300), control)
        } while (host.nowMs() < deadline)
        return null
    }

    private fun probe(sample: WorkflowSample, step: WorkflowStep, session: SurfaceSession, control: WorkflowExecutionControl): Attempt? {
        if (!identifiable(step)) return Attempt("direct")
        val strict = step.ocrTarget?.strictRegion == true
        fun text(limit: List<Double>? = null) = step.ocrTarget?.let { original ->
            val target = if (limit == null) original else original.copy(regionHint = limit)
            val area = target.searchRect(session.width, session.height)
            val result = if (!strict) sample.ocr else if (area != null) sample.ocrIn(area) else return@let null
            if (!result.ok) {
                if (result.error == OCR_UNAVAILABLE) probeError = OCR_UNAVAILABLE
                return@let null
            }
            if (strict && (result.frameWidth != session.width || result.frameHeight != session.height)) {
                throw AutomationWorkflowException("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", "截图尺寸与执行画面不一致，已取消动作")
            }
            val anchor = if (step.separateTarget) target.copy(offsetXRatio = 0.0, offsetYRatio = 0.0) else target
            val match = WorkflowOcrMatcher.locateTarget(anchor, result)
            if (match == null && strict) probeError = if (step.locateMode == "template_and_ocr") CONFIRM_MISS else REGION_MISS
            match?.let { Attempt("ocr", it.block.text.take(200), it.resolvedX, it.resolvedY) }
        }
        fun node() = step.selector?.let { sample.probe(it) }?.takeIf { it.ok }?.let { Attempt("a11y", it.matchedText, it.x, it.y) }
        return when (step.locateMode) {
            "template_first", "template_only", "template_and_ocr" -> {
                val target = checkNotNull(step.templateTarget)
                val combined = step.locateMode == "template_and_ocr"
                val limit = if (strict && step.locateMode != "template_only") step.ocrTarget?.regionHint else null
                val roi = if (limit == null || target.roi == null) limit ?: target.roi else listOf(
                    maxOf(limit[0], target.roi[0]), maxOf(limit[1], target.roi[1]),
                    minOf(limit[2], target.roi[2]), minOf(limit[3], target.roi[3]),
                )
                val best = sample.pixels?.let { frame ->
                    target.templates.mapNotNull { name -> host.template(name)?.let {
                        WorkflowTemplateMatcher.find(frame, it, roi, target.threshold, target.greenMask, checkpoint = control::checkpoint)
                    } }.maxByOrNull { it.score }
                }
                if (best == null) {
                    if (step.locateMode == "template_first") text() ?: (if (strict) null else node()) else null
                } else {
                    // 双重确认必须是同一帧、同一选区。没有文字证据时，像素高分也不能判定成功。
                    if (combined && text(roi) == null) return null
                    val point = step.coordinates?.let { point(it, session, false) }
                    val x = point?.first ?: (best.x + (step.targetOffset?.x ?: 0))
                    val y = point?.second ?: (best.y + (step.targetOffset?.y ?: 0))
                    if (limit != null && !(step.separateTarget && point != null) &&
                        step.ocrTarget?.searchRect(session.width, session.height)?.contains(x, y) != true) {
                        probeError = REGION_MISS
                        return null
                    }
                    Attempt("template", x = x.coerceIn(0, session.width - 1), y = y.coerceIn(0, session.height - 1))
                }
            }
            "a11y_only" -> node()
            "a11y_first" -> if (strict) text() else node() ?: text()
            "ocr_first" -> if (strict) text() else text() ?: node()
            else -> text()
        }
    }

    private fun recover(flow: AutomationWorkflow, step: WorkflowStep, session: SurfaceSession, anchors: List<Route>,
                        control: WorkflowExecutionControl): Route? {
        if (anchors.isEmpty()) return null
        val recovery = control.waitForAi(step.id, anchors.map { flow.steps[it.index].id }, flow)
        try {
            control.checkpoint()
            val deadline = host.nowMs() + 120_000L
            var lastActionDeadline: Long? = null
            while (true) {
                control.checkpoint()
                if (host.nowMs() >= deadline) return null
                val generation = recovery.beginScan()
                if (generation != null) {
                    val match = if (anchors.isEmpty()) null else scan(session, flow.steps, anchors, 0, control)
                    if (recovery.completeScan(generation, match != null)) {
                        if (generation > 0 && flow.aiSavePatch) control.onRecovered?.invoke(step.id)
                        return match
                    }
                    // 用尽额度后仍观察现场，避免最后一个动作的动画尚未结束就错过锚点。
                    if (generation >= recovery.limit) {
                        val end = lastActionDeadline ?: (host.nowMs() + 3000L).also { lastActionDeadline = it }
                        if (host.nowMs() >= end) return null
                    }
                }
                sleep(250, control)
            }
        } finally { control.finishRecovery() }
    }

    private fun execute(session: SurfaceSession, workflow: AutomationWorkflow, step: WorkflowStep, control: WorkflowExecutionControl,
                        initial: Attempt?): Attempt {
        val judgment = step.action == "do_nothing" || step.action == "stop_task"
        val conditionOnly = step.action in setOf("back", "wait", "launch", "swipe") && identifiable(step)
        val strict = step.ocrTarget?.strictRegion == true && (step.locateMode in setOf("ocr_first", "a11y_first", "ocr_only") || step.action == "ocr_assert")
        val found = initial?.takeUnless { it.matchedBy == "direct" } ?: if (strict || step.locateMode.startsWith("template_") || conditionOnly || judgment && identifiable(step)) {
            scan(session, listOf(step), listOf(Route(0)), step.timeoutMs, control)?.match ?: return Attempt(error = probeError ?: TARGET_TIMEOUT)
        } else null
        if (found?.frame != null && found.frame != host.liveSurface(session)) {
            throw AutomationWorkflowException("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", "识别后画面尺寸或会话已改变，已取消动作")
        }
        if (judgment) return found ?: direct(true)
        if (found != null && step.action == "ocr_assert" && (found.matchedBy == "ocr" || step.locateMode == "template_and_ocr")) return found
        control.checkpoint()
        when (step.action) {
            "back" -> return direct(host.pressBack(session))
            "launch" -> return direct(host.launchApp(session, workflow.packageName, workflow.componentName))
            "wait" -> return direct(true)
            "ocr_assert" -> return ocr(session, step, control) ?: Attempt(error = TARGET_TIMEOUT)
            "swipe" -> {
                if (found == null && step.ocrTarget != null && step.locateMode in setOf("ocr_only", "ocr_first", "a11y_first")) {
                    if (ocr(session, step, control) == null) return Attempt(error = TARGET_TIMEOUT)
                }
                return swipe(host.liveSurface(session), checkNotNull(step.coordinates))
            }
        }
        val hasTarget = found != null || step.ocrTarget != null || step.selector != null || step.coordinates != null
        if (step.action == "set_text" && !hasTarget) {
            return direct(host.injectText(session, checkNotNull(step.textInput), step.submitInput)).copy(performed = true)
        }
        val modes = if (found != null) listOf(checkNotNull(found.matchedBy)) else when (step.locateMode) {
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
            val resolved = when (mode) {
                "template" -> found
                "ocr" -> found ?: ocr(live, step, control)
                "a11y" -> step.selector?.let {
                    val match = host.performA11yAction(live, it, if (step.action == "long_press") "long_press" else "tap")
                    if (match.ok) Attempt(mode, match.matchedText, match.x, match.y, performed = true) else null
                }
                else -> step.coordinates?.let { point(it, live, end = false) }?.let { Attempt(mode, x = it.first, y = it.second) }
            } ?: continue
            control.checkpoint()
            // 仅显式选择独立点击点的 OCR 模式覆盖识别中心；旧录制的 OCR 优先坐标仍只作兜底。
            val separate = if (mode == "ocr" && step.separateTarget)
                step.coordinates?.let { point(it, live, false) } else null
            val hit = if (separate == null) resolved else resolved.copy(x = separate.first, y = separate.second)
            val clicked = hit.performed || if (step.action == "long_press") {
                host.injectLongPress(session, checkNotNull(hit.x), checkNotNull(hit.y), step.coordinates?.durationMs ?: 600)
            } else host.injectTap(session, checkNotNull(hit.x), checkNotNull(hit.y))
            if (!clicked) {
                last = resolved.copy(error = ACTION_FAILED)
                continue
            }
            if (step.action != "set_text") return hit.copy(performed = true)
            sleep(200, control)
            return hit.copy(performed = true, error = ACTION_FAILED.takeUnless {
                host.injectText(session, checkNotNull(step.textInput), step.submitInput)
            })
        }
        return last
    }

    private fun ocr(session: SurfaceSession, step: WorkflowStep, control: WorkflowExecutionControl): Attempt? {
        val target = step.ocrTarget ?: return null
        if (target.strictRegion) {
            val check = step.copy(locateMode = "ocr_only")
            return scan(session, listOf(check), listOf(Route(0)), step.timeoutMs, control)?.match
        }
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
        val session = runningSurface
        if (watchdogs.isEmpty() || session == null || control.recovery != null) {
            if (ms > 0 && !host.sleepInterruptible(ms)) throw WorkflowCancelled()
        } else {
            val deadline = host.nowMs() + ms
            while (host.nowMs() < deadline) {
                control.checkpoint()
                if (host.nowMs() - lastWatchdog >= 1500) {
                    lastWatchdog = host.nowMs()
                    val engine = WorkflowExecutionEngine(host, session)
                    val guard = watchdogs.firstOrNull { engine.matchesEntry(it, session, control) }
                    if (guard != null) {
                        engine.run(guard.withoutAiRecovery(), control)
                        control.checkpoint()
                    }
                }
                val remaining = deadline - host.nowMs()
                if (remaining > 0 && !host.sleepInterruptible(minOf(remaining, 1500))) throw WorkflowCancelled()
            }
        }
        control.checkpoint()
    }

    private companion object {
        const val ACTION_FAILED = "AUTOMATION_WORKFLOW_ACTION_FAILED"
        const val TARGET_TIMEOUT = "AUTOMATION_WORKFLOW_TARGET_TIMEOUT"
        const val EXPECTATION_TIMEOUT = "AUTOMATION_WORKFLOW_EXPECTATION_TIMEOUT"
        const val REGION_MISS = "AUTOMATION_WORKFLOW_OCR_REGION_MISS"
        const val CONFIRM_MISS = "AUTOMATION_WORKFLOW_TEMPLATE_OCR_MISMATCH"
        const val OCR_UNAVAILABLE = "AUTOMATION_WORKFLOW_OCR_UNAVAILABLE"
        fun errorMessage(code: String) = when (code) {
            TARGET_TIMEOUT -> "等待工作流目标超时"
            REGION_MISS -> "在指定区域内未找到可用的文字目标，请检查选区、候选词和偏移"
            CONFIRM_MISS -> "图块已命中，但同帧选区内的文字未通过复核"
            OCR_UNAVAILABLE -> "文字识别引擎不可用或识别超时"
            EXPECTATION_TIMEOUT -> "等待步骤完成标记超时"
            else -> "工作流动作执行失败"
        }
    }
}
