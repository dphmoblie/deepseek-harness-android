@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.runtime.ModelProvider
import io.deepseekharness.mobile.runtime.RuntimeSettings

private const val MAX_API_KEY_LENGTH = 200

private fun hasOnlyAllowedApiKeyChars(value: String): Boolean = value.all { it in '!'..'~' }

private fun isSavableApiKey(value: String): Boolean =
    value.isNotEmpty() && value.length <= MAX_API_KEY_LENGTH && hasOnlyAllowedApiKeyChars(value)

internal fun providerBrand(provider: ModelProvider): String = when (provider) {
    ModelProvider.DEEPSEEK -> "DeepSeek"
    ModelProvider.OPENAI -> "OpenAI"
    ModelProvider.ANTHROPIC -> "Anthropic"
    ModelProvider.GOOGLE -> "Google"
    ModelProvider.OPENROUTER -> "OpenRouter"
    ModelProvider.GROQ -> "Groq"
    ModelProvider.XAI -> "xAI"
    ModelProvider.MISTRAL -> "Mistral"
}

private fun providerEnvVar(provider: ModelProvider): String = when (provider) {
    ModelProvider.DEEPSEEK -> "DEEPSEEK_API_KEY"
    ModelProvider.OPENAI -> "OPENAI_API_KEY"
    ModelProvider.ANTHROPIC -> "ANTHROPIC_API_KEY"
    ModelProvider.GOOGLE -> "GEMINI_API_KEY"
    ModelProvider.OPENROUTER -> "OPENROUTER_API_KEY"
    ModelProvider.GROQ -> "GROQ_API_KEY"
    ModelProvider.XAI -> "XAI_API_KEY"
    ModelProvider.MISTRAL -> "MISTRAL_API_KEY"
}

internal fun hasAnyModelCredential(settings: RuntimeSettings): Boolean =
    settings.deepSeekAccountConfigured ||
        settings.configuredModelProviders.isNotEmpty() ||
        settings.harnessConfiguredModelProviders.isNotEmpty() ||
        settings.configuredCustomModelProviders.isNotEmpty() ||
        settings.harnessConfiguredCustomModelProviders.isNotEmpty()

