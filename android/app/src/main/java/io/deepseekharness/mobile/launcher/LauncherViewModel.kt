package io.deepseekharness.mobile.launcher

import android.app.Application
import android.content.Intent
import android.os.SystemClock
import androidx.lifecycle.AndroidViewModel
import io.deepseekharness.mobile.ExternalBrowsers
import io.deepseekharness.mobile.AppLanguage
import io.deepseekharness.mobile.SessionCatalog
import io.deepseekharness.mobile.SessionDeletion
import io.deepseekharness.mobile.accessibility.*
import io.deepseekharness.mobile.runtime.*
import io.deepseekharness.mobile.overlay.OverlayBallPolicy
import io.deepseekharness.mobile.overlay.OverlayBallPreferences
import io.deepseekharness.mobile.OverlayBallService
import io.deepseekharness.mobile.runtime.audit.AuditEvent
import io.deepseekharness.mobile.runtime.diagnostics.ClientIncidentLog
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticPolicy
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticState
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticText
import io.deepseekharness.mobile.virtualscreen.VirtualScreenPreferences
import io.deepseekharness.mobile.virtualscreen.VirtualScreenSettings
import io.deepseekharness.mobile.virtualscreen.VirtualScreenService
import io.deepseekharness.mobile.runtime.renderer.RenderTarget
import io.deepseekharness.mobile.runtime.renderer.PageAppearance
import io.deepseekharness.mobile.runtime.renderer.PageAppearanceStore
import io.deepseekharness.mobile.shizuku.ShizukuAutoConnect
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import org.json.JSONObject
import java.util.concurrent.Executor

internal data class OverlayOptions(val edge: OverlayBallPolicy.OverlayEdgeStyle, val size: OverlayBallPolicy.OverlayBallSize,
                                  val mode: OverlayBallPolicy.OverlayCompletionMode)

/** 选浏览器之前不申请会话凭据，取消也不会启动本机服务。 */
internal class BrowserPrompt(val choices: List<ExternalBrowsers.Browser>, val sessionId: String?) {
    fun accepts(name: String) = ExternalBrowsers.isSelectable(name) && choices.any { it.packageName == name }
}

internal data class LauncherState(
    val status: RuntimeStateSnapshot? = null,
    val settings: RuntimeSettings? = null,
    val catalog: CatalogSnapshot? = null,
    val appearance: PageAppearance? = null,
    val cleanup: CleanupSummary? = null,
    val preserved: PreserveSummary? = null,
    val overlay: OverlayOptions? = null,
    val modelRevision: Long = 0,
    val localVersions: List<RuntimeVersionInfo>? = null,
    val pinned: Set<String> = emptySet(),
    val backups: RuntimeSessionSnapshotState? = null,
    val sessions: JSONObject? = null,
    val updates: JSONObject? = null,
    val downloaded: Boolean = false,
    val restoreCounts: Pair<Int, Int>? = null,
    val task: String? = null,
    val progress: Int? = null,
    val error: String? = null,
    val notice: String? = null,
    val browserPrompt: BrowserPrompt? = null,
    val browser: String? = null,
    val browsers: List<ExternalBrowsers.Browser> = emptyList(),
    val plugins: JSONObject? = null,
    val pluginStore: PluginStoreCatalog? = null,
    val storeProgress: StoreBatchProgress? = null,
    val liveMarketConsent: Boolean = false,
    val liveMarketSource: LiveMarketSource = LiveMarketSource.DSH_WORKSHOP,
    val liveMarket: LiveMarketSnapshot? = null,
    val liveMarketLoading: Boolean = false,
    val liveMarketError: String? = null,
    val liveNpmVersions: Map<String, LiveNpmPackageInfo> = emptyMap(),
    val liveNpmLoadingId: String? = null,
    val liveNpmError: String? = null,
    val harness: JSONObject? = null,
    val online: List<String>? = null,
    val ubuntu: List<String>? = null,
    val onlineRuntimeUpdate: String? = null,
    val place: String = "workspace",
    val directory: DirectorySnapshot? = null,
    val editor: OpenText? = null,
    val storage: StorageDirsState? = null,
    val upload: UploadRequest? = null,
    val pickerRequested: Boolean = false,
    val browseShared: Boolean = false,
    val diagnosticState: DiagnosticState? = null,
    val diagnosticText: DiagnosticText? = null,
    val pairing: PairingStatus? = null,
    val virtual: VirtualScreenSettings? = null,
    val devicePolicy: DevicePolicyState? = null,
    val checks: List<Pair<String, String>> = emptyList(),
    val automation: AutomationRuntime? = null,
    val maaPackages: List<MaaPackageItem>? = null,
    val maaSelected: MaaSelection? = null,
    val maaDetail: MaaPackageDetail? = null,
    val maaProgress: MaaProgress? = null,
    val maaConflict: MaaConflict? = null,
    val maaHistory: List<PastRun>? = null,
    val maaHistoryDetail: RunDetail? = null,
    val maaFailureFrame: ByteArray? = null,
    val access: TargetAccess? = null,
    val history: List<PastRun>? = null,
    val detail: RunDetail? = null,
    val workflows: WorkflowListResult? = null,
    val draft: WorkflowDraft? = null,
    val run: JSONObject? = null,
    val recording: JSONObject? = null,
    val appQueue: AutomationAppQueueConfig? = null,
    val reviewWorkflow: AutomationWorkflow? = null,
    val reviewRevisions: List<WorkflowRevision> = emptyList(),
    val batchPreflight: JSONObject? = null,
    val appRulesPkg: String = "",
    val appPaused: Boolean? = null,
    val appConfigState: AppConfigStateUi? = null,
    val appRules: List<AutomationRuleSummaryUi> = emptyList(),
    val rulePackages: List<String> = emptyList(),
    val serviceStatus: String = "off",
    val selectedAppPackage: String = "",
    val activeWorkflowSteps: List<WorkflowStep> = emptyList(),
    val activeWorkflowDetailId: String = "",
    val sessionRuns: JSONObject? = null,
    val automationTaskState: JSONObject? = null,
    val surfaceHost: String = "inline",
) {
    val installed get() = status?.installedVersion != null
    val running get() = status?.phase == RuntimePhase.RUNNING
    val busy get() = task != null
    val harnessVersionBusy get() = task == "Harness 版本"
}

/** 首页在线运行时更新提示的节流与口径守卫：不拉取完整目录，安装版本变化或已有内置更新时立即失效。 */
internal class OnlineRuntimeUpdateTracker(private val recheckIntervalMs: Long = 30 * 60_000L) {
    private var checkedVersion: String? = null
    private var nextCheckAtMs: Long = 0L

    fun shouldCheck(installedVersion: String?, runnerAvailable: Boolean, bundledUpdateAvailable: Boolean, nowMs: Long): Boolean {
        if (installedVersion.isNullOrBlank() || !runnerAvailable || bundledUpdateAvailable) return false
        return checkedVersion != installedVersion || nowMs >= nextCheckAtMs
    }

    fun recordChecked(installedVersion: String, nowMs: Long, candidateVersion: String?): String? {
        checkedVersion = installedVersion
        nextCheckAtMs = nowMs + recheckIntervalMs
        return candidateVersion?.takeIf { it.isNotBlank() && it != installedVersion }
    }

    fun reconcile(installedVersion: String?, bundledUpdateAvailable: Boolean, current: String?): String? {
        if (installedVersion.isNullOrBlank() || bundledUpdateAvailable) return null
        if (checkedVersion != null && checkedVersion != installedVersion) return null
        return current?.takeIf { it != installedVersion }
    }

    fun reset() {
        checkedVersion = null
        nextCheckAtMs = 0L
    }
}

/** 预启动只消耗一次开关变化；运行中即消费，其余暂时不满足的条件继续保留。 */
internal class PrewarmDecision {
    private var seen = false
    fun observe(settings: RuntimeSettings?, running: Boolean) {
        if (settings?.prewarmHarness == false) seen = false
        else if (settings?.prewarmHarness == true && running) seen = true
    }

    fun shouldStart(state: LauncherState): Boolean {
        val settings = state.settings ?: return false
        if (!settings.prewarmHarness) { seen = false; return false }
        if (seen) return false
        if (state.running) { seen = true; return false }
        val ready = state.status ?: return false
        if (state.busy || ready.phase != RuntimePhase.READY || ready.updateAvailable || !ready.runnerAvailable) return false
        if (!settings.deepSeekAccountConfigured && settings.configuredModelProviders.isEmpty() &&
            settings.harnessConfiguredModelProviders.isEmpty() && settings.configuredCustomModelProviders.isEmpty() &&
            settings.harnessConfiguredCustomModelProviders.isEmpty()) return false
        seen = true
        return true
    }
}

