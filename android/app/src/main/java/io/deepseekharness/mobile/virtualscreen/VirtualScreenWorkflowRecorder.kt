package io.deepseekharness.mobile.virtualscreen

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.view.MotionEvent
import android.widget.Toast
import io.deepseekharness.mobile.R
import io.deepseekharness.mobile.accessibility.AccessibilityAutomationPolicy
import io.deepseekharness.mobile.accessibility.AccessibilityAutomationStore
import io.deepseekharness.mobile.accessibility.AutomationWorkflow
import io.deepseekharness.mobile.accessibility.AutomationWorkflowLimits
import io.deepseekharness.mobile.accessibility.AutomationWorkflowPreferences
import io.deepseekharness.mobile.accessibility.AutomationWorkflowRunner
import io.deepseekharness.mobile.accessibility.AutomationWorkflowStore
import io.deepseekharness.mobile.accessibility.DeepSeekAccessibilityService
import io.deepseekharness.mobile.accessibility.WorkflowCoordinates
import io.deepseekharness.mobile.accessibility.WorkflowNodeSelector
import io.deepseekharness.mobile.accessibility.WorkflowStep
import io.deepseekharness.mobile.accessibility.WorkflowStepRecordedMeta
import io.deepseekharness.mobile.accessibility.workflowActivityLock
import io.deepseekharness.mobile.accessibility.workflowBusy
import io.deepseekharness.mobile.accessibility.workflowInvalid
import io.deepseekharness.mobile.accessibility.workflowJson
import io.deepseekharness.mobile.AppLanguage
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

internal data class RecordedTouch(val x: Int, val y: Int, val timeMs: Long)

internal class WorkflowRecordingCore(private val width: Int, private val height: Int) {
    private var lastEventTime: Long? = null

    fun gesture(down: RecordedTouch, up: RecordedTouch, capturedAt: Long): WorkflowStep {
        val horizontal = up.x - down.x
        val vertical = up.y - down.y
        val elapsed = (up.timeMs - down.timeMs).coerceAtLeast(0)
        val swipe = hypot(horizontal.toDouble(), vertical.toDouble()) > 18
        val direction = if (!swipe) null else if (abs(horizontal) >= abs(vertical)) {
            if (horizontal > 0) "right" else "left"
        } else if (vertical > 0) "down" else "up"
        val action = if (swipe) "swipe" else if (elapsed >= 500) "long_press" else "tap"
        val title = when (direction) {
            "up" -> "向上滑动"
            "down" -> "向下滑动"
            "left" -> "向左滑动"
            "right" -> "向右滑动"
            else -> if (action == "tap") "点击坐标" else "长按坐标"
        }
        val coordinates = WorkflowCoordinates(down.x, down.y, up.x.takeIf { swipe }, up.y.takeIf { swipe },
            down.x.toDouble() / width, down.y.toDouble() / height,
            (up.x.toDouble() / width).takeIf { swipe }, (up.y.toDouble() / height).takeIf { swipe }, direction,
            elapsed.coerceIn(100, 2000).toInt().takeIf { action != "tap" })
        return step(action, title, down.timeMs, capturedAt).copy(coordinates = coordinates,
            description = "录制坐标（${down.x}, ${down.y}）", recordedMeta = WorkflowStepRecordedMeta(capturedAt, recognizedBy = "coordinate"))
    }

    fun step(action: String, title: String, eventTime: Long, capturedAt: Long): WorkflowStep {
        val delay = lastEventTime?.let { ((((eventTime - it).coerceIn(0, 5000) + 25) / 50) * 50).toInt() } ?: 300
        lastEventTime = eventTime
        return WorkflowStep(UUID.randomUUID().toString(), title, action, waitBeforeMs = delay,
            recordedMeta = WorkflowStepRecordedMeta(capturedAt, recognizedBy = "manual"))
    }

