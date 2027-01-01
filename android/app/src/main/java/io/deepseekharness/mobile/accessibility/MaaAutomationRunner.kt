package io.deepseekharness.mobile.accessibility

import android.content.Context
import android.graphics.BitmapFactory
import io.deepseekharness.mobile.OverlayBallService
import io.deepseekharness.mobile.overlay.OverlayCoordinator
import io.deepseekharness.mobile.runtime.audit.AuditEvent
import io.deepseekharness.mobile.runtime.audit.AuditResult
import io.deepseekharness.mobile.runtime.audit.PrivateAuditLog
import io.deepseekharness.mobile.virtualscreen.VirtualScreenPreferences
import io.deepseekharness.mobile.virtualscreen.VirtualScreenService
import io.deepseekharness.mobile.virtualscreen.VirtualScreenSpec
import io.deepseekharness.mobile.virtualscreen.VirtualScreenStart
import io.deepseekharness.mobile.virtualscreen.VirtualScreenWorkflowRecorder
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/**
 * MAA v2 资源包 + 多应用连续批跑统一执行协调器。
 *
 * 与 [AutomationWorkflowRunner] 共享同一把 [workflowActivityLock] 与全局单执行槽，
 * 确保任意时刻只有一条自动化流在驱动屏幕。
 */
internal object MaaAutomationRunner {
    private class ActiveRun(
        val app: Context,
        val mode: String, // "single_task" | "single_app" | "multi_app"
        val items: List<MultiAppBatchItem>,
        val policy: AutomationFallbackPolicy,
        val recoverySessionId: String?,
        val external: Boolean = false,
    ) {
        val runId: String = java.util.UUID.randomUUID().toString()
        val history = WorkflowRunHistoryStore(app.filesDir)
        val failures = WorkflowFailureStore(app.filesDir)
        val control = WorkflowExecutionControl()
        var notifiedRecovery: String? = null
        var activeSession: SurfaceSession? = null
        var activePolicy: AutomationFallbackPolicy? = null
        val itemStatuses = items.map { "pending" }.toMutableList()
        val itemErrors = items.map<MultiAppBatchItem, String?> { null }.toMutableList()
        val logs = AutomationTaskLogBuffer(400) { entry -> history.append(runId, entry) }
        var batchIndex = 0
        var taskIndex = 0
        var taskTotal = 0
        var activeTaskName = ""
        var activePackageId: String? = null
        var activePackageName = items.firstOrNull()?.packageName.orEmpty()
        var activeNode = ""
        var focusText = ""
        var candidates: List<String> = emptyList()
        var lastHit: JSONObject? = null
        var jumpBackDepth = 0
        var fallbackTier = ""
        var waitElapsedMs: Long? = null
        var waitRemainingMs: Long? = null
        var waitAttempt = 0
        var waitAttempts = 0
        var waitTimeoutMs: Long? = null
        var failureCount = 0
        var waitProgressTick = 0
        var startedAtMs = System.currentTimeMillis()
        var finishedAtMs: Long? = null
        var result: WorkflowExecutionResult? = null
    }

    private val worker = Executors.newSingleThreadExecutor()
    private var current: ActiveRun? = null

    fun isRunning(): Boolean = synchronized(workflowActivityLock) {
        current?.let { it.result == null } == true
    }

    private fun anyRunnerBusy(): Boolean = synchronized(workflowActivityLock) {
        AutomationWorkflowRunner.isRunning() || VirtualScreenWorkflowRecorder.isBusy()
    }

    fun startSingle(
        context: Context,
        packageId: String,
        taskName: String?,
        mode: String, // "single_task" | "single_app"
        showOverlay: Boolean = true,
        forceSwitch: Boolean = false,
        recoverySessionId: String? = null,
        external: Boolean = false,
    ): JSONObject {
        val app = context.applicationContext
        val store = MaaResourcePackageStore(app.filesDir)
        val parser = MaaPipelineParser(store.directory(packageId))
        val state = store.state(packageId)
        val pkg = state.optString("packageName")
        if (!AccessibilityAutomationPolicy.validPackage(pkg)) {
            throw AutomationWorkflowException("AUTOMATION_WORKFLOW_INVALID", "请先在配置中确认目标应用包名")
        }
        val policy = AutomationFallbackPolicy.fromJson(state.optJSONObject("fallback"))
        if (external && !policy.harnessCallable) {
            throw AutomationWorkflowException("AUTOMATION_WORKFLOW_NOT_CALLABLE", "未授权外部调用该配置包")
        }
        val tasks = if (mode == "single_task") {
            val chosen = taskName?.takeIf { it in parser.tasks } ?: throw AutomationWorkflowException("AUTOMATION_WORKFLOW_NOT_FOUND", "找不到指定任务")
            listOf(chosen)
        } else {
            val selected = state.namesOf("selected").toSet()
            state.namesOf("order").filter { it in selected && it in parser.tasks }
        }
        if (tasks.isEmpty()) {
            throw AutomationWorkflowException("AUTOMATION_NO_TASKS", "当前未勾选任何可执行任务")
        }
        val conflict = checkConflict(pkg, forceSwitch)
        if (conflict != null) {
            return workflowJson("started" to false, "active" to false, "conflict" to conflict.toJson(), "state" to snapshotJson())
        }
        val item = MultiAppBatchItem(
            packageName = pkg,
            kind = "maa",
            packageId = packageId,
            surface = "virtual_screen",
            width = state.optInt("width", 1280),
            height = state.optInt("height", 720),
            taskCount = tasks.size,
        )
        return launchBatchInternal(
            app = app,
            mode = mode,
            items = listOf(item),
            explicitTasks = mapOf(pkg to tasks),
            policy = policy,
            showOverlay = showOverlay,
            forceSwitch = forceSwitch,
            recoverySessionId = recoverySessionId,
            external = external,
        )
    }