/** 订阅归 Activity 的 ViewModel 所有；跨页面保留长操作，绝不把模型密钥保存在可恢复状态中。 */
internal class LauncherViewModel(private val app: Application) : AndroidViewModel(app), RuntimeEventSink {
    private val data = MutableStateFlow(LauncherState())
    val state = data.asStateFlow()
    private val warm = PrewarmDecision()
    private val updateCheck = OnlineRuntimeUpdateTracker()
    private var updateCheckJob: Job? = null
    private var liveMarketJob: Job? = null
    private var liveNpmJob: Job? = null
    private val updateCheckGeneration = java.util.concurrent.atomic.AtomicLong(0L)
    val console = LauncherConsole()
    @Volatile private var runtime: LauncherRuntime? = null
    @Volatile private var foreground = false
    @Volatile private var closed = false
    @Volatile private var openGeneration = 0L
    private var afterWarm: RenderTarget? = null
    private var warmDeadline: Job? = null
    // 自持父任务：取消后等待所有不可中断的控制器调用及自动重连退出，再释放订阅。
    private val lease = SupervisorJob()
    private val scope = CoroutineScope(Dispatchers.Main.immediate + lease)
    private var stopPending = false
    private var pickedUpload: UploadRequest? = null
    private val workflowUpdates = Any()
    private val automation = LauncherAutomation(app)
    private var releases = emptyMap<String, RuntimeSource>()
    private val reconnect = ShizukuAutoConnect(Executor { action -> scope.launch(Dispatchers.IO) { action.run() } },
        { !closed && runtime != null }, { current ->
            runtime?.controller?.terminals?.shizuku?.connectIfAuthorized(permitted = { !closed }, stillCurrent = current)
        })

    private fun publishStatus(snapshot: RuntimeStateSnapshot) {
        data.update {
            it.copy(
                status = snapshot.copy(harnessUrl = null),
                onlineRuntimeUpdate = updateCheck.reconcile(snapshot.installedVersion, snapshot.updateAvailable, it.onlineRuntimeUpdate),
            )
        }
    }

    override fun onProgress(snapshot: RuntimeStateSnapshot) = publishStatus(snapshot)
    override fun onTerminalOutput(sessionId: String, dataBase64: String, suppressPublicOutput: Boolean) = console.append(sessionId, dataBase64, suppressPublicOutput)
    override fun onTerminalExit(sessionId: String, exitCode: Int) = console.exit(sessionId, exitCode)
    override fun onHarnessProgress(stage: String, percent: Int) { data.update { it.copy(progress = percent.coerceIn(0, 100)) } }

    private fun reportProgress(percent: Int) {
        data.update { it.copy(progress = percent.coerceIn(0, 100)) }
    }

    fun resume() {
        foreground = true
        if (!data.value.busy) refresh()
    }

    fun pause() {
        foreground = false
        // 从系统选择器或分享界面返回时保留用户已经展开的脱敏摘要；真正离开页面才清除。
        cancelNavigation(leavingPage = false)
    }

    fun cancelNavigation(leavingPage: Boolean = true) {
        openGeneration++
        warmDeadline?.cancel()
        afterWarm = null
        runtime?.cancelPage()
        data.update { it.copy(upload = null, pickerRequested = false, browseShared = false, browserPrompt = null,
            diagnosticText = if (leavingPage) null else it.diagnosticText) }
    }

    override fun onCleared() {
        closed = true
        updateCheckJob?.cancel()
        liveMarketJob?.cancel()
        liveNpmJob?.cancel()
        pause()
        lease.invokeOnCompletion {
            RuntimeHost.afterTeardown {
                try { console.session?.let { id -> runCatching { runtime?.controller?.closeTerminal(id) } } }
                finally { RuntimeHost.detachPluginSink(this) }
            }
        }
        lease.cancel()
        super.onCleared()
    }

    @Synchronized
    private fun acquire(): LauncherRuntime {
        if (closed) throw CancellationException()
        runtime?.let { return it }
        check(LauncherConsent.approvedVersion(app) != null)
        val owner = RuntimeHost.acquire(app, this)
        if (closed) throw CancellationException()
        return LauncherRuntime(app, owner).also { runtime = it }
    }

    private fun report(error: Exception) {
        val code = ((error as? RuntimeFailure)?.code ?: (error as? AutomationWorkflowException)?.code
            ?: (error as? AccessibilityGuardException)?.code)?.takeIf { it.matches(Regex("[A-Z0-9_]{1,80}")) }
            ?: if (error is android.content.ActivityNotFoundException) "EXTERNAL_BROWSER_UNAVAILABLE" else "NATIVE_OPERATION_FAILED"
        data.update { it.copy(error = code) }
    }

    fun reportErrorCode(code: String) {
        val safe = code.takeIf { it.matches(Regex("[A-Z0-9_]{1,80}")) } ?: "NATIVE_OPERATION_FAILED"
        data.update { it.copy(error = safe) }
    }

    private fun maybeCheckOnlineRuntimeUpdate() {
        val owner = runtime ?: return
        val status = data.value.status ?: return
        val installedVersion = status.installedVersion
        val now = SystemClock.elapsedRealtime()
        if (closed || !foreground || updateCheckJob?.isActive == true) return
        if (!updateCheck.shouldCheck(installedVersion, status.runnerAvailable, status.updateAvailable, now)) return
        val generation = updateCheckGeneration.get()
        updateCheckJob = scope.launch(Dispatchers.IO) {
            try {
                val manifest = owner.store.installedManifest() ?: return@launch
                val entries = RuntimeReleaseCatalog().checkUpdate(manifest)
                if (closed || updateCheckGeneration.get() != generation || owner.store.installedManifest() !== manifest) return@launch
                val first = entries.optJSONObject(0)
                val candidate = first?.optString("version")?.takeIf {
                    it.isNotBlank() && first.optString("manifestUrl").isNotBlank() && first.optString("manifestSha256").isNotBlank()
                }
                val suggestion = updateCheck.recordChecked(manifest.version, SystemClock.elapsedRealtime(), candidate)
                data.update { current ->
                    if (updateCheckGeneration.get() != generation) return@update current
                    val curStatus = current.status
                    current.copy(onlineRuntimeUpdate = updateCheck.reconcile(curStatus?.installedVersion, curStatus?.updateAvailable == true, suggestion))
                }
            } catch (_: Exception) {
                // 离线或瞬态失败不打扰首页，下次回到前台可再检查。
            }
        }
    }