/** 模型供应商主页（1:1 还原 orig_models.png 与 ModelSettings.tsx）。 */
@Composable
internal fun NativeModelsPanel(
    settings: RuntimeSettings,
    selectedProvider: ModelProvider?,
    catalog: CatalogSnapshot?,
    busy: Boolean,
    canOpenHarness: Boolean,
    revision: Long,
    tr: (String) -> String,
    onSelectProvider: (ModelProvider) -> Unit,
    onOpenAddBuiltin: () -> Unit,
    onOpenHarness: () -> Unit,
    onSave: (ModelProvider, String) -> Unit,
    onRemove: (ModelProvider) -> Unit,
    onProbe: (CatalogChoice, Boolean) -> Unit,
    onSelectDefault: (CatalogChoice, String) -> Unit,
    onSaveCustom: (previous: io.deepseekharness.mobile.runtime.CustomModelProvider?, next: io.deepseekharness.mobile.runtime.CustomModelProvider?, key: String?, clearKey: Boolean) -> Unit,
) {
    val palette = LocalDshPalette.current
    val configured = remember(settings) {
        ModelProvider.entries.filter {
            it in settings.configuredModelProviders || it in settings.harnessConfiguredModelProviders
        }
    }
    val activeProvider = selectedProvider ?: configured.firstOrNull()
    var apiKeyDraft by remember(activeProvider) { mutableStateOf("") }
    var apiKeyInputInvalid by remember(activeProvider) { mutableStateOf(false) }
    var removalCandidate by remember { mutableStateOf<ModelProvider?>(null) }

    val hasAny = remember(settings) { hasAnyModelCredential(settings) }
    val allChoices = remember(settings) { settings.catalogChoices() }

    DshCard(contentPadding = PaddingValues(18.dp), verticalSpacing = 14.dp) {
        DshSectionHeader(
            icon = DshIcons.Bot,
            title = tr("模型供应商"),
            subtitle = tr("密钥仅本机加密保存，保存后不再回显"),
        )

        // DeepSeek 账号卡（对应 .provider-account-card）
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            color = palette.accentSoft.copy(alpha = if (palette.isDark) 0.42f else 0.56f),
            border = BorderStroke(1.dp, palette.line),
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(tr("DeepSeek 账号"), color = palette.cardInk, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    Text(
                        tr(if (settings.deepSeekAccountConfigured) "已登录，可使用账号模型" else "登录后使用账号模型，无需 API Key"),
                        color = palette.cardMuted,
                        fontSize = 12.5.sp,
                    )
                }
                DshSecondaryButton(
                    text = tr(if (settings.deepSeekAccountConfigured) "打开 Harness 管理账号" else "登录 DeepSeek 账号"),
                    icon = if (settings.deepSeekAccountConfigured) DshIcons.Rocket else DshIcons.LogIn,
                    enabled = canOpenHarness && !busy,
                    onClick = onOpenHarness,
                    compact = true,
                )
            }
        }

        Text(
            tr("在 Harness 侧栏「更多」中登录，返回刷新状态"),
            color = palette.cardMuted,
            fontSize = 13.sp,
            lineHeight = 19.sp,
        )

        // 无可用凭据告警条
        if (!hasAny) {
            DshInlineAlert(
                title = tr("还没有可用的模型凭据"),
                message = tr("请先登录账号、配置 API Key 或自定义供应商；已在 Harness 配过可直接打开。"),
                action = {
                    DshSecondaryButton(
                        text = tr("已在 Harness 内配置，直接进入"),
                        icon = DshIcons.Rocket,
                        enabled = canOpenHarness && !busy,
                        onClick = onOpenHarness,
                        fullWidth = true,
                    )
                },
            )
        }

        // 仅展示已配置的内置供应商
        if (configured.isEmpty()) {
            HorizontalDivider(color = palette.lineFaint)
            Text(
                tr("暂未配置模型供应商，可在下方添加内置或自定义供应商"),
                color = palette.cardMuted,
                fontSize = 12.5.sp,
            )
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                configured.forEach { provider ->
                    val inApp = provider in settings.configuredModelProviders
                    val inHarness = provider in settings.harnessConfiguredModelProviders
                    val isSelected = activeProvider == provider
                    Surface(
                        onClick = { onSelectProvider(provider) },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = if (isSelected) palette.accentSoft else palette.surfaceSunken,
                        border = BorderStroke(1.dp, if (isSelected) palette.accent else palette.line),
                    ) {
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                providerBrand(provider),
                                modifier = Modifier.weight(1f),
                                color = palette.cardInk,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                            DshStatusChip(
                                tr(if (inApp) "已配置" else if (inHarness) "已在 Harness 中配置" else "未配置"),
                                if (inApp || inHarness) DshChipTone.ACCENT else DshChipTone.NEUTRAL,
                            )
                            if (isSelected) {
                                Text(tr("正在编辑"), color = palette.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }
            }
        }

        // 添加内置供应商子页入口（对齐 orig_models.png 底部卡片）
        Surface(
            onClick = onOpenAddBuiltin,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = palette.surfaceSunken.copy(alpha = 0.72f),
            border = BorderStroke(1.dp, palette.line),
        ) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(
                    Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)).background(palette.accentSoft),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(DshIcons.Plus, null, tint = palette.accent, modifier = Modifier.size(20.dp))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(tr("添加内置供应商"), color = palette.cardInk, fontSize = 14.5.sp, fontWeight = FontWeight.Bold)
                    Text(tr("选择常用内置供应商并填写密钥"), color = palette.cardMuted, fontSize = 12.sp)
                }
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = palette.muted, modifier = Modifier.size(18.dp))
            }
        }

        // 当前编辑的内置供应商表单
        if (activeProvider != null) {
            val isConfigured = activeProvider in settings.configuredModelProviders
            val inHarness = activeProvider in settings.harnessConfiguredModelProviders
            val choice = allChoices.firstOrNull { it.id == activeProvider.wireValue }
            HorizontalDivider(color = palette.line)
            DshTextField(
                value = apiKeyDraft,
                onValueChange = { candidate ->
                    if (candidate.length <= MAX_API_KEY_LENGTH && hasOnlyAllowedApiKeyChars(candidate)) {
                        apiKeyDraft = candidate
                        apiKeyInputInvalid = false
                    } else {
                        apiKeyInputInvalid = true
                    }
                },
                label = "${providerBrand(activeProvider)} API Key · ${providerEnvVar(activeProvider)}",
                placeholder = tr(
                    if (inHarness && !isConfigured) "已在 Harness 中配置，留空保持不变"
                    else if (isConfigured) "已配置，留空保持不变"
                    else "输入 API Key",
                ),
                enabled = !busy,
                isError = apiKeyInputInvalid,
                errorText = if (apiKeyInputInvalid) tr("仅限可见 ASCII 字符，最长 200") else null,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                DshPrimaryButton(
                    text = tr("保存密钥"),
                    icon = DshIcons.Save,
                    enabled = !busy && !apiKeyInputInvalid && isSavableApiKey(apiKeyDraft),
                    onClick = {
                        val key = apiKeyDraft
                        apiKeyDraft = ""
                        onSave(activeProvider, key)
                    },
                    compact = true,
                    fullWidth = false,
                    glow = false,
                )
                if (choice != null) {
                    DshSecondaryButton(
                        text = tr("测试连接"),
                        icon = DshIcons.Wifi,
                        enabled = !busy,
                        onClick = { onProbe(choice, false) },
                        compact = true,
                    )
                    DshSecondaryButton(
                        text = tr("获取模型"),
                        icon = DshIcons.Refresh,
                        enabled = !busy,
                        onClick = { onProbe(choice, true) },
                        compact = true,
                    )
                }
                if (isConfigured) {
                    DshDangerQuietButton(
                        text = tr("清除密钥"),
                        icon = DshIcons.Clean,
                        enabled = !busy,
                        onClick = { removalCandidate = activeProvider },
                        compact = true,
                    )
                }
            }
            if (choice != null) {
                NativeCatalogPanel(
                    choice = choice,
                    result = catalog,
                    busy = busy,
                    tr = tr,
                    onSelectDefault = onSelectDefault,
                )
            }
        }

        // 自定义供应商区域
        NativeCustomProvidersPanel(
            settings = settings,
            busy = busy,
            revision = revision,
            tr = tr,
            save = onSaveCustom,
        )
    }

    removalCandidate?.let { target ->
        AlertDialog(
            onDismissRequest = { if (!busy) removalCandidate = null },
            title = { Text(tr("删除启动器密钥？"), fontWeight = FontWeight.Bold) },
            text = { Text(tr("仅删除启动器保存的密钥，其他来源不受影响。")) },
            confirmButton = {
                TextButton(
                    enabled = !busy,
                    onClick = {
                        removalCandidate = null
                        if (target == activeProvider) {
                            apiKeyDraft = ""
                            apiKeyInputInvalid = false
                        }
                        onRemove(target)
                    },
                ) { Text(tr("确认删除"), color = palette.red) }
            },
            dismissButton = { TextButton(onClick = { removalCandidate = null }) { Text(tr("取消")) } },
        )
    }
}

