package io.deepseekharness.mobile.launcher

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.accessibility.*
import org.json.JSONObject

private val NATIVE_WB_TABS = listOf(
    "tasks" to "任务链",
    "details" to "步骤与编辑",
    "fallback" to "兜底与 AI",
    "logs" to "日志",
)

private val BATCH_POLICIES = listOf(
    "isolate_continue" to "隔离失败应用并继续下一个",
    "pause_all" to "暂停整条批跑队列",
    "stop_all" to "停止全部",
)

private val QUEUE_FAILURE_OPTS = listOf(
    "homing_and_continue" to "按需归位并继续",
    "pause_queue" to "暂停队列",
    "stop_queue" to "停止队列",
)

private val CANVAS_PRESETS = listOf(
    "0x0" to "跟随副屏设置",
    "720x1280" to "竖屏 · 720 × 1280",
    "726x1600" to "竖屏 · 726 × 1600",
    "1280x720" to "横屏 · 1280 × 720",
)

/**
 * 1. 运行控制与规则主入口（1:1 对齐 test_06_params_hub.png）
 *    自动化总开关（3 按钮 + 满宽红急停 + 无障碍服务状态）+ 副屏状态条 + 3 张功能入口卡。
 */
@Composable
internal fun NativeAutomationHubPanel(
    runtime: AutomationRuntime?,
    serviceStatus: String,
    maaProgress: MaaProgress?,
    workflowRun: JSONObject?,
    recording: JSONObject?,
    busy: Boolean,
    tr: (String) -> String,
    onStart: () -> Unit,
    onPause: () -> Unit,
    onResume: () -> Unit,
    onEmergencyStop: () -> Unit,
    onControlMaa: (String) -> Unit,
    onControlWorkflow: (String, String?) -> Unit,
    onOpenCreate: () -> Unit,
    onOpenLibrary: () -> Unit,
    onOpenLogs: () -> Unit,
) {
    val palette = LocalDshPalette.current
    val context = LocalContext.current
    val running = runtime == AutomationRuntime.RUNNING
    val paused = runtime == AutomationRuntime.PAUSED
    val off = runtime == null || runtime == AutomationRuntime.OFF

    val runtimeChipText = when (runtime) {
        AutomationRuntime.RUNNING -> tr("自动化运行中")
        AutomationRuntime.PAUSED -> tr("自动化已暂停")
        else -> tr("自动化已关闭")
    }
    val runtimeChipTone = when (runtime) {
        AutomationRuntime.RUNNING -> DshChipTone.SUCCESS
        AutomationRuntime.PAUSED -> DshChipTone.AMBER
        else -> DshChipTone.NEUTRAL
    }
    val serviceNote = when (serviceStatus) {
        "connected" -> "${tr("无障碍服务已连接")}${tr("：已连接，仅总开关运行中执行规则")}"
        "enabled_disconnected" -> "${tr("系统已开启，但服务未连接")}${tr("：请在系统无障碍设置中手动开启或重开")}"
        else -> "${tr("系统未开启")}${tr("：请在系统无障碍设置中手动开启或重开")}"
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        // 卡片 1：紧凑型自动化总开关（单行标题+运行态胶囊 + 紧凑 3+1 控制条 + 单行无障碍状态）
        DshCard(contentPadding = PaddingValues(horizontal = 14.dp, vertical = 11.dp), verticalSpacing = 8.dp) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    Modifier
                        .size(32.dp)
                        .clip(RoundedCornerShape(9.dp))
                        .background(palette.accentSoft)
                        .border(1.dp, palette.accentLine, RoundedCornerShape(9.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(DshIcons.Play, null, tint = palette.accent, modifier = Modifier.size(16.dp))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(
                        tr("自动化总开关"),
                        color = palette.cardInk,
                        fontSize = 14.5.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        tr("暂停后需手动重新开启"),
                        color = palette.cardMuted,
                        fontSize = 11.5.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                DshStatusChip(runtimeChipText, runtimeChipTone)
            }
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    DshPrimaryButton(
                        text = tr("开始"),
                        icon = DshIcons.Play,
                        enabled = !busy && !running,
                        compact = true,
                        glow = false,
                        modifier = Modifier.weight(1f),
                        onClick = onStart,
                    )
                    DshSecondaryButton(
                        text = tr("暂停"),
                        icon = DshIcons.Square,
                        // 暂停与紧急停止不受长操作 busy 锁阻塞（与 LauncherViewModel.automationControl 保持一致）。
                        enabled = running,
                        compact = true,
                        modifier = Modifier.weight(1f),
                        onClick = onPause,
                    )
                    DshSecondaryButton(
                        text = tr("继续"),
                        icon = DshIcons.Play,
                        enabled = !busy && paused,
                        compact = true,
                        modifier = Modifier.weight(1f),
                        onClick = onResume,
                    )
                }
                DshDangerQuietButton(
                    text = tr("紧急停止"),
                    icon = DshIcons.AlertTriangle,
                    enabled = !off || workflowRun?.optBoolean("active") == true || maaProgress?.active == true,
                    compact = true,
                    fullWidth = true,
                    onClick = onEmergencyStop,
                )
            }
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val svcDot = when (serviceStatus) {
                    "connected" -> palette.green
                    "enabled_disconnected" -> palette.amberDot
                    else -> palette.dotIdle
                }
                Box(Modifier.size(7.dp).clip(CircleShape).background(svcDot))
                Text(
                    serviceNote,
                    color = palette.cardMuted,
                    fontSize = 11.5.sp,
                    lineHeight = 15.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (serviceStatus != "connected") {
                    MonitorPillBtn(
                        label = tr("无障碍设置"),
                        icon = DshIcons.ExternalLink,
                        enabled = !busy,
                        onClick = {
                            runCatching {
                                context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            }
                        },
                    )
                }
            }
        }

        // 状态条 2：副屏自动化状态条（按当前实际运行的引擎分派控制指令）
        val maaActive = maaProgress?.active == true
        val wfActive = !maaActive && workflowRun?.optBoolean("active") == true
        val activeWorkflowId = workflowRun?.optString("workflowId")?.takeIf { it.isNotBlank() }
        AutomationHubBarCard(
            progress = maaProgress,
            workflowRun = workflowRun,
            tr = tr,
            onOpenLibrary = onOpenLibrary,
            onPause = { if (wfActive) onControlWorkflow("pause", activeWorkflowId) else onControlMaa("pause") },
            onResume = { if (wfActive) onControlWorkflow("resume", activeWorkflowId) else onControlMaa("resume") },
            onStop = { if (wfActive) onControlWorkflow("stop", activeWorkflowId) else onControlMaa("stop") },
        )

        // 若正在录制，展示醒目提示条
        if (recording?.optBoolean("active", false) == true) {
            val count = recording.optInt("stepCount", 0)
            DshLinkCard(
                title = "${tr("正在录制副屏操作…")} · ${tr("已录制步骤")} $count",
                icon = DshIcons.Monitor,
                accented = true,
                onClick = onOpenCreate,
            )
        }

        // 3 张入口卡片（1:1 对齐 test_06_params_hub.png）
        DshLinkCard(
            title = tr("新建 / 录制工作流"),
            subtitle = tr("选择应用，手动框选或交给 AI 录制"),
            icon = DshIcons.Plus,
            accented = true,
            onClick = onOpenCreate,
        )
        DshLinkCard(
            title = tr("已保存的应用自动化"),
            subtitle = tr("按应用查看工作流、队列与规则"),
            icon = DshIcons.Layers,
            onClick = onOpenLibrary,
        )
        DshLinkCard(
            title = tr("会话运行记录与任务台账"),
            subtitle = tr("查看执行结果、拦截原因与 AI 任务"),
            icon = DshIcons.Document,
            onClick = onOpenLogs,
        )
    }
}

