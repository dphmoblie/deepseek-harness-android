package io.deepseekharness.mobile.launcher

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.accessibility.*

private fun monitorStatusLabel(status: String, tr: (String) -> String): String = tr(
    when (status) {
        "running" -> "运行中"
        "paused" -> "已暂停"
        "waiting_ai" -> "等待 AI 接手"
        "stopping" -> "正在停止"
        "completed" -> "已完成"
        "failed" -> "已失败"
        "cancelled" -> "已取消"
        "skipped" -> "已跳过"
        "interrupted" -> "已中断"
        else -> "待命"
    },
)

/** 对应 AutomationHubBar：运行控制与规则页的副屏状态条。 */
@Composable
internal fun AutomationHubBarCard(
    progress: MaaProgress?,
    workflowRun: org.json.JSONObject?,
    tr: (String) -> String,
    onOpenLibrary: () -> Unit,
    onPause: () -> Unit,
    onResume: () -> Unit,
    onStop: () -> Unit,
) {
    val palette = LocalDshPalette.current
    val maaActive = progress?.active == true
    val wfActive = workflowRun?.optBoolean("active", false) == true
    val active = maaActive || wfActive
    val status = when {
        maaActive -> progress?.status ?: "running"
        wfActive -> workflowRun?.optString("status") ?: "running"
        else -> "idle"
    }
    val dotColor = when (status) {
        "running" -> palette.green
        "paused", "waiting_ai" -> palette.amberDot
        "failed" -> palette.red
        else -> palette.dotIdle
    }
    val bgColor = when (status) {
        "running" -> palette.greenSoft
        "paused", "waiting_ai" -> palette.amberSoft
        else -> palette.cardBg
    }
    val borderColor = when (status) {
        "running" -> palette.greenLine
        "paused", "waiting_ai" -> palette.amberLine
        else -> palette.line
    }
    val summaryText = when {
        maaActive -> buildString {
            append(progress?.packageName.orEmpty().ifBlank { tr("MAA 任务") })
            if (!progress?.task.isNullOrBlank()) append(" · ${progress!!.task}")
            if (!progress?.step.isNullOrBlank()) append(" · ${progress!!.step}")
        }
        wfActive -> tr("工作流执行中")
        else -> tr("副屏自动化空闲")
    }

    val shape = RoundedCornerShape(18.dp)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .dshLiquidGlass(shape = shape, surfaceColor = bgColor, refractionScale = 0.65f, highlightAlpha = 0.7f)
            .border(1.dp, borderColor, shape)
            .padding(horizontal = 14.dp, vertical = 11.dp),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(dotColor))
            Text(
                summaryText,
                color = palette.cardInk,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (active && status == "paused") {
                MonitorPillBtn(tr("继续"), active = true, onClick = onResume)
            } else if (active) {
                MonitorPillBtn(tr("暂停"), onClick = onPause)
            }
            if (active) {
                MonitorPillBtn(tr("停止"), danger = true, onClick = onStop)
            }
            MonitorPillBtn(tr("查看"), onClick = onOpenLibrary)
        }
    }
}