/** 三级页：添加内置供应商模板（点击返回模型页展开输入）。 */
@Composable
internal fun NativeBuiltinProvidersPicker(
    settings: RuntimeSettings,
    tr: (String) -> String,
    onPick: (ModelProvider) -> Unit,
) {
    val palette = LocalDshPalette.current
    val available = remember(settings) {
        ModelProvider.entries.filter {
            it !in settings.configuredModelProviders && it !in settings.harnessConfiguredModelProviders
        }
    }
    DshCard(contentPadding = PaddingValues(18.dp), verticalSpacing = 12.dp) {
        DshSectionHeader(
            icon = DshIcons.Plus,
            title = tr("添加内置供应商"),
            subtitle = tr("选择后返回上一页填写 API Key"),
        )
        if (available.isEmpty()) {
            Text(tr("常用内置供应商已全部配置，其他接口请使用自定义供应商"), color = palette.cardMuted, fontSize = 13.sp)
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                available.forEach { provider ->
                    Surface(
                        onClick = { onPick(provider) },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = palette.surfaceSunken,
                        border = BorderStroke(1.dp, palette.line),
                    ) {
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(providerBrand(provider), Modifier.weight(1f), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            DshStatusChip(tr("未配置"), DshChipTone.NEUTRAL)
                            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = palette.muted, modifier = Modifier.size(16.dp))
                        }
                    }
                }
            }
        }
        Text(tr("密钥仅保存在本机，已在 Harness 内配置过的无需重复添加"), color = palette.cardMuted, fontSize = 12.sp)
    }
}
