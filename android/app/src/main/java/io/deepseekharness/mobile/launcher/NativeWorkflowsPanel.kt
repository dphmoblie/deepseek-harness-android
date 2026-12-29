package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import io.deepseekharness.mobile.accessibility.WorkflowListResult
import org.json.JSONObject

// 仅展示界面；纵向滚动由父容器统一提供。
@Composable internal fun NativeWorkflowsPanel(workflows: WorkflowListResult?, run: org.json.JSONObject?, busy: Boolean, tr: (String) -> String, onAction: (String, String?) -> Unit) {
    val all = workflows?.workflows.orEmpty()
    var query by rememberSaveable { mutableStateOf("") }
    var onlyEnabled by rememberSaveable { mutableStateOf(false) }
    var page by rememberSaveable { mutableStateOf(0) }
    var selected by remember { mutableStateOf<io.deepseekharness.mobile.accessibility.WorkflowSummary?>(null) }
    val keyword = query.trim()
    val filtered = all.filter { (!onlyEnabled || it.enabled) && (keyword.isEmpty() || it.name.contains(keyword, true) || it.packageName.contains(keyword, true)) }
    val pageSize = 5
    val pageCount = maxOf(1, (filtered.size + pageSize - 1) / pageSize)
    val currentPage = page.coerceIn(0, pageCount - 1)
    val visible = filtered.drop(currentPage * pageSize).take(pageSize)
    val runActive = run?.optBoolean("active", false) == true
    val runStatus = run?.optString("status")?.takeIf { it.isNotBlank() && it != "null" }
    val runId = run?.optString("workflowId")?.takeIf { it.isNotBlank() && it != "null" }
    val currentStep = run?.optInt("currentStepIndex", -1)?.takeIf { it >= 0 }
    val showRun = run != null && (runActive || (runStatus != null && runStatus != "idle"))

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onClick = { onAction("create", null) }, enabled = !busy && !runActive && workflows != null) { Text(tr("新建工作流")) }
        OutlinedButton(onClick = { page = 0; onAction("list", null) }, enabled = !busy) { Text(tr("刷新列表")) }

        if (showRun) {
            val runName = all.firstOrNull { it.id == runId }?.name?.takeIf { it.isNotBlank() } ?: tr("未知工作流")
            val step = latestStep(run, currentStep)
            val canAct = runId != null && !busy
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(tr("当前运行") + "：" + runName + " · " + tr("执行状态") + "：" + runStatusLabel(runStatus, tr), style = MaterialTheme.typography.titleSmall)
                    if (step != null) {
                        // 索引从 0 开始，界面按从 1 开始的自然序号展示。
                        Text(tr("最近步骤序号") + "：" + (step.first + 1) + "（" + stepStatusLabel(step.second, tr) + "）", style = MaterialTheme.typography.bodyMedium)
                    }
                    Text(tr("说明：流程完成仅表示执行结束，不代表实际任务成功。"), style = MaterialTheme.typography.bodySmall)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { runId?.let { onAction("pause", it) } }, enabled = canAct && runStatus == "running") { Text(tr("暂停")) }
                        OutlinedButton(onClick = { runId?.let { onAction("resume", it) } }, enabled = canAct && runStatus == "paused") { Text(tr("继续")) }
                        OutlinedButton(
                            onClick = { runId?.let { onAction("stop", it) } },
                            enabled = canAct && (runStatus == "running" || runStatus == "paused" || runStatus == "waiting_ai"),
                        ) { Text(tr("停止")) }
                    }
                }
            }
        }

        OutlinedTextField(value = query, onValueChange = { query = it; page = 0 }, modifier = Modifier.fillMaxWidth(), singleLine = true, label = { Text(tr("按名称或应用筛选")) })
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = onlyEnabled, onCheckedChange = { onlyEnabled = it; page = 0 })
            Text(tr("仅显示已启用"))
        }
        val corrupt = workflows?.corruptCount ?: 0
        if (corrupt > 0) Text(tr("已忽略损坏的工作流条目") + "：" + corrupt, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)

        if (workflows == null) Text(tr("正在加载工作流列表"))
        else if (all.isEmpty()) Text(tr("暂无已保存的工作流"))
        else if (filtered.isEmpty()) Text(tr("没有符合筛选条件的工作流"))
        else visible.forEach { w ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(w.name.ifBlank { tr("未命名工作流") }, style = MaterialTheme.typography.titleSmall)
                    Text(tr("步数") + "：" + w.stepCount + " · " + tr("启用情况") + "：" + (if (w.enabled) tr("已启用") else tr("已停用")))
                    Text(tr("所属应用") + "：" + w.packageName.ifBlank { tr("未知应用") })
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { selected = w }, enabled = w.enabled && !runActive && !busy) { Text(tr("启动")) }
                        OutlinedButton(onClick = { onAction("edit", w.id) }, enabled = !runActive && !busy) { Text(tr("编辑")) }
                    }
                }
            }
        }

        if (filtered.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { page = currentPage - 1 }, enabled = currentPage > 0) { Text(tr("上一页")) }
                Text(tr("页码") + "：" + (currentPage + 1) + "/" + pageCount)
                OutlinedButton(onClick = { page = currentPage + 1 }, enabled = currentPage < pageCount - 1) { Text(tr("下一页")) }
            }
        }
    }

    // 启动前二次确认，并从当前列表重新校验工作流仍然存在且已启用。
    val pending = all.singleOrNull { it == selected }
    if (selected != null) {
        AlertDialog(
            onDismissRequest = { selected = null },
            title = { Text(tr("确认启动工作流")) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text((pending?.name?.takeIf { it.isNotBlank() } ?: tr("未知工作流")) + "\n" + tr("此操作将控制设备，可能执行点击、滑动等操作，请确认设备处于安全可控状态。"))
                    if (pending == null || !pending.enabled) Text(tr("该工作流当前不可启动"), color = MaterialTheme.colorScheme.error)
                }
            },
            confirmButton = {
                TextButton(
                    onClick = { if (pending != null && pending.enabled && !runActive && !busy) { onAction("start", pending.id); selected = null } },
                    enabled = pending != null && pending.enabled && !runActive && !busy,
                ) { Text(tr("确认控制设备并启动")) }
            },
            dismissButton = { TextButton(onClick = { selected = null }) { Text(tr("取消")) } },
        )
    }
}

