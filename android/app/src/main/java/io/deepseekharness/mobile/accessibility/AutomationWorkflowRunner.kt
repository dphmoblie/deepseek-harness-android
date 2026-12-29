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
import io.deepseekharness.mobile.virtualscreen.OcrRect
import io.deepseekharness.mobile.virtualscreen.recognizeRegion
import io.deepseekharness.mobile.virtualscreen.VirtualScreenAgentStarter
import io.deepseekharness.mobile.virtualscreen.VirtualScreenService
import io.deepseekharness.mobile.virtualscreen.VirtualScreenPreferences
import io.deepseekharness.mobile.virtualscreen.VirtualScreenStart
import io.deepseekharness.mobile.virtualscreen.VirtualScreenSpec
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

internal fun requireWorkflowMaster(app: Context) {
    val runtime = DeepSeekAccessibilityService.current()?.currentAutomationRuntime() ?: AutomationControlStore.runtime(app)
    checkWorkflowMaster(runtime)
}

internal fun checkWorkflowMaster(runtime: AutomationRuntime) {
    if (runtime != AutomationRuntime.RUNNING) {
        throw AutomationWorkflowException("AUTOMATION_MASTER_DISABLED", "自动化总开关未处于运行中")
    }
}

internal fun requireWorkflowAccess(app: Context, packageName: String) {
    requireWorkflowMaster(app)
    checkWorkflowPackage(AccessibilityAppConfigStore.isPaused(app, packageName)) {
        packageName != app.packageName && AccessibilityAutomationStore.packageAllowed(app, packageName)
    }
}

internal fun checkWorkflowPackage(paused: Boolean, allowed: () -> Boolean) {
    if (paused) {
        throw AutomationWorkflowException("AUTOMATION_APP_PAUSED", "该应用的自动化已暂停")
    }
    if (!allowed()) {
        throw AutomationWorkflowException("AUTOMATION_APP_NOT_ALLOWED", "目标应用不在自动化授权范围内")
    }
}

internal object AutomationWorkflowRunner {
    private class Run(val app: Context, val plan: WorkflowQueuePlan, val startFromStepIndex: Int, val recoverySessionId: String?) {
        var notifiedRecovery: String? = null
        val runId = java.util.UUID.randomUUID().toString()
        val history = WorkflowRunHistoryStore(app.filesDir)
        val startedAtMs = System.currentTimeMillis()
        val control = WorkflowExecutionControl()
        val outcomes = linkedMapOf<Int, WorkflowStepOutcome>()
        var item = plan.first
        var index = 0
        var homing = false
        var session: SurfaceSession? = null
        var result: WorkflowExecutionResult? = null
        var finishedAtMs: Long? = null
        val recovered = mutableMapOf<Pair<String, String>, String>()
    }

    private val worker = Executors.newSingleThreadExecutor()
    private var current: Run? = null
    private var canvas: WorkflowExecutionControl? = null

    fun isRunning() = synchronized(workflowActivityLock) { WorkflowDraftRelay.isBusy() || canvas != null || current?.let { it.result == null } == true || MaaAutomationRunner.isRunning() }

    fun start(context: Context, workflowId: String, showOverlay: Boolean = false, startFromStepIndex: Int = 0,
              external: Boolean = false, recoverySessionId: String? = null, expectedRevision: String? = null) =
        begin(context, workflowId, null, showOverlay, startFromStepIndex, external, recoverySessionId, expectedRevision)

    fun startQueue(context: Context, packageName: String, showOverlay: Boolean = false, external: Boolean = false, recoverySessionId: String? = null) =
        begin(context, null, packageName, showOverlay, 0, external, recoverySessionId)