    fun startExternal(
        context: Context,
        packageId: String,
        taskName: String?,
        showOverlay: Boolean = false,
    ): JSONObject {
        val started = startSingle(
            context = context,
            packageId = packageId,
            taskName = taskName,
            mode = if (taskName.isNullOrBlank()) "single_app" else "single_task",
            showOverlay = showOverlay,
            forceSwitch = false,
            recoverySessionId = null,
            external = true,
        )
        if (!started.optBoolean("started")) return started
        return externalState(stop = false)
    }

    fun preflightBatch(
        context: Context,
        rawItems: List<MultiAppBatchItem>,
    ): MultiAppPreflightReport {
        val app = context.applicationContext
        val master = DeepSeekAccessibilityService.current()?.currentAutomationRuntime() ?: AutomationControlStore.runtime(app)
        return preflightMultiApp(
            items = rawItems,
            masterRunning = master == AutomationRuntime.RUNNING,
            isAllowed = { pkg -> pkg != app.packageName && AccessibilityAutomationStore.packageAllowed(app, pkg) },
            isPaused = { pkg -> AccessibilityAppConfigStore.isPaused(app, pkg) },
        )
    }

    fun startBatch(
        context: Context,
        rawItems: List<MultiAppBatchItem>,
        policy: AutomationFallbackPolicy,
        showOverlay: Boolean = true,
        recoverySessionId: String? = null,
    ): JSONObject {
        val app = context.applicationContext
        val resolved = resolveBatchItems(app, rawItems)
        val report = preflightBatch(app, resolved)
        if (!report.ok) {
            return workflowJson("started" to false, "preflight" to report.toJson(), "state" to snapshotJson())
        }
        return launchBatchInternal(
            app = app,
            mode = "multi_app",
            items = resolved,
            explicitTasks = emptyMap(),
            policy = policy,
            showOverlay = showOverlay,
            forceSwitch = true, // 已通过用户显式批跑授权
            recoverySessionId = recoverySessionId,
        )
    }

    fun resolveBatchItems(app: Context, requested: List<MultiAppBatchItem>): List<MultiAppBatchItem> {
        val maaStore = MaaResourcePackageStore(app.filesDir)
        val wfStore = AutomationWorkflowPreferences.from(app)
        return requested.map { item ->
            if (item.kind == "maa" && !item.packageId.isNullOrBlank()) {
                val state = maaStore.state(item.packageId)
                val selected = state.namesOf("selected").toSet()
                val order = state.namesOf("order").filter { it in selected }
                item.copy(
                    width = state.optInt("width", item.width),
                    height = state.optInt("height", item.height),
                    taskCount = order.size,
                )
            } else {
                val queue = AutomationWorkflowStore.getQueue(wfStore, item.packageName)
                val items = queue.orderedWorkflowIds.filter { it in queue.selectedWorkflowIds }
                    .mapNotNull { AutomationWorkflowStore.get(wfStore, it) }
                    .filter { it.enabled }
                val first = items.firstOrNull()
                val flowW = first?.screenWidth?.takeIf { it > 0 } ?: 0
                val flowH = first?.screenHeight?.takeIf { it > 0 } ?: 0
                val prefW = if (flowW > 0 && flowH > 0) flowW else queue.preferredWidth.takeIf { it > 0 } ?: 0
                val prefH = if (flowW > 0 && flowH > 0) flowH else queue.preferredHeight.takeIf { it > 0 } ?: 0
                item.copy(
                    surface = first?.surface ?: "virtual_screen",
                    width = prefW,
                    height = prefH,
                    taskCount = items.size,
                )
            }
        }
    }

    private fun checkConflict(requestedPackage: String, forceSwitch: Boolean): VirtualScreenConflict? {
        val state = VirtualScreenService.current?.state() ?: return null
        return detectVirtualScreenConflict(
            active = state.optBoolean("active"),
            occupyingPackage = state.optString("targetPackage", state.optString("packageName")),
            width = state.optInt("width"),
            height = state.optInt("height"),
            requestedPackage = requestedPackage,
            forceSwitch = forceSwitch,
        )
    }

