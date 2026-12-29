package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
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
    tr(when (v) { "off" -> "关闭"; "pull_back" -> "拉回"; "promote" -> "切换到主屏"; "auto" -> "自动"; "portrait" -> "竖屏"; "landscape" -> "横屏"; else -> v })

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
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(tr("副屏设置"))
        Button(onClick = open, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text(tr("打开原生副屏")) }
        Text(tr("预览模式"))
        Column {
            VirtualScreenPolicy.FRAME_MODES.keys.forEach { mode ->
                Choice(if (mode == "limited") tr("限帧") else mode, form.previewMode == mode, enabled) { edit("previewMode", form.copy(previewMode = mode)) }
            }
        }
        Text(tr("自动跟随"))
        Column {
            VirtualScreenPreferences.FOLLOW_VALUES.forEach { value ->
                Choice(trModeValue(value, tr), form.autoFollow == value, enabled) { edit("autoFollow", form.copy(autoFollow = value)) }
            }
        }
        Text(tr("屏幕方向"))
        Column {
            VirtualScreenPreferences.ORIENTATION_VALUES.forEach { value ->
                Choice(trModeValue(value, tr), form.orientation == value, enabled) { edit("orientation", form.copy(orientation = value)) }
            }
        }
        Toggle(tr("自适应"), form.adaptive, enabled) { edit("adaptive", form.copy(adaptive = it)) }
        NumberField(tr("宽度（像素，0 为自动）"), form.widthPx, enabled) { edit("widthPx", form.copy(widthPx = it)) }
        NumberField(tr("高度（像素，0 为自动）"), form.heightPx, enabled) { edit("heightPx", form.copy(heightPx = it)) }
        NumberField(tr("DPI（0 为自动）"), form.densityDpi, enabled) { edit("densityDpi", form.copy(densityDpi = it)) }
        NumberField(tr("悬浮小窗宽度（像素，0 为自动）"), form.overlayWidthPx, enabled) { edit("overlayWidthPx", form.copy(overlayWidthPx = it)) }
        if (!numbersValid) Text(tr("以上数值需为非负整数"), color = MaterialTheme.colorScheme.error)
        Button(
            onClick = { payload?.takeIf { it.length() > 0 }?.let { dirty = emptySet(); save(it) } },
            enabled = enabled && payload != null && payload.length() > 0,
            modifier = Modifier.fillMaxWidth(),
        ) { Text(tr("保存副屏设置")) }
    }
}

@Composable
private fun NumberField(label: String, value: String, enabled: Boolean, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = value, onValueChange = { next -> if (next.length <= 5 && next.all { it in '0'..'9' }) onChange(next) }, label = { Text(label) }, singleLine = true,
        enabled = enabled, isError = value.nonNegativeInt() == null,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
        modifier = Modifier.fillMaxWidth(),
    )
}
