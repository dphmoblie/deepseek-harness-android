package io.deepseekharness.mobile.accessibility

import android.accessibilityservice.AccessibilityService
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.text.TextUtils
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import io.deepseekharness.mobile.AppLanguage
import io.deepseekharness.mobile.KeepAliveEntryActivity
import io.deepseekharness.mobile.R
import io.deepseekharness.mobile.launcher.LauncherText
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * 主屏无障碍操作 AI 任务实况胶囊浮窗控制器（主线程独占）。
 *
 * 核心设计约束：
 * 1. **免额外权限直显**：当 [DeepSeekAccessibilityService] 已连接时，优先采用
 *    `WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY` 挂载——无需用户另开悬浮球或授予
 *    `SYSTEM_ALERT_WINDOW` 权限，开无障碍即拥有实时主屏任务进度提示；
 * 2. **安全回退**：若无障碍服务尚未开启（如用户忘记开无障碍触发 `ACCESSIBILITY_SERVICE_DISABLED`，
 *    或纯靠 Shizuku 在主屏执行动作），只要系统已授悬浮窗权限即自动回退到 `TYPE_APPLICATION_OVERLAY`；
 * 3. **零无障碍自干扰**：根视图固定设置 `IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS` 且
 *    `FLAG_NOT_FOCUSABLE`，保证每秒刷新的计时文字绝不进入 `AccessibilityNodeInfo` 节点树，
 *    也绝不触发 `observeAutomationTaskEvent` 的外部抢占误判；
 *    若系统开启了屏幕阅读器（TalkBack 触摸浏览），仅在阶段变更时按节流做礼貌语音播报；
 * 4. **可拖动、可折叠、可一键急停/回对话**：如遮挡目标应用顶部搜索框，单指可自由拖移并记忆位置，
 *    轻点左侧鲸鱼头像或标题区可在「双行详情胶囊」与「极简迷你胶囊」之间无缝切换。
 */
internal object AccessibilityTaskHudController {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var hudWindowManager: WindowManager? = null
    private var hudView: HudCapsuleView? = null
    private var hudParams: WindowManager.LayoutParams? = null
    private var hostedOnAccessibilityOverlay = false
    private var lastTapRenderedSeq = 0L
    private var lastAnnouncedPhase: MainScreenTaskPhase? = null
    private var lastAnnouncedAtMs = 0L

    private val tickRunnable = object : Runnable {
        override fun run() {
            val service = DeepSeekAccessibilityService.current()
            val ctx = service?.applicationContext ?: hudView?.context?.applicationContext
            if (ctx == null) return
            val power = ctx.getSystemService(PowerManager::class.java)
            val keyguard = ctx.getSystemService(KeyguardManager::class.java)
            if (power?.isInteractive == false || keyguard?.isKeyguardLocked == true) {
                // 熄屏或锁屏期间暂停刷新，不空跑主线程定时器
                return
            }
            val now = SystemClock.elapsedRealtime()
            val snap = MainScreenTaskTracker.onTick(ctx, now)
            hudView?.updateTimerOnly(snap, now)
            if (snap.visible && hudView != null) {
                mainHandler.postDelayed(this, 1_000L)
            }
        }
    }

    fun onAccessibilityServiceDestroyed() {
        mainHandler.post {
            if (hostedOnAccessibilityOverlay) {
                removeHudImmediate()
            }
        }
    }