    private fun launchBatchInternal(
        app: Context,
        mode: String,
        items: List<MultiAppBatchItem>,
        explicitTasks: Map<String, List<String>>,
        policy: AutomationFallbackPolicy,
        showOverlay: Boolean,
        forceSwitch: Boolean,
        recoverySessionId: String?,
        external: Boolean = false,
    ): JSONObject = synchronized(workflowActivityLock) {
        if (anyRunnerBusy()) workflowBusy()
        for (item in items) requireWorkflowAccess(app, item.packageName)
        val run = ActiveRun(app, mode, items, policy, recoverySessionId, external)
        runCatching {
            run.history.begin(run.runId, workflowJson(
                "mode" to mode,
                "status" to "running",
                "startedAtMs" to run.startedAtMs,
                "packageName" to run.activePackageName,
                "packageId" to run.activePackageId,
                "taskName" to "",
                "taskIndex" to 0,
                "taskTotal" to items.sumOf { it.taskCount },
                "batchTotal" to items.size,
                "items" to JSONArray(items.map { it.toJson() }),
                "source" to "maa",
                "external" to external,
            ))
        }
        current = run
        syncBallRing("running")
        worker.execute { executeRun(run, explicitTasks, showOverlay, forceSwitch) }
        workflowJson("started" to true, "state" to snapshotJson())
    }

    private fun executeRun(
        run: ActiveRun,
        explicitTasks: Map<String, List<String>>,
        showOverlay: Boolean,
        forceSwitch: Boolean,
    ) {
        val finalResult = try {
            var last = WorkflowExecutionResult("completed")
            for ((idx, item) in run.items.withIndex()) {
                run.control.checkpoint()
                synchronized(workflowActivityLock) {
                    run.batchIndex = idx
                    run.activePackageName = item.packageName
                    run.activePackageId = item.packageId
                    run.itemStatuses[idx] = "running"
                    run.activeNode = ""
                    run.focusText = ""
                    run.candidates = emptyList()
                }
                runCatching {
                    run.history.update(run.runId, workflowJson(
                        "packageName" to item.packageName, "packageId" to item.packageId, "taskName" to "",
                    ))
                }
                if (item.surface == "main_screen" && run.mode == "multi_app") {
                    run.logs.record(item.packageName, "", "MAIN_SCREEN_WARNING", "L4", "将在 3 秒后切到主屏运行")
                    OverlayBallService.showAutomationAlert(run.app, "3 秒后切换到主屏运行 ${item.packageName}")
                    if (!sleepWithCheckpoint(run.control, 3000L)) throw WorkflowCancelled()
                }
                // 跨应用有序换屏：等旧虚拟屏真正释放后再创建下一个应用的新规格副屏。
                if (item.surface == "virtual_screen") {
                    val activePkg = VirtualScreenService.current?.state()?.let {
                        if (it.optBoolean("active")) it.optString("targetPackage", it.optString("packageName")) else null
                    }
                    val activeSpecW = VirtualScreenService.current?.state()?.optInt("width") ?: 0
                    val activeSpecH = VirtualScreenService.current?.state()?.optInt("height") ?: 0
                    val needsSwitch = activePkg != null && (activePkg != item.packageName ||
                        (item.width > 0 && item.height > 0 && (activeSpecW != item.width || activeSpecH != item.height)))
                    if (needsSwitch && (idx > 0 || forceSwitch)) {
                        run.logs.record(item.packageName, "", "DISPLAY_SWITCH", "", "释放旧副屏并切换到 ${item.width}×${item.height}")
                        VirtualScreenService.requestStopAndAwait(run.app, 6_000L)
                    }
                }
                val itemResult = if (item.kind == "maa" && !item.packageId.isNullOrBlank()) {
                    executeMaaItem(run, item, explicitTasks[item.packageName], showOverlay)
                } else {
                    executeNativeItem(run, item, showOverlay)
                }
                synchronized(workflowActivityLock) {
                    run.itemStatuses[idx] = itemResult.status
                    run.itemErrors[idx] = itemResult.errorCode
                }
                last = itemResult
                if (itemResult.status == "cancelled") {
                    last = itemResult
                    break
                }
                if (itemResult.status != "completed" && itemResult.status != "skipped") {
                    val l3 = AutomationFallbackMachine.decideL3(
                        policy = run.policy,
                        appCrashedOrHung = false,
                        restartsUsed = 1,
                        isMultiApp = run.items.size > 1,
                    )
                    synchronized(workflowActivityLock) { run.fallbackTier = l3.tier.name }
                    run.logs.record(item.packageName, run.activeNode, l3.action.name, l3.tier.name, itemResult.errorCode.orEmpty())
                    when (l3.action) {
                        FallbackAction.STOP_ALL -> break
                        FallbackAction.PAUSE_ALL -> {
                            run.control.pause()
                            syncBallRing("paused")
                            OverlayBallService.showAutomationAlert(run.app, "${item.packageName} 执行失败，已暂停批量队列")
                            run.control.checkpoint()
                        }
                        else -> Unit // ISOLATE_NEXT_APP：释放当前副屏并继续下一个
                    }
                }
            }
            last
        } catch (_: WorkflowCancelled) {
            WorkflowExecutionResult("cancelled")
        } catch (failure: AutomationWorkflowException) {
            WorkflowExecutionResult("failed", failure.code, failure.message)
        } catch (_: Exception) {
            WorkflowExecutionResult("failed", "AUTOMATION_WORKFLOW_ACTION_FAILED", "自动化执行失败")
        }
        runCatching {
            PrivateAuditLog(run.app).record(
                AuditEvent.AUTOMATION_WORKFLOW_RUN,
                when (finalResult.status) {
                    "completed", "skipped" -> AuditResult.SUCCEEDED
                    "cancelled" -> AuditResult.CANCELLED
                    else -> AuditResult.FAILED
                },
                "MAA_AUTOMATION_${finalResult.status.uppercase(java.util.Locale.ROOT)}",
            )
        }
        synchronized(workflowActivityLock) {
            run.finishedAtMs = System.currentTimeMillis()
            run.result = finalResult
        }
        runCatching {
            run.history.finish(
                runId = run.runId,
                status = finalResult.status,
                errorCode = finalResult.errorCode,
                errorMessage = finalResult.errorMessage,
                updated = workflowJson(
                    "taskName" to run.activeTaskName,
                    "taskIndex" to run.taskIndex,
                    "taskTotal" to run.taskTotal,
                    "items" to JSONArray(run.items.mapIndexed { idx, item ->
                        item.toJson(run.itemStatuses[idx], run.itemErrors[idx])
                    }),
                ),
                finishedAtMs = run.finishedAtMs ?: System.currentTimeMillis(),
            )
        }
        syncBallRing("idle")
        if (finalResult.status == "failed") {
            OverlayBallService.showAutomationAlert(run.app, finalResult.errorMessage ?: "自动化任务未完成")
        }
    }