    private fun begin(context: Context, id: String?, pkg: String?, overlay: Boolean, start: Int, external: Boolean, recoverySessionId: String?, expectedRevision: String? = null): JSONObject =
        synchronized(workflowActivityLock) {
            if (isRunning() || VirtualScreenWorkflowRecorder.isBusy()) workflowBusy()
            val app = context.applicationContext
            val store = AutomationWorkflowPreferences.from(app)
            val plan = synchronized(AutomationWorkflowStore.lock) {
                val snapshot = WorkflowQueuePlan.load(store, id, pkg, external)
                // 必须在取执行计划的同一把锁内复核用户刚确认的版本，避免检查后仍被替换。
                if (expectedRevision != null && snapshot.first.revision != expectedRevision) {
                    throw AutomationWorkflowException("WORKFLOW_CHANGED", "工作流已变更，请刷新")
                }
                if (start !in snapshot.first.steps.indices) workflowInvalid("运行起点")
                requireWorkflowAccess(app, snapshot.first.packageName)
                WorkflowFiles.pinned.addAll(snapshot.all.flatMap { it.imageNames() })
                snapshot
            }
            // 应用内运行不猜测收件会话。没有本次授权时仍可纯本地运行，不进入无人接收的等待。
            fun local(flow: AutomationWorkflow) = if (flow.harnessCallable && (external || recoverySessionId != null) &&
                plan.config?.harnessCallable != false) flow else flow.withoutAiRecovery()
            val run = Run(app, plan.copy(items = plan.items.map(::local), homing = plan.homing?.let(::local)), start, recoverySessionId)
            current = run
            runCatching {
                run.history.begin(run.runId, workflowJson(
                    "source" to "native_workflow",
                    "mode" to if (plan.config != null) "workflow_queue" else "workflow",
                    "status" to "running",
                    "startedAtMs" to run.startedAtMs,
                    "packageName" to plan.first.packageName,
                    "taskName" to plan.first.name,
                    "taskIndex" to 0,
                    "taskTotal" to plan.items.size,
                    "workflowId" to plan.first.id,
                ))
            }
            run.control.onRecovered = { step ->
                synchronized(workflowActivityLock) { run.recovered[run.item.id to step] = run.item.revision }
            }
            worker.execute { execute(run, store, overlay) }
            if (external) externalState() else snapshotJson()
        }

    private fun execute(run: Run, store: AutomationWorkflowStorage, overlay: Boolean) {
        val host = AndroidWorkflowHost(run.app, overlay, run.control)
        var saved = true
        val result = try {
            WorkflowQueueExecutor(host, run.control).execute(run.plan, run.startFromStepIndex,
                entered = { index, flow, home, session ->
                    synchronized(workflowActivityLock) {
                        run.item = flow
                        run.session = session
                        run.index = index
                        run.homing = home
                        run.outcomes.clear()
                    }
                    if (flow.surface == "main_screen") {
                        MainScreenTaskTracker.onMainScreenWorkflowUpdated(
                            run.app, "running", 0, flow.steps.size, SystemClock.elapsedRealtime(),
                        )
                    }
                    runCatching {
                        run.history.update(run.runId, workflowJson(
                            "taskName" to flow.name, "taskIndex" to index, "taskTotal" to run.plan.items.size,
                        ))
                        run.history.append(run.runId, workflowJson(
                            "atMs" to System.currentTimeMillis(),
                            "task" to flow.name,
                            "node" to flow.id,
                            "event" to if (home) "ENTER_HOMING" else "ENTER_WORKFLOW",
                            "tier" to "",
                            "detail" to flow.revision,
                            "score" to null,
                        ))
                    }
                }, outcome = { step ->
                    synchronized(workflowActivityLock) {
                        run.outcomes.remove(step.stepIndex)
                        run.outcomes[step.stepIndex] = step
                    }
                    if (run.item.surface == "main_screen") {
                        MainScreenTaskTracker.onMainScreenWorkflowUpdated(
                            context = run.app,
                            status = if (run.control.recovery != null) "waiting_ai" else if (run.control.paused) "paused" else "running",
                            stepDone = (step.stepIndex + 1).coerceAtLeast(0),
                            stepTotal = run.item.steps.size,
                            nowElapsedMs = MainScreenTaskTracker.safeElapsedRealtimeMs(),
                            tapX = step.resolvedX,
                            tapY = step.resolvedY,
                        )
                    }
                    runCatching {
                        run.history.append(run.runId, workflowJson(
                            "atMs" to System.currentTimeMillis(),
                            "task" to run.item.name,
                            "node" to step.stepId,
                            "event" to step.status,
                            "tier" to "",
                            "detail" to (step.errorCode ?: step.matchedBy ?: ""),
                            "score" to null,
                        ))
                    }
                }, finished = { flow, status ->
                    if (!runCatching { AutomationWorkflowStore.updateRunOutcome(store, flow.id, status.status, System.currentTimeMillis()) }
                            .getOrDefault(false)) saved = false
                })
        } catch (_: WorkflowCancelled) {
            WorkflowExecutionResult("cancelled")
        } catch (failure: AutomationWorkflowException) {
            WorkflowExecutionResult("failed", failure.code, failure.message)
        } catch (_: Exception) {
            WorkflowExecutionResult("failed", "AUTOMATION_WORKFLOW_ACTION_FAILED", "工作流动作执行失败")
        }
        runCatching {
            PrivateAuditLog(run.app).record(AuditEvent.AUTOMATION_WORKFLOW_RUN, when (result.status) {
                "completed" -> AuditResult.SUCCEEDED
                "cancelled" -> AuditResult.CANCELLED
                else -> AuditResult.FAILED
            }, "AUTOMATION_WORKFLOW_RUN_${result.status.uppercase(java.util.Locale.ROOT)}")
        }
        synchronized(AutomationWorkflowStore.lock) { WorkflowFiles.pinned.clear() }
        synchronized(workflowActivityLock) {
            run.finishedAtMs = System.currentTimeMillis()
            run.result = if (!saved && result.errorCode == null) result.copy(
                errorCode = "AUTOMATION_WORKFLOW_STORAGE_FAILED", errorMessage = "无法保存工作流运行结果",
            ) else result
        }
        val finished = run.result ?: result
        if (run.item.surface == "main_screen") {
            MainScreenTaskTracker.onMainScreenWorkflowUpdated(
                context = run.app,
                status = finished.status,
                stepDone = run.outcomes.size,
                stepTotal = run.item.steps.size,
                nowElapsedMs = MainScreenTaskTracker.safeElapsedRealtimeMs(),
                errorCode = finished.errorCode,
            )
        }
        runCatching {
            run.history.finish(
                runId = run.runId,
                status = finished.status,
                errorCode = finished.errorCode,
                errorMessage = finished.errorMessage,
                updated = workflowJson(
                    "taskName" to run.item.name,
                    "taskIndex" to run.index,
                    "taskTotal" to run.plan.items.size,
                ),
                finishedAtMs = run.finishedAtMs ?: System.currentTimeMillis(),
            )
        }
    }