    fun hideAll() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            removeHudImmediate()
        } else {
            mainHandler.post { removeHudImmediate() }
        }
    }

    fun render(context: Context, snapshot: MainScreenTaskHudSnapshot) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            renderOnMain(context, snapshot)
        } else {
            mainHandler.post { renderOnMain(context, snapshot) }
        }
    }

    private fun renderOnMain(context: Context, snapshot: MainScreenTaskHudSnapshot) {
        val appContext = context.applicationContext
        if (!MainScreenTaskHudPrefs.isEnabled(appContext) || !snapshot.visible || snapshot.phase == MainScreenTaskPhase.IDLE) {
            removeHudImmediate()
            return
        }
        val power = appContext.getSystemService(PowerManager::class.java)
        val keyguard = appContext.getSystemService(KeyguardManager::class.java)
        if (power?.isInteractive == false || keyguard?.isKeyguardLocked == true) {
            removeHudImmediate()
            return
        }

        // 若有新增的主屏点击坐标，在屏幕点击处绘制 520ms 无触摸拦截的衰减圆环涟漪
        if (snapshot.tapSequence > lastTapRenderedSeq) {
            lastTapRenderedSeq = snapshot.tapSequence
            snapshot.tapPoint?.let { (tx, ty) ->
                spawnTapRipple(appContext, tx, ty)
            }
        }

        val a11yService = DeepSeekAccessibilityService.current()
        val canUseA11yOverlay = a11yService != null
        val canUseAppOverlay = runCatching { Settings.canDrawOverlays(appContext) }.getOrDefault(false)
        if (!canUseA11yOverlay && !canUseAppOverlay) {
            removeHudImmediate()
            return
        }

        // 若宿主通道发生变化（例如无障碍服务刚开启，从普通悬浮窗升级到无障碍覆盖层），平滑迁移一次
        if (hudView != null && hostedOnAccessibilityOverlay != canUseA11yOverlay) {
            removeHudImmediate()
        }

        val hostContext: Context = if (canUseA11yOverlay) a11yService!! else appContext
        val wm = hostContext.getSystemService(WindowManager::class.java) ?: return
        val windowType = if (canUseA11yOverlay) {
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
        } else {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        }

        val view = hudView ?: createAndAttachHud(hostContext, wm, windowType, canUseA11yOverlay) ?: return
        hudParams?.let { curParams ->
            val m = hostContext.resources.displayMetrics
            val fullW = (m.widthPixels - (24 * m.density).roundToInt())
                .coerceAtLeast((180 * m.density).roundToInt())
                .coerceAtMost((376 * m.density).roundToInt())
            val collapsed = MainScreenTaskHudPrefs.isCollapsed(hostContext)
            val desiredW = if (collapsed) WindowManager.LayoutParams.WRAP_CONTENT else fullW
            val maxX = (m.widthPixels - (if (collapsed) (120 * m.density).roundToInt() else fullW)).coerceAtLeast(0)
            val clampedX = curParams.x.coerceIn(0, maxX)
            val clampedY = curParams.y.coerceIn((24 * m.density).roundToInt(), (m.heightPixels - (80 * m.density).roundToInt()).coerceAtLeast((24 * m.density).roundToInt()))
            if (curParams.width != desiredW || curParams.x != clampedX || curParams.y != clampedY) {
                curParams.width = desiredW
                curParams.x = clampedX
                curParams.y = clampedY
                runCatching { wm.updateViewLayout(view, curParams) }
            }
        }
        view.bind(snapshot, SystemClock.elapsedRealtime())
        announceForScreenReaderIfNeeded(hostContext, view, snapshot)

        mainHandler.removeCallbacks(tickRunnable)
        mainHandler.postDelayed(tickRunnable, 1_000L)
    }

    private fun createAndAttachHud(
        hostContext: Context,
        wm: WindowManager,
        windowType: Int,
        isA11yOverlay: Boolean,
    ): HudCapsuleView? {
        val metrics = hostContext.resources.displayMetrics
        val density = metrics.density
        fun dp(v: Int): Int = (v * density).roundToInt()

        val collapsed = MainScreenTaskHudPrefs.isCollapsed(hostContext)
        val maxCapsuleWidth = (metrics.widthPixels - dp(24)).coerceAtLeast(dp(180)).coerceAtMost(dp(376))
        val targetWidth = if (collapsed) WindowManager.LayoutParams.WRAP_CONTENT else maxCapsuleWidth

        val defaultY = dp(44)
        val defaultX = ((metrics.widthPixels - maxCapsuleWidth) / 2).coerceAtLeast(dp(12))
        val stored = MainScreenTaskHudPrefs.readPosition(hostContext)
        val initX = stored?.first?.coerceIn(dp(6), (metrics.widthPixels - dp(120)).coerceAtLeast(dp(6))) ?: defaultX
        val initY = stored?.second?.coerceIn(dp(28), (metrics.heightPixels - dp(100)).coerceAtLeast(dp(28))) ?: defaultY

        val params = WindowManager.LayoutParams(
            targetWidth,
            WindowManager.LayoutParams.WRAP_CONTENT,
            windowType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = initX
            y = initY
            title = "DSH AI Task Progress"
        }

        val capsule = HudCapsuleView(
            context = hostContext,
            initialCollapsed = collapsed,
            onToggleCollapsed = { nowCollapsed ->
                MainScreenTaskHudPrefs.setCollapsed(hostContext, nowCollapsed)
                val curParams = hudParams ?: return@HudCapsuleView
                val m = hostContext.resources.displayMetrics
                val fullW = (m.widthPixels - (24 * m.density).roundToInt()).coerceAtLeast((180 * m.density).roundToInt()).coerceAtMost((376 * m.density).roundToInt())
                curParams.width = if (nowCollapsed) WindowManager.LayoutParams.WRAP_CONTENT else fullW
                if (!nowCollapsed) {
                    curParams.x = curParams.x.coerceIn(
                        (6 * m.density).roundToInt(),
                        (m.widthPixels - fullW - (6 * m.density).roundToInt()).coerceAtLeast(0),
                    )
                }
                hudView?.let { v -> runCatching { wm.updateViewLayout(v, curParams) } }
            },
            onDragBy = { dx, dy, finished ->
                val curParams = hudParams ?: return@HudCapsuleView
                val v = hudView ?: return@HudCapsuleView
                val m = hostContext.resources.displayMetrics
                val vw = v.width.takeIf { it > 0 } ?: (200 * m.density).roundToInt()
                val vh = v.height.takeIf { it > 0 } ?: (56 * m.density).roundToInt()
                curParams.x = (curParams.x + dx).coerceIn(0, (m.widthPixels - vw).coerceAtLeast(0))
                curParams.y = (curParams.y + dy).coerceIn((24 * m.density).roundToInt(), (m.heightPixels - vh - (24 * m.density).roundToInt()).coerceAtLeast((24 * m.density).roundToInt()))
                runCatching { wm.updateViewLayout(v, curParams) }
                if (finished) {
                    MainScreenTaskHudPrefs.writePosition(hostContext, curParams.x, curParams.y)
                }
            },
            onScreenOff = {
                mainHandler.removeCallbacks(tickRunnable)
            },
        )

        val added = runCatching { wm.addView(capsule, params) }
        if (added.isFailure) return null

        hudWindowManager = wm
        hudView = capsule
        hudParams = params
        hostedOnAccessibilityOverlay = isA11yOverlay

        if (ValueAnimator.areAnimatorsEnabled()) {
            capsule.alpha = 0f
            capsule.translationY = -dp(10).toFloat()
            capsule.animate()
                .alpha(1f)
                .translationY(0f)
                .setDuration(180L)
                .setInterpolator(DecelerateInterpolator())
                .start()
        }
        return capsule
    }

    private fun removeHudImmediate() {
        mainHandler.removeCallbacks(tickRunnable)
        val view = hudView
        val wm = hudWindowManager
        hudView = null
        hudParams = null
        hudWindowManager = null
        hostedOnAccessibilityOverlay = false
        lastAnnouncedPhase = null
        if (view != null && wm != null) {
            view.releaseAnimators()
            runCatching { wm.removeViewImmediate(view) }
        }
    }

    /**
     * 在屏幕阅读器（TalkBack 触摸浏览）开启时，按阶段变更礼貌播报一次进度，不污染常规无障碍树。
     */
    @Suppress("DEPRECATION")
    private fun announceForScreenReaderIfNeeded(
        context: Context,
        view: View,
        snapshot: MainScreenTaskHudSnapshot,
    ) {
        val am = context.getSystemService(AccessibilityManager::class.java) ?: return
        if (!am.isEnabled || !am.isTouchExplorationEnabled) return
        val now = SystemClock.elapsedRealtime()
        if (snapshot.phase == lastAnnouncedPhase && now - lastAnnouncedAtMs < 4_000L) return
        lastAnnouncedPhase = snapshot.phase
        lastAnnouncedAtMs = now
        val tr = LauncherText(context, AppLanguage.current(context))::tr
        val stepPart = when {
            snapshot.stepTotal != null -> "，${snapshot.stepDone}/${snapshot.stepTotal}"
            snapshot.stepDone > 0 -> "，${snapshot.stepDone}"
            else -> ""
        }
        runCatching {
            view.announceForAccessibility("${tr(snapshot.titleKey)}$stepPart。${tr(snapshot.detailKey)}")
        }
    }

    /**
     * 在主屏点击/操作坐标处闪出 520ms 的双环衰减涟漪（`FLAG_NOT_TOUCHABLE`，零遮挡、即画即撤）。
     */
    private fun spawnTapRipple(appContext: Context, tapX: Int, tapY: Int) {
        if (!ValueAnimator.areAnimatorsEnabled()) return
        val a11yService = DeepSeekAccessibilityService.current()
        val hostContext: Context = a11yService ?: if (runCatching { Settings.canDrawOverlays(appContext) }.getOrDefault(false)) {
            appContext
        } else {
            return
        }
        val wm = hostContext.getSystemService(WindowManager::class.java) ?: return
        val type = if (a11yService != null) {
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY
        } else {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        }
        val sizePx = (68f * hostContext.resources.displayMetrics.density).roundToInt().coerceAtLeast(48)
        val rippleView = MainScreenTapRippleView(hostContext) { finishedView ->
            runCatching { wm.removeViewImmediate(finishedView) }
        }
        val params = WindowManager.LayoutParams(
            sizePx,
            sizePx,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = (tapX - sizePx / 2).coerceAtLeast(0)
            y = (tapY - sizePx / 2).coerceAtLeast(0)
            title = "DSH Tap Feedback"
        }
        if (runCatching { wm.addView(rippleView, params) }.isSuccess) {
            rippleView.startRipple()
        }
    }
}