    private fun executeMaaItem(
        run: ActiveRun,
        item: MultiAppBatchItem,
        explicitTaskList: List<String>?,
        showOverlay: Boolean,
    ): WorkflowExecutionResult {
        val store = MaaResourcePackageStore(run.app.filesDir)
        val pkgId = checkNotNull(item.packageId)
        val root = store.directory(pkgId)
        val parser = MaaPipelineParser(root)
        val state = store.state(pkgId)
        val selected = state.namesOf("selected").toSet()
        val tasks = explicitTaskList ?: state.namesOf("order").filter { it in selected && it in parser.tasks }
        val policy = AutomationFallbackPolicy.fromJson(state.optJSONObject("fallback"))
        val refW = state.optInt("width", 1280)
        val refH = state.optInt("height", 720)
        val scaleMode = state.optString("scaleMode", "fit")
        val spec = VirtualScreenStart.workflow(refW, refH, VirtualScreenPreferences.read(run.app))
            ?: VirtualScreenSpec.LANDSCAPE_16_9
        val dummyFlow = AutomationWorkflow(
            id = "maa_$pkgId",
            name = item.packageName,
            packageName = item.packageName,
            steps = listOf(WorkflowStep(id = "entry", title = "entry", action = "do_nothing")),
            surface = "virtual_screen",
            screenWidth = if (scaleMode == "strict") spec.widthPx else 0,
            screenHeight = if (scaleMode == "strict") spec.heightPx else 0,
            harnessCallable = policy.harnessCallable,
            aiRecoveryMode = if (policy.failureStrategy == "ai" || policy.externalStrategy == "ai") "auto" else "off",
            aiMaxSteps = policy.aiMaxSteps,
        )
        val host = AndroidWorkflowHost(run.app, showOverlay, run.control, preferredSpec = spec)
        val session = host.prepareSurface(dummyFlow)
        synchronized(workflowActivityLock) {
            run.activeSession = session
            run.activePolicy = policy
        }
        val canvas = MaaCanvas(refW, refH, session, scaleMode)
        val loadTemplate: (String) -> WorkflowPixels? = { name ->
            store.loadTemplateBytes(pkgId, name)?.let { bytes ->
                val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return@let null
                try { bmp.workflowPixels() } finally { bmp.recycle() }
            }
        }
        val aiReady = {
            AutomationFallbackMachine.canAiTakeover(
                harnessRunning = io.deepseekharness.mobile.runtime.RuntimeHost.controllerOrNull() != null,
                externallyAuthorized = policy.harnessCallable,
                recoverySessionId = if (run.external) (run.recoverySessionId ?: "external") else run.recoverySessionId,
            )
        }
        val stopApp: () -> Boolean = {
            runCatching {
                val res = VirtualScreenService.current?.action(
                    workflowJson("sessionId" to session.sessionId, "action" to "stop_app", "package" to item.packageName),
                )
                res != null && !res.has("code")
            }.getOrDefault(false)
        }
        synchronized(workflowActivityLock) { run.taskTotal = tasks.size }
        var lastResult = WorkflowExecutionResult("completed")
        for ((tIdx, taskName) in tasks.withIndex()) {
            run.control.checkpoint()
            synchronized(workflowActivityLock) {
                run.taskIndex = tIdx
                run.activeTaskName = taskName
                run.fallbackTier = ""
            }
            runCatching {
                run.history.update(run.runId, workflowJson(
                    "taskName" to taskName, "taskIndex" to tIdx, "taskTotal" to tasks.size,
                ))
            }
            val plan = parser.compile(taskName, state)
            fun reportTelemetry(reportTask: String, telemetry: JSONObject) {
                val event = telemetry.optString("event")
                val node = telemetry.optString("node")
                val tier = telemetry.optString("tier")
                var recordWait = true
                synchronized(workflowActivityLock) {
                    run.activeNode = node
                    run.focusText = telemetry.optString("focus")
                    run.candidates = telemetry.optJSONArray("candidates")?.let { arr ->
                        List(arr.length()) { arr.optString(it) }
                    }.orEmpty()
                    run.jumpBackDepth = telemetry.optInt("depth")
                    if (tier.isNotEmpty()) run.fallbackTier = tier
                    if (telemetry.has("score") || telemetry.has("roi")) run.lastHit = telemetry
                    if (telemetry.has("waitElapsedMs")) {
                        run.waitElapsedMs = telemetry.optLong("waitElapsedMs")
                        run.waitRemainingMs = telemetry.optLong("waitRemainingMs")
                        run.waitAttempt = telemetry.optInt("waitAttempt")
                        run.waitAttempts = telemetry.optInt("waitAttempts")
                        run.waitTimeoutMs = telemetry.optLong("waitTimeoutMs")
                    }
                    if (event in setOf(
                            "HIT", "ACTION_FAILED", "NODE_FAILED", "MANUAL_PAUSE",
                            "TASK_ERROR", "TASK_SKIPPED", "TASK_UNVERIFIED", "LOOP_DETECTED",
                        )) {
                        run.waitElapsedMs = null
                        run.waitRemainingMs = null
                        run.waitAttempt = 0
                        run.waitAttempts = 0
                        run.waitTimeoutMs = null
                    }
                    if (event == "WAIT") {
                        run.waitProgressTick++
                        recordWait = run.waitProgressTick == 1 || run.waitProgressTick % 5 == 0
                    }
                }
                if (recordWait) {
                    val waitDetail = if (telemetry.has("waitElapsedMs")) {
                        " · 等待 ${telemetry.optLong("waitElapsedMs") / 1000}s/剩余 ${telemetry.optLong("waitRemainingMs") / 1000}s" +
                            " (${telemetry.optInt("waitAttempt")}/${telemetry.optInt("waitAttempts")})"
                    } else ""
                    run.logs.record(
                        task = reportTask,
                        node = node,
                        event = event,
                        tier = tier,
                        detail = telemetry.optString("focus") + waitDetail,
                        score = if (telemetry.has("score")) telemetry.optDouble("score") else null,
                    )
                }
                if (event in failureEvents) captureFailureFrame(run, host, session, reportTask, telemetry)
                if (event == "MANUAL_PAUSE") {
                    syncBallRing("paused")
                    OverlayBallService.showAutomationAlert(run.app, "$reportTask 在节点 $node 暂停，等待处理")
                }
                val waitLabel = if (telemetry.has("waitElapsedMs")) {
                    " · 等待 ${telemetry.optLong("waitElapsedMs") / 1000}s/剩余 ${telemetry.optLong("waitRemainingMs") / 1000}s" +
                        " (${telemetry.optInt("waitAttempt")}/${telemetry.optInt("waitAttempts")})"
                } else ""
                val candidatesLabel = telemetry.optJSONArray("candidates")?.let { arr ->
                    List(arr.length()) { arr.optString(it) }.filter { it.isNotBlank() }.take(2).joinToString(" / ")
                }.orEmpty().take(60)
                VirtualScreenService.current?.updateAutomationOverlay(
                    status = if (run.control.paused) "paused" else "running",
                    label = "$reportTask · $node" +
                        (if (candidatesLabel.isNotEmpty()) " · 候选: $candidatesLabel" else "") + waitLabel,
                    telemetry = telemetry,
                )
            }
            val engine = MaaPipelineEngine(
                plan = plan,
                host = host,
                control = run.control,
                flow = dummyFlow,
                canvas = canvas,
                policy = policy.toJson(),
                root = root,
                load = loadTemplate,
                guard = { requireWorkflowAccess(run.app, item.packageName) },
                watchdog = { policy.watchdogEnabled },
                aiReady = aiReady,
                stopApp = stopApp,
                report = { telemetry -> reportTelemetry(taskName, telemetry) },
            )
            var taskResult = engine.run()
            // 任务级失败不自动停止/重拉目标应用：重启会退回登录/启动页，后续任务与归位都无法继续，
            // 等于把一次本地失败放大成整条工作流中断。restartOnce 只留给 L3 的崩溃/挂起恢复入口。
            lastResult = taskResult
            if (taskResult.status == "cancelled") return taskResult
            if (taskResult.status == "skipped") {
                run.logs.record(taskName, run.activeNode, "TASK_SKIPPED", "L2", taskResult.errorMessage.orEmpty())
                continue
            }
            if (taskResult.status != "completed") {
                if (policy.failureStrategy == "skip_with_homing") {
                    var homed = !policy.homingOnSkip
                    if (policy.homingOnSkip) {
                        val homingEntry = if ("back" in plan.nodes) "back" else null
                        if (homingEntry == null) {
                            run.logs.record(taskName, run.activeNode, "HOMING_UNAVAILABLE", "L2", "配置包没有 back 归位入口，跳过归位")
                            homed = true
                        } else {
                            run.logs.record(taskName, homingEntry, "HOMING_START", "L2", "跳过失败任务前先归位")
                            val homingEngine = MaaPipelineEngine(
                                plan = plan.copy(entry = homingEntry),
                                host = host,
                                control = run.control,
                                flow = dummyFlow,
                                canvas = canvas,
                                policy = policy.toJson(),
                                root = root,
                                load = loadTemplate,
                                guard = { requireWorkflowAccess(run.app, item.packageName) },
                                watchdog = { policy.watchdogEnabled },
                                aiReady = aiReady,
                                stopApp = stopApp,
                                report = { telemetry -> reportTelemetry("归位 · $taskName", telemetry) },
                            )
                            val homing = homingEngine.run()
                            homed = homing.status == "completed"
                            run.logs.record(
                                taskName, homingEntry,
                                if (homed) "HOMING_OK" else "HOMING_FAILED", "L2",
                                homing.errorCode.orEmpty(),
                            )
                        }
                    }
                    if (homed) {
                        run.logs.record(taskName, run.activeNode, "SKIP_WITH_HOMING", "L2", "已归位，跳过失败任务并继续")
                        continue
                    }
                    // 归位失败不能盲目继续后续任务，交给上层失败策略处理。
                    return WorkflowExecutionResult("failed", "MAA_HOMING_FAILED", "跳过失败任务前归位未完成，停止后续任务")
                }
                return taskResult
            }
        }
        return lastResult
    }

