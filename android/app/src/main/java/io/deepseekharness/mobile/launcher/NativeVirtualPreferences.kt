package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.virtualscreen.VirtualScreenPolicy
import io.deepseekharness.mobile.virtualscreen.VirtualScreenPreferences
import io.deepseekharness.mobile.virtualscreen.VirtualScreenSettings
import org.json.JSONObject

private data class FormState(
    val previewMode: String = "",
    val autoFollow: String = "",
    val orientation: String = "",
    val adaptive: Boolean = false,
    val widthPx: String = "0",
    val heightPx: String = "0",
    val densityDpi: String = "0",
    val overlayWidthPx: String = "0",
)

private fun VirtualScreenSettings.toForm() = FormState(
    previewMode, autoFollow, orientation, adaptive,
    "$widthPx", "$heightPx", "$densityDpi", "$overlayWidthPx",
)

private fun String.nonNegativeInt(): Int? =
    trim().takeIf { it.isNotEmpty() && it.all { c -> c in '0'..'9' } }?.toIntOrNull()

private fun trModeValue(v: String, tr: (String) -> String) =
    tr(
        when (v) {
            "off" -> "关闭"
            "pull_back" -> "拉回"
            "promote" -> "切换到主屏"
            "auto" -> "自动"
            "portrait" -> "竖屏"
            "landscape" -> "横屏"
            else -> v
        },
    )

private fun FormState.diff(base: VirtualScreenSettings): JSONObject? {
    val width = widthPx.nonNegativeInt() ?: return null
    val height = heightPx.nonNegativeInt() ?: return null
    val dpi = densityDpi.nonNegativeInt() ?: return null
    val overlay = overlayWidthPx.nonNegativeInt() ?: return null
    return JSONObject().apply {
        if (previewMode != base.previewMode) put("previewMode", previewMode)
        if (autoFollow != base.autoFollow) put("autoFollow", autoFollow)
        if (orientation != base.orientation) put("orientation", orientation)
        if (adaptive != base.adaptive) put("adaptive", adaptive)
        if (width != base.widthPx) put("widthPx", width)
        if (height != base.heightPx) put("heightPx", height)
        if (dpi != base.densityDpi) put("densityDpi", dpi)
        if (overlay != base.overlayWidthPx) put("overlayWidthPx", overlay)
    }
}