    fun <T> canvasAction(app: Context, pkg: String, action: (WorkflowExecutionControl) -> T): T {
        val control = synchronized(workflowActivityLock) {
            if (isRunning() || VirtualScreenWorkflowRecorder.isBusy()) workflowBusy()
            requireWorkflowAccess(app, pkg)
            WorkflowExecutionControl().also { canvas = it }
        }
        return try { action(control) } finally { synchronized(workflowActivityLock) { canvas = null } }
    }

    fun pause() = synchronized(workflowActivityLock) {
        // 画布没有单独的恢复句柄；暂停时取消单步，不能让其永久占住运行闸门。
        canvas?.stop()
        current?.takeIf { it.result == null }?.let { activeRun ->
            activeRun.control.pause()
            if (activeRun.item.surface == "main_screen") {
                MainScreenTaskTracker.onMainScreenWorkflowUpdated(
                    activeRun.app, "paused", activeRun.outcomes.size, activeRun.item.steps.size, MainScreenTaskTracker.safeElapsedRealtimeMs(),
                )
            }
        }
        snapshotJson()
    }
    fun resume() = change {
        current?.takeIf { run -> run.result == null }?.let { run ->
            requireWorkflowAccess(run.app, run.item.packageName)
            if (run.item.surface == "main_screen") {
                MainScreenTaskTracker.onMainScreenWorkflowUpdated(
                    run.app, "running", run.outcomes.size, run.item.steps.size, MainScreenTaskTracker.safeElapsedRealtimeMs(),
                )
            }
        }
        it.resume()
    }
    fun stop() = change { it.stop() }
    fun skipCurrentWorkflowInQueue(): JSONObject = synchronized(workflowActivityLock) {
        val run = current?.takeIf { it.result == null && it.plan.config != null && !it.control.cancelled } ?: workflowInvalid("当前队列")
        requireWorkflowAccess(run.app, run.item.packageName)
        run.control.skip()
        snapshotJson()
    }
    private fun change(operation: (WorkflowExecutionControl) -> Unit): JSONObject = synchronized(workflowActivityLock) {
        current?.takeIf { it.result == null }?.let { operation(it.control) }
        canvas?.let(operation)
        snapshotJson()
    }

