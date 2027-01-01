package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/** 原版 Porcelain Studio 全套设计令牌（严格对齐 src/styles.css 的浅/深双套变量）。 */
@Immutable
internal data class DshPalette(
    val isDark: Boolean,
    val appearance: LauncherAppearance,
    val bg: Color,
    val surface: Color,
    val surfaceMuted: Color,
    val surfaceHover: Color,
    val surfaceSunken: Color,
    val headerBg: Color,
    val bgScrim: Color,
    val ink: Color,
    val muted: Color,
    val fieldLabel: Color,
    val iconMuted: Color,
    val brandBg: Color,
    val iconSolidBg: Color,
    val line: Color,
    val lineStrong: Color,
    val lineHover: Color,
    val lineFaint: Color,
    val track: Color,
    val dotIdle: Color,
    val switchOff: Color,
    val switchKnob: Color,
    val accent: Color,
    val accentHover: Color,
    val onAccent: Color,
    val accentSoft: Color,
    val accentLine: Color,
    val accentGlow: Color,
    val green: Color,
    val greenSoft: Color,
    val greenLine: Color,
    val amber: Color,
    val amberSoft: Color,
    val amberLine: Color,
    val amberText: Color,
    val amberDot: Color,
    val red: Color,
    val redSoft: Color,
    val redLine: Color,
    val redText: Color,
    val dangerLine: Color,
    val toastBg: Color,
    val toastLine: Color,
    val toastSuccess: Color,
    val toastError: Color,
    val toastInfo: Color,
    val cardBg: Color,
    val cardInk: Color,
    val cardMuted: Color,
    val borderColor: Color,
    val specularEdge: Color,
    val glassSpecularTop: Color,
    val glassSpecularBottom: Color,
    val glassTintOverlay: Color,
) {
    val controlAlpha: Float get() = appearance.controlOpacity / 100f
    val cardAlpha: Float get() = appearance.cardOpacity / 100f
    val effectiveControlAlpha: Float get() = (cardAlpha * controlAlpha).coerceIn(0.28f, 1f)
}

internal val LocalDshPalette = staticCompositionLocalOf<DshPalette> {
    buildDshPalette(dark = false, appearance = LauncherAppearance())
}

