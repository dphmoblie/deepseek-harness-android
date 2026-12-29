@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.runtime.*

private data class ModelDraft(
    val id: String = "",
    val name: String = "",
    val context: String = "",
    val max: String = "",
    val text: Boolean = true,
    val image: Boolean = false,
)

private data class EditorDraft(
    val originalId: String? = null,
    val id: String = "",
    val name: String = "",
    val api: CustomProviderApi = CustomProviderApi.OPENAI_COMPLETIONS,
    val baseUrl: String = "",
    val models: List<ModelDraft> = listOf(ModelDraft()),
    val key: String = "",
    val clearKey: Boolean = false,
)

private fun EditorDraft.withModel(index: Int, transform: (ModelDraft) -> ModelDraft) =
    copy(models = models.mapIndexed { i, m -> if (i == index) transform(m) else m })

private fun validName(value: String, max: Int) = value.isNotEmpty() && value.length <= max && value.none { it.isISOControl() || it == '<' || it == '>' }

private fun validToken(value: String): Int? = value.trim().toIntOrNull()?.takeIf { it in 1..10_000_000 }

private fun validateDraft(d: EditorDraft, settings: RuntimeSettings, tr: (String) -> String): List<String> {
    val errors = mutableListOf<String>()
    val id = d.id.trim()
    if (d.originalId == null) when {
        runCatching { RuntimeValidation.requireCustomProviderId(id) }.isFailure -> errors += tr("自定义供应商标识格式无效或与内置供应商重复")
        settings.customModelProviders.any { it.id == id } -> errors += tr("供应商标识已存在")
        settings.customModelProviders.size >= 16 -> errors += tr("最多可配置 16 个自定义供应商")
    }
    if (!validName(d.name.trim(), 80)) errors += tr("供应商名称不能为空、最长 80 且不含控制字符或尖括号")
    if (runCatching { RuntimeValidation.requireProviderBaseUrlValue(d.baseUrl) }.isFailure) errors += tr("Base URL 须为 HTTP/HTTPS 地址，且不含凭据、查询参数或片段")
    if (d.models.size !in 1..32) errors += tr("每个自定义供应商需要 1 到 32 个模型")
    val ids = mutableSetOf<String>()
    d.models.forEach { m ->
        val mid = m.id.trim()
        if (runCatching { RuntimeValidation.requireModelId(mid) }.isFailure || !ids.add(mid)) errors += tr("模型 ID 格式无效或重复")
        if (!validName(m.name.trim(), 100)) errors += tr("模型名称不能为空且最长 100")
        val ctx = validToken(m.context)
        val max = validToken(m.max)
        if (ctx == null || max == null) errors += tr("上下文与最大输出须为 1 到 10000000 的整数") else if (max > ctx) errors += tr("最大输出长度不能超过上下文长度")
        if (!m.text && !m.image) errors += tr("模型至少支持文本或图片之一")
    }
    val key = d.key
    if (key.isNotEmpty() && runCatching { RuntimeValidation.requireProviderApiKey(key) }.getOrNull() != key) errors += tr("密钥仅限可见 ASCII 字符，最长 200")
    return errors.distinct()
}

private fun CustomModelProvider.toDraft() = EditorDraft(
    originalId = id,
    id = id,
    name = name,
    api = api,
    baseUrl = baseUrl,
    models = models.map { ModelDraft(it.id, it.name, it.contextWindow.toString(), it.maxTokens.toString(), it.input?.contains("text") != false, it.input?.contains("image") == true) },
)

private fun EditorDraft.toProvider() = CustomModelProvider(
    id = originalId ?: id.trim(),
    name = name.trim(),
    api = api,
    baseUrl = RuntimeValidation.requireProviderBaseUrlValue(baseUrl),
    models = models.map { m -> CustomProviderModel(m.id.trim(), m.name.trim(), validToken(m.context) ?: 0, validToken(m.max) ?: 0, buildList { if (m.text) add("text"); if (m.image) add("image") }) },
)

private fun apiLabel(api: CustomProviderApi, tr: (String) -> String) = tr(
    when (api) {
        CustomProviderApi.OPENAI_COMPLETIONS -> "OpenAI Chat Completions 兼容"
        CustomProviderApi.OPENAI_RESPONSES -> "OpenAI Responses"
        CustomProviderApi.ANTHROPIC_MESSAGES -> "Anthropic Messages"
    },
)

