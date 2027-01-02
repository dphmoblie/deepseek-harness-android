package io.deepseekharness.mobile.launcher

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.widget.VideoView
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.deepseekharness.mobile.AppLanguage
import io.deepseekharness.mobile.R
import io.deepseekharness.mobile.accessibility.MainScreenTaskHudSnapshot
import io.deepseekharness.mobile.accessibility.MainScreenTaskPhase
import io.deepseekharness.mobile.runtime.RuntimePhase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.roundToInt

/** 四芒星矢量（与原版 WhaleMascot.tsx 的 FourPointStar 路径逐字一致）。 */
@Composable
internal fun FourPointStar(size: Dp = 14.dp, tint: Color = LocalDshPalette.current.accent, modifier: Modifier = Modifier) {
    Canvas(modifier.size(size)) {
        val sx = this.size.width / 24f
        val sy = this.size.height / 24f
        val p = Path().apply {
            moveTo(12f * sx, 1.5f * sy)
            cubicTo(13.1f * sx, 7.4f * sy, 16.6f * sx, 10.9f * sy, 22.5f * sx, 12f * sy)
            cubicTo(16.6f * sx, 13.1f * sy, 13.1f * sx, 16.6f * sy, 12f * sx, 22.5f * sy)
            cubicTo(10.9f * sx, 16.6f * sy, 7.4f * sx, 13.1f * sy, 1.5f * sx, 12f * sy)
            cubicTo(7.4f * sx, 10.9f * sy, 10.9f * sx, 7.4f * sy, 12f * sx, 1.5f * sy)
            close()
        }
        drawPath(p, color = tint)
    }
}