internal fun buildDshPalette(dark: Boolean, appearance: LauncherAppearance): DshPalette {
    val clean = appearance.sanitized()
    val preset = clean.accentPreset
    val accentHex = clean.effectiveAccentHex(dark)
    val accentRgb = DshColorMath.parseRgb(accentHex)
    val customAccentActive = clean.accentSource != AccentSource.PRESET &&
        DshColorMath.normalizeHex(if (clean.accentSource == AccentSource.CUSTOM) clean.customAccentHex else clean.adaptiveAccentHex) != null

    val accent = Color(DshColorMath.parseArgb(accentHex))
    val onAccent = Color(DshColorMath.pickOnColorArgb(accentRgb))
    val accentHover = Color(
        DshColorMath.mixArgb(
            (0xFF shl 24) or (accentRgb and 0xFFFFFF),
            if (dark) 0xFFFFFFFF.toInt() else 0xFF000000.toInt(),
            0.16f,
        ),
    )
    val accentSoft = if (customAccentActive) {
        Color(DshColorMath.parseArgb(accentHex, if (dark) 0.22f else 0.14f))
    } else {
        Color(DshColorMath.parseArgb(if (dark) preset.darkSoftHex else preset.lightSoftHex))
    }
    val accentLine = if (customAccentActive) {
        Color(DshColorMath.parseArgb(accentHex, if (dark) 0.48f else 0.38f))
    } else {
        Color(DshColorMath.parseArgb(if (dark) preset.darkLineHex else preset.lightLineHex))
    }

    val baseBg = Color(if (dark) 0xFF111315 else 0xFFF3F5F8)
    val baseSurface = Color(if (dark) 0xFF181D24 else 0xFFFFFFFF)
    val baseInk = clean.customTextHex?.let { Color(DshColorMath.parseArgb(it)) }
        ?: Color(if (dark) 0xFFEDF2F7 else 0xFF131B26)
    val baseMuted = clean.customTextHex?.let { Color(DshColorMath.parseArgb(it, 0.68f)) }
        ?: Color(if (dark) 0xFF9AA7B8 else 0xFF5D6A7C)

    val cardAlpha = clean.cardOpacity / 100f
    val customCardHex = clean.cardColorHex
    val cardBaseRgb = customCardHex?.let { DshColorMath.parseRgb(it) }
    val cardBg = if (customCardHex != null) Color(DshColorMath.parseArgb(customCardHex, cardAlpha))
    else baseSurface.copy(alpha = cardAlpha)

    val cardInk: Color
    val cardMuted: Color
    if (clean.customTextHex != null) {
        cardInk = baseInk
        cardMuted = baseMuted
    } else if (cardBaseRgb != null) {
        val lightCard = DshColorMath.isLightSurface(cardBaseRgb)
        cardInk = Color(if (lightCard) 0xFF17202B else 0xFFF4F7FB)
        cardMuted = Color(if (lightCard) 0xFF475362 else 0xFFC3CBD5)
    } else {
        cardInk = baseInk
        cardMuted = baseMuted
    }

    val customBorder = clean.borderColorHex?.let { Color(DshColorMath.parseArgb(it)) }
    return DshPalette(
        isDark = dark,
        appearance = clean,
        bg = baseBg,
        surface = baseSurface,
        surfaceMuted = Color(if (dark) 0xFF202832 else 0xFFEEF2F7),
        surfaceHover = Color(if (dark) 0xFF1D242E else 0xFFF7F9FC),
        surfaceSunken = Color(if (dark) 0xFF131820 else 0xFFF8FAFC),
        headerBg = Color(if (dark) 0xEB111315 else 0xEBFFFFFF),
        bgScrim = Color(if (dark) 0x52080E18 else 0x33080E18),
        ink = baseInk,
        muted = baseMuted,
        fieldLabel = Color(if (dark) 0xFFB8C4D4 else 0xFF3B4758),
        iconMuted = Color(if (dark) 0xFF8492A4 else 0xFF8492A6),
        brandBg = Color(if (dark) 0xFF252F3D else 0xFF17202B),
        iconSolidBg = Color(if (dark) 0xFF222C3A else 0xFF1B2432),
        line = Color(if (dark) 0xFF28313E else 0xFFE2E8F0),
        lineStrong = Color(if (dark) 0xFF394656 else 0xFFCBD5E1),
        lineHover = Color(if (dark) 0xFF526278 else 0xFF94A3B8),
        lineFaint = Color(if (dark) 0xFF222A35 else 0xFFEDF1F6),
        track = Color(if (dark) 0xFF242D38 else 0xFFE2E8F0),
        dotIdle = Color(if (dark) 0xFF6B7888 else 0xFF94A3B8),
        switchOff = Color(if (dark) 0xFF485464 else 0xFFCBD5E1),
        switchKnob = Color(if (dark) 0xFFF8FAFC else 0xFFFFFFFF),
        accent = accent,
        accentHover = accentHover,
        onAccent = onAccent,
        accentSoft = accentSoft,
        accentLine = accentLine,
        accentGlow = Color(0xFF38BDF8),
        green = Color(if (dark) 0xFF4FD199 else 0xFF157F52),
        greenSoft = Color(if (dark) 0xFF123124 else 0xFFE6F6EE),
        greenLine = Color(if (dark) 0xFF235740 else 0xFFBFE6D5),
        amber = Color(if (dark) 0xFFF3BD5E else 0xFFA36200),
        amberSoft = Color(if (dark) 0xFF332610 else 0xFFFFF4DD),
        amberLine = Color(if (dark) 0xFF5E4418 else 0xFFF3D79D),
        amberText = Color(if (dark) 0xFFF5D292 else 0xFF7C4D08),
        amberDot = Color(if (dark) 0xFFF3BD5E else 0xFFD98B00),
        red = Color(if (dark) 0xFFFF8E8E else 0xFFC23333),
        redSoft = Color(if (dark) 0xFF381C1E else 0xFFFDECEC),
        redLine = Color(if (dark) 0xFF6E3134 else 0xFFF2C0C0),
        redText = Color(if (dark) 0xFFFFB4B4 else 0xFF942626),
        dangerLine = Color(if (dark) 0xFF6B3033 else 0xFFEFC1C1),
        toastBg = Color(if (dark) 0xFF202833 else 0xFF18202C),
        toastLine = Color(if (dark) 0xFF394656 else 0xFF313C4D),
        toastSuccess = Color(0xFF6EE7B7),
        toastError = Color(0xFFFCA5A5),
        toastInfo = Color(0xFF93C5FD),
        cardBg = cardBg,
        cardInk = cardInk,
        cardMuted = cardMuted,
        borderColor = customBorder ?: accent,
        specularEdge = Color.White.copy(alpha = if (dark) 0.08f else 0.72f),
        glassSpecularTop = Color.White.copy(alpha = if (dark) 0.28f else 0.88f),
        glassSpecularBottom = accent.copy(alpha = if (dark) 0.24f else 0.26f),
        glassTintOverlay = Color.White.copy(alpha = if (dark) 0.055f else 0.22f),
    )
}

