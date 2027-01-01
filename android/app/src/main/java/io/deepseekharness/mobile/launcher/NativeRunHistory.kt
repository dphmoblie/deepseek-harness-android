// 原生自动化与 MAA 历史记录与失败现场回看面板（全局 Porcelain Studio + 液态玻璃主题）。
package io.deepseekharness.mobile.launcher

import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val HISTORY_TIME_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")
private val HISTORY_HMS_FORMAT = DateTimeFormatter.ofPattern("HH:mm:ss")

internal fun formatHistoryTime(ms: Long): String =
    if (ms <= 0L) "-" else Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(HISTORY_TIME_FORMAT)

internal fun formatHistoryHms(ms: Long): String =
    if (ms <= 0L) "--:--:--" else Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(HISTORY_HMS_FORMAT)

internal fun formatHistoryDuration(ms: Long, tr: (String) -> String): String {
    if (ms <= 0L) return ""
    val sec = ms / 1000L
    return if (sec < 60L) "${sec}s" else "${sec / 60L}m ${sec % 60L}s"
}

// completed 仅表示流程完成，不代表实际任务成功。
internal fun historyStatusLabel(status: String, tr: (String) -> String): String =
    when (status.trim().lowercase()) {
        "" -> tr("未提供状态")
        "running" -> tr("运行中")
        "completed" -> tr("执行结束")
        "stopped", "cancelled" -> tr("已停止")
        "failed" -> tr("失败")
        "paused" -> tr("已暂停")
        "interrupted" -> tr("已中断")
        "waiting_ai" -> tr("等待 AI")
        "hit" -> tr("命中")
        "miss" -> tr("未命中")
        "done", "action" -> tr("已执行")
        "fallback" -> tr("兜底接管")
        "error" -> tr("异常")
        else -> status.ifEmpty { tr("未知状态") }
    }

internal fun historyStatusTone(status: String): DshChipTone = when (status.trim().lowercase()) {
    "completed", "hit", "done", "action" -> DshChipTone.SUCCESS
    "running" -> DshChipTone.ACCENT
    "failed", "error" -> DshChipTone.RED
    "paused", "waiting_ai", "fallback", "interrupted", "miss" -> DshChipTone.AMBER
    else -> DshChipTone.NEUTRAL
}

@Composable
private fun HistoryPager(page: Int, pages: Int, tr: (String) -> String, onPage: (Int) -> Unit) {
    if (pages <= 1) return
    val palette = LocalDshPalette.current
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        DshSecondaryButton(tr("上一页"), enabled = page > 0, compact = true, onClick = { onPage(page - 1) })
        Text("${page + 1} / $pages", color = palette.cardMuted, fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
        DshSecondaryButton(tr("下一页"), enabled = page < pages - 1, compact = true, onClick = { onPage(page + 1) })
    }
}

