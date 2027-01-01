package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticState
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticText

@Composable
internal fun NativeDiagnosticsPanel(
    state: DiagnosticState?,
    content: DiagnosticText?,
    busy: Boolean,
    tr: (String) -> String,
    view: (Boolean) -> Unit,
    configure: (Boolean, Int, Boolean) -> Unit,
    share: () -> Unit,
    clear: () -> Unit,
) {
    val palette = LocalDshPalette.current
    var confirmShare by remember { mutableStateOf(false) }
    var confirmClear by remember { mutableStateOf(false) }
    val enabled = state?.enabled ?: false
    val harness = state?.includeHarnessLog ?: false
    val retentionDays = state?.retentionDays ?: 1
    val usable = state != null && !busy
    val canClear = state != null && !busy && (state.fileCount > 0 || state.incidentLogAvailable)
    var daysText by remember(state?.retentionDays) {
        mutableStateOf(state?.retentionDays?.toString().orEmpty())
    }
    val pendingDays = daysText.toIntOrNull()?.takeIf { it in 1..30 }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DshSectionHeader(
            icon = DshIcons.Document,
            title = tr("诊断面板"),
            subtitle = tr("仅展示已脱敏的结构化诊断日志，不展示原始运行日志。"),
            chip = state?.let { tr(if (it.enabled) "记录中" else "已关闭") },
            chipTone = if (state?.enabled == true) DshChipTone.SUCCESS else DshChipTone.NEUTRAL,
        )
        DshToggleRow(
            title = tr("收集诊断日志"),
            checked = enabled,
            enabled = usable,
            onCheckedChange = { configure(it, retentionDays, harness) },
        )
        DshToggleRow(
            title = tr("导出时附带运行日志"),
            subtitle = tr("运行日志可能包含路径、网址与会话信息，请谨慎分享。"),
            checked = harness,
            enabled = usable,
            onCheckedChange = { configure(enabled, retentionDays, it) },
        )
        state?.let {
            DshStatusRow(tr("已保留文件"), "${it.fileCount} · ${it.totalBytes} B")
            DshStatusRow(tr("保留天数"), "${it.retentionDays}")
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = androidx.compose.ui.Alignment.Bottom) {
            DshTextField(
                value = daysText,
                onValueChange = { input -> if (input.length <= 2 && input.all { it in '0'..'9' }) daysText = input },
                modifier = Modifier.weight(1f),
                enabled = usable,
                label = tr("保留天数（1 到 30 天）"),
                isError = state != null && pendingDays == null,
                errorText = if (state != null && pendingDays == null) tr("请输入 1 到 30 的整数。") else null,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
            DshSecondaryButton(
                text = tr("保存保留天数"),
                enabled = usable && pendingDays != null && pendingDays != retentionDays,
                onClick = { pendingDays?.let { configure(enabled, it, harness) } },
            )
        }

        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DshPrimaryButton(
                text = tr(if (content == null) "读取" else "刷新"),
                enabled = !busy,
                glow = false,
                modifier = Modifier.weight(1f),
                onClick = { view(true) },
            )
            DshSecondaryButton(
                text = tr("收起"),
                enabled = usable && content != null,
                onClick = { view(false) },
            )
        }

        if (content == null) {
            Text(tr("尚未读取诊断内容。"), color = palette.cardMuted, fontSize = 12.5.sp)
        } else {
            if (content.truncated) {
                Text(tr("内容已截断，仅显示部分诊断日志。"), color = palette.red, fontSize = 12.sp)
            }
            Surface(
                modifier = Modifier.fillMaxWidth().height(230.dp),
                shape = RoundedCornerShape(10.dp),
                color = palette.surfaceSunken,
                border = BorderStroke(1.dp, palette.line),
            ) {
                SelectionContainer {
                    Text(
                        content.text,
                        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(10.dp),
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.5.sp,
                        lineHeight = 17.sp,
                        color = palette.cardInk,
                    )
                }
            }
        }

        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DshPrimaryButton(
                text = tr("分享诊断包"),
                icon = DshIcons.Share,
                enabled = usable,
                glow = false,
                modifier = Modifier.weight(1f),
                onClick = { confirmShare = true },
            )
            DshDangerQuietButton(
                text = tr("清空诊断日志"),
                icon = DshIcons.Clean,
                enabled = canClear,
                onClick = { confirmClear = true },
            )
        }
    }

    if (confirmShare) {
        AlertDialog(
            onDismissRequest = { if (!busy) confirmShare = false },
            title = { Text(tr("确认分享"), fontWeight = FontWeight.Bold) },
            text = { Text(tr("诊断包中的运行日志仍可能包含路径、网址与会话信息，请确认接收方可信后再分享。")) },
            confirmButton = { TextButton(onClick = { confirmShare = false; share() }, enabled = !busy) { Text(tr("确认分享")) } },
            dismissButton = { TextButton(onClick = { confirmShare = false }, enabled = !busy) { Text(tr("取消")) } },
        )
    }

    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { if (!busy) confirmClear = false },
            title = { Text(tr("确认清空"), fontWeight = FontWeight.Bold) },
            text = { Text(tr("将删除本机诊断日志与异常记录（不影响已导出的副本）。")) },
            confirmButton = { TextButton(onClick = { confirmClear = false; clear() }, enabled = canClear) { Text(tr("确认清空"), color = palette.red) } },
            dismissButton = { TextButton(onClick = { confirmClear = false }, enabled = !busy) { Text(tr("取消")) } },
        )
    }
}
