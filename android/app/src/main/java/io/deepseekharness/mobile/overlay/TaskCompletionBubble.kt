package io.deepseekharness.mobile.overlay

import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.content.Context
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.hardware.input.InputManager
import android.os.Build
import android.os.Handler
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.widget.AppCompatTextView
import io.deepseekharness.mobile.AppLanguage
import io.deepseekharness.mobile.AppThemePreference
import io.deepseekharness.mobile.R

/**
 * 主线程独占。任务完成时在悬浮球旁短暂展示报喜提示：
 * - `SIMPLE` / `WHALE_LINE` 仅显示本地化固定文案，绝不接受任何访客或会话文本；
 * - 始终保持 `FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE | FLAG_LAYOUT_IN_SCREEN` 与 Android 12+ 触摸穿透上限；
 * - 熄屏（`SCREEN_STATE_OFF`）、锁屏或超时立即撤除，不改变下层应用焦点。
 */
internal class TaskCompletionBubble(private val context: Context, private val handler: Handler) {
    private val windows by lazy { context.getSystemService(WindowManager::class.java) }
    private var bubble: View? = null
    private var onDismissCallback: (() -> Unit)? = null
    private var completionSequence = 0
    private val expire = Runnable { dismiss() }

    fun dismiss() {
        handler.removeCallbacks(expire)
        val callback = onDismissCallback
        onDismissCallback = null
        bubble?.let { view ->
            view.animate().cancel()
            runCatching { windows.removeViewImmediate(view) }
        }
        bubble = null
        callback?.invoke()
    }

