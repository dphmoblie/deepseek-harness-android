package io.deepseekharness.mobile.accessibility

import org.json.JSONArray
import org.json.JSONObject

/** L1–L4 分级兜底策略配置（纯 Kotlin，可直接在 JVM 单测覆盖）。 */
internal data class AutomationFallbackPolicy(
    val retries: Int = 2,
    val watchdogEnabled: Boolean = true,
    val externalStrategy: String = "skip",
    val failureStrategy: String = "pause",
    val homingOnSkip: Boolean = true,
    val restartOnceEnabled: Boolean = true,
    val multiAppPolicy: String = "isolate_continue",
    val aiMaxSteps: Int = 3,
    val harnessCallable: Boolean = false,
) {
    fun toJson(): JSONObject = workflowJson(
        "retries" to retries,
        "watchdogEnabled" to watchdogEnabled,
        "external" to externalStrategy,
        "failure" to failureStrategy,
        "homingOnSkip" to homingOnSkip,
        "restartOnce" to restartOnceEnabled,
        "multiAppPolicy" to multiAppPolicy,
        "aiMaxSteps" to aiMaxSteps,
        "harnessCallable" to harnessCallable,
    )

    companion object {
        val EXTERNAL_STRATEGIES = setOf("skip", "pause", "ai")
        val FAILURE_STRATEGIES = setOf("pause", "ai", "skip_with_homing", "restart", "stop")
        val MULTI_APP_POLICIES = setOf("isolate_continue", "pause_all", "stop_all")

        fun defaultJson(): JSONObject = AutomationFallbackPolicy().toJson()

        fun fromJson(json: JSONObject?): AutomationFallbackPolicy {
            if (json == null || json.length() == 0) return AutomationFallbackPolicy()
            val retries = json.optInt("retries", 2)
            require(retries in 0..5) { "重试次数必须在 0..5 之间" }
            val external = json.optString("external", "skip")
            require(external in EXTERNAL_STRATEGIES) { "外部扩展策略无效" }
            val failure = json.optString("failure", "pause")
            require(failure in FAILURE_STRATEGIES) { "节点失败策略无效" }
            val multiApp = json.optString("multiAppPolicy", "isolate_continue")
            require(multiApp in MULTI_APP_POLICIES) { "多应用失败策略无效" }
            val aiMaxSteps = json.optInt("aiMaxSteps", 3)
            require(aiMaxSteps in 1..10) { "AI 接手步数上限必须在 1..10 之间" }
            return AutomationFallbackPolicy(
                retries = retries,
                watchdogEnabled = json.optBoolean("watchdogEnabled", true),
                externalStrategy = external,
                failureStrategy = failure,
                homingOnSkip = json.optBoolean("homingOnSkip", true),
                restartOnceEnabled = json.optBoolean("restartOnce", true),
                multiAppPolicy = multiApp,
                aiMaxSteps = aiMaxSteps,
                harnessCallable = json.optBoolean("harnessCallable", false),
            )
        }
    }
}

internal enum class FallbackTier { L1, L2, L3, L4 }

internal enum class FallbackAction {
    WAIT_AND_RETRY,
    WATCHDOG_RESCAN,
    FOLLOW_ON_ERROR,
    SKIP_EXTERNAL,
    AI_TAKEOVER,
    MANUAL_PAUSE,
    SKIP_AFTER_HOMING,
    RESTART_APP_ONCE,
    ISOLATE_NEXT_APP,
    PAUSE_ALL,
    STOP_ALL,
    HARD_STOP,
}

internal data class FallbackDecision(
    val tier: FallbackTier,
    val action: FallbackAction,
    val reason: String,
    val degradedFromAi: Boolean = false,
)

/**
 * 纯状态机判定器：严守 L4 fail-closed、AI 接手三要件缺一即降级人工暂停、
 * 跳过前必须归位且归位失败严禁盲续、L3 应用重启最多 1 次。
 */
internal object AutomationFallbackMachine {
    private val hardGateCodes = setOf(
        "LOCKSCREEN",
        "SCREEN_OFF",
        "SHIZUKU_DISCONNECTED",
        "ACCESSIBILITY_DISCONNECTED",
        "SENSITIVE_WINDOW",
        "EMERGENCY_STOP",
        "AUTOMATION_MASTER_DISABLED",
        "AUTOMATION_APP_PAUSED",
        "AUTOMATION_APP_NOT_ALLOWED",
    )

    fun isHardGate(code: String?): Boolean = code != null && code in hardGateCodes

    fun canAiTakeover(
        harnessRunning: Boolean,
        externallyAuthorized: Boolean,
        recoverySessionId: String?,
    ): Boolean = harnessRunning && externallyAuthorized && !recoverySessionId.isNullOrBlank()