@Composable
private fun CustomField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    password: Boolean = false,
    number: Boolean = false,
    placeholder: String? = null,
) = DshTextField(
    value = value,
    onValueChange = { if (it.length <= RuntimeLimits.MAX_FIELD_CHARS) onChange(it) },
    modifier = modifier,
    label = label,
    placeholder = placeholder,
    enabled = enabled,
    visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
    keyboardOptions = KeyboardOptions(
        keyboardType = when {
            password -> KeyboardType.Password
            number -> KeyboardType.Number
            else -> KeyboardType.Text
        },
    ),
)

@Composable
private fun EditorCard(
    draft: EditorDraft,
    settings: RuntimeSettings,
    busy: Boolean,
    tr: (String) -> String,
    onChange: (EditorDraft) -> Unit,
    onCancel: () -> Unit,
    onSave: (CustomModelProvider, String?, Boolean) -> Unit,
) {
    val palette = LocalDshPalette.current
    val original = draft.originalId
    val editing = original != null
    val hasKey = original != null && original in settings.configuredCustomModelProviders
    val errors = validateDraft(draft, settings, tr)

    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = palette.surfaceSunken,
        border = BorderStroke(1.dp, palette.line),
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(tr(if (editing) "编辑自定义供应商" else "添加自定义供应商"), color = palette.cardInk, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            CustomField(tr("供应商标识"), draft.id, { if (!busy && !editing) onChange(draft.copy(id = it)) }, enabled = !busy && !editing)
            CustomField(tr("供应商名称"), draft.name, { if (!busy) onChange(draft.copy(name = it)) }, enabled = !busy)
            Text(tr("API 协议"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                CustomProviderApi.entries.forEach { api ->
                    val active = draft.api == api
                    Surface(
                        onClick = { if (!busy) onChange(draft.copy(api = api)) },
                        shape = RoundedCornerShape(999.dp),
                        color = if (active) palette.accentSoft else palette.surface,
                        border = BorderStroke(1.dp, if (active) palette.accent else palette.lineStrong),
                    ) {
                        Text(apiLabel(api, tr), Modifier.padding(horizontal = 10.dp, vertical = 6.dp), color = if (active) palette.accent else palette.ink, fontSize = 12.sp, fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium)
                    }
                }
            }
            CustomField(tr("Base URL"), draft.baseUrl, { if (!busy) onChange(draft.copy(baseUrl = it)) }, enabled = !busy)
            CustomField(
                tr("API 密钥"),
                draft.key,
                { if (!busy) onChange(draft.copy(key = it, clearKey = false)) },
                enabled = !busy && !draft.clearKey,
                password = true,
                placeholder = if (hasKey) tr("留空保留已保存密钥") else tr("输入密钥（可选）"),
            )
            if (hasKey) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = draft.clearKey, onCheckedChange = { if (!busy) onChange(draft.copy(clearKey = it, key = if (it) "" else draft.key)) }, enabled = !busy)
                    Text(tr("明确勾选以清除已保存密钥"), color = palette.cardInk, fontSize = 13.sp)
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(tr("模型"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                DshSecondaryButton(
                    tr("添加模型"),
                    icon = DshIcons.Plus,
                    enabled = !busy && draft.models.size < 32,
                    compact = true,
                    onClick = { onChange(draft.copy(models = draft.models + ModelDraft())) },
                )
            }
            draft.models.forEachIndexed { index, model ->
                Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("${tr("模型")} ${index + 1}", color = palette.cardInk, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                        if (draft.models.size > 1) {
                            DshDangerQuietButton(
                                tr("删除模型"),
                                enabled = !busy,
                                compact = true,
                                onClick = { onChange(draft.copy(models = draft.models.filterIndexed { i, _ -> i != index })) },
                            )
                        }
                    }
                    CustomField(tr("模型 ID"), model.id, { v -> if (!busy) onChange(draft.withModel(index) { it.copy(id = v) }) }, enabled = !busy)
                    CustomField(tr("模型名称"), model.name, { v -> if (!busy) onChange(draft.withModel(index) { it.copy(name = v) }) }, enabled = !busy)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        CustomField(tr("上下文窗口"), model.context, { v -> if (!busy) onChange(draft.withModel(index) { it.copy(context = v) }) }, enabled = !busy, number = true, modifier = Modifier.weight(1f))
                        CustomField(tr("最大输出"), model.max, { v -> if (!busy) onChange(draft.withModel(index) { it.copy(max = v) }) }, enabled = !busy, number = true, modifier = Modifier.weight(1f))
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(tr("输入类型"), color = palette.cardMuted, fontSize = 12.sp)
                        Surface(
                            onClick = { if (!busy) onChange(draft.withModel(index) { it.copy(text = !it.text) }) },
                            shape = RoundedCornerShape(999.dp),
                            color = if (model.text) palette.accentSoft else palette.surface,
                            border = BorderStroke(1.dp, if (model.text) palette.accent else palette.lineStrong),
                        ) { Text(tr("文本"), Modifier.padding(horizontal = 10.dp, vertical = 5.dp), color = if (model.text) palette.accent else palette.ink, fontSize = 12.sp) }
                        Surface(
                            onClick = { if (!busy) onChange(draft.withModel(index) { it.copy(image = !it.image) }) },
                            shape = RoundedCornerShape(999.dp),
                            color = if (model.image) palette.accentSoft else palette.surface,
                            border = BorderStroke(1.dp, if (model.image) palette.accent else palette.lineStrong),
                        ) { Text(tr("图片"), Modifier.padding(horizontal = 10.dp, vertical = 5.dp), color = if (model.image) palette.accent else palette.ink, fontSize = 12.sp) }
                    }
                    if (index != draft.models.lastIndex) HorizontalDivider(color = palette.lineFaint)
                }
            }
            if (errors.isNotEmpty()) {
                Text(errors.joinToString("\n"), color = palette.red, fontSize = 12.sp)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DshPrimaryButton(
                    text = tr("保存"),
                    enabled = !busy && errors.isEmpty(),
                    glow = false,
                    modifier = Modifier.weight(1f),
                    onClick = {
                        val key = draft.key.trim().takeIf { it.isNotEmpty() }
                        onSave(draft.toProvider(), key, key == null && draft.clearKey && hasKey)
                    },
                )
                DshSecondaryButton(tr("取消"), enabled = !busy, onClick = onCancel)
            }
        }
    }
}

