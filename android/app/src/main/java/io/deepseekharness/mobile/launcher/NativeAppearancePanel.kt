package io.deepseekharness.mobile.launcher

import android.os.Build
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.AppOrientationPreference
import io.deepseekharness.mobile.AppThemePreference
import io.deepseekharness.mobile.MainActivity
import io.deepseekharness.mobile.NavigationBarPreference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val QUICK_CUSTOM_COLORS = listOf(
    "#2F5FD0", "#0EA5E9", "#087F73", "#16A34A", "#B45C0A", "#E11D48", "#7C3AED", "#334155",
)

private val QUICK_CARD_COLORS = listOf(
    "#FFFFFF", "#F8FAFC", "#EEF4FF", "#181D24", "#0F172A", "#1E1B2E",
)

/**
 * 原生外观与显示三级页集合（1:1 还原 orig_appearance.png / orig_appearance_display.png / orig_appearance_bg.png）：
 * - scope = "display"：基础显示 + 界面方向 + 界面主题（含 AppearanceLivePreview 与强调色）
 * - scope = "background"：应用背景与卡片 + 实时预览 + 卡片不透明度/模糊 + 边框动效
 */
@Composable
internal fun NativeAppearancePanel(
    scopeMode: String,
    activity: MainActivity,
    appearance: LauncherAppearance,
    fontSize: Int,
    keepScreenAwake: Boolean,
    busy: Boolean,
    onChangeFontSize: (Int) -> Unit,
    onChangeKeepAwake: (Boolean) -> Unit,
    onUpdateAppearance: (LauncherAppearance) -> Unit,
    onPickWallpaper: () -> Unit,
    onClearWallpaper: () -> Unit,
    onResetAppearance: () -> Unit,
    tr: (String) -> String,
    redrawTheme: () -> Unit,
) {
    val palette = LocalDshPalette.current
    val scope = rememberCoroutineScope()
    var extracting by remember { mutableStateOf(false) }
    var hexInput by remember(appearance.customAccentHex) { mutableStateOf(appearance.customAccentHex.orEmpty()) }
    var textHexInput by remember(appearance.customTextHex) { mutableStateOf(appearance.customTextHex.orEmpty()) }
    var borderHexInput by remember(appearance.borderColorHex) { mutableStateOf(appearance.borderColorHex.orEmpty()) }
    var confirmReset by remember { mutableStateOf(false) }

    fun saveWindowPref(action: () -> Unit) {
        try {
            action()
            redrawTheme()
        } catch (_: Exception) {
            Toast.makeText(activity, tr("保存失败"), Toast.LENGTH_SHORT).show()
        }
    }

    if (scopeMode == "display") {
        // 卡 1：基础显示（对齐 orig_appearance_display.png 顶部卡）
        DshCard(contentPadding = PaddingValues(18.dp), verticalSpacing = 12.dp) {
            DshSectionHeader(
                icon = DshIcons.Terminal,
                title = tr("基础显示"),
                subtitle = tr("界面字号与屏幕常亮"),
            )
            SliderSetting(
                label = tr("字号"),
                valueLabel = "${fontSize}px",
                value = fontSize.toFloat(),
                range = 11f..24f,
                enabled = !busy,
                onValueChange = { onChangeFontSize(it.toInt().coerceIn(11, 24)) },
            )
            DshToggleRow(
                title = tr("保持屏幕常亮"),
                subtitle = tr("在启动器与对话页保持屏幕常亮"),
                checked = keepScreenAwake,
                enabled = !busy,
                onCheckedChange = onChangeKeepAwake,
            )
            DshToggleRow(
                title = tr("隐藏系统导航栏"),
                subtitle = tr("在启动器内自动隐藏底部系统导航条"),
                checked = NavigationBarPreference.isHidden(activity),
                onCheckedChange = { value -> saveWindowPref { NavigationBarPreference.change(activity, value) } },
            )
        }

        // 卡 2：界面方向
        DshCard(contentPadding = PaddingValues(18.dp), verticalSpacing = 12.dp) {
            DshSectionHeader(
                icon = DshIcons.Smartphone,
                title = tr("屏幕方向"),
                subtitle = tr("锁定启动器显示方向"),
            )
            val orientation = AppOrientationPreference.current(activity)
            ThemeOptionRow(
                options = listOf(
                    Triple(AppOrientationPreference.MODE_SYSTEM, tr("跟随系统"), DshIcons.Smartphone),
                    Triple(AppOrientationPreference.MODE_PORTRAIT, tr("竖屏"), DshIcons.Smartphone),
                    Triple(AppOrientationPreference.MODE_LANDSCAPE, tr("横屏"), DshIcons.Monitor),
                ),
                selected = orientation,
                onSelect = { mode ->
                    saveWindowPref {
                        AppOrientationPreference.change(
                            mode,
                            activity.requestedOrientation,
                            { activity.requestedOrientation = it },
                            { AppOrientationPreference.save(activity, it) },
                        )
                    }
                },
            )
        }

        // 卡 3：界面主题（对齐 orig_appearance_display.png 底部卡）
        DshCard(contentPadding = PaddingValues(18.dp), verticalSpacing = 14.dp) {
            DshSectionHeader(
                icon = DshIcons.Palette,
                title = tr("界面主题"),
                subtitle = tr("立即生效并保存"),
            )
            val themeMode = AppThemePreference.current(activity)
            ThemeOptionRow(
                options = listOf(
                    Triple(AppThemePreference.MODE_SYSTEM, tr("跟随系统"), DshIcons.Sun),
                    Triple(AppThemePreference.MODE_LIGHT, tr("浅色"), DshIcons.Sun),
                    Triple(AppThemePreference.MODE_DARK, tr("深色"), DshIcons.Moon),
                ),
                selected = themeMode,
                onSelect = { mode -> saveWindowPref { check(AppThemePreference.save(activity, mode)) } },
            )

            AppearanceLivePreview(palette = palette, tr = tr)

            HorizontalDivider(color = palette.lineFaint)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(tr("按钮与输入框"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                Text(tr("按钮与输入框底色透明度"), color = palette.cardMuted, fontSize = 12.sp)
            }
            SliderSetting(
                label = tr("按钮与输入框不透明度"),
                valueLabel = "${appearance.controlOpacity}%",
                value = appearance.controlOpacity.toFloat(),
                range = 40f..100f,
                onValueChange = { onUpdateAppearance(appearance.copy(controlOpacity = it.toInt())) },
            )

            DshToggleRow(
                title = tr("界面动效与鲸鱼娘互动"),
                subtitle = tr("开启后展示深海极光氛围、卡片流光与鲸鱼娘戳一戳彩蛋；极简模式更省电。"),
                checked = appearance.richEffects,
                onCheckedChange = { on ->
                    onUpdateAppearance(appearance.copy(visualEffects = if (on) VisualEffectsMode.RICH else VisualEffectsMode.MINIMAL))
                },
            )

            HorizontalDivider(color = palette.lineFaint)
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Text(tr("强调色"), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                Text(tr(appearance.accentLabel()), color = palette.cardMuted, fontSize = 12.sp)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                AccentPreset.entries.forEach { preset ->
                    val selected = appearance.accentSource == AccentSource.PRESET && appearance.accentPreset == preset
                    val swatchColor = Color(DshColorMath.parseArgb(if (palette.isDark) preset.darkHex else preset.lightHex))
                    Surface(
                        onClick = { onUpdateAppearance(appearance.copy(accentPreset = preset, accentSource = AccentSource.PRESET)) },
                        modifier = Modifier.weight(1f).heightIn(min = 42.dp),
                        shape = RoundedCornerShape(12.dp),
                        color = if (selected) palette.accentSoft else palette.surfaceSunken,
                        border = BorderStroke(1.dp, if (selected) palette.accent else palette.lineStrong),
                    ) {
                        Row(
                            Modifier.padding(horizontal = 6.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
                        ) {
                            Box(Modifier.size(11.dp).clip(CircleShape).background(swatchColor))
                            Text(tr(preset.label), color = if (selected) palette.accent else palette.muted, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        }
                    }
                }
            }
            SegmentedOptionRow(
                options = AccentSource.entries.map { it to tr(it.label) },
                selected = appearance.accentSource,
                onSelect = { source -> onUpdateAppearance(appearance.copy(accentSource = source)) },
            )

            if (appearance.accentSource == AccentSource.CUSTOM) {
                ColorSwatchGrid(QUICK_CUSTOM_COLORS, appearance.customAccentHex) { hex ->
                    hexInput = hex
                    onUpdateAppearance(appearance.copy(customAccentHex = hex, accentSource = AccentSource.CUSTOM))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
                    DshTextField(
                        value = hexInput,
                        onValueChange = { if (it.length <= 7) hexInput = it },
                        modifier = Modifier.weight(1f),
                        label = tr("自定义强调色 (#RRGGBB)"),
                        placeholder = "#2F5FD0",
                    )
                    DshSecondaryButton(
                        text = tr("应用"),
                        enabled = DshColorMath.normalizeHex(hexInput) != null,
                        onClick = {
                            DshColorMath.normalizeHex(hexInput)?.let { valid ->
                                onUpdateAppearance(appearance.copy(customAccentHex = valid, accentSource = AccentSource.CUSTOM))
                            }
                        },
                    )
                }
            } else if (appearance.accentSource == AccentSource.ADAPTIVE) {
                Text(
                    appearance.adaptiveAccentHex?.let { "${tr("已提取背景主色：")}$it" } ?: tr("尚未提取背景主色，请先选择背景图或视频。"),
                    fontSize = 12.sp,
                    color = palette.cardMuted,
                )
                DshSecondaryButton(
                    text = tr(if (extracting) "正在提取…" else "从背景提取强调色"),
                    enabled = appearance.hasBackground && !extracting,
                    fullWidth = true,
                    onClick = {
                        extracting = true
                        scope.launch {
                            val extracted = withContext(Dispatchers.IO) {
                                LauncherAppearanceStore.extractAdaptiveAccent(activity, appearance)
                            }
                            extracting = false
                            if (extracted != null) {
                                onUpdateAppearance(appearance.copy(adaptiveAccentHex = extracted, accentSource = AccentSource.ADAPTIVE))
                            } else {
                                Toast.makeText(activity, tr("未能从当前背景提取合适颜色"), Toast.LENGTH_SHORT).show()
                            }
                        }
                    },
                )
            }
        }
        return
    }

    // scope == "background"（对齐 orig_appearance_bg.png）
    DshCard(contentPadding = PaddingValues(18.dp), verticalSpacing = 14.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(tr("应用背景与卡片"), color = palette.cardInk, fontSize = 15.5.sp, fontWeight = FontWeight.Bold)
            Text(tr("背景仅保存在本机"), color = palette.cardMuted, fontSize = 12.sp)
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(tr("背景图片或视频"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
            DshSecondaryButton(text = tr("选择背景文件"), onClick = onPickWallpaper, compact = true)
            Text(
                when {
                    appearance.isVideoBackground -> tr("当前背景：视频")
                    appearance.hasBackground -> tr("当前背景：图片")
                    else -> tr("支持图片/视频，最大 50 MB")
                },
                color = palette.cardMuted,
                fontSize = 12.sp,
            )
            DshSecondaryButton(
                text = tr("清除背景"),
                icon = DshIcons.Clean,
                enabled = appearance.hasBackground,
                fullWidth = true,
                onClick = onClearWallpaper,
            )
        }

        AppearanceLivePreview(palette = palette, tr = tr)

        HorizontalDivider(color = palette.lineFaint)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Text(tr("玻璃质感"), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                Text(
                    tr(if (appearance.isLiquidGlass) "液态折射已开启" else appearance.glassStyle.label),
                    fontSize = 12.sp,
                    color = palette.accent,
                    fontWeight = FontWeight.Medium,
                )
            }
            SegmentedOptionRow(
                options = GlassStyle.entries.map { it to tr(it.label) },
                selected = appearance.glassStyle,
                onSelect = { style -> onUpdateAppearance(appearance.copy(glassStyle = style)) },
            )
            Text(tr("快捷玻璃预设"), fontSize = 12.sp, color = palette.cardMuted)
            val glassPresets = listOf(
                GlassPreset("经典瓷白", GlassStyle.NONE, 100, 100, 0, 0),
                GlassPreset("柔雾磨砂", GlassStyle.FROST, 72, 86, 14, 30),
                GlassPreset("液态玻璃", GlassStyle.LIQUID, 62, 84, 14, 75),
                GlassPreset("极透晶钻", GlassStyle.LIQUID, 42, 72, 18, 95),
            )
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                glassPresets.forEach { preset ->
                    val active = appearance.glassStyle == preset.style &&
                        appearance.cardOpacity == preset.cardOpacity &&
                        appearance.controlOpacity == preset.controlOpacity &&
                        appearance.cardBlurDp == preset.blurDp
                    Surface(
                        onClick = {
                            onUpdateAppearance(
                                appearance.copy(
                                    glassStyle = preset.style,
                                    cardOpacity = preset.cardOpacity,
                                    controlOpacity = preset.controlOpacity,
                                    cardBlurDp = preset.blurDp,
                                    liquidRefraction = preset.refraction,
                                ),
                            )
                        },
                        modifier = Modifier.weight(1f).heightIn(min = 38.dp),
                        shape = RoundedCornerShape(10.dp),
                        color = if (active) palette.accentSoft else palette.surfaceSunken,
                        border = BorderStroke(1.dp, if (active) palette.accent else palette.lineStrong),
                    ) {
                        Box(Modifier.padding(horizontal = 4.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                            Text(
                                tr(preset.label),
                                color = if (active) palette.accent else palette.cardInk,
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
        }

        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.weight(1f)) {
                SliderSetting(
                    label = tr("卡片不透明度"),
                    valueLabel = "${appearance.cardOpacity}%",
                    value = appearance.cardOpacity.toFloat(),
                    range = 30f..100f,
                    onValueChange = { onUpdateAppearance(appearance.copy(cardOpacity = it.toInt())) },
                )
            }
            Box(Modifier.weight(1f)) {
                SliderSetting(
                    label = tr("卡片背景模糊"),
                    valueLabel = "${appearance.cardBlurDp}px",
                    value = appearance.cardBlurDp.toFloat(),
                    range = 0f..24f,
                    onValueChange = { onUpdateAppearance(appearance.copy(cardBlurDp = it.toInt())) },
                )
            }
        }
        SliderSetting(
            label = tr("控件不透明度"),
            valueLabel = "${appearance.controlOpacity}%",
            value = appearance.controlOpacity.toFloat(),
            range = 40f..100f,
            onValueChange = { onUpdateAppearance(appearance.copy(controlOpacity = it.toInt())) },
        )
        if (appearance.glassStyle == GlassStyle.LIQUID) {
            SliderSetting(
                label = tr("液态折射强度"),
                valueLabel = "${appearance.liquidRefraction}%",
                value = appearance.liquidRefraction.toFloat(),
                range = 0f..100f,
                onValueChange = { onUpdateAppearance(appearance.copy(liquidRefraction = it.toInt())) },
            )
        }
        if (Build.VERSION.SDK_INT < 31) {
            Text(tr("实时背景模糊需 Android 12+，液态玻璃光学折射需 Android 13+，当前系统自动降级为高光半透明。"), fontSize = 11.5.sp, color = palette.cardMuted)
        } else if (Build.VERSION.SDK_INT < 33) {
            Text(tr("当前系统已启用背景模糊；液态玻璃光学折射需 Android 13 及以上。"), fontSize = 11.5.sp, color = palette.cardMuted)
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(tr("卡片背景色"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
            ColorSwatchGrid(QUICK_CARD_COLORS, appearance.cardColorHex) { hex ->
                onUpdateAppearance(appearance.copy(cardColorHex = hex))
            }
            if (appearance.cardColorHex != null) {
                DshSecondaryButton(tr("恢复默认卡片底色"), compact = true, onClick = { onUpdateAppearance(appearance.copy(cardColorHex = null)) })
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(tr("自定义文字颜色"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
                DshTextField(
                    value = textHexInput,
                    onValueChange = { if (it.length <= 7) textHexInput = it },
                    modifier = Modifier.weight(1f),
                    label = tr("文字色 (#RRGGBB，留空跟随主题)"),
                    placeholder = "#131B26",
                )
                DshSecondaryButton(
                    text = tr("应用"),
                    enabled = textHexInput.isBlank() || DshColorMath.normalizeHex(textHexInput) != null,
                    onClick = { onUpdateAppearance(appearance.copy(customTextHex = DshColorMath.normalizeHex(textHexInput))) },
                )
            }
        }

        HorizontalDivider(color = palette.lineFaint)
        Text(tr("卡片边框动效"), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        SegmentedOptionRow(
            options = CardBorderEffect.entries.map { it to tr(it.label) },
            selected = appearance.borderEffect,
            onSelect = { effect -> onUpdateAppearance(appearance.copy(borderEffect = effect)) },
        )
        Text(tr("动效节奏"), fontSize = 12.sp, color = palette.cardMuted)
        SegmentedOptionRow(
            options = CardBorderSpeed.entries.map { it to tr(it.label) },
            selected = appearance.borderSpeed,
            onSelect = { speed -> onUpdateAppearance(appearance.copy(borderSpeed = speed)) },
        )
        Text(tr("边框粗细"), fontSize = 12.sp, color = palette.cardMuted)
        SegmentedOptionRow(
            options = listOf(1f to tr("纤细 1dp"), 1.5f to tr("标准 1.5dp"), 2f to tr("清晰 2dp")),
            selected = appearance.borderWidthDp,
            onSelect = { w -> onUpdateAppearance(appearance.copy(borderWidthDp = w)) },
        )
        Text(tr("作用范围"), fontSize = 12.sp, color = palette.cardMuted)
        SegmentedOptionRow(
            options = CardBorderScope.entries.map { it to tr(it.label) },
            selected = appearance.borderScope,
            onSelect = { scopeVal -> onUpdateAppearance(appearance.copy(borderScope = scopeVal)) },
        )
        SliderSetting(
            label = tr("边框光效强度"),
            valueLabel = "${appearance.borderGlowIntensity}%",
            value = appearance.borderGlowIntensity.toFloat(),
            range = 20f..100f,
            onValueChange = { onUpdateAppearance(appearance.copy(borderGlowIntensity = it.toInt())) },
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
            DshTextField(
                value = borderHexInput,
                onValueChange = { if (it.length <= 7) borderHexInput = it },
                modifier = Modifier.weight(1f),
                label = tr("边框颜色 (#RRGGBB，留空随强调色)"),
            )
            DshSecondaryButton(
                text = tr("应用"),
                enabled = borderHexInput.isBlank() || DshColorMath.normalizeHex(borderHexInput) != null,
                onClick = { onUpdateAppearance(appearance.copy(borderColorHex = DshColorMath.normalizeHex(borderHexInput))) },
            )
        }
        DshToggleRow(
            title = tr("亚克力角落四芒星点缀"),
            checked = appearance.borderSparkles,
            onCheckedChange = { on -> onUpdateAppearance(appearance.copy(borderSparkles = on)) },
        )

        DshSecondaryButton(tr("使用默认"), fullWidth = true, onClick = { confirmReset = true })
    }

    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            title = { Text(tr("恢复默认外观"), fontWeight = FontWeight.Bold) },
            text = { Text(tr("将重置启动器强调色、背景壁纸、卡片透明度与边框动效，不影响应用内对话页设置。")) },
            confirmButton = { TextButton(onClick = { confirmReset = false; onResetAppearance() }) { Text(tr("确认")) } },
            dismissButton = { TextButton(onClick = { confirmReset = false }) { Text(tr("取消")) } },
        )
    }
}

private data class GlassPreset(
    val label: String,
    val style: GlassStyle,
    val cardOpacity: Int,
    val controlOpacity: Int,
    val blurDp: Int,
    val refraction: Int,
)

/** 实时外观预览卡（内置独立 BackdropHost，使滑杆拖动时斜纹与光球实时呈现真实模糊与液态折射）。 */
@Composable
private fun AppearanceLivePreview(palette: DshPalette, tr: (String) -> String) {
    DshGlassBackdropHost(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .border(1.dp, palette.accentLine, RoundedCornerShape(18.dp)),
        backdropContent = {
            Box(Modifier.matchParentSize().background(palette.surfaceSunken))
            Canvas(Modifier.matchParentSize()) {
                val step = 18.dp.toPx()
                val stripe = palette.accent.copy(alpha = if (palette.isDark) 0.34f else 0.24f)
                var x = -size.height
                while (x < size.width + size.height) {
                    drawLine(stripe, Offset(x, 0f), Offset(x + size.height, size.height), strokeWidth = 6.dp.toPx())
                    x += step
                }
                drawCircle(
                    brush = androidx.compose.ui.graphics.Brush.radialGradient(
                        colors = listOf(palette.accentGlow.copy(alpha = if (palette.isDark) 0.42f else 0.30f), Color.Transparent),
                        center = Offset(size.width * 0.82f, size.height * 0.22f),
                        radius = size.width * 0.42f,
                    ),
                    center = Offset(size.width * 0.82f, size.height * 0.22f),
                    radius = size.width * 0.42f,
                )
            }
        },
    ) {
        Box(Modifier.padding(12.dp)) {
            DshCard(focus = true, cornerRadius = 15.dp, contentPadding = PaddingValues(14.dp), verticalSpacing = 10.dp) {
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(if (palette.isDark) DshIcons.Moon else DshIcons.Sun, null, tint = palette.cardInk, modifier = Modifier.size(16.dp))
                        Text(
                            "${tr("当前显示：")}${tr(if (palette.isDark) "深色" else "浅色")}",
                            color = palette.cardInk,
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp,
                        )
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Box(Modifier.size(9.dp).clip(CircleShape).background(palette.accent))
                        Text(tr(palette.appearance.accentLabel()), fontSize = 12.sp, color = palette.cardMuted)
                    }
                }
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(palette.surface.copy(alpha = palette.effectiveControlAlpha))
                            .border(1.dp, palette.accentLine, RoundedCornerShape(12.dp))
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(DshIcons.Search, null, tint = palette.muted, modifier = Modifier.size(16.dp))
                        Text(tr("搜索会话"), fontSize = 13.sp, color = palette.cardInk)
                    }
                    DshPrimaryButton(text = "Aa", enabled = true, onClick = {}, compact = false, fullWidth = false, glow = false)
                }
            }
        }
    }
}

@Composable
private fun <T> ThemeOptionRow(options: List<Triple<T, String, ImageVector>>, selected: T, onSelect: (T) -> Unit) {
    val palette = LocalDshPalette.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        options.forEach { (value, label, icon) ->
            val active = value == selected
            Surface(
                onClick = { onSelect(value) },
                modifier = Modifier.weight(1f).heightIn(min = 44.dp),
                shape = RoundedCornerShape(12.dp),
                color = if (active) palette.accentSoft else palette.surfaceSunken,
                border = BorderStroke(1.dp, if (active) palette.accent else palette.lineStrong),
            ) {
                Row(
                    Modifier.padding(horizontal = 8.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
                ) {
                    Icon(icon, null, tint = if (active) palette.accent else palette.cardInk, modifier = Modifier.size(15.dp))
                    Text(
                        label,
                        color = if (active) palette.accent else palette.cardInk,
                        fontSize = 12.5.sp,
                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

@Composable
private fun <T> SegmentedOptionRow(options: List<Pair<T, String>>, selected: T, onSelect: (T) -> Unit) {
    DshSegmentedControl(options = options, selected = selected, onSelect = onSelect)
}

@Composable
private fun ColorSwatchGrid(hexes: List<String>, selectedHex: String?, onSelect: (String) -> Unit) {
    val palette = LocalDshPalette.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        hexes.forEach { hex ->
            val selected = selectedHex.equals(hex, ignoreCase = true)
            val color = Color(DshColorMath.parseArgb(hex))
            Box(
                modifier = Modifier
                    .size(30.dp)
                    .clip(CircleShape)
                    .background(color)
                    .border(if (selected) 2.5.dp else 1.dp, if (selected) palette.ink else palette.lineStrong, CircleShape)
                    .clickable { onSelect(hex) },
                contentAlignment = Alignment.Center,
            ) {
                if (selected) {
                    Icon(Icons.Default.Check, null, tint = Color(DshColorMath.pickOnColorArgb(DshColorMath.parseRgb(hex))), modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

@Composable
private fun SliderSetting(
    label: String,
    valueLabel: String,
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    enabled: Boolean = true,
    onValueChange: (Float) -> Unit,
) {
    val palette = LocalDshPalette.current
    var draft by remember(value) { mutableFloatStateOf(value) }
    Column(Modifier.fillMaxWidth()) {
        Text(label, color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
        Text(valueLabel, color = palette.cardMuted, fontSize = 12.sp)
        Slider(
            value = draft,
            onValueChange = { draft = it },
            valueRange = range,
            enabled = enabled,
            onValueChangeFinished = { onValueChange(draft) },
        )
    }
}
