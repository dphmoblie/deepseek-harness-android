package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp
import com.kyant.backdrop.Backdrop
import com.kyant.backdrop.backdrops.layerBackdrop
import com.kyant.backdrop.backdrops.rememberLayerBackdrop
import com.kyant.backdrop.drawBackdrop
import com.kyant.backdrop.effects.blur
import com.kyant.backdrop.effects.lens
import com.kyant.backdrop.effects.vibrancy
import com.kyant.backdrop.highlight.Highlight
import com.kyant.backdrop.shadow.Shadow

/** 背景层（极光/壁纸/预览斜纹），供卡片、搜索栏、按钮等采样。 */
internal val LocalDshBackdrop = compositionLocalOf<Backdrop?> { null }

/** 滚动内容层（页面主体 + 所有卡片），供悬浮液态玻璃底栏与 Toast 实时折射采样。 */
internal val LocalDshContentBackdrop = compositionLocalOf<Backdrop?> { null }

/**
 * 基于 Kyant0/AndroidLiquidGlass（io.github.kyant0:backdrop:1.0.4）的背景宿主。
 * 仅作纯绘制层捕获，不拦截触摸事件、不修改语义树。
 */
@Composable
internal fun DshGlassBackdropHost(
    modifier: Modifier = Modifier,
    backdropContent: @Composable BoxScope.() -> Unit,
    content: @Composable BoxScope.() -> Unit,
) {
    val backdrop = rememberLayerBackdrop()
    Box(modifier = modifier) {
        Box(
            modifier = Modifier
                .matchParentSize()
                .layerBackdrop(backdrop),
            content = backdropContent,
        )
        CompositionLocalProvider(LocalDshBackdrop provides backdrop) {
            content()
        }
    }
}

/**
 * 统一的液态玻璃绘制修饰器：
 * - `GlassStyle.NONE` 或无 backdrop 时：零额外图层开销，回落为普通圆角底色；
 * - Android 12+（API 31+）：库内部自动启用 `vibrancy()` 与 `blur()`；
 * - Android 13+（API 33+）：库内部自动启用 AGSL `lens()`（弯月面折射、深度感与色散）；
 * - Android 8–11：自动跳过 `RenderEffect`/`RuntimeShader`，保持清晰半透明着墨与高光描边，不影响任何交互逻辑。
 */
@Composable
internal fun Modifier.dshLiquidGlass(
    shape: Shape,
    surfaceColor: Color,
    backdrop: Backdrop? = LocalDshBackdrop.current,
    blurOverrideDp: Int? = null,
    refractionScale: Float = 1f,
    allowLens: Boolean = true,
    withShadow: Boolean = false,
    highlightAlpha: Float = 1f,
): Modifier {
    val palette = LocalDshPalette.current
    val app = palette.appearance
    if (backdrop == null || app.glassStyle == GlassStyle.NONE) {
        return this.clip(shape).background(surfaceColor)
    }

    val blurDp = (blurOverrideDp ?: app.effectiveBlurDp).coerceIn(0, 24)
    val useLens = allowLens && app.isLiquidGlass && app.liquidRefraction > 0
    val refr = (app.liquidRefraction / 100f) * refractionScale.coerceIn(0f, 1.5f)
    val hlAlpha = (if (app.glassStyle == GlassStyle.LIQUID) 0.85f else 0.55f) * highlightAlpha
    val safeHlAlpha = hlAlpha.coerceIn(0f, 1f)

    return this.drawBackdrop(
        backdrop = backdrop,
        shape = { shape },
        effects = {
            vibrancy()
            if (blurDp > 0) {
                blur(blurDp.dp.toPx())
            }
            if (useLens && refr > 0.01f) {
                lens(
                    refractionHeight = (8f + 16f * refr).dp.toPx(),
                    refractionAmount = (16f + 30f * refr).dp.toPx(),
                    depthEffect = true,
                    chromaticAberration = refr >= 0.3f,
                )
            }
        },
        highlight = {
            if (app.glassStyle == GlassStyle.LIQUID) {
                Highlight.Default.copy(alpha = safeHlAlpha)
            } else {
                Highlight.Ambient.copy(alpha = safeHlAlpha)
            }
        },
        shadow = if (withShadow) {
            { Shadow.Default }
        } else {
            null
        },
        onDrawSurface = {
            drawRect(surfaceColor)
        },
    )
}