// 优先匹配当前步骤，否则取 steps 中最大序号作为最近步骤。
private fun latestStep(run: JSONObject?, current: Int?): Pair<Int, String>? {
    val arr = run?.optJSONArray("steps") ?: return current?.let { it to "" }
    var pick = -1; var status = ""
    for (i in 0 until arr.length()) {
        val s = arr.optJSONObject(i) ?: continue
        val idx = s.optInt("stepIndex", -1); if (idx < 0) continue
        val st = s.optString("status").takeIf { it.isNotBlank() && it != "null" } ?: ""
        if (idx == current) return idx to st
        if (idx > pick) { pick = idx; status = st }
    }
    return if (pick >= 0) pick to status else current?.let { it to "" }
}

private fun runStatusLabel(status: String?, tr: (String) -> String): String = when (status) {
    "idle" -> tr("空闲"); "running" -> tr("运行中"); "paused" -> tr("已暂停"); "stopping" -> tr("正在停止")
    "waiting_ai" -> tr("等待 AI"); "completed" -> tr("已完成"); "failed" -> tr("失败"); "cancelled" -> tr("已取消")
    else -> tr("未知状态")
}

private fun stepStatusLabel(status: String?, tr: (String) -> String): String = when (status) {
    "pending" -> tr("待执行"); "running" -> tr("执行中"); "completed", "done" -> tr("已完成")
    "failed" -> tr("失败"); "skipped" -> tr("已跳过"); "cancelled" -> tr("已取消"); "paused" -> tr("已暂停")
    "waiting_ai" -> tr("等待 AI"); else -> tr("未知状态")
}