    /** 提交前即标忙，不能把点击排在版本安装等长操作之后。停止是唯一可抢占启动的入口。 */
    private fun submit(label: String, replacingStart: Boolean = false, block: suspend LauncherRuntime.() -> Unit) {
        if (closed || (data.value.busy && !replacingStart)) return
        data.update { it.copy(task = label, error = null, notice = null, progress = null) }
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    val owner = acquire()
                    ensureActive()
                    try { owner.block() } finally {
                        publishStatus(owner.controller.state())
                    }
                }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (e: Exception) {
                if (!stopPending && (e as? RuntimeFailure)?.code != "HARNESS_OPEN_CANCELLED") report(e)
            } finally {
                // 关掉开关和已有运行中服务都必须当场记住，即便其后的同步步骤失败。
                warm.observe(data.value.settings, data.value.running)
                warmDeadline?.cancel()
                val pending = afterWarm
                afterWarm = null
                if (stopPending && !closed) {
                    // 不对外发布空闲快照，停止之前也不得消费新的预启动请求。
                    stopPending = false
                    submit("正在停止运行环境", replacingStart = true) { stop() }
                } else {
                    data.update { it.copy(task = null, progress = null, storeProgress = null) }
                    if (!closed && foreground && data.value.error == null) {
                        if (pending != null && data.value.running) this@LauncherViewModel.launch(pending)
                        else if (data.value.browserPrompt == null && warm.shouldStart(data.value)) begin(null, true)
                    }
                }
            }
        }
    }

    fun refresh() = submit("刷新") {
        automation.importStagedWorkflowsIfPresent()
        val current = controller.stateAfterPendingRecovery()
        val prefs = store.settings()
        val browser = store.externalBrowserPackage()
        val allowed = AppReleaseCatalog.installAllowed(app)
        data.update { it.copy(status = current.copy(harnessUrl = null), settings = prefs, browser = browser,
            onlineRuntimeUpdate = updateCheck.reconcile(current.installedVersion, current.updateAvailable, it.onlineRuntimeUpdate),
            updates = it.updates?.let { previous -> JSONObject(previous.toString()).put("installAllowed", allowed) }) }
        reconnect.request()
        syncServices()
        maybeCheckOnlineRuntimeUpdate()
    }

    fun launch(target: RenderTarget) {
        if (data.value.task == "预启动") {
            afterWarm = target
            data.update { if (it.error == "BRIDGE_TIMEOUT") it.copy(error = null) else it }
            warmDeadline?.cancel()
            warmDeadline = scope.launch {
                delay(6 * 60_000L)
                if (afterWarm != null) {
                    afterWarm = null
                    data.update { it.copy(error = "BRIDGE_TIMEOUT") }
                }
            }
            return
        }
        begin(target, false)
    }

    fun startService() = begin(null, false)

    fun selectBrowser(prompt: BrowserPrompt, name: String?) {
        if (data.value.browserPrompt !== prompt || data.value.busy) return
        data.update { it.copy(browserPrompt = null) }
        if (name != null && prompt.accepts(name)) begin(RenderTarget.EXTERNAL, false, prompt.sessionId, name)
    }

    private fun begin(target: RenderTarget?, prewarm: Boolean, sessionId: String? = null, once: String? = null) {
        val preAccepted = runtime?.epoch
        val generation = openGeneration
        val at = SystemClock.elapsedRealtime()
        // 打开应用内对话（或预启动）时立即与 startHarness 并行预热 Chromium 内核与渲染进程。
        if (target == RenderTarget.EMBEDDED || prewarm) {
            io.deepseekharness.mobile.HarnessWebViewWarmup.warmUp(app)
        }
        submit(if (prewarm) "预启动" else if (target == null) "启动服务" else "正在进入对话") {
            val accepted = preAccepted ?: epoch
            val browser = if (target == RenderTarget.EXTERNAL) {
                val preferred = once ?: store.externalBrowserPackage()
                val choices = ExternalBrowsers.list(app)
                if (choices.isEmpty()) throw RuntimeFailure("HARNESS_BROWSER_UNAVAILABLE", "没有可用的浏览器")
                if (preferred == null || choices.none { it.packageName == preferred }) {
                    withContext(Dispatchers.Main.immediate) {
                        if (foreground && !closed && generation == openGeneration && epoch == accepted) {
                            data.update { it.copy(browserPrompt = BrowserPrompt(choices, sessionId), browsers = choices) }
                        }
                    }
                    return@submit
                }
                preferred
            } else null
            reconnect.request()
            val startedNow = controller.state().phase != RuntimePhase.RUNNING
            if (startedNow) start(accepted, at, syncAfterStart = target == null)
            try {
                if (target != null && foreground && !closed && generation == openGeneration && epoch == accepted) {
                    open(target, sessionId, browser) {
                        foreground && !closed && generation == openGeneration && epoch == accepted
                    }
                }
            } finally {
                if (startedNow && target != null) syncServices()
            }
        }
    }

    fun stopService() {
        val task = data.value.task
        if (task != null && task !in setOf("预启动", "启动服务", "正在进入对话")) return
        cancelNavigation()
        runtime?.cancelStart()
        if (task == null) submit("正在停止运行环境") { stop() }
        else {
            stopPending = true
            data.update { it.copy(task = "正在停止运行环境") }
        }
    }

    fun sessions() = submit("会话工作区") {
        val list = controller.withLifecycleLock { SessionCatalog(app, store).list() }
        data.update { it.copy(sessions = list) }
    }

    fun openSession(id: String, external: Boolean) {
        if (id.isNotBlank()) begin(if (external) RenderTarget.EXTERNAL else RenderTarget.EMBEDDED, false, id)
    }

    fun deleteSession(id: String) = submit("删除归档会话") {
        val list = controller.withLifecycleLock {
            val result = SessionDeletion.delete(store.currentRoot, id, controller.state().phase == RuntimePhase.RUNNING)
            if (!result.optBoolean("deleted")) throw RuntimeFailure(result.optString("reason"), "当前无法删除会话")
            SessionCatalog(app, store).list()
        }
        data.update { it.copy(sessions = list) }
    }

    fun updateApp(action: String) {
        val generation = openGeneration
        val previous = data.value.updates
        submit("启动器更新") {
            val result = audited(AuditEvent.APP_UPDATE) {
                AppUpdateOperations.execute(app, action, previous,
                    current = { generation == openGeneration && foreground && !closed },
                    progress = { percent -> data.update { it.copy(progress = percent) } })
            }
            data.update { it.copy(updates = result.first, downloaded = result.second) }
        }
    }

    fun language(value: String) = submit("界面语言") {
        require(value in AppLanguage.SUPPORTED)
        controller.withLifecycleLock {
            if (!store.syncHarnessLocale(value)) throw RuntimeFailure("LANGUAGE_SYNC_FAILED", "语言同步失败")
        }
        io.deepseekharness.mobile.OverlayBallService.refreshAppearance()
        io.deepseekharness.mobile.virtualscreen.VirtualScreenService.refreshAppearance()
        TaskNotification.refreshTaskStatus(app)
        MainScreenTaskTracker.onPreferenceChanged(app, MainScreenTaskHudPrefs.isEnabled(app))
    }

    fun policy(probe: Boolean) = submit("AI 高危操作控制") {
        val next = LauncherDevicePolicy.read(app, probe)
        data.update { it.copy(devicePolicy = next) }
    }

    fun changePolicy(key: String, on: Boolean, expected: DevicePolicyState) {
        val generation = openGeneration
        submit("AI 高危操作控制") {
            audited(AuditEvent.ROOT_ENGINE_SETTING) {
                if (!foreground || closed || generation != openGeneration || data.value.devicePolicy !== expected) {
                    throw RuntimeFailure("SETTINGS_CHANGED", "设置已变更，请刷新")
                }
                val next = LauncherDevicePolicy.set(app, expected, key, on)
                data.update { it.copy(devicePolicy = next, notice = "已保存") }
            }
        }
    }

    fun executePowerAction(action: String) = submit("设备电源操作") {
        audited(AuditEvent.DEVICE_POWER_ACTION) {
            LauncherDevicePolicy.executePowerAction(app, action)
        }
    }

    fun requestShizuku() = submit("Shizuku 设备操作") { this.requestShizuku() }

    fun configure(provider: ModelProvider? = null, key: String? = null, change: (RuntimeSettings) -> RuntimeSettings = { it }) = submit("保存") {
        try { save(provider, key, change = change) } finally {
            val saved = store.settings()
            data.update { it.copy(settings = saved, catalog = if (provider == null) it.catalog else null) }
        }
        data.update { it.copy(notice = "已保存") }
    }

    fun custom(previous: CustomModelProvider?, next: CustomModelProvider?, key: String?, clearKey: Boolean) = submit("保存") {
        try {
            save(key = key, custom = ProviderEdit(previous, next, clearKey))
            data.update { it.copy(notice = "已保存", modelRevision = it.modelRevision + 1) }
        } finally {
            val current = store.settings()
            data.update { it.copy(settings = current, catalog = null) }
        }
    }

    fun openManagement() {
        val generation = openGeneration
        submit("兼容管理页") {
            io.deepseekharness.mobile.runtime.renderer.CompatibilityManagement.open(app) {
                generation == openGeneration && foreground && !closed
            }
        }
    }

    fun browsers() = submit("刷新") {
        val entries = ExternalBrowsers.list(app)
        val current = store.externalBrowserPackage()
        data.update { it.copy(browsers = entries, browser = current) }
    }

    fun browser(name: String?) = submit("保存") {
        if (name != null && ExternalBrowsers.select(app, name) == null) throw RuntimeFailure("EXTERNAL_BROWSER_UNAVAILABLE", "浏览器不可用")
        store.setExternalBrowserPackage(name)
        data.update { it.copy(browser = name, notice = "已保存") }
    }

    /** 读本地目录不依赖运行时。批量操作只允许预下载，每个成功包都立即反馈并可离线复用。 */
    fun pluginStore(requests: List<PluginStoreRequest>) = submit("插件商店") {
        val catalog = PluginStoreCatalog.load(app)
        val consent = LivePluginMarket.hasConsent(app)
        val source = LivePluginMarket.selectedSource(app)
        val cachedLive = if (consent && data.value.liveMarket == null) LivePluginMarket.readCache(app, source) else data.value.liveMarket
        data.update {
            it.copy(
                pluginStore = catalog,
                liveMarketConsent = consent,
                liveMarketSource = source,
                liveMarket = cachedLive,
            )
        }
        if (requests.isEmpty()) {
            if (consent && (cachedLive == null || cachedLive.source != source)) {
                loadLiveMarket(source, forceRefresh = false)
            }
            if (data.value.installed) {
                val result = audited(AuditEvent.PLUGIN_LIST) { controller.managePlugins("list", null, null, null) }
                data.update { it.copy(plugins = result) }
            }
            return@submit
        }
        catalog.checkBatch(requests)
        var latestResult: JSONObject? = null
        requests.forEachIndexed { index, request ->
            currentCoroutineContext().ensureActive()
            data.update {
                it.copy(
                    storeProgress = StoreBatchProgress(
                        completed = index,
                        total = requests.size,
                        nameKey = storePluginNameKey(request.release.id),
                        version = request.release.version,
                    ),
                )
            }
            val event = when (request.action) {
                StoreAction.DOWNLOAD -> AuditEvent.PLUGIN_IMPORT
                StoreAction.INSTALL -> AuditEvent.PLUGIN_UPDATE
                StoreAction.REMOVE -> AuditEvent.PLUGIN_PRUNE
                else -> AuditEvent.PLUGIN_ENABLE
            }
            val result = audited(event) { controller.managePluginStore(request) }
            latestResult = result
            // 每个版本校验完成就刷新库存。后续失败可重新选择未完成项，不回滚已验证的缓存。
            data.update {
                it.copy(
                    plugins = result,
                    storeProgress = StoreBatchProgress(
                        completed = index + 1,
                        total = requests.size,
                        nameKey = storePluginNameKey(request.release.id),
                        version = request.release.version,
                    ),
                )
            }
        }
        data.update { it.copy(notice = latestResult?.let { res -> storeActionNotice(requests, res) } ?: "插件商店已更新") }
    }

    /** 实时市场 npm 插件的分宿主多版本安装、锁定与解绑。 */
    fun pluginStoreLive(request: LivePluginStoreRequest, displayName: String? = null) = submit("插件商店") {
        data.update {
            it.copy(
                storeProgress = StoreBatchProgress(
                    completed = 0,
                    total = 1,
                    nameKey = displayName ?: storePluginNameKey(request.id),
                    version = request.version,
                ),
            )
        }
        val event = when (request.action) {
            StoreAction.INSTALL -> AuditEvent.PLUGIN_UPDATE
            else -> AuditEvent.PLUGIN_ENABLE
        }
        val result = audited(event) { controller.manageLivePluginStore(request) }
        data.update {
            it.copy(
                plugins = result,
                storeProgress = StoreBatchProgress(1, 1, displayName ?: storePluginNameKey(request.id), request.version),
                notice = storeLiveActionNotice(request, result),
            )
        }
    }

    fun setLiveMarketConsent(enabled: Boolean) {
        LivePluginMarket.setConsent(app, enabled)
        val source = LivePluginMarket.selectedSource(app)
        if (!enabled) {
            liveMarketJob?.cancel()
            liveNpmJob?.cancel()
            data.update {
                it.copy(
                    liveMarketConsent = false,
                    liveMarketLoading = false,
                    liveMarketError = null,
                    liveNpmLoadingId = null,
                    liveNpmError = null,
                )
            }
            return
        }
        data.update { it.copy(liveMarketConsent = true, liveMarketSource = source, liveMarketError = null) }
        loadLiveMarket(source, forceRefresh = false)
    }

    fun loadLiveMarket(source: LiveMarketSource, forceRefresh: Boolean = false) {
        if (!LivePluginMarket.hasConsent(app)) return
        LivePluginMarket.setSelectedSource(app, source)
        liveMarketJob?.cancel()
        val cached = LivePluginMarket.readCache(app, source)
        data.update {
            it.copy(
                liveMarketSource = source,
                liveMarket = cached ?: it.liveMarket?.takeIf { snap -> snap.source == source },
                liveMarketLoading = true,
                liveMarketError = null,
            )
        }
        liveMarketJob = scope.launch {
            try {
                val snapshot = withContext(Dispatchers.IO) {
                    LivePluginMarket.fetchCatalog(app, source, forceRefresh)
                }
                data.update { it.copy(liveMarket = snapshot, liveMarketLoading = false, liveMarketError = null) }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (e: Exception) {
                val code = (e as? RuntimeFailure)?.code ?: "PLUGIN_MARKET_UNAVAILABLE"
                data.update { it.copy(liveMarketLoading = false, liveMarketError = code) }
            }
        }
    }

    fun inspectLivePluginVersions(packageId: String, forceRefresh: Boolean = false) {
        if (!LivePluginMarket.hasConsent(app) || !LivePluginMarket.isAllowedNpmPackage(packageId)) return
        if (!forceRefresh && packageId in data.value.liveNpmVersions) return
        liveNpmJob?.cancel()
        data.update { it.copy(liveNpmLoadingId = packageId, liveNpmError = null) }
        liveNpmJob = scope.launch {
            try {
                val info = withContext(Dispatchers.IO) {
                    LivePluginMarket.fetchNpmVersions(packageId)
                }
                data.update {
                    it.copy(
                        liveNpmVersions = it.liveNpmVersions + (packageId to info),
                        liveNpmLoadingId = if (it.liveNpmLoadingId == packageId) null else it.liveNpmLoadingId,
                        liveNpmError = null,
                    )
                }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (e: Exception) {
                val code = (e as? RuntimeFailure)?.code ?: "PLUGIN_MARKET_UNAVAILABLE"
                data.update {
                    it.copy(
                        liveNpmLoadingId = if (it.liveNpmLoadingId == packageId) null else it.liveNpmLoadingId,
                        liveNpmError = code,
                    )
                }
            }
        }
    }

    fun plugins(op: String, id: String?, enabled: Boolean?, child: String?, source: String?) = submit("插件管理") {
        val event = when (op) {
            "list" -> AuditEvent.PLUGIN_LIST
            "enable", "child", "disable" -> AuditEvent.PLUGIN_ENABLE
            "import" -> AuditEvent.PLUGIN_IMPORT
            "prune" -> AuditEvent.PLUGIN_PRUNE
            "update" -> AuditEvent.PLUGIN_UPDATE
            "repair" -> AuditEvent.PLUGIN_REPAIR
            "rollback" -> AuditEvent.PLUGIN_ROLLBACK
            else -> throw RuntimeFailure("PLUGIN_INPUT_INVALID", "插件操作无效")
        }
        if (op == "import") {
            require(PluginSourcePolicy.classify(source) != null)
            require(id == null || (id.length <= 214 && PluginSourcePolicy.classify(id) == "npm"))
        } else require(source == null)
        reportProgress(18)
        val result = audited(event) { controller.managePlugins(op, id, enabled, child, source) }
        reportProgress(94)
        data.update { it.copy(plugins = result) }
    }

    fun install(repair: Boolean, version: String? = null) = submit(if (repair) "保留数据修复" else "安装运行时") {
        val result = audited(AuditEvent.RUNTIME_INSTALL) {
            if (repair) controller.repairRuntime() else {
                val source = if (version != null) releases[version] ?: throw RuntimeFailure("SOURCE_INCOMPLETE", "请刷新版本列表")
                    else store.settings().let { RuntimeValidation.source(it.manifestUrl, it.manifestSha256) }
                controller.install(source)
            }
        }
        val updated = store.settings()
        val message = when (result.status) {
            RuntimeAutoSnapshotStatus.CREATED -> "安装完成，已备份会话"
            RuntimeAutoSnapshotStatus.FAILED -> "安装完成，自动备份失败"
            else -> "安装完成，未创建快照"
        }
        data.update { it.copy(notice = message, plugins = null, harness = null, directory = null, settings = updated) }
    }

    fun backups(action: String, id: String?) = submit("本机数据备份") {
        var counts: Pair<Int, Int>? = null
        val snapshots = if (action == "list") controller.sessionSnapshotState() else audited(AuditEvent.RUNTIME_SNAPSHOT) {
            if (action != "create") require(id != null && data.value.backups?.snapshots?.any { it.id == id } == true)
            when (action) {
                "create" -> controller.createSessionSnapshot()
                "restore" -> controller.restoreSessionSnapshot(requireNotNull(id)).let {
                    counts = it.restoredFileCount to it.skippedFileCount
                    it.state
                }
                "delete" -> controller.deleteSessionSnapshot(requireNotNull(id))
                else -> throw RuntimeFailure("RUNTIME_SNAPSHOT_INVALID", "备份操作无效")
            }
        }
        data.update { it.copy(backups = snapshots, restoreCounts = counts) }
    }

    private fun LauncherRuntime.readLocal() {
        val slots = controller.runtimeVersions()
        val rows = controller.manageRuntimeLibrary("list", null, null).payload.getJSONArray("local")
        val pins = mutableSetOf<String>()
        val library = List(rows.length()) { i ->
            val row = rows.getJSONObject(i)
            val id = RuntimeLibrary.requireId(row.getString("id"))
            if (row.optBoolean("pinned")) pins += id
            RuntimeVersionInfo(id, row.getString("version"), row.optString("dshVersion"), id, row.getLong("bytes"), row.getBoolean("active"))
        }
        data.update { it.copy(localVersions = slots + library, pinned = pins) }
    }

    fun library(action: String, id: String?) = submit("版本管理") {
        if (action != "list") {
            val target = requireNotNull(id)
            if (action != "download") require(data.value.localVersions?.any { it.slot == target } == true)
            when (action) {
                "pin", "unpin" -> audited(AuditEvent.RUNTIME_VERSION_PIN) { controller.setRuntimeVersionPinned(target, action == "pin") }
                "delete" -> audited(AuditEvent.RUNTIME_VERSION_DELETE) { controller.deleteRuntimeVersion(target) }
                "switch" -> audited(AuditEvent.RUNTIME_VERSION_SWITCH) {
                    if (RuntimeVersionPolicy.SHA256_PATTERN.matches(target)) {
                        val result = controller.manageRuntimeLibrary("select", target, null)
                        if (result.autoSnapshot?.status == RuntimeAutoSnapshotStatus.FAILED) data.update { it.copy(notice = "安装完成，自动备份失败") }
                    } else controller.switchRuntimeVersion(target)
                    val prefs = store.settings()
                    data.update { it.copy(settings = prefs, harness = null, plugins = null, directory = null) }
                }
                "download" -> controller.downloadToLibrary(releases[target] ?: throw RuntimeFailure("SOURCE_INCOMPLETE", "请刷新版本列表"))
                else -> throw RuntimeFailure("RUNTIME_VERSION_INVALID", "版本操作无效")
            }
        }
        readLocal()
    }

    fun ubuntu(version: String?) {
        if (version != null) { install(false, version); return }
        submit("获取在线版本") { loadUbuntu() }
    }

    fun readVersions() = submit("版本管理") {
        reportProgress(15)
        try { readLocal() } catch (e: RuntimeFailure) { report(e) }
        reportProgress(48)
        // 本机列表与在线目录独立失败；一个失败不能抹掉另一个已经取得的结果。
        try {
            val list = if (data.value.installed) controller.manageHarnessVersions("list", null) else null
            data.update { it.copy(harness = list) }
        } catch (e: RuntimeFailure) { report(e) }
        reportProgress(76)
        if (data.value.installed) loadUbuntu()
        reportProgress(100)
    }

    private fun loadUbuntu() {
        val catalog = RuntimeReleaseCatalog().list()
        val sources = linkedMapOf<String, RuntimeSource>()
        for (index in 0 until catalog.entries.length()) {
            val row = catalog.entries.getJSONObject(index)
            sources.putIfAbsent(row.getString("version"), RuntimeValidation.source(row.getString("manifestUrl"), row.getString("manifestSha256")))
        }
        releases = sources
        data.update { it.copy(ubuntu = sources.keys.toList(), notice = if (catalog.partial) "部分版本读取失败，请重试" else null) }
    }

    fun harness(op: String, version: String?) = submit("Harness 版本") {
        if (op == "online") {
            val versions = HarnessPackageCatalog.list().map { it.version }
            data.update { it.copy(online = versions) }
        } else {
            if (op == "select") RuntimeHost.ensureDeviceBridge(controller)
            val result = controller.manageHarnessVersions(op, version)
            data.update { it.copy(harness = result, plugins = if (op == "select") null else it.plugins) }
            if (op == "select") syncServices()
        }
    }

    fun openTerminal(kind: String) = submit("打开终端") {
        require(console.session == null && kind in setOf("ubuntu", "device"))
        console.create(kind) { audited(AuditEvent.TERMINAL_OPEN) { controller.createTerminal(kind, 80, 24) } }
    }

    fun sendTerminal(text: String) {
        val id = console.session ?: return
        val input = LauncherConsole.input(text)
        submit("终端输入") {
            if (console.session == id) controller.writeTerminal(id, input)
        }
    }

    fun closeTerminal() {
        val id = console.session ?: return
        submit("关闭终端") {
            audited(AuditEvent.TERMINAL_CLOSE) { controller.closeTerminal(id) }
        }
    }

    fun storage() = submit("共享目录") {
        val next = files.storage.state()
        data.update { it.copy(storage = next) }
    }

    fun requestDirectory() {
        val generation = openGeneration
        submit("选择目录") {
            files.storage.requireReady()
            controller.withStorageDirsMutation { Unit }
            data.update { it.copy(pickerRequested = foreground && generation == openGeneration && !closed) }
        }
    }

    fun pickerOpened() { data.update { it.copy(pickerRequested = false) } }
    fun pickerFailed() { data.update { it.copy(pickerRequested = false, error = "STORAGE_DIR_PICKER_UNAVAILABLE") } }

    fun addDirectory(uri: android.net.Uri) = submit("共享目录") {
        // 共享目录只映射系统主存储卷，后续沿用所有文件访问权限，不能把云盘的同名编号当成本机路径。
        if (uri.scheme != "content" || uri.authority != "com.android.externalstorage.documents" ||
            !android.provider.DocumentsContract.isTreeUri(uri)) {
            throw RuntimeFailure(StorageDirCodes.DOCUMENT_ID_INVALID, "请从内部存储选择目录")
        }
        val id = android.provider.DocumentsContract.getTreeDocumentId(uri)
        val next = audited(AuditEvent.STORAGE_DIR_ADD) { controller.withStorageDirsMutation { files.storage.add(id) } }
        data.update { it.copy(storage = next) }
    }

    fun removeDirectory(path: String) = submit("移除共享目录") {
        require(data.value.storage?.entries?.any { it.entry.path == path } == true)
        val next = audited(AuditEvent.STORAGE_DIR_REMOVE) { controller.withStorageDirsMutation { files.storage.remove(path) } }
        data.update { it.copy(storage = next, directory = if (it.place == "shared") null else it.directory,
            place = if (it.place == "shared") "workspace" else it.place) }
    }

    fun shared(path: String) {
        val generation = openGeneration
        submit("共享目录") {
            val binding = data.value.storage?.entries?.singleOrNull { it.guestPath == path && it.available }
                ?: throw RuntimeFailure("STORAGE_DIR_NOT_FOUND", "请重新选择共享目录")
            val next = files.browseShared(binding)
            withContext(Dispatchers.Main.immediate) {
                if (foreground && generation == openGeneration && !closed) {
                    files.selectShared(binding)
                    data.update { it.copy(place = "shared", directory = next, browseShared = true) }
                }
            }
        }
    }

    fun prepareUpload(path: String?) {
        val state = data.value
        val folder = state.directory ?: return
        val generation = openGeneration
        submit("上传文件") {
            val pending = files.prepareUpload(state.place, folder.path.orEmpty(), path)
            withContext(Dispatchers.Main.immediate) {
                if (!closed && foreground && openGeneration == generation) data.update { it.copy(upload = pending) }
            }
        }
    }

    fun startUploadPicker(request: UploadRequest): Boolean {
        if (request !== data.value.upload || pickedUpload != null || !foreground || closed) return false
        pickedUpload = request
        data.update { it.copy(upload = null) }
        return true
    }

    fun completeUpload(uri: android.net.Uri?) {
        val request = pickedUpload ?: return
        pickedUpload = null
        if (uri == null) return
        if (data.value.busy || data.value.place != request.place || data.value.directory?.path.orEmpty() != request.parent) {
            data.update { it.copy(error = "FILES_UPLOAD_FAILED") }
            return
        }
        submit("上传文件") {
            reportProgress(4)
            val folder = files.upload(request, uri, ::reportProgress)
            reportProgress(100)
            data.update { it.copy(directory = folder, notice = "已保存") }
        }
    }

    fun editText(path: String) {
        val generation = openGeneration
        submit("编辑") {
            val place = data.value.place
            val open = OpenText(place, path, files.read(place, path))
            withContext(Dispatchers.Main.immediate) {
                if (foreground && generation == openGeneration && !closed) data.update { it.copy(editor = open) }
            }
        }
    }

    fun closeText() { if (!data.value.busy) data.update { it.copy(editor = null) } }

    fun saveText(draft: OpenText, text: String) = submit("保存") {
        require(data.value.editor === draft && data.value.place == draft.place)
        files.save(draft, text)
        data.update { it.copy(editor = null, notice = "已保存") }
        val next = files.list(draft.place, data.value.directory?.path.orEmpty(), null)
        data.update { it.copy(directory = next) }
    }

    fun listFiles(place: String, path: String, cursor: String?) = submit("文件管理") {
        val before = data.value
        val old = before.directory
        if (cursor != null) require(place == before.place && path == old?.path.orEmpty() && cursor == old?.nextCursor)
        reportProgress(24)
        val next = files.list(place, path, cursor)
        reportProgress(92)
        val merged = if (cursor == null) next else next.copy(entries = old!!.entries + next.entries)
        data.update { it.copy(place = place, directory = merged) }
    }

    fun mutate(action: String, path: String, target: String?) = submit("文件管理") {
        val state = data.value
        val directory = state.directory ?: throw RuntimeFailure("FILES_TARGET_INVALID", "未选择目录")
        val next = files.mutate(state.place, directory.path.orEmpty(), action, path, target)
        data.update { it.copy(directory = next) }
    }

    private fun sendIntent(make: LauncherFiles.() -> Intent) {
        val generation = openGeneration
        submit("分享") {
            val intent = files.make()
            withContext(Dispatchers.Main.immediate) {
                if (generation == openGeneration && foreground && !closed) app.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        }
    }
    fun openFile(path: String, share: Boolean) = sendIntent { open(data.value.place, path, share) }
    fun probe(choice: CatalogChoice, fetch: Boolean) = submit(if (fetch) "获取可用模型" else "测试连接") {
        data.update { it.copy(catalog = null) }
        val snapshot = store.probeCatalog(choice, fetch)
        data.update { it.copy(catalog = snapshot) }
    }

    fun selectDefault(choice: CatalogChoice, model: String) = configure { current ->
        val snapshot = data.value.catalog
        require(choice.canSelect && choice in current.catalogChoices() && snapshot?.choice == choice &&
            snapshot.ok && snapshot.models?.contains(model) == true)
        current.copy(defaultModels = current.defaultModels + (ModelProvider.parse(choice.id) to RuntimeValidation.requireModelId(model)))
    }

    fun preserve(action: String, entry: PreserveEntry?) = submit("数据保留") {
        if (action != "status") require(entry != null && data.value.preserved?.entries?.contains(entry) == true)
        val next = preservation(action, entry)
        data.update { it.copy(preserved = next) }
    }

    fun cleanup(action: String, packageName: String? = null) = submit("运行时清理") {
        val status = maintenance(app, action, packageName)
        data.update { it.copy(cleanup = status) }
    }

    fun resetRuntime(confirmation: String) {
        if (confirmation != "RESET_RUNTIME") {
            reportErrorCode("RESET_CONFIRMATION_INVALID")
            return
        }
        cancelNavigation()
        runtime?.cancelStart()
        updateCheckGeneration.incrementAndGet()
        updateCheckJob?.cancel()
        updateCheckJob = null
        updateCheck.reset()
        submit("重置运行环境") {
            val result = resetRuntime(app, confirmation)
            updateCheckGeneration.incrementAndGet()
            updateCheck.reset()
            val message = when (result.autoSnapshot?.status) {
                RuntimeAutoSnapshotStatus.CREATED -> "运行环境已重置，已自动备份会话"
                RuntimeAutoSnapshotStatus.FAILED -> "运行环境已重置，自动备份失败"
                else -> "运行环境已重置"
            }
            val refreshed = maintenance(app, "status", null)
            data.update {
                it.copy(
                    status = result.state.copy(harnessUrl = null),
                    cleanup = refreshed,
                    plugins = null,
                    harness = null,
                    directory = null,
                    localVersions = null,
                    sessions = null,
                    backups = null,
                    onlineRuntimeUpdate = null,
                    checks = emptyList(),
                    notice = message,
                )
            }
        }
    }

    fun theme(action: String, uri: android.net.Uri? = null, palette: IntArray? = null) = submit("应用内对话外观") {
        val snapshot = PageAppearanceStore(app).edit(action, uri, palette)
        data.update { it.copy(appearance = snapshot, notice = "已保存") }
    }

    fun overlay(key: String? = null, value: String? = null) = submit("悬浮球") {
        val prefs = OverlayBallPreferences.from(app)
        when (key) {
            "edgeStyle" -> prefs.writeEdgeStyle(requireNotNull(OverlayBallPolicy.OverlayEdgeStyle.fromWire(value)))
            "ballSize" -> prefs.writeBallSize(requireNotNull(OverlayBallPolicy.OverlayBallSize.fromWire(value)))
            "completionMode" -> prefs.writeCompletionMode(requireNotNull(OverlayBallPolicy.OverlayCompletionMode.fromWire(value)))
            null -> Unit
            else -> throw RuntimeFailure("SETTINGS_INVALID", "悬浮球设置无效")
        }
        if (key != null) OverlayBallService.refreshAppearance()
        val options = OverlayOptions(prefs.readEdgeStyle(), prefs.readBallSize(), prefs.readCompletionMode())
        val page = PageAppearanceStore(app).current()
        data.update { it.copy(overlay = options, appearance = page) }
    }

    fun pairing(action: String, value: String?) = submit("设备协同") {
        val status = PairingOperations.perform(RuntimeHost.companionClient(controller).gateway, action, value)
        data.update { it.copy(pairing = status) }
        if (action != "refresh") syncServices()
    }

    fun virtualSettings(update: JSONObject?) = submit("副屏设置") {
        if (update != null) {
            val change = VirtualScreenPreferences.parseUpdate(update)
            VirtualScreenPreferences.apply(app, change)
            change.overlayWidthPx?.let { VirtualScreenService.current?.applyOverlayWidth(it) }
        }
        val snapshot = VirtualScreenPreferences.read(app)
        data.update { it.copy(virtual = snapshot, notice = if (update == null) null else "已保存") }
    }

    fun readDiagnostics(show: Boolean) {
        val generation = openGeneration
        submit("诊断日志") {
            val result = if (show) store.diagnostics.read(32 * 1024) else null
            val status = store.diagnostics.state()
            data.update { it.copy(diagnosticState = status, diagnosticText = result.takeIf { generation == openGeneration }) }
        }
    }

    fun configureDiagnostics(enabled: Boolean, retentionDays: Int, include: Boolean) = submit("诊断日志") {
        val log = store.diagnostics
        val status = log.setSettings(enabled, DiagnosticPolicy.clampRetentionDays(retentionDays), include)
        data.update { it.copy(diagnosticState = status, notice = "已保存") }
    }

    fun clearDiagnostics() = submit("清空诊断日志") {
        ClientIncidentLog(app).clear()
        val status = store.diagnostics.clear()
        data.update { it.copy(diagnosticState = status, diagnosticText = null, notice = "诊断日志已清空") }
    }

    fun diagnostics() = sendIntent { shareDiagnostics() }
    fun checkRuntime() = submit("运行时自检") {
        reportProgress(22)
        val checks = controller.runRuntimeSelfCheck("check").getJSONArray("checks")
        reportProgress(92)
        val items = List(checks.length()) { i -> checks.getJSONObject(i).let { row -> row.getString("id") to row.getString("status") } }
        data.update { it.copy(checks = items) }
    }

    fun automationControl(action: AutomationControlAction, version: Int? = null) {
        // 紧急停止和暂停不能排在下载或导入任务之后。启动仍需通过用户确认与忙碌检查。
        val stopping = action == AutomationControlAction.EMERGENCY_STOP || action == AutomationControlAction.PAUSE
        if (closed || !foreground || (!stopping && data.value.busy)) return
        val generation = openGeneration
        scope.launch(Dispatchers.IO) {
            try {
                val owner = acquire()
                owner.audited(AuditEvent.ACCESSIBILITY_CONFIG) {
                    if (!stopping && (closed || !foreground || openGeneration != generation)) return@audited
                    UserAutomationControl.change(app, action, version)
                }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) { report(error) }
            finally {
                val status = AutomationControlStore.runtime(app)
                data.update { it.copy(automation = status) }
            }
        }
    }

    fun readTargets() = submit("无障碍自动化授权") {
        val current = TargetAccess.read(app)
        data.update { it.copy(access = current) }
    }

    fun changeTargets(expected: TargetAccess, action: String, pkg: String?, old: String?, fresh: String?) {
        val generation = openGeneration
        submit("无障碍自动化授权") {
            val next = audited(AuditEvent.ACCESSIBILITY_CONFIG) {
                if (!foreground || closed || generation != openGeneration || data.value.access !== expected) {
                    throw RuntimeFailure("SETTINGS_CHANGED", "设置已变更，请刷新")
                }
                TargetAccess.apply(app, expected, action, pkg, old, fresh)
            }
            data.update { it.copy(access = next, notice = "已保存") }
        }
    }

    fun readHistory(id: String?) = submit("历史记录") {
        if (id == null) {
            val records = automation.runs()
            data.update { it.copy(history = records, detail = null) }
        } else {
            require(data.value.history?.singleOrNull { it.id == id } != null)
            data.update { it.copy(detail = null) }
            val detail = automation.events(id)
            data.update { it.copy(detail = detail) }
        }
    }

    fun importMaa(uri: android.net.Uri) = submit("导入配置包") {
        automation.importPackage(uri, ::reportProgress)
        val list = automation.list()
        reportProgress(100)
        data.update { it.copy(maaPackages = list, notice = "导入成功") }
    }

    fun importMaaInbox() = submit("导入配置包") {
        reportProgress(18)
        automation.importInboxPackage()
        reportProgress(86)
        val list = automation.list()
        reportProgress(100)
        data.update { it.copy(maaPackages = list, notice = "导入成功") }
    }

    fun loadMaaDetail(id: String, task: String? = null, draft: JSONObject? = null) = submit("配置包") {
        reportProgress(24)
        val detail = automation.detail(id, task, draft)
        val sel = automation.selection(id)
        reportProgress(96)
        data.update { it.copy(maaDetail = detail, maaSelected = sel) }
    }

    fun saveMaaState(id: String, state: JSONObject?, currentTask: String? = null) = submit("配置包") {
        reportProgress(22)
        automation.saveMaaState(id, state)
        val detail = automation.detail(id, currentTask, null)
        val sel = automation.selection(id)
        val items = automation.list()
        reportProgress(98)
        data.update {
            it.copy(
                maaPackages = items,
                maaDetail = detail,
                maaSelected = sel,
                notice = if (state == null) "已恢复默认配置" else "已保存",
            )
        }
    }

    fun deleteMaa(id: String) = submit("配置包") {
        reportProgress(28)
        automation.deleteMaaPackage(id)
        val items = automation.list()
        reportProgress(98)
        data.update {
            it.copy(
                maaPackages = items,
                maaDetail = if (it.maaDetail?.id == id) null else it.maaDetail,
                maaSelected = if (it.maaSelected?.id == id) null else it.maaSelected,
                notice = "已删除",
            )
        }
    }

    fun runMaa(id: String, mode: String, task: String? = null, forceSwitch: Boolean = false) = submit("配置包") {
        reportProgress(28)
        val conflict = automation.runMaa(id, mode, task, forceSwitch)
        val progress = automation.progress()
        reportProgress(100)
        data.update {
            it.copy(
                maaConflict = conflict,
                maaProgress = progress,
                notice = if (conflict == null) "已启动执行" else null,
            )
        }
    }

    fun dismissMaaConflict() {
        data.update { it.copy(maaConflict = null) }
    }

    fun controlMaa(action: String) = submit("配置包") {
        automation.controlMaa(action)
        val progress = automation.progress()
        data.update { it.copy(maaProgress = progress) }
    }

    fun loadMaaHistory(packageId: String?) = submit("历史记录") {
        reportProgress(30)
        val rows = automation.runs(packageId)
        reportProgress(96)
        data.update { it.copy(maaHistory = rows, maaHistoryDetail = null, maaFailureFrame = null) }
    }

    fun loadMaaHistoryDetail(runId: String) = submit("历史记录") {
        reportProgress(32)
        val detail = automation.events(runId)
        reportProgress(96)
        data.update { it.copy(maaHistoryDetail = detail, maaFailureFrame = null) }
    }

    fun loadMaaFailureFrame(runId: String, index: Int) = submit("历史记录") {
        reportProgress(35)
        val bytes = automation.failureFrameBytes(runId, index)
        reportProgress(98)
        data.update { it.copy(maaFailureFrame = bytes) }
    }

    fun clearMaaFailureFrame() {
        data.update { it.copy(maaFailureFrame = null) }
    }

    fun switchSurfaceHost(
        activity: android.app.Activity?,
        hostWire: String,
        targetPackage: String? = null,
        widthPx: Int = 0,
        heightPx: Int = 0,
    ) {
        if (closed || !foreground) return
        if (!automation.needsVirtualScreenStart(hostWire)) {
            scope.launch(Dispatchers.Main.immediate) {
                try {
                    automation.validateHostPreconditions(hostWire)
                    val next = automation.applySurfaceHostOnMain(activity, hostWire)
                    data.update { it.copy(surfaceHost = next, error = null) }
                } catch (cancel: CancellationException) {
                    throw cancel
                } catch (error: Exception) {
                    report(error)
                    data.update { it.copy(surfaceHost = automation.resolveLiveSurfaceHost()) }
                }
            }
            return
        }
        submit("目标应用副屏") {
            reportProgress(15)
            automation.validateHostPreconditions(hostWire)
            reportProgress(35)
            automation.ensureVirtualScreenReady(targetPackage, widthPx, heightPx)
            reportProgress(82)
            val next = withContext(Dispatchers.Main.immediate) {
                automation.applySurfaceHostOnMain(activity, hostWire)
            }
            reportProgress(100)
            data.update { it.copy(surfaceHost = next) }
        }
    }

    fun maa(action: String, id: String, value: String?) = submit("配置包") {
        val selected = data.value.maaSelected
        if (action != "list" && action !in setOf("pause", "resume", "stop", "skip")) {
            require(data.value.maaPackages?.any { it.id == id } == true)
        }
        reportProgress(24)
        if (action !in setOf("list", "detail")) automation.operate(action, id, value, selected)
        if (action in setOf("list", "delete", "target")) {
            val items = automation.list()
            val access = data.value.access ?: runCatching { TargetAccess.read(app) }.getOrNull()
            data.update { it.copy(maaPackages = items, maaSelected = null, access = access ?: it.access) }
        }
        if (action == "detail" || action == "target") {
            val next = automation.selection(id)
            val detail = automation.detail(id, null, null)
            data.update { it.copy(maaSelected = next, maaDetail = detail) }
        }
        reportProgress(100)
    }

    suspend fun observeWorkflow() = withContext(Dispatchers.IO) {
        while (isActive) {
            val active = synchronized(workflowUpdates) {
                val run = AutomationWorkflowRunner.snapshotJson()
                val progress = automation.progress()
                val rec = automation.recordingState()
                val control = AutomationControlStore.runtime(app)
                val svcStatus = automation.readServiceStatus()
                val liveHost = automation.resolveLiveSurfaceHost()
                data.update {
                    it.copy(
                        run = run,
                        recording = rec,
                        automation = control,
                        serviceStatus = svcStatus,
                        maaProgress = progress,
                        surfaceHost = liveHost,
                    )
                }
                run.optBoolean("active") || progress.active || rec.optBoolean("active") || liveHost != "inline"
            }
            delay(if (active) 800L else 3000L)
        }
    }

    fun closeDraft() {
        if (!data.value.busy) data.update { it.copy(draft = null) }
    }

    fun writeDraft(draft: WorkflowDraft, value: AutomationWorkflow?, revision: String?) = submit("自动化工作流") {
        require(data.value.draft === draft)
        val source = AutomationWorkflowPreferences.from(app)
        audited(AuditEvent.ACCESSIBILITY_CONFIG) {
            if (value != null) draft.save(source, value, System.currentTimeMillis()) else draft.revise(source, revision)
        }
        data.update { it.copy(draft = null, notice = "已保存") }
        val list = AutomationWorkflowStore.list(source)
        data.update { it.copy(workflows = list) }
    }

    fun writeDraftFull(draft: WorkflowDraft, value: AutomationWorkflow?, revision: String?) = submit("自动化工作流") {
        require(data.value.draft === draft)
        val source = AutomationWorkflowPreferences.from(app)
        reportProgress(28)
        audited(AuditEvent.ACCESSIBILITY_CONFIG) {
            if (value != null) draft.saveFull(source, value, System.currentTimeMillis()) else draft.revise(source, revision)
        }
        val list = AutomationWorkflowStore.list(source)
        reportProgress(100)
        data.update { it.copy(draft = null, workflows = list, notice = "已保存") }
    }

    fun createWorkflowForPackage(defaultPackage: String) {
        val generation = openGeneration
        submit("自动化工作流") {
            val draft = WorkflowDraft.create(defaultPackage)
            withContext(Dispatchers.Main.immediate) {
                if (foreground && generation == openGeneration) data.update { it.copy(draft = draft) }
            }
        }
    }

    fun toggleWorkflowEnabled(id: String, enabled: Boolean) = submit("自动化工作流") {
        audited(AuditEvent.ACCESSIBILITY_CONFIG) {
            automation.toggleWorkflowEnabled(id, enabled)
        }
        val list = AutomationWorkflowStore.list(AutomationWorkflowPreferences.from(app))
        data.update { it.copy(workflows = list, notice = if (enabled) "已启用" else "已停用") }
    }

    fun deleteWorkflowDirect(id: String) = submit("自动化工作流") {
        audited(AuditEvent.ACCESSIBILITY_CONFIG) {
            automation.deleteWorkflow(id)
        }
        val list = AutomationWorkflowStore.list(AutomationWorkflowPreferences.from(app))
        data.update {
            it.copy(
                workflows = list,
                reviewWorkflow = if (it.reviewWorkflow?.id == id) null else it.reviewWorkflow,
                notice = "已删除",
            )
        }
    }

    fun openWorkflowReview(id: String) = submit("自动化工作流") {
        reportProgress(28)
        val wf = automation.getWorkflow(id) ?: throw RuntimeFailure("WORKFLOW_CHANGED", "工作流已变更，请刷新")
        val revs = automation.listWorkflowRevisions(id)
        reportProgress(100)
        data.update { it.copy(reviewWorkflow = wf, reviewRevisions = revs) }
    }

    fun closeWorkflowReview() {
        data.update { it.copy(reviewWorkflow = null, reviewRevisions = emptyList()) }
    }

    fun rollbackWorkflowReview(id: String, targetRevision: String) = submit("自动化工作流") {
        val wf = audited(AuditEvent.ACCESSIBILITY_CONFIG) { automation.rollbackWorkflow(id, targetRevision) }
        val revs = automation.listWorkflowRevisions(id)
        val list = AutomationWorkflowStore.list(AutomationWorkflowPreferences.from(app))
        data.update { it.copy(workflows = list, reviewWorkflow = wf, reviewRevisions = revs, notice = "已回退版本") }
    }

    fun resolveWorkflowPatch(id: String, patchId: String, action: String) = submit("自动化工作流") {
        val wf = audited(AuditEvent.ACCESSIBILITY_CONFIG) { automation.resolveWorkflowPatch(id, patchId, action) }
        val revs = automation.listWorkflowRevisions(id)
        val list = AutomationWorkflowStore.list(AutomationWorkflowPreferences.from(app))
        data.update {
            it.copy(
                workflows = list,
                reviewWorkflow = wf,
                reviewRevisions = revs,
                notice = if (action == "merge") "已合并补丁" else "已忽略补丁",
            )
        }
    }

    fun revertWorkflowPatch(id: String, revision: String) = submit("自动化工作流") {
        val wf = audited(AuditEvent.ACCESSIBILITY_CONFIG) { automation.revertWorkflowPatch(id, revision) }
        val revs = automation.listWorkflowRevisions(id)
        val list = AutomationWorkflowStore.list(AutomationWorkflowPreferences.from(app))
        data.update { it.copy(workflows = list, reviewWorkflow = wf, reviewRevisions = revs, notice = "已撤回补丁") }
    }

    fun loadAppQueue(packageName: String) = submit("自动化工作流") {
        if (packageName.isBlank()) {
            data.update { it.copy(appQueue = null) }
            return@submit
        }
        val queue = automation.getAppQueue(packageName)
        data.update { it.copy(appQueue = queue) }
    }

    fun saveAppQueue(config: AutomationAppQueueConfig, andRun: Boolean = false) = submit("自动化工作流") {
        reportProgress(28)
        val saved = audited(AuditEvent.ACCESSIBILITY_CONFIG) { automation.saveAppQueue(config) }
        val nextRun = if (andRun) automation.startAppQueue(config.packageName) else data.value.run
        reportProgress(100)
        data.update {
            it.copy(
                appQueue = saved,
                run = nextRun,
                notice = if (andRun) "已开始执行应用队列" else "已保存",
            )
        }
    }

    fun startRecording(
        packageName: String,
        workflowName: String?,
        width: Int,
        height: Int,
        showOverlay: Boolean,
        openPreview: Boolean,
        activity: android.app.Activity?,
    ) = submit("自动化工作流") {
        val rec = audited(AuditEvent.ACCESSIBILITY_CONFIG) {
            automation.startRecording(packageName, workflowName, width, height, showOverlay, openPreview, activity)
        }
        data.update { it.copy(recording = rec, notice = "已开始录制") }
    }

    fun stopRecording(save: Boolean, discard: Boolean, workflowName: String?, openEditor: Boolean) {
        val generation = openGeneration
        submit("自动化工作流") {
            val (rec, saved) = audited(AuditEvent.ACCESSIBILITY_CONFIG) {
                automation.stopRecording(save, discard, workflowName)
            }
            val list = AutomationWorkflowStore.list(AutomationWorkflowPreferences.from(app))
            val draft = if (openEditor && saved != null) {
                WorkflowDraft.editById(AutomationWorkflowPreferences.from(app), saved.id)
            } else null
            withContext(Dispatchers.Main.immediate) {
                data.update {
                    it.copy(
                        recording = rec,
                        workflows = list,
                        draft = if (draft != null && foreground && generation == openGeneration) draft else it.draft,
                        notice = when {
                            discard -> "已丢弃录制"
                            saved != null -> "已保存录制工作流"
                            else -> "已停止录制"
                        },
                    )
                }
            }
        }
    }

    fun preflightBatch(selectedPackages: List<String>) = submit("自动化工作流") {
        val packages = data.value.maaPackages ?: automation.list()
        val report = automation.preflightMultiApp(selectedPackages, packages)
        data.update { it.copy(maaPackages = packages, batchPreflight = report) }
    }

    fun runMultiAppBatch(selectedPackages: List<String>, policyWire: String) = submit("自动化工作流") {
        val packages = data.value.maaPackages ?: automation.list()
        val result = automation.startMultiAppBatch(selectedPackages, packages, policyWire)
        val preflight = result.optJSONObject("preflight")
        val progress = automation.progress()
        data.update {
            it.copy(
                maaPackages = packages,
                batchPreflight = preflight ?: it.batchPreflight,
                maaProgress = progress,
                notice = if (result.optBoolean("started", true) && preflight == null) "已启动多应用批跑" else null,
            )
        }
    }

    fun selectAutomationApp(packageName: String) {
        data.update { it.copy(selectedAppPackage = packageName) }
        if (packageName.isNotBlank()) {
            loadAutomationAppDetail(packageName)
        }
    }

    fun loadAutomationAppDetail(packageName: String) = submit("自动化工作流") {
        reportProgress(20)
        automation.importStagedWorkflowsIfPresent()
        val list = AutomationWorkflowStore.list(AutomationWorkflowPreferences.from(app))
        val packages = runCatching { automation.list() }.getOrElse { data.value.maaPackages.orEmpty() }
        val access = runCatching { TargetAccess.read(app) }.getOrElse { data.value.access }
        val rulePkgs = runCatching { automation.readRulePackages() }.getOrElse { emptyList() }
        val cfg = runCatching { automation.readAppConfigState(packageName) }.getOrNull()
        val rules = runCatching { automation.readAppRules(packageName) }.getOrElse { emptyList() }
        val queue = runCatching { automation.getAppQueue(packageName) }.getOrNull()
        val maaForApp = packages.firstOrNull { it.packageName == packageName }
        val maaDetail = maaForApp?.let { runCatching { automation.detail(it.id, null, null) }.getOrNull() }
        val firstFlowId = list.workflows.firstOrNull { it.packageName == packageName }?.id.orEmpty()
        val firstSteps = firstFlowId.takeIf { it.isNotBlank() }?.let { runCatching { automation.getWorkflow(it)?.steps.orEmpty() }.getOrElse { emptyList() } }.orEmpty()
        reportProgress(100)
        data.update {
            it.copy(
                selectedAppPackage = packageName,
                workflows = list,
                maaPackages = packages,
                maaDetail = maaDetail ?: if (maaForApp == null) null else it.maaDetail,
                access = access,
                rulePackages = rulePkgs,
                appQueue = queue,
                appRulesPkg = packageName,
                appConfigState = cfg,
                appPaused = cfg?.config?.paused,
                appRules = rules,
                activeWorkflowDetailId = firstFlowId,
                activeWorkflowSteps = firstSteps,
                serviceStatus = automation.readServiceStatus(),
            )
        }
    }

    fun loadWorkflowStepsPreview(workflowId: String) = submit("自动化工作流") {
        val steps = automation.getWorkflow(workflowId)?.steps.orEmpty()
        data.update { it.copy(activeWorkflowDetailId = workflowId, activeWorkflowSteps = steps) }
    }

    fun loadAppRules(packageName: String) = submit("自动化工作流") {
        if (packageName.isBlank()) {
            data.update { it.copy(appRulesPkg = "", appPaused = null, appConfigState = null, appRules = emptyList()) }
            return@submit
        }
        val cfg = automation.readAppConfigState(packageName)
        val rules = automation.readAppRules(packageName)
        val rulePkgs = runCatching { automation.readRulePackages() }.getOrElse { emptyList() }
        data.update {
            it.copy(
                appRulesPkg = packageName,
                appConfigState = cfg,
                appPaused = cfg.config.paused,
                appRules = rules,
                rulePackages = rulePkgs,
            )
        }
    }

    fun saveAppConfig(packageName: String, config: AccessibilityAppConfig) = submit("自动化工作流") {
        val saved = audited(AuditEvent.ACCESSIBILITY_CONFIG) { automation.saveAppConfigState(packageName, config) }
        data.update { it.copy(appRulesPkg = packageName, appConfigState = saved, appPaused = saved.config.paused, notice = "已保存") }
    }

    fun readAppRuleForEdit(packageName: String, ruleId: String, onLoaded: (AutomationRule?) -> Unit) {
        scope.launch(Dispatchers.IO) {
            val loaded = runCatching { automation.readAppRuleFull(packageName, ruleId) }.getOrNull()
            withContext(Dispatchers.Main.immediate) { onLoaded(loaded) }
        }
    }

    fun saveAppRule(packageName: String, mode: String, rule: AutomationRule) = submit("自动化工作流") {
        val rules = audited(AuditEvent.ACCESSIBILITY_CONFIG) { automation.saveAppRule(packageName, mode, rule) }
        val rulePkgs = runCatching { automation.readRulePackages() }.getOrElse { emptyList() }
        data.update { it.copy(appRulesPkg = packageName, appRules = rules, rulePackages = rulePkgs, notice = "已保存") }
    }

    fun setAppPaused(packageName: String, paused: Boolean) = submit("自动化工作流") {
        val next = audited(AuditEvent.ACCESSIBILITY_CONFIG) { automation.setAppAutomationPaused(packageName, paused) }
        val cfg = automation.readAppConfigState(packageName)
        data.update { it.copy(appRulesPkg = packageName, appConfigState = cfg, appPaused = next, notice = "已保存") }
    }

    fun toggleAppRule(packageName: String, ruleId: String, enabled: Boolean) = submit("自动化工作流") {
        val rules = audited(AuditEvent.ACCESSIBILITY_CONFIG) { automation.setAppRuleEnabled(packageName, ruleId, enabled) }
        data.update { it.copy(appRulesPkg = packageName, appRules = rules, notice = "已保存") }
    }

    fun deleteAppRule(packageName: String, ruleId: String) = submit("自动化工作流") {
        val rules = audited(AuditEvent.ACCESSIBILITY_CONFIG) { automation.deleteAppRule(packageName, ruleId) }
        val rulePkgs = runCatching { automation.readRulePackages() }.getOrElse { emptyList() }
        data.update { it.copy(appRulesPkg = packageName, appRules = rules, rulePackages = rulePkgs, notice = "已删除") }
    }

    fun loadAutomationLogs() = submit("历史记录") {
        reportProgress(25)
        val taskState = automation.readAutomationTaskState()
        val sessionRuns = automation.readSessionRuns()
        val records = automation.runs()
        val progress = automation.progress()
        reportProgress(100)
        data.update {
            it.copy(
                automationTaskState = taskState,
                sessionRuns = sessionRuns,
                history = records,
                detail = null,
                maaProgress = progress,
                serviceStatus = automation.readServiceStatus(),
            )
        }
    }

    fun cancelAutomationTask() = submit("历史记录") {
        val next = automation.cancelAutomationTask()
        data.update { it.copy(automationTaskState = next, notice = "已停止当前任务") }
    }

    fun workflow(action: String, id: String?) {
        val generation = openGeneration
        submit("自动化工作流") {
            if (action == "create" || action == "edit" || action == "clone") {
                val store = AutomationWorkflowPreferences.from(app)
                val draft = when (action) {
                    "create" -> WorkflowDraft.create()
                    "clone" -> {
                        val existing = id?.let { AutomationWorkflowStore.get(store, it) }
                            ?: throw RuntimeFailure("WORKFLOW_CHANGED", "工作流已变更，请刷新")
                        WorkflowDraft.cloneFrom(existing)
                    }
                    else -> {
                        val row = data.value.workflows?.workflows?.singleOrNull { it.id == id }
                            ?: throw RuntimeFailure("WORKFLOW_CHANGED", "工作流已变更，请刷新")
                        WorkflowDraft.edit(store, row)
                    }
                }
                withContext(Dispatchers.Main.immediate) {
                    if (foreground && generation == openGeneration) data.update { it.copy(draft = draft) }
                }
            } else runWorkflowAction(action, id)
        }
    }

    fun importWorkflow(uri: android.net.Uri) = submit("自动化工作流") {
        automation.importWorkflowUri(uri, ::reportProgress)
        val list = AutomationWorkflowStore.list(AutomationWorkflowPreferences.from(app))
        data.update { it.copy(workflows = list, notice = "导入成功") }
    }

    private fun runWorkflowAction(action: String, id: String?) {
        val source = AutomationWorkflowPreferences.from(app)
        if (action == "list") {
            reportProgress(20)
            automation.importStagedWorkflowsIfPresent()
            val list = AutomationWorkflowStore.list(source)
            reportProgress(60)
            val packages = runCatching { automation.list() }.getOrElse { data.value.maaPackages }
            val access = runCatching { TargetAccess.read(app) }.getOrElse { data.value.access }
            val rulePkgs = runCatching { automation.readRulePackages() }.getOrElse { emptyList() }
            val rec = automation.recordingState()
            val svcStatus = automation.readServiceStatus()
            reportProgress(100)
            data.update {
                it.copy(
                    workflows = list,
                    maaPackages = packages,
                    access = access,
                    rulePackages = rulePkgs,
                    recording = rec,
                    serviceStatus = svcStatus,
                )
            }
        } else if (action == "skip") {
            synchronized(workflowUpdates) {
                val run = automation.skipWorkflowQueue()
                data.update { it.copy(run = run) }
            }
        } else synchronized(workflowUpdates) {
            val run = if (action == "start") {
                val selected = data.value.workflows?.workflows?.singleOrNull { it.id == id && it.enabled }
                    ?: throw RuntimeFailure("WORKFLOW_INVALID", "工作流不可用")
                if (AutomationControlStore.runtime(app) != AutomationRuntime.RUNNING) throw RuntimeFailure("AUTOMATION_DISABLED", "请先开启自动化")
                AutomationWorkflowRunner.start(app, selected.id, showOverlay = true, expectedRevision = selected.revision)
            } else synchronized(workflowActivityLock) {
                val active = AutomationWorkflowRunner.snapshotJson()
                require(!id.isNullOrBlank() && active.optBoolean("active") && active.optString("workflowId") == id)
                when (action) {
                    "pause" -> AutomationWorkflowRunner.pause()
                    "resume" -> AutomationWorkflowRunner.resume()
                    "stop" -> AutomationWorkflowRunner.stop()
                    else -> throw RuntimeFailure("WORKFLOW_INVALID", "工作流操作无效")
                }
            }
            data.update { it.copy(run = run) }
        }
    }
}