/** 原生壁纸背景层：图片在后台线程降采样解码，视频用原生 VideoView 静音循环并随生命周期自动暂停。 */
@Composable
internal fun DshWallpaperLayer(context: Context, appearance: LauncherAppearance) {
    val palette = LocalDshPalette.current
    val uriString = appearance.backgroundUri ?: return

    Box(Modifier.fillMaxSize()) {
        if (appearance.isVideoBackground) {
            val owner = LocalLifecycleOwner.current
            var player by remember(uriString) { mutableStateOf<VideoView?>(null) }
            DisposableEffect(owner, player) {
                val observer = LifecycleEventObserver { _, event ->
                    when (event) {
                        Lifecycle.Event.ON_PAUSE -> runCatching { player?.pause() }
                        Lifecycle.Event.ON_RESUME -> if (appearance.richEffects) runCatching { player?.start() }
                        else -> Unit
                    }
                }
                owner.lifecycle.addObserver(observer)
                onDispose {
                    owner.lifecycle.removeObserver(observer)
                    runCatching { player?.stopPlayback() }
                }
            }
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    VideoView(ctx).apply {
                        setOnPreparedListener { mp ->
                            mp.isLooping = true
                            mp.setVolume(0f, 0f)
                            if (appearance.richEffects) start() else seekTo(1)
                        }
                        setOnErrorListener { _, _, _ -> true }
                        setVideoURI(Uri.parse(uriString))
                        player = this
                    }
                },
                update = { view ->
                    if (appearance.richEffects && !view.isPlaying) runCatching { view.start() }
                    else if (!appearance.richEffects && view.isPlaying) runCatching { view.pause() }
                },
            )
        } else {
            var bitmap by remember(uriString) { mutableStateOf<Bitmap?>(null) }
            LaunchedEffect(uriString) {
                bitmap = withContext(Dispatchers.IO) {
                    LauncherAppearanceStore.decodeSampledBitmap(context, uriString, maxEdge = 1600)
                }
            }
            DisposableEffect(bitmap) {
                val active = bitmap
                onDispose { active?.recycle() }
            }
            bitmap?.takeIf { !it.isRecycled }?.let { bmp ->
                Image(
                    bitmap = bmp.asImageBitmap(),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
        Box(Modifier.fillMaxSize().background(palette.bgScrim))
    }
}

/** 深海生物荧光极光氛围层：所有动画值延迟到绘制/图层阶段读取，保持 0 重组开销。 */
@Composable
internal fun DeepSeaAtmosphere() {
    val palette = LocalDshPalette.current
    val reducedMotion = LocalDshReducedMotion.current
    if (!palette.appearance.richEffects || reducedMotion) return
    val infinite = rememberInfiniteTransition(label = "deepsea")
    val driftA = infinite.animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(16_000, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "orbA",
    )
    val driftB = infinite.animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(20_000, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "orbB",
    )
    val driftC = infinite.animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(18_000, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "orbC",
    )
    val twinkle1 = infinite.animateFloat(
        initialValue = 0.14f, targetValue = 0.42f,
        animationSpec = infiniteRepeatable(tween(2200, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "spark1",
    )
    val twinkle2 = infinite.animateFloat(
        initialValue = 0.40f, targetValue = 0.12f,
        animationSpec = infiniteRepeatable(tween(2600, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "spark2",
    )
    val orbAlphaA = if (palette.isDark) 0.34f else 0.25f
    val orbAlphaB = if (palette.isDark) 0.24f else 0.19f
    val orbAlphaC = if (palette.isDark) 0.22f else 0.16f
    val orbColorA = Color(DshColorMath.mixArgb(palette.accent.toArgb(), palette.accentGlow.toArgb(), 0.30f))
    val orbColorB = Color(DshColorMath.mixArgb(palette.accent.toArgb(), palette.green.toArgb(), 0.55f))

    Box(Modifier.fillMaxSize()) {
        Canvas(Modifier.fillMaxSize()) {
            val w = size.width
            val h = size.height
            val cA = Offset(w * (0.08f + 0.12f * driftA.value), h * (0.03f + 0.05f * driftA.value))
            drawCircle(
                brush = Brush.radialGradient(listOf(orbColorA.copy(alpha = orbAlphaA), Color.Transparent), center = cA, radius = w * 0.62f),
                radius = w * 0.62f,
                center = cA,
            )
            val cB = Offset(w * (0.96f - 0.10f * driftB.value), h * (0.28f + 0.08f * driftB.value))
            drawCircle(
                brush = Brush.radialGradient(listOf(orbColorB.copy(alpha = orbAlphaB), Color.Transparent), center = cB, radius = w * 0.55f),
                radius = w * 0.55f,
                center = cB,
            )
            val cC = Offset(w * (0.35f + 0.16f * driftC.value), h * (0.94f - 0.06f * driftC.value))
            drawCircle(
                brush = Brush.radialGradient(listOf(palette.accent.copy(alpha = orbAlphaC), Color.Transparent), center = cC, radius = w * 0.60f),
                radius = w * 0.60f,
                center = cC,
            )
        }
        FourPointStar(
            11.dp, palette.accent,
            Modifier.align(Alignment.TopEnd).padding(top = 84.dp, end = 34.dp).graphicsLayer { alpha = twinkle1.value },
        )
        FourPointStar(
            9.dp, palette.accent,
            Modifier.align(Alignment.CenterStart).padding(start = 18.dp).graphicsLayer { alpha = twinkle2.value },
        )
        FourPointStar(
            13.dp, palette.accent,
            Modifier.align(Alignment.BottomEnd).padding(bottom = 124.dp, end = 48.dp).graphicsLayer { alpha = twinkle1.value * 0.85f },
        )
    }
}

/** 渐隐流光圆角边框：仅在 Canvas 绘制阶段读取相位，0 重组。 */
@Composable
internal fun BoxScope.CardSilkBorderOverlay(
    radius: Dp,
    color: Color,
    strokeWidth: Dp,
    intensity: Float,
    durationMs: Int,
    modifier: Modifier = Modifier,
) {
    val infinite = rememberInfiniteTransition(label = "silk")
    val phase = infinite.animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(durationMs, easing = LinearEasing), RepeatMode.Restart),
        label = "silkPhase",
    )
    Canvas(modifier.matchParentSize()) {
        val w = strokeWidth.toPx()
        val inset = w / 2f
        val r = radius.toPx()
        val rect = Rect(inset, inset, size.width - inset, size.height - inset)
        if (rect.width <= 0f || rect.height <= 0f) return@Canvas
        val outline = Path().apply { addRoundRect(RoundRect(rect, CornerRadius(r, r))) }
        drawPath(outline, color = color.copy(alpha = 0.24f * intensity), style = Stroke(width = w))

        val measure = PathMeasure().apply { setPath(outline, forceClosed = true) }
        val total = measure.length
        if (total <= 1f) return@Canvas
        val p = phase.value

        fun drawSegment(startFrac: Float, lenFrac: Float, strokeColor: Color, widthScale: Float = 1f) {
            val s = ((startFrac % 1f) + 1f) % 1f * total
            val len = (lenFrac.coerceIn(0.01f, 0.99f)) * total
            val seg = Path()
            if (s + len <= total) {
                measure.getSegment(s, s + len, seg, true)
            } else {
                measure.getSegment(s, total, seg, true)
                measure.getSegment(0f, s + len - total, seg, true)
            }
            drawPath(seg, color = strokeColor, style = Stroke(width = w * widthScale, cap = StrokeCap.Round))
        }

        drawSegment(p, 0.23f, color.copy(alpha = 0.14f * intensity))
        drawSegment(p + 0.05f, 0.18f, color.copy(alpha = 0.28f * intensity))
        drawSegment(p + 0.11f, 0.12f, color.copy(alpha = 0.54f * intensity))
        drawSegment(p + 0.16f, 0.07f, color.copy(alpha = 0.85f * intensity), 1.15f)
        drawSegment(p + 0.19f, 0.035f, Color.White.copy(alpha = 0.62f * intensity), 1.15f)
        drawSegment(p + 0.56f, 0.08f, color.copy(alpha = 0.28f * intensity))
    }
}

/** 柔光呼吸边框绘制层：仅在 Canvas 阶段读取透明度，0 重组。 */
@Composable
internal fun BoxScope.CardBreatheBorderOverlay(
    radius: Dp,
    color: Color,
    strokeWidth: Dp,
    intensity: Float,
    durationMs: Int,
) {
    val infinite = rememberInfiniteTransition(label = "breathe")
    val alphaState = infinite.animateFloat(
        initialValue = 0.22f, targetValue = 0.88f,
        animationSpec = infiniteRepeatable(tween(durationMs / 2, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "breatheAlpha",
    )
    Canvas(Modifier.matchParentSize()) {
        val w = strokeWidth.toPx()
        val inset = w / 2f
        val r = radius.toPx()
        drawRoundRect(
            color = color.copy(alpha = (alphaState.value * intensity).coerceIn(0.18f, 0.92f)),
            topLeft = Offset(inset, inset),
            size = androidx.compose.ui.geometry.Size(size.width - w, size.height - w),
            cornerRadius = CornerRadius(r, r),
            style = Stroke(width = w),
        )
    }
}

/** 亚克力角落四芒星装饰（graphicsLayer 驱动透明度，0 重组）。 */
@Composable
internal fun BoxScope.CardCornerSparklesOverlay(color: Color = LocalDshPalette.current.borderColor) {
    val infinite = rememberInfiniteTransition(label = "cornerSpark")
    val a = infinite.animateFloat(
        initialValue = 0.28f, targetValue = 0.88f,
        animationSpec = infiniteRepeatable(tween(1500, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "starA",
    )
    val b = infinite.animateFloat(
        initialValue = 0.82f, targetValue = 0.22f,
        animationSpec = infiniteRepeatable(tween(1800, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "starB",
    )
    FourPointStar(
        13.dp, color,
        Modifier.align(Alignment.TopEnd).padding(top = 6.dp, end = 12.dp).graphicsLayer { alpha = a.value },
    )
    FourPointStar(
        10.dp, LocalDshPalette.current.amberDot,
        Modifier.align(Alignment.BottomStart).padding(bottom = 6.dp, start = 14.dp).graphicsLayer { alpha = b.value },
    )
}

/** Porcelain Studio 统一卡片容器（对应 .settings-section / .launch-panel）。 */
@Composable
internal fun DshCard(
    modifier: Modifier = Modifier,
    focus: Boolean = false,
    tone: Color? = null,
    cornerRadius: Dp = if (focus) 20.dp else 18.dp,
    contentPadding: PaddingValues = PaddingValues(18.dp),
    verticalSpacing: Dp = 12.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = LocalDshPalette.current
    val app = palette.appearance
    val rich = app.richEffects && !LocalDshReducedMotion.current
    val applyEffect = rich && (focus || app.borderScope == CardBorderScope.ALL)
    val intensity = app.borderGlowIntensity / 100f
    val shape = RoundedCornerShape(cornerRadius)
    val panelTone = tone ?: palette.borderColor

    val staticBorder = when {
        applyEffect && app.borderEffect != CardBorderEffect.FROST -> BorderStroke(1.dp, panelTone.copy(alpha = 0.28f))
        focus -> BorderStroke(app.borderWidthDp.dp, panelTone.copy(alpha = if (palette.isDark) 0.44f else 0.34f))
        else -> BorderStroke(1.dp, palette.line)
    }

    val outerGlow = if (focus && rich && app.cardOpacity >= 95 && app.borderEffect == CardBorderEffect.BREATHE) {
        Modifier.padding(2.dp).border(
            width = app.borderWidthDp.dp,
            color = panelTone.copy(alpha = if (palette.isDark) 0.22f else 0.16f),
            shape = RoundedCornerShape(cornerRadius + 3.dp),
        ).padding(2.dp)
    } else Modifier

    val elevation = if (app.cardOpacity < 95) 0.dp else if (palette.isDark) 4.dp else 2.dp
    Box(modifier = modifier.fillMaxWidth().then(outerGlow)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .then(if (elevation > 0.dp) Modifier.shadow(elevation, shape, ambientColor = if (focus) panelTone else Color.Black, spotColor = if (focus) panelTone else Color.Black, clip = false) else Modifier)
                .dshLiquidGlass(
                    shape = shape,
                    surfaceColor = palette.cardBg,
                    refractionScale = if (focus) 1.0f else 0.72f,
                    highlightAlpha = if (focus) 1.0f else 0.75f,
                )
                .border(staticBorder, shape),
        ) {
            // 对齐 .launch-panel 的 135deg 浅色渐变与顶部 .launch-panel-sheen 光带
            if (focus) {
                Box(
                    Modifier
                        .matchParentSize()
                        .background(
                            Brush.linearGradient(
                                colors = listOf(
                                    panelTone.copy(alpha = if (palette.isDark) 0.15f else 0.11f),
                                    Color.Transparent,
                                ),
                                start = Offset.Zero,
                                end = Offset(900f, 900f),
                            ),
                        ),
                )
                Box(
                    Modifier
                        .fillMaxWidth(0.8f)
                        .height(1.5.dp)
                        .align(Alignment.TopCenter)
                        .background(
                            Brush.horizontalGradient(
                                listOf(Color.Transparent, panelTone.copy(alpha = (0.32f + intensity * 0.56f).coerceIn(0f, 0.9f)), Color.Transparent),
                            ),
                        ),
                )
            } else {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(1.dp)
                        .background(palette.specularEdge)
                        .align(Alignment.TopCenter),
                )
            }
            CompositionLocalProvider(LocalContentColor provides palette.cardInk) {
                Column(Modifier.fillMaxWidth().padding(contentPadding), verticalArrangement = Arrangement.spacedBy(verticalSpacing), content = content)
            }
            if (applyEffect && app.borderEffect == CardBorderEffect.SILK) {
                CardSilkBorderOverlay(
                    radius = cornerRadius,
                    color = panelTone,
                    strokeWidth = app.borderWidthDp.dp,
                    intensity = intensity,
                    durationMs = app.borderSpeed.silkMs,
                )
            } else if (applyEffect && app.borderEffect == CardBorderEffect.BREATHE) {
                CardBreatheBorderOverlay(
                    radius = cornerRadius,
                    color = panelTone,
                    strokeWidth = app.borderWidthDp.dp,
                    intensity = intensity,
                    durationMs = app.borderSpeed.breatheMs,
                )
            }
            if (applyEffect && app.borderSparkles) {
                CardCornerSparklesOverlay(panelTone)
            }
        }
    }
}

/** 原版品牌栏：app-mark 鲸鱼头像 + deepseek 字标 + HARNESS 小矩形深底徽标。 */
@Composable
internal fun DshBrandHeader(modifier: Modifier = Modifier) {
    val palette = LocalDshPalette.current
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        Box(
            Modifier
                .size(32.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(Brush.linearGradient(listOf(palette.brandBg, palette.accent.copy(alpha = 0.55f)))),
            contentAlignment = Alignment.Center,
        ) {
            Image(
                painter = painterResource(R.drawable.overlay_ball_mark),
                contentDescription = null,
                modifier = Modifier.size(26.dp).clip(RoundedCornerShape(6.dp)),
                contentScale = ContentScale.Crop,
            )
        }
        Text(
            "deepseek",
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            color = palette.ink,
        )
        Box(
            Modifier
                .clip(RoundedCornerShape(4.dp))
                .background(palette.brandBg)
                .padding(horizontal = 5.dp, vertical = 3.dp),
        ) {
            Text(
                "HARNESS",
                color = Color.White,
                fontSize = 9.sp,
                fontWeight = FontWeight.Bold,
                lineHeight = 9.sp,
            )
        }
    }
}

/** 运行时阶段状态胶囊（对应 PhaseBadge）。 */
@Composable
internal fun PhaseBadge(phase: RuntimePhase?, tr: (String) -> String) {
    val palette = LocalDshPalette.current
    val (label, bg, border, fg, dot) = when (phase) {
        RuntimePhase.RUNNING -> Quintuple("运行中", palette.greenSoft, palette.greenLine, palette.green, palette.green)
        RuntimePhase.READY -> Quintuple("已就绪", palette.greenSoft, palette.greenLine, palette.green, palette.green)
        RuntimePhase.DOWNLOADING, RuntimePhase.VERIFYING, RuntimePhase.EXTRACTING, RuntimePhase.PREPARING, RuntimePhase.STOPPING ->
            Quintuple(
                when (phase) {
                    RuntimePhase.DOWNLOADING -> "下载中"
                    RuntimePhase.VERIFYING -> "校验中"
                    RuntimePhase.EXTRACTING -> "解压中"
                    RuntimePhase.PREPARING -> "准备中"
                    else -> "停止中"
                },
                palette.amberSoft, palette.amberLine, palette.amberText, palette.amberDot,
            )
        RuntimePhase.ERROR -> Quintuple("异常", palette.redSoft, palette.redLine, palette.redText, palette.red)
        else -> Quintuple("未安装", palette.surface, palette.line, palette.muted, palette.dotIdle)
    }
    val translatedLabel = tr(label)
    Surface(
        modifier = Modifier.semantics(mergeDescendants = true) {
            stateDescription = translatedLabel
        },
        shape = RoundedCornerShape(999.dp),
        color = bg.copy(alpha = (bg.alpha * palette.controlAlpha).coerceIn(0.45f, 1f)),
        border = BorderStroke(1.dp, if (palette.appearance.isGlassActive) palette.glassSpecularTop.copy(alpha = 0.55f) else border),
    ) {
        Row(
            Modifier.heightIn(min = 28.dp).padding(horizontal = 10.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(Modifier.size(7.dp).clip(CircleShape).background(dot))
            Text(translatedLabel, color = fg, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
        }
    }
}

private data class Quintuple<A, B, C, D, E>(val a: A, val b: B, val c: C, val d: D, val e: E)

/** 渐变发光主操作按钮（对应 .button-primary + .button-cta-glow，Canvas 阶段读扫光，0 重组）。 */
@Composable
internal fun DshPrimaryButton(
    text: String,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    trailingIcon: ImageVector? = null,
    compact: Boolean = false,
    fullWidth: Boolean = true,
    glow: Boolean = !compact,
) {
    val palette = LocalDshPalette.current
    val rich = palette.appearance.richEffects && !LocalDshReducedMotion.current && enabled && glow
    val shape = RoundedCornerShape(12.dp)
    val sheen = if (rich) {
        val infinite = rememberInfiniteTransition(label = "ctaSheen")
        infinite.animateFloat(
            initialValue = -0.6f, targetValue = 1.6f,
            animationSpec = infiniteRepeatable(tween(3800, delayMillis = 800, easing = FastOutSlowInEasing), RepeatMode.Restart),
            label = "sheenPos",
        )
    } else null

    val endColor = Color(DshColorMath.mixArgb(palette.accent.toArgb(), palette.accentGlow.toArgb(), 0.18f))
    val brush = if (enabled) {
        Brush.linearGradient(
            colors = listOf(palette.accent.copy(alpha = palette.controlAlpha), endColor.copy(alpha = palette.controlAlpha)),
            start = Offset.Zero,
            end = Offset(600f, 300f),
        )
    } else {
        SolidColor(palette.surfaceMuted)
    }
    val fg = if (enabled) palette.onAccent else palette.muted
    val minH = if (compact) 36.dp else 46.dp
    val hPad = if (compact) 12.dp else 16.dp
    val vPad = if (compact) 7.dp else 11.dp
    val textSize = if (compact) 13.sp else 14.sp
    val widthMod = if (fullWidth) Modifier.fillMaxWidth() else Modifier

    Box(
        modifier = modifier
            .then(widthMod)
            .heightIn(min = minH)
            .then(if (enabled && glow) Modifier.shadow(6.dp, shape, ambientColor = palette.accent, spotColor = palette.accent) else Modifier)
            .clip(shape)
            .background(brush)
            .dshPressable(enabled = enabled, pressedScale = 0.97f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        if (enabled) {
            Canvas(Modifier.matchParentSize()) {
                val r = 12.dp.toPx()
                val cr = CornerRadius(r, r)
                drawRect(
                    color = Color.White.copy(alpha = 0.28f),
                    size = androidx.compose.ui.geometry.Size(size.width, 1.dp.toPx()),
                )
                if (palette.appearance.glassStyle == GlassStyle.LIQUID) {
                    val sw = 1.dp.toPx()
                    val inset = sw / 2f
                    drawRoundRect(
                        brush = Brush.linearGradient(
                            colors = listOf(
                                Color.White.copy(alpha = 0.42f),
                                Color.Transparent,
                                Color.White.copy(alpha = 0.18f),
                            ),
                            start = Offset.Zero,
                            end = Offset(size.width, size.height),
                        ),
                        topLeft = Offset(inset, inset),
                        size = androidx.compose.ui.geometry.Size(size.width - sw, size.height - sw),
                        cornerRadius = CornerRadius((r - inset).coerceAtLeast(0f), (r - inset).coerceAtLeast(0f)),
                        style = Stroke(width = sw),
                    )
                }
            }
        }
        if (sheen != null) {
            Canvas(Modifier.matchParentSize()) {
                val x = size.width * sheen.value
                val band = size.width * 0.28f
                drawRect(
                    brush = Brush.linearGradient(
                        colors = listOf(Color.Transparent, Color.White.copy(alpha = 0.28f), Color.Transparent),
                        start = Offset(x - band, 0f),
                        end = Offset(x + band, size.height),
                    ),
                )
            }
        }
        Row(
            Modifier.padding(horizontal = hPad, vertical = vPad),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            if (icon != null) Icon(icon, null, tint = fg, modifier = Modifier.size(if (compact) 16.dp else 18.dp))
            Text(text, color = fg, fontWeight = FontWeight.SemiBold, fontSize = textSize, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (trailingIcon != null) Icon(trailingIcon, null, tint = fg, modifier = Modifier.size(if (compact) 16.dp else 18.dp))
        }
    }
}

/** Porcelain 次级按钮（对应 .button-secondary）。 */
@Composable
internal fun DshSecondaryButton(
    text: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    compact: Boolean = false,
    fullWidth: Boolean = false,
) {
    val palette = LocalDshPalette.current
    val shape = RoundedCornerShape(12.dp)
    val fg = if (enabled) palette.accent else palette.muted
    val minH = if (compact) 36.dp else 44.dp
    val hPad = if (compact) 11.dp else 15.dp
    val vPad = if (compact) 7.dp else 10.dp
    val widthMod = if (fullWidth) Modifier.fillMaxWidth() else Modifier

    Box(
        modifier = modifier
            .then(widthMod)
            .heightIn(min = minH)
            .dshLiquidGlass(
                shape = shape,
                surfaceColor = palette.cardBg.copy(alpha = palette.effectiveControlAlpha),
                blurOverrideDp = (palette.appearance.effectiveBlurDp * 0.75f).roundToInt(),
                refractionScale = 0.55f,
                allowLens = false,
                highlightAlpha = 0.65f,
            )
            .border(
                BorderStroke(
                    1.dp,
                    if (!enabled) palette.line
                    else if (palette.appearance.glassStyle == GlassStyle.LIQUID) palette.glassSpecularTop.copy(alpha = if (palette.isDark) 0.24f else 0.68f)
                    else palette.accentLine,
                ),
                shape,
            )
            .dshPressable(enabled = enabled, pressedScale = 0.97f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier.padding(horizontal = hPad, vertical = vPad),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        ) {
            if (icon != null) Icon(icon, null, tint = fg, modifier = Modifier.size(if (compact) 15.dp else 17.dp))
            Text(text, color = fg, fontWeight = FontWeight.SemiBold, fontSize = if (compact) 12.5.sp else 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** 柔红危险次级按钮（对应 .button-danger-quiet）。 */
@Composable
internal fun DshDangerQuietButton(
    text: String,
    enabled: Boolean = true,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    compact: Boolean = false,
    fullWidth: Boolean = false,
) {
    val palette = LocalDshPalette.current
    val view = LocalView.current
    val fg = if (enabled) palette.red else palette.muted
    val minH = if (compact) 36.dp else 44.dp
    val widthMod = if (fullWidth) Modifier.fillMaxWidth() else Modifier

    Surface(
        onClick = {
            DshHaptics.perform(view, DshHapticKind.CLICK)
            onClick()
        },
        enabled = enabled,
        modifier = modifier.then(widthMod).heightIn(min = minH),
        shape = RoundedCornerShape(12.dp),
        color = if (enabled) palette.redSoft else palette.surfaceMuted,
        border = BorderStroke(1.dp, if (enabled) palette.dangerLine else palette.line),
    ) {
        Row(
            Modifier.padding(horizontal = if (compact) 11.dp else 15.dp, vertical = if (compact) 7.dp else 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        ) {
            if (icon != null) Icon(icon, null, tint = fg, modifier = Modifier.size(if (compact) 15.dp else 17.dp))
            Text(text, color = fg, fontWeight = FontWeight.SemiBold, fontSize = if (compact) 12.5.sp else 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** 方形圆角图标按钮（对应 .icon-button / .header-settings）。 */
@Composable
internal fun DshIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    mutedSurface: Boolean = false,
    tint: Color = LocalDshPalette.current.ink,
    size: Dp = 44.dp,
) {
    val palette = LocalDshPalette.current
    val shape = RoundedCornerShape(12.dp)
    val baseColor = if (mutedSurface) palette.surfaceMuted else palette.surface
    Box(
        modifier = modifier
            .size(size)
            .then(
                if (!mutedSurface) {
                    Modifier.dshLiquidGlass(
                        shape = shape,
                        surfaceColor = baseColor.copy(alpha = if (palette.appearance.isGlassActive) (palette.effectiveControlAlpha + 0.08f).coerceAtMost(1f) else 1f),
                        blurOverrideDp = (palette.appearance.effectiveBlurDp * 0.65f).roundToInt(),
                        allowLens = false,
                        highlightAlpha = 0.55f,
                    )
                } else {
                    Modifier
                        .clip(shape)
                        .background(baseColor.copy(alpha = if (palette.appearance.isGlassActive) (palette.effectiveControlAlpha + 0.06f).coerceAtMost(1f) else 1f))
                },
            )
            .border(
                1.dp,
                if (palette.appearance.glassStyle == GlassStyle.LIQUID && !mutedSurface) {
                    palette.glassSpecularTop.copy(alpha = if (palette.isDark) 0.24f else 0.72f)
                } else if (mutedSurface) Color.Transparent else palette.line,
                shape,
            )
            .dshPressable(
                enabled = enabled,
                pressedScale = 0.91f,
                haptic = DshHapticKind.TICK,
                role = Role.Button,
                onClickLabel = contentDescription,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription, tint = if (enabled) tint else palette.muted, modifier = Modifier.size(19.dp))
    }
}

/** 状态语义胶囊（对应 .status-chip）。 */
internal enum class DshChipTone { NEUTRAL, ACCENT, SUCCESS, AMBER, RED }

@Composable
internal fun DshStatusChip(text: String, tone: DshChipTone = DshChipTone.NEUTRAL, modifier: Modifier = Modifier) {
    val palette = LocalDshPalette.current
    val (bg, fg) = when (tone) {
        DshChipTone.SUCCESS -> palette.greenSoft to palette.green
        DshChipTone.ACCENT -> palette.accentSoft to palette.accent
        DshChipTone.AMBER -> palette.amberSoft to palette.amberText
        DshChipTone.RED -> palette.redSoft to palette.redText
        DshChipTone.NEUTRAL -> palette.surfaceMuted to palette.muted
    }
    Surface(modifier = modifier, shape = RoundedCornerShape(999.dp), color = bg) {
        Text(
            text,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
            color = fg,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** 卡片内部标准标题行（对应 .section-title + .section-icon）。 */
@Composable
internal fun DshSectionHeader(
    icon: ImageVector,
    title: String,
    subtitle: String? = null,
    chip: String? = null,
    chipTone: DshChipTone = DshChipTone.NEUTRAL,
    modifier: Modifier = Modifier,
) {
    val palette = LocalDshPalette.current
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            Box(
                Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(palette.accentSoft)
                    .border(1.dp, palette.accentLine, RoundedCornerShape(10.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, null, tint = palette.accent, modifier = Modifier.size(19.dp))
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, modifier = Modifier.semantics { heading() }, color = palette.cardInk, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                if (!subtitle.isNullOrBlank()) {
                    Text(subtitle, color = palette.cardMuted, fontSize = 12.sp, lineHeight = 17.sp)
                }
            }
        }
        if (!chip.isNullOrBlank()) {
            DshStatusChip(chip, chipTone, Modifier.padding(start = 51.dp))
        }
    }
}

/** Porcelain 自定义胶囊开关（对应 CSS .toggle-row input[role="switch"]）。 */
@Composable
internal fun DshSwitch(checked: Boolean, enabled: Boolean = true, modifier: Modifier = Modifier) {
    val palette = LocalDshPalette.current
    val trackColor by animateColorAsState(
        targetValue = if (checked) palette.accent else palette.switchOff,
        animationSpec = tween(200),
        label = "switchTrack",
    )
    val knobOffset by animateDpAsState(
        targetValue = if (checked) 20.dp else 0.dp,
        animationSpec = spring(dampingRatio = 0.68f, stiffness = Spring.StiffnessMedium),
        label = "switchKnob",
    )
    Box(
        modifier = modifier
            .size(width = 46.dp, height = 26.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(trackColor.copy(alpha = if (enabled) 1f else 0.52f))
            .padding(3.dp),
    ) {
        Box(
            Modifier
                .offset(x = knobOffset)
                .size(20.dp)
                .shadow(2.dp, CircleShape)
                .clip(CircleShape)
                .background(palette.switchKnob),
        )
    }
}

/** 标准设置开关行（对应 .toggle-row）。 */
@Composable
internal fun DshToggleRow(
    title: String,
    checked: Boolean,
    enabled: Boolean = true,
    subtitle: String? = null,
    errorNote: String? = null,
    showDivider: Boolean = true,
    onCheckedChange: (Boolean) -> Unit,
) {
    val palette = LocalDshPalette.current
    val view = LocalView.current
    Column(Modifier.fillMaxWidth()) {
        if (showDivider) HorizontalDivider(color = palette.line)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 54.dp)
                .toggleable(
                    value = checked,
                    enabled = enabled,
                    role = Role.Switch,
                    onValueChange = { next ->
                        DshHaptics.toggle(view, next)
                        onCheckedChange(next)
                    },
                )
                .padding(vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    title,
                    color = palette.cardInk.copy(alpha = if (enabled) 1f else 0.6f),
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                if (!subtitle.isNullOrBlank()) {
                    Text(subtitle, color = palette.cardMuted, fontSize = 11.5.sp, lineHeight = 16.sp)
                }
                if (!errorNote.isNullOrBlank()) {
                    Text(errorNote, color = palette.red, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
                }
            }
            DshSwitch(checked = checked, enabled = enabled)
        }
    }
}

/** 标准键值状态行（对应 .settings-status-row）。 */
@Composable
internal fun DshStatusRow(label: String, value: String, showDivider: Boolean = true, valueColor: Color? = null) {
    val palette = LocalDshPalette.current
    Column(Modifier.fillMaxWidth()) {
        if (showDivider) HorizontalDivider(color = palette.line)
        Row(
            Modifier.fillMaxWidth().padding(vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(label, color = palette.cardMuted, fontSize = 12.5.sp)
            Spacer(Modifier.width(12.dp))
            Text(
                value,
                color = valueColor ?: palette.cardInk,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** Porcelain 紧凑输入框（对应 .field input，替代笨重 M3 OutlinedTextField）。 */
@Composable
internal fun DshTextField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    label: String? = null,
    placeholder: String? = null,
    enabled: Boolean = true,
    singleLine: Boolean = true,
    isError: Boolean = false,
    errorText: String? = null,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    minHeight: Dp = 46.dp,
    trailing: (@Composable () -> Unit)? = null,
) {
    val palette = LocalDshPalette.current
    val focusManager = LocalFocusManager.current
    var focused by remember { mutableStateOf(false) }
    val borderColor by animateColorAsState(
        targetValue = when {
            isError -> palette.red
            focused -> palette.accent
            else -> palette.lineStrong
        },
        animationSpec = tween(150),
        label = "fieldBorder",
    )
    val resolvedActions = if (keyboardActions == KeyboardActions.Default) {
        KeyboardActions(
            onDone = { focusManager.clearFocus() },
            onSearch = { focusManager.clearFocus() },
        )
    } else {
        keyboardActions
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (!label.isNullOrBlank()) {
            Text(label, color = palette.fieldLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = minHeight)
                .then(
                    if (focused && !isError) {
                        Modifier.border(2.dp, palette.accentSoft, RoundedCornerShape(13.dp))
                    } else Modifier,
                )
                .clip(RoundedCornerShape(12.dp))
                .background(
                    if (focused) palette.surface.copy(alpha = (palette.controlAlpha + 0.10f).coerceAtMost(1f))
                    else palette.surfaceSunken.copy(alpha = palette.controlAlpha),
                )
                .border(1.dp, borderColor, RoundedCornerShape(12.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = if (singleLine) Alignment.CenterVertically else Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.weight(1f)) {
                if (value.isEmpty() && !placeholder.isNullOrBlank()) {
                    Text(placeholder, color = palette.muted, fontSize = 14.sp, maxLines = if (singleLine) 1 else 3)
                }
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    enabled = enabled,
                    singleLine = singleLine,
                    textStyle = TextStyle(color = palette.ink, fontSize = 14.sp, lineHeight = 20.sp),
                    cursorBrush = SolidColor(palette.accent),
                    visualTransformation = visualTransformation,
                    keyboardOptions = keyboardOptions,
                    keyboardActions = resolvedActions,
                    modifier = Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused },
                )
            }
            trailing?.invoke()
        }
        if (!errorText.isNullOrBlank()) {
            Text(errorText, color = palette.red, fontSize = 11.5.sp)
        }
    }
}

/** 统一搜索栏（对应 .settings-search 与 .plugin-search）。 */
@Composable
internal fun DshSearchBar(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    leadingSearchIcon: Boolean = false,
    filterActive: Boolean = false,
    onFilterClick: (() -> Unit)? = null,
    onSubmitClick: (() -> Unit)? = null,
    onClear: () -> Unit = { onValueChange("") },
) {
    val palette = LocalDshPalette.current
    val context = LocalContext.current
    val focusManager = LocalFocusManager.current
    val tr = remember(context) { LauncherText(context, AppLanguage.current(context))::tr }
    var focused by remember { mutableStateOf(false) }
    val ringColor by animateColorAsState(
        targetValue = if (focused) palette.accent else Color(DshColorMath.mixArgb(palette.accent.toArgb(), palette.line.toArgb(), 0.74f)),
        animationSpec = tween(150),
        label = "searchRing",
    )

    Box(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .dshLiquidGlass(
                shape = RoundedCornerShape(18.dp),
                surfaceColor = palette.cardBg.copy(alpha = palette.effectiveControlAlpha.coerceIn(0.36f, 1f)),
                refractionScale = 0.6f,
                allowLens = true,
                highlightAlpha = 0.7f,
            )
            .border(if (focused) 1.5.dp else 1.dp, ringColor, RoundedCornerShape(18.dp)),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .padding(start = 14.dp, end = 6.dp, top = 5.dp, bottom = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (leadingSearchIcon) {
                Icon(DshIcons.Search, null, tint = palette.muted, modifier = Modifier.size(18.dp))
            }
            Box(Modifier.weight(1f)) {
                if (value.isEmpty()) {
                    Text(placeholder, color = palette.muted, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                BasicTextField(
                    value = value,
                    onValueChange = { if (it.length <= 200) onValueChange(it) },
                    singleLine = true,
                    textStyle = TextStyle(color = palette.cardInk, fontSize = 14.sp),
                    cursorBrush = SolidColor(palette.accent),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = {
                        focusManager.clearFocus()
                        onSubmitClick?.invoke()
                    }),
                    modifier = Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused },
                )
            }
            if (value.isNotEmpty()) {
                val clearDesc = tr("清除搜索")
                Box(
                    Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .background(palette.surfaceMuted)
                        .dshPressable(pressedScale = 0.90f, haptic = DshHapticKind.TICK, role = Role.Button, onClickLabel = clearDesc, onClick = onClear),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(DshIcons.XClose, clearDesc, tint = palette.muted, modifier = Modifier.size(16.dp))
                }
            }
            if (onFilterClick != null) {
                val filterDesc = tr("筛选分类")
                Box(
                    Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .background(if (filterActive) palette.accentSoft else palette.surfaceMuted)
                        .border(1.dp, if (filterActive) palette.accentLine else Color.Transparent, CircleShape)
                        .dshPressable(pressedScale = 0.90f, haptic = DshHapticKind.TICK, role = Role.Button, onClickLabel = filterDesc, onClick = onFilterClick),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(DshIcons.Filter, filterDesc, tint = if (filterActive) palette.accent else palette.muted, modifier = Modifier.size(17.dp))
                }
            }
            if (onSubmitClick != null) {
                val submitDesc = tr("执行搜索")
                Box(
                    Modifier
                        .size(40.dp)
                        .clip(CircleShape)
                        .background(palette.accent)
                        .dshPressable(
                            pressedScale = 0.90f,
                            haptic = DshHapticKind.CLICK,
                            role = Role.Button,
                            onClickLabel = submitDesc,
                            onClick = {
                                focusManager.clearFocus()
                                onSubmitClick()
                            },
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(DshIcons.Search, submitDesc, tint = palette.onAccent, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

/** 分段胶囊选择器（对应 .segmented.has-pill / .fm-segments）。 */
@Composable
internal fun <T> DshSegmentedControl(
    options: List<Pair<T, String>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val palette = LocalDshPalette.current
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(palette.surfaceMuted.copy(alpha = if (palette.appearance.isGlassActive) (palette.controlAlpha * 0.85f).coerceIn(0.4f, 1f) else 1f))
            .border(1.dp, palette.line, RoundedCornerShape(14.dp))
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        options.forEach { (value, label) ->
            val active = value == selected
            val pillBg by animateColorAsState(
                targetValue = if (active) palette.surface.copy(alpha = if (palette.appearance.isGlassActive) 0.92f else 1f) else Color.Transparent,
                animationSpec = tween(150),
                label = "segPillBg",
            )
            val pillShape = RoundedCornerShape(11.dp)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 38.dp)
                    .then(if (active) Modifier.shadow(1.dp, pillShape, clip = false) else Modifier)
                    .clip(pillShape)
                    .background(pillBg)
                    .then(
                        if (active && palette.appearance.glassStyle == GlassStyle.LIQUID) {
                            Modifier.border(1.dp, palette.glassSpecularTop.copy(alpha = if (palette.isDark) 0.25f else 0.78f), pillShape)
                        } else Modifier,
                    )
                    .dshSelectable(
                        selected = active,
                        enabled = enabled,
                        pressedScale = 0.96f,
                        haptic = DshHapticKind.TICK,
                        role = Role.Tab,
                        onSelect = { onSelect(value) },
                    )
                    .padding(horizontal = 6.dp, vertical = 7.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    color = if (active) palette.ink else palette.muted,
                    fontSize = 13.sp,
                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** 内联提醒卡（对应 .inline-alert.warning / .danger）。 */
@Composable
internal fun DshInlineAlert(
    title: String,
    message: String,
    isDanger: Boolean = false,
    icon: ImageVector? = DshIcons.AlertTriangle,
    leadingContent: (@Composable () -> Unit)? = null,
    action: (@Composable () -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val palette = LocalDshPalette.current
    val bg = if (isDanger) palette.redSoft else palette.amberSoft
    val border = if (isDanger) palette.redLine else palette.amberLine
    val fg = if (isDanger) palette.redText else palette.amberText
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .semantics { liveRegion = LiveRegionMode.Polite },
        shape = RoundedCornerShape(12.dp),
        color = bg,
        border = BorderStroke(1.dp, border),
    ) {
        Column(Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (leadingContent != null) {
                    leadingContent()
                } else if (icon != null) {
                    Icon(icon, null, tint = fg, modifier = Modifier.padding(top = 1.dp).size(19.dp))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(title, color = fg, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                    Text(message, color = fg, fontSize = 12.5.sp, lineHeight = 18.sp)
                }
            }
            action?.invoke()
        }
    }
}

/** 原版二级/三级页面页头：左侧面包屑眉标 + 粗体标题，右侧 44dp 返回图标钮（对齐 SettingsPageFrame）。 */
@Composable
internal fun DshPageHeader(
    title: String,
    eyebrow: String? = null,
    backDescription: String,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalDshPalette.current
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(Modifier.weight(1f).padding(end = 12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (!eyebrow.isNullOrBlank()) {
                DshEyebrow(eyebrow)
            }
            Text(
                title,
                modifier = Modifier.semantics { heading() },
                color = palette.ink,
                fontSize = 25.sp,
                lineHeight = 30.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.5).sp,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        DshIconButton(
            icon = DshIcons.ArrowLeft,
            contentDescription = backDescription,
            onClick = onBack,
            tint = palette.ink,
        )
    }
}

/** 原版列表入口行（对应 .management-row）。当嵌入 DshLinkCard 内部时传 onClick = null 以消除重复嵌套点击焦点。 */
@Composable
internal fun DshRowItem(
    title: String,
    icon: ImageVector,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    badge: String? = null,
    iconTint: Color = LocalDshPalette.current.accent,
    iconBg: Color = LocalDshPalette.current.accentSoft,
) {
    val palette = LocalDshPalette.current
    val interactiveMod = if (onClick != null) {
        Modifier.dshPressable(pressedScale = 0.988f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = onClick)
    } else {
        Modifier
    }
    Row(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 66.dp)
            .then(interactiveMod)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(13.dp),
    ) {
        Box(
            Modifier.size(42.dp).clip(RoundedCornerShape(10.dp)).background(iconBg),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, null, tint = iconTint, modifier = Modifier.size(20.dp))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!subtitle.isNullOrBlank()) {
                val combined = if (!badge.isNullOrBlank()) "$subtitle · $badge" else subtitle
                Text(combined, color = palette.cardMuted, fontSize = 12.sp, lineHeight = 17.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = palette.muted, modifier = Modifier.size(18.dp))
    }
}

/** 带内部分组标题的卡片（对应 .management-list + .management-group-title）。 */
@Composable
internal fun DshManagementGroupCard(
    groupTitle: String,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = LocalDshPalette.current
    DshCard(modifier = modifier, contentPadding = PaddingValues(top = 13.dp, bottom = 2.dp), verticalSpacing = 0.dp) {
        Text(
            groupTitle,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp).semantics { heading() },
            color = palette.cardMuted,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
        )
        content()
    }
}

/** 独立单行入口卡片（用于版本管理总览与提示卡，外层单次合并语义节点，不产生双层点击）。 */
@Composable
internal fun DshLinkCard(
    title: String,
    icon: ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    badge: String? = null,
    accented: Boolean = false,
) {
    val palette = LocalDshPalette.current
    val shape = RoundedCornerShape(18.dp)
    val fill = if (accented) palette.accentSoft.copy(alpha = palette.cardAlpha) else palette.cardBg
    val borderColor = if (accented) palette.accentLine else palette.line
    Box(
        modifier = modifier
            .fillMaxWidth()
            .then(if (palette.appearance.cardOpacity >= 95 && !palette.isDark) Modifier.shadow(1.dp, shape, clip = false) else Modifier)
            .dshLiquidGlass(
                shape = shape,
                surfaceColor = fill,
                refractionScale = 0.7f,
                highlightAlpha = 0.75f,
            )
            .border(1.dp, borderColor, shape)
            .semantics(mergeDescendants = true) {}
            .dshPressable(pressedScale = 0.982f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = onClick),
    ) {
        DshRowItem(
            title = title,
            subtitle = subtitle,
            icon = icon,
            badge = badge,
            onClick = null,
            iconTint = palette.accent,
            iconBg = if (accented) palette.surface.copy(alpha = 0.88f) else palette.accentSoft,
        )
    }
}

/** 悬浮底部 Toast（对应 .toast，支持按压暂停倒计时、下滑/侧滑轻扫关闭与无障碍实时播报）。 */
@Composable
internal fun DshFloatingToast(
    message: String,
    isError: Boolean,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalDshPalette.current
    val context = LocalContext.current
    val view = LocalView.current
    val screenDensity = LocalDensity.current
    val tr = remember(context) { LauncherText(context, AppLanguage.current(context))::tr }
    val accent = if (isError) palette.toastError else palette.toastSuccess
    val icon = if (isError) DshIcons.AlertTriangle else DshIcons.CheckCircle
    val scope = rememberCoroutineScope()
    val dragX = remember(message, isError) { Animatable(0f) }
    val dragY = remember(message, isError) { Animatable(0f) }
    var dragging by remember(message, isError) { mutableStateOf(false) }

    val totalMs = if (isError) 6000L else 3600L
    var remainingMs by remember(message, isError) { mutableLongStateOf(totalMs) }
    LaunchedEffect(message, isError, dragging) {
        if (dragging) return@LaunchedEffect
        var lastTick = SystemClock.elapsedRealtime()
        while (remainingMs > 0L) {
            delay(40L)
            val now = SystemClock.elapsedRealtime()
            remainingMs = (remainingMs - (now - lastTick)).coerceAtLeast(0L)
            lastTick = now
        }
        if (!isError) onDismiss()
    }
    val progress = (remainingMs.toFloat() / totalMs.toFloat()).coerceIn(0f, 1f)
    val dismissPxX = with(screenDensity) { 84.dp.toPx() }
    val dismissPxY = with(screenDensity) { 42.dp.toPx() }

    val toastShape = RoundedCornerShape(14.dp)
    val toastBackdrop = LocalDshContentBackdrop.current ?: LocalDshBackdrop.current
    val closeDesc = tr("关闭提示")
    Box(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp)
            .offset { IntOffset(dragX.value.roundToInt(), dragY.value.roundToInt().coerceAtLeast(0)) }
            .graphicsLayer {
                val ratio = maxOf(abs(dragX.value) / (dismissPxX * 1.5f), dragY.value.coerceAtLeast(0f) / (dismissPxY * 1.8f))
                alpha = (1f - ratio).coerceIn(0.25f, 1f)
            }
            .pointerInput(message, isError) {
                detectDragGestures(
                    onDragStart = { dragging = true },
                    onDragCancel = {
                        dragging = false
                        scope.launch {
                            dragX.animateTo(0f, spring(stiffness = DSH_PRESS_STIFFNESS))
                        }
                        scope.launch {
                            dragY.animateTo(0f, spring(stiffness = DSH_PRESS_STIFFNESS))
                        }
                    },
                    onDragEnd = {
                        if (abs(dragX.value) >= dismissPxX || dragY.value >= dismissPxY) {
                            DshHaptics.perform(view, DshHapticKind.TICK)
                            onDismiss()
                        } else {
                            dragging = false
                            scope.launch {
                                dragX.animateTo(0f, spring(stiffness = DSH_PRESS_STIFFNESS))
                            }
                            scope.launch {
                                dragY.animateTo(0f, spring(stiffness = DSH_PRESS_STIFFNESS))
                            }
                        }
                    },
                    onDrag = { change, dragAmount ->
                        change.consume()
                        scope.launch {
                            dragX.snapTo(dragX.value + dragAmount.x)
                            dragY.snapTo((dragY.value + dragAmount.y).coerceAtLeast(-12f))
                        }
                    },
                )
            }
            .semantics {
                liveRegion = if (isError) LiveRegionMode.Assertive else LiveRegionMode.Polite
            }
            .dshLiquidGlass(
                shape = toastShape,
                surfaceColor = palette.toastBg.copy(alpha = 0.78f),
                backdrop = toastBackdrop,
                blurOverrideDp = 16,
                refractionScale = 0.8f,
                withShadow = true,
                highlightAlpha = 0.8f,
            )
            .border(1.dp, palette.toastLine.copy(alpha = 0.72f), toastShape),
    ) {
        Box(Modifier.fillMaxWidth()) {
            Row(
                Modifier.fillMaxWidth().padding(start = 12.dp, end = 6.dp, top = 10.dp, bottom = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(9.dp),
            ) {
                Icon(icon, null, tint = accent, modifier = Modifier.size(18.dp))
                Text(message, Modifier.weight(1f), color = Color.White, fontSize = 13.sp, lineHeight = 18.sp)
                if (actionLabel != null && onAction != null) {
                    Surface(
                        onClick = {
                            DshHaptics.perform(view, DshHapticKind.CLICK)
                            onAction()
                        },
                        shape = RoundedCornerShape(999.dp),
                        color = palette.toastBg,
                        border = BorderStroke(1.dp, palette.toastLine),
                    ) {
                        Text(actionLabel, Modifier.padding(horizontal = 9.dp, vertical = 5.dp), color = accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                Box(
                    Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .dshPressable(pressedScale = 0.90f, haptic = DshHapticKind.TICK, role = Role.Button, onClickLabel = closeDesc, onClick = onDismiss),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(DshIcons.XClose, closeDesc, tint = Color(0xFFB7C0CB), modifier = Modifier.size(16.dp))
                }
            }
            Canvas(Modifier.fillMaxWidth().height(2.5.dp).align(Alignment.BottomStart)) {
                drawRect(color = accent, size = androidx.compose.ui.geometry.Size(size.width * progress, size.height))
            }
        }
    }
}

/**
 * 应用内同步展示的「主屏无障碍 AI 任务实况进度卡」：
 * 与无障碍顶层实况胶囊共用同一份状态源与五态鲸鱼娘专属徽标，同时把所有受控状态词条纳入多语言构建扫描。
 */
@Composable
internal fun DshLiveMainScreenTaskCard(
    snapshot: MainScreenTaskHudSnapshot,
    tr: (String) -> String,
    onOpenChat: () -> Unit,
    onOpenTargets: () -> Unit,
    onPause: () -> Unit,
    onResume: () -> Unit,
    onStop: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (!snapshot.visible || snapshot.phase == MainScreenTaskPhase.IDLE) return
    val palette = LocalDshPalette.current
    var nowElapsed by remember(snapshot.startedAtElapsedMs, snapshot.phase) {
        mutableLongStateOf(SystemClock.elapsedRealtime())
    }
    LaunchedEffect(snapshot.visible, snapshot.phase) {
        while (snapshot.visible && snapshot.phase.isActive) {
            delay(1_000L)
            nowElapsed = SystemClock.elapsedRealtime()
        }
    }

    val (toneColor, chipTone, avatarRes) = when (snapshot.phase) {
        MainScreenTaskPhase.OBSERVING, MainScreenTaskPhase.ACTING ->
            Triple(palette.accent, DshChipTone.ACCENT, R.drawable.overlay_whale_working)
        MainScreenTaskPhase.THINKING ->
            Triple(palette.accent, DshChipTone.ACCENT, R.drawable.overlay_whale_thinking)
        MainScreenTaskPhase.PAUSED_OR_BLOCKED ->
            Triple(palette.amber, DshChipTone.AMBER, R.drawable.overlay_whale_alert)
        MainScreenTaskPhase.COMPLETED ->
            Triple(palette.green, DshChipTone.SUCCESS, R.drawable.overlay_whale_happy)
        MainScreenTaskPhase.FAILED ->
            Triple(palette.red, DshChipTone.RED, R.drawable.overlay_whale_alert)
        MainScreenTaskPhase.CANCELLED, MainScreenTaskPhase.IDLE ->
            Triple(palette.muted, DshChipTone.NEUTRAL, R.drawable.overlay_whale_peek)
    }

    val localizedTitle = tr(normalizeMainScreenHudKey(snapshot.titleKey))
    val localizedDetail = tr(normalizeMainScreenHudKey(snapshot.detailKey))
    val stepLabel = when {
        snapshot.stepTotal != null -> "${snapshot.stepDone}/${snapshot.stepTotal}"
        snapshot.stepDone > 0 -> "${tr("步骤")} ${snapshot.stepDone}"
        else -> null
    }
    val elapsedLabel = snapshot.formatElapsed(nowElapsed)

    DshCard(
        modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite },
        focus = snapshot.phase.isActive || snapshot.phase == MainScreenTaskPhase.PAUSED_OR_BLOCKED,
        tone = toneColor,
        contentPadding = PaddingValues(15.dp),
        verticalSpacing = 10.dp,
    ) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                Modifier
                    .size(42.dp)
                    .clip(CircleShape)
                    .border(1.8.dp, toneColor, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Image(
                    painter = painterResource(avatarRes),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize().clip(CircleShape),
                )
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                ) {
                    Text(
                        localizedTitle,
                        color = palette.cardInk,
                        fontSize = 14.5.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (stepLabel != null) {
                        DshStatusChip(stepLabel, chipTone)
                    }
                    Text(
                        elapsedLabel,
                        color = palette.cardMuted,
                        fontSize = 11.5.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
                Text(
                    localizedDetail,
                    color = if (snapshot.phase == MainScreenTaskPhase.PAUSED_OR_BLOCKED) palette.amberText
                    else if (snapshot.phase == MainScreenTaskPhase.FAILED) palette.redText
                    else palette.cardMuted,
                    fontSize = 12.5.sp,
                    lineHeight = 17.sp,
                )
            }
            if (!snapshot.phase.isActive) {
                DshIconButton(
                    icon = DshIcons.XClose,
                    contentDescription = tr("关闭提示"),
                    onClick = onDismiss,
                    mutedSurface = true,
                    size = 36.dp,
                )
            }
        }

        WhaleProgressTrack(progress = snapshot.progressFraction ?: if (snapshot.phase.isActive) null else 1f)

        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (snapshot.canPause) {
                DshSecondaryButton(
                    text = tr("暂停"),
                    compact = true,
                    modifier = Modifier.weight(1f),
                    onClick = onPause,
                )
            }
            if (snapshot.canResume) {
                DshPrimaryButton(
                    text = tr("继续"),
                    enabled = true,
                    compact = true,
                    glow = false,
                    modifier = Modifier.weight(1f),
                    onClick = onResume,
                )
            }
            if (snapshot.canStop) {
                DshDangerQuietButton(
                    text = tr("停止"),
                    compact = true,
                    modifier = Modifier.weight(1f),
                    onClick = onStop,
                )
            }
            val needsTargetSettings = snapshot.blockedCode in setOf(
                "ACCESSIBILITY_SERVICE_DISABLED",
                "AUTOMATION_TASK_SERVICE_DISCONNECTED",
                "ACCESSIBILITY_PACKAGE_DENIED",
                "AUTOMATION_TASK_PACKAGE_NOT_ALLOWED",
                "AUTOMATION_APP_NOT_ALLOWED",
            )
            if (needsTargetSettings) {
                DshSecondaryButton(
                    text = tr("无障碍与白名单"),
                    compact = true,
                    modifier = Modifier.weight(1f),
                    onClick = onOpenTargets,
                )
            }
            DshPrimaryButton(
                text = tr("打开对话"),
                enabled = true,
                compact = true,
                glow = false,
                modifier = Modifier.weight(1f),
                onClick = onOpenChat,
            )
        }
    }
}

/**
 * 显式穷举主屏任务状态机的全部受控中文键，确保 `generate-launcher-locales.mjs` 100% 扫描入五语词典。
 */
private fun normalizeMainScreenHudKey(raw: String): String = when (raw) {
    "AI 正在观察主屏" -> "AI 正在观察主屏"
    "AI 正在操作主屏" -> "AI 正在操作主屏"
    "AI 正在思考下一步" -> "AI 正在思考下一步"
    "AI 正在重新定位控件" -> "AI 正在重新定位控件"
    "无障碍工作流运行中" -> "无障碍工作流运行中"
    "AI 计划任务运行中" -> "AI 计划任务运行中"
    "计划任务已暂停保护" -> "计划任务已暂停保护"
    "计划任务已完成" -> "计划任务已完成"
    "计划任务已取消" -> "计划任务已取消"
    "计划任务未完成" -> "计划任务未完成"
    "主屏工作流运行中" -> "主屏工作流运行中"
    "主屏工作流已暂停" -> "主屏工作流已暂停"
    "等待 AI 协助接手" -> "等待 AI 协助接手"
    "主屏工作流已完成" -> "主屏工作流已完成"
    "主屏工作流已停止" -> "主屏工作流已停止"
    "主屏工作流未完成" -> "主屏工作流未完成"
    "主屏操作受阻" -> "主屏操作受阻"
    "主屏任务已完成" -> "主屏任务已完成"
    "AI 任务受阻" -> "AI 任务受阻"
    "AI 任务出错" -> "AI 任务出错"
    "任务已取消" -> "任务已取消"
    "本轮共执行步骤已完成，点按可返回对话验收" -> "本轮共执行步骤已完成，点按可返回对话验收"
    "AI 已完成当前轮次处理" -> "AI 已完成当前轮次处理"
    "本轮主屏操作已停止" -> "本轮主屏操作已停止"
    "等待确认或已达步数上限，请返回对话查看" -> "等待确认或已达步数上限，请返回对话查看"
    "本轮执行异常中断，请返回对话查看详情" -> "本轮执行异常中断，请返回对话查看详情"
    "正在截取屏幕画面分析界面" -> "正在截取屏幕画面分析界面"
    "已采集现场结果，正在推理下一步操作…" -> "已采集现场结果，正在推理下一步操作…"
    "正在确认当前前台应用" -> "正在确认当前前台应用"
    "正在读取当前界面控件树" -> "正在读取当前界面控件树"
    "正在打开目标应用" -> "正在打开目标应用"
    "已执行屏幕点击操作" -> "已执行屏幕点击操作"
    "已向输入框填入文本" -> "已向输入框填入文本"
    "已滚动当前应用页面" -> "已滚动当前应用页面"
    "已执行返回上一级" -> "已执行返回上一级"
    "正在等待界面加载稳定" -> "正在等待界面加载稳定"
    "已执行主屏交互动作" -> "已执行主屏交互动作"
    "动作频率受保护限制，稍候自动继续" -> "动作频率受保护限制，稍候自动继续"
    "目标控件未找到或界面已刷新，正在重新观察" -> "目标控件未找到或界面已刷新，正在重新观察"
    "计划执行中 · 准备点击目标控件" -> "计划执行中 · 准备点击目标控件"
    "计划执行中 · 准备输入文本" -> "计划执行中 · 准备输入文本"
    "计划执行中 · 准备滚动页面" -> "计划执行中 · 准备滚动页面"
    "计划执行中 · 准备返回上一页" -> "计划执行中 · 准备返回上一页"
    "计划执行中 · 等待界面变化" -> "计划执行中 · 等待界面变化"
    "按计划逐步校验执行中" -> "按计划逐步校验执行中"
    "全部计划步骤均已校验通过" -> "全部计划步骤均已校验通过"
    "剩余未执行步骤已安全跳过" -> "剩余未执行步骤已安全跳过"
    "正在按工作流节点自动执行" -> "正在按工作流节点自动执行"
    "点按继续可从当前节点恢复执行" -> "点按继续可从当前节点恢复执行"
    "本地节点未命中，正在等待 AI 限步恢复" -> "本地节点未命中，正在等待 AI 限步恢复"
    "全部工作流步骤执行结束" -> "全部工作流步骤执行结束"
    "已响应停止指令终止本轮回放" -> "已响应停止指令终止本轮回放"
    "工作流执行遇到异常停止" -> "工作流执行遇到异常停止"
    "请先在系统设置中开启 Harness 无障碍服务" -> "请先在系统设置中开启 Harness 无障碍服务"
    "当前应用不在无障碍白名单中，请回应用添加授权" -> "当前应用不在无障碍白名单中，请回应用添加授权"
    "检测到密码、验证码或支付敏感窗口，已暂停自动操作" -> "检测到密码、验证码或支付敏感窗口，已暂停自动操作"
    "设备处于锁屏状态，解锁后方可继续" -> "设备处于锁屏状态，解锁后方可继续"
    "当前窗口暂不可读，等待页面加载完成" -> "当前窗口暂不可读，等待页面加载完成"
    "目标控件拒绝了此次操作，等待 AI 调整方式" -> "目标控件拒绝了此次操作，等待 AI 调整方式"
    "前台应用已离开目标界面，等待重新确认" -> "前台应用已离开目标界面，等待重新确认"
    "界面在执行中发生变化，已暂停并等待重新确认" -> "界面在执行中发生变化，已暂停并等待重新确认"
    "上一步结果未确认生效，已停止盲目重试以防误触" -> "上一步结果未确认生效，已停止盲目重试以防误触"
    "自动化总开关未开启，请在自动化设置中启动" -> "自动化总开关未开启，请在自动化设置中启动"
    "该应用的自动化已被手动暂停" -> "该应用的自动化已被手动暂停"
    "操作受阻，点按返回对话查看具体原因" -> "操作受阻，点按返回对话查看具体原因"
    else -> raw.ifBlank { "AI 正在操作主屏" }
}

/** 小标题眉（对应 .eyebrow）。 */
@Composable
internal fun DshEyebrow(text: String) {
    Text(
        text = text.uppercase(),
        color = LocalDshPalette.current.accent,
        fontSize = 11.5.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.2.sp,
    )
}