    // 接手动作复用原有设备桥及其权限检查，每一步都要等本地扫描确认后再放行下一步。
    fun beginRecoveryAction(command: String, param: String): WorkflowRecovery? = synchronized(workflowActivityLock) {
        val run = current?.takeIf { it.result == null } ?: return@synchronized null
        val virtual = command == "virtualScreenAction"
        val request = runCatching { JSONObject(param) }.getOrNull()
        if (virtual && request?.optString("action") in setOf("tree", "state", "observe")) return@synchronized null
        val flow = run.item
        val recovery = run.control.recovery ?: run {
            if (flow.hasAiRecovery() && virtual == (flow.surface == "virtual_screen")) workflowBusy()
            return@synchronized null
        }
        requireWorkflowAccess(run.app, flow.packageName)
        val validTarget = if (virtual) flow.surface == "virtual_screen" && request?.optString("sessionId") == run.session?.sessionId &&
            request?.optString("action") in setOf("tap", "long_press", "swipe", "text", "back", "node_click", "node_long_click", "node_scroll")
        else flow.surface == "main_screen" && command == "accessibilityAction" && request?.optString("packageName") == flow.packageName
        if (!validTarget || !externallyAllowed(run) || run.control.paused || run.control.cancelled ||
            virtual && VirtualScreenService.current?.state()?.let { state ->
                state.optString("sessionId") == run.session?.sessionId &&
                    state.optString("targetPackage", state.optString("packageName")) == flow.packageName
            } != true) {
            throw AutomationWorkflowException("AUTOMATION_RECOVERY_DENIED", "当前工作流未授权此接手动作")
        }
        recovery.beginAction()
        recovery
    }

    fun patchRevision(flow: AutomationWorkflow, step: String): String = synchronized(workflowActivityLock) {
        val run = current?.takeIf { it.item.packageName == flow.packageName && !it.control.cancelled }
            ?: workflowInvalid("接手记录")
        run.recovered[flow.id to step] ?: workflowInvalid("尚未命中接手后的下游锚点")
    }

    private fun externallyAllowed(run: Run): Boolean {
        val store = AutomationWorkflowPreferences.from(run.app)
        val live = AutomationWorkflowStore.get(store, run.item.id) ?: return false
        return run.item.harnessCallable && live.harnessCallable && live.packageName == run.item.packageName &&
            (run.plan.config == null || run.plan.config.harnessCallable && AutomationWorkflowStore.getQueue(store, live.packageName).harnessCallable)
    }

    /** 本机发起的回放只通知用户本次明确选择的会话。人工模式在确认恢复之前不投递。 */
    fun claimRecovery(): JSONObject? = synchronized(workflowActivityLock) {
        val run = current?.takeIf { it.result == null && !it.control.paused && !it.control.cancelled } ?: return@synchronized null
        val session = run.recoverySessionId ?: return@synchronized null
        val recovery = run.control.recovery ?: return@synchronized null
        if (run.notifiedRecovery == recovery.id || recovery.used >= recovery.limit || !externallyAllowed(run)) return@synchronized null
        requireWorkflowAccess(run.app, run.item.packageName)
        run.notifiedRecovery = recovery.id
        workflowJson("pending" to true, "kind" to "recovery", "id" to recovery.id, "sessionId" to session)
    }

    fun externalState(stop: Boolean = false): JSONObject = synchronized(workflowActivityLock) {
        val run = current ?: return@synchronized workflowJson("active" to false, "status" to "idle")
        if (!externallyAllowed(run)) {
            return@synchronized workflowJson("active" to false, "status" to "idle")
        }
        if (stop && run.result == null) run.control.stop()
        if (!stop) requireWorkflowAccess(run.app, run.item.packageName)
        snapshotJson().apply {
            remove("steps")
            remove("lastErrorMessage")
            put("runId", run.runId)
            put("packageName", run.item.packageName)
            put("surface", run.item.surface)
            put("aiRecoveryMode", run.control.recovery?.mode ?: run.item.aiRecoveryMode)
            put("aiSavePatch", run.item.aiSavePatch)
            put("recoveryId", run.control.recovery?.id ?: JSONObject.NULL)
        }
    }

