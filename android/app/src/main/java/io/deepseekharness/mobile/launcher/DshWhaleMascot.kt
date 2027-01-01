package io.deepseekharness.mobile.launcher

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.*
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import io.deepseekharness.mobile.R
import io.deepseekharness.mobile.accessibility.MainScreenTaskPhase
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

internal enum class WhaleMood { IDLE, READY, RUNNING, BUSY, ERROR }

private val WHALE_LINES: Map<WhaleMood, List<String>> = mapOf(
    WhaleMood.READY to listOf(
        "本地待命中！今天绝不喊「服务器繁忙」~",
        "我去吃饭，测完告诉我就行 🍚",
        "小安卓举好啦，随时点「打开对话」出发！",
        "深度思考引擎已热机，本地小窝不排队 ✨",
        "写代码、装插件还是摸鱼聊天？鲸鱼娘都陪你~",
    ),
    WhaleMood.RUNNING to listOf(
        "咕噜咕噜，本机服务全速运转中 🫧",
        "我去吃饭，测完告诉我就行 🍚",
        "鲸鱼娘正守着本地端口，灵感随时直达！",
        "不用挤公网服务器的感觉真清爽~",
    ),
    WhaleMood.BUSY to listOf(
        "先炫口白米饭补充 Token，马上好 🍚",
        "正在深海搬运运行环境，马上就好 🫧",
        "咕噜咕噜加速中，请给鲸鱼娘一点时间~",
    ),
    WhaleMood.ERROR to listOf(
        "呜呜网线好像松啦，鲸鱼娘这就帮你查！",
        "哎呀卡壳了…别慌，点下面鲸鱼娘陪你修好它！",
        "鲸鱼耳朵雷达检测到小状况，先看看排查提示吧~",
    ),
    WhaleMood.IDLE to listOf(
        "先小睡一会，装好环境记得喊我~",
        "欢迎登船！装好运行环境，鲸鱼娘就住进你手机啦 ✨",
        "装好 Ubuntu 小窝后，离线也能随时待命哦~",
    ),
)

private const val DIZZY_LINE = "呜哇别戳啦，鲸鱼耳朵要晃晕啦 💫"

/**
 * 首页常驻鲸鱼娘头像五态徽章解析器：
 * 优先级：戳一戳互动（晕眩 / 干饭思考 / 欢呼） > 主屏无障碍实况阶段 > 本机运行环境生命周期。
 */
internal fun resolveWhaleHeroBadgeDrawable(
    mood: WhaleMood,
    liveTaskPhase: MainScreenTaskPhase? = null,
    stopping: Boolean = false,
    dizzy: Boolean = false,
    bubbleText: String? = null,
): Int {
    if (dizzy) return R.drawable.overlay_whale_alert
    if (bubbleText != null) {
        return when {
            mood == WhaleMood.ERROR -> R.drawable.overlay_whale_alert
            bubbleText.contains("🍚") || bubbleText.contains("思考") || mood == WhaleMood.BUSY || stopping ->
                R.drawable.overlay_whale_thinking
            mood == WhaleMood.RUNNING -> R.drawable.overlay_whale_working
            else -> R.drawable.overlay_whale_happy
        }
    }
    if (liveTaskPhase != null && liveTaskPhase != MainScreenTaskPhase.IDLE) {
        return when (liveTaskPhase) {
            MainScreenTaskPhase.OBSERVING, MainScreenTaskPhase.ACTING -> R.drawable.overlay_whale_working
            MainScreenTaskPhase.THINKING -> R.drawable.overlay_whale_thinking
            MainScreenTaskPhase.PAUSED_OR_BLOCKED, MainScreenTaskPhase.FAILED -> R.drawable.overlay_whale_alert
            MainScreenTaskPhase.COMPLETED -> R.drawable.overlay_whale_happy
            MainScreenTaskPhase.CANCELLED, MainScreenTaskPhase.IDLE -> R.drawable.overlay_whale_peek
        }
    }
    if (stopping) return R.drawable.overlay_whale_thinking
    return when (mood) {
        WhaleMood.IDLE -> R.drawable.overlay_whale_peek
        WhaleMood.READY -> R.drawable.overlay_whale_happy
        WhaleMood.BUSY -> R.drawable.overlay_whale_thinking
        WhaleMood.RUNNING -> R.drawable.overlay_whale_working
        WhaleMood.ERROR -> R.drawable.overlay_whale_alert
    }
}

