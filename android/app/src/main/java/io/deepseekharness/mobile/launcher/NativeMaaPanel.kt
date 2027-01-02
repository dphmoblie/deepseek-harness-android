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
import org.json.JSONArray
import org.json.JSONObject

private val MAA_WORKBENCH_TABS = listOf(
    "tasks" to "任务链",
    "options" to "参数配置",
    "graph" to "节点过程",
    "fallback" to "兜底",
    "logs" to "日志",
    "history" to "历史",
)

private fun JSONObject.stringList(key: String): List<String> {
    val arr = optJSONArray(key) ?: return emptyList()
    return List(arr.length()) { arr.optString(it) }.filter { it.isNotBlank() }
}

private fun JSONObject.deepCopy(): JSONObject = JSONObject(toString())

private fun JSONObject.ensureObject(key: String): JSONObject =
    optJSONObject(key) ?: JSONObject().also { put(key, it) }

/** 对应 test_10_app_mr3a.png + test_10b_app_mr3a_tasks.png：与 MaaWorkbench.tsx 1:1 对齐的原生工作台。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NativeMaaPanel(
    detail: MaaPackageDetail?,
    progress: MaaProgress?,
    conflict: MaaConflict?,
    history: List<PastRun>?,
    historyDetail: RunDetail?,
    failureFrame: ByteArray?,
    surfaceHost: String,
    busy: Boolean,
    canRun: Boolean,
    tr: (String) -> String,
    onRecomputeDetail: (String, String?, JSONObject?) -> Unit,
    onSaveState: (String, JSONObject?, String?) -> Unit,
    onSaveAndRun: (String, JSONObject?, String?, String, String?, Boolean) -> Unit,
    onDeletePackage: (String) -> Unit,
    onRun: (String, String, String?, Boolean) -> Unit,
    onDismissConflict: () -> Unit,
    onControl: (String) -> Unit,
    onSwitchHost: (String, String, Int, Int) -> Unit,
    onLoadHistory: (String?) -> Unit,
    onLoadHistoryDetail: (String) -> Unit,
    onLoadFailureFrame: (String, Int) -> Unit,
    onClearFailureFrame: () -> Unit,
) {
    val palette = LocalDshPalette.current
    if (detail == null) {
        Text(tr("正在读取配置包…"), color = palette.cardMuted, fontSize = 13.sp)
        return
    }

    var activeTab by remember(detail.id) { mutableStateOf("tasks") }
    var draftState by remember(detail.id, detail.state.toString()) { mutableStateOf(detail.stateCopy()) }
    // dirty 只在切换包或显式保存/重置后清零，避免选项重算回传草稿状态时误清除「未保存」标记。
    var dirty by remember(detail.id) { mutableStateOf(false) }
    var inspectedTask by remember(detail.id) { mutableStateOf(detail.task) }
    var selectedGroup by remember(detail.id) { mutableStateOf(detail.state.optString("group")) }
    var nodeQuery by remember(detail.id) { mutableStateOf("") }
    var nodeFilter by remember(detail.id) { mutableStateOf("all") }
    var confirmReset by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }

    LaunchedEffect(detail.task) {
        if (inspectedTask.isBlank() && detail.task.isNotBlank()) inspectedTask = detail.task
    }
    LaunchedEffect(activeTab, detail.id) {
        if (activeTab == "history") onLoadHistory(detail.id)
    }

    fun updateDraft(recompute: Boolean = false, mutate: (JSONObject) -> Unit) {
        val next = draftState.deepCopy()
        mutate(next)
        draftState = next
        dirty = true
        if (recompute) {
            onRecomputeDetail(detail.id, inspectedTask.ifBlank { detail.task }, next)
        }
    }

    val targetPkg = draftState.optString("packageName")
    val canvasW = draftState.optInt("width", 1280)
    val canvasH = draftState.optInt("height", 720)
    val selectedSet = draftState.stringList("selected").toSet()
    val fullOrder = remember(draftState, detail.tasks) {
        val savedOrd = draftState.stringList("order")
        val map = detail.tasks.associateBy { it.name }
        val ordered = savedOrd.mapNotNull { map[it] }
        val missing = detail.tasks.filter { it.name !in savedOrd }
        ordered + missing
    }
    val visibleTasks = if (selectedGroup.isBlank()) fullOrder else fullOrder.filter { selectedGroup in it.groups }
    val orderedSelected = fullOrder.map { it.name }.filter { it in selectedSet }
    val currentPreset = draftState.optString("preset")
    val isRunActive = progress?.active == true
    val canExecute = canRun && !busy && !isRunActive && targetPkg.isNotBlank()

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // 1. 配置包标题、元信息与 保存 / 重置 / 删除包（1:1 对齐 test_10_app_mr3a.png）
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    detail.title,
                    color = palette.ink,
                    fontWeight = FontWeight.Bold,
                    fontSize = 17.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (dirty) DshStatusChip(tr("未保存"), DshChipTone.ACCENT)
            }
            Text(
                "${detail.tasks.size} ${tr("任务")} · ${detail.builtinNodeCount} ${tr("内置原语")} · ${detail.externalNodeCount} ${tr("外部扩展")}",
                color = palette.muted,
                fontSize = 12.5.sp,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (dirty) {
                    DshPrimaryButton(
                        text = tr("保存"),
                        icon = DshIcons.Save,
                        enabled = !busy && !isRunActive,
                        compact = true,
                        fullWidth = false,
                        glow = false,
                        onClick = { dirty = false; onSaveState(detail.id, draftState.deepCopy(), inspectedTask.ifBlank { detail.task }) },
                    )
                } else {
                    DshSecondaryButton(
                        text = tr("保存"),
                        icon = DshIcons.Save,
                        enabled = !busy && !isRunActive,
                        compact = true,
                        onClick = { dirty = false; onSaveState(detail.id, draftState.deepCopy(), inspectedTask.ifBlank { detail.task }) },
                    )
                }
                DshSecondaryButton(
                    text = tr("重置"),
                    icon = DshIcons.RotateCcw,
                    enabled = !busy && !isRunActive,
                    compact = true,
                    onClick = { confirmReset = true },
                )
                DshSecondaryButton(
                    text = tr("删除包"),
                    icon = DshIcons.Clean,
                    enabled = !busy && !isRunActive,
                    compact = true,
                    onClick = { confirmDelete = true },
                )
            }
        }

        // 2. 副屏实时预览监控卡（1:1 对齐 test_10_app_mr3a.png）
        AutomationMonitorCard(
            packageName = targetPkg,
            width = canvasW,
            height = canvasH,
            host = surfaceHost,
            active = isRunActive,
            status = progress?.status ?: "idle",
            taskName = progress?.task.orEmpty(),
            activeNode = progress?.step.orEmpty(),
            focusText = progress?.focus.orEmpty(),
            taskIndex = progress?.taskIndex ?: 0,
            taskTotal = progress?.taskTotal ?: 0,
            fallbackTier = progress?.fallbackTier.orEmpty(),
            candidates = progress?.candidates.orEmpty(),
            busy = busy,
            canSkip = (progress?.taskTotal ?: 0) > 1,
            tr = tr,
            onSwitchHost = { host -> onSwitchHost(host, targetPkg, canvasW, canvasH) },
            onToggleOrientation = { updateDraft { it.put("width", canvasH).put("height", canvasW) } },
            onPause = { onControl("pause") },
            onResume = { onControl("resume") },
            onStop = { onControl("stop") },
            onSkip = { onControl("skip") },
        )

        // 3. 单任务试跑 + 单应用执行（11）（1:1 对齐 test_10_app_mr3a.png）
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DshSecondaryButton(
                text = tr("单任务试跑"),
                icon = DshIcons.Play,
                enabled = canExecute && inspectedTask.isNotBlank(),
                compact = true,
                onClick = {
                    val pending = if (dirty) draftState.deepCopy() else null
                    dirty = false
                    onSaveAndRun(detail.id, pending, inspectedTask, "single_task", inspectedTask, false)
                },
            )
            DshPrimaryButton(
                text = "${tr("单应用执行")} (${orderedSelected.size})",
                icon = DshIcons.Play,
                enabled = canExecute && orderedSelected.isNotEmpty(),
                compact = true,
                fullWidth = false,
                glow = false,
                onClick = {
                    val pending = if (dirty) draftState.deepCopy() else null
                    dirty = false
                    onSaveAndRun(detail.id, pending, inspectedTask, "single_app", null, false)
                },
            )
        }

        // 4. 6 个圆角胶囊标签（支持自动换行，1:1 对齐 test_10_app_mr3a.png）
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            MAA_WORKBENCH_TABS.forEach { (tabId, tabTitle) ->
                val active = activeTab == tabId
                val pillShape = RoundedCornerShape(999.dp)
                Surface(
                    modifier = Modifier.clip(pillShape).clickable { activeTab = tabId },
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

        // 5. 标签页主体内容
        when (activeTab) {
            "tasks" -> DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 10.dp) {
                if (detail.groups.isNotEmpty()) {
                    Text(tr("分组"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        val groupOpts = listOf("" to tr("全部分组")) + detail.groups.map { it.name to it.label }
                        groupOpts.forEach { (gId, gLabel) ->
                            MonitorPillBtn(gLabel, active = selectedGroup == gId) {
                                selectedGroup = gId
                                updateDraft { it.put("group", gId) }
                            }
                        }
                    }
                }
                if (detail.presets.isNotEmpty()) {
                    Text(tr("方案预设"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        MonitorPillBtn(tr("自定义"), active = currentPreset.isBlank()) {
                            updateDraft { it.put("preset", "") }
                        }
                        detail.presets.forEach { preset ->
                            MonitorPillBtn(preset.label, active = currentPreset == preset.name) {
                                updateDraft(recompute = true) { st ->
                                    st.put("preset", preset.name)
                                    val enabledNames = preset.tasks.filter { it.enabled }.map { it.name }
                                    st.put("selected", JSONArray(enabledNames))
                                    val nextOrder = (preset.tasks.map { it.name } + detail.tasks.map { it.name }).distinct()
                                    st.put("order", JSONArray(nextOrder))
                                    val optRoot = st.ensureObject("option")
                                    preset.tasks.forEach { pt ->
                                        val pOpt = pt.option ?: return@forEach
                                        val dst = optRoot.ensureObject(pt.name)
                                        val ks = pOpt.keys()
                                        while (ks.hasNext()) {
                                            val k = ks.next()
                                            dst.put(k, pOpt.opt(k))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // 已选 11 / 47 + 全选 / 清空（1:1 对齐 test_10b_app_mr3a_tasks.png）
                val visSelectedCount = visibleTasks.count { it.name in selectedSet }
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "${tr("已选")} $visSelectedCount / ${visibleTasks.size}",
                        color = palette.cardMuted,
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        MonitorPillBtn(tr("全选")) {
                            updateDraft { st ->
                                val next = (st.stringList("selected") + visibleTasks.map { it.name }).distinct()
                                st.put("preset", "").put("selected", JSONArray(next))
                            }
                        }
                        MonitorPillBtn(tr("清空"), enabled = visSelectedCount > 0) {
                            updateDraft { st ->
                                val visNames = visibleTasks.map { it.name }.toSet()
                                val next = st.stringList("selected").filterNot { it in visNames }
                                st.put("preset", "").put("selected", JSONArray(next))
                            }
                        }
                    }
                }

                // 任务列表行（复选框 + 名称 + ↑ ↓，选中高亮蓝框，1:1 对齐 test_10b_app_mr3a_tasks.png）
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    visibleTasks.forEach { entry ->
                        val checked = entry.name in selectedSet
                        val isSelectedTask = inspectedTask == entry.name
                        val isRunningTask = isRunActive && progress?.task == entry.name
                        val fullIdx = fullOrder.indexOfFirst { it.name == entry.name }
                        val rowShape = RoundedCornerShape(12.dp)
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = rowShape,
                            color = when {
                                isRunningTask -> palette.greenSoft
                                isSelectedTask -> palette.accentSoft
                                else -> palette.surfaceSunken
                            },
                            border = BorderStroke(
                                1.dp,
                                when {
                                    isRunningTask -> palette.green
                                    isSelectedTask -> palette.accent
                                    else -> palette.line
                                },
                            ),
                        ) {
                            Row(
                                Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Checkbox(
                                    checked = checked,
                                    enabled = !busy,
                                    onCheckedChange = { on ->
                                        updateDraft { st ->
                                            val curSel = st.stringList("selected").toMutableList()
                                            if (on && entry.name !in curSel) curSel.add(entry.name)
                                            else if (!on) curSel.remove(entry.name)
                                            st.put("preset", "")
                                                .put("selected", JSONArray(curSel))
                                                .put("order", JSONArray(fullOrder.map { it.name }))
                                        }
                                    },
                                )
                                Text(
                                    entry.label,
                                    color = palette.cardInk,
                                    fontSize = 13.5.sp,
                                    fontWeight = if (isSelectedTask) FontWeight.SemiBold else FontWeight.Medium,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier
                                        .weight(1f)
                                        .clickable {
                                            inspectedTask = entry.name
                                            onRecomputeDetail(detail.id, entry.name, draftState)
                                        },
                                )
                                MonitorPillBtn("↑", enabled = !busy && fullIdx > 0) {
                                    val nextOrd = fullOrder.map { it.name }.toMutableList()
                                    val moved = nextOrd.removeAt(fullIdx)
                                    nextOrd.add(fullIdx - 1, moved)
                                    updateDraft { it.put("order", JSONArray(nextOrd)) }
                                }
                                MonitorPillBtn("↓", enabled = !busy && fullIdx in 0 until fullOrder.lastIndex) {
                                    val nextOrd = fullOrder.map { it.name }.toMutableList()
                                    val moved = nextOrd.removeAt(fullIdx)
                                    nextOrd.add(fullIdx + 1, moved)
                                    updateDraft { it.put("order", JSONArray(nextOrd)) }
                                }
                            }
                        }
                    }
                }
            }

            "options" -> DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 10.dp) {
                DshTextField(
                    value = targetPkg,
                    onValueChange = { raw -> if (raw.length <= 255 && raw.none(Char::isISOControl)) updateDraft { it.put("packageName", raw) } },
                    label = tr("目标应用包名"),
                    enabled = !busy,
                )
                Text(tr("跨分辨率适配"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                DshSegmentedControl(
                    options = listOf("fit" to tr("等比适配"), "normalized" to tr("比例拉伸"), "strict" to tr("严格一致")),
                    selected = draftState.optString("scaleMode", "fit"),
                    enabled = !busy,
                    onSelect = { m -> updateDraft { it.put("scaleMode", m) } },
                )
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("${inspectedTask.ifBlank { detail.task }} · ${tr("联动参数")}", color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                    DshSecondaryButton(tr("重算节点"), icon = DshIcons.Refresh, enabled = !busy, compact = true, onClick = {
                        onRecomputeDetail(detail.id, inspectedTask.ifBlank { detail.task }, draftState)
                    })
                }
                val curTaskName = inspectedTask.ifBlank { detail.task }
                val taskOptObj = draftState.optJSONObject("option")?.optJSONObject(curTaskName)
                if (detail.activeOptions.isEmpty()) {
                    Text(tr("当前任务无额外参数"), color = palette.cardMuted, fontSize = 13.sp)
                } else {
                    detail.activeOptions.forEach { optId ->
                        val spec = detail.options[optId] ?: return@forEach
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            color = palette.surfaceSunken,
                            border = BorderStroke(1.dp, palette.line),
                        ) {
                            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(spec.label, color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                if (spec.description.isNotBlank()) Text(spec.description, color = palette.cardMuted, fontSize = 11.5.sp)
                                val rawVal = taskOptObj?.opt(optId)
                                when (spec.type.lowercase()) {
                                    "checkbox" -> {
                                        val chosen = when (rawVal) {
                                            is JSONArray -> List(rawVal.length()) { rawVal.optString(it) }.toSet()
                                            else -> (spec.defaultCaseRaw as? JSONArray)?.let { a -> List(a.length()) { a.optString(it) }.toSet() }.orEmpty()
                                        }
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            spec.cases.forEach { c ->
                                                val on = c.name in chosen
                                                MonitorPillBtn(c.label, active = on) {
                                                    val nextSet = if (on) chosen - c.name else chosen + c.name
                                                    updateDraft(recompute = true) { st ->
                                                        st.ensureObject("option").ensureObject(curTaskName).put(optId, JSONArray(nextSet.toList()))
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    "input" -> {
                                        val objVal = rawVal as? JSONObject
                                        spec.inputs.forEach { inp ->
                                            val curText = objVal?.optString(inp.name) ?: inp.defaultValue
                                            DshTextField(
                                                value = curText,
                                                onValueChange = { v ->
                                                    updateDraft { st ->
                                                        val tObj = st.ensureObject("option").ensureObject(curTaskName)
                                                        val iObj = (tObj.optJSONObject(optId) ?: JSONObject()).apply { put(inp.name, v) }
                                                        tObj.put(optId, iObj)
                                                    }
                                                },
                                                label = inp.label,
                                                enabled = !busy,
                                            )
                                        }
                                    }
                                    else -> {
                                        val currentCase = (rawVal as? String)
                                            ?: (spec.defaultCaseRaw as? String)
                                            ?: spec.cases.firstOrNull()?.name.orEmpty()
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            spec.cases.forEach { c ->
                                                MonitorPillBtn(c.label, active = c.name == currentCase) {
                                                    updateDraft(recompute = true) { st ->
                                                        st.ensureObject("option").ensureObject(curTaskName).put(optId, c.name)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            "graph" -> DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 10.dp) {
                DshSearchBar(
                    value = nodeQuery,
                    onValueChange = { nodeQuery = it },
                    placeholder = tr("搜索节点名或提示"),
                    leadingSearchIcon = true,
                )
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("all" to tr("全部"), "overridden" to tr("已覆写"), "external" to tr("外部扩展"), "TemplateMatch" to "TemplateMatch", "OCR" to "OCR").forEach { (k, l) ->
                        MonitorPillBtn(l, active = nodeFilter == k) { nodeFilter = k }
                    }
                }
                val q = nodeQuery.trim()
                val filteredNodes = detail.graph.filter { n ->
                    val okFilter = when (nodeFilter) {
                        "overridden" -> n.overridden
                        "external" -> n.externalCustom
                        "all" -> true
                        else -> n.recognition.equals(nodeFilter, ignoreCase = true)
                    }
                    okFilter && (q.isEmpty() || n.id.contains(q, true) || n.recognition.contains(q, true) || n.action.contains(q, true) || n.focus.contains(q, true))
                }
                Text("${tr("显示")} ${filteredNodes.size} / ${detail.graph.size}", color = palette.cardMuted, fontSize = 12.sp)
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    filteredNodes.take(40).forEach { node ->
                        val isLive = isRunActive && progress?.step == node.id
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            color = if (isLive) palette.greenSoft else palette.surfaceSunken,
                            border = BorderStroke(1.dp, if (isLive) palette.green else palette.line),
                        ) {
                            Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text(node.id, color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.sp, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    DshStatusChip(node.recognition.ifBlank { "-" }, DshChipTone.ACCENT)
                                    DshStatusChip(node.action.ifBlank { "-" }, DshChipTone.NEUTRAL)
                                }
                                if (node.focus.isNotBlank()) Text(node.focus, color = palette.cardMuted, fontSize = 11.5.sp)
                                if (node.next.isNotEmpty() || node.onError.isNotEmpty()) {
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                        node.next.take(8).forEach { edge ->
                                            MonitorPillBtn(edge) { nodeQuery = edge.replace(Regex("^\\[[^]]+]"), "").trim() }
                                        }
                                        node.onError.take(4).forEach { edge ->
                                            MonitorPillBtn("err: $edge", danger = true) { nodeQuery = edge.replace(Regex("^\\[[^]]+]"), "").trim() }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            "fallback" -> DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 10.dp) {
                val fb = draftState.optJSONObject("fallback") ?: JSONObject()
                DshTextField(
                    value = fb.optInt("retries", 2).toString(),
                    onValueChange = { raw -> raw.toIntOrNull()?.coerceIn(0, 5)?.let { v -> updateDraft { it.ensureObject("fallback").put("retries", v) } } },
                    label = tr("L1 节点重试次数"),
                    enabled = !busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
                Text(tr("L2 外部 Python 扩展策略"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                DshSegmentedControl(
                    options = listOf("skip" to tr("跳过"), "pause" to tr("暂停"), "ai" to tr("AI 接手")),
                    selected = fb.optString("external", "skip"),
                    enabled = !busy,
                    onSelect = { v -> updateDraft { it.ensureObject("fallback").put("external", v) } },
                )
                Text(tr("L2 关键节点失败策略"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                DshSegmentedControl(
                    options = listOf("pause" to tr("暂停"), "skip_with_homing" to tr("归位跳过"), "restart" to tr("重启一次"), "stop" to tr("停止")),
                    selected = fb.optString("failure", "pause"),
                    enabled = !busy,
                    onSelect = { v -> updateDraft { it.ensureObject("fallback").put("failure", v) } },
                )
                DshToggleRow(tr("启用弹窗守护重扫"), fb.optBoolean("watchdogEnabled", true), !busy, onCheckedChange = { on -> updateDraft { it.ensureObject("fallback").put("watchdogEnabled", on) } })
                DshToggleRow(tr("跳过前强制归位"), fb.optBoolean("homingOnSkip", true), !busy, onCheckedChange = { on -> updateDraft { it.ensureObject("fallback").put("homingOnSkip", on) } })
                DshToggleRow(tr("闪退最多重启 1 次"), fb.optBoolean("restartOnce", true), !busy, onCheckedChange = { on -> updateDraft { it.ensureObject("fallback").put("restartOnce", on) } })
                DshToggleRow(tr("允许 AI 接手"), fb.optBoolean("harnessCallable", false), !busy, onCheckedChange = { on -> updateDraft { it.ensureObject("fallback").put("harnessCallable", on) } })
                Text(tr("L4 系统硬闸门（锁屏、Shizuku/无障碍断连、敏感页面、急停）始终强制挂起，不可跳过或被 AI 绕过。"), color = palette.cardMuted, fontSize = 11.5.sp, lineHeight = 16.sp)
            }

            "logs" -> GroupedTaskLogsCard(
                logs = progress?.logs.orEmpty(),
                tr = tr,
                onNodeClick = { target ->
                    nodeQuery = target
                    nodeFilter = "all"
                    activeTab = "graph"
                },
            )

            "history" -> DshCard {
                NativeRunHistory(
                    rows = history,
                    detail = historyDetail,
                    busy = busy,
                    tr = tr,
                    read = { id -> if (id == null) onLoadHistory(detail.id) else onLoadHistoryDetail(id) },
                    failureFrame = failureFrame,
                    onLoadFailureFrame = onLoadFailureFrame,
                    onClearFailureFrame = onClearFailureFrame,
                    showHeader = false,
                )
            }
        }
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            containerColor = palette.surface,
            titleContentColor = palette.ink,
            textContentColor = palette.muted,
            title = { Text(tr("确认删除配置包"), fontWeight = FontWeight.Bold) },
            text = { Text("${tr("删除后不可恢复：")}${detail.title}") },
            confirmButton = {
                DshDangerQuietButton(tr("删除"), enabled = !busy && !isRunActive, compact = true, onClick = { confirmDelete = false; onDeletePackage(detail.id) })
            },
            dismissButton = { DshSecondaryButton(tr("取消"), compact = true, onClick = { confirmDelete = false }) },
        )
    }

    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            containerColor = palette.surface,
            titleContentColor = palette.ink,
            textContentColor = palette.muted,
            title = { Text(tr("恢复默认配置"), fontWeight = FontWeight.Bold) },
            text = { Text(tr("将重置此配置包的任务勾选、选项参数与兜底设置，是否继续？")) },
            confirmButton = {
                DshDangerQuietButton(tr("确认重置"), enabled = !busy, compact = true, onClick = { confirmReset = false; dirty = false; onSaveState(detail.id, null, detail.task) })
            },
            dismissButton = { DshSecondaryButton(tr("取消"), compact = true, onClick = { confirmReset = false }) },
        )
    }

    if (conflict != null) {
        AlertDialog(
            onDismissRequest = onDismissConflict,
            containerColor = palette.surface,
            titleContentColor = palette.ink,
            textContentColor = palette.muted,
            title = { Text(tr("副屏正被其他应用占用"), fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "${tr("当前占用：")}${conflict.occupyingPackage}（${conflict.width}×${conflict.height}）\n" +
                        "${tr("目标应用：")}${conflict.requestedPackage}\n" +
                        tr("是否结束旧副屏并切换执行？"),
                )
            },
            confirmButton = {
                DshPrimaryButton(tr("结束旧副屏并切换执行"), enabled = !busy, compact = true, fullWidth = false, glow = false, onClick = {
                    onDismissConflict()
                    onRun(conflict.packageId, conflict.mode, conflict.task, true)
                })
            },
            dismissButton = { DshSecondaryButton(tr("取消"), compact = true, onClick = onDismissConflict) },
        )
    }
}
