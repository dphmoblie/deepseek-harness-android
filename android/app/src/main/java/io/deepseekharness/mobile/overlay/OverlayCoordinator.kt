package io.deepseekharness.mobile.overlay

import io.deepseekharness.mobile.virtualscreen.VirtualScreenWindow
import kotlin.math.roundToInt

/**
 * 副屏四态单活展现宿主（同一时刻只允许一个活跃呈现面，绝不出现双份画面或重影）。
 */
enum class VirtualScreenSurfaceHost(val wire: String) {
    INLINE("inline"),
    OVERLAY("overlay"),
    PIP("pip"),
    FULLSCREEN("fullscreen"),
}

enum class OverlayBallRingState(val wire: String) {
    IDLE("idle"),
    RUNNING("running"),
    PAUSED_OR_AI("paused"),
}

data class OverlayRect(val x: Int, val y: Int, val width: Int, val height: Int) {
    fun overlaps(other: OverlayRect): Boolean =
        x < other.x + other.width && other.x < x + width &&
            y < other.y + other.height && other.y < y + height
}

data class DualOverlayAvoidance(
    val virtualOverlay: OverlayRect,
    val conversationOverlay: OverlayRect,
    val stackedVertically: Boolean,
)

/**
 * 多悬浮窗协同仲裁（纯 Kotlin，JVM 单测直接覆盖）：
 * - 四态单活切换；
 * - 副屏悬浮小窗与对话小窗同时展开时的自动避让（竖屏上下错位、横屏左右错位）；
 * - 悬浮球状态环映射。
 */
object OverlayCoordinator {
    @Volatile
    var activeHost: VirtualScreenSurfaceHost = VirtualScreenSurfaceHost.INLINE
        private set

    @Volatile
    var ringState: OverlayBallRingState = OverlayBallRingState.IDLE
        private set

    data class TransitionResult(
        val host: VirtualScreenSurfaceHost,
        val hideOverlay: Boolean,
        val pauseInlinePreview: Boolean,
        val bringBallToFront: Boolean,
    )

    @Synchronized
    fun transitionTo(target: VirtualScreenSurfaceHost): TransitionResult {
        activeHost = target
        return when (target) {
            VirtualScreenSurfaceHost.INLINE -> TransitionResult(
                host = target,
                hideOverlay = true,
                pauseInlinePreview = false,
                bringBallToFront = false,
            )
            VirtualScreenSurfaceHost.OVERLAY -> TransitionResult(
                host = target,
                hideOverlay = false,
                pauseInlinePreview = true,
                bringBallToFront = true,
            )
            VirtualScreenSurfaceHost.PIP, VirtualScreenSurfaceHost.FULLSCREEN -> TransitionResult(
                host = target,
                hideOverlay = true,
                pauseInlinePreview = true,
                bringBallToFront = target == VirtualScreenSurfaceHost.PIP,
            )
        }
    }

    fun ringForAutomationStatus(status: String): OverlayBallRingState = when (status) {
        "running" -> OverlayBallRingState.RUNNING
        "paused", "waiting_ai" -> OverlayBallRingState.PAUSED_OR_AI
        else -> OverlayBallRingState.IDLE
    }.also { ringState = it }

    /**
     * 副屏悬浮小窗 + 对话小窗同时展开时的无重叠避让排布：
     * - 竖屏（高 >= 宽）：副屏小窗贴顶安全区、对话小窗落位下半区；
     * - 横屏（宽 > 高）：副屏小窗靠左、对话小窗靠右。
     */
    fun avoidanceLayout(
        screenWidth: Int,
        screenHeight: Int,
        topInset: Int,
        bottomInset: Int,
        virtualAspectRatio: Double,
        chromeHeightPx: Int,
        gapPx: Int,
        marginPx: Int,
    ): DualOverlayAvoidance {
        val safeW = (screenWidth - marginPx * 2).coerceAtLeast(2)
        val safeH = (screenHeight - topInset - bottomInset - marginPx * 2).coerceAtLeast(2)
        val ratio = if (virtualAspectRatio.isFinite() && virtualAspectRatio > 0.0) virtualAspectRatio else 16.0 / 9.0
        val gap = gapPx.coerceAtLeast(0)
        return if (screenHeight >= screenWidth) {
            val topBudget = ((safeH - gap) * 0.42).roundToInt().coerceAtLeast(chromeHeightPx + 1)
            val contentMaxH = (topBudget - chromeHeightPx).coerceAtLeast(1)
            val (vw, vhContent) = VirtualScreenWindow.fitToAspect(safeW, contentMaxH, ratio)
            val vh = vhContent + chromeHeightPx
            val vx = marginPx + (safeW - vw) / 2
            val vy = topInset + marginPx
            val cy = vy + vh + gap
            val ch = (topInset + marginPx + safeH - cy).coerceAtLeast(1)
            val cw = safeW
            val cx = marginPx
            DualOverlayAvoidance(
                virtualOverlay = OverlayRect(vx, vy, vw, vh),
                conversationOverlay = OverlayRect(cx, cy, cw, ch),
                stackedVertically = true,
            )
        } else {
            val leftBudget = ((safeW - gap) * 0.56).roundToInt().coerceAtLeast(1)
            val contentMaxH = (safeH - chromeHeightPx).coerceAtLeast(1)
            val (vw, vhContent) = VirtualScreenWindow.fitToAspect(leftBudget, contentMaxH, ratio)
            val vh = vhContent + chromeHeightPx
            val vx = marginPx
            val vy = topInset + marginPx + (safeH - vh) / 2
            val cx = vx + vw + gap
            val cw = (marginPx + safeW - cx).coerceAtLeast(1)
            val ch = safeH
            val cy = topInset + marginPx
            DualOverlayAvoidance(
                virtualOverlay = OverlayRect(vx, vy, vw, vh),
                conversationOverlay = OverlayRect(cx, cy, cw, ch),
                stackedVertically = false,
            )
        }
    }
}