    fun decideL1(
        attempt: Int,
        maxRetries: Int,
        watchdogEnabled: Boolean,
        watchdogAlreadyRan: Boolean,
        hasOnErrorEdge: Boolean,
    ): FallbackDecision? = when {
        attempt < maxRetries -> FallbackDecision(FallbackTier.L1, FallbackAction.WAIT_AND_RETRY, "retry_${attempt + 1}")
        watchdogEnabled && !watchdogAlreadyRan -> FallbackDecision(FallbackTier.L1, FallbackAction.WATCHDOG_RESCAN, "watchdog")
        hasOnErrorEdge -> FallbackDecision(FallbackTier.L1, FallbackAction.FOLLOW_ON_ERROR, "on_error")
        else -> null
    }

    fun decideL2(
        policy: AutomationFallbackPolicy,
        externalCustom: Boolean,
        aiReady: Boolean,
        homingAvailable: Boolean,
        homingSucceeded: Boolean?,
        restartsUsed: Int,
    ): FallbackDecision {
        if (externalCustom) {
            return when (policy.externalStrategy) {
                "skip" -> FallbackDecision(FallbackTier.L2, FallbackAction.SKIP_EXTERNAL, "external_skip")
                "ai" -> if (aiReady) {
                    FallbackDecision(FallbackTier.L2, FallbackAction.AI_TAKEOVER, "external_ai")
                } else {
                    FallbackDecision(FallbackTier.L2, FallbackAction.MANUAL_PAUSE, "external_ai_unavailable_pause", degradedFromAi = true)
                }
                else -> FallbackDecision(FallbackTier.L2, FallbackAction.MANUAL_PAUSE, "external_pause")
            }
        }
        return when (policy.failureStrategy) {
            "ai" -> if (aiReady) {
                FallbackDecision(FallbackTier.L2, FallbackAction.AI_TAKEOVER, "node_ai")
            } else {
                FallbackDecision(FallbackTier.L2, FallbackAction.MANUAL_PAUSE, "node_ai_unavailable_pause", degradedFromAi = true)
            }
            "skip_with_homing" -> when {
                policy.homingOnSkip && homingAvailable && homingSucceeded == false -> {
                    if (policy.restartOnceEnabled && restartsUsed < 1) {
                        FallbackDecision(FallbackTier.L3, FallbackAction.RESTART_APP_ONCE, "homing_failed_restart")
                    } else {
                        FallbackDecision(FallbackTier.L2, FallbackAction.MANUAL_PAUSE, "homing_failed_pause")
                    }
                }
                else -> FallbackDecision(FallbackTier.L2, FallbackAction.SKIP_AFTER_HOMING, "skip_with_homing")
            }
            "restart" -> if (policy.restartOnceEnabled && restartsUsed < 1) {
                FallbackDecision(FallbackTier.L3, FallbackAction.RESTART_APP_ONCE, "restart_once")
            } else {
                FallbackDecision(FallbackTier.L2, FallbackAction.MANUAL_PAUSE, "restart_exhausted_pause")
            }
            "stop" -> FallbackDecision(FallbackTier.L2, FallbackAction.STOP_ALL, "stop_on_failure")
            else -> FallbackDecision(FallbackTier.L2, FallbackAction.MANUAL_PAUSE, "node_pause")
        }
    }

    fun decideL3(
        policy: AutomationFallbackPolicy,
        appCrashedOrHung: Boolean,
        restartsUsed: Int,
        isMultiApp: Boolean,
    ): FallbackDecision {
        if (appCrashedOrHung && policy.restartOnceEnabled && restartsUsed < 1) {
            return FallbackDecision(FallbackTier.L3, FallbackAction.RESTART_APP_ONCE, "app_crash_restart_once")
        }
        if (!isMultiApp) {
            return FallbackDecision(FallbackTier.L3, FallbackAction.MANUAL_PAUSE, "single_app_failed_pause")
        }
        return when (policy.multiAppPolicy) {
            "pause_all" -> FallbackDecision(FallbackTier.L3, FallbackAction.PAUSE_ALL, "multi_app_pause_all")
            "stop_all" -> FallbackDecision(FallbackTier.L3, FallbackAction.STOP_ALL, "multi_app_stop_all")
            else -> FallbackDecision(FallbackTier.L3, FallbackAction.ISOLATE_NEXT_APP, "multi_app_isolate_continue")
        }
    }

    fun decideL4(code: String): FallbackDecision =
        FallbackDecision(FallbackTier.L4, FallbackAction.HARD_STOP, code)
}

/** 单应用启动冲突信息：副屏被队列外其他应用占用时不静默踢掉旧应用。 */
internal data class VirtualScreenConflict(
    val occupyingPackage: String,
    val width: Int,
    val height: Int,
    val requestedPackage: String,
) {
    fun toJson(): JSONObject = workflowJson(
        "occupyingPackage" to occupyingPackage,
        "width" to width,
        "height" to height,
        "requestedPackage" to requestedPackage,
    )
}

internal fun detectVirtualScreenConflict(
    active: Boolean,
    occupyingPackage: String?,
    width: Int,
    height: Int,
    requestedPackage: String,
    forceSwitch: Boolean,
): VirtualScreenConflict? {
    if (!active || forceSwitch || occupyingPackage.isNullOrBlank() || occupyingPackage == requestedPackage) return null
    return VirtualScreenConflict(occupyingPackage, width, height, requestedPackage)
}