/**
 * 实况胶囊主体视图（零 XML 膨胀开销、严格隔离无障碍节点树、自带液态深海瓷韵高光描边与进度光轨）。
 */
@SuppressLint("ViewConstructor", "ClickableViewAccessibility")
private class HudCapsuleView(
    context: Context,
    initialCollapsed: Boolean,
    private val onToggleCollapsed: (Boolean) -> Unit,
    private val onDragBy: (dx: Int, dy: Int, finished: Boolean) -> Unit,
    private val onScreenOff: () -> Unit,
) : FrameLayout(context) {
    private val density = resources.displayMetrics.density
    private fun dp(v: Float): Int = (v * density).roundToInt()

    private var collapsed = initialCollapsed
    private var latestSnapshot = MainScreenTaskHudSnapshot()
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

    private val capsuleBg = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = 22f * density
        setColor(0xEE121924.toInt())
        setStroke(dp(1.2f).coerceAtLeast(1), 0x8838BDF8.toInt())
    }

    private val avatarRingDrawable = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.TRANSPARENT)
        setStroke(dp(1.8f).coerceAtLeast(1), 0xFF38BDF8.toInt())
    }

    private val avatarImage = ImageView(context).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setOval(0, 0, view.width, view.height)
            }
        }
        clipToOutline = true
    }

    private val avatarContainer = FrameLayout(context).apply {
        val avatarPx = dp(30f)
        layoutParams = LinearLayout.LayoutParams(avatarPx, avatarPx)
        addView(avatarImage, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
        addView(View(context).apply { background = avatarRingDrawable }, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    private val titleView = TextView(context).apply {
        setTextColor(0xFFF8FAFC.toInt())
        textSize = 13f
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
    }

    private val stepBadgeBg = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = 999f * density
        setColor(0x2E38BDF8)
    }

    private val stepBadgeView = TextView(context).apply {
        setTextColor(0xFF7DD3FC.toInt())
        textSize = 10.5f
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        background = stepBadgeBg
        setPadding(dp(6f), dp(1.5f), dp(6f), dp(1.5f))
        maxLines = 1
    }

    private val timerView = TextView(context).apply {
        setTextColor(0xFF94A3B8.toInt())
        textSize = 11f
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL)
        maxLines = 1
    }

    private val detailView = TextView(context).apply {
        setTextColor(0xFFCBD5E1.toInt())
        textSize = 11.5f
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
    }

    private val textColumn = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_VERTICAL
        addView(
            LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                addView(titleView, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
                addView(stepBadgeView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    marginStart = dp(6f)
                })
                addView(timerView, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    marginStart = dp(6f)
                })
            },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
        )
        addView(
            detailView,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(2f)
            },
        )
    }

    private val compactLabelView = TextView(context).apply {
        setTextColor(0xFFF1F5F9.toInt())
        textSize = 12f
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        maxLines = 1
        visibility = View.GONE
    }

    private val pauseResumeBtn = buildActionPill(0x2638BDF8, 0xFF7DD3FC.toInt())
    private val stopBtn = buildActionPill(0x2EF87171, 0xFFFCA5A5.toInt())
    private val chatBtn = buildActionPill(0x24FFFFFF, 0xFFE2E8F0.toInt())
    private val closeBtn = buildActionPill(0x1FFFFFFF, 0xFF94A3B8.toInt())

    private val actionsRow = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addView(pauseResumeBtn, pillLayoutParams())
        addView(stopBtn, pillLayoutParams())
        addView(chatBtn, pillLayoutParams())
        addView(closeBtn, pillLayoutParams())
    }

    private val progressTrack = HudProgressTrackView(context)

    private var pulseAnimator: ValueAnimator? = null
    private var currentAvatarRes = 0

    init {
        // 关键防自环隔离：本胶囊及其全部子视图对 AccessibilityNodeInfo 采集器彻底隐形
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        background = capsuleBg
        outlineProvider = ViewOutlineProvider.BACKGROUND
        clipToOutline = true
        elevation = 8f * density

        val contentRow = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10f), dp(8f), dp(9f), dp(10f))
            addView(avatarContainer)
            addView(
                textColumn,
                LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginStart = dp(9f)
                    marginEnd = dp(6f)
                },
            )
            addView(
                compactLabelView,
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                    marginStart = dp(7f)
                    marginEnd = dp(4f)
                },
            )
            addView(actionsRow)
        }

        addView(contentRow, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
        addView(
            progressTrack,
            LayoutParams(LayoutParams.MATCH_PARENT, dp(2.5f).coerceAtLeast(2), Gravity.BOTTOM),
        )

        installDragAndTapToggle(this)
        installDragAndTapToggle(avatarContainer)
        installDragAndTapToggle(textColumn)
        installDragAndTapToggle(compactLabelView)

        chatBtn.setOnClickListener { v ->
            v.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK)
            openHarnessConversation(context)
        }
        closeBtn.setOnClickListener { v ->
            v.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
            MainScreenTaskTracker.dismissByUser(context)
        }
        stopBtn.setOnClickListener { v ->
            v.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            MainScreenTaskTracker.performUserControl(context, "stop")
        }
        pauseResumeBtn.setOnClickListener { v ->
            v.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK)
            val action = if (latestSnapshot.canResume) "resume" else "pause"
            MainScreenTaskTracker.performUserControl(context, action)
        }
    }

    override fun onScreenStateChanged(screenState: Int) {
        super.onScreenStateChanged(screenState)
        if (screenState == SCREEN_STATE_OFF) {
            onScreenOff()
        }
    }

    fun bind(snapshot: MainScreenTaskHudSnapshot, nowElapsedMs: Long) {
        latestSnapshot = snapshot
        val text = LauncherText(context, AppLanguage.current(context))
        val tr = text::tr

        val accentColor: Int
        val borderColor: Int
        val detailColor: Int
        val desiredAvatarName: String
        when (snapshot.phase) {
            MainScreenTaskPhase.OBSERVING, MainScreenTaskPhase.ACTING -> {
                accentColor = 0xFF38BDF8.toInt()
                borderColor = 0x8C38BDF8.toInt()
                detailColor = 0xFFCBD5E1.toInt()
                desiredAvatarName = "overlay_whale_working"
            }
            MainScreenTaskPhase.THINKING -> {
                accentColor = 0xFF818CF8.toInt()
                borderColor = 0x8C818CF8.toInt()
                detailColor = 0xFFCBD5E1.toInt()
                desiredAvatarName = "overlay_whale_thinking"
            }
            MainScreenTaskPhase.PAUSED_OR_BLOCKED -> {
                accentColor = 0xFFF59E0B.toInt()
                borderColor = 0xB8F59E0B.toInt()
                detailColor = 0xFFFDE68A.toInt()
                desiredAvatarName = "overlay_whale_alert"
            }
            MainScreenTaskPhase.COMPLETED -> {
                accentColor = 0xFF34D399.toInt()
                borderColor = 0xA834D399.toInt()
                detailColor = 0xFFA7F3D0.toInt()
                desiredAvatarName = "overlay_whale_happy"
            }
            MainScreenTaskPhase.FAILED -> {
                accentColor = 0xFFF87171.toInt()
                borderColor = 0xB8F87171.toInt()
                detailColor = 0xFFFECACA.toInt()
                desiredAvatarName = "overlay_whale_alert"
            }
            MainScreenTaskPhase.CANCELLED, MainScreenTaskPhase.IDLE -> {
                accentColor = 0xFF94A3B8.toInt()
                borderColor = 0x6694A3B8
                detailColor = 0xFF94A3B8.toInt()
                desiredAvatarName = "overlay_whale_peek"
            }
        }

        capsuleBg.setStroke(dp(1.2f).coerceAtLeast(1), borderColor)
        avatarRingDrawable.setStroke(dp(1.8f).coerceAtLeast(1), accentColor)

        @SuppressLint("DiscouragedApi")
        val resolvedRes = context.resources.getIdentifier(desiredAvatarName, "drawable", context.packageName)
            .takeIf { it != 0 } ?: R.drawable.overlay_ball_mark
        if (resolvedRes != currentAvatarRes) {
            currentAvatarRes = resolvedRes
            avatarImage.setImageResource(resolvedRes)
            val scale = if (resolvedRes == R.drawable.overlay_ball_mark) 1.14f else 1.04f
            avatarImage.scaleX = scale
            avatarImage.scaleY = scale
        }

        titleView.text = tr(snapshot.titleKey.ifBlank { "AI 正在操作主屏" })
        detailView.text = tr(snapshot.detailKey)
        detailView.setTextColor(detailColor)

        val stepText = when {
            snapshot.stepTotal != null -> "${snapshot.stepDone}/${snapshot.stepTotal}"
            snapshot.stepDone > 0 -> "${tr("步骤")} ${snapshot.stepDone}"
            else -> ""
        }
        stepBadgeView.visibility = if (stepText.isNotEmpty()) View.VISIBLE else View.GONE
        stepBadgeView.text = stepText
        stepBadgeView.setTextColor(accentColor)
        stepBadgeBg.setColor((accentColor and 0x00FFFFFF) or 0x29000000)

        val elapsedText = snapshot.formatElapsed(nowElapsedMs)
        timerView.text = elapsedText
        compactLabelView.text = if (stepText.isNotEmpty()) "$stepText · $elapsedText" else elapsedText

        // 折叠态 vs 展开态切换
        textColumn.visibility = if (collapsed) View.GONE else View.VISIBLE
        actionsRow.visibility = if (collapsed) View.GONE else View.VISIBLE
        compactLabelView.visibility = if (collapsed) View.VISIBLE else View.GONE

        // 快捷动作按钮文案与显隐
        if (snapshot.canPause || snapshot.canResume) {
            pauseResumeBtn.visibility = View.VISIBLE
            pauseResumeBtn.text = tr(if (snapshot.canResume) "继续" else "暂停")
        } else {
            pauseResumeBtn.visibility = View.GONE
        }
        stopBtn.visibility = if (snapshot.canStop) View.VISIBLE else View.GONE
        stopBtn.text = tr("停止")

        chatBtn.text = tr("对话")
        chatBtn.visibility = View.VISIBLE

        closeBtn.text = "✕"
        closeBtn.visibility = if (!snapshot.phase.isActive) View.VISIBLE else View.GONE

        progressTrack.configure(
            accentColor = accentColor,
            fraction = snapshot.progressFraction,
            indeterminate = snapshot.phase.isActive && snapshot.progressFraction == null,
        )
        syncPulseAnimation(snapshot.phase.isActive)
    }

    fun updateTimerOnly(snapshot: MainScreenTaskHudSnapshot, nowElapsedMs: Long) {
        val text = LauncherText(context, AppLanguage.current(context))
        val tr = text::tr
        if (snapshot.phase != latestSnapshot.phase || snapshot.titleKey != latestSnapshot.titleKey) {
            bind(snapshot, nowElapsedMs)
            return
        }
        latestSnapshot = snapshot
        val elapsedText = snapshot.formatElapsed(nowElapsedMs)
        timerView.text = elapsedText
        val stepText = when {
            snapshot.stepTotal != null -> "${snapshot.stepDone}/${snapshot.stepTotal}"
            snapshot.stepDone > 0 -> "${tr("步骤")} ${snapshot.stepDone}"
            else -> ""
        }
        compactLabelView.text = if (stepText.isNotEmpty()) "$stepText · $elapsedText" else elapsedText
    }

    fun releaseAnimators() {
        pulseAnimator?.cancel()
        pulseAnimator = null
        progressTrack.stopShimmer()
    }

    private fun syncPulseAnimation(active: Boolean) {
        if (!active || !ValueAnimator.areAnimatorsEnabled()) {
            pulseAnimator?.cancel()
            pulseAnimator = null
            avatarContainer.alpha = 1f
            return
        }
        if (pulseAnimator?.isRunning == true) return
        pulseAnimator = ValueAnimator.ofFloat(1f, 0.72f).apply {
            duration = 950L
            repeatCount = ValueAnimator.INFINITE
            repeatMode = ValueAnimator.REVERSE
            addUpdateListener { anim ->
                avatarContainer.alpha = anim.animatedValue as Float
            }
            start()
        }
    }

    private fun buildActionPill(bgColor: Int, fgColor: Int): TextView = TextView(context).apply {
        setTextColor(fgColor)
        textSize = 11.5f
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        gravity = Gravity.CENTER
        minHeight = dp(28f)
        setPadding(dp(9f), dp(4f), dp(9f), dp(4f))
        background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = 999f * density
            setColor(bgColor)
        }
        isClickable = true
        isFocusable = false
    }

    private fun pillLayoutParams(): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            marginStart = dp(4f)
        }

    private fun installDragAndTapToggle(target: View) {
        var downRawX = 0f
        var downRawY = 0f
        var lastRawX = 0f
        var lastRawY = 0f
        var dragging = false
        target.setOnTouchListener { v, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    lastRawX = event.rawX
                    lastRawY = event.rawY
                    dragging = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val totalDx = event.rawX - downRawX
                    val totalDy = event.rawY - downRawY
                    if (!dragging && hypot(totalDx.toDouble(), totalDy.toDouble()) > touchSlop) {
                        dragging = true
                    }
                    if (dragging) {
                        val dx = (event.rawX - lastRawX).roundToInt()
                        val dy = (event.rawY - lastRawY).roundToInt()
                        if (dx != 0 || dy != 0) {
                            lastRawX = event.rawX
                            lastRawY = event.rawY
                            onDragBy(dx, dy, false)
                        }
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (dragging) {
                        onDragBy(0, 0, true)
                    } else {
                        v.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
                        collapsed = !collapsed
                        onToggleCollapsed(collapsed)
                        bind(latestSnapshot, SystemClock.elapsedRealtime())
                    }
                    dragging = false
                    true
                }
                MotionEvent.ACTION_CANCEL -> {
                    if (dragging) onDragBy(0, 0, true)
                    dragging = false
                    true
                }
                else -> false
            }
        }
    }

    private fun openHarnessConversation(context: Context) {
        val intent = Intent(context, KeepAliveEntryActivity::class.java).addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP,
        )
        val pending = PendingIntent.getActivity(
            context,
            0x4453,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        if (runCatching { pending.send() }.isFailure) {
            runCatching { context.startActivity(intent) }
        }
    }
}