private val DshShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(18.dp),
    extraLarge = RoundedCornerShape(22.dp),
)

@Composable
internal fun DshTheme(dark: Boolean, appearance: LauncherAppearance, content: @Composable () -> Unit) {
    val palette = buildDshPalette(dark, appearance)
    val reducedMotion = rememberSystemReducedMotion()
    val scheme = if (dark) {
        darkColorScheme(
            primary = palette.accent,
            onPrimary = palette.onAccent,
            primaryContainer = palette.accentSoft,
            onPrimaryContainer = palette.ink,
            secondary = palette.green,
            onSecondary = Color(0xFF0B1F16),
            secondaryContainer = palette.surfaceMuted,
            onSecondaryContainer = palette.ink,
            background = palette.bg,
            onBackground = palette.ink,
            surface = palette.surface,
            onSurface = palette.ink,
            surfaceVariant = palette.surfaceMuted,
            onSurfaceVariant = palette.muted,
            surfaceContainerLowest = palette.surfaceSunken,
            surfaceContainerLow = palette.surface,
            surfaceContainer = palette.surface,
            surfaceContainerHigh = palette.surfaceMuted,
            outline = palette.lineStrong,
            outlineVariant = palette.line,
            error = palette.red,
            onError = Color.White,
            errorContainer = palette.redSoft,
            onErrorContainer = palette.redText,
        )
    } else {
        lightColorScheme(
            primary = palette.accent,
            onPrimary = palette.onAccent,
            primaryContainer = palette.accentSoft,
            onPrimaryContainer = palette.ink,
            secondary = palette.green,
            onSecondary = Color.White,
            secondaryContainer = palette.surfaceMuted,
            onSecondaryContainer = palette.ink,
            background = palette.bg,
            onBackground = palette.ink,
            surface = palette.surface,
            onSurface = palette.ink,
            surfaceVariant = palette.surfaceMuted,
            onSurfaceVariant = palette.muted,
            surfaceContainerLowest = palette.surfaceSunken,
            surfaceContainerLow = palette.surface,
            surfaceContainer = palette.surface,
            surfaceContainerHigh = palette.surfaceMuted,
            outline = palette.lineStrong,
            outlineVariant = palette.line,
            error = palette.red,
            onError = Color.White,
            errorContainer = palette.redSoft,
            onErrorContainer = palette.redText,
        )
    }
    CompositionLocalProvider(
        LocalDshPalette provides palette,
        LocalDshReducedMotion provides reducedMotion,
    ) {
        MaterialTheme(colorScheme = scheme, shapes = DshShapes, content = content)
    }
}