    fun enrich(step: WorkflowStep, picked: PickedOcrTarget?, selector: WorkflowNodeSelector?): WorkflowStep {
        if (picked == null && selector == null) return step
        val label = picked?.target?.text ?: selector?.text ?: selector?.desc ?: selector?.viewId ?: selector?.className.orEmpty()
        val via = when {
            picked != null && selector != null -> "both"
            picked != null -> "ocr"
            else -> "a11y"
        }
        val source = when (via) { "both" -> "文字识别和无障碍"; "ocr" -> "文字识别"; else -> "无障碍" }
        return step.copy(title = "${if (step.action == "long_press") "长按" else "点击"}「${label.take(70)}」",
            description = "$source · ${step.description}", locateMode = if (picked != null) "ocr_first" else "a11y_first",
            ocrTarget = picked?.target, selector = selector,
            recordedMeta = checkNotNull(step.recordedMeta).copy(ocrSnippet = picked?.target?.text, recognizedBy = via))
    }
}

internal object VirtualScreenWorkflowRecorder {
    private const val MAX_PENDING = 4
    private val worker = Executors.newSingleThreadExecutor()
    private val stopWorker by lazy { Executors.newSingleThreadExecutor() }
    private val main by lazy { android.os.Handler(android.os.Looper.getMainLooper()) }
    @Volatile private var active: Recording? = null
    private var preparing = false
    private var generation = 0L
    private var stopping: Recording? = null
    private var lastFinishedWorkflowId: String? = null

    private data class PreTouch(val picked: PickedOcrTarget?, val selector: WorkflowNodeSelector?)
    private data class Down(val point: RecordedTouch, val capturedAt: Long, val capture: java.util.concurrent.Future<PreTouch>?)
    private class Recording(
        val id: String, val sessionId: String, val target: String, val component: String?, val display: Int,
        val width: Int, val height: Int, val name: String, val startedAt: Long,
    ) {
        val core = WorkflowRecordingCore(width, height)
        val steps = mutableListOf<WorkflowStep>()
        var down: Down? = null
        var pending = 0
    }

    fun isRecording() = active != null
    fun isBusy() = synchronized(workflowActivityLock) { preparing || active != null || stopping != null }
    fun stepCount() = synchronized(workflowActivityLock) { active?.steps?.size ?: stopping?.steps?.size ?: 0 }

    /** 紧急停止不等待图像识别，也不能让准备中或正在收尾的旧会话随后落盘。 */
    fun discardCurrent() = synchronized(workflowActivityLock) {
        generation++
        if (isBusy()) {
            preparing = false
            active = null
            stopping = null
            refreshOverlay()
        }
    }

    fun startCurrent(context: Context, workflowName: String? = null, requestedPackage: String? = null,
                     startIfNeeded: Boolean = false, showOverlay: Boolean = false, canvas: VirtualScreenSpec? = null): JSONObject {
        val ticket = synchronized(workflowActivityLock) {
            if (isBusy() || AutomationWorkflowRunner.isRunning()) workflowBusy()
            preparing = true
            generation
        }
        try {
            val state = VirtualScreenService.current?.state()
            val currentPackage = state?.optString("targetPackage", state.optString("packageName"))
            if (state?.optBoolean("active") == true && requestedPackage != null && requestedPackage != currentPackage) {
                workflowInvalid("其他应用正在使用副屏，请结束原副屏后重试")
            }
            if (state?.optBoolean("active") != true) {
                if (!startIfNeeded || requestedPackage == null) workflowInvalid("当前副屏")
                val started = VirtualScreenAgentStarter.start(context, workflowJson("packageName" to requestedPackage,
                    "switchIfActive" to false, "showOverlay" to showOverlay, "waitReadyMs" to 10000).toString(), canvas)
                if (!started.ok) workflowInvalid("无法启动目标副屏")
            } else {
                canvas?.requireWorkflowSize(state.optInt("width"), state.optInt("height"))
                if (showOverlay) main.post { runCatching { VirtualScreenService.current?.showOverlay() } }
            }
            return synchronized(workflowActivityLock) {
                if (ticket != generation) workflowInvalid("录制已取消")
                preparing = false
                startCurrentSession(context, workflowName, requestedPackage, canvas)
            }
        } finally {
            synchronized(workflowActivityLock) { if (ticket == generation) preparing = false }
        }
    }