/**
 * 胶囊底部 2.5dp 进度光轨：有确定步数时平滑展示比例，思考/单步观察时展示游动彗星流光。
 */
private class HudProgressTrackView(context: Context) : View(context) {
    private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = 0x26FFFFFF
    }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = 0xFF38BDF8.toInt()
    }
    private val rect = RectF()
    private var fraction: Float? = null
    private var indeterminate = false
    private var shimmerPhase = 0f
    private var animator: ValueAnimator? = null

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun configure(accentColor: Int, fraction: Float?, indeterminate: Boolean) {
        fillPaint.color = accentColor
        this.fraction = fraction
        this.indeterminate = indeterminate
        if (indeterminate && ValueAnimator.areAnimatorsEnabled()) {
            if (animator?.isRunning != true) {
                animator = ValueAnimator.ofFloat(0f, 1f).apply {
                    duration = 1_350L
                    repeatCount = ValueAnimator.INFINITE
                    interpolator = LinearInterpolator()
                    addUpdateListener { a ->
                        shimmerPhase = a.animatedValue as Float
                        invalidate()
                    }
                    start()
                }
            }
        } else {
            stopShimmer()
            invalidate()
        }
    }

    fun stopShimmer() {
        animator?.cancel()
        animator = null
    }

    override fun onDetachedFromWindow() {
        stopShimmer()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return
        canvas.drawRect(0f, 0f, w, h, trackPaint)
        val det = fraction
        if (det != null) {
            rect.set(0f, 0f, (w * det).coerceIn(0f, w), h)
            canvas.drawRect(rect, fillPaint)
        } else if (indeterminate) {
            val seg = w * 0.34f
            val start = (w + seg) * shimmerPhase - seg
            val left = start.coerceAtLeast(0f)
            val right = (start + seg).coerceAtMost(w)
            if (right > left) {
                rect.set(left, 0f, right, h)
                canvas.drawRect(rect, fillPaint)
            }
        } else {
            rect.set(0f, 0f, w, h)
            canvas.drawRect(rect, fillPaint)
        }
    }
}

