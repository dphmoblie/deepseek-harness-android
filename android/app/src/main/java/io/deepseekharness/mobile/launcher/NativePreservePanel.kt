package io.deepseekharness.mobile.launcher

import android.text.format.DateFormat
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val PAGE_SIZE = 5
private data class PreservePending(val discard: Boolean, val entry: PreserveEntry, val snapshot: PreserveSummary)
private fun PreserveSummary.snapshot() = copy(entries = entries.toList())

@Composable
internal fun NativePreservePanel(
    state: PreserveSummary?,
    busy: Boolean,
    running: Boolean,
    tr: (String) -> String,
    act: (String, PreserveEntry?) -> Unit,
) {
    val palette = LocalDshPalette.current
    val canAct = !busy && !running
    var page by remember { mutableIntStateOf(0) }
    var pending by remember { mutableStateOf<PreservePending?>(null) }
    val pages = state?.entries?.chunked(PAGE_SIZE).orEmpty()
    val safePage = page.coerceIn(0, (pages.size - 1).coerceAtLeast(0))

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) {
                DshSectionHeader(DshIcons.Shield, tr("数据保留"), tr("查看并取回更新保留的数据"))
            }
            DshSecondaryButton(tr(if (busy) "加载中" else "刷新"), icon = DshIcons.Refresh, enabled = !busy, compact = true, onClick = { act("status", null) })
        }
        state?.result?.let { r ->
            DshStatusRow(tr("上次取回"), "${tr("文件")} ${r.files} · ${r.bytes} B", showDivider = false)
        }
        when {
            state == null -> Text(tr(if (busy) "加载中" else "操作失败，请重试"), color = palette.cardMuted, fontSize = 13.sp)
            state.entries.isEmpty() -> Text(tr("暂无待处理数据"), color = palette.cardMuted, fontSize = 13.sp)
            else -> {
                if (running) Text(tr("请先停止 Harness 和 Ubuntu 终端"), color = palette.amberText, fontSize = 12.sp)
                val offset = safePage * PAGE_SIZE
                pages[safePage].forEachIndexed { i, entry ->
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = palette.surfaceSunken,
                        border = BorderStroke(1.dp, palette.line),
                    ) {
                        Row(
                            Modifier.fillMaxWidth().padding(12.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text("${tr("编号")} ${offset + i + 1} · ${DateFormat.format("yyyy-MM-dd HH:mm", entry.updatedAtMillis)}", color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                                Text("${tr("字节")} ${entry.bytes} · ${tr("项目数")} ${entry.itemCount}", color = palette.cardMuted, fontSize = 12.sp)
                            }
                            DshSecondaryButton(tr("取回"), enabled = canAct, compact = true, onClick = { pending = PreservePending(false, entry, state.snapshot()) })
                            DshDangerQuietButton(tr("丢弃"), enabled = canAct, compact = true, onClick = { pending = PreservePending(true, entry, state.snapshot()) })
                        }
                    }
                }
                if (pages.size > 1) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        DshSecondaryButton(tr("上一页"), enabled = canAct && safePage > 0, compact = true, onClick = { page = safePage - 1 })
                        Text("${safePage + 1} / ${pages.size}", color = palette.cardMuted, fontSize = 12.sp)
                        DshSecondaryButton(tr("下一页"), enabled = canAct && safePage < pages.lastIndex, compact = true, onClick = { page = safePage + 1 })
                    }
                }
            }
        }
    }

    pending?.let { p ->
        var checked by remember(p) { mutableStateOf(false) }
        val valid = canAct && state == p.snapshot
        val confirmable = valid && (!p.discard || checked)
        AlertDialog(
            onDismissRequest = { pending = null },
            title = { Text(tr(if (p.discard) "丢弃" else "取回"), fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${tr("编号")} ${p.snapshot.entries.indexOf(p.entry) + 1} · ${DateFormat.format("yyyy-MM-dd HH:mm", p.entry.updatedAtMillis)}")
                    Text(tr(if (p.discard) "丢弃会删除暂存原件，不可撤销" else "取回会复制到工作区，原件保留且不覆盖"))
                    if (p.discard) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(checked = checked, onCheckedChange = { checked = it }, enabled = valid)
                            Text(tr("确认丢弃且不可撤销"))
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = { if (confirmable) act(if (p.discard) "discard" else "recover", p.entry); pending = null },
                    enabled = confirmable,
                ) { Text(tr("确认"), color = if (p.discard) palette.red else palette.accent) }
            },
            dismissButton = { TextButton(onClick = { pending = null }) { Text(tr("取消")) } },
        )
    }
}
