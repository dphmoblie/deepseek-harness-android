package io.deepseekharness.mobile.accessibility

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Path
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.accessibility.AccessibilityNodeInfo
import io.deepseekharness.mobile.runtime.audit.AuditEvent
import io.deepseekharness.mobile.runtime.audit.AuditResult
import io.deepseekharness.mobile.runtime.audit.PrivateAuditLog
import io.deepseekharness.mobile.virtualscreen.MlKitVirtualScreenOcrEngine
import io.deepseekharness.mobile.virtualscreen.OcrRecognitionResult
import io.deepseekharness.mobile.virtualscreen.VirtualScreenAgentStarter
import io.deepseekharness.mobile.virtualscreen.VirtualScreenService
import io.deepseekharness.mobile.virtualscreen.VirtualScreenPolicy
import io.deepseekharness.mobile.virtualscreen.VirtualScreenTree
import io.deepseekharness.mobile.virtualscreen.VirtualScreenTreeDiff
import io.deepseekharness.mobile.virtualscreen.VirtualScreenWorkflowRecorder
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal val workflowActivityLock = Any()

internal fun workflowBusy(): Nothing = throw AutomationWorkflowException("AUTOMATION_WORKFLOW_BUSY", "已有工作流正在录制或回放")

internal object AutomationWorkflowRunner {
    private class Run(val id: String, val startedAtMs: Long, val startFromStepIndex: Int) {
        val control = WorkflowExecutionControl()
        val outcomes = linkedMapOf<Int, WorkflowStepOutcome>()
        var result: WorkflowExecutionResult? = null
        var finishedAtMs: Long? = null
    }

    private val worker = Executors.newSingleThreadExecutor()
    private var current: Run? = null

    fun isRunning() = synchronized(workflowActivityLock) { current?.let { it.result == null } == true }

    fun start(context: Context, workflowId: String, showOverlay: Boolean = false, startFromStepIndex: Int = 0): JSONObject {
        val app = context.applicationContext
        val store = AutomationWorkflowPreferences.from(app)
        val workflow = AutomationWorkflowStore.get(store, workflowId) ?: AutomationWorkflowStore.missing()
        if (!workflow.enabled || startFromStepIndex !in workflow.steps.indices) workflowInvalid("运行起点或启用状态")
        synchronized(workflowActivityLock) {
            if (isRunning() || VirtualScreenWorkflowRecorder.isBusy()) workflowBusy()
            val run = Run(workflowId, System.currentTimeMillis(), startFromStepIndex)
            current = run
            worker.execute {
                val result = WorkflowExecutionEngine(AndroidWorkflowHost(app, showOverlay, run.control)).run(workflow, run.control, startFromStepIndex) {
                    synchronized(workflowActivityLock) { run.outcomes[it.stepIndex] = it }
                }
                val finishedAt = System.currentTimeMillis()
                val saved = runCatching { AutomationWorkflowStore.updateRunOutcome(store, workflowId, result.status, finishedAt) }
                runCatching {
                    PrivateAuditLog(app).record(AuditEvent.AUTOMATION_WORKFLOW_RUN, when (result.status) {
                        "completed" -> AuditResult.SUCCEEDED
                        "cancelled" -> AuditResult.CANCELLED
                        else -> AuditResult.FAILED
                    }, "AUTOMATION_WORKFLOW_RUN_${result.status.uppercase(java.util.Locale.ROOT)}")
                }
                synchronized(workflowActivityLock) {
                    run.finishedAtMs = finishedAt
                    run.result = if (saved.getOrDefault(false).not() && result.errorCode == null) result.copy(
                        errorCode = "AUTOMATION_WORKFLOW_STORAGE_FAILED", errorMessage = "无法保存工作流运行结果",
                    ) else result
                }
            }
            return snapshotJson()
        }
    }

    fun pause() = change(WorkflowExecutionControl::pause)
    fun resume() = change(WorkflowExecutionControl::resume)
    fun stop() = change(WorkflowExecutionControl::stop)
    private fun change(operation: (WorkflowExecutionControl) -> Unit): JSONObject = synchronized(workflowActivityLock) {
        current?.takeIf { it.result == null }?.let { operation(it.control) }
        snapshotJson()
    }

    fun snapshotJson(): JSONObject = synchronized(workflowActivityLock) {
        val run = current
        val last = run?.outcomes?.values?.lastOrNull()
        workflowJson("active" to isRunning(), "workflowId" to run?.id, "status" to when {
            run == null -> "idle"
            run.result != null -> run.result?.status
            run.control.cancelled -> "stopping"
            run.control.paused -> "paused"
            else -> "running"
        }, "startedAtMs" to run?.startedAtMs, "finishedAtMs" to run?.finishedAtMs,
            "startFromStepIndex" to run?.startFromStepIndex, "currentStepIndex" to last?.stepIndex,
            "lastErrorCode" to (run?.result?.errorCode ?: last?.errorCode), "lastErrorMessage" to run?.result?.errorMessage,
            "steps" to JSONArray(run?.outcomes?.values.orEmpty().map {
                workflowJson("stepIndex" to it.stepIndex, "stepId" to it.stepId, "status" to it.status, "matchedBy" to it.matchedBy,
                    "matchedText" to it.matchedText, "resolvedX" to it.resolvedX, "resolvedY" to it.resolvedY, "errorCode" to it.errorCode)
            }))
    }
}

