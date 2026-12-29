package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

// 配置包管理：仅手动入口，不自动执行，不读写文件
@Composable
internal fun NativeMaaPanel(
    items: List<MaaPackageItem>?, selected: MaaSelection?, progress: MaaProgress?,
    busy: Boolean, canRun: Boolean, tr: (String) -> String, pick: () -> Unit,
    action: (String, String, String?) -> Unit,
) {
    var deleteItem by remember { mutableStateOf<MaaPackageItem?>(null) }
    var startTask by remember(selected) { mutableStateOf<String?>(null) }
    var page by remember(selected?.id) { mutableIntStateOf(0) }
    var draft by remember(selected?.id, selected?.target) { mutableStateOf(selected?.target.orEmpty()) }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { action("list", "", null) }, enabled = !busy) { Text(tr("刷新")) }
            OutlinedButton(onClick = pick, enabled = !busy) { Text(tr("选择 ZIP")) }
        }
        Text(tr("仅支持手动操作，不自动执行任何任务"))
        Text(tr("配置包"))
        when {
            items == null -> Text(tr("正在加载配置包"))
            items.isEmpty() -> Text(tr("暂无配置包"))
            else -> items.forEach { item ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(item.title.ifBlank { item.id })
                        Text(tr("版本：") + item.version + "  " + tr("任务数：") + item.count)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { action("detail", item.id, null) }, enabled = !busy) {
                                Text(tr("详情"))
                            }
                            TextButton(onClick = { deleteItem = item }, enabled = !busy && progress?.active != true) { Text(tr("删除")) }
                        }
                    }
                }
            }
        }
        HorizontalDivider()
        Text(tr("目标与任务"))
        if (selected == null) {
            Text(tr("请先选择配置包"))
        } else {
            OutlinedTextField(
                value = draft, onValueChange = { if (it.length <= 255 && it.none(Char::isISOControl)) draft = it },
                label = { Text(tr("目标应用包名")) }, singleLine = true,
                enabled = !busy, modifier = Modifier.fillMaxWidth(),
            )
            Row(
                Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Button(
                    onClick = { action("target", selected.id, draft.trim()) },
                    enabled = !busy && progress?.active != true && draft.isNotBlank() && draft != selected.target,
                ) { Text(tr("保存目标")) }
                Text(
                    if (selected.target.isBlank()) tr("目标未保存") else tr("已保存：") + selected.target,
                    modifier = Modifier.weight(1f),
                )
            }
            TaskList(selected, page, { page = it }, busy, canRun && draft == selected.target, progress, tr) { startTask = it }
        }
        HorizontalDivider()
        Text(tr("运行状态"))
        if (progress == null) {
            Text(tr("暂无运行状态"))
        } else {
            val label = when (progress.status) {
                "running" -> "运行中"; "paused" -> "已暂停"; "waiting_ai" -> "等待 AI"; "stopping" -> "正在停止"
                "completed" -> "执行结束"; "failed" -> "执行失败"; "cancelled" -> "已取消"; else -> "空闲"
            }
            Text(tr(label))
            Text(tr("执行结束并不代表实际任务成功。"))
            Text(tr("当前任务：") + progress.task.ifBlank { tr("无") })
            Text(tr("当前步骤：") + progress.step.ifBlank { tr("无") })
            val pid = progress.id.orEmpty()
            if (progress.active && pid.isNotBlank()) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { action("pause", pid, null) }, enabled = !busy && progress.status == "running") { Text(tr("暂停")) }
                    OutlinedButton(onClick = { action("resume", pid, null) }, enabled = !busy && canRun && progress.status == "paused") { Text(tr("继续")) }
                    OutlinedButton(onClick = { action("stop", pid, null) }, enabled = !busy) { Text(tr("停止")) }
                }
            }
        }
    }

    deleteItem?.let { item ->
        AlertDialog(
            onDismissRequest = { deleteItem = null },
            title = { Text(tr("确认删除配置包")) },
            text = { Text(tr("删除后不可恢复：") + item.title.ifBlank { item.id }) },
            confirmButton = {
                TextButton(onClick = { action("delete", item.id, null); deleteItem = null }, enabled = !busy && progress?.active != true) { Text(tr("删除")) }
            },
            dismissButton = { TextButton(onClick = { deleteItem = null }) { Text(tr("取消")) } },
        )
    }
    val pending = startTask
    if (pending != null && selected != null) {
        val canConfirm = canRun && draft == selected.target && pending in selected.tasks && !busy && progress?.active != true && selected.target.isNotBlank()
        AlertDialog(
            onDismissRequest = { startTask = null },
            title = { Text(tr("确认手动执行任务")) },
            text = { Text(tr("任务：") + pending + "\n" + tr("目标应用：") + selected.target) },
            confirmButton = {
                TextButton(onClick = { action("start", selected.id, pending); startTask = null }, enabled = canConfirm) {
                    Text(tr("确认执行"))
                }
            },
            dismissButton = { TextButton(onClick = { startTask = null }) { Text(tr("取消")) } },
        )
    }
}

@Composable
private fun TaskList(
    selected: MaaSelection, page: Int, onPage: (Int) -> Unit,
    busy: Boolean, canRun: Boolean, progress: MaaProgress?,
    tr: (String) -> String, onStart: (String) -> Unit,
) {
    val total = selected.tasks.size
    val pages = maxOf(1, (total + 4) / 5)
    val safePage = page.coerceIn(0, pages - 1)
    val canStart = canRun && !busy && progress?.active != true && selected.target.isNotBlank()
    Text(tr("任务列表：") + total)
    if (!canStart) {
        val reason = when {
            selected.target.isBlank() -> tr("请先保存目标应用包名")
            progress?.active == true -> tr("运行中不可启动任务")
            busy -> tr("请等待当前操作完成")
            else -> tr("当前不可执行任务")
        }
        Text(reason)
    }
    if (total == 0) Text(tr("暂无任务"))
    selected.tasks.drop(safePage * 5).take(5).forEach { task ->
        OutlinedButton(
            onClick = { onStart(task) }, enabled = canStart,
            modifier = Modifier.fillMaxWidth(),
        ) { Text(task) }
    }
    if (pages > 1) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { onPage(safePage - 1) }, enabled = safePage > 0) { Text(tr("上一页")) }
            Text(tr("页码：") + "${safePage + 1}/$pages")
            TextButton(onClick = { onPage(safePage + 1) }, enabled = safePage < pages - 1) { Text(tr("下一页")) }
        }
    }
}