@Composable
internal fun MonitorPillBtn(
    label: String,
    active: Boolean = false,
    danger: Boolean = false,
    enabled: Boolean = true,
    icon: androidx.compose.ui.graphics.vector.ImageVector? = null,
    onClick: () -> Unit,
) {
    val palette = LocalDshPalette.current
    val shape = RoundedCornerShape(10.dp)
    val bg = when {
        active -> palette.accent
        danger -> palette.redSoft
        else -> palette.surfaceMuted.copy(alpha = palette.controlAlpha)
    }
    val fg = when {
        !enabled -> palette.muted
        active -> palette.onAccent
        danger -> palette.redText
        else -> palette.cardInk
    }
    val border = when {
        active -> palette.accent
        danger -> palette.redLine
        else -> palette.line
    }
    Surface(
        modifier = Modifier
            .clip(shape)
            .clickable(enabled = enabled, onClick = onClick),
        shape = shape,
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Row(
            Modifier.padding(horizontal = 9.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (icon != null) Icon(icon, null, tint = fg, modifier = Modifier.size(13.dp))
            Text(label, color = fg, fontSize = 11.5.sp, fontWeight = FontWeight.Medium, maxLines = 1)
        }
    }
}

/** 对应 AutomationMonitor.tsx：与 test 版 1:1 对齐的副屏实时预览监控卡（横屏 16:9 / 竖屏居中框）。 */
@Composable
internal fun AutomationMonitorCard(
    packageName: String,
    width: Int,
    height: Int,
    host: String,
    active: Boolean,
    status: String,
    taskName: String,
    activeNode: String,
    focusText: String,
    taskIndex: Int,
    taskTotal: Int,
    fallbackTier: String,
    candidates: List<String>,
    dimsHint: String? = null,
    busy: Boolean,
    canSkip: Boolean = false,
    tr: (String) -> String,
    onSwitchHost: (String) -> Unit,
    onToggleOrientation: () -> Unit,
    onPause: () -> Unit,
    onResume: () -> Unit,
    onStop: () -> Unit,
    onSkip: (() -> Unit)? = null,
) {
    val palette = LocalDshPalette.current
    var collapsed by remember { mutableStateOf(false) }
    val isPortrait = height > width
    val dotColor = when (status) {
        "running" -> palette.green
        "paused", "waiting_ai" -> palette.amberDot
        "failed" -> palette.red
        else -> palette.dotIdle
    }
    val stageBg = if (palette.isDark) Color(0xFF0A0F18) else Color(0xFF131B26)

    DshCard(contentPadding = PaddingValues(12.dp), verticalSpacing = 9.dp) {
        // 顶行：状态点 + 分辨率 + 提示胶囊
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(dotColor))
            Text(
                "${width}×${height}",
                color = palette.cardInk,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.Bold,
            )
            if (!dimsHint.isNullOrBlank()) DshStatusChip(dimsHint, DshChipTone.NEUTRAL)
            if (active && taskTotal > 0) {
                DshStatusChip("${tr("任务")} ${(taskIndex + 1).coerceAtMost(taskTotal)}/$taskTotal", DshChipTone.ACCENT)
            }
            if (fallbackTier.isNotBlank()) DshStatusChip(fallbackTier, DshChipTone.RED)
        }

        // 操作栏：横/竖屏 + 小窗 + 全屏 + 画中画 + 折叠
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MonitorPillBtn(
                label = tr(if (isPortrait) "竖屏" else "横屏"),
                icon = DshIcons.Refresh,
                enabled = !busy,
                onClick = onToggleOrientation,
            )
            MonitorPillBtn(
                label = tr("小窗"),
                icon = DshIcons.Monitor,
                active = host == "overlay",
                enabled = !busy,
                onClick = { onSwitchHost(if (host == "overlay") "inline" else "overlay") },
            )
            MonitorPillBtn(
                label = tr("全屏"),
                icon = DshIcons.ExternalLink,
                active = host == "fullscreen",
                enabled = !busy,
                onClick = { onSwitchHost("fullscreen") },
            )
            MonitorPillBtn(
                label = tr("画中画"),
                icon = DshIcons.Layers,
                active = host == "pip",
                enabled = !busy,
                onClick = { onSwitchHost("pip") },
            )
            MonitorPillBtn(
                label = if (collapsed) "▾" else "▴",
                onClick = { collapsed = !collapsed },
            )
        }

        // 任务进度细条
        if (active && taskTotal > 0) {
            val ratio = ((taskIndex + 1).toFloat() / taskTotal.toFloat()).coerceIn(0f, 1f)
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(4.dp)
                    .clip(CircleShape)
                    .background(palette.surfaceMuted),
            ) {
                Box(
                    Modifier
                        .fillMaxWidth(ratio)
                        .fillMaxHeight()
                        .background(palette.green),
                )
            }
        }

        // 画面宿主交接条 or 页内深色预览画布
        if (!collapsed && host != "inline") {
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                color = palette.accentSoft,
                border = BorderStroke(1.dp, palette.accentLine),
            ) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    val hostLabel = tr(
                        when (host) {
                            "pip" -> "画中画"
                            "overlay" -> "副屏悬浮小窗"
                            else -> "原生全屏预览"
                        },
                    )
                    Text(
                        "${tr("画面已交接至")} $hostLabel",
                        color = palette.cardInk,
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f),
                    )
                    MonitorPillBtn(tr("收回页内"), active = true, onClick = { onSwitchHost("inline") })
                }
            }
        } else if (!collapsed) {
            val stageShape = RoundedCornerShape(12.dp)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(stageShape)
                    .background(stageBg)
                    .border(1.dp, palette.lineStrong, stageShape),
                contentAlignment = Alignment.Center,
            ) {
                val boxMod = if (isPortrait) {
                    Modifier.widthIn(max = 204.dp).fillMaxWidth().aspectRatio(0.68f)
                } else {
                    Modifier.fillMaxWidth().aspectRatio(16f / 9f)
                }
                Box(boxMod) {
                    // 左上角状态胶囊
                    Surface(
                        modifier = Modifier.align(Alignment.TopStart).padding(10.dp),
                        shape = RoundedCornerShape(999.dp),
                        color = Color(0xCC131B26),
                    ) {
                        val badgeLabel = if (active) {
                            buildString {
                                append(taskName)
                                if (activeNode.isNotBlank()) {
                                    if (isNotEmpty()) append(" · ")
                                    append(activeNode)
                                }
                            }.ifBlank { monitorStatusLabel(status, tr) }
                        } else {
                            monitorStatusLabel(status, tr)
                        }
                        Text(
                            badgeLabel,
                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                            color = Color(0xFFF8FAFC),
                            fontSize = 11.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }

                    // 中央包名 + 副屏提示
                    Column(
                        modifier = Modifier.align(Alignment.Center).padding(horizontal = 16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            packageName.ifBlank { tr("未选择目标应用") },
                            color = Color(0xFFF1F5F9),
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            textAlign = TextAlign.Center,
                        )
                        Text(
                            if (active) focusText.ifBlank { activeNode.ifBlank { tr("运行中") } }
                            else tr("执行时将在副屏实时同步 ROI 框、命中框与点击涟漪"),
                            color = Color(0xB8E2E8F0),
                            fontSize = 11.5.sp,
                            lineHeight = 16.sp,
                            textAlign = TextAlign.Center,
                        )
                    }

                    // 右下角锁定胶囊
                    val locked = active && status == "running"
                    Surface(
                        modifier = Modifier.align(Alignment.BottomEnd).padding(10.dp),
                        shape = RoundedCornerShape(999.dp),
                        color = if (locked) Color(0xFF157F52) else Color(0xD1273244),
                    ) {
                        Row(
                            Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(DshIcons.Lock, null, tint = Color.White, modifier = Modifier.size(11.dp))
                            Text(
                                tr(if (locked) "运行锁定" else "可手动"),
                                color = Color.White,
                                fontSize = 11.sp,
                            )
                        }
                    }
                }
            }
        }

        // 运行中控制按钮行
        if (active) {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (status == "paused") {
                        MonitorPillBtn(tr("继续"), active = true, enabled = !busy, icon = DshIcons.Play, onClick = onResume)
                    } else {
                        MonitorPillBtn(tr("暂停"), enabled = !busy, onClick = onPause)
                    }
                    if (canSkip && onSkip != null) {
                        MonitorPillBtn(tr("跳过当前"), enabled = !busy && status != "stopping", onClick = onSkip)
                    }
                    MonitorPillBtn(tr("停止"), danger = true, enabled = !busy, icon = DshIcons.Square, onClick = onStop)
                }
            }
        }

        if (candidates.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(5.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                DshStatusChip(tr("候选节点"), DshChipTone.NEUTRAL)
                candidates.take(5).forEach { c -> DshStatusChip(c, DshChipTone.NEUTRAL) }
            }
        }
    }
}