@Composable
internal fun NativeCustomProvidersPanel(
    settings: RuntimeSettings,
    busy: Boolean,
    revision: Long,
    tr: (String) -> String,
    save: (previous: CustomModelProvider?, next: CustomModelProvider?, key: String?, clearKey: Boolean) -> Unit,
) {
    val palette = LocalDshPalette.current
    var editor by remember(revision) { mutableStateOf<EditorDraft?>(null) }
    var deleteTarget by remember { mutableStateOf<CustomModelProvider?>(null) }
    val providers = settings.customModelProviders

    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (providers.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                providers.forEach { provider ->
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = palette.surfaceSunken,
                        border = BorderStroke(1.dp, palette.line),
                    ) {
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(provider.name, color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                Text("${provider.id} · ${apiLabel(provider.api, tr)} · ${tr("模型")} ${provider.models.size}", color = palette.cardMuted, fontSize = 11.5.sp)
                            }
                            DshSecondaryButton(tr("编辑"), enabled = !busy, compact = true, onClick = { editor = provider.toDraft() })
                            DshDangerQuietButton(tr("删除"), enabled = !busy, compact = true, onClick = { deleteTarget = provider })
                        }
                    }
                }
            }
        }
        // 对齐 orig_models.png 底部全宽「+ 添加自定义供应商」按钮
        DshSecondaryButton(
            text = tr("添加自定义供应商"),
            icon = DshIcons.Plus,
            enabled = !busy && editor == null && providers.size < 16,
            fullWidth = true,
            onClick = { editor = EditorDraft() },
        )
        editor?.let { draft ->
            EditorCard(
                draft = draft,
                settings = settings,
                busy = busy,
                tr = tr,
                onChange = { editor = it },
                onCancel = { editor = null },
                onSave = { provider, key, clearKey ->
                    val previous = draft.originalId?.let { id -> settings.customModelProviders.firstOrNull { it.id == id } }
                    editor = draft.copy(key = "")
                    save(previous, provider, key, clearKey)
                },
            )
        }
    }

    deleteTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { if (!busy) deleteTarget = null },
            title = { Text(tr("删除自定义供应商？"), fontWeight = FontWeight.Bold) },
            text = { Text("${target.name}\n${tr("删除后不可恢复，请确认。")}") },
            confirmButton = {
                TextButton(
                    enabled = !busy,
                    colors = ButtonDefaults.textButtonColors(contentColor = palette.red),
                    onClick = {
                        deleteTarget = null
                        if (editor?.originalId == target.id) editor = null
                        save(target, null, null, false)
                    },
                ) { Text(tr("确认删除")) }
            },
            dismissButton = { TextButton(onClick = { deleteTarget = null }) { Text(tr("取消")) } },
        )
    }
}
