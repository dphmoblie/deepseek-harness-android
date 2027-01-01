package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.accessibility.*
import io.deepseekharness.mobile.virtualscreen.WorkflowOcrTarget
import java.util.UUID

private const val MAX_COORD = 16384
private const val MAIN_SURFACE = "main_screen"
private const val VIRTUAL_SURFACE = "virtual_screen"

private val ALL_WORKFLOW_ACTIONS = listOf(
    "tap" to "点击",
    "long_press" to "长按",
    "swipe" to "滑动",
    "set_text" to "输入文字",
    "back" to "返回",
    "wait" to "等待",
    "launch" to "启动应用",
    "ocr_assert" to "文字校验",
    "do_nothing" to "仅匹配",
    "stop_task" to "结束流程",
)

private val ALL_LOCATE_MODES = listOf(
    "ocr_first" to "文字优先",
    "a11y_first" to "无障碍优先",
    "ocr_only" to "仅文字 OCR",
    "a11y_only" to "仅无障碍",
    "coordinate" to "坐标",
    "template_first" to "模板优先",
    "template_only" to "仅模板图",
    "template_and_ocr" to "模板+文字",
)

private val MATCH_MODES = listOf("contains" to "包含", "exact" to "精确", "regex" to "正则")
private val FAILURE_POLICIES = listOf("stop" to "停止流程", "skip" to "跳过本步", "pause" to "暂停等待")
private val SWIPE_DIRS = listOf("up" to "上滑", "down" to "下滑", "left" to "左滑", "right" to "右滑")
private val AI_MODES = listOf("off" to "关闭", "manual" to "手动接管", "auto" to "自动接管")

private fun numberIn(text: String, min: Int, max: Int): Int? =
    text.trim().toIntOrNull()?.takeIf { it in min..max }

private fun doubleIn(text: String, min: Double, max: Double): Double? =
    text.trim().toDoubleOrNull()?.takeIf { it.isFinite() && it in min..max }

private fun List<WorkflowStep>.editAt(index: Int, edit: (WorkflowStep) -> WorkflowStep) =
    mapIndexed { i, step -> if (i == index) edit(step) else step }