/**
 * 主屏点击落点双环衰减涟漪视图（520ms 播完即撤，不拦截触摸，不进入无障碍树）。
 */
@SuppressLint("ViewConstructor")
private class MainScreenTapRippleView(
    context: Context,
    private val onFinished: (View) -> Unit,
) : View(context) {
    private val density = resources.displayMetrics.density
    private val outerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2.2f * density
        color = 0xFF38BDF8.toInt()
    }
    private val innerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = 0x5534D399
    }
    private var progress = 0f
    private var animator: ValueAnimator? = null

    init {
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun startRipple() {
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 520L
            interpolator = DecelerateInterpolator()
            addUpdateListener { a ->
                progress = a.animatedValue as Float
                invalidate()
                if (progress >= 1f) {
                    onFinished(this@MainScreenTapRippleView)
                }
            }
            start()
        }
    }

    override fun onDetachedFromWindow() {
        animator?.cancel()
        animator = null
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val cx = width / 2f
        val cy = height / 2f
        val maxR = (minOf(width, height) / 2f - 3f * density).coerceAtLeast(4f)
        val outerR = 6f * density + (maxR - 6f * density) * progress
        val innerR = (10f * density * (1f - progress * 0.45f)).coerceAtLeast(2f)
        outerPaint.alpha = ((1f - progress) * 240f).roundToInt().coerceIn(0, 255)
        innerPaint.alpha = ((1f - progress) * 150f).roundToInt().coerceIn(0, 255)
        canvas.drawCircle(cx, cy, innerR, innerPaint)
        canvas.drawCircle(cx, cy, outerR, outerPaint)
    }
}