    fun show(
        anchor: WindowManager.LayoutParams,
        receivedAt: Long,
        top: Int,
        bottom: Int,
        mode: OverlayBallPolicy.OverlayCompletionMode = OverlayBallPolicy.OverlayCompletionMode.WHALE_LINE,
        onDismissed: (() -> Unit)? = null,
    ): Boolean {
        if (mode == OverlayBallPolicy.OverlayCompletionMode.OFF) {
            dismiss()
            return false
        }
        val keyguard = context.getSystemService(KeyguardManager::class.java) ?: return false
        val remaining = OverlayBallPolicy.completionBubbleMillis(
            age = SystemClock.elapsedRealtime() - receivedAt,
            interactive = context.getSystemService(PowerManager::class.java)?.isInteractive == true,
            locked = keyguard.isKeyguardLocked || keyguard.isDeviceLocked,
        )
        if (remaining == 0L || !Settings.canDrawOverlays(context)) return false

        dismiss()
        val metrics = context.resources.displayMetrics
        fun dp(value: Int) = (value * metrics.density).toInt()
        val palette = AppThemePreference.palette(AppLanguage.localizedContext(context))
        val dockedRight = anchor.x + anchor.width / 2 >= metrics.widthPixels / 2
        val availableWidth = (metrics.widthPixels - anchor.width - dp(20)).coerceAtLeast(0)
        val contentMaxWidth = availableWidth.coerceAtMost(dp(MAX_BUBBLE_WIDTH_DP))
        if (contentMaxWidth <= 0) return false

        val root: View = if (mode == OverlayBallPolicy.OverlayCompletionMode.SIMPLE) {
            buildSimpleBubble(palette, ::dp)
        } else {
            val lineIndex = OverlayBallPolicy.completionLineIndex(completionSequence++, WHALE_COMPLETION_LINES.size)
            buildWhaleBubble(palette, WHALE_COMPLETION_LINES[lineIndex], dockedRight, ::dp)
        }

        root.measure(
            View.MeasureSpec.makeMeasureSpec(contentMaxWidth, View.MeasureSpec.AT_MOST),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
        )
        val width = root.measuredWidth
        val height = root.measuredHeight
        if (width <= 0 || height > metrics.heightPixels - top - bottom) return false

        val (rawLeft, center) = OverlayBallPolicy.menuPosition(
            anchor.x, anchor.y + (anchor.height - height) / 2, anchor.width,
            width, height, metrics.widthPixels, metrics.heightPixels,
        )
        val gap = dp(6)
        val spacedLeft = if (dockedRight) rawLeft - gap else rawLeft + gap
        val maxX = (metrics.widthPixels - width - dp(8)).coerceAtLeast(0)
        val minX = dp(8).coerceAtMost(maxX)
        val maxY = (metrics.heightPixels - bottom - height).coerceAtLeast(top)

        val params = WindowManager.LayoutParams(
            width, height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = spacedLeft.coerceIn(minX, maxX)
            y = center.coerceIn(top, maxY)
            // Android 12 起按当前设备允许的最大不透明度显示，保留下层应用的触摸操作。
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(InputManager::class.java)?.maximumObscuringOpacityForTouch?.let {
                    alpha = it
                }
            }
        }
        windows.addView(root, params)
        bubble = root
        onDismissCallback = onDismissed
        animateEntranceIfEnabled(root, dockedRight, dp(8).toFloat())
        handler.postDelayed(expire, remaining)
        return true
    }

    /**
     * 展示宿主受控的自动化/任务告警或受阻气泡（仅接收宿主侧本地化状态文案，使用单调 `elapsedRealtime` 计时）。
     */
    fun showStatusAlert(
        anchor: WindowManager.LayoutParams,
        receivedAt: Long,
        top: Int,
        bottom: Int,
        message: String,
        isError: Boolean = false,
        mode: OverlayBallPolicy.OverlayCompletionMode = OverlayBallPolicy.OverlayCompletionMode.WHALE_LINE,
        onDismissed: (() -> Unit)? = null,
    ): Boolean {
        if (mode == OverlayBallPolicy.OverlayCompletionMode.OFF || message.isBlank()) {
            dismiss()
            return false
        }
        val keyguard = context.getSystemService(KeyguardManager::class.java) ?: return false
        val interactive = context.getSystemService(PowerManager::class.java)?.isInteractive == true
        val locked = keyguard.isKeyguardLocked || keyguard.isDeviceLocked
        val age = (SystemClock.elapsedRealtime() - receivedAt).coerceAtLeast(0L)
        val remaining = if (interactive && !locked && age < ALERT_BUBBLE_TTL_MS) ALERT_BUBBLE_TTL_MS - age else 0L
        if (remaining == 0L || !Settings.canDrawOverlays(context)) return false

        dismiss()
        val metrics = context.resources.displayMetrics
        fun dp(value: Int) = (value * metrics.density).toInt()
        val palette = AppThemePreference.palette(AppLanguage.localizedContext(context))
        val dockedRight = anchor.x + anchor.width / 2 >= metrics.widthPixels / 2
        val availableWidth = (metrics.widthPixels - anchor.width - dp(20)).coerceAtLeast(0)
        val contentMaxWidth = availableWidth.coerceAtMost(dp(MAX_BUBBLE_WIDTH_DP))
        if (contentMaxWidth <= 0) return false

        val root = buildAlertBubble(palette, message.take(96), isError, dockedRight, ::dp)
        root.measure(
            View.MeasureSpec.makeMeasureSpec(contentMaxWidth, View.MeasureSpec.AT_MOST),
            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
        )
        val width = root.measuredWidth
        val height = root.measuredHeight
        if (width <= 0 || height > metrics.heightPixels - top - bottom) return false

        val (rawLeft, center) = OverlayBallPolicy.menuPosition(
            anchor.x, anchor.y + (anchor.height - height) / 2, anchor.width,
            width, height, metrics.widthPixels, metrics.heightPixels,
        )
        val gap = dp(6)
        val spacedLeft = if (dockedRight) rawLeft - gap else rawLeft + gap
        val maxX = (metrics.widthPixels - width - dp(8)).coerceAtLeast(0)
        val minX = dp(8).coerceAtMost(maxX)
        val maxY = (metrics.heightPixels - bottom - height).coerceAtLeast(top)

        val params = WindowManager.LayoutParams(
            width, height, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = spacedLeft.coerceIn(minX, maxX)
            y = center.coerceIn(top, maxY)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(InputManager::class.java)?.maximumObscuringOpacityForTouch?.let {
                    alpha = it
                }
            }
        }
        windows.addView(root, params)
        bubble = root
        onDismissCallback = onDismissed
        animateEntranceIfEnabled(root, dockedRight, dp(8).toFloat())
        handler.postDelayed(expire, remaining)
        return true
    }

    private fun buildSimpleBubble(palette: Context, dp: (Int) -> Int): View =
        object : AppCompatTextView(palette) {
            override fun onScreenStateChanged(screenState: Int) {
                super.onScreenStateChanged(screenState)
                // 休眠期间主线程延时会暂停，熄屏就撤下这一次提示，避免解锁后重现。
                if (screenState == SCREEN_STATE_OFF) post { if (bubble === this) dismiss() }
            }
        }.apply {
            setText(R.string.task_notification_turn_completed_title)
            setTextColor(palette.getColor(R.color.overlay_panel_foreground))
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(dp(13), dp(10), dp(16), dp(10))
            setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_overlay_completed, 0, 0, 0)
            compoundDrawablePadding = dp(7)
            background = GradientDrawable().apply {
                cornerRadius = dp(24).toFloat()
                setColor(palette.getColor(R.color.overlay_panel_background))
                setStroke(dp(1).coerceAtLeast(1), palette.getColor(R.color.overlay_panel_action_pressed))
            }
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }

    @SuppressLint("DiscouragedApi")
    private fun buildWhaleBubble(
        palette: Context,
        lineRes: Int,
        dockedRight: Boolean,
        dp: (Int) -> Int,
    ): View {
        val container = object : LinearLayout(palette) {
            override fun onScreenStateChanged(screenState: Int) {
                super.onScreenStateChanged(screenState)
                if (screenState == SCREEN_STATE_OFF) post { if (bubble === this) dismiss() }
            }
        }.apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val avatarSize = dp(22)
        val avatarRes = context.resources.getIdentifier("overlay_whale_happy", "drawable", context.packageName)
            .takeIf { it != 0 } ?: R.drawable.overlay_ball_mark
        val avatarBox = FrameLayout(palette).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(palette.getColor(R.color.overlay_whale_surface))
            }
            outlineProvider = ViewOutlineProvider.BACKGROUND
            clipToOutline = true
            addView(
                ImageView(palette).apply {
                    setImageResource(avatarRes)
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                },
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                ),
            )
            addView(
                View(palette).apply {
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.OVAL
                        setColor(android.graphics.Color.TRANSPARENT)
                        setStroke(dp(1).coerceAtLeast(1), palette.getColor(R.color.overlay_whale_stroke))
                    }
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                },
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                ),
            )
        }

        val label = TextView(palette).apply {
            setText(lineRes)
            setTextColor(palette.getColor(R.color.overlay_panel_foreground))
            textSize = 13.5f
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            setLineSpacing(dp(2).toFloat(), 1f)
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }

        val pill = LinearLayout(palette).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(8), dp(12), dp(8))
            background = GradientDrawable().apply {
                cornerRadius = dp(18).toFloat()
                setColor(palette.getColor(R.color.overlay_bubble_background))
                setStroke(dp(1).coerceAtLeast(1), palette.getColor(R.color.overlay_bubble_shadow_border))
            }
            addView(
                avatarBox,
                LinearLayout.LayoutParams(avatarSize, avatarSize).apply {
                    marginEnd = dp(8)
                },
            )
            addView(
                label,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
            )
        }

        val tail = ImageView(palette).apply {
            setImageDrawable(palette.getDrawable(R.drawable.ic_overlay_bubble_tail))
            scaleX = if (dockedRight) 1f else -1f
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val tailParams = LinearLayout.LayoutParams(dp(7), dp(12)).apply {
            gravity = Gravity.CENTER_VERTICAL
        }
        val pillParams = LinearLayout.LayoutParams(
            0,
            LinearLayout.LayoutParams.WRAP_CONTENT,
            1f,
        )

        if (dockedRight) {
            container.addView(pill, pillParams)
            container.addView(tail, tailParams)
        } else {
            container.addView(tail, tailParams)
            container.addView(pill, pillParams)
        }
        return container
    }

    @SuppressLint("DiscouragedApi")
    private fun buildAlertBubble(
        palette: Context,
        message: String,
        isError: Boolean,
        dockedRight: Boolean,
        dp: (Int) -> Int,
    ): View {
        val container = object : LinearLayout(palette) {
            override fun onScreenStateChanged(screenState: Int) {
                super.onScreenStateChanged(screenState)
                if (screenState == SCREEN_STATE_OFF) post { if (bubble === this) dismiss() }
            }
        }.apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val strokeColor = if (isError) 0xCCF87171.toInt() else 0xCCF59E0B.toInt()
        val avatarSize = dp(22)
        val avatarRes = context.resources.getIdentifier("overlay_whale_alert", "drawable", context.packageName)
            .takeIf { it != 0 } ?: R.drawable.overlay_ball_mark
        val avatarBox = FrameLayout(palette).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(palette.getColor(R.color.overlay_whale_surface))
            }
            outlineProvider = ViewOutlineProvider.BACKGROUND
            clipToOutline = true
            addView(
                ImageView(palette).apply {
                    setImageResource(avatarRes)
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                },
                FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT),
            )
            addView(
                View(palette).apply {
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.OVAL
                        setColor(android.graphics.Color.TRANSPARENT)
                        setStroke(dp(1).coerceAtLeast(1), strokeColor)
                    }
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                },
                FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT),
            )
        }

        val label = TextView(palette).apply {
            text = message
            setTextColor(palette.getColor(R.color.overlay_panel_foreground))
            textSize = 13f
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            setLineSpacing(dp(2).toFloat(), 1f)
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }

        val pill = LinearLayout(palette).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(8), dp(12), dp(8))
            background = GradientDrawable().apply {
                cornerRadius = dp(18).toFloat()
                setColor(palette.getColor(R.color.overlay_bubble_background))
                setStroke(dp(1).coerceAtLeast(1), strokeColor)
            }
            addView(avatarBox, LinearLayout.LayoutParams(avatarSize, avatarSize).apply { marginEnd = dp(8) })
            addView(label, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }

        val tail = ImageView(palette).apply {
            setImageDrawable(palette.getDrawable(R.drawable.ic_overlay_bubble_tail))
            scaleX = if (dockedRight) 1f else -1f
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val tailParams = LinearLayout.LayoutParams(dp(7), dp(12)).apply { gravity = Gravity.CENTER_VERTICAL }
        val pillParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        if (dockedRight) {
            container.addView(pill, pillParams)
            container.addView(tail, tailParams)
        } else {
            container.addView(tail, tailParams)
            container.addView(pill, pillParams)
        }
        return container
    }

    private fun animateEntranceIfEnabled(root: View, dockedRight: Boolean, offsetPx: Float) {
        val scale = runCatching {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        }.getOrDefault(1f)
        if (scale <= 0f) return
        root.alpha = 0f
        root.translationX = if (dockedRight) offsetPx else -offsetPx
        root.animate()
            .alpha(1f)
            .translationX(0f)
            .setDuration(180L)
            .setInterpolator(DecelerateInterpolator())
            .start()
    }

    companion object {
        private const val MAX_BUBBLE_WIDTH_DP = 248
        private const val ALERT_BUBBLE_TTL_MS = 4_200L

        private val WHALE_COMPLETION_LINES = intArrayOf(
            R.string.overlay_whale_completion_line_1,
            R.string.overlay_whale_completion_line_2,
            R.string.overlay_whale_completion_line_3,
            R.string.overlay_whale_completion_line_4,
            R.string.overlay_whale_completion_line_5,
        )
    }
}