    fun snapshotJson(): JSONObject = synchronized(workflowActivityLock) {
        val run = current
        val last = run?.outcomes?.values?.lastOrNull()
        val recovery = run?.control?.recovery
        val active = run != null && run.result == null
        workflowJson("active" to active, "workflowId" to run?.item?.id, "revision" to run?.item?.revision, "status" to when {
            run == null -> "idle"
            run.result != null -> run.result?.status
            run.control.cancelled -> "stopping"
            run.control.paused -> "paused"
            recovery != null -> "waiting_ai"
            else -> "running"
        }, "startedAtMs" to run?.startedAtMs, "finishedAtMs" to run?.finishedAtMs,
            "startFromStepIndex" to run?.startFromStepIndex, "currentStepIndex" to last?.stepIndex,
            "queueActive" to (active && run?.plan?.config != null), "queuePackageName" to run?.plan?.config?.packageName,
            "queueTotal" to (run?.plan?.takeIf { it.config != null }?.items?.size ?: 0), "queueCurrentIndex" to (run?.index ?: 0),
            "queueHomingActive" to (active && run?.homing == true), "waitingAi" to (recovery != null), "waitingAiStepId" to recovery?.stepId,
            "waitingAiAnchorIds" to JSONArray(recovery?.anchorIds.orEmpty()), "aiStepsRemaining" to (recovery?.let { it.limit - it.used } ?: 0),
            "lastErrorCode" to (run?.result?.errorCode ?: last?.errorCode), "lastErrorMessage" to run?.result?.errorMessage,
            "steps" to JSONArray(run?.outcomes?.values.orEmpty().map {
                workflowJson("stepIndex" to it.stepIndex, "stepId" to it.stepId, "status" to it.status, "matchedBy" to it.matchedBy,
                    "matchedText" to it.matchedText, "resolvedX" to it.resolvedX, "resolvedY" to it.resolvedY, "errorCode" to it.errorCode)
            }))
    }
}