@Composable
internal fun NativeRunHistory(
    rows: List<PastRun>?,
    detail: RunDetail?,
    busy: Boolean,
    tr: (String) -> String,
    read: (String?) -> Unit,
    failureFrame: ByteArray? = null,
    onLoadFailureFrame: ((String, Int) -> Unit)? = null,
    onClearFailureFrame: (() -> Unit)? = null,
    showHeader: Boolean = true,
) {
    val palette = LocalDshPalette.current
    var selected by remember { mutableStateOf<String?>(null) }
    var listPage by remember { mutableIntStateOf(0) }
    var detailPage by remember { mutableIntStateOf(-1) }
    var filterMode by remember { mutableStateOf("all") }
    val ordered = remember(rows) { rows.orEmpty().sortedByDescending { it.started } }
    val listPages = maxOf(1, (ordered.size + 5) / 6)
    val lp = listPage.coerceIn(0, listPages - 1)

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (showHeader) {
            DshSectionHeader(
                icon = DshIcons.History,
                title = tr("运行记录"),
                subtitle = tr("说明：流程完成仅表示执行结束，不代表实际任务成功。"),
                chip = rows?.let { "${it.size} ${tr("条记录")}" },
                chipTone = DshChipTone.ACCENT,
            )
        } else {
            Text(
                tr("说明：流程完成仅表示执行结束，不代表实际任务成功。"),
                color = palette.cardMuted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
        }

        val current = selected
        if (current == null) {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(tr("历史记录"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                DshSecondaryButton(
                    text = if (busy) tr("刷新中…") else tr("刷新"),
                    icon = DshIcons.Refresh,
                    enabled = !busy,
                    compact = true,
                    onClick = { read(null) },
                )
            }
            when {
                rows == null -> Text(tr(if (busy) "加载中…" else "操作失败，请重试"), color = palette.cardMuted, fontSize = 13.sp)
                ordered.isEmpty() -> Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    color = palette.surfaceSunken,
                    border = BorderStroke(1.dp, palette.line),
                ) {
                    Text(
                        tr("暂无历史记录"),
                        modifier = Modifier.padding(16.dp),
                        color = palette.cardMuted,
                        fontSize = 13.sp,
                    )
                }
                else -> {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        ordered.drop(lp * 6).take(6).forEach { row ->
                            val shape = RoundedCornerShape(14.dp)
                            Surface(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(shape)
                                    .clickable(enabled = !busy) {
                                        selected = row.id
                                        detailPage = -1
                                        filterMode = "all"
                                        read(row.id)
                                    },
                                shape = shape,
                                color = palette.surfaceSunken.copy(alpha = palette.controlAlpha),
                                border = BorderStroke(1.dp, palette.line),
                            ) {
                                Row(
                                    Modifier.fillMaxWidth().padding(horizontal = 13.dp, vertical = 11.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Text(
                                                row.name.ifBlank { tr("未命名任务") },
                                                color = palette.cardInk,
                                                fontWeight = FontWeight.SemiBold,
                                                fontSize = 13.5.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                                modifier = Modifier.weight(1f, fill = false),
                                            )
                                            DshStatusChip(historyStatusLabel(row.status, tr), historyStatusTone(row.status))
                                        }
                                        val dur = formatHistoryDuration(row.durationMs, tr)
                                        val meta = buildString {
                                            append(formatHistoryTime(row.started))
                                            if (dur.isNotEmpty()) append(" · $dur")
                                            append(" · ${tr("事件数")} ${row.count}")
                                        }
                                        Text(meta, color = palette.cardMuted, fontSize = 11.5.sp)
                                        if (row.failureCount > 0) {
                                            DshStatusChip("${tr("失败现场")} ${row.failureCount}", DshChipTone.RED)
                                        }
                                    }
                                    Icon(DshIcons.ArrowRight, null, tint = palette.muted, modifier = Modifier.size(16.dp))
                                }
                            }
                        }
                    }
                    HistoryPager(lp, listPages, tr) { listPage = it }
                }
            }
        } else {
            androidx.activity.compose.BackHandler {
                selected = null
                detailPage = -1
                onClearFailureFrame?.invoke()
            }
            val shown = detail?.takeIf { it.id == current }
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(tr("运行详情"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 14.5.sp)
                DshSecondaryButton(
                    text = tr("返回列表"),
                    icon = DshIcons.ArrowLeft,
                    compact = true,
                    onClick = {
                        selected = null
                        detailPage = -1
                        onClearFailureFrame?.invoke()
                    },
                )
            }
            if (shown == null) {
                Text(if (busy) tr("正在读取详情…") else tr("详情不可用"), color = palette.cardMuted, fontSize = 13.sp)
            } else {
                if (shown.truncated) {
                    DshInlineAlert(tr("记录已截断"), tr("事件已截断，仅展示部分记录"))
                }
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    DshStatusChip("${tr("事件数")} ${shown.eventCount}", DshChipTone.ACCENT)
                    DshStatusChip(
                        "${tr("失败现场")} ${shown.failures}",
                        if (shown.failures > 0) DshChipTone.RED else DshChipTone.NEUTRAL,
                    )
                }

                // 失败现场截图预览条
                if (shown.failures > 0 && onLoadFailureFrame != null) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(tr("失败现场截图"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items((0 until shown.failures.coerceAtMost(12)).toList()) { idx ->
                                DshSecondaryButton(
                                    text = "${tr("查看现场")} #${idx + 1}",
                                    icon = DshIcons.ImageIcon,
                                    enabled = !busy,
                                    compact = true,
                                    onClick = { onLoadFailureFrame(shown.id, idx) },
                                )
                            }
                        }
                    }
                }

                DshSegmentedControl(
                    options = listOf("all" to tr("全部事件"), "alerts" to tr("仅异常与兜底")),
                    selected = filterMode,
                    onSelect = { filterMode = it; detailPage = 0 },
                )

                val lines = remember(shown.id, shown.events, filterMode) {
                    shown.events
                        .sortedBy { it.at }
                        .filter { line ->
                            if (filterMode == "all") true
                            else line.status.lowercase() in setOf("failed", "error", "fallback", "waiting_ai", "miss", "interrupted") ||
                                line.tier.isNotBlank() && line.tier != "L1"
                        }
                }
                val pages = maxOf(1, (lines.size + 9) / 10)
                val page = if (detailPage < 0) pages - 1 else detailPage.coerceIn(0, pages - 1)
                if (lines.isEmpty()) {
                    Text(tr("暂无事件"), color = palette.cardMuted, fontSize = 13.sp)
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        lines.drop(page * 10).take(10).forEach { line ->
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp),
                                color = palette.surfaceSunken,
                                border = BorderStroke(1.dp, palette.line),
                            ) {
                                Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Row(
                                        Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Text(formatHistoryHms(line.at), color = palette.cardMuted, fontSize = 11.sp)
                                        Text(
                                            line.node.ifBlank { tr("未知节点") },
                                            color = palette.cardInk,
                                            fontSize = 12.5.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f),
                                        )
                                        if (line.tier.isNotBlank()) DshStatusChip(line.tier, DshChipTone.AMBER)
                                        DshStatusChip(historyStatusLabel(line.status, tr), historyStatusTone(line.status))
                                    }
                                    val sub = buildString {
                                        if (line.task.isNotBlank()) append(line.task)
                                        if (line.score != null) {
                                            if (isNotEmpty()) append(" · ")
                                            append("${(line.score * 100.0).toInt()}%")
                                        }
                                        if (line.detail.isNotBlank()) {
                                            if (isNotEmpty()) append(" · ")
                                            append(line.detail)
                                        }
                                    }
                                    if (sub.isNotBlank()) {
                                        Text(sub, color = palette.cardMuted, fontSize = 11.5.sp, lineHeight = 16.sp)
                                    }
                                }
                            }
                        }
                    }
                    HistoryPager(page, pages, tr) { detailPage = it }
                }
            }
        }
    }

    if (failureFrame != null && onClearFailureFrame != null) {
        val bitmap = remember(failureFrame) {
            runCatching { BitmapFactory.decodeByteArray(failureFrame, 0, failureFrame.size) }.getOrNull()
        }
        AlertDialog(
            onDismissRequest = onClearFailureFrame,
            containerColor = palette.surface,
            titleContentColor = palette.ink,
            textContentColor = palette.muted,
            title = { Text(tr("失败现场截图"), fontWeight = FontWeight.Bold) },
            text = {
                if (bitmap != null) {
                    Image(
                        bitmap = bitmap.asImageBitmap(),
                        contentDescription = tr("失败现场截图"),
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 420.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .border(1.dp, palette.line, RoundedCornerShape(12.dp)),
                    )
                } else {
                    Text(tr("无法解码失败现场图片"))
                }
            },
            confirmButton = {
                DshPrimaryButton(tr("关闭"), enabled = true, compact = true, fullWidth = false, glow = false, onClick = onClearFailureFrame)
            },
        )
    }
}