/**
 * 2. 新建 / 录制工作流页（1:1 对齐 test_07_create.png）
 */
@Composable
internal fun NativeAutomationCreatePanel(
    candidatePackages: List<String>,
    recording: JSONObject?,
    running: Boolean,
    busy: Boolean,
    tr: (String) -> String,
    onStartRecording: (String, String?, Int, Int, Boolean, Boolean) -> Unit,
    onStopRecording: (Boolean, Boolean, String?, Boolean) -> Unit,
    onCreateManual: (String) -> Unit,
    onImportWorkflow: () -> Unit,
    onImportMaaZip: () -> Unit,
    onOpenRules: (String) -> Unit,
) {
    val palette = LocalDshPalette.current
    var targetPkg by rememberSaveable { mutableStateOf("") }
    var workflowName by rememberSaveable { mutableStateOf("") }
    var canvasKey by rememberSaveable { mutableStateOf("1280x720") }
    var showOverlay by rememberSaveable { mutableStateOf(true) }
    var openPreview by rememberSaveable { mutableStateOf(true) }
    var showRecorderOptions by rememberSaveable { mutableStateOf(false) }

    LaunchedEffect(candidatePackages) {
        if (targetPkg.isBlank() && candidatePackages.isNotEmpty()) targetPkg = candidatePackages.first()
    }
    val recActive = recording?.optBoolean("active", false) == true

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DshCard(focus = recActive) {
            if (recActive) {
                val recPkg = recording?.optString("packageName").orEmpty()
                val recSteps = recording?.optJSONArray("steps")
                val recCount = recSteps?.length() ?: recording?.optInt("stepCount", 0) ?: 0
                Text(tr("正在录制副屏操作…"), color = palette.accent, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                Text("${tr("目标应用：")}$recPkg · ${tr("已录制步骤")} $recCount", color = palette.cardMuted, fontSize = 12.5.sp)
                if (recSteps != null && recSteps.length() > 0) {
                    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        for (i in (recSteps.length() - 6).coerceAtLeast(0) until recSteps.length()) {
                            val st = recSteps.optJSONObject(i) ?: continue
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp),
                                color = palette.surfaceSunken,
                                border = BorderStroke(1.dp, palette.line),
                            ) {
                                Text(
                                    "#${i + 1}  ${st.optString("title").ifBlank { st.optString("action") }}",
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                    color = palette.cardInk,
                                    fontSize = 12.5.sp,
                                )
                            }
                        }
                    }
                }
                DshTextField(
                    value = workflowName,
                    onValueChange = { workflowName = it.take(AutomationWorkflowLimits.MAX_NAME_CHARS) },
                    label = tr("工作流名称（可选）"),
                    enabled = !busy,
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DshPrimaryButton(
                        text = tr("停止录制并编排"),
                        icon = DshIcons.Square,
                        enabled = !busy,
                        compact = true,
                        glow = false,
                        modifier = Modifier.weight(1.3f),
                        onClick = { onStopRecording(true, false, workflowName.takeIf { it.isNotBlank() }, true) },
                    )
                    DshSecondaryButton(
                        text = tr("放弃本次录制"),
                        enabled = !busy,
                        compact = true,
                        modifier = Modifier.weight(1f),
                        onClick = { onStopRecording(false, true, null, false) },
                    )
                }
            } else {
                // 候选目标应用胶囊（1:1 对齐 test_07_create.png）
                if (candidatePackages.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        candidatePackages.forEach { pkg ->
                            val selected = pkg == targetPkg
                            val shape = RoundedCornerShape(14.dp)
                            Surface(
                                modifier = Modifier.clip(shape).clickable(enabled = !busy) { targetPkg = pkg },
                                shape = shape,
                                color = if (selected) palette.accentSoft else palette.surfaceSunken,
                                border = BorderStroke(1.dp, if (selected) palette.accent else palette.lineStrong),
                            ) {
                                Text(
                                    pkg,
                                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                                    color = if (selected) palette.accent else palette.cardInk,
                                    fontSize = 13.5.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                    }
                }

                DshTextField(
                    value = targetPkg,
                    onValueChange = { if (it.length <= 255 && it.none(Char::isISOControl)) targetPkg = it },
                    label = tr("录制目标应用"),
                    placeholder = "com.example.app",
                    enabled = !busy,
                )

                Text(tr("工作流副屏画布"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                DshSegmentedControl(
                    options = listOf("1280x720" to tr("横屏 · 1280×720"), "726x1600" to tr("竖屏 · 726×1600"), "0x0" to tr("跟随副屏")),
                    selected = canvasKey,
                    enabled = !busy,
                    onSelect = { canvasKey = it },
                )

                DshTextField(
                    value = workflowName,
                    onValueChange = { workflowName = it.take(AutomationWorkflowLimits.MAX_NAME_CHARS) },
                    label = tr("工作流名称（可选）"),
                    placeholder = tr("例如：应用签到流程"),
                    enabled = !busy,
                )

                if (!running) {
                    DshStatusChip(tr("请先开启自动化总开关"), DshChipTone.AMBER)
                }

                val (cw, ch) = when (canvasKey) {
                    "1280x720" -> 1280 to 720
                    "726x1600" -> 726 to 1600
                    else -> 0 to 0
                }
                DshPrimaryButton(
                    text = tr("开始副屏录制"),
                    icon = DshIcons.Monitor,
                    enabled = !busy && running && targetPkg.trim().isNotEmpty(),
                    onClick = { onStartRecording(targetPkg.trim(), workflowName.takeIf { it.isNotBlank() }, cw, ch, showOverlay, openPreview) },
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DshSecondaryButton(
                        text = tr("手动编排"),
                        icon = DshIcons.Blocks,
                        enabled = !busy,
                        compact = true,
                        modifier = Modifier.weight(1f),
                        onClick = { onCreateManual(targetPkg.trim()) },
                    )
                    DshSecondaryButton(
                        text = tr("导入工作流"),
                        icon = DshIcons.Upload,
                        enabled = !busy,
                        compact = true,
                        modifier = Modifier.weight(1f),
                        onClick = onImportWorkflow,
                    )
                }

                // 折叠区：从副屏录制操作步骤与导入 MAA（保持默认画面整洁对齐 test_07_create.png）
                HorizontalDivider(color = palette.line)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { showRecorderOptions = !showRecorderOptions }
                        .padding(vertical = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(tr("录制选项与导入 MAA 配置包"), color = palette.accent, fontSize = 13.5.sp, fontWeight = FontWeight.Medium)
                    Text(if (showRecorderOptions) "▾" else "›", color = palette.accent, fontSize = 16.sp)
                }
                if (showRecorderOptions) {
                    DshToggleRow(tr("同时显示副屏悬浮小窗"), showOverlay, !busy, showDivider = false, onCheckedChange = { showOverlay = it })
                    DshToggleRow(tr("打开副屏原生预览页"), openPreview, !busy, onCheckedChange = { openPreview = it })
                    DshSecondaryButton(
                        text = tr("导入 MAA 配置包 ZIP"),
                        icon = DshIcons.Archive,
                        enabled = !busy,
                        fullWidth = true,
                        onClick = onImportMaaZip,
                    )
                }
            }
        }

        // 底部卡片：单步规则与应用参数（1:1 对齐 test_07_create.png）
        DshLinkCard(
            title = tr("单步规则与应用参数"),
            subtitle = tr("选择应用，配置规则与暂停状态"),
            icon = DshIcons.CheckCircle,
            onClick = { onOpenRules(targetPkg.trim()) },
        )
    }
}

/**
 * 3. 已保存的应用自动化列表（1:1 对齐 test_09_library.png）
 */
@Composable
internal fun NativeAutomationLibraryPanel(
    workflows: WorkflowListResult?,
    maaPackages: List<MaaPackageItem>?,
    rulePackages: List<String>,
    batchPreflight: JSONObject?,
    busy: Boolean,
    canRun: Boolean,
    tr: (String) -> String,
    onRefresh: () -> Unit,
    onOpenApp: (String) -> Unit,
    onPreflightBatch: (List<String>) -> Unit,
    onRunMultiAppBatch: (List<String>, String) -> Unit,
) {
    val palette = LocalDshPalette.current
    val allFlows = workflows?.workflows.orEmpty()
    val allMaa = maaPackages.orEmpty()
    val groups = remember(allFlows, allMaa, rulePackages) {
        (allFlows.map { it.packageName } + allMaa.map { it.packageName }.filter { it.isNotBlank() } + rulePackages)
            .filter { it.isNotBlank() }
            .distinct()
            .sorted()
    }
    var batchSelection by remember { mutableStateOf<List<String>>(emptyList()) }
    var batchPolicy by rememberSaveable { mutableStateOf("isolate_continue") }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // 顶部栏：全部工作流（N） + 刷新工作流（1:1 对齐 test_09_library.png）
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                "${tr("全部工作流")}（${allFlows.size}）",
                color = palette.ink,
                fontWeight = FontWeight.Bold,
                fontSize = 15.5.sp,
            )
            DshSecondaryButton(
                text = tr("刷新工作流"),
                icon = DshIcons.Refresh,
                enabled = !busy,
                compact = true,
                onClick = onRefresh,
            )
        }

        val corrupt = workflows?.corruptCount ?: 0
        if (corrupt > 0) {
            DshInlineAlert(tr("数据提醒"), "${tr("已忽略损坏的工作流条目")}：$corrupt", isDanger = true)
        }

        // 仅当勾选 >= 2 个应用时出现跨应用换屏批跑条（与 test 逻辑完全一致）
        if (batchSelection.size >= 2) {
            DshCard(focus = true) {
                Text("${tr("跨应用换屏流水线：")}${batchSelection.joinToString(" → ")}", color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                Text(tr("L3 多应用遇错策略"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                DshSegmentedControl(
                    options = listOf("isolate_continue" to tr("隔离继续"), "pause_all" to tr("暂停队列"), "stop_all" to tr("停止全部")),
                    selected = batchPolicy,
                    enabled = !busy,
                    onSelect = { batchPolicy = it },
                )
                batchPreflight?.let { pf ->
                    val ok = pf.optBoolean("ok", false)
                    val issues = pf.optJSONArray("issues") ?: pf.optJSONArray("blockers")
                    if (!ok && issues != null && issues.length() > 0) {
                        val msg = buildString {
                            for (i in 0 until issues.length().coerceAtMost(4)) {
                                if (i > 0) append("\n")
                                append(issues.optJSONObject(i)?.optString("message").orEmpty())
                            }
                        }
                        DshInlineAlert(tr("预检未通过"), msg, isDanger = true)
                    } else if (ok) {
                        DshInlineAlert(tr("预检通过"), tr("预检通过，全部所选应用均满足启动条件。"), isDanger = false)
                    }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DshSecondaryButton(tr("重新预检"), enabled = !busy, compact = true, onClick = { onPreflightBatch(batchSelection) })
                    DshPrimaryButton(
                        text = "${tr("连续执行")} (${batchSelection.size})",
                        icon = DshIcons.Play,
                        enabled = !busy && canRun,
                        compact = true,
                        fullWidth = false,
                        glow = false,
                        modifier = Modifier.weight(1f),
                        onClick = { onRunMultiAppBatch(batchSelection, batchPolicy) },
                    )
                    DshSecondaryButton(tr("清空"), compact = true, onClick = { batchSelection = emptyList() })
                }
            }
        }

        if (groups.isEmpty()) {
            DshCard {
                Text(tr(if (workflows == null) "正在加载工作流列表" else "暂无已保存的工作流"), color = palette.cardMuted, fontSize = 13.sp)
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                groups.forEach { pkg ->
                    val items = allFlows.filter { it.packageName == pkg }
                    val maa = allMaa.firstOrNull { it.packageName == pkg }
                    val checked = pkg in batchSelection
                    val subtitle = buildString {
                        if (maa != null) {
                            append("MAA v${maa.version.removePrefix("v").removePrefix("V")} · ${maa.count} ${tr("任务")}")
                        } else {
                            append("${tr("全部工作流")}（${items.size}）")
                        }
                        if (pkg in rulePackages) append(" · ${tr("自动化规则")}")
                    }
                    val cardShape = RoundedCornerShape(18.dp)
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .dshLiquidGlass(shape = cardShape, surfaceColor = palette.cardBg, refractionScale = 0.7f, highlightAlpha = 0.75f)
                            .border(1.dp, palette.line, cardShape)
                            .clickable(enabled = !busy) { onOpenApp(pkg) }
                            .padding(horizontal = 12.dp, vertical = 12.dp),
                    ) {
                        Row(
                            Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Checkbox(
                                checked = checked,
                                enabled = !busy,
                                onCheckedChange = { on ->
                                    val next = if (on) (batchSelection + pkg).distinct() else batchSelection - pkg
                                    batchSelection = next
                                    if (next.size >= 2) onPreflightBatch(next)
                                },
                            )
                            Box(
                                Modifier
                                    .size(42.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(palette.accentSoft),
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(DshIcons.Blocks, null, tint = palette.accent, modifier = Modifier.size(20.dp))
                            }
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text(pkg, color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(subtitle, color = palette.cardMuted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                            Icon(DshIcons.ArrowRight, null, tint = palette.muted, modifier = Modifier.size(16.dp))
                        }
                    }
                }
            }
        }
    }
}

/**
 * 4. 应用自动化详情页（1:1 对齐 test_10_app_mr3a.png & test_11_app_native.png & test_11b）
 *    包含：包名标题行 + MAA 工作台（若有）或 自建工作流工作台 + 自动化规则卡 + 按应用配置卡。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NativeAutomationAppDetailPanel(
    packageName: String,
    workflows: List<WorkflowSummary>,
    activeWorkflowDetailId: String,
    activeWorkflowSteps: List<WorkflowStep>,
    maaDetail: MaaPackageDetail?,
    hasMaaPackage: Boolean,
    appQueue: AutomationAppQueueConfig?,
    run: JSONObject?,
    maaProgress: MaaProgress?,
    maaConflict: MaaConflict?,
    maaHistory: List<PastRun>?,
    maaHistoryDetail: RunDetail?,
    maaFailureFrame: ByteArray?,
    reviewWorkflow: AutomationWorkflow?,
    reviewRevisions: List<WorkflowRevision>,
    appConfigState: AppConfigStateUi?,
    appRules: List<AutomationRuleSummaryUi>,
    surfaceHost: String,
    busy: Boolean,
    canRun: Boolean,
    tr: (String) -> String,
    onRefresh: () -> Unit,
    onSelectWorkflowPreview: (String) -> Unit,
    onActionWorkflow: (String, String?) -> Unit,
    onToggleWorkflowEnabled: (String, Boolean) -> Unit,
    onDeleteWorkflow: (String) -> Unit,
    onOpenReview: (String) -> Unit,
    onCloseReview: () -> Unit,
    onRollbackReview: (String, String) -> Unit,
    onResolvePatch: (String, String, String) -> Unit,
    onRevertPatch: (String, String) -> Unit,
    onSaveAppQueue: (AutomationAppQueueConfig, Boolean) -> Unit,
    onRecomputeMaaDetail: (String, String?, JSONObject?) -> Unit,
    onSaveMaaState: (String, JSONObject?, String?) -> Unit,
    onSaveAndRunMaa: (String, JSONObject?, String?, String, String?, Boolean) -> Unit,
    onDeleteMaaPackage: (String) -> Unit,
    onRunMaa: (String, String, String?, Boolean) -> Unit,
    onDismissMaaConflict: () -> Unit,
    onControlMaa: (String) -> Unit,
    onLoadMaaHistory: (String?) -> Unit,
    onLoadMaaHistoryDetail: (String) -> Unit,
    onLoadMaaFailureFrame: (String, Int) -> Unit,
    onClearMaaFailureFrame: () -> Unit,
    onSwitchHost: (String, String, Int, Int) -> Unit,
    onToggleRule: (String, String, Boolean) -> Unit,
    onDeleteRule: (String, String) -> Unit,
    onReadRuleForEdit: (String, String, (AutomationRule?) -> Unit) -> Unit,
    onSaveRule: (String, String, AutomationRule) -> Unit,
    onSaveAppConfig: (String, AccessibilityAppConfig) -> Unit,
    onOpenCreate: () -> Unit,
) {
    val palette = LocalDshPalette.current
    val context = LocalContext.current
    var pendingStart by remember { mutableStateOf<WorkflowSummary?>(null) }
    var showLegacyFlows by remember(packageName) { mutableStateOf(false) }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // 包名 + 刷新工作流（1:1 对齐 test_10 & test_11 顶部）
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                packageName,
                color = palette.ink,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(end = 8.dp),
            )
            DshSecondaryButton(
                text = tr("刷新工作流"),
                icon = DshIcons.Refresh,
                enabled = !busy,
                compact = true,
                onClick = onRefresh,
            )
        }

        // A. 若该应用有 MAA 配置包 -> 显示 MAA 工作台（test_10_app_mr3a.png）
        if (hasMaaPackage) {
            NativeMaaPanel(
                detail = maaDetail,
                progress = maaProgress,
                conflict = maaConflict,
                history = maaHistory,
                historyDetail = maaHistoryDetail,
                failureFrame = maaFailureFrame,
                surfaceHost = surfaceHost,
                busy = busy,
                canRun = canRun,
                tr = tr,
                onRecomputeDetail = onRecomputeMaaDetail,
                onSaveState = onSaveMaaState,
                onSaveAndRun = onSaveAndRunMaa,
                onDeletePackage = onDeleteMaaPackage,
                onRun = onRunMaa,
                onDismissConflict = onDismissMaaConflict,
                onControl = onControlMaa,
                onSwitchHost = onSwitchHost,
                onLoadHistory = onLoadMaaHistory,
                onLoadHistoryDetail = onLoadMaaHistoryDetail,
                onLoadFailureFrame = onLoadMaaFailureFrame,
                onClearFailureFrame = onClearMaaFailureFrame,
            )
            // 同时存在自建工作流时折叠收纳（与 AutomationWorkflowPanel.tsx 完全一致）
            if (workflows.isNotEmpty()) {
                DshCard(contentPadding = PaddingValues(14.dp)) {
                    Row(
                        Modifier.fillMaxWidth().clickable { showLegacyFlows = !showLegacyFlows },
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("${tr("自建工作流")}（${workflows.size}）", color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                        Text(if (showLegacyFlows) "▾" else "›", color = palette.cardMuted, fontSize = 16.sp)
                    }
                    if (showLegacyFlows) {
                        NativeWorkflowWorkbenchSection(
                            packageName = packageName,
                            workflows = workflows,
                            activeWorkflowDetailId = activeWorkflowDetailId,
                            activeWorkflowSteps = activeWorkflowSteps,
                            queue = appQueue,
                            run = run,
                            surfaceHost = surfaceHost,
                            busy = busy,
                            canRun = canRun,
                            tr = tr,
                            onSelectWorkflow = onSelectWorkflowPreview,
                            onStartWorkflow = { wf ->
                                if (LauncherConsent.needsWorkflowControlPrompt(context)) pendingStart = wf
                                else onActionWorkflow("start", wf.id)
                            },
                            onActionWorkflow = onActionWorkflow,
                            onToggleEnabled = onToggleWorkflowEnabled,
                            onDeleteWorkflow = onDeleteWorkflow,
                            onOpenReview = onOpenReview,
                            onSaveQueue = onSaveAppQueue,
                            onSwitchHost = onSwitchHost,
                        )
                    }
                }
            }
        } else if (workflows.isNotEmpty()) {
            // B. 无 MAA 配置包、有自建工作流 -> 显示自建工作流工作台（1:1 对齐 test_11_app_native.png）
            NativeWorkflowWorkbenchSection(
                packageName = packageName,
                workflows = workflows,
                activeWorkflowDetailId = activeWorkflowDetailId,
                activeWorkflowSteps = activeWorkflowSteps,
                queue = appQueue,
                run = run,
                surfaceHost = surfaceHost,
                busy = busy,
                canRun = canRun,
                tr = tr,
                onSelectWorkflow = onSelectWorkflowPreview,
                onStartWorkflow = { wf ->
                    if (LauncherConsent.needsWorkflowControlPrompt(context)) pendingStart = wf
                    else onActionWorkflow("start", wf.id)
                },
                onActionWorkflow = onActionWorkflow,
                onToggleEnabled = onToggleWorkflowEnabled,
                onDeleteWorkflow = onDeleteWorkflow,
                onOpenReview = onOpenReview,
                onSaveQueue = onSaveAppQueue,
                onSwitchHost = onSwitchHost,
            )
        } else {
            DshCard {
                Text(tr("未配置工作流"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                DshSecondaryButton(tr("前往创建工作流"), icon = DshIcons.Plus, compact = true, onClick = onOpenCreate)
            }
        }

        // C. 紧接下方：该应用的「自动化规则」+「按应用配置」（1:1 对齐 test_11b_app_native_down.png）
        AutomationRulesAndConfigCards(
            selectedPackage = packageName,
            candidatePackages = emptyList(),
            showPackageSelector = false,
            rules = appRules,
            appConfigState = appConfigState,
            busy = busy,
            tr = tr,
            onSelectPackage = {},
            onRefresh = { onRefresh() },
            onToggleRule = onToggleRule,
            onDeleteRule = onDeleteRule,
            onReadRuleForEdit = onReadRuleForEdit,
            onSaveRule = onSaveRule,
            onSaveAppConfig = onSaveAppConfig,
        )
    }

    // 首次启动工作流确认一次
    pendingStart?.let { wf ->
        AlertDialog(
            onDismissRequest = { pendingStart = null },
            containerColor = palette.surface,
            titleContentColor = palette.ink,
            textContentColor = palette.muted,
            title = { Text(tr("确认启动工作流"), fontWeight = FontWeight.Bold) },
            text = { Text("${wf.name}\n${tr("此操作将控制设备，可能执行点击、滑动等操作，请确认设备处于安全可控状态。")}") },
            confirmButton = {
                DshPrimaryButton(tr("确认控制设备并启动"), enabled = !busy, compact = true, fullWidth = false, glow = false, onClick = {
                    LauncherConsent.markWorkflowControlPromptSeen(context)
                    onActionWorkflow("start", wf.id)
                    pendingStart = null
                })
            },
            dismissButton = { DshSecondaryButton(tr("取消"), compact = true, onClick = { pendingStart = null }) },
        )
    }

    // 修订历史与 AI 补丁审查弹窗
    if (reviewWorkflow != null) {
        AlertDialog(
            onDismissRequest = onCloseReview,
            containerColor = palette.surface,
            titleContentColor = palette.ink,
            textContentColor = palette.muted,
            title = { Text("${reviewWorkflow.name} · ${reviewWorkflow.revision}", fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (reviewWorkflow.pendingPatches.isNotEmpty()) {
                        Text(tr("待审核 AI 补丁"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        reviewWorkflow.pendingPatches.forEach { patch ->
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp),
                                color = palette.amberSoft,
                                border = BorderStroke(1.dp, palette.amberLine),
                            ) {
                                Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text(patch.summary.ifBlank { patch.patchId }, color = palette.amberText, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp)
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        DshPrimaryButton(tr("合并"), enabled = !busy, compact = true, fullWidth = false, glow = false, onClick = { onResolvePatch(reviewWorkflow.id, patch.patchId, "merge") })
                                        DshDangerQuietButton(tr("忽略"), enabled = !busy, compact = true, onClick = { onResolvePatch(reviewWorkflow.id, patch.patchId, "discard") })
                                    }
                                }
                            }
                        }
                    }
                    Text(tr("修订历史"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    reviewRevisions.take(8).forEach { rev ->
                        val isCur = rev.revision == reviewWorkflow.revision
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                            color = palette.surfaceSunken,
                            border = BorderStroke(1.dp, if (isCur) palette.accent else palette.line),
                        ) {
                            Row(Modifier.fillMaxWidth().padding(9.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text("${rev.revision} · ${rev.author}", color = palette.cardInk, fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
                                    Text(rev.summary.ifBlank { tr("保存修订") }, color = palette.cardMuted, fontSize = 11.5.sp)
                                }
                                if (!isCur) DshSecondaryButton(tr("回退"), enabled = !busy, compact = true, onClick = { onRollbackReview(reviewWorkflow.id, rev.revision) })
                                if (rev.author == "ai_patch") DshDangerQuietButton(tr("撤回"), enabled = !busy, compact = true, onClick = { onRevertPatch(reviewWorkflow.id, rev.revision) })
                            }
                        }
                    }
                }
            },
            confirmButton = { DshSecondaryButton(tr("关闭"), compact = true, onClick = onCloseReview) },
        )
    }
}

/** 对应 NativeWorkflowWorkbench.tsx（1:1 对齐 test_11_app_native.png & test_11b_app_native_down.png）。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NativeWorkflowWorkbenchSection(
    packageName: String,
    workflows: List<WorkflowSummary>,
    activeWorkflowDetailId: String,
    activeWorkflowSteps: List<WorkflowStep>,
    queue: AutomationAppQueueConfig?,
    run: JSONObject?,
    surfaceHost: String,
    busy: Boolean,
    canRun: Boolean,
    tr: (String) -> String,
    onSelectWorkflow: (String) -> Unit,
    onStartWorkflow: (WorkflowSummary) -> Unit,
    onActionWorkflow: (String, String?) -> Unit,
    onToggleEnabled: (String, Boolean) -> Unit,
    onDeleteWorkflow: (String) -> Unit,
    onOpenReview: (String) -> Unit,
    onSaveQueue: (AutomationAppQueueConfig, Boolean) -> Unit,
    onSwitchHost: (String, String, Int, Int) -> Unit,
) {
    val palette = LocalDshPalette.current
    val flowById = remember(workflows) { workflows.associateBy { it.id } }
    val baseQueue = queue?.takeIf { it.packageName == packageName } ?: AutomationAppQueueConfig(packageName)

    var ordered by remember(packageName, baseQueue, workflows) {
        mutableStateOf((baseQueue.orderedWorkflowIds.filter { it in flowById } + workflows.map { it.id }).distinct())
    }
    var selected by remember(packageName, baseQueue, workflows) {
        mutableStateOf(
            baseQueue.selectedWorkflowIds.filter { it in flowById }.toSet().ifEmpty {
                workflows.filter { it.enabled && !it.isHoming && !it.isWatchdog }.map { it.id }.toSet()
            },
        )
    }
    var homingId by remember(packageName, baseQueue, workflows) { mutableStateOf(baseQueue.homingWorkflowId?.takeIf { it in flowById }) }
    var onFailure by remember(packageName, baseQueue) { mutableStateOf(baseQueue.onFailure) }
    var harnessCallable by remember(packageName, baseQueue) { mutableStateOf(baseQueue.harnessCallable) }
    var prefW by remember(packageName, baseQueue) { mutableIntStateOf(baseQueue.preferredWidth) }
    var prefH by remember(packageName, baseQueue) { mutableIntStateOf(baseQueue.preferredHeight) }
    var activeId by remember(packageName, workflows) { mutableStateOf(workflows.firstOrNull()?.id.orEmpty()) }
    var tab by remember(packageName) { mutableStateOf("tasks") }
    var confirmDeleteId by remember { mutableStateOf<String?>(null) }

    val activeItem = flowById[activeId] ?: workflows.firstOrNull()
    val enabledCount = workflows.count { it.enabled }
    val totalOcr = workflows.sumOf { it.ocrStepCount }
    val runActive = run?.optBoolean("active", false) == true
    val runStatus = run?.optString("status", "idle") ?: "idle"
    val runId = run?.optString("workflowId")?.takeIf { it.isNotBlank() && it != "null" }
    val curStepIdx = run?.optInt("currentStepIndex", -1)?.takeIf { it >= 0 }
    val monitorW = if (prefW > 0 && prefH > 0) prefW else 726
    val monitorH = if (prefW > 0 && prefH > 0) prefH else 1600

    fun currentQueueConfig(): AutomationAppQueueConfig = AutomationAppQueueConfig(
        packageName = packageName,
        orderedWorkflowIds = ordered,
        selectedWorkflowIds = ordered.filter { it in selected },
        homingWorkflowId = homingId,
        onFailure = onFailure,
        harnessCallable = harnessCallable,
        preferredWidth = prefW,
        preferredHeight = prefH,
    )

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        // 标题行：自建工作流工作台 + 保存（1:1 对齐 test_11_app_native.png）
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(tr("自建工作流工作台"), color = palette.ink, fontWeight = FontWeight.Bold, fontSize = 15.5.sp)
                Text(
                    "${tr("全部工作流")}（${workflows.size}） · $enabledCount ${tr("已启用")} · OCR ${tr("步骤")} $totalOcr",
                    color = palette.muted,
                    fontSize = 12.sp,
                )
            }
            DshSecondaryButton(
                text = tr("保存"),
                icon = DshIcons.Save,
                enabled = !busy && !runActive,
                compact = true,
                onClick = { onSaveQueue(currentQueueConfig(), false) },
            )
        }

        // 副屏实时预览监控卡（1:1 对齐 test_11_app_native.png）
        AutomationMonitorCard(
            packageName = packageName,
            width = monitorW,
            height = monitorH,
            host = surfaceHost,
            active = runActive,
            status = runStatus,
            taskName = runId?.let { flowById[it]?.name } ?: activeItem?.name.orEmpty(),
            activeNode = curStepIdx?.let { "${tr("步骤")} ${it + 1}" }.orEmpty(),
            focusText = "",
            taskIndex = run?.optInt("queueIndex", 0) ?: 0,
            taskTotal = run?.optInt("queueTotal", 0) ?: 0,
            fallbackTier = "",
            candidates = emptyList(),
            busy = busy,
            canSkip = (run?.optInt("queueTotal", 0) ?: 0) > 1,
            tr = tr,
            onSwitchHost = { host -> onSwitchHost(host, packageName, monitorW, monitorH) },
            onToggleOrientation = {
                if (monitorH > monitorW) { prefW = 1280; prefH = 720 } else { prefW = 726; prefH = 1600 }
            },
            onPause = { runId?.let { onActionWorkflow("pause", it) } },
            onResume = { runId?.let { onActionWorkflow("resume", it) } },
            onStop = { runId?.let { onActionWorkflow("stop", it) } },
            onSkip = { onActionWorkflow("skip", null) },
        )

        // 单条试跑 + 单应用执行 (N)（1:1 对齐 test_11_app_native.png）
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DshSecondaryButton(
                text = tr("单条试跑"),
                icon = DshIcons.Play,
                enabled = canRun && !busy && !runActive && activeItem != null && activeItem.enabled,
                compact = true,
                onClick = { activeItem?.let(onStartWorkflow) },
            )
            DshPrimaryButton(
                text = "${tr("单应用执行")} (${selected.size})",
                icon = DshIcons.Play,
                enabled = canRun && !busy && !runActive && selected.isNotEmpty(),
                compact = true,
                fullWidth = false,
                glow = false,
                onClick = { onSaveQueue(currentQueueConfig(), true) },
            )
        }

        // 4 个胶囊标签：任务链 | 步骤与编辑 | 兜底与 AI | 日志（1:1 对齐 test_11_app_native.png）
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            NATIVE_WB_TABS.forEach { (tabId, tabTitle) ->
                val active = tab == tabId
                val pillShape = RoundedCornerShape(999.dp)
                Surface(
                    modifier = Modifier.clip(pillShape).clickable { tab = tabId },
                    shape = pillShape,
                    color = if (active) palette.accent else palette.surfaceMuted.copy(alpha = palette.controlAlpha),
                    border = BorderStroke(1.dp, if (active) palette.accent else palette.line),
                ) {
                    Text(
                        tr(tabTitle),
                        modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp),
                        color = if (active) palette.onAccent else palette.cardInk,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }

        // 标签页内容
        when (tab) {
            "tasks" -> DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 10.dp) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text("${tr("已选")} ${selected.size} / ${ordered.size}", color = palette.cardMuted, fontSize = 12.5.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        MonitorPillBtn(tr("全选")) { selected = ordered.filter { flowById[it]?.enabled == true }.toSet() }
                        MonitorPillBtn(tr("清空"), enabled = selected.isNotEmpty()) { selected = emptySet() }
                    }
                }
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    ordered.forEachIndexed { idx, id ->
                        val item = flowById[id] ?: return@forEachIndexed
                        val checked = id in selected
                        val isCur = id == activeItem?.id
                        val rowShape = RoundedCornerShape(12.dp)
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = rowShape,
                            color = if (isCur) palette.accentSoft else palette.surfaceSunken,
                            border = BorderStroke(1.dp, if (isCur) palette.accent else palette.line),
                        ) {
                            Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Checkbox(
                                        checked = checked,
                                        enabled = !busy && (item.enabled || checked),
                                        onCheckedChange = { on -> selected = if (on) selected + id else selected - id },
                                    )
                                    Text(
                                        item.name,
                                        color = palette.cardInk,
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 14.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f).clickable {
                                            activeId = id
                                            onSelectWorkflow(id)
                                        },
                                    )
                                }
                                Row(
                                    Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        DshStatusChip("${tr("共")} ${item.stepCount} ${tr("步")}", DshChipTone.NEUTRAL)
                                        DshStatusChip("OCR ${tr("步骤")} ${item.ocrStepCount}", if (item.ocrStepCount > 0) DshChipTone.ACCENT else DshChipTone.NEUTRAL)
                                        if (!item.enabled) DshStatusChip(tr("已停用"), DshChipTone.NEUTRAL)
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        MonitorPillBtn("", icon = DshIcons.Play, enabled = canRun && !busy && !runActive && item.enabled) { onStartWorkflow(item) }
                                        MonitorPillBtn("", icon = DshIcons.Edit, enabled = !busy && !runActive) { onActionWorkflow("edit", item.id) }
                                        MonitorPillBtn("↑", enabled = !busy && idx > 0) {
                                            val next = ordered.toMutableList()
                                            val m = next.removeAt(idx)
                                            next.add(idx - 1, m)
                                            ordered = next
                                        }
                                        MonitorPillBtn("↓", enabled = !busy && idx < ordered.lastIndex) {
                                            val next = ordered.toMutableList()
                                            val m = next.removeAt(idx)
                                            next.add(idx + 1, m)
                                            ordered = next
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            "details" -> if (activeItem != null) DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 10.dp) {
                LaunchedEffect(activeItem.id) {
                    if (activeWorkflowDetailId != activeItem.id) onSelectWorkflow(activeItem.id)
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(activeItem.name, color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 14.5.sp)
                        if (activeItem.description.isNotBlank()) Text(activeItem.description, color = palette.cardMuted, fontSize = 12.sp)
                    }
                    Box(Modifier.clickable(enabled = !busy && !runActive) { onToggleEnabled(activeItem.id, !activeItem.enabled) }) {
                        DshSwitch(checked = activeItem.enabled, enabled = !busy && !runActive)
                    }
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    DshStatusChip(activeItem.revision, DshChipTone.NEUTRAL)
                    DshStatusChip(if (activeItem.surface == "virtual_screen") tr("副屏执行") else tr("主屏执行"), DshChipTone.NEUTRAL)
                    DshStatusChip("${tr("共")} ${activeItem.stepCount} ${tr("步")}", DshChipTone.ACCENT)
                    if (activeItem.isHoming) DshStatusChip(tr("公共归位流"), DshChipTone.SUCCESS)
                    if (activeItem.isWatchdog) DshStatusChip(tr("弹窗守护"), DshChipTone.AMBER)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    DshPrimaryButton(tr("执行工作流"), icon = DshIcons.Play, enabled = canRun && !busy && !runActive && activeItem.enabled, compact = true, fullWidth = false, glow = false, onClick = { onStartWorkflow(activeItem) })
                    DshSecondaryButton(tr("编排步骤"), icon = DshIcons.Edit, enabled = !busy && !runActive, compact = true, onClick = { onActionWorkflow("edit", activeItem.id) })
                    DshSecondaryButton(tr("复制工作流"), icon = DshIcons.Copy, enabled = !busy && !runActive, compact = true, onClick = { onActionWorkflow("clone", activeItem.id) })
                    DshSecondaryButton(tr("版本与 AI 补丁"), icon = DshIcons.History, enabled = !busy, compact = true, onClick = { onOpenReview(activeItem.id) })
                    DshDangerQuietButton(tr("删除工作流"), icon = DshIcons.Clean, enabled = !busy && !runActive, compact = true, onClick = { confirmDeleteId = activeItem.id })
                }
                if (confirmDeleteId == activeItem.id) {
                    DshInlineAlert(
                        title = tr("确认删除工作流"),
                        message = "${activeItem.name} · ${tr("此操作同时删除修订记录，不可撤销。")}",
                        isDanger = true,
                        action = {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                DshDangerQuietButton(tr("确认删除"), enabled = !busy, compact = true, onClick = { confirmDeleteId = null; onDeleteWorkflow(activeItem.id) })
                                DshSecondaryButton(tr("取消"), compact = true, onClick = { confirmDeleteId = null })
                            }
                        },
                    )
                }
                if (activeWorkflowDetailId == activeItem.id && activeWorkflowSteps.isNotEmpty()) {
                    HorizontalDivider(color = palette.line)
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        activeWorkflowSteps.forEachIndexed { idx, step ->
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp),
                                color = palette.surfaceSunken,
                                border = BorderStroke(1.dp, palette.line),
                            ) {
                                Column(Modifier.padding(9.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text("#${idx + 1} ${step.title}", color = palette.cardInk, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp, modifier = Modifier.weight(1f))
                                        DshStatusChip(step.locateMode, DshChipTone.ACCENT)
                                        DshStatusChip(step.action, DshChipTone.NEUTRAL)
                                    }
                                    step.ocrTarget?.text?.takeIf { it.isNotBlank() }?.let {
                                        Text("OCR: $it", color = palette.cardMuted, fontSize = 11.5.sp)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            "fallback" -> DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 10.dp) {
                Text(tr("应用默认副屏尺寸"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                val curSizeKey = if (prefW > 0 && prefH > 0) "${prefW}x${prefH}" else "0x0"
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    CANVAS_PRESETS.forEach { (k, label) ->
                        MonitorPillBtn(tr(label), active = curSizeKey == k) {
                            val parts = k.split('x')
                            prefW = parts[0].toInt()
                            prefH = parts[1].toInt()
                        }
                    }
                }
                val homingChoices = workflows.filter { it.isHoming && it.enabled }
                if (homingChoices.isNotEmpty()) {
                    Text(tr("公共归位流"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        MonitorPillBtn(tr("不归位"), active = homingId == null) { homingId = null }
                        homingChoices.forEach { h ->
                            MonitorPillBtn(h.name, active = homingId == h.id) { homingId = h.id }
                        }
                    }
                }
                Text(tr("失败策略"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                DshSegmentedControl(
                    options = QUEUE_FAILURE_OPTS.map { it.first to tr(it.second) },
                    selected = onFailure,
                    enabled = !busy,
                    onSelect = { onFailure = it },
                )
                DshToggleRow(tr("允许 Harness 调用队列"), harnessCallable, !busy, onCheckedChange = { harnessCallable = it })
                DshPrimaryButton(tr("保存配置"), icon = DshIcons.Save, enabled = !busy && !runActive, compact = true, glow = false, onClick = {
                    onSaveQueue(currentQueueConfig(), false)
                })
            }

            "logs" -> {
                val stepLogs = remember(run) {
                    val arr = run?.optJSONArray("steps") ?: return@remember emptyList<MaaLogEntryUi>()
                    val wfName = runId?.let { flowById[it]?.name } ?: packageName
                    val baseAt = run.optLong("startedAtMs", 0L)
                    List(arr.length()) { i ->
                        val s = arr.optJSONObject(i)
                        val st = s?.optString("status").orEmpty()
                        MaaLogEntryUi(
                            atMs = baseAt + i,
                            task = wfName,
                            node = "${tr("步骤")} ${(s?.optInt("stepIndex", i) ?: i) + 1}",
                            event = st.uppercase().ifBlank { "STEP" },
                            tier = if (st == "failed") "L1" else "",
                            score = null,
                            detail = s?.optString("matchedText").orEmpty().ifBlank { s?.optString("errorCode").orEmpty() },
                        )
                    }
                }
                GroupedTaskLogsCard(logs = stepLogs, tr = tr)
            }
        }
    }
}

/**
 * 5. 会话运行记录与任务台账（1:1 对齐 test_12_logs.png）
 */
@Composable
internal fun NativeAutomationLogsPanel(
    taskState: JSONObject?,
    sessionRuns: JSONObject?,
    maaProgress: MaaProgress?,
    history: List<PastRun>?,
    detail: RunDetail?,
    failureFrame: ByteArray?,
    busy: Boolean,
    tr: (String) -> String,
    onRefreshAll: () -> Unit,
    onCancelTask: () -> Unit,
    onReadHistory: (String?) -> Unit,
    onLoadFailureFrame: (String, Int) -> Unit,
    onClearFailureFrame: () -> Unit,
) {
    val palette = LocalDshPalette.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // 卡片 1：自动化任务（1:1 对齐 test_12_logs.png）
        DshCard {
            DshSectionHeader(
                icon = DshIcons.CheckCircle,
                title = tr("自动化任务"),
                subtitle = tr("查看 AI 当前自动化任务并支持随时停止"),
            )
            val connected = taskState?.optBoolean("connected", false) == true
            val task = taskState?.optJSONObject("task")
            HorizontalDivider(color = palette.line)
            when {
                taskState == null -> Text(tr("正在读取任务状态…"), color = palette.cardMuted, fontSize = 13.sp)
                !connected -> {
                    Text(tr("无障碍服务没有连上，读不到任务状态。"), color = palette.cardInk, fontSize = 13.sp)
                    HorizontalDivider(color = palette.line)
                    Text(tr("这不是「没有任务」：连接恢复后再读一次才知道现在是什么状态。"), color = palette.cardMuted, fontSize = 12.5.sp, lineHeight = 18.sp)
                }
                task == null -> Text(tr("无障碍服务已连接，当前没有进行中的 AI 自动化任务。"), color = palette.cardMuted, fontSize = 13.sp)
                else -> {
                    DshStatusRow(tr("任务标识"), task.optString("taskId"), showDivider = false)
                    DshStatusRow(tr("状态"), task.optString("status"))
                    DshStatusRow(tr("目标应用"), task.optString("packageName"))
                    DshDangerQuietButton(tr("停止当前任务"), enabled = !busy, compact = true, onClick = onCancelTask)
                }
            }
            DshSecondaryButton(tr("重新读取"), enabled = !busy, compact = true, onClick = onRefreshAll)
        }

        // 卡片 2：按任务分组执行日志（1:1 对齐 test_12_logs.png）
        GroupedTaskLogsCard(logs = maaProgress?.logs.orEmpty(), tr = tr)

        // 卡片 3：本次会话的运行记录（1:1 对齐 test_12_logs.png）
        DshCard {
            DshSectionHeader(
                icon = DshIcons.Document,
                title = tr("本次会话的运行记录"),
                subtitle = tr("仅记录本次无障碍服务运行期间的执行情况"),
            )
            DshSecondaryButton(tr("刷新"), icon = DshIcons.Refresh, enabled = !busy, compact = true, onClick = onRefreshAll)
            Text(tr("仅保存本次运行记录（不含屏幕文字与截图），服务重启后自动清空"), color = palette.cardMuted, fontSize = 12.sp)
            val connected = sessionRuns?.optBoolean("connected", false) == true
            val runsArr = sessionRuns?.optJSONArray("runs")
            val blockedArr = sessionRuns?.optJSONArray("blocked")
            when {
                sessionRuns == null -> Text(tr("正在读取运行记录"), color = palette.cardMuted, fontSize = 13.sp)
                !connected -> Text(tr("无障碍服务当前未连接，无法读取运行记录。"), color = palette.cardMuted, fontSize = 13.sp)
                (runsArr?.length() ?: 0) == 0 -> Text(tr("服务已连接，还没有运行记录。"), color = palette.cardMuted, fontSize = 13.sp)
                else -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (i in 0 until (runsArr?.length() ?: 0).coerceAtMost(20)) {
                        val r = runsArr?.optJSONObject(i) ?: continue
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(r.optString("ruleId"), color = palette.cardInk, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp)
                            Text(r.optString("message").ifBlank { r.optString("code") }, color = palette.cardMuted, fontSize = 12.sp)
                        }
                    }
                }
            }
            if (blockedArr != null && blockedArr.length() > 0) {
                HorizontalDivider(color = palette.line)
                Text(tr("拦截原因（本次会话累计）"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                for (i in 0 until blockedArr.length().coerceAtMost(10)) {
                    val b = blockedArr.optJSONObject(i) ?: continue
                    Text(
                        "${b.optString("message").ifBlank { b.optString("code") }} × ${b.optInt("count", 0)}",
                        color = palette.cardMuted,
                        fontSize = 12.sp,
                    )
                }
            }
        }

        // 卡片 4：MAA / 工作流持久化历史记录与失败截图回放
        DshCard {
            NativeRunHistory(
                rows = history,
                detail = detail,
                busy = busy,
                tr = tr,
                read = onReadHistory,
                failureFrame = failureFrame,
                onLoadFailureFrame = onLoadFailureFrame,
                onClearFailureFrame = onClearFailureFrame,
            )
        }
    }
}