/** 多应用批量队列条目与启动前全量预检结果。 */
internal data class MultiAppBatchItem(
    val packageName: String,
    val kind: String, // "maa" | "native"
    val packageId: String? = null,
    val surface: String = "virtual_screen",
    val width: Int = 1280,
    val height: Int = 720,
    val taskCount: Int = 0,
) {
    fun toJson(status: String = "pending", errorCode: String? = null): JSONObject = workflowJson(
        "packageName" to packageName,
        "kind" to kind,
        "packageId" to packageId,
        "surface" to surface,
        "width" to width,
        "height" to height,
        "taskCount" to taskCount,
        "status" to status,
        "errorCode" to errorCode,
    )
}

internal data class PreflightIssue(
    val packageName: String,
    val code: String,
    val message: String,
    val severity: String = "error", // "error" | "warning"
) {
    fun toJson(): JSONObject = workflowJson(
        "packageName" to packageName,
        "code" to code,
        "message" to message,
        "severity" to severity,
    )
}

internal data class MultiAppPreflightReport(
    val ok: Boolean,
    val issues: List<PreflightIssue>,
    val mainScreenPackages: List<String>,
) {
    fun toJson(): JSONObject = workflowJson(
        "ok" to ok,
        "issues" to JSONArray(issues.map(PreflightIssue::toJson)),
        "mainScreenPackages" to JSONArray(mainScreenPackages),
    )
}

internal fun preflightMultiApp(
    items: List<MultiAppBatchItem>,
    masterRunning: Boolean,
    isAllowed: (String) -> Boolean,
    isPaused: (String) -> Boolean,
): MultiAppPreflightReport {
    val issues = mutableListOf<PreflightIssue>()
    val mainPackages = mutableListOf<String>()
    if (!masterRunning) {
        issues += PreflightIssue("", "AUTOMATION_MASTER_DISABLED", "请先开启自动化总开关")
    }
    if (items.isEmpty()) {
        issues += PreflightIssue("", "AUTOMATION_BATCH_EMPTY", "请至少勾选一个应用")
    }
    val seen = mutableSetOf<String>()
    for (item in items) {
        if (!AccessibilityAutomationPolicy.validPackage(item.packageName)) {
            issues += PreflightIssue(item.packageName, "INVALID_PACKAGE", "应用包名无效：${item.packageName}")
            continue
        }
        if (!seen.add(item.packageName)) {
            issues += PreflightIssue(item.packageName, "DUPLICATE_PACKAGE", "重复勾选了应用：${item.packageName}")
            continue
        }
        if (isPaused(item.packageName)) {
            issues += PreflightIssue(item.packageName, "AUTOMATION_APP_PAUSED", "${item.packageName} 当前已单独暂停")
        }
        if (!isAllowed(item.packageName)) {
            issues += PreflightIssue(item.packageName, "AUTOMATION_APP_NOT_ALLOWED", "${item.packageName} 不在无障碍白名单中")
        }
        if (item.taskCount <= 0) {
            issues += PreflightIssue(item.packageName, "AUTOMATION_NO_TASKS", "${item.packageName} 没有已勾选的可执行任务")
        }
        if (item.surface == "main_screen") {
            mainPackages += item.packageName
            issues += PreflightIssue(
                item.packageName,
                "MAIN_SCREEN_FOREGROUND_NOTICE",
                "切到 ${item.packageName} 时会拉到手机前台并给出 3 秒提示",
                severity = "warning",
            )
        }
    }
    return MultiAppPreflightReport(issues.none { it.severity == "error" }, issues, mainPackages)
}

/** 按任务分组的环形执行日志（严禁写入密码或整屏文字）；可选回调负责把同一条脱敏事件落盘。 */
internal class AutomationTaskLogBuffer(
    private val maxEntries: Int = 400,
    private val onRecord: ((JSONObject) -> Unit)? = null,
) {
    private val entries = ArrayDeque<JSONObject>()

    @Synchronized
    fun record(
        task: String,
        node: String,
        event: String,
        tier: String = "",
        detail: String = "",
        score: Double? = null,
        atMs: Long = System.currentTimeMillis(),
    ) {
        val safeDetail = detail.replace(Regex("[\\p{Cntrl}]"), " ").take(160)
        val entry = workflowJson(
            "atMs" to atMs,
            "task" to task.take(80),
            "node" to node.take(100),
            "event" to event.take(40),
            "tier" to tier.take(8),
            "detail" to safeDetail,
            "score" to score,
        )
        entries.addLast(entry)
        while (entries.size > maxEntries) entries.removeFirst()
        onRecord?.let { runCatching { it(entry) } }
    }

    @Synchronized
    fun snapshot(): JSONArray = JSONArray(entries.toList())

    @Synchronized
    fun clear() { entries.clear() }
}
