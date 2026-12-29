package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import io.deepseekharness.mobile.accessibility.*
import java.util.UUID

private const val MAX_COORD = 16384
private const val MAIN_SURFACE = "main_screen"
private const val VIRTUAL_SURFACE = "virtual_screen"
private val COORD_ACTIONS = setOf("tap", "long_press")
private fun numberIn(text: String, min: Int, max: Int): Int? =
    text.trim().toIntOrNull()?.takeIf { it in min..max }
// 仅允许编辑 coordinate 模式下的纯绝对坐标，其他定位坐标保持原样。
private fun isPureAbsolute(step: WorkflowStep): Boolean {
    val c = step.coordinates ?: return false
    return step.locateMode == "coordinate" && step.action in COORD_ACTIONS &&
        step.ocrTarget == null && step.selector == null && step.templateTarget == null &&
        step.targetOffset == null && c.x != null && c.y != null &&
        c.normX == null && c.normY == null && c.normEndX == null && c.normEndY == null &&
        c.endX == null && c.endY == null && c.direction == null
}
private fun List<WorkflowStep>.editAt(index: Int, edit: (WorkflowStep) -> WorkflowStep) =
    mapIndexed { i, step -> if (i == index) edit(step) else step }
@Composable private fun RowScope.PanelButton(label: String, enabled: Boolean, onClick: () -> Unit) =
    OutlinedButton(onClick = onClick, enabled = enabled, modifier = Modifier.weight(1f)) { Text(label) }
@Composable private fun PlainField(value: String, label: String, enabled: Boolean, onChange: (String) -> Unit) =
    OutlinedTextField(value, onChange, label = { Text(label) }, enabled = enabled, singleLine = true, modifier = Modifier.fillMaxWidth())
@Composable private fun NumberField(value: String, label: String, enabled: Boolean,
    modifier: Modifier = Modifier, onChange: (String) -> Unit) =
    OutlinedTextField(value, onChange, label = { Text(label) }, enabled = enabled, singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = modifier.fillMaxWidth())