/** 对应 GroupedTaskLogs：按任务分组的实时/历史执行日志卡片。 */
@Composable
internal fun GroupedTaskLogsCard(
    logs: List<MaaLogEntryUi>,
    tr: (String) -> String,
    onNodeClick: ((String) -> Unit)? = null,
) {
    val palette = LocalDshPalette.current
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var onlyAlerts by remember { mutableStateOf(false) }

    val filtered = remember(logs, query, onlyAlerts) {
        val q = query.trim().lowercase()
        logs.filter { e ->
            val isAlert = (e.tier.isNotBlank() && e.tier != "INFO") ||
                Regex("FAIL|ERROR|STAGNANT|TIMEOUT|EXTERNAL", RegexOption.IGNORE_CASE).containsMatchIn(e.event)
            if (onlyAlerts && !isAlert) return@filter false
            if (q.isNotEmpty() && !"${e.task} ${e.node} ${e.event} ${e.detail}".lowercase().contains(q)) return@filter false
            true
        }
    }
    val grouped = remember(filtered) {
        filtered.asReversed().take(120).groupBy { it.task.ifBlank { tr("未分组") } }
    }

    DshCard {
        Text(tr("按任务分组执行日志"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 14.5.sp)
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            DshTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = tr("筛选任务或节点"),
                minHeight = 40.dp,
                modifier = Modifier.weight(1f),
            )
            MonitorPillBtn(tr("只看异常"), active = onlyAlerts, onClick = { onlyAlerts = !onlyAlerts })
        }
        DshSecondaryButton(
            text = tr("复制日志"),
            icon = DshIcons.Copy,
            enabled = logs.isNotEmpty(),
            compact = true,
            onClick = {
                val body = logs.joinToString("\n") { e ->
                    "[${e.tier.ifBlank { "INFO" }}] ${e.task} / ${e.node} ${e.event} ${e.detail}"
                }
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                cm?.setPrimaryClip(ClipData.newPlainText("automation-logs", body))
                Toast.makeText(context, tr("已复制到剪贴板"), Toast.LENGTH_SHORT).show()
            },
        )
        if (grouped.isEmpty()) {
            Text(tr("暂无执行日志"), color = palette.cardMuted, fontSize = 13.sp)
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                grouped.forEach { (taskName, entries) ->
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = palette.surfaceSunken,
                        border = BorderStroke(1.dp, palette.line),
                    ) {
                        Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text("$taskName (${entries.size})", color = palette.cardInk, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp)
                            }
                            entries.take(30).forEach { e ->
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                    if (e.tier.isNotBlank() && e.tier != "INFO") DshStatusChip(e.tier, DshChipTone.RED)
                                    Text(e.event, color = palette.cardInk, fontWeight = FontWeight.SemiBold, fontSize = 11.5.sp)
                                    if (e.node.isNotBlank()) {
                                        Text(
                                            e.node,
                                            color = if (onNodeClick != null) palette.accent else palette.cardMuted,
                                            fontSize = 11.5.sp,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier
                                                .weight(1f, fill = false)
                                                .then(if (onNodeClick != null) Modifier.clickable { onNodeClick(e.node) } else Modifier),
                                        )
                                    }
                                    if (e.score != null) Text("(${String.format("%.2f", e.score)})", color = palette.cardMuted, fontSize = 11.sp)
                                }
                                if (e.detail.isNotBlank()) {
                                    Text(e.detail, color = palette.cardMuted, fontSize = 11.sp, lineHeight = 15.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** 对应 test_08_rules.png 与 test_11b_app_native_down.png：「自动化规则」卡 + 「按应用配置」卡。 */
@Composable
internal fun AutomationRulesAndConfigCards(
    selectedPackage: String,
    candidatePackages: List<String>,
    showPackageSelector: Boolean,
    rules: List<AutomationRuleSummaryUi>,
    appConfigState: AppConfigStateUi?,
    busy: Boolean,
    tr: (String) -> String,
    onSelectPackage: (String) -> Unit,
    onRefresh: (String) -> Unit,
    onToggleRule: (String, String, Boolean) -> Unit,
    onDeleteRule: (String, String) -> Unit,
    onReadRuleForEdit: (String, String, (AutomationRule?) -> Unit) -> Unit,
    onSaveRule: (String, String, AutomationRule) -> Unit,
    onSaveAppConfig: (String, AccessibilityAppConfig) -> Unit,
) {
    val palette = LocalDshPalette.current
    var confirmDeleteRuleId by remember(selectedPackage) { mutableStateOf<String?>(null) }
    var editingRule by remember(selectedPackage) { mutableStateOf<Pair<String, AutomationRule?>?>(null) }

    // 卡片 1：自动化规则（严格对齐 test_08_rules.png）
    DshCard {
        DshSectionHeader(
            icon = DshIcons.CheckCircle,
            title = tr("自动化规则"),
            subtitle = tr("按应用查看，逐条启用或停用"),
        )
        if (selectedPackage.isNotBlank()) {
            HorizontalDivider(color = palette.line)
            DshSecondaryButton(
                text = tr("刷新"),
                icon = DshIcons.Refresh,
                enabled = !busy,
                fullWidth = true,
                onClick = { onRefresh(selectedPackage) },
            )
            DshSecondaryButton(
                text = tr("新建规则"),
                icon = DshIcons.Plus,
                enabled = !busy,
                fullWidth = true,
                onClick = { editingRule = "create" to null },
            )
        }
        HorizontalDivider(color = palette.line)
        Text(tr("停用不删除规则，删除前需确认"), color = palette.cardMuted, fontSize = 12.sp)

        if (showPackageSelector) {
            if (candidatePackages.isEmpty()) {
                Text(tr("白名单中暂无其他应用，请先前往「无障碍与白名单」添加目标应用。"), color = palette.cardMuted, fontSize = 13.sp)
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    candidatePackages.forEach { pkg ->
                        val active = pkg == selectedPackage
                        val shape = RoundedCornerShape(14.dp)
                        Surface(
                            modifier = Modifier
                                .clip(shape)
                                .clickable(enabled = !busy) { onSelectPackage(pkg) },
                            shape = shape,
                            color = if (active) palette.accentSoft else palette.surfaceSunken,
                            border = BorderStroke(1.dp, if (active) palette.accent else palette.lineStrong),
                        ) {
                            Text(
                                pkg,
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                                color = if (active) palette.accent else palette.cardInk,
                                fontSize = 13.5.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        }

        if (selectedPackage.isNotBlank()) {
            if (rules.isEmpty()) {
                Text(tr("这个应用还没有规则。"), color = palette.cardMuted, fontSize = 13.sp)
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    rules.forEach { rule ->
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            color = palette.surfaceSunken,
                            border = BorderStroke(1.dp, palette.line),
                        ) {
                            Column(Modifier.padding(11.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text(rule.id, color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.5.sp, modifier = Modifier.weight(1f))
                                    DshStatusChip(rule.actionSummary, DshChipTone.ACCENT)
                                    DshStatusChip(tr(if (rule.enabled) "已启用" else "已停用"), if (rule.enabled) DshChipTone.SUCCESS else DshChipTone.NEUTRAL)
                                }
                                Text(
                                    "${rule.selectorCount} ${tr("个选择器")} · ${tr("最多")} ${rule.maxActions} ${tr("次")}",
                                    color = palette.cardMuted,
                                    fontSize = 12.sp,
                                )
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    DshSecondaryButton(
                                        text = tr(if (rule.enabled) "停用" else "启用"),
                                        enabled = !busy,
                                        compact = true,
                                        modifier = Modifier.weight(1f),
                                        onClick = { onToggleRule(selectedPackage, rule.id, !rule.enabled) },
                                    )
                                    DshSecondaryButton(
                                        text = tr("编辑"),
                                        icon = DshIcons.Edit,
                                        enabled = !busy,
                                        compact = true,
                                        modifier = Modifier.weight(1f),
                                        onClick = {
                                            onReadRuleForEdit(selectedPackage, rule.id) { full ->
                                                if (full != null) editingRule = "update" to full
                                            }
                                        },
                                    )
                                    DshDangerQuietButton(
                                        text = tr("删除"),
                                        enabled = !busy,
                                        compact = true,
                                        modifier = Modifier.weight(1f),
                                        onClick = { confirmDeleteRuleId = rule.id },
                                    )
                                }
                                if (confirmDeleteRuleId == rule.id) {
                                    DshInlineAlert(
                                        title = tr("确认删除规则"),
                                        message = "${rule.id} · ${tr("该规则及其所有选择器和动作将被永久清除，无法恢复。")}",
                                        isDanger = true,
                                        action = {
                                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                DshDangerQuietButton(tr("确认删除"), enabled = !busy, compact = true, onClick = {
                                                    confirmDeleteRuleId = null
                                                    onDeleteRule(selectedPackage, rule.id)
                                                })
                                                DshSecondaryButton(tr("取消"), compact = true, onClick = { confirmDeleteRuleId = null })
                                            }
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 卡片 2：按应用配置（严格对齐 test_08_rules.png 与 AutomationAppConfigForm.tsx）
    DshCard {
        DshSectionHeader(
            icon = DshIcons.Sliders,
            title = tr("按应用配置"),
            subtitle = tr("单应用暂停与新建规则默认值"),
        )
        if (selectedPackage.isBlank()) {
            Text(tr("请先在上方选择目标应用"), color = palette.cardMuted, fontSize = 13.sp)
        } else if (appConfigState == null || appConfigState.packageName != selectedPackage) {
            Text(tr("正在读取这个应用的参数"), color = palette.cardMuted, fontSize = 13.sp)
        } else {
            val cfg = appConfigState.config
            var paused by remember(selectedPackage, cfg) { mutableStateOf(cfg.paused) }
            var maxActions by remember(selectedPackage, cfg) { mutableStateOf(cfg.defaultMaxActions.toString()) }
            var cooldown by remember(selectedPackage, cfg) { mutableStateOf(cfg.defaultActionCoolDownMs.toString()) }
            var matchDelay by remember(selectedPackage, cfg) { mutableStateOf(cfg.defaultMatchDelayMs.toString()) }
            var localErr by remember(selectedPackage) { mutableStateOf<String?>(null) }

            appConfigState.corruptMessage?.let {
                DshInlineAlert(tr("参数已按暂停处理"), it, isDanger = true)
            }
            if (!appConfigState.allowed) {
                Text("$selectedPackage ${tr("不在白名单里：保存参数会被原生拒绝。")}", color = palette.amberText, fontSize = 12.sp)
            }

            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                color = palette.surfaceSunken,
                border = BorderStroke(1.dp, palette.line),
            ) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        "${tr("当前生效")}：${tr(if (cfg.paused) "该应用已暂停" else "该应用未暂停")} · " +
                            "${tr("默认动作上限")} ${cfg.defaultMaxActions} · " +
                            "${tr("默认冷却时间")} ${cfg.defaultActionCoolDownMs} ms · " +
                            "${tr("默认匹配延迟")} ${cfg.defaultMatchDelayMs} ms",
                        color = palette.cardMuted,
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                    )
                    Text(tr("默认值仅用于新建规则，不影响已有规则"), color = palette.cardMuted, fontSize = 11.5.sp)
                }
            }

            DshToggleRow(
                title = tr("暂停这个应用的自动化"),
                subtitle = tr("仅拦规则自动触发，不挡 AI 单次动作；暂停期间被丢掉的事件计入拦截原因"),
                checked = paused,
                enabled = !busy,
                onCheckedChange = { paused = it },
            )

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DshTextField(
                    value = maxActions,
                    onValueChange = { if (it.length <= 2 && it.all(Char::isDigit)) { maxActions = it; localErr = null } },
                    label = tr("默认动作上限"),
                    enabled = !busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f),
                )
                DshTextField(
                    value = cooldown,
                    onValueChange = { if (it.length <= 6 && it.all(Char::isDigit)) { cooldown = it; localErr = null } },
                    label = tr("默认冷却(ms)"),
                    enabled = !busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f),
                )
                DshTextField(
                    value = matchDelay,
                    onValueChange = { if (it.length <= 4 && it.all(Char::isDigit)) { matchDelay = it; localErr = null } },
                    label = tr("匹配延迟(ms)"),
                    enabled = !busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f),
                )
            }
            localErr?.let { DshInlineAlert(tr("参数无效"), it, isDanger = true) }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DshPrimaryButton(
                    text = tr("保存参数"),
                    icon = DshIcons.Save,
                    enabled = !busy && appConfigState.allowed,
                    compact = true,
                    glow = false,
                    modifier = Modifier.weight(1.2f),
                    onClick = {
                        val m = maxActions.toIntOrNull()
                        val c = cooldown.toIntOrNull()
                        val d = matchDelay.toIntOrNull()
                        when {
                            m == null || m !in AutomationRuleLimits.MIN_ACTION_MAXIMUM..AutomationRuleLimits.MAX_ACTION_MAXIMUM ->
                                localErr = tr("默认动作上限需在 1 到 99 之间")
                            c == null || c !in AutomationRuleLimits.MIN_ACTION_COOLDOWN_MS..AutomationRuleLimits.MAX_ACTION_COOLDOWN_MS ->
                                localErr = tr("默认冷却时间需在 0 到 600000 之间")
                            d == null || d !in AutomationRuleLimits.MIN_MATCH_DELAY_MS..AutomationRuleLimits.MAX_MATCH_DELAY_MS ->
                                localErr = tr("默认匹配延迟需在 0 到 5000 之间")
                            else -> {
                                localErr = null
                                onSaveAppConfig(selectedPackage, AccessibilityAppConfig(paused, m, c, d))
                            }
                        }
                    },
                )
                DshSecondaryButton(
                    text = tr("恢复默认值"),
                    icon = DshIcons.RotateCcw,
                    enabled = !busy,
                    compact = true,
                    modifier = Modifier.weight(1f),
                    onClick = {
                        paused = false
                        maxActions = "1"
                        cooldown = "3000"
                        matchDelay = "0"
                        localErr = null
                    },
                )
            }
        }
    }

    // 新建/编辑单步规则弹窗（简洁表单，完整提交所有合法字段）
    editingRule?.let { (mode, existing) ->
        AutomationRuleQuickDialog(
            packageName = selectedPackage,
            mode = mode,
            existing = existing,
            defaults = appConfigState?.config,
            busy = busy,
            tr = tr,
            onDismiss = { editingRule = null },
            onSubmit = { rule ->
                editingRule = null
                onSaveRule(selectedPackage, mode, rule)
            },
        )
    }
}

@Composable
private fun AutomationRuleQuickDialog(
    packageName: String,
    mode: String,
    existing: AutomationRule?,
    defaults: AccessibilityAppConfig?,
    busy: Boolean,
    tr: (String) -> String,
    onDismiss: () -> Unit,
    onSubmit: (AutomationRule) -> Unit,
) {
    val palette = LocalDshPalette.current
    val firstSel = existing?.selectors?.firstOrNull()
    var ruleId by remember(existing) { mutableStateOf(existing?.id ?: "rule_${System.currentTimeMillis() % 10000}") }
    var enabled by remember(existing) { mutableStateOf(existing?.enabled ?: true) }
    var selText by remember(existing) { mutableStateOf(firstSel?.textContains ?: firstSel?.text ?: "") }
    var selViewId by remember(existing) { mutableStateOf(firstSel?.id.orEmpty()) }
    var selDesc by remember(existing) { mutableStateOf(firstSel?.descContains ?: firstSel?.desc ?: "") }
    var actionType by remember(existing) { mutableStateOf(existing?.action?.type ?: "click") }
    var swipeDir by remember(existing) { mutableStateOf(existing?.action?.direction ?: "up") }
    var maxActions by remember(existing) { mutableStateOf((existing?.maxActions ?: defaults?.defaultMaxActions ?: 1).toString()) }
    var cooldown by remember(existing) { mutableStateOf((existing?.actionCoolDownMs ?: defaults?.defaultActionCoolDownMs ?: 3000).toString()) }
    var err by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.surface,
        titleContentColor = palette.ink,
        textContentColor = palette.muted,
        title = { Text(tr(if (mode == "update") "编辑自动化规则" else "新建自动化规则"), fontWeight = FontWeight.Bold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                DshTextField(
                    value = ruleId,
                    onValueChange = { if (mode == "create" && it.length <= 64) { ruleId = it; err = null } },
                    label = tr("规则标识（字母/数字/._-）"),
                    enabled = mode == "create" && !busy,
                )
                DshTextField(
                    value = selText,
                    onValueChange = { selText = it; err = null },
                    label = tr("包含文本（选择器）"),
                    placeholder = tr("例如：跳过广告"),
                    enabled = !busy,
                )
                DshTextField(
                    value = selViewId,
                    onValueChange = { selViewId = it; err = null },
                    label = tr("视图 ID（可选，如 :id/skip）"),
                    enabled = !busy,
                )
                DshTextField(
                    value = selDesc,
                    onValueChange = { selDesc = it; err = null },
                    label = tr("描述包含（可选）"),
                    enabled = !busy,
                )
                Text(tr("执行动作"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("click" to "点击", "clickCenter" to "点击中心", "longClick" to "长按", "back" to "返回", "swipe" to "滑动", "wait" to "等待").forEach { (k, l) ->
                        MonitorPillBtn(tr(l), active = actionType == k, onClick = { actionType = k })
                    }
                }
                if (actionType == "swipe") {
                    DshSegmentedControl(
                        options = listOf("up" to tr("上滑"), "down" to tr("下滑"), "left" to tr("左滑"), "right" to tr("右滑")),
                        selected = swipeDir,
                        onSelect = { swipeDir = it },
                    )
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DshTextField(
                        value = maxActions,
                        onValueChange = { if (it.length <= 2 && it.all(Char::isDigit)) maxActions = it },
                        label = tr("最多执行次数"),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.weight(1f),
                    )
                    DshTextField(
                        value = cooldown,
                        onValueChange = { if (it.length <= 6 && it.all(Char::isDigit)) cooldown = it },
                        label = tr("冷却(ms)"),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.weight(1f),
                    )
                }
                DshToggleRow(tr("启用此规则"), enabled, !busy, showDivider = false, onCheckedChange = { enabled = it })
                err?.let { DshInlineAlert(tr("校验未通过"), it, isDanger = true) }
            }
        },
        confirmButton = {
            DshPrimaryButton(
                text = tr("保存"),
                enabled = !busy,
                compact = true,
                fullWidth = false,
                glow = false,
                onClick = {
                    val textVal = selText.trim().takeIf { it.isNotEmpty() }
                    val idVal = selViewId.trim().takeIf { it.isNotEmpty() }
                    val descVal = selDesc.trim().takeIf { it.isNotEmpty() }
                    // 保留原选择器未在快捷弹窗中编辑的字段及精确/包含匹配模式，避免保存无关开关时静默改写选择器。
                    val useExactText = firstSel?.textContains == null && firstSel?.text != null
                    val useExactDesc = firstSel?.descContains == null && firstSel?.desc != null
                    val primarySelector = (firstSel ?: Selector()).copy(
                        text = if (useExactText) textVal else null,
                        textContains = if (useExactText) null else textVal,
                        id = idVal,
                        desc = if (useExactDesc) descVal else null,
                        descContains = if (useExactDesc) null else descVal,
                    )
                    if (!primarySelector.isUsable()) {
                        err = tr("请至少填写文本、视图 ID 或描述条件之一")
                        return@DshPrimaryButton
                    }
                    val prevAction = existing?.action
                    val action = when (actionType) {
                        "swipe" -> AutomationAction(
                            type = "swipe",
                            direction = swipeDir,
                            durationMs = if (prevAction?.type == "swipe") prevAction.durationMs else 300,
                        )
                        "wait" -> AutomationAction(
                            type = "wait",
                            delayMs = if (prevAction?.type == "wait") prevAction.delayMs else 1000,
                        )
                        else -> if (prevAction?.type == actionType) prevAction else AutomationAction(type = actionType)
                    }
                    val extraSelectors = existing?.selectors?.drop(1).orEmpty()
                    val candidate = AutomationRule(
                        id = ruleId.trim(),
                        packageName = packageName,
                        enabled = enabled,
                        allowActivities = existing?.allowActivities.orEmpty(),
                        denyActivities = existing?.denyActivities.orEmpty(),
                        matchDelayMs = existing?.matchDelayMs ?: defaults?.defaultMatchDelayMs ?: 0,
                        maxActions = maxActions.toIntOrNull() ?: 1,
                        actionCoolDownMs = cooldown.toIntOrNull() ?: 3000,
                        resetOn = existing?.resetOn ?: AutomationRule.RESET_ACTIVITY,
                        selectors = listOf(primarySelector) + extraSelectors,
                        action = action,
                    )
                    runCatching { candidate.validated() }
                        .onSuccess { onSubmit(it) }
                        .onFailure { e -> err = e.message ?: tr("规则参数不合法") }
                },
            )
        },
        dismissButton = { DshSecondaryButton(tr("取消"), compact = true, onClick = onDismiss) },
    )
}