    private fun executeNativeItem(run: ActiveRun, item: MultiAppBatchItem, showOverlay: Boolean): WorkflowExecutionResult {
        val store = AutomationWorkflowPreferences.from(run.app)
        val plan = WorkflowQueuePlan.load(store, null, item.packageName, external = false)
        val preferredSpec = if (item.width > 0 && item.height > 0) {
            VirtualScreenStart.workflow(item.width, item.height, VirtualScreenPreferences.read(run.app))
        } else null
        val host = AndroidWorkflowHost(run.app, showOverlay, run.control, preferredSpec = preferredSpec)
        synchronized(workflowActivityLock) { run.taskTotal = plan.items.size }
        return WorkflowQueueExecutor(host, run.control).execute(
            plan = plan,
            entered = { idx, flow, homing, session ->
                synchronized(workflowActivityLock) {
                    run.activeSession = session
                    run.taskIndex = idx
                    run.activeTaskName = if (homing) "归位 · ${flow.name}" else flow.name
                }
                run.logs.record(flow.name, "", if (homing) "HOMING" else "ENTER_WORKFLOW", "", flow.packageName)
            },
            outcome = { step ->
                // 运行日志会落盘到历史：只保留步骤标识与判定码，不把命中到的屏幕文字写进日志。
                run.logs.record(run.activeTaskName, step.stepId, step.status, "", step.errorCode ?: step.matchedBy.orEmpty())
            },
        )
    }