@Composable
internal fun NativeWorkflowEditor(
    draft: WorkflowDraft,
    revise: (String?) -> Unit,
    busy: Boolean,
    tr: (String) -> String,
    save: (AutomationWorkflow) -> Unit,
    close: () -> Unit,
) {
    val original = draft.original
    val creating = draft.creating
    var name by draft.name
    var packageName by draft.packageName
    var description by draft.description
    var enabled by draft.enabled
    var surface by draft.surface
    var steps by draft.steps
    var selected by draft.selected
    var confirmClose by remember(draft) { mutableStateOf(false) }

    val current = steps.getOrNull(selected)
    val currentId = current?.id
    var waitText by remember(draft, currentId) { mutableStateOf(current?.waitBeforeMs?.toString() ?: "") }
    var xText by remember(draft, currentId) { mutableStateOf(current?.coordinates?.x?.toString() ?: "") }
    var yText by remember(draft, currentId) { mutableStateOf(current?.coordinates?.y?.toString() ?: "") }
    val editableCoords = current != null && isPureAbsolute(current)

    val waitValue = numberIn(waitText, AutomationWorkflowLimits.MIN_WAIT_BEFORE_MS, AutomationWorkflowLimits.MAX_WAIT_BEFORE_MS)
    val xValue = if (editableCoords) numberIn(xText, 0, MAX_COORD) else null
    val yValue = if (editableCoords) numberIn(yText, 0, MAX_COORD) else null
    val waitOk = current == null || waitValue != null
    val coordsOk = !editableCoords || (xValue != null && yValue != null)
    val validStep = waitOk && coordsOk
    val canSave = !busy && name.isNotBlank() && AccessibilityAutomationPolicy.validPackage(packageName) &&
        selected in steps.indices && steps.none { it.title.isBlank() } &&
        steps.size <= AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW && waitOk && coordsOk
    val deleteBlocked = current != null && !draft.deletable(current.id)

    fun addStep(action: String) {
        if (busy || !validStep || steps.size >= AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW) return
        val title = when (action) { "wait" -> tr("等待"); "back" -> tr("返回"); "tap" -> tr("点击"); else -> tr("长按") }
        steps = steps + WorkflowStep(UUID.randomUUID().toString(), title, action, locateMode = "coordinate",
            coordinates = if (action in COORD_ACTIONS) WorkflowCoordinates(x = 0, y = 0) else null)
        selected = steps.lastIndex
    }
    fun moveStep(delta: Int) {
        val target = selected + delta
        if (busy || target !in steps.indices) return
        steps = steps.toMutableList().apply { add(target, removeAt(selected)) }
        selected = target
    }
    fun deleteStep() {
        if (busy || current == null || deleteBlocked) return
        steps = steps.filterIndexed { i, _ -> i != selected }
        if (selected > steps.lastIndex) selected = steps.lastIndex.coerceAtLeast(0)
    }
    fun updateCoord(nx: String, ny: String) {
        val x = numberIn(nx, 0, MAX_COORD) ?: return
        val y = numberIn(ny, 0, MAX_COORD) ?: return
        steps = steps.editAt(selected) { it.copy(coordinates = it.coordinates?.copy(x = x, y = y)) }
    }
    fun saveDraft() {
        if (!canSave) return
        val saved = steps.editAt(selected) { s -> s.copy(
            waitBeforeMs = waitValue ?: s.waitBeforeMs,
            coordinates = if (editableCoords && xValue != null && yValue != null) s.coordinates?.copy(x = xValue, y = yValue) else s.coordinates,
        ) }
        save(original.copy(name = name, packageName = if (creating) packageName else original.packageName,
            description = description, enabled = enabled, surface = if (creating) surface else original.surface, steps = saved))
    }

    androidx.activity.compose.BackHandler { if (!busy) confirmClose = true }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(tr(if (creating) "新建工作流" else "编辑工作流"), style = MaterialTheme.typography.titleMedium)
        PlainField(name, tr("名称"), !busy) { name = it.take(AutomationWorkflowLimits.MAX_NAME_CHARS) }
        PlainField(packageName, tr("目标包名"), creating && !busy) { if (creating && it.length <= 255 && it.none(Char::isISOControl)) packageName = it }
        if (packageName.isNotEmpty() && !AccessibilityAutomationPolicy.validPackage(packageName)) {
            Text(tr("目标应用包名无效"), color = MaterialTheme.colorScheme.error)
        }
        OutlinedTextField(description, { description = it.take(AutomationWorkflowLimits.MAX_DESCRIPTION_CHARS) },
            label = { Text(tr("描述")) }, enabled = !busy, minLines = 2, maxLines = 4, modifier = Modifier.fillMaxWidth())
        Toggle(label = tr("启用"), checked = enabled, enabled = !busy, change = { enabled = it })
        if (creating) Toggle(label = tr("使用主屏（关闭为副屏）"), checked = surface == MAIN_SURFACE, enabled = !busy,
            change = { surface = if (it) MAIN_SURFACE else VIRTUAL_SURFACE })
        else Text(tr("运行屏幕") + " " + if (surface == MAIN_SURFACE) tr("主屏") else tr("副屏"))
        HorizontalDivider()
        Text(tr("步骤") + " ${if (steps.isEmpty()) 0 else selected + 1} / ${steps.size}",
            style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PanelButton(tr("上一步"), !busy && validStep && selected > 0) { selected = (selected - 1).coerceAtLeast(0) }
            PanelButton(tr("下一步"), !busy && validStep && selected < steps.lastIndex) { selected = (selected + 1).coerceAtMost(steps.lastIndex) }
        }
        if (current == null) {
            Text(tr("至少保留一个步骤"), color = MaterialTheme.colorScheme.error)
        } else {
            Text(tr("动作") + " · " + current.action + " / " + current.locateMode)
            PlainField(current.title, tr("步骤标题"), !busy) { v -> steps = steps.editAt(selected) { it.copy(title = v.take(AutomationWorkflowLimits.MAX_TITLE_CHARS)) } }
            Toggle(label = tr("启用此步骤"), checked = current.enabled, enabled = !busy,
                change = { v -> steps = steps.editAt(selected) { it.copy(enabled = v) } })
            NumberField(waitText, tr("执行前等待（毫秒）"), !busy) { raw ->
                if (raw.length > 8 || raw.any { it !in '0'..'9' }) return@NumberField
                waitText = raw
                numberIn(raw, AutomationWorkflowLimits.MIN_WAIT_BEFORE_MS, AutomationWorkflowLimits.MAX_WAIT_BEFORE_MS)
                    ?.let { v -> steps = steps.editAt(selected) { it.copy(waitBeforeMs = v) } }
            }
            if (!waitOk) Text(tr("等待时间需为 0 到 30000 的整数"), color = MaterialTheme.colorScheme.error)
            if (editableCoords) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    NumberField(xText, tr("X 坐标"), !busy, Modifier.weight(1f)) { raw -> if (raw.length <= 8 && raw.all { it in '0'..'9' }) { xText = raw; updateCoord(raw, yText) } }
                    NumberField(yText, tr("Y 坐标"), !busy, Modifier.weight(1f)) { raw -> if (raw.length <= 8 && raw.all { it in '0'..'9' }) { yText = raw; updateCoord(xText, raw) } }
                }
                if (!coordsOk) Text(tr("坐标需为 0 到 16384 的整数"), color = MaterialTheme.colorScheme.error)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PanelButton(tr("上移"), !busy && current != null && selected > 0) { moveStep(-1) }
            PanelButton(tr("下移"), !busy && current != null && selected < steps.lastIndex) { moveStep(1) }
            PanelButton(tr("删除"), !busy && current != null && !deleteBlocked) { deleteStep() }
        }
        if (deleteBlocked) Text(tr("存在分支引用或待处理修订，暂不能删除步骤"))
        HorizontalDivider()
        Text(tr("添加动作"), style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            listOf("wait" to tr("等待"), "back" to tr("返回"), "tap" to tr("点击"), "long_press" to tr("长按")).forEach { (a, l) ->
                OutlinedButton({ addStep(a) }, enabled = !busy && validStep && steps.size < AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW,
                    contentPadding = PaddingValues(horizontal = 4.dp), modifier = Modifier.weight(1f)) { Text(l) }
            }
        }
        if (steps.size >= AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW) Text(tr("最多 60 个步骤"))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PanelButton(tr("关闭"), !busy) { confirmClose = true }
            Button(onClick = { saveDraft() }, enabled = canSave, modifier = Modifier.weight(1f)) { Text(tr("保存")) }
        }
    }
    if (!creating) {
        var pending by remember(draft) { mutableStateOf<String?>(null) }
        var expanded by remember(draft) { mutableStateOf(false) }
        HorizontalDivider()
        TextButton({ expanded = !expanded }) { Text(tr("修订历史") + " · " + original.revision) }
        if (expanded) draft.revisions.filter { it != original.revision }.forEach { rev ->
            OutlinedButton({ pending = rev }, enabled = !busy) { Text(tr("回退到") + " " + rev) }
        }
        TextButton({ pending = "delete" }, enabled = !busy) { Text(tr("删除工作流"), color = MaterialTheme.colorScheme.error) }
        pending?.let { op ->
            val delete = op == "delete"
            AlertDialog(onDismissRequest = { pending = null }, title = {
                Text(if (delete) tr("删除工作流") else tr("回退到") + " " + op)
            }, text = { Text(original.name + "\n" + tr(if (delete) "此操作同时删除修订记录，不可撤销。" else "回退将放弃未保存的修改，并生成新修订。")) },
                confirmButton = { TextButton({ pending = null; revise(op.takeUnless { delete }) }, enabled = !busy) { Text(tr("确认")) } },
                dismissButton = { TextButton({ pending = null }) { Text(tr("取消")) } })
        }
    }
    if (confirmClose) AlertDialog(
        onDismissRequest = { confirmClose = false },
        title = { Text(tr("放弃修改")) },
        text = { Text(tr("关闭后未保存的修改将丢失，确定放弃吗？")) },
        confirmButton = { TextButton(onClick = { confirmClose = false; close() }) { Text(tr("放弃")) } },
        dismissButton = { TextButton(onClick = { confirmClose = false }) { Text(tr("继续编辑")) } },
    )
}