    private fun startCurrentSession(context: Context, workflowName: String?, requestedPackage: String?, canvas: VirtualScreenSpec?): JSONObject {
        val service = VirtualScreenService.current ?: workflowInvalid("当前副屏")
        val state = service.state()
        val target = state.optString("targetPackage", state.optString("packageName"))
        if (!state.optBoolean("active") || !service.canObserve() || requestedPackage != null && requestedPackage != target) workflowInvalid("当前副屏")
        canvas?.requireWorkflowSize(state.optInt("width"), state.optInt("height"))
        val component = state.optString("component").takeIf { it.startsWith("$target/") }
            ?: context.packageManager.getLaunchIntentForPackage(target)?.component?.flattenToShortString()
        return start(context, state.optString("sessionId"), target, component, state.optInt("displayId"),
            state.optInt("width"), state.optInt("height"), workflowName ?: "副屏工作流")
    }

    fun start(context: Context, sessionId: String, packageName: String, componentName: String?, displayId: Int,
              screenWidth: Int, screenHeight: Int, workflowName: String): JSONObject = synchronized(workflowActivityLock) {
        if (isBusy() || AutomationWorkflowRunner.isRunning()) workflowBusy()
        if (sessionId.isBlank() || displayId <= 0 || screenWidth <= 0 || screenHeight <= 0 || packageName == context.packageName ||
            !AccessibilityAutomationStore.packageAllowed(context, packageName)) workflowInvalid("当前副屏或应用授权")
        val current = VirtualScreenService.current?.state() ?: workflowInvalid("当前副屏")
        if (!current.optBoolean("active") || current.optString("sessionId") != sessionId ||
            current.optString("targetPackage", current.optString("packageName")) != packageName) workflowInvalid("当前副屏")
        val id = UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        AutomationWorkflow(id, workflowName, packageName, listOf(WorkflowStep("probe", "等待", "wait")),
            componentName = componentName).validated()
        active = Recording(id, sessionId, packageName, componentName, displayId, screenWidth, screenHeight, workflowName, now)
        refreshOverlay()
        stateJson()
    }

    fun onPreviewTouch(action: Int, at: FloatArray?, eventTime: Long, displayed: Bitmap?, sessionId: String) {
        synchronized(workflowActivityLock) {
            val recording = active?.takeIf { it.sessionId == sessionId } ?: return
            if (action == MotionEvent.ACTION_CANCEL || action == MotionEvent.ACTION_POINTER_DOWN || at == null) {
                if (action != MotionEvent.ACTION_MOVE) recording.down = null
                return
            }
            val point = RecordedTouch(at[0].roundToInt().coerceIn(0, recording.width - 1),
                at[1].roundToInt().coerceIn(0, recording.height - 1), eventTime)
            when (action) {
                MotionEvent.ACTION_DOWN -> {
                    val capturedAt = System.currentTimeMillis()
                    val capture = if (recording.pending < MAX_PENDING && recording.steps.size < AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW) {
                        val copy = runCatching { displayed?.copy(Bitmap.Config.ARGB_8888, false) }.getOrNull()
                        recording.pending++
                        worker.submit<PreTouch> {
                            try { capture(recording, point, copy) } finally {
                                copy?.recycle()
                                synchronized(workflowActivityLock) { recording.pending-- }
                            }
                        }
                    } else null
                    recording.down = Down(point, capturedAt, capture)
                }
                MotionEvent.ACTION_UP -> {
                    val down = recording.down ?: return
                    recording.down = null
                    if (!room(recording)) return
                    val step = recording.core.gesture(down.point, point, down.capturedAt)
                    val index = recording.steps.size
                    recording.steps.add(step)
                    val capture = down.capture
                    if (step.action != "swipe" && capture != null) worker.execute {
                        val enriched = runCatching { capture.get().let { recording.core.enrich(step, it.picked, it.selector) } }.getOrNull()
                        synchronized(workflowActivityLock) {
                            if (enriched != null && (active === recording || stopping === recording)) recording.steps[index] = enriched
                            if (active === recording) refreshOverlay()
                        }
                    }
                    refreshOverlay()
                }
            }
        }
    }