@Composable
internal fun NativeVirtualPreferences(
    settings: VirtualScreenSettings?,
    busy: Boolean,
    tr: (String) -> String,
    save: (JSONObject) -> Unit,
    open: () -> Unit,
) {
    val palette = LocalDshPalette.current
    var base by remember { mutableStateOf(settings) }
    var form by remember { mutableStateOf(settings?.toForm() ?: FormState()) }
    var dirty by remember { mutableStateOf(emptySet<String>()) }
    LaunchedEffect(settings) {
        val next = settings ?: return@LaunchedEffect
        base = next
        val incoming = next.toForm()
        form = form.copy(
            previewMode = if ("previewMode" in dirty) form.previewMode else incoming.previewMode,
            autoFollow = if ("autoFollow" in dirty) form.autoFollow else incoming.autoFollow,
            orientation = if ("orientation" in dirty) form.orientation else incoming.orientation,
            adaptive = if ("adaptive" in dirty) form.adaptive else incoming.adaptive,
            widthPx = if ("widthPx" in dirty) form.widthPx else incoming.widthPx,
            heightPx = if ("heightPx" in dirty) form.heightPx else incoming.heightPx,
            densityDpi = if ("densityDpi" in dirty) form.densityDpi else incoming.densityDpi,
            overlayWidthPx = if ("overlayWidthPx" in dirty) form.overlayWidthPx else incoming.overlayWidthPx,
        )
    }
    val edit: (String, FormState) -> Unit = { key, next -> form = next; dirty = dirty + key }
    val payload = base?.let { form.diff(it) }
    val enabled = !busy && base != null
    val numbersValid = listOf(form.widthPx, form.heightPx, form.densityDpi, form.overlayWidthPx).all { it.nonNegativeInt() != null }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DshSectionHeader(
            icon = DshIcons.Monitor,
            title = tr("副屏设置"),
            subtitle = tr("启停控制、分辨率、帧率与悬浮窗"),
            chip = if (base != null) "${trModeValue(form.orientation, tr)} · ${if (form.previewMode == "limited") tr("限帧") else form.previewMode}" else null,
            chipTone = DshChipTone.ACCENT,
        )
        DshPrimaryButton(
            text = tr("打开原生副屏"),
            icon = DshIcons.Monitor,
            enabled = !busy,
            onClick = open,
        )

        HorizontalDivider(color = palette.line)

        Text(tr("预览模式"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        val previewOptions = remember(tr) {
            VirtualScreenPolicy.FRAME_MODES.keys.map { mode -> mode to if (mode == "limited") tr("限帧") else mode }
        }
        if (previewOptions.size <= 4) {
            DshSegmentedControl(
                options = previewOptions,
                selected = form.previewMode,
                enabled = enabled,
                onSelect = { edit("previewMode", form.copy(previewMode = it)) },
            )
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                previewOptions.forEach { (mode, label) ->
                    Choice(label, form.previewMode == mode, enabled) { edit("previewMode", form.copy(previewMode = mode)) }
                }
            }
        }

        Text(tr("自动跟随"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        DshSegmentedControl(
            options = VirtualScreenPreferences.FOLLOW_VALUES.map { it to trModeValue(it, tr) },
            selected = form.autoFollow,
            enabled = enabled,
            onSelect = { edit("autoFollow", form.copy(autoFollow = it)) },
        )

        Text(tr("屏幕方向"), color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        DshSegmentedControl(
            options = VirtualScreenPreferences.ORIENTATION_VALUES.map { it to trModeValue(it, tr) },
            selected = form.orientation,
            enabled = enabled,
            onSelect = { edit("orientation", form.copy(orientation = it)) },
        )

        DshToggleRow(
            title = tr("自适应"),
            subtitle = tr("按当前窗口比例自动适配副屏分辨率"),
            checked = form.adaptive,
            enabled = enabled,
            onCheckedChange = { edit("adaptive", form.copy(adaptive = it)) },
        )

        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            VirtualNumberField(
                label = tr("宽度（像素，0 为自动）"),
                value = form.widthPx,
                enabled = enabled,
                modifier = Modifier.weight(1f),
            ) { edit("widthPx", form.copy(widthPx = it)) }
            VirtualNumberField(
                label = tr("高度（像素，0 为自动）"),
                value = form.heightPx,
                enabled = enabled,
                modifier = Modifier.weight(1f),
            ) { edit("heightPx", form.copy(heightPx = it)) }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            VirtualNumberField(
                label = tr("DPI（0 为自动）"),
                value = form.densityDpi,
                enabled = enabled,
                modifier = Modifier.weight(1f),
            ) { edit("densityDpi", form.copy(densityDpi = it)) }
            VirtualNumberField(
                label = tr("悬浮小窗宽度（像素，0 为自动）"),
                value = form.overlayWidthPx,
                enabled = enabled,
                modifier = Modifier.weight(1f),
            ) { edit("overlayWidthPx", form.copy(overlayWidthPx = it)) }
        }
        if (!numbersValid) {
            DshInlineAlert(tr("参数无效"), tr("以上数值需为非负整数"), isDanger = true)
        }
        DshPrimaryButton(
            text = tr("保存副屏设置"),
            icon = DshIcons.Save,
            enabled = enabled && payload != null && payload.length() > 0,
            glow = false,
            onClick = { payload?.takeIf { it.length() > 0 }?.let { dirty = emptySet(); save(it) } },
        )
    }
}

@Composable
private fun VirtualNumberField(
    label: String,
    value: String,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    onChange: (String) -> Unit,
) {
    DshTextField(
        value = value,
        onValueChange = { next -> if (next.length <= 5 && next.all { it in '0'..'9' }) onChange(next) },
        label = label,
        enabled = enabled,
        singleLine = true,
        isError = value.nonNegativeInt() == null,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        modifier = modifier,
    )
}