@Composable
private fun PillSelectRow(
    options: List<Pair<String, String>>,
    selected: String,
    enabled: Boolean,
    tr: (String) -> String,
    onSelect: (String) -> Unit,
) {
    val palette = LocalDshPalette.current
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        options.forEach { (key, label) ->
            val active = key == selected
            val shape = RoundedCornerShape(999.dp)
            Surface(
                modifier = Modifier
                    .clip(shape)
                    .clickable(enabled = enabled) { onSelect(key) },
                shape = shape,
                color = if (active) palette.accentSoft else palette.surfaceSunken,
                border = BorderStroke(1.dp, if (active) palette.accent else palette.line),
            ) {
                Text(
                    tr(label),
                    modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp),
                    color = if (active) palette.accent else palette.cardInk,
                    fontSize = 12.sp,
                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
internal fun NativeWorkflowEditor(
    draft: WorkflowDraft,
    revise: (String?) -> Unit,
    busy: Boolean,
    tr: (String) -> String,
    save: (AutomationWorkflow) -> Unit,
    close: () -> Unit,
    onResolvePatch: ((String, String, String) -> Unit)? = null,
    onRevertPatch: ((String, String) -> Unit)? = null,
) {
    val palette = LocalDshPalette.current
    val original = draft.original
    val creating = draft.creating

    var name by draft.name
    var packageName by draft.packageName
    var componentName by draft.componentName
    var description by draft.description
    var enabled by draft.enabled
    var surface by draft.surface
    var autoLoadOnStart by draft.autoLoadOnStart
    var isHoming by draft.isHoming
    var isWatchdog by draft.isWatchdog
    var harnessCallable by draft.harnessCallable
    var aiRecoveryMode by draft.aiRecoveryMode
    var aiMaxSteps by draft.aiMaxSteps
    var aiSavePatch by draft.aiSavePatch
    var screenWidth by draft.screenWidth
    var screenHeight by draft.screenHeight
    var steps by draft.steps
    var selected by draft.selected

    var activeTab by remember(draft) { mutableStateOf("steps") }
    var confirmClose by remember(draft) { mutableStateOf(false) }
    var pendingRevOp by remember(draft) { mutableStateOf<String?>(null) }

    val safeSelected = selected.coerceIn(0, (steps.size - 1).coerceAtLeast(0))
    val current = steps.getOrNull(safeSelected)
    val currentId = current?.id

    // 每步临时文本输入态（切换步骤时同步刷新）
    var waitText by remember(draft, currentId) { mutableStateOf(current?.waitBeforeMs?.toString() ?: "0") }
    var timeoutText by remember(draft, currentId) { mutableStateOf(current?.timeoutMs?.toString() ?: "8000") }
    var settleText by remember(draft, currentId) { mutableStateOf(current?.settleAfterMs?.toString() ?: "500") }
    var freezeText by remember(draft, currentId) { mutableStateOf(current?.waitFreezesMs?.toString() ?: "0") }
    var retriesText by remember(draft, currentId) { mutableStateOf(current?.retries?.toString() ?: "1") }
    var maxHitsText by remember(draft, currentId) { mutableStateOf(current?.maxHits?.toString() ?: "1") }
    var xText by remember(draft, currentId) { mutableStateOf(current?.coordinates?.x?.toString().orEmpty()) }
    var yText by remember(draft, currentId) { mutableStateOf(current?.coordinates?.y?.toString().orEmpty()) }
    var endXText by remember(draft, currentId) { mutableStateOf(current?.coordinates?.endX?.toString().orEmpty()) }
    var endYText by remember(draft, currentId) { mutableStateOf(current?.coordinates?.endY?.toString().orEmpty()) }
    var durText by remember(draft, currentId) { mutableStateOf(current?.coordinates?.durationMs?.toString().orEmpty()) }
    var ocrText by remember(draft, currentId) { mutableStateOf(current?.ocrTarget?.text.orEmpty()) }
    var ocrAltsText by remember(draft, currentId) { mutableStateOf(current?.ocrTarget?.alternatives?.joinToString("\n").orEmpty()) }
    var tplThreshText by remember(draft, currentId) { mutableStateOf(current?.templateTarget?.threshold?.toString() ?: "0.82") }
    var widthText by remember(draft) { mutableStateOf(if (screenWidth > 0) screenWidth.toString() else "") }
    var heightText by remember(draft) { mutableStateOf(if (screenHeight > 0) screenHeight.toString() else "") }
    var aiStepsText by remember(draft) { mutableStateOf(aiMaxSteps.toString()) }

    val waitVal = numberIn(waitText, AutomationWorkflowLimits.MIN_WAIT_BEFORE_MS, AutomationWorkflowLimits.MAX_WAIT_BEFORE_MS)
    val timeoutVal = numberIn(timeoutText, AutomationWorkflowLimits.MIN_TIMEOUT_MS, AutomationWorkflowLimits.MAX_TIMEOUT_MS)
    val settleVal = numberIn(settleText, AutomationWorkflowLimits.MIN_SETTLE_AFTER_MS, AutomationWorkflowLimits.MAX_SETTLE_AFTER_MS)
    val freezeVal = numberIn(freezeText, 0, 5000)
    val retriesVal = numberIn(retriesText, AutomationWorkflowLimits.MIN_RETRIES, AutomationWorkflowLimits.MAX_RETRIES)
    val maxHitsVal = numberIn(maxHitsText, 1, 99)

    val canvasValid = (widthText.isBlank() && heightText.isBlank()) ||
        (numberIn(widthText, 160, 4096) != null && numberIn(heightText, 160, 4096) != null)
    val timingValid = current == null || (waitVal != null && timeoutVal != null && settleVal != null && freezeVal != null && retriesVal != null && maxHitsVal != null)
    val canSave = !busy && name.isNotBlank() && AccessibilityAutomationPolicy.validPackage(packageName.trim()) &&
        steps.isNotEmpty() && steps.none { it.title.isBlank() } &&
        steps.size <= AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW && timingValid && canvasValid
    val deleteBlocked = current != null && !draft.deletable(current.id)

    fun mutateStep(edit: (WorkflowStep) -> WorkflowStep) {
        if (safeSelected !in steps.indices) return
        steps = steps.editAt(safeSelected, edit)
    }

    fun addStep(action: String) {
        if (busy || steps.size >= AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW) return
        val label = ALL_WORKFLOW_ACTIONS.firstOrNull { it.first == action }?.second ?: action
        val mode = when (action) {
            "ocr_assert" -> "ocr_only"
            "tap", "long_press" -> "ocr_first"
            else -> "coordinate"
        }
        val coords = when (action) {
            "swipe" -> WorkflowCoordinates(direction = "up", durationMs = 300)
            "tap", "long_press" -> WorkflowCoordinates(x = 0, y = 0)
            else -> null
        }
        val ocr = if (action == "ocr_assert") WorkflowOcrTarget(text = tr("目标文字")) else null
        val textIn = if (action == "set_text") tr("示例内容") else null
        val next = WorkflowStep(
            id = UUID.randomUUID().toString(),
            title = "${tr(label)} ${steps.size + 1}",
            action = action,
            locateMode = mode,
            coordinates = coords,
            ocrTarget = ocr,
            textInput = textIn,
        )
        steps = steps + next
        selected = steps.lastIndex
    }

    fun duplicateStep() {
        val cur = current ?: return
        if (busy || steps.size >= AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW) return
        val clone = cur.copy(
            id = UUID.randomUUID().toString(),
            title = (cur.title.take(88) + " 副本").take(AutomationWorkflowLimits.MAX_TITLE_CHARS),
            nextSteps = emptyList(),
            onErrorStepId = null,
        )
        val mutable = steps.toMutableList()
        mutable.add(safeSelected + 1, clone)
        steps = mutable
        selected = safeSelected + 1
    }

    fun moveStep(delta: Int) {
        val target = safeSelected + delta
        if (busy || target !in steps.indices) return
        steps = steps.toMutableList().apply { add(target, removeAt(safeSelected)) }
        selected = target
    }

    fun deleteStep() {
        if (busy || current == null || deleteBlocked || steps.size <= 1) return
        steps = steps.filterIndexed { i, _ -> i != safeSelected }
        selected = safeSelected.coerceAtMost(steps.lastIndex).coerceAtLeast(0)
    }

    fun saveDraft() {
        if (!canSave) return
        val finalW = if (widthText.isBlank()) 0 else numberIn(widthText, 160, 4096) ?: 0
        val finalH = if (heightText.isBlank()) 0 else numberIn(heightText, 160, 4096) ?: 0
        val finalAiSteps = numberIn(aiStepsText, 1, 10) ?: aiMaxSteps
        save(
            original.copy(
                name = name.trim(),
                packageName = if (creating) packageName.trim() else original.packageName,
                componentName = componentName.trim().takeIf { it.isNotEmpty() },
                description = description.trim(),
                enabled = enabled,
                surface = surface,
                autoLoadOnStart = autoLoadOnStart,
                screenWidth = finalW,
                screenHeight = finalH,
                isHoming = isHoming,
                isWatchdog = isWatchdog,
                harnessCallable = harnessCallable,
                aiRecoveryMode = aiRecoveryMode,
                aiMaxSteps = finalAiSteps,
                aiSavePatch = aiSavePatch,
                steps = steps,
            ),
        )
    }

    androidx.activity.compose.BackHandler { if (!busy) confirmClose = true }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DshPageHeader(
            title = tr(if (creating) "新建工作流" else "编辑工作流"),
            eyebrow = "${tr("设置")} / ${tr("自动化")} / ${tr("运行控制与规则")}",
            backDescription = tr("返回"),
            onBack = { if (!busy) confirmClose = true },
        )

        val tabs = buildList {
            add("steps" to "${tr("步骤编排")} (${steps.size})")
            add("meta" to tr("基础与执行"))
            if (!creating) add("revisions" to "${tr("修订与补丁")} (${original.revision})")
        }
        DshSegmentedControl(
            options = tabs,
            selected = activeTab,
            onSelect = { activeTab = it },
        )

        when (activeTab) {
            "meta" -> DshCard {
                DshSectionHeader(
                    icon = DshIcons.Workflow,
                    title = tr("工作流基础信息"),
                    subtitle = tr("目标应用、执行屏幕、画布比例与 AI 接手兜底策略"),
                    chip = original.revision,
                    chipTone = DshChipTone.ACCENT,
                )
                DshTextField(
                    value = name,
                    onValueChange = { name = it.take(AutomationWorkflowLimits.MAX_NAME_CHARS) },
                    label = tr("名称"),
                    placeholder = tr("例如：每日签到与领取奖励"),
                    enabled = !busy,
                )
                DshTextField(
                    value = packageName,
                    onValueChange = { if (creating && it.length <= 255 && it.none(Char::isISOControl)) packageName = it },
                    label = tr("目标包名"),
                    placeholder = "com.example.app",
                    enabled = creating && !busy,
                    isError = packageName.isNotEmpty() && !AccessibilityAutomationPolicy.validPackage(packageName.trim()),
                    errorText = if (packageName.isNotEmpty() && !AccessibilityAutomationPolicy.validPackage(packageName.trim())) tr("目标应用包名无效") else null,
                )
                DshTextField(
                    value = componentName,
                    onValueChange = { if (it.length <= 512 && it.none(Char::isISOControl)) componentName = it },
                    label = tr("启动组件（可选，包名/类名）"),
                    placeholder = "com.example.app/.MainActivity",
                    enabled = !busy,
                )
                DshTextField(
                    value = description,
                    onValueChange = { description = it.take(AutomationWorkflowLimits.MAX_DESCRIPTION_CHARS) },
                    label = tr("描述"),
                    singleLine = false,
                    minHeight = 72.dp,
                    enabled = !busy,
                )

                HorizontalDivider(color = palette.line)

                Text(tr("执行面"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                DshSegmentedControl(
                    options = listOf(VIRTUAL_SURFACE to tr("目标应用副屏"), MAIN_SURFACE to tr("手机主屏")),
                    selected = surface,
                    enabled = !busy,
                    onSelect = { surface = it },
                )

                if (surface == VIRTUAL_SURFACE) {
                    Text(tr("副屏画布尺寸（留空则跟随副屏默认设置）"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        DshSecondaryButton(tr("跟随副屏"), compact = true, onClick = { widthText = ""; heightText = ""; screenWidth = 0; screenHeight = 0 })
                        DshSecondaryButton("1280×720", compact = true, onClick = { widthText = "1280"; heightText = "720"; screenWidth = 1280; screenHeight = 720 })
                        DshSecondaryButton("720×1280", compact = true, onClick = { widthText = "720"; heightText = "1280"; screenWidth = 720; screenHeight = 1280 })
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        DshTextField(
                            value = widthText,
                            onValueChange = { if (it.length <= 4 && it.all(Char::isDigit)) { widthText = it; screenWidth = it.toIntOrNull() ?: 0 } },
                            label = tr("画布宽"),
                            placeholder = "1280",
                            enabled = !busy,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            modifier = Modifier.weight(1f),
                        )
                        DshTextField(
                            value = heightText,
                            onValueChange = { if (it.length <= 4 && it.all(Char::isDigit)) { heightText = it; screenHeight = it.toIntOrNull() ?: 0 } },
                            label = tr("画布高"),
                            placeholder = "720",
                            enabled = !busy,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            modifier = Modifier.weight(1f),
                        )
                    }
                    if (!canvasValid) {
                        DshInlineAlert(tr("画布尺寸不完整"), tr("宽高需同时留空，或同时填写 160~4096 之间的整数"), isDanger = true)
                    }
                }

                DshToggleRow(tr("启用此工作流"), enabled, !busy, onCheckedChange = { enabled = it })
                DshToggleRow(tr("启动时自动拉起目标应用"), autoLoadOnStart, !busy, onCheckedChange = { autoLoadOnStart = it })
                DshToggleRow(tr("归位流（异常或队列切换后返回主页）"), isHoming, !busy, onCheckedChange = { isHoming = it })
                DshToggleRow(tr("守护流（后台检测弹窗与广告）"), isWatchdog, !busy, onCheckedChange = { isWatchdog = it })
                DshToggleRow(tr("允许 AI 助手调用与录制辅助"), harnessCallable, !busy, onCheckedChange = { harnessCallable = it })

                HorizontalDivider(color = palette.line)

                Text(tr("L4 AI 异常接手模式"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                DshSegmentedControl(
                    options = AI_MODES.map { it.first to tr(it.second) },
                    selected = aiRecoveryMode,
                    enabled = !busy,
                    onSelect = { aiRecoveryMode = it },
                )
                if (aiRecoveryMode != "off") {
                    DshTextField(
                        value = aiStepsText,
                        onValueChange = { if (it.length <= 2 && it.all(Char::isDigit)) { aiStepsText = it; it.toIntOrNull()?.let { v -> aiMaxSteps = v } } },
                        label = tr("AI 单次接手最大步数（1~10）"),
                        enabled = !busy,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    )
                    DshToggleRow(tr("接手成功后自动提议模板/文字补丁"), aiSavePatch, !busy, onCheckedChange = { aiSavePatch = it })
                }
            }

            "steps" -> {
                // 步骤条与快速切换卡片
                DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 10.dp) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(
                            "${tr("步骤列表")} · ${if (steps.isEmpty()) 0 else safeSelected + 1}/${steps.size}",
                            color = palette.cardInk,
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            DshSecondaryButton(tr("上一步"), enabled = !busy && safeSelected > 0, compact = true, onClick = { selected = safeSelected - 1 })
                            DshSecondaryButton(tr("下一步"), enabled = !busy && safeSelected < steps.lastIndex, compact = true, onClick = { selected = safeSelected + 1 })
                        }
                    }

                    Row(
                        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        steps.forEachIndexed { idx, step ->
                            val isSel = idx == safeSelected
                            val chipShape = RoundedCornerShape(10.dp)
                            Surface(
                                modifier = Modifier
                                    .clip(chipShape)
                                    .clickable(enabled = !busy) { selected = idx },
                                shape = chipShape,
                                color = when {
                                    isSel -> palette.accent
                                    !step.enabled -> palette.surfaceMuted
                                    else -> palette.surfaceSunken
                                },
                                border = BorderStroke(1.dp, if (isSel) palette.accent else palette.line),
                            ) {
                                Text(
                                    "${idx + 1}. ${step.title.take(12)}",
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                    color = if (isSel) palette.onAccent else if (!step.enabled) palette.muted else palette.cardInk,
                                    fontSize = 12.sp,
                                    fontWeight = if (isSel) FontWeight.Bold else FontWeight.Medium,
                                    maxLines = 1,
                                )
                            }
                        }
                    }

                    // 顺序与管理操作
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        DshSecondaryButton(tr("上移"), enabled = !busy && safeSelected > 0, compact = true, modifier = Modifier.weight(1f), onClick = { moveStep(-1) })
                        DshSecondaryButton(tr("下移"), enabled = !busy && safeSelected < steps.lastIndex, compact = true, modifier = Modifier.weight(1f), onClick = { moveStep(1) })
                        DshSecondaryButton(tr("复制"), icon = DshIcons.Copy, enabled = !busy && current != null && steps.size < AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW, compact = true, modifier = Modifier.weight(1f), onClick = ::duplicateStep)
                        DshDangerQuietButton(tr("删除"), enabled = !busy && current != null && !deleteBlocked && steps.size > 1, compact = true, modifier = Modifier.weight(1f), onClick = ::deleteStep)
                    }
                    if (deleteBlocked) {
                        Text(tr("存在分支引用或待处理修订，暂不能删除步骤"), color = palette.amberText, fontSize = 11.5.sp)
                    }

                    Text(tr("添加步骤"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(
                        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        ALL_WORKFLOW_ACTIONS.forEach { (act, label) ->
                            DshSecondaryButton(
                                text = "+ ${tr(label)}",
                                enabled = !busy && steps.size < AutomationWorkflowLimits.MAX_STEPS_PER_WORKFLOW,
                                compact = true,
                                onClick = { addStep(act) },
                            )
                        }
                    }
                }

                // 当前步骤详细编排卡片
                if (current == null) {
                    DshInlineAlert(tr("缺少步骤"), tr("至少保留一个步骤"), isDanger = true)
                } else {
                    DshCard {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${tr("步骤")} #${safeSelected + 1}", color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                            DshStatusChip(current.id.take(16), DshChipTone.NEUTRAL)
                        }
                        DshTextField(
                            value = current.title,
                            onValueChange = { v -> mutateStep { it.copy(title = v.take(AutomationWorkflowLimits.MAX_TITLE_CHARS)) } },
                            label = tr("步骤标题"),
                            enabled = !busy,
                        )
                        DshTextField(
                            value = current.description,
                            onValueChange = { v -> mutateStep { it.copy(description = v.take(AutomationWorkflowLimits.MAX_DESCRIPTION_CHARS)) } },
                            label = tr("备注说明（可选）"),
                            enabled = !busy,
                        )
                        DshToggleRow(
                            title = tr("启用此步骤"),
                            checked = current.enabled,
                            enabled = !busy,
                            showDivider = false,
                            onCheckedChange = { v -> mutateStep { it.copy(enabled = v) } },
                        )

                        Text(tr("执行动作"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        PillSelectRow(ALL_WORKFLOW_ACTIONS, current.action, !busy, tr) { newAction ->
                            mutateStep { s ->
                                s.copy(
                                    action = newAction,
                                    coordinates = if (newAction == "swipe" && s.coordinates == null) WorkflowCoordinates(direction = "up", durationMs = 300) else s.coordinates,
                                    textInput = if (newAction == "set_text" && s.textInput.isNullOrEmpty()) tr("示例内容") else s.textInput,
                                    ocrTarget = if (newAction == "ocr_assert" && s.ocrTarget == null) WorkflowOcrTarget(text = tr("目标文字")) else s.ocrTarget,
                                )
                            }
                        }

                        Text(tr("定位模式"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        PillSelectRow(ALL_LOCATE_MODES, current.locateMode, !busy, tr) { newMode ->
                            mutateStep { s ->
                                val needOcr = newMode in setOf("ocr_first", "ocr_only", "template_and_ocr")
                                val nextOcr = if (needOcr && s.ocrTarget == null) {
                                    WorkflowOcrTarget(text = s.title.ifBlank { tr("目标文字") }, strictRegion = newMode == "template_and_ocr", regionHint = if (newMode == "template_and_ocr") listOf(0.0, 0.0, 1.0, 1.0) else null)
                                } else if (newMode == "template_and_ocr" && s.ocrTarget != null) {
                                    s.ocrTarget.copy(strictRegion = true, regionHint = s.ocrTarget.regionHint ?: listOf(0.0, 0.0, 1.0, 1.0))
                                } else s.ocrTarget
                                val nextSel = if (newMode in setOf("a11y_first", "a11y_only") && s.selector == null) {
                                    WorkflowNodeSelector(textContains = s.title.ifBlank { tr("目标") })
                                } else s.selector
                                s.copy(locateMode = newMode, ocrTarget = nextOcr, selector = nextSel)
                            }
                        }

                        // OCR 文字目标区
                        if (current.locateMode in setOf("ocr_first", "ocr_only", "template_and_ocr") || current.action == "ocr_assert" || current.ocrTarget != null) {
                            HorizontalDivider(color = palette.line)
                            Text(tr("OCR 文字识别目标"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            DshTextField(
                                value = ocrText,
                                onValueChange = { raw ->
                                    val clean = raw.take(AutomationWorkflowLimits.MAX_OCR_TEXT_CHARS)
                                    ocrText = clean
                                    mutateStep { s ->
                                        if (clean.isBlank()) s.copy(ocrTarget = null)
                                        else s.copy(ocrTarget = (s.ocrTarget ?: WorkflowOcrTarget(clean)).copy(text = clean))
                                    }
                                },
                                label = tr("目标文字"),
                                placeholder = tr("输入画面中要识别的文字"),
                                enabled = !busy,
                            )
                            current.ocrTarget?.let { target ->
                                DshSegmentedControl(
                                    options = MATCH_MODES.map { it.first to tr(it.second) },
                                    selected = target.matchMode,
                                    enabled = !busy,
                                    onSelect = { m -> mutateStep { s -> s.copy(ocrTarget = s.ocrTarget?.copy(matchMode = m)) } },
                                )
                                DshTextField(
                                    value = ocrAltsText,
                                    onValueChange = { raw ->
                                        ocrAltsText = raw
                                        val alts = raw.lines().map { it.trim() }.filter { it.isNotEmpty() }.take(AutomationWorkflowLimits.MAX_OCR_ALTERNATIVES)
                                        mutateStep { s -> s.copy(ocrTarget = s.ocrTarget?.copy(alternatives = alts)) }
                                    },
                                    label = tr("候选同义文字（每行一个，可选）"),
                                    singleLine = false,
                                    minHeight = 60.dp,
                                    enabled = !busy,
                                )
                                DshToggleRow(
                                    title = tr("仅在限定区域内匹配（strictRegion）"),
                                    checked = target.strictRegion,
                                    enabled = !busy,
                                    showDivider = false,
                                    onCheckedChange = { on ->
                                        mutateStep { s ->
                                            s.copy(
                                                ocrTarget = s.ocrTarget?.copy(
                                                    strictRegion = on,
                                                    regionHint = if (on) (s.ocrTarget.regionHint ?: listOf(0.0, 0.0, 1.0, 1.0)) else s.ocrTarget.regionHint,
                                                ),
                                            )
                                        }
                                    },
                                )
                            }
                        }

                        // 模板图像定位区
                        current.templateTarget?.let { tpl ->
                            HorizontalDivider(color = palette.line)
                            Text(tr("图像模板匹配"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                tpl.templates.forEach { nameItem ->
                                    DshStatusChip(nameItem, DshChipTone.ACCENT)
                                }
                            }
                            DshTextField(
                                value = tplThreshText,
                                onValueChange = { raw ->
                                    tplThreshText = raw
                                    doubleIn(raw, 0.5, 0.99)?.let { th ->
                                        mutateStep { s -> s.copy(templateTarget = s.templateTarget?.copy(threshold = th)) }
                                    }
                                },
                                label = tr("匹配阈值（0.50~0.99）"),
                                enabled = !busy,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            )
                            DshToggleRow(
                                title = tr("启用绿幕遮罩（greenMask）"),
                                checked = tpl.greenMask,
                                enabled = !busy,
                                showDivider = false,
                                onCheckedChange = { on -> mutateStep { s -> s.copy(templateTarget = s.templateTarget?.copy(greenMask = on)) } },
                            )
                        }

                        // 无障碍选择器区
                        if (current.locateMode in setOf("a11y_first", "a11y_only") || current.selector != null) {
                            HorizontalDivider(color = palette.line)
                            Text(tr("无障碍节点选择器"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            val sel = current.selector ?: WorkflowNodeSelector()
                            DshTextField(
                                value = sel.textContains.orEmpty(),
                                onValueChange = { v ->
                                    mutateStep { s ->
                                        val next = (s.selector ?: WorkflowNodeSelector()).copy(textContains = v.takeIf { it.isNotBlank() })
                                        s.copy(selector = next.takeIf { listOf(it.viewId, it.text, it.textContains, it.desc, it.className).any { f -> !f.isNullOrBlank() } })
                                    }
                                },
                                label = tr("节点包含文字"),
                                enabled = !busy,
                            )
                            DshTextField(
                                value = sel.viewId.orEmpty(),
                                onValueChange = { v ->
                                    mutateStep { s ->
                                        val next = (s.selector ?: WorkflowNodeSelector()).copy(viewId = v.takeIf { it.isNotBlank() })
                                        s.copy(selector = next.takeIf { listOf(it.viewId, it.text, it.textContains, it.desc, it.className).any { f -> !f.isNullOrBlank() } })
                                    }
                                },
                                label = tr("节点 View ID（可选）"),
                                enabled = !busy,
                            )
                        }

                        // 输入文字动作区
                        if (current.action == "set_text") {
                            HorizontalDivider(color = palette.line)
                            DshTextField(
                                value = current.textInput.orEmpty(),
                                onValueChange = { v -> mutateStep { it.copy(textInput = v.take(AutomationWorkflowLimits.MAX_TEXT_INPUT_CHARS)) } },
                                label = tr("要输入的文本"),
                                enabled = !busy,
                            )
                            DshToggleRow(
                                title = tr("输入后自动提交回车"),
                                checked = current.submitInput,
                                enabled = !busy,
                                showDivider = false,
                                onCheckedChange = { on -> mutateStep { it.copy(submitInput = on) } },
                            )
                        }

                        // 坐标与滑动参数区
                        if (current.action in setOf("tap", "long_press", "swipe") || current.locateMode == "coordinate") {
                            HorizontalDivider(color = palette.line)
                            Text(tr("坐标与手势"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            if (current.action == "swipe") {
                                PillSelectRow(SWIPE_DIRS, current.coordinates?.direction.orEmpty(), !busy, tr) { dir ->
                                    mutateStep { s ->
                                        s.copy(coordinates = (s.coordinates ?: WorkflowCoordinates()).copy(direction = dir, durationMs = s.coordinates?.durationMs ?: 300))
                                    }
                                }
                            }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                DshTextField(
                                    value = xText,
                                    onValueChange = { raw ->
                                        if (raw.length <= 6 && raw.all(Char::isDigit)) {
                                            xText = raw
                                            val x = numberIn(raw, 0, MAX_COORD)
                                            val y = numberIn(yText, 0, MAX_COORD)
                                            if (x != null && y != null) mutateStep { s -> s.copy(coordinates = (s.coordinates ?: WorkflowCoordinates()).copy(x = x, y = y)) }
                                        }
                                    },
                                    label = tr("X 坐标"),
                                    enabled = !busy,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                    modifier = Modifier.weight(1f),
                                )
                                DshTextField(
                                    value = yText,
                                    onValueChange = { raw ->
                                        if (raw.length <= 6 && raw.all(Char::isDigit)) {
                                            yText = raw
                                            val x = numberIn(xText, 0, MAX_COORD)
                                            val y = numberIn(raw, 0, MAX_COORD)
                                            if (x != null && y != null) mutateStep { s -> s.copy(coordinates = (s.coordinates ?: WorkflowCoordinates()).copy(x = x, y = y)) }
                                        }
                                    },
                                    label = tr("Y 坐标"),
                                    enabled = !busy,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                    modifier = Modifier.weight(1f),
                                )
                            }
                            if (current.action == "swipe") {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    DshTextField(
                                        value = endXText,
                                        onValueChange = { raw ->
                                            if (raw.length <= 6 && raw.all(Char::isDigit)) {
                                                endXText = raw
                                                val ex = numberIn(raw, 0, MAX_COORD)
                                                val ey = numberIn(endYText, 0, MAX_COORD)
                                                if (ex != null && ey != null) mutateStep { s -> s.copy(coordinates = (s.coordinates ?: WorkflowCoordinates()).copy(endX = ex, endY = ey)) }
                                            }
                                        },
                                        label = tr("终点 X"),
                                        enabled = !busy,
                                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                        modifier = Modifier.weight(1f),
                                    )
                                    DshTextField(
                                        value = endYText,
                                        onValueChange = { raw ->
                                            if (raw.length <= 6 && raw.all(Char::isDigit)) {
                                                endYText = raw
                                                val ex = numberIn(endXText, 0, MAX_COORD)
                                                val ey = numberIn(raw, 0, MAX_COORD)
                                                if (ex != null && ey != null) mutateStep { s -> s.copy(coordinates = (s.coordinates ?: WorkflowCoordinates()).copy(endX = ex, endY = ey)) }
                                            }
                                        },
                                        label = tr("终点 Y"),
                                        enabled = !busy,
                                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                            }
                            if (current.action in setOf("swipe", "long_press")) {
                                DshTextField(
                                    value = durText,
                                    onValueChange = { raw ->
                                        if (raw.length <= 6 && raw.all(Char::isDigit)) {
                                            durText = raw
                                            numberIn(raw, AutomationWorkflowLimits.MIN_DURATION_MS, AutomationWorkflowLimits.MAX_DURATION_MS)?.let { d ->
                                                mutateStep { s -> s.copy(coordinates = (s.coordinates ?: WorkflowCoordinates()).copy(durationMs = d)) }
                                            }
                                        }
                                    },
                                    label = tr("持续时长（毫秒，50~10000）"),
                                    enabled = !busy,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                )
                            }
                        }

                        // 时序、重试与失败策略
                        HorizontalDivider(color = palette.line)
                        Text(tr("时序与容错"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            DshTextField(
                                value = waitText,
                                onValueChange = { raw ->
                                    if (raw.length <= 6 && raw.all(Char::isDigit)) {
                                        waitText = raw
                                        numberIn(raw, AutomationWorkflowLimits.MIN_WAIT_BEFORE_MS, AutomationWorkflowLimits.MAX_WAIT_BEFORE_MS)?.let { v ->
                                            mutateStep { it.copy(waitBeforeMs = v) }
                                        }
                                    }
                                },
                                label = tr("执行前等待(ms)"),
                                isError = waitVal == null,
                                enabled = !busy,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.weight(1f),
                            )
                            DshTextField(
                                value = timeoutText,
                                onValueChange = { raw ->
                                    if (raw.length <= 6 && raw.all(Char::isDigit)) {
                                        timeoutText = raw
                                        numberIn(raw, AutomationWorkflowLimits.MIN_TIMEOUT_MS, AutomationWorkflowLimits.MAX_TIMEOUT_MS)?.let { v ->
                                            mutateStep { it.copy(timeoutMs = v) }
                                        }
                                    }
                                },
                                label = tr("超时(ms)"),
                                isError = timeoutVal == null,
                                enabled = !busy,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.weight(1f),
                            )
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            DshTextField(
                                value = settleText,
                                onValueChange = { raw ->
                                    if (raw.length <= 6 && raw.all(Char::isDigit)) {
                                        settleText = raw
                                        numberIn(raw, AutomationWorkflowLimits.MIN_SETTLE_AFTER_MS, AutomationWorkflowLimits.MAX_SETTLE_AFTER_MS)?.let { v ->
                                            mutateStep { it.copy(settleAfterMs = v) }
                                        }
                                    }
                                },
                                label = tr("动作后等待(ms)"),
                                isError = settleVal == null,
                                enabled = !busy,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.weight(1f),
                            )
                            DshTextField(
                                value = freezeText,
                                onValueChange = { raw ->
                                    if (raw.length <= 5 && raw.all(Char::isDigit)) {
                                        freezeText = raw
                                        numberIn(raw, 0, 5000)?.let { v -> mutateStep { it.copy(waitFreezesMs = v) } }
                                    }
                                },
                                label = tr("画面静止等待(ms)"),
                                isError = freezeVal == null,
                                enabled = !busy,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.weight(1f),
                            )
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            DshTextField(
                                value = retriesText,
                                onValueChange = { raw ->
                                    if (raw.length <= 2 && raw.all(Char::isDigit)) {
                                        retriesText = raw
                                        numberIn(raw, AutomationWorkflowLimits.MIN_RETRIES, AutomationWorkflowLimits.MAX_RETRIES)?.let { v ->
                                            mutateStep { it.copy(retries = v) }
                                        }
                                    }
                                },
                                label = tr("重试次数(0~5)"),
                                isError = retriesVal == null,
                                enabled = !busy,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.weight(1f),
                            )
                            DshTextField(
                                value = maxHitsText,
                                onValueChange = { raw ->
                                    if (raw.length <= 2 && raw.all(Char::isDigit)) {
                                        maxHitsText = raw
                                        numberIn(raw, 1, 99)?.let { v -> mutateStep { it.copy(maxHits = v) } }
                                    }
                                },
                                label = tr("最大命中次数(1~99)"),
                                isError = maxHitsVal == null,
                                enabled = !busy,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.weight(1f),
                            )
                        }
                        if (!timingValid) {
                            DshInlineAlert(tr("时序参数超范围"), tr("请检查等待、超时、重试或命中次数取值"), isDanger = true)
                        }

                        Text(tr("失败处理策略"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        DshSegmentedControl(
                            options = FAILURE_POLICIES.map { it.first to tr(it.second) },
                            selected = current.onFailure,
                            enabled = !busy,
                            onSelect = { p -> mutateStep { it.copy(onFailure = p) } },
                        )
                        DshToggleRow(
                            title = tr("可选步骤（未命中不视为失败）"),
                            checked = current.optional,
                            enabled = !busy,
                            showDivider = false,
                            onCheckedChange = { on -> mutateStep { it.copy(optional = on) } },
                        )
                        DshTextField(
                            value = current.expectOcrText.orEmpty(),
                            onValueChange = { raw -> mutateStep { it.copy(expectOcrText = raw.take(AutomationWorkflowLimits.MAX_OCR_TEXT_CHARS).takeIf { t -> t.isNotBlank() }) } },
                            label = tr("执行后预期文字（可选校验）"),
                            enabled = !busy,
                        )

                        // 分支图（nextSteps & onErrorStepId）
                        if (steps.size > 1) {
                            HorizontalDivider(color = palette.line)
                            Text(tr("分支跳转（nextSteps）"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            if (current.nextSteps.isNotEmpty()) {
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    current.nextSteps.forEach { edge ->
                                        val targetTitle = steps.firstOrNull { it.id == edge.stepId }?.title ?: edge.stepId.take(8)
                                        Surface(
                                            modifier = Modifier.fillMaxWidth(),
                                            shape = RoundedCornerShape(10.dp),
                                            color = palette.surfaceSunken,
                                            border = BorderStroke(1.dp, palette.line),
                                        ) {
                                            Row(
                                                Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 7.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            ) {
                                                Text(
                                                    "→ $targetTitle",
                                                    color = palette.cardInk,
                                                    fontSize = 12.5.sp,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                    modifier = Modifier.weight(1f),
                                                )
                                                DshSecondaryButton(
                                                    text = tr(if (edge.jumpBack) "完成后返回" else "顺序跳转"),
                                                    compact = true,
                                                    onClick = {
                                                        mutateStep { s ->
                                                            s.copy(nextSteps = s.nextSteps.map { e -> if (e.stepId == edge.stepId) e.copy(jumpBack = !e.jumpBack) else e })
                                                        }
                                                    },
                                                )
                                                DshDangerQuietButton(
                                                    text = tr("移除"),
                                                    compact = true,
                                                    onClick = {
                                                        mutateStep { s -> s.copy(nextSteps = s.nextSteps.filterNot { it.stepId == edge.stepId }) }
                                                    },
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                            val addableTargets = steps.filter { it.id != current.id && current.nextSteps.none { e -> e.stepId == it.id } }
                            if (addableTargets.isNotEmpty()) {
                                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    addableTargets.forEachIndexed { _, candidate ->
                                        DshSecondaryButton(
                                            text = "+ ${candidate.title.take(12)}",
                                            compact = true,
                                            onClick = {
                                                mutateStep { s -> s.copy(nextSteps = s.nextSteps + WorkflowNextEdge(candidate.id, jumpBack = false)) }
                                            },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            "revisions" -> if (!creating) {
                DshCard {
                    DshSectionHeader(
                        icon = DshIcons.History,
                        title = tr("修订历史与 AI 候选补丁"),
                        subtitle = "${tr("当前版本")}：${original.revision}",
                        chip = "${draft.revisionItems.size.coerceAtLeast(draft.revisions.size)} ${tr("个版本")}",
                        chipTone = DshChipTone.ACCENT,
                    )

                    if (original.pendingPatches.isNotEmpty()) {
                        Text(tr("待审核 AI 补丁"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                        original.pendingPatches.forEach { patch ->
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp),
                                color = palette.amberSoft,
                                border = BorderStroke(1.dp, palette.amberLine),
                            ) {
                                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text(patch.summary.ifBlank { patch.patchId }, color = palette.amberText, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                    patch.candidateOcrText?.let { Text("${tr("候选文字")}：$it", color = palette.cardInk, fontSize = 12.sp) }
                                    if (onResolvePatch != null) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            DshPrimaryButton(tr("合并补丁"), enabled = !busy, compact = true, fullWidth = false, glow = false, onClick = { onResolvePatch(original.id, patch.patchId, "merge") })
                                            DshDangerQuietButton(tr("忽略"), enabled = !busy, compact = true, onClick = { onResolvePatch(original.id, patch.patchId, "discard") })
                                        }
                                    }
                                }
                            }
                        }
                        HorizontalDivider(color = palette.line)
                    }

                    val revList = draft.revisionItems
                    if (revList.isNotEmpty()) {
                        revList.forEach { item ->
                            val isCurrent = item.revision == original.revision
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp),
                                color = palette.surfaceSunken,
                                border = BorderStroke(1.dp, if (isCurrent) palette.accent else palette.line),
                            ) {
                                Row(
                                    Modifier.fillMaxWidth().padding(11.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                            DshStatusChip(item.revision, if (isCurrent) DshChipTone.ACCENT else DshChipTone.NEUTRAL)
                                            DshStatusChip(item.author, if (item.author == "ai_patch") DshChipTone.AMBER else DshChipTone.NEUTRAL)
                                        }
                                        Text(item.summary.ifBlank { tr("保存修订") }, color = palette.cardInk, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                                        Text(formatHistoryTime(item.createdAtMs), color = palette.cardMuted, fontSize = 11.sp)
                                    }
                                    if (!isCurrent) {
                                        DshSecondaryButton(tr("回退"), enabled = !busy, compact = true, onClick = { pendingRevOp = item.revision })
                                    }
                                    if (item.author == "ai_patch" && onRevertPatch != null) {
                                        DshDangerQuietButton(tr("撤回补丁"), enabled = !busy, compact = true, onClick = { onRevertPatch(original.id, item.revision) })
                                    }
                                }
                            }
                        }
                    } else {
                        draft.revisions.filter { it != original.revision }.forEach { rev ->
                            DshSecondaryButton("${tr("回退到")} $rev", enabled = !busy, fullWidth = true, onClick = { pendingRevOp = rev })
                        }
                    }

                    HorizontalDivider(color = palette.line)
                    DshDangerQuietButton(
                        text = tr("删除工作流"),
                        icon = DshIcons.Clean,
                        enabled = !busy,
                        fullWidth = true,
                        onClick = { pendingRevOp = "delete" },
                    )
                }
            }
        }

        // 底部保存操作栏
        DshCard(contentPadding = PaddingValues(14.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                DshSecondaryButton(tr("关闭"), enabled = !busy, modifier = Modifier.weight(1f), onClick = { confirmClose = true })
                DshPrimaryButton(
                    text = tr("保存"),
                    icon = DshIcons.Save,
                    enabled = canSave,
                    glow = false,
                    modifier = Modifier.weight(1.4f),
                    onClick = ::saveDraft,
                )
            }
        }
    }

    pendingRevOp?.let { op ->
        val isDelete = op == "delete"
        AlertDialog(
            onDismissRequest = { pendingRevOp = null },
            containerColor = palette.surface,
            titleContentColor = palette.ink,
            textContentColor = palette.muted,
            title = { Text(if (isDelete) tr("删除工作流") else "${tr("回退到")} $op", fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    original.name + "\n" + tr(
                        if (isDelete) "此操作同时删除修订记录，不可撤销。" else "回退将放弃未保存的修改，并生成新修订。",
                    ),
                )
            },
            confirmButton = {
                if (isDelete) {
                    DshDangerQuietButton(tr("确认"), enabled = !busy, compact = true, onClick = { pendingRevOp = null; revise(null) })
                } else {
                    DshPrimaryButton(tr("确认"), enabled = !busy, compact = true, fullWidth = false, glow = false, onClick = { pendingRevOp = null; revise(op) })
                }
            },
            dismissButton = { DshSecondaryButton(tr("取消"), compact = true, onClick = { pendingRevOp = null }) },
        )
    }

    if (confirmClose) {
        AlertDialog(
            onDismissRequest = { confirmClose = false },
            containerColor = palette.surface,
            titleContentColor = palette.ink,
            textContentColor = palette.muted,
            title = { Text(tr("放弃修改"), fontWeight = FontWeight.Bold) },
            text = { Text(tr("关闭后未保存的修改将丢失，确定放弃吗？")) },
            confirmButton = {
                DshDangerQuietButton(tr("放弃"), compact = true, onClick = { confirmClose = false; close() })
            },
            dismissButton = {
                DshSecondaryButton(tr("继续编辑"), compact = true, onClick = { confirmClose = false })
            },
        )
    }
}