private class AndroidWorkflowHost(
    private val context: Context, private val showOverlay: Boolean, private val control: WorkflowExecutionControl,
) : WorkflowExecutionHost {
    private lateinit var targetPackage: String

    override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession {
        targetPackage = workflow.packageName
        if (!allowed()) surfaceError("目标应用不在自动化授权范围内")
        val deadline = nowMs() + 10_000
        if (workflow.surface == "main_screen") {
            val session = mainSession()
            val service = DeepSeekAccessibilityService.current() ?: surfaceError("无障碍服务未连接")
            if (mainReady(service)) return session
            if (!workflow.autoLoadOnStart || !launchApp(session, targetPackage, workflow.componentName)) surfaceError("无法打开主屏目标应用")
            do {
                control.checkpoint()
                if (mainReady(service)) return mainSession()
            } while (nowMs() < deadline && sleepInterruptible(150))
            surfaceError("主屏目标应用未就绪")
        }
        var state = VirtualScreenService.current?.state()
        if (state?.optBoolean("active") != true || packageOf(state) != targetPackage || showOverlay ||
            state.optString(VirtualScreenPolicy.VIRTUAL_FOREGROUND_PACKAGE_FIELD).let { it.isNotEmpty() && it != targetPackage }) {
            if (state?.optBoolean("active") != true && !workflow.autoLoadOnStart) surfaceError("副屏尚未启动")
            val result = VirtualScreenAgentStarter.start(context, workflowJson("packageName" to targetPackage,
                "switchIfActive" to true, "showOverlay" to showOverlay, "waitReadyMs" to 10000).toString())
            if (!result.ok) surfaceError("无法启动或切换副屏目标应用")
        }
        val frameDeadline = maxOf(deadline, nowMs() + 2000)
        var explicitLaunch = workflow.componentName != null || state?.let { current ->
            packageOf(current) == targetPackage && current.optString(VirtualScreenPolicy.VIRTUAL_FOREGROUND_PACKAGE_FIELD)
                .let { it.isNotEmpty() && it != targetPackage }
        } == true
        do {
            control.checkpoint()
            val service = VirtualScreenService.current
            state = service?.state()
            if (service != null && state != null && state.optBoolean("active") && packageOf(state) == targetPackage) {
                val session = sessionOf(state)
                if (session.displayId > 0 && session.sessionId.isNotBlank()) {
                    if (explicitLaunch) {
                        if (!launchApp(session, targetPackage, workflow.componentName)) surfaceError("无法打开指定副屏组件")
                        explicitLaunch = false
                    }
                    if (runCatching { service.screenshot(session.sessionId, fromAi = false).isNotEmpty() }.getOrDefault(false)) {
                        return liveSurface(session)
                    }
                }
            }
        } while (nowMs() < frameDeadline && sleepInterruptible(150))
        surfaceError("副屏首帧未就绪")
    }

    override fun liveSurface(session: SurfaceSession): SurfaceSession = if (session.displayId == 0) mainSession() else {
        val service = virtualService(session)
        val live = sessionOf(service.state())
        live.takeIf { it.width > 0 && it.height > 0 } ?: session
    }

    override fun captureOcr(session: SurfaceSession): OcrRecognitionResult = captureOcr(session, 5_000)

    override fun captureOcr(session: SurfaceSession, timeoutMs: Long): OcrRecognitionResult {
        val deadline = nowMs() + timeoutMs
        val bitmap = if (session.displayId == 0) mainScreenshot(timeoutMs) else {
            val service = virtualService(session)
            if (!virtualWindowAllowed(session)) return OcrRecognitionResult(false, emptyList(), session.width, session.height,
                MlKitVirtualScreenOcrEngine.ENGINE, "AUTOMATION_WORKFLOW_FRAME_PENDING")
            runCatching {
                val bytes = service.screenshot(session.sessionId, fromAi = false)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inPreferredConfig = Bitmap.Config.ARGB_8888 })
            }.getOrNull()
        } ?: return OcrRecognitionResult(false, emptyList(), session.width, session.height, MlKitVirtualScreenOcrEngine.ENGINE,
            if (session.displayId != 0 || Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) "AUTOMATION_WORKFLOW_FRAME_PENDING" else null)
        return try { MlKitVirtualScreenOcrEngine.recognize(bitmap, (deadline - nowMs()).coerceAtLeast(1)) } finally { bitmap.recycle() }
    }

    override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String): A11yActionOutcome {
        val service = DeepSeekAccessibilityService.current() ?: return A11yActionOutcome(false)
        if (session.displayId > 0) virtualService(session)
        val root = service.workflowRoot(session.displayId, targetPackage) ?: return A11yActionOutcome(false)
        if (session.displayId > 0 && selector.className == null) {
            root.recycle()
            val result = VirtualScreenTree.performNodeAction(session.displayId,
                VirtualScreenTreeDiff.NodeSelector(selector.viewId, selector.text, selector.textContains, selector.desc),
                if (action == "long_press") "node_long_click" else "node_click")
            return A11yActionOutcome(result.performed, result.matchedText.takeIf { it.isNotEmpty() }, result.centerX, result.centerY)
        }
        val verb = if (action == "long_press") AccessibilityNodeInfo.ACTION_LONG_CLICK else AccessibilityNodeInfo.ACTION_CLICK
        var remaining = 500
        fun visit(node: AccessibilityNodeInfo, depth: Int): A11yActionOutcome? {
            if (remaining-- <= 0 || depth > 32 || node.packageName?.toString() != targetPackage || node.isPassword) return null
            val text = node.text?.toString().orEmpty()
            if (node.isVisibleToUser && node.isEnabled && (selector.viewId == null || selector.viewId == node.viewIdResourceName) &&
                (selector.text == null || selector.text == text) && (selector.textContains == null || text.contains(selector.textContains)) &&
                (selector.desc == null || selector.desc == node.contentDescription?.toString()) &&
                (selector.className == null || selector.className == node.className?.toString()) && node.performAction(verb)) {
                val bounds = android.graphics.Rect().also(node::getBoundsInScreen)
                return A11yActionOutcome(true, text.take(200), bounds.centerX(), bounds.centerY())
            }
            for (index in 0 until minOf(node.childCount, remaining.coerceAtLeast(0))) {
                val child = node.getChild(index) ?: continue
                val outcome = try { visit(child, depth + 1) } finally { child.recycle() }
                if (outcome != null) return outcome
            }
            return null
        }
        return try { visit(root, 0) ?: A11yActionOutcome(false) } finally { root.recycle() }
    }

    override fun injectTap(session: SurfaceSession, x: Int, y: Int) =
        if (session.displayId == 0) gesture(x, y, x, y, 60) else virtualAction(session, "tap", "x" to x, "y" to y)

    override fun injectLongPress(session: SurfaceSession, x: Int, y: Int, durationMs: Int) =
        if (session.displayId == 0) gesture(x, y, x, y, durationMs)
        else virtualAction(session, "long_press", "x" to x, "y" to y, "durationMs" to durationMs.coerceIn(500, 3000))

    override fun injectSwipe(session: SurfaceSession, startX: Int, startY: Int, endX: Int, endY: Int, durationMs: Int) =
        if (session.displayId == 0) gesture(startX, startY, endX, endY, durationMs)
        else virtualAction(session, "swipe", "x" to startX, "y" to startY, "endX" to endX, "endY" to endY,
            "durationMs" to durationMs.coerceIn(100, 2000))

    override fun injectText(session: SurfaceSession, text: String, submit: Boolean): Boolean {
        if (session.displayId > 0) return virtualAction(session, "text", "text" to text, "submit" to submit)
        val service = DeepSeekAccessibilityService.current() ?: return false
        val root = service.workflowRoot(0, targetPackage) ?: return false
        try {
            val focus = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
            try {
                if (focus.isPassword || !focus.isEditable || focus.packageName?.toString() != targetPackage) return false
                if (!focus.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
                        putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
                    })) return false
                return !submit || Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                    focus.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
            } finally { focus.recycle() }
        } finally { root.recycle() }
    }

    override fun pressBack(session: SurfaceSession): Boolean {
        if (session.displayId > 0) return virtualAction(session, "back")
        val service = DeepSeekAccessibilityService.current() ?: return false
        return mainReady(service) && service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
    }

    override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?): Boolean {
        if (packageName != targetPackage || !allowed()) return false
        if (session.displayId > 0) return if (componentName == null) virtualAction(session, "launch", "package" to packageName)
            else virtualAction(session, "launch", "component" to componentName)
        val launch = if (componentName != null) ComponentName.unflattenFromString(componentName)?.let { Intent(Intent.ACTION_MAIN).setComponent(it) }
            else context.packageManager.getLaunchIntentForPackage(packageName)
        val component = launch?.component ?: return false
        if (component.packageName != packageName) return false
        return runCatching { context.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); true }.getOrDefault(false)
    }

    override fun sleepInterruptible(ms: Long): Boolean {
        val end = nowMs() + ms
        while (!control.cancelled && nowMs() < end) {
            control.checkpoint()
            Thread.sleep((end - nowMs()).coerceIn(1, 50))
        }
        return !control.cancelled
    }

    override fun nowMs(): Long = SystemClock.elapsedRealtime()

    private fun allowed() = targetPackage != context.packageName && AccessibilityAutomationStore.packageAllowed(context, targetPackage)
    private fun mainReady(service: DeepSeekAccessibilityService) = service.workflowRoot(0, targetPackage)?.let { it.recycle(); true } ?: false

    private fun mainSession(): SurfaceSession {
        val display = context.getSystemService(DisplayManager::class.java)?.getDisplay(0)
        val metrics = android.util.DisplayMetrics()
        display?.getRealMetrics(metrics)
        return SurfaceSession("main_screen", 0, metrics.widthPixels, metrics.heightPixels)
    }

    private fun virtualService(session: SurfaceSession): VirtualScreenService {
        control.checkpoint()
        val service = VirtualScreenService.current ?: surfaceError("副屏已结束")
        val state = service.state()
        if (!allowed() || state.optString("sessionId") != session.sessionId || state.optInt("displayId") != session.displayId ||
            packageOf(state) != targetPackage || !service.canObserve()) surfaceError("副屏目标或授权已变化")
        return service
    }

    private fun virtualAction(session: SurfaceSession, action: String, vararg parameters: Pair<String, Any?>): Boolean {
        val service = virtualService(session)
        if (action != "launch" && !virtualWindowAllowed(session)) return false
        return runCatching {
            val result = service.action(workflowJson(*parameters, "sessionId" to session.sessionId, "action" to action, "observe" to false))
            !result.has("code") && (action != "text" || !result.optBoolean("submitRequested") || result.optBoolean("submit"))
        }.getOrDefault(false)
    }

    private fun virtualWindowAllowed(session: SurfaceSession): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return true
        val service = DeepSeekAccessibilityService.current() ?: return true
        val root = service.workflowRoot(session.displayId, targetPackage) ?: return false
        root.recycle()
        return true
    }

    private fun gesture(x: Int, y: Int, endX: Int, endY: Int, durationMs: Int): Boolean {
        val service = DeepSeekAccessibilityService.current() ?: return false
        if (!mainReady(service)) return false
        val path = Path().apply { moveTo(x.toFloat(), y.toFloat()); if (x != endX || y != endY) lineTo(endX.toFloat(), endY.toFloat()) }
        val description = GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, durationMs.toLong())).build()
        val done = CountDownLatch(1)
        val completed = AtomicBoolean()
        if (!service.dispatchGesture(description, object : AccessibilityService.GestureResultCallback() {
                override fun onCompleted(gestureDescription: GestureDescription) { completed.set(true); done.countDown() }
                override fun onCancelled(gestureDescription: GestureDescription) { done.countDown() }
            }, null)) return false
        return done.await(durationMs + 1000L, TimeUnit.MILLISECONDS) && completed.get()
    }

    private fun mainScreenshot(timeoutMs: Long): Bitmap? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
        val service = DeepSeekAccessibilityService.current() ?: return null
        if (!mainReady(service)) return null
        val capture = java.util.concurrent.CompletableFuture<Bitmap?>()
        return try {
            service.takeScreenshot(0, { command -> command.run() }, object : AccessibilityService.TakeScreenshotCallback {
                override fun onSuccess(result: AccessibilityService.ScreenshotResult) {
                    val bitmap = result.hardwareBuffer.use { buffer ->
                        runCatching { Bitmap.wrapHardwareBuffer(buffer, result.colorSpace)?.let { hardware ->
                            try { hardware.copy(Bitmap.Config.ARGB_8888, false) } finally { hardware.recycle() }
                        } }.getOrNull()
                    }
                    if (!capture.complete(bitmap)) bitmap?.recycle()
                }
                override fun onFailure(errorCode: Int) { capture.complete(null) }
            })
            capture.get(timeoutMs.coerceIn(1, 1500), TimeUnit.MILLISECONDS)?.let { bitmap ->
                if (mainReady(service)) bitmap else null.also { bitmap.recycle() }
            }
        } catch (_: Exception) {
            if (!capture.cancel(false)) capture.getNow(null)?.recycle()
            null
        }
    }

    private fun sessionOf(state: JSONObject) = SurfaceSession(state.optString("sessionId"), state.optInt("displayId"), state.optInt("width"), state.optInt("height"))
    private fun packageOf(state: JSONObject) = state.optString("targetPackage", state.optString("packageName"))
    private fun surfaceError(message: String): Nothing = throw AutomationWorkflowException("AUTOMATION_WORKFLOW_SURFACE_UNAVAILABLE", message)
}
