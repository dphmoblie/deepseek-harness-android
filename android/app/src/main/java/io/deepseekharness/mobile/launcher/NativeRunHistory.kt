// 原生 MAA 历史记录与回看面板。
package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.time.*
import java.time.format.DateTimeFormatter

private val TIME_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")

private fun formatTime(ms: Long): String = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(TIME_FORMAT)

// completed 仅表示流程完成，不代表任务成功。
private fun statusLabel(status: String, tr: (String) -> String): String =
    when (status.trim().lowercase()) {
        "" -> tr("未提供状态")
        "running" -> tr("运行中")
        "completed" -> tr("执行结束")
        "stopped" -> tr("已停止")
        "failed" -> tr("失败")
        "paused" -> tr("已暂停")
        "interrupted" -> tr("已中断")
        else -> status.ifEmpty { tr("未知状态") }
    }

@Composable
private fun Pager(page: Int, pages: Int, tr: (String) -> String, onPage: (Int) -> Unit) {
    if (pages <= 1) return
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = { onPage(page - 1) }, enabled = page > 0) { Text(tr("上一页")) }
        Text("${page + 1} / $pages")
        TextButton(onClick = { onPage(page + 1) }, enabled = page < pages - 1) { Text(tr("下一页")) }
    }
}

@Composable
internal fun NativeRunHistory(
    rows: List<PastRun>?, detail: RunDetail?, busy: Boolean,
    tr: (String) -> String, read: (String?) -> Unit,
) {
    var selected by remember { mutableStateOf<String?>(null) }
    var listPage by remember { mutableStateOf(0) }
    var detailPage by remember { mutableStateOf(-1) }
    val ordered = remember(rows) { rows.orEmpty().sortedByDescending { it.started } }
    val listPages = maxOf(1, (ordered.size + 4) / 5)
    val lp = listPage.coerceIn(0, listPages - 1)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(tr("说明：流程完成仅表示执行结束，不代表实际任务成功。"), style = MaterialTheme.typography.bodySmall)
        val current = selected
        if (current == null) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(tr("历史记录"), fontWeight = FontWeight.SemiBold)
                TextButton(onClick = { read(null) }, enabled = !busy) { Text(if (busy) tr("刷新中…") else tr("刷新")) }
            }
            when {
                rows == null -> Text(tr(if (busy) "加载中…" else "操作失败，请重试"))
                ordered.isEmpty() -> Text(tr("暂无历史记录"))
                else -> {
                    ordered.drop(lp * 5).take(5).forEach { row ->
                        Row(
                            Modifier.fillMaxWidth().clickable(enabled = !busy) { selected = row.id; detailPage = -1; read(row.id) }.padding(vertical = 4.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(row.name.ifBlank { tr("未命名任务") }, fontWeight = FontWeight.Medium)
                                Text(formatTime(row.started))
                                Text(statusLabel(row.status, tr) + " · " + tr("事件数") + " " + row.count)
                            }
                            Text(tr("查看"))
                        }
                    }
                    Pager(lp, listPages, tr) { listPage = it }
                }
            }
        } else {
            androidx.activity.compose.BackHandler { selected = null; detailPage = -1 }
            val shown = detail?.takeIf { it.id == current }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(tr("运行详情"), fontWeight = FontWeight.SemiBold)
                TextButton(onClick = { selected = null; detailPage = -1 }) { Text(tr("返回")) }
            }
            if (shown == null) Text(if (busy) tr("正在读取详情…") else tr("详情不可用")) else {
                val lines = remember(shown.id, shown.events) { shown.events.sortedBy { it.at } }
                val pages = maxOf(1, (lines.size + 7) / 8)
                val page = if (detailPage < 0) pages - 1 else detailPage.coerceIn(0, pages - 1)
                if (shown.truncated) Text(tr("事件已截断，仅展示部分记录"))
                Text(tr("失败现场") + " · " + shown.failures)
                if (lines.isEmpty()) Text(tr("暂无事件")) else {
                    lines.drop(page * 8).take(8).forEach { line ->
                        Text(formatTime(line.at) + " · " + line.node.ifBlank { tr("未知节点") } + " · " + statusLabel(line.status, tr))
                    }
                }
                Pager(page, pages, tr) { detailPage = it }
            }
        }
    }
}