/**
 * 首页启动台「鲸鱼娘动态徽章」（100% 原生 Compose 还原 WhaleMascot.tsx 并联动五态徽章）：
 * 所有持续动画全部延后到 graphicsLayer / Canvas 绘制阶段读取，零每帧重组。
 */
@Composable
internal fun WhaleHeroBadge(
    mood: WhaleMood,
    tr: (String) -> String,
    modifier: Modifier = Modifier,
    liveTaskPhase: MainScreenTaskPhase? = null,
    stopping: Boolean = false,
) {
    val palette = LocalDshPalette.current
    val reducedMotion = LocalDshReducedMotion.current
    val rich = palette.appearance.richEffects && !reducedMotion
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()

    var pokeSeq by remember { mutableIntStateOf(0) }
    var dizzy by remember { mutableStateOf(false) }
    var bubbleText by remember { mutableStateOf<String?>(null) }
    val recentPokes = remember { ArrayDeque<Long>() }
    val cursors = remember { mutableMapOf<WhaleMood, Int>() }
    val bounce = remember { Animatable(1f) }
    val spin = remember { Animatable(0f) }
    val burst = remember { Animatable(1f) }
    val bubblePop = remember { Animatable(0f) }

    LaunchedEffect(pokeSeq) {
        if (pokeSeq == 0) return@LaunchedEffect
        bubblePop.snapTo(0f)
        launch {
            bubblePop.animateTo(1f, spring(dampingRatio = 0.62f, stiffness = Spring.StiffnessMedium))
        }
        delay(3400)
        bubblePop.animateTo(0f, tween(200, easing = FastOutSlowInEasing))
        bubbleText = null
        dizzy = false
    }

    val infinite = rememberInfiniteTransition(label = "whale")
    val floatY = infinite.animateFloat(
        initialValue = -2.2f, targetValue = 2.2f,
        animationSpec = infiniteRepeatable(
            tween(if (mood == WhaleMood.IDLE) 2600 else 2100, easing = FastOutSlowInEasing),
            RepeatMode.Reverse,
        ),
        label = "floatY",
    )
    val sheenProgress = infinite.animateFloat(
        initialValue = -0.8f, targetValue = 1.8f,
        animationSpec = infiniteRepeatable(tween(5800, easing = FastOutSlowInEasing), RepeatMode.Restart),
        label = "acrylicSheen",
    )
    val sonar1 = infinite.animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(2600, easing = FastOutSlowInEasing), RepeatMode.Restart),
        label = "sonar1",
    )
    val sonar2 = infinite.animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(2600, delayMillis = 1300, easing = FastOutSlowInEasing), RepeatMode.Restart),
        label = "sonar2",
    )
    val orbitAlpha = infinite.animateFloat(
        initialValue = 0.22f, targetValue = 0.85f,
        animationSpec = infiniteRepeatable(tween(1050, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "orbit",
    )
    val bubblePhase = infinite.animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(2200, easing = LinearEasing), RepeatMode.Restart),
        label = "bubbles",
    )
    val starPulse = infinite.animateFloat(
        initialValue = 0.35f, targetValue = 0.95f,
        animationSpec = infiniteRepeatable(tween(1400, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "starPulse",
    )

    fun onPoke() {
        if (!rich) return
        val now = System.currentTimeMillis()
        while (recentPokes.isNotEmpty() && now - recentPokes.first() >= 2600L) recentPokes.removeFirst()
        recentPokes.addLast(now)
        val isDizzy = recentPokes.size >= 5
        if (isDizzy) {
            recentPokes.clear()
            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        } else {
            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        }
        val line = if (isDizzy) DIZZY_LINE else {
            val pool = WHALE_LINES[mood].orEmpty()
            val idx = (cursors[mood] ?: 0) % pool.size.coerceAtLeast(1)
            cursors[mood] = idx + 1
            pool.getOrElse(idx) { DIZZY_LINE }
        }
        dizzy = isDizzy
        bubbleText = line
        pokeSeq++
        scope.launch {
            burst.snapTo(0f)
            burst.animateTo(1f, tween(560, easing = FastOutSlowInEasing))
        }
        scope.launch {
            if (isDizzy) {
                spin.snapTo(0f)
                spin.animateTo(360f, tween(680, easing = FastOutSlowInEasing))
                spin.snapTo(0f)
            } else {
                bounce.animateTo(0.88f, tween(80))
                bounce.animateTo(1.10f, spring(dampingRatio = 0.45f, stiffness = Spring.StiffnessMedium))
                bounce.animateTo(1f, spring(dampingRatio = 0.65f, stiffness = Spring.StiffnessMediumLow))
            }
        }
    }

    val badgeRes = resolveWhaleHeroBadgeDrawable(
        mood = mood,
        liveTaskPhase = liveTaskPhase,
        stopping = stopping,
        dizzy = dizzy,
        bubbleText = bubbleText,
    )
    val borderColor = when {
        mood == WhaleMood.ERROR || dizzy ||
            liveTaskPhase == MainScreenTaskPhase.PAUSED_OR_BLOCKED ||
            liveTaskPhase == MainScreenTaskPhase.FAILED -> palette.redLine
        mood == WhaleMood.RUNNING ||
            liveTaskPhase == MainScreenTaskPhase.OBSERVING ||
            liveTaskPhase == MainScreenTaskPhase.ACTING -> palette.accent
        else -> palette.borderColor.copy(alpha = 0.68f)
    }
    val emoteGlyph = when {
        !rich || dizzy -> null
        mood == WhaleMood.IDLE -> "Zzz"
        mood == WhaleMood.ERROR -> "!"
        else -> null
    }

    val screenDensity = LocalDensity.current
    val hostView = LocalView.current
    Box(modifier.size(72.dp), contentAlignment = Alignment.Center) {
        val activeBubble = bubbleText
        if (rich && activeBubble != null) {
            val isRice = activeBubble.contains("🍚")
            val (bubbleTint, bubbleBorder) = when {
                dizzy -> palette.accentSoft to palette.accent
                mood == WhaleMood.ERROR -> palette.redSoft to palette.redLine
                isRice -> palette.amberSoft to palette.amberLine
                else -> palette.accentSoft to palette.accentLine
            }
            val marginPx = with(screenDensity) { 12.dp.roundToPx() }
            val gapPx = with(screenDensity) { 2.dp.roundToPx() }
            // AppWindowInsets 把 paddingTop 设在 android.R.id.content 上并消费了 insets；
            // Compose Popup 在部分 ROM 上会按 content 原点计算锚点，这里补回 content 在窗口内的真实 top 偏移。
            val contentTopOffset = remember(hostView, activeBubble) {
                val loc = IntArray(2)
                hostView.getLocationInWindow(loc)
                loc[1].coerceAtLeast(0)
            }
            val positionProvider = remember(marginPx, gapPx, contentTopOffset) {
                object : PopupPositionProvider {
                    override fun calculatePosition(
                        anchorBounds: IntRect,
                        windowSize: IntSize,
                        layoutDirection: LayoutDirection,
                        popupContentSize: IntSize,
                    ): IntOffset {
                        val maxX = (windowSize.width - popupContentSize.width - marginPx).coerceAtLeast(marginPx)
                        val x = anchorBounds.left.coerceIn(marginPx, maxX)
                        val y = (anchorBounds.top + contentTopOffset - popupContentSize.height - gapPx)
                            .coerceAtLeast(contentTopOffset + marginPx)
                        return IntOffset(x, y)
                    }
                }
            }
            Popup(
                popupPositionProvider = positionProvider,
                properties = PopupProperties(focusable = false, clippingEnabled = false),
            ) {
                val bubbleShape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp, bottomEnd = 14.dp, bottomStart = 4.dp)
                Column(
                    modifier = Modifier
                        .widthIn(max = 268.dp)
                        .graphicsLayer {
                            val p = bubblePop.value
                            alpha = p.coerceIn(0f, 1f)
                            val s = 0.86f + 0.14f * p
                            scaleX = s
                            scaleY = s
                            transformOrigin = TransformOrigin(0.14f, 1f)
                        },
                    horizontalAlignment = Alignment.Start,
                ) {
                    Box(
                        modifier = Modifier
                            .shadow(10.dp, bubbleShape, ambientColor = bubbleBorder, spotColor = bubbleBorder)
                            .clip(bubbleShape)
                            .background(
                                Brush.linearGradient(
                                    colors = listOf(bubbleTint, palette.surface),
                                    start = Offset.Zero,
                                    end = Offset(480f, 240f),
                                ),
                            )
                            .border(1.dp, bubbleBorder, bubbleShape)
                            .padding(horizontal = 13.dp, vertical = 9.dp),
                    ) {
                        Text(
                            text = tr(activeBubble),
                            color = palette.ink,
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            lineHeight = 18.sp,
                        )
                    }
                    // 气泡尖角尾巴：指向下方鲸鱼娘头像（1.2dp 描边 + 与气泡底色融合，避免白底不可见）
                    Canvas(Modifier.padding(start = 24.dp).size(width = 16.dp, height = 9.dp).offset(y = (-1).dp)) {
                        val tri = Path().apply {
                            moveTo(0f, 0f)
                            lineTo(size.width * 0.5f, size.height)
                            lineTo(size.width, 0f)
                            close()
                        }
                        drawPath(tri, color = palette.surface)
                        drawLine(bubbleBorder, Offset(0f, 0f), Offset(size.width * 0.5f, size.height), strokeWidth = 1.2.dp.toPx(), cap = StrokeCap.Round)
                        drawLine(bubbleBorder, Offset(size.width * 0.5f, size.height), Offset(size.width, 0f), strokeWidth = 1.2.dp.toPx(), cap = StrokeCap.Round)
                    }
                }
            }
        }

        if (rich && mood == WhaleMood.RUNNING) {
                for (ringState in listOf(sonar1, sonar2)) {
                    Box(
                        Modifier
                            .size(68.dp)
                            .graphicsLayer {
                                val p = ringState.value
                                val s = 1f + 0.34f * p
                                scaleX = s
                                scaleY = s
                                alpha = (1f - p) * 0.55f
                            }
                            .border(2.dp, palette.borderColor, RoundedCornerShape(20.dp)),
                    )
                }
            }
            if (rich && mood == WhaleMood.BUSY) {
                Box(
                    Modifier
                        .size(72.dp)
                        .graphicsLayer { alpha = orbitAlpha.value }
                        .border(1.5.dp, palette.accent, RoundedCornerShape(22.dp)),
                )
            }
            if (rich && pokeSeq > 0) {
                Canvas(Modifier.fillMaxSize()) {
                    val t = burst.value
                    if (t >= 0.99f) return@Canvas
                    val alpha = (1f - t).coerceIn(0f, 1f)
                    val cx = size.width / 2f
                    val cy = size.height / 2f
                    val offsets = listOf(
                        Offset(-30f * t, -32f * t) to palette.accent,
                        Offset(32f * t, -26f * t) to palette.amberDot,
                        Offset(-34f * t, 14f * t) to palette.accentGlow,
                        Offset(34f * t, 18f * t) to palette.green,
                        Offset(4f * t, -38f * t) to palette.accent,
                    )
                    offsets.forEachIndexed { idx, (delta, col) ->
                        val pos = Offset(cx + delta.x * density, cy + delta.y * density)
                        if (idx == 2 || idx == 4) {
                            drawCircle(col.copy(alpha = alpha), radius = 3.5f * density, center = pos, style = Stroke(width = 1.4f * density))
                        } else {
                            drawCircle(col.copy(alpha = alpha), radius = 3f * density, center = pos)
                        }
                    }
                }
            }

            val pokeDesc = tr("戳一戳鲸鱼娘")
            Box(
                modifier = Modifier
                    .graphicsLayer {
                        if (rich && mood != WhaleMood.ERROR) translationY = floatY.value.dp.toPx()
                        scaleX = bounce.value
                        scaleY = bounce.value
                        rotationZ = spin.value
                    }
                    .size(68.dp)
                    .shadow(6.dp, RoundedCornerShape(20.dp), ambientColor = palette.accent, spotColor = palette.accent)
                    .clip(RoundedCornerShape(20.dp))
                    .background(
                        Brush.linearGradient(
                            listOf(
                                palette.accentSoft,
                                if (palette.isDark) palette.iconSolidBg else palette.surface,
                            ),
                        ),
                    )
                    .border(1.5.dp, borderColor, RoundedCornerShape(20.dp))
                    .semantics { contentDescription = pokeDesc }
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = ::onPoke,
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Crossfade(
                    targetState = badgeRes,
                    animationSpec = tween(durationMillis = if (reducedMotion) 0 else 200, easing = FastOutSlowInEasing),
                    label = "whaleHeroBadgeCrossfade",
                ) { targetRes ->
                    Image(
                        painter = painterResource(targetRes),
                        contentDescription = null,
                        modifier = Modifier.size(60.dp).clip(RoundedCornerShape(16.dp)),
                        contentScale = ContentScale.Crop,
                    )
                }
                if (rich) {
                    Canvas(Modifier.matchParentSize()) {
                        val x = size.width * sheenProgress.value
                        drawRect(
                            brush = Brush.linearGradient(
                                colors = listOf(Color.Transparent, Color.White.copy(alpha = 0.36f), palette.accentGlow.copy(alpha = 0.16f), Color.Transparent),
                                start = Offset(x - size.width * 0.45f, 0f),
                                end = Offset(x + size.width * 0.45f, size.height),
                            ),
                        )
                    }
                }
            }

            if (rich && mood in setOf(WhaleMood.IDLE, WhaleMood.READY, WhaleMood.RUNNING)) {
                FourPointStar(
                    11.dp, palette.borderColor,
                    Modifier.align(Alignment.TopEnd).offset(x = 2.dp, y = (-2).dp).graphicsLayer { alpha = starPulse.value },
                )
                FourPointStar(
                    9.dp, palette.amberDot,
                    Modifier.align(Alignment.BottomStart).offset(x = (-2).dp, y = 1.dp).graphicsLayer { alpha = (1.3f - starPulse.value).coerceIn(0f, 1f) },
                )
            }

            if (rich && mood == WhaleMood.BUSY) {
                Canvas(Modifier.fillMaxSize()) {
                    val basePhase = bubblePhase.value
                    listOf(0.18f to 0f, 0.84f to 0.33f, 0.52f to 0.66f).forEach { (xFrac, shift) ->
                        val p = (basePhase + shift) % 1f
                        val y = size.height * (0.85f - 0.75f * p)
                        val a = if (p < 0.2f) p * 4f else (1f - p)
                        drawCircle(
                            color = palette.accent.copy(alpha = a.coerceIn(0f, 0.85f)),
                            radius = (2.8f + xFrac * 1.6f) * density,
                            center = Offset(size.width * xFrac, y),
                            style = Stroke(width = 1.4f * density),
                        )
                    }
                }
            }

            if (emoteGlyph != null) {
                val (ebg, eborder, efg) = if (mood == WhaleMood.ERROR) {
                    Triple(palette.redSoft, palette.redLine, palette.redText)
                } else {
                    Triple(palette.accentSoft, palette.accentLine, palette.accent)
                }
                Surface(
                    modifier = Modifier.align(Alignment.TopEnd).offset(x = 6.dp, y = (-4).dp),
                    shape = RoundedCornerShape(999.dp),
                    color = ebg,
                    border = BorderStroke(1.dp, eborder),
                    shadowElevation = 2.dp,
                ) {
                    Text(emoteGlyph, Modifier.padding(horizontal = 6.dp, vertical = 2.dp), color = efg, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                }
            }

            if (mood == WhaleMood.BUSY) {
                Box(
                    Modifier
                        .align(Alignment.BottomEnd)
                        .offset(x = 0.dp, y = 0.dp)
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(palette.accent)
                        .border(2.dp, palette.surface, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(12.dp),
                        strokeWidth = 1.8.dp,
                        color = palette.onAccent,
                    )
                }
            }
    }
}

/** 亚克力鲸鱼娘贴纸徽章（对应 WhaleStickerCard，用于空状态 / 新手引导 / 弹窗）。 */
@Composable
internal fun WhaleStickerCard(
    size: Dp = 84.dp,
    emote: String? = null,
    errorTone: Boolean = false,
    riceTone: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val palette = LocalDshPalette.current
    val corner = (size.value * 0.26f).coerceIn(12f, 24f).dp
    val innerCorner = (corner.value - 3f).coerceAtLeast(8f).dp
    val imgPad = (size.value * 0.08f).coerceIn(3f, 7f).dp
    val borderColor = when {
        errorTone -> palette.redLine
        riceTone -> palette.amberLine
        else -> palette.accentLine
    }
    val stickerRes = when {
        errorTone -> R.drawable.overlay_whale_alert
        riceTone -> R.drawable.overlay_whale_thinking
        else -> R.drawable.overlay_whale_happy
    }
    Box(modifier.size(size), contentAlignment = Alignment.Center) {
        Box(
            Modifier
                .fillMaxSize()
                .shadow(4.dp, RoundedCornerShape(corner), ambientColor = palette.accent, spotColor = palette.accent)
                .clip(RoundedCornerShape(corner))
                .background(
                    Brush.linearGradient(
                        listOf(palette.accentSoft, if (palette.isDark) palette.iconSolidBg else palette.surface),
                    ),
                )
                .border(1.5.dp, borderColor, RoundedCornerShape(corner))
                .padding(imgPad),
            contentAlignment = Alignment.Center,
        ) {
            Image(
                painter = painterResource(stickerRes),
                contentDescription = null,
                modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(innerCorner)),
                contentScale = ContentScale.Crop,
            )
        }
        FourPointStar(
            size = (size.value * 0.16f).coerceIn(8f, 14f).dp,
            tint = palette.accent,
            modifier = Modifier.align(Alignment.TopStart).offset(x = (-3).dp, y = (-3).dp),
        )
        FourPointStar(
            size = (size.value * 0.12f).coerceIn(7f, 10f).dp,
            tint = palette.amberDot,
            modifier = Modifier.align(Alignment.BottomEnd).offset(x = 3.dp, y = 2.dp),
        )
        if (!emote.isNullOrBlank()) {
            val (ebg, eborder, efg) = when {
                errorTone -> Triple(palette.redSoft, palette.redLine, palette.redText)
                riceTone -> Triple(palette.amberSoft, palette.amberLine, palette.amberText)
                else -> Triple(palette.accentSoft, palette.accentLine, palette.accent)
            }
            Surface(
                modifier = Modifier.align(Alignment.TopEnd).offset(x = 6.dp, y = (-5).dp),
                shape = RoundedCornerShape(999.dp),
                color = ebg,
                border = BorderStroke(1.dp, eborder),
                shadowElevation = 2.dp,
            ) {
                Text(
                    emote,
                    Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    color = efg,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

/** 告警条迷你鲸鱼娘徽章（对应 WhaleAlertBadge）。 */
@Composable
internal fun WhaleAlertBadge(modifier: Modifier = Modifier) {
    val palette = LocalDshPalette.current
    Box(
        modifier = modifier
            .size(40.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(palette.redSoft)
            .border(1.dp, palette.redLine, RoundedCornerShape(11.dp))
            .padding(3.dp),
        contentAlignment = Alignment.Center,
    ) {
        Image(
            painter = painterResource(R.drawable.overlay_whale_alert),
            contentDescription = null,
            modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(8.dp)),
            contentScale = ContentScale.Crop,
        )
    }
}

/**
 * 深海能量流光进度条 + Nano Banana 3 定制 DS 鲸鱼娘泳姿前沿图标。
 *
 * - 真实进度模式（`progress != null`）：按真实文件/阶段加载进度与更新速率动态调整滑动速度，
 *   传输快时顺滑加速追赶，慢速或停滞时自然放缓，绝不以固定速率来回往复。
 * - 未知总长兜底模式（`progress == null`）：采用单调渐近加载曲线（快启缓收），只随耗时向前推进。
 */
@Composable
internal fun WhaleProgressTrack(progress: Float?, modifier: Modifier = Modifier) {
    val palette = LocalDshPalette.current
    val reducedMotion = LocalDshReducedMotion.current
    val visualProgress = remember { Animatable(progress?.coerceIn(0.02f, 1f) ?: 0.06f) }
    var lastProgressAtMs by remember { mutableLongStateOf(android.os.SystemClock.elapsedRealtime()) }
    var lastProgressValue by remember { mutableFloatStateOf(progress ?: 0f) }
    var activeFlowRate by remember { mutableFloatStateOf(0.5f) }

    LaunchedEffect(progress) {
        if (progress != null) {
            val target = progress.coerceIn(0.02f, 1f)
            val now = android.os.SystemClock.elapsedRealtime()
            val dtSec = ((now - lastProgressAtMs).coerceAtLeast(16L)) / 1000f
            val delta = kotlin.math.abs(target - lastProgressValue)
            lastProgressAtMs = now
            lastProgressValue = target
            // 按实际加载速度（每秒进度变化量）调整过渡时长，贴合真实文件/阶段加载节奏
            val rate = (delta / dtSec).coerceIn(0.02f, 4f)
            activeFlowRate = (rate * 2.2f).coerceIn(0.25f, 1f)
            if (reducedMotion || target < visualProgress.value) {
                visualProgress.snapTo(target)
            } else {
                val durationMs = ((delta / rate.coerceAtLeast(0.18f)) * 420f)
                    .roundToInt()
                    .coerceIn(110, 950)
                visualProgress.animateTo(
                    targetValue = target,
                    animationSpec = tween(durationMillis = durationMs, easing = FastOutSlowInEasing),
                )
            }
        } else {
            // 未知总字节数时的单调渐近加载曲线：初期快步加载元数据，后续随等待平滑缓收，不往返倒退
            activeFlowRate = 0.45f
            if (reducedMotion) {
                visualProgress.snapTo(0.5f)
            } else {
                val startedAt = android.os.SystemClock.elapsedRealtime()
                if (visualProgress.value > 0.85f) visualProgress.snapTo(0.08f)
                while (true) {
                    val elapsedSec = (android.os.SystemClock.elapsedRealtime() - startedAt) / 1000.0
                    val target = (0.06 + 0.80 * (1.0 - kotlin.math.exp(-elapsedSec / 2.8))).toFloat().coerceIn(0.06f, 0.86f)
                    visualProgress.animateTo(
                        targetValue = maxOf(visualProgress.value, target),
                        animationSpec = tween(durationMillis = 220, easing = LinearEasing),
                    )
                    kotlinx.coroutines.delay(140L)
                }
            }
        }
    }

    val infinite = rememberInfiniteTransition(label = "swim")
    val bob = infinite.animateFloat(
        initialValue = -2f, targetValue = 2f,
        animationSpec = infiniteRepeatable(tween(700, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "bob",
    )
    val tilt = infinite.animateFloat(
        initialValue = -2.6f, targetValue = 2.6f,
        animationSpec = infiniteRepeatable(tween(700, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "tilt",
    )
    val shimmer = infinite.animateFloat(
        initialValue = -0.3f, targetValue = 1.3f,
        animationSpec = infiniteRepeatable(tween(1500, easing = FastOutSlowInEasing), RepeatMode.Restart),
        label = "shimmer",
    )

    BoxWithConstraints(modifier.fillMaxWidth().height(46.dp)) {
        val trackWidthPx = constraints.maxWidth.toFloat()
        val frac = visualProgress.value.coerceIn(0.02f, 1f)
        Box(
            Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .height(10.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(palette.track),
        ) {
            Box(
                Modifier
                    .fillMaxHeight()
                    .fillMaxWidth(frac)
                    .clip(RoundedCornerShape(999.dp))
                    .background(Brush.horizontalGradient(listOf(palette.accent, palette.accentGlow))),
            ) {
                if (!reducedMotion) {
                    Canvas(Modifier.matchParentSize()) {
                        val x = size.width * shimmer.value
                        val glowAlpha = (0.18f + 0.30f * activeFlowRate).coerceIn(0.16f, 0.48f)
                        drawRect(
                            brush = Brush.horizontalGradient(
                                colors = listOf(Color.Transparent, Color.White.copy(alpha = glowAlpha), Color.Transparent),
                                startX = x - size.width * 0.25f,
                                endX = x + size.width * 0.25f,
                            ),
                        )
                    }
                }
            }
        }
        Image(
            painter = painterResource(R.drawable.whale_progress_swim),
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier
                .size(width = 40.dp, height = 34.dp)
                .offset {
                    val whaleW = 40.dp.toPx()
                    val x = (trackWidthPx * frac - whaleW * 0.72f).coerceIn(0f, (trackWidthPx - whaleW).coerceAtLeast(0f))
                    val amplitude = if (reducedMotion) 0f else activeFlowRate
                    val y = (2.dp.toPx() + bob.value.dp.toPx() * amplitude).roundToInt()
                    IntOffset(x.roundToInt(), y)
                }
                .graphicsLayer {
                    rotationZ = if (reducedMotion) 0f else tilt.value * activeFlowRate
                },
        )
    }
}

/** 首次引导页迎宾鲸鱼娘徽章条（对应 WhaleWelcomeChip）。 */
@Composable
internal fun WhaleWelcomeChip(label: String, tr: (String) -> String) {
    val palette = LocalDshPalette.current
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = palette.accentSoft,
        border = BorderStroke(1.dp, palette.accentLine),
    ) {
        Row(
            Modifier.padding(start = 6.dp, end = 12.dp, top = 5.dp, bottom = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Image(
                painter = painterResource(R.drawable.overlay_whale_happy),
                contentDescription = null,
                modifier = Modifier.size(26.dp).clip(CircleShape),
                contentScale = ContentScale.Crop,
            )
            Text(tr(label), color = palette.accent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            FourPointStar(12.dp, palette.accent)
        }
    }
}