    fun permitsTextCapture(sessionId: String): Boolean {
        val recording = active?.takeIf { it.sessionId == sessionId } ?: return false
        val service = DeepSeekAccessibilityService.current() ?: return false
        val root = service.workflowRoot(recording.display, recording.target) ?: return false
        return try {
            val focus = root.findFocus(android.view.accessibility.AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
            try { focus.isEditable && !focus.isPassword && focus.packageName?.toString() == recording.target } finally { focus.recycle() }
        } finally { root.recycle() }
    }

    fun onTextInjected(sessionId: String, text: String, submit: Boolean) {
        if (text.isEmpty() || text.length > AutomationWorkflowLimits.MAX_TEXT_INPUT_CHARS || text.any(Char::isISOControl)) return
        direct(sessionId, "set_text", "输入文字") { it.copy(textInput = text, submitInput = submit) }
    }

    fun onBackPressed(sessionId: String) = direct(sessionId, "back", "返回上一页") { it }

    private fun direct(sessionId: String, action: String, title: String, transform: (WorkflowStep) -> WorkflowStep) {
        synchronized(workflowActivityLock) {
            val recording = active?.takeIf { it.sessionId == sessionId && room(it) } ?: return
            recording.steps += transform(recording.core.step(action, title, android.os.SystemClock.uptimeMillis(), System.currentTimeMillis()))
            refreshOverlay()
        }
    }

    fun stop(context: Context, save: Boolean = true, workflowName: String? = null, description: String? = null,
             discard: Boolean = false): AutomationWorkflow? {
        if (workflowName != null && (workflowName.length !in 1..80 || workflowName.any(Char::isISOControl))) workflowInvalid("workflowName")
        if (description != null && (description.length > 500 || description.any(Char::isISOControl))) workflowInvalid("description")
        val recording = synchronized(workflowActivityLock) {
            val existing = active ?: return null
            stopping = existing
            active = null
            existing.down = null
            refreshOverlay()
            existing
        }
        try {
            if (discard) return null
            runCatching { worker.submit {}.get(4, TimeUnit.SECONDS) }
            val steps = synchronized(workflowActivityLock) { recording.steps.toList() }
            if (steps.isEmpty()) return null
            val workflow = AutomationWorkflow(recording.id, workflowName ?: recording.name, recording.target, steps,
                componentName = recording.component, screenWidth = recording.width, screenHeight = recording.height,
                createdAtMs = recording.startedAt, updatedAtMs = System.currentTimeMillis(), description = description.orEmpty()).validated()
            synchronized(workflowActivityLock) {
                if (stopping !== recording) return null
                if (!save) return workflow
                AutomationWorkflowStore.save(AutomationWorkflowPreferences.from(context), AutomationWorkflowStore.MODE_CREATE, workflow)
                lastFinishedWorkflowId = workflow.id
            }
            return workflow
        } finally {
            synchronized(workflowActivityLock) { if (stopping === recording) stopping = null; refreshOverlay() }
        }
    }

    fun stopFromPreview(context: Context) {
        val recordingId = active?.id ?: return
        stopWorker.execute {
            if (active?.id != recordingId) return@execute
            val result = runCatching { stop(context) }
            main.post {
                val localized = AppLanguage.localizedContext(context)
                val workflow = result.getOrNull()
                val message = when {
                    result.isFailure -> localized.getString(R.string.virtual_screen_record_failed)
                    workflow == null -> localized.getString(R.string.virtual_screen_record_empty)
                    else -> localized.getString(R.string.virtual_screen_record_saved, workflow.name, workflow.steps.size)
                }
                Toast.makeText(localized, message, Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun onSessionEnded(context: Context, sessionId: String) {
        if (active?.sessionId == sessionId) stopFromPreview(context.applicationContext)
    }

    fun stateJson(): JSONObject = synchronized(workflowActivityLock) {
        val recording = active ?: stopping
        val steps = recording?.steps.orEmpty()
        workflowJson("active" to isRecording(), "recordingId" to recording?.id, "sessionId" to recording?.sessionId,
            "packageName" to recording?.target, "componentName" to recording?.component, "workflowName" to recording?.name,
            "startedAtMs" to recording?.startedAt, "stepCount" to steps.size, "pendingOcrCount" to (recording?.pending ?: 0),
            "ocrAvailable" to true, "ocrEngine" to MlKitVirtualScreenOcrEngine.ENGINE, "lastStepSummary" to steps.lastOrNull()?.title,
            "lastFinishedWorkflowId" to lastFinishedWorkflowId, "steps" to JSONArray(steps.map(WorkflowStep::toJson)))
    }

    private fun capture(recording: Recording, point: RecordedTouch, copy: Bitmap?): PreTouch {
        val service = VirtualScreenService.current ?: return PreTouch(null, null)
        val state = service.state()
        if (state.optString("sessionId") != recording.sessionId ||
            state.optString("targetPackage", state.optString("packageName")) != recording.target || !service.canObserve()) return PreTouch(null, null)
        val a11y = DeepSeekAccessibilityService.current()
        if (a11y != null && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
            val root = a11y.workflowRoot(recording.display, recording.target) ?: return PreTouch(null, null)
            root.recycle()
        }
        val selector = if (VirtualScreenTree.available()) VirtualScreenTree.dumpSemantic(recording.display)
            ?.takeIf { it.packageName == recording.target }?.elements?.filter {
                it.bounds.size == 4 && it.enabled && point.x in it.bounds[0] until it.bounds[2] && point.y in it.bounds[1] until it.bounds[3] &&
                    (it.viewId.isNotBlank() || !it.editable && (it.text.isNotBlank() || it.desc.isNotBlank()))
            }?.minByOrNull { it.width.toLong() * it.height }?.let {
                fun safe(value: String, max: Int) = value.take(max).takeIf { text -> text.isNotBlank() && text.none(Char::isISOControl) &&
                    !AccessibilityAutomationPolicy.containsSensitiveText(text) }
                WorkflowNodeSelector(viewId = safe(it.viewId, 256), text = if (!it.editable) safe(it.text, 200) else null,
                    desc = if (!it.editable) safe(it.desc, 200) else null, className = safe(it.className, 256))
            } else null
        val bitmap = copy ?: runCatching {
            val bytes = service.screenshot(recording.sessionId, fromAi = false)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }.getOrNull()
        val picked = if (bitmap == null) null else try {
            val result = MlKitVirtualScreenOcrEngine.recognize(bitmap)
            val safe = result.copy(blocks = result.blocks.filter { !AccessibilityAutomationPolicy.containsSensitiveText(it.text) && !it.text.any(Char::isISOControl) })
            WorkflowOcrMatcher.pickTargetForPoint(point.x, point.y, safe)
        } finally { if (copy == null) bitmap.recycle() }
        return PreTouch(picked, selector)
    }

    private fun room(recording: Recording) = recording.steps.size < AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW
    private fun refreshOverlay() = main.post { VirtualScreenService.current?.refreshRecordingControl() }
}