/** 每轮分支只取一帧，局部识别结果按原始像素区域复用，关闭时交还这一帧的位图。 */
internal class WorkflowFrameSample(
    private val session: SurfaceSession, timeoutMs: Long, acquire: () -> Bitmap?,
    private val nodeProbe: (WorkflowNodeSelector) -> A11yActionOutcome? = { null },
) : WorkflowSample {
    private val deadline = SystemClock.elapsedRealtime() + timeoutMs
    private val image = lazy(acquire)
    private val regions = mutableMapOf<OcrRect, OcrRecognitionResult>()
    override val pixels by lazy { image.value?.workflowPixels() }
    override val ocr by lazy {
        image.value?.let { MlKitVirtualScreenOcrEngine.recognize(it, (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(1)) }
            ?: OcrRecognitionResult(false, emptyList(), session.width, session.height, MlKitVirtualScreenOcrEngine.ENGINE,
                if (session.displayId != 0 || Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) "AUTOMATION_WORKFLOW_FRAME_PENDING" else null)
    }
    override fun ocrIn(area: OcrRect): OcrRecognitionResult = regions.getOrPut(area) {
        val source = image.value
        // 取帧失败时共用失败结果；有帧就只能识别选区，不向整屏回退。
        if (source == null) ocr else MlKitVirtualScreenOcrEngine.recognizeRegion(source, area, deadline - SystemClock.elapsedRealtime())
    }
    override fun outlinedOcrIn(area: OcrRect) = image.value?.let {
        MlKitVirtualScreenOcrEngine.recognizeRegion(it, area, deadline - SystemClock.elapsedRealtime(), outlined = true)
    }
    override fun probe(selector: WorkflowNodeSelector) = nodeProbe(selector)
    override fun close() {
        regions.clear()
        if (image.isInitialized()) image.value?.recycle()
    }
}

internal class AndroidWorkflowHost(
    private val context: Context, private val showOverlay: Boolean, private val control: WorkflowExecutionControl,
    private val existingOnly: Boolean = false,
    private val preferredSpec: VirtualScreenSpec? = null,
) : WorkflowExecutionHost {
    private lateinit var targetPackage: String
    private var canvas: VirtualScreenSpec? = null

    override fun prepareSurface(workflow: AutomationWorkflow): SurfaceSession {
        targetPackage = workflow.packageName
        checkAccess()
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
        canvas = if (workflow.screenWidth > 0 && workflow.screenHeight > 0) {
            VirtualScreenStart.workflow(workflow.screenWidth, workflow.screenHeight, VirtualScreenPreferences.read(context))
                ?: throw AutomationWorkflowException("AUTOMATION_WORKFLOW_SCREEN_MISMATCH", "录制画布超出副屏尺寸限制，请重新框选")
        } else null
        val startSpec = canvas ?: preferredSpec
        var state = VirtualScreenService.current?.state()
        if (state?.optBoolean("active") == true) {
            if (packageOf(state) != targetPackage) surfaceError("其他应用正在使用副屏，请结束原副屏后重试")
            canvas?.requireWorkflowSize(state.optInt("width"), state.optInt("height"))
        }
        if (state?.optBoolean("active") != true || packageOf(state) != targetPackage || showOverlay ||
            state.optString(VirtualScreenPolicy.VIRTUAL_FOREGROUND_PACKAGE_FIELD).let { it.isNotEmpty() && it != targetPackage }) {
            if (existingOnly || state?.optBoolean("active") != true && !workflow.autoLoadOnStart) surfaceError("副屏尚未启动")
            val result = VirtualScreenAgentStarter.start(context, workflowJson("packageName" to targetPackage,
                "switchIfActive" to false, "showOverlay" to showOverlay, "waitReadyMs" to 10000).toString(), startSpec)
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
                    canvas?.requireWorkflowSize(session.width, session.height)
                    if (explicitLaunch) {
                        if (!launchApp(session, targetPackage, workflow.componentName)) surfaceError("无法打开指定副屏组件")
                        explicitLaunch = false
                    }
                    if (existingOnly) return liveSurface(session)
                    if (runCatching { service.screenshot(session.sessionId, fromAi = false).isNotEmpty() }.getOrDefault(false)) {
                        return liveSurface(session)
                    }
                }
            }
        } while (nowMs() < frameDeadline && sleepInterruptible(150))
        surfaceError("副屏首帧未就绪")
    }

    private fun checkAccess() {
        control.checkpoint()
        requireWorkflowAccess(context, targetPackage)
    }

    override fun liveSurface(session: SurfaceSession): SurfaceSession {
        checkAccess()
        if (session.displayId == 0) return mainSession()
        val live = sessionOf(virtualService(session).state())
        canvas?.requireWorkflowSize(live.width, live.height)
        return live.takeIf { it.width > 0 && it.height > 0 } ?: session
    }

    fun bitmap(session: SurfaceSession, timeoutMs: Long): Bitmap? {
        checkAccess()
        if (session.displayId == 0) return mainScreenshot(timeoutMs)
        val service = virtualService(session)
        if (!virtualWindowAllowed(session)) return null
        var bytes: ByteArray? = null
        var lastError: String? = null
        for (attempt in 0 until 3) {
            try {
                bytes = service.screenshot(session.sessionId, fromAi = false)
                break
            } catch (e: Exception) {
                lastError = "${e.javaClass.simpleName}:${e.message.orEmpty().take(80)}"
                val transient = e.message.orEmpty().let { "尚未完成" in it || "未就绪" in it || "STALE_FRAME" in it || "VIRTUAL_SCREEN_BUSY" in it }
                if (!transient || attempt == 2 || !sleepInterruptible(60)) break
            }
        }
        if (bytes == null) {
            runCatching { android.util.Log.i("MaaAutomation", "event=FRAME_NULL reason=$lastError") }
            return null
        }
        if (!virtualWindowAllowed(session)) return null
        virtualService(session)
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }) ?: return null
        // 统一采样和点击的坐标系；缓冲尺寸与显示一致时不重采样。
        if (bitmap.width == session.width && bitmap.height == session.height) return bitmap
        return try {
            if (session.width <= 0 || session.height <= 0 || session.width.toLong() * session.height > 2_073_600) return null
            Bitmap.createScaledBitmap(bitmap, session.width, session.height, true)
        } finally { bitmap.recycle() }
    }

    override fun captureOcr(session: SurfaceSession): OcrRecognitionResult = captureOcr(session, 5_000)
    override fun captureOcr(session: SurfaceSession, timeoutMs: Long) = sample(session, timeoutMs).use { it.ocr }

    override fun sample(session: SurfaceSession, timeoutMs: Long): WorkflowSample {
        val nodes by lazy { snapshotNodes(session) }
        return WorkflowFrameSample(session, timeoutMs, { bitmap(session, timeoutMs) }) { selector ->
            nodes.firstOrNull { it.first.matches(selector) }?.second
        }
    }

    private fun WorkflowNodeSelector.matches(wanted: WorkflowNodeSelector) =
        (wanted.viewId == null || wanted.viewId == viewId) && (wanted.text == null || wanted.text == text) &&
        (wanted.textContains == null || text.orEmpty().contains(wanted.textContains)) &&
        (wanted.desc == null || wanted.desc == desc) && (wanted.className == null || wanted.className == className)

    private fun snapshotNodes(session: SurfaceSession): List<Pair<WorkflowNodeSelector, A11yActionOutcome>> {
        val root = DeepSeekAccessibilityService.current()?.workflowRoot(session.displayId, targetPackage) ?: return emptyList()
        val nodes = mutableListOf<Pair<WorkflowNodeSelector, A11yActionOutcome>>()
        var remaining = 500
        fun visit(node: AccessibilityNodeInfo, depth: Int) {
            if (remaining-- <= 0 || depth > 32 || node.packageName?.toString() != targetPackage || node.isPassword) return
            if (node.isVisibleToUser && node.isEnabled) {
                val text = node.text?.toString().orEmpty().take(512)
                val bounds = android.graphics.Rect().also(node::getBoundsInScreen)
                nodes.add(WorkflowNodeSelector(node.viewIdResourceName, text, desc = node.contentDescription?.toString()?.take(512),
                    className = node.className?.toString()) to A11yActionOutcome(true, text.take(200), bounds.centerX(), bounds.centerY()))
            }
            for (i in 0 until minOf(node.childCount, remaining.coerceAtLeast(0))) {
                val child = node.getChild(i) ?: continue
                try { visit(child, depth + 1) } finally { child.recycle() }
            }
        }
        try { visit(root, 0) } finally { root.recycle() }
        return nodes
    }

    private val templates = object : android.util.LruCache<String, WorkflowPixels>(2_000_000) {
        override fun sizeOf(key: String, value: WorkflowPixels) = value.pixels.size
    }
    override fun template(name: String): WorkflowPixels? {
        templates.get(name)?.let { return it }
        val bytes = WorkflowFiles(context.filesDir).readImage(name) ?: return null
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
        return try { bitmap.workflowPixels().also { templates.put(name, it) } } finally { bitmap.recycle() }
    }

    override fun performA11yAction(session: SurfaceSession, selector: WorkflowNodeSelector, action: String): A11yActionOutcome {
        checkAccess()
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
        checkAccess()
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
        checkAccess()
        if (session.displayId > 0) return virtualAction(session, "back")
        val service = DeepSeekAccessibilityService.current() ?: return false
        return mainReady(service) && service.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
    }

    override fun launchApp(session: SurfaceSession, packageName: String, componentName: String?): Boolean {
        checkAccess()
        if (packageName != targetPackage) return false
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

    private fun mainReady(service: DeepSeekAccessibilityService) = service.workflowRoot(0, targetPackage)?.let { it.recycle(); true } ?: false

    private fun mainSession(): SurfaceSession {
        val display = context.getSystemService(DisplayManager::class.java)?.getDisplay(0)
        val metrics = android.util.DisplayMetrics()
        display?.getRealMetrics(metrics)
        return SurfaceSession("main_screen", 0, metrics.widthPixels, metrics.heightPixels)
    }

    private fun virtualService(session: SurfaceSession): VirtualScreenService {
        checkAccess()
        control.checkpoint()
        val service = VirtualScreenService.current ?: surfaceError("副屏已结束")
        val state = service.state()
        if (state.optString("sessionId") != session.sessionId || state.optInt("displayId") != session.displayId ||
            packageOf(state) != targetPackage || !service.canObserve()) surfaceError("副屏目标或授权已变化")
        canvas?.requireWorkflowSize(state.optInt("width"), state.optInt("height"))
        return service
    }

    private fun virtualAction(session: SurfaceSession, action: String, vararg parameters: Pair<String, Any?>): Boolean {
        val service = virtualService(session)
        val live = sessionOf(service.state())
        if (live.width != session.width || live.height != session.height) surfaceError("识别后副屏尺寸已改变，已取消动作")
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
        checkAccess()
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