    private val failureEvents = setOf("ACTION_FAILED", "LOOP_DETECTED", "NODE_FAILED", "EXTERNAL_UNSUPPORTED", "TASK_ERROR")
    private const val MAX_FAILURE_FRAMES = 4

    /** 失败现场：保留最后一帧加密截图与当时的节点、得分、候选和原因；每个运行最多 4 份。 */
    private fun captureFailureFrame(
        run: ActiveRun,
        host: AndroidWorkflowHost,
        session: SurfaceSession,
        taskName: String,
        telemetry: JSONObject,
    ) {
        val index = synchronized(workflowActivityLock) {
            if (run.failureCount >= MAX_FAILURE_FRAMES) return
            run.failureCount++
        }
        val image = runCatching {
            val pixels = host.sample(session, 1500).use { it.pixels } ?: return@runCatching null
            if (pixels.width !in 1..4096 || pixels.height !in 1..4096) return@runCatching null
            val bitmap = android.graphics.Bitmap.createBitmap(
                pixels.pixels, pixels.width, pixels.height, android.graphics.Bitmap.Config.ARGB_8888,
            )
            try {
                val out = java.io.ByteArrayOutputStream()
                bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG, 72, out)
                out.toByteArray().takeIf { it.size in 1..(2 * 1024 * 1024) }
            } finally {
                bitmap.recycle()
            }
        }.getOrNull()
        val meta = runCatching {
            JSONObject(telemetry.toString()).apply {
                put("task", taskName)
                put("atMs", System.currentTimeMillis())
                put("runId", run.runId)
                put("reason", telemetry.optString("focus"))
                if (!has("score")) run.lastHit?.let { put("lastHit", it) }
            }
        }.getOrNull() ?: return
        runCatching { run.failures.save(run.runId, index, meta, image) }
            .onFailure { android.util.Log.w("dsh-maa", "failure artifact save failed", it) }
    }

    fun activeRunId(): String? = synchronized(workflowActivityLock) {
        current?.takeIf { it.result == null }?.runId
    }

    /** 读取已落盘的运行历史摘要；不读取截图，不返回节点脚本细节。 */
    fun history(context: Context, packageId: String?, limit: Int): JSONObject {
        val store = WorkflowRunHistoryStore(context.applicationContext.filesDir)
        return workflowJson("runs" to store.list(limit, packageId, activeRunId()))
    }

    fun historyDetail(context: Context, runId: String, limit: Int): JSONObject {
        val app = context.applicationContext
        val store = WorkflowRunHistoryStore(app.filesDir)
        val detail = store.read(runId, limit, activeRunId())
            ?: throw AutomationWorkflowException("AUTOMATION_HISTORY_NOT_FOUND", "找不到这次运行记录")
        val failures = WorkflowFailureStore(app.filesDir).list(runId)
        return detail.put("failures", failures)
    }

    fun failureFrame(context: Context, runId: String, index: Int): JSONObject {
        val bytes = WorkflowFailureStore(context.applicationContext.filesDir).readFrame(runId, index)
            ?: throw AutomationWorkflowException("AUTOMATION_FAILURE_FRAME_NOT_FOUND", "找不到失败现场截图")
        return workflowJson(
            "runId" to runId,
            "index" to index,
            "mime" to "image/jpeg",
            "base64" to android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP),
        )
    }

    private fun externallyAllowed(run: ActiveRun): Boolean {
        val pkgId = run.activePackageId ?: return false
        return runCatching {
            val state = MaaResourcePackageStore(run.app.filesDir).state(pkgId)
            val livePolicy = AutomationFallbackPolicy.fromJson(state.optJSONObject("fallback"))
            livePolicy.harnessCallable && state.optString("packageName") == run.activePackageName
        }.getOrDefault(false)
    }

    /** 本机发起的 MAA 运行进入 waiting_ai 时，把一次性接手请求投递给用户明确选择的会话。 */
    fun claimRecovery(): JSONObject? = synchronized(workflowActivityLock) {
        val run = current?.takeIf { it.result == null && !it.control.paused && !it.control.cancelled } ?: return@synchronized null
        val session = run.recoverySessionId ?: return@synchronized null
        val recovery = run.control.recovery ?: return@synchronized null
        if (run.notifiedRecovery == recovery.id || recovery.used >= recovery.limit || !externallyAllowed(run)) return@synchronized null
        requireWorkflowAccess(run.app, run.activePackageName)
        run.notifiedRecovery = recovery.id
        workflowJson("pending" to true, "kind" to "recovery", "id" to recovery.id, "sessionId" to session)
    }

    /** AI 在 waiting_ai 期间操作副屏前走统一限步闸门，未授权或非目标副屏一律拒绝。 */
    fun beginRecoveryAction(command: String, param: String): WorkflowRecovery? = synchronized(workflowActivityLock) {
        val run = current?.takeIf { it.result == null } ?: return@synchronized null
        val virtual = command == "virtualScreenAction"
        val request = runCatching { JSONObject(param) }.getOrNull()
        if (virtual && request?.optString("action") in setOf("tree", "state", "observe")) return@synchronized null
        val recovery = run.control.recovery ?: run {
            val aiConfigured = run.activePolicy?.let { it.failureStrategy == "ai" || it.externalStrategy == "ai" } == true
            if (aiConfigured && virtual) workflowBusy()
            return@synchronized null
        }
        requireWorkflowAccess(run.app, run.activePackageName)
        val validTarget = virtual &&
            request?.optString("sessionId") == run.activeSession?.sessionId &&
            request?.optString("action") in setOf("tap", "long_press", "swipe", "text", "back", "node_click", "node_long_click", "node_scroll")
        if (!validTarget || !externallyAllowed(run) || run.control.paused || run.control.cancelled ||
            VirtualScreenService.current?.state()?.let { state ->
                state.optString("sessionId") == run.activeSession?.sessionId &&
                    state.optString("targetPackage", state.optString("packageName")) == run.activePackageName
            } != true) {
            throw AutomationWorkflowException("AUTOMATION_RECOVERY_DENIED", "当前自动化配置包未授权此接手动作")
        }
        recovery.beginAction()
        recovery
    }

    fun hasExternalState(): Boolean = synchronized(workflowActivityLock) {
        val run = current ?: return@synchronized false
        run.activePackageId != null && externallyAllowed(run)
    }

    /** 提供给设备桥的受控进度视图，不含截图、原文或节点脚本细节。 */
    fun externalState(stop: Boolean = false): JSONObject = synchronized(workflowActivityLock) {
        val run = current ?: return@synchronized workflowJson("active" to false, "status" to "idle")
        if (!externallyAllowed(run)) {
            return@synchronized workflowJson("active" to false, "status" to "idle")
        }
        if (stop && run.result == null) {
            run.control.stop()
            syncBallRing("idle")
            VirtualScreenService.current?.updateAutomationOverlay("idle", "", null)
        }
        if (!stop) requireWorkflowAccess(run.app, run.activePackageName)
        val active = run.result == null
        val recovery = run.control.recovery
        val status = when {
            !active -> run.result?.status ?: "idle"
            run.control.cancelled -> "stopping"
            run.control.paused -> "paused"
            recovery != null -> "waiting_ai"
            else -> "running"
        }
        workflowJson(
            "active" to active,
            "kind" to "maa",
            "runId" to run.runId,
            "packageId" to run.activePackageId,
            "packageName" to run.activePackageName,
            "taskName" to run.activeTaskName,
            "taskIndex" to run.taskIndex,
            "taskTotal" to run.taskTotal,
            "activeNode" to run.activeNode,
            "status" to status,
            "surface" to "virtual_screen",
            "waitingAi" to (recovery != null),
            "waitingAiStepId" to (recovery?.stepId ?: JSONObject.NULL),
            "aiRecoveryMode" to (recovery?.mode ?: run.activePolicy?.let {
                if (it.failureStrategy == "ai" || it.externalStrategy == "ai") "auto" else "off"
            } ?: "off"),
            "aiStepsRemaining" to (recovery?.let { (it.limit - it.used).coerceAtLeast(0) } ?: 0),
            "recoveryId" to (recovery?.id ?: JSONObject.NULL),
            "fallbackTier" to run.fallbackTier,
            "lastErrorCode" to (run.result?.errorCode ?: JSONObject.NULL),
        )
    }

    fun pause(): JSONObject = synchronized(workflowActivityLock) {
        current?.takeIf { it.result == null }?.control?.pause()
        syncBallRing("paused")
        VirtualScreenService.current?.updateAutomationOverlay("paused", current?.activeTaskName.orEmpty(), null)
        snapshotJson()
    }

    fun resume(): JSONObject = synchronized(workflowActivityLock) {
        current?.takeIf { it.result == null }?.let { run ->
            requireWorkflowAccess(run.app, run.activePackageName)
            run.control.resume()
            syncBallRing("running")
            VirtualScreenService.current?.updateAutomationOverlay("running", run.activeTaskName, null)
        }
        snapshotJson()
    }

    fun stop(): JSONObject = synchronized(workflowActivityLock) {
        current?.takeIf { it.result == null }?.control?.stop()
        syncBallRing("idle")
        VirtualScreenService.current?.updateAutomationOverlay("idle", "", null)
        snapshotJson()
    }

    fun skipCurrent(): JSONObject = synchronized(workflowActivityLock) {
        current?.takeIf { it.result == null && !it.control.cancelled }?.control?.skip()
        snapshotJson()
    }

    fun snapshotJson(): JSONObject = synchronized(workflowActivityLock) {
        val run = current ?: return@synchronized workflowJson(
            "active" to false,
            "mode" to "single_task",
            "status" to "idle",
            "touchLocked" to false,
            "logs" to JSONArray(),
            "batch" to JSONArray(),
        )
        val active = run.result == null
        val status = when {
            !active -> run.result?.status ?: "idle"
            run.control.cancelled -> "stopping"
            run.control.paused -> "paused"
            run.control.recovery != null -> "waiting_ai"
            else -> "running"
        }
        workflowJson(
            "active" to active,
            "mode" to run.mode,
            "status" to status,
            "touchLocked" to (active && io.deepseekharness.mobile.virtualscreen.VirtualScreenDisplayPolicy.shouldTouchLock(status)),
            "packageName" to run.activePackageName,
            "packageId" to run.activePackageId,
            "taskName" to run.activeTaskName,
            "taskIndex" to run.taskIndex,
            "taskTotal" to run.taskTotal,
            "batchIndex" to run.batchIndex,
            "batchTotal" to run.items.size,
            "batch" to JSONArray(run.items.mapIndexed { idx, item -> item.toJson(run.itemStatuses[idx], run.itemErrors[idx]) }),
            "activeNode" to run.activeNode,
            "focus" to run.focusText,
            "candidates" to JSONArray(run.candidates),
            "lastHit" to run.lastHit,
            "jumpBackDepth" to run.jumpBackDepth,
            "fallbackTier" to run.fallbackTier,
            "waitElapsedMs" to run.waitElapsedMs,
            "waitRemainingMs" to run.waitRemainingMs,
            "waitAttempt" to run.waitAttempt,
            "waitAttempts" to run.waitAttempts,
            "waitTimeoutMs" to run.waitTimeoutMs,
            "failureCount" to run.failureCount,
            "waitingAi" to (run.control.recovery != null),
            "startedAtMs" to run.startedAtMs,
            "finishedAtMs" to run.finishedAtMs,
            "lastErrorCode" to run.result?.errorCode,
            "lastErrorMessage" to run.result?.errorMessage,
            "logs" to run.logs.snapshot(),
        )
    }

    private fun syncBallRing(status: String) {
        val ring = OverlayCoordinator.ringForAutomationStatus(status)
        OverlayBallService.updateAutomationRing(ring)
    }

    private fun sleepWithCheckpoint(control: WorkflowExecutionControl, ms: Long): Boolean {
        val deadline = System.currentTimeMillis() + ms
        while (!control.cancelled && System.currentTimeMillis() < deadline) {
            control.checkpoint()
            Thread.sleep(minOf(100L, (deadline - System.currentTimeMillis()).coerceAtLeast(1L)))
        }
        return !control.cancelled
    }
}
