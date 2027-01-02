package io.deepseekharness.mobile.virtualscreen

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PorterDuff
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.Editable
import android.text.TextUtils
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*
import androidx.compose.ui.graphics.toArgb
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.widget.CompoundButtonCompat
import io.deepseekharness.mobile.APP_LIST_PERMISSION
import io.deepseekharness.mobile.AppForeground
import io.deepseekharness.mobile.AppLanguage
import io.deepseekharness.mobile.AppListAccess
import io.deepseekharness.mobile.AppOrientationPreference
import io.deepseekharness.mobile.AppThemePreference
import io.deepseekharness.mobile.R
import io.deepseekharness.mobile.launcher.DshPalette
import io.deepseekharness.mobile.launcher.LauncherAppearance
import io.deepseekharness.mobile.launcher.LauncherAppearanceStore
import io.deepseekharness.mobile.launcher.LauncherText
import io.deepseekharness.mobile.launcher.buildDshPalette
import io.deepseekharness.mobile.launcher.launcherErrorMessage
import io.deepseekharness.mobile.runtime.TaskNotification
import io.deepseekharness.mobile.shizuku.DeviceShellAccess
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** 原生独立页面：选择目标应用、查看副屏和切换小窗。退出页面不结束副屏。 */
class VirtualScreenActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var rootLayout: LinearLayout
    private lateinit var headerRow: LinearLayout
    private lateinit var statusCard: LinearLayout
    private lateinit var controlsDock: LinearLayout
    private lateinit var controlsRow: LinearLayout
    private lateinit var status: TextView
    private lateinit var statusBadge: TextView
    private lateinit var picker: LinearLayout
    private lateinit var content: FrameLayout
    private lateinit var back: Button
    private lateinit var floating: Button
    private lateinit var pipButton: Button
    private lateinit var stop: Button
    private lateinit var record: Button
    private lateinit var modes: HorizontalScrollView
    private lateinit var palette: DshPalette
    private var wallpaperView: ImageView? = null
    private var wallpaperBitmap: Bitmap? = null
    private var cachedLauncherText: LauncherText? = null
    private val appIcons = mutableMapOf<String, Drawable?>()
    @Volatile private var inPipMode = false
    private var pendingEnterPip = false
    private val modeButtons = mutableMapOf<String, Button>()
    /**
     * 「读取应用列表」未授予、且清单确实读空时的提示条。
     *
     * 不能只看「权限未授予」：荣耀 MagicOS 11 上 `QUERY_ALL_PACKAGES` 已够用，而这条
     * OEM 权限同样存在；按权限状态直接拦会把能用的列表说成缺权限。提示条只在
     * [appListHasEntries] 为 false 时出现。
     */
    private lateinit var appListNotice: LinearLayout
    /** 上次 onResume 时是否处于「权限未授予且清单为空」：从系统设置回来后凭它决定要不要重读。 */
    private var appListRestricted = false
    /** 上一轮读取是否拿到了条目；默认 true，避免首次进入时提示条先闪一下。 */
    private var appListHasEntries = true
    /** 重新读取应用清单；权限授予后由提示条、权限回调与 onResume 调用。 */
    private var reloadEntries: (() -> Unit)? = null
    /**
     * 页面里的预览：与悬浮小窗同样是一个 [VirtualScreenFrame]（画面 + 右下角缩放手柄），
     * 尺寸也走同一条规则与同一条偏好键，于是「预览页看到的」与「小窗里的」永远是同一个东西。
     */
    private var preview: VirtualScreenFrame? = null
    private var selecting = true
    @Volatile private var resumed = false
    private var actionPending = false
    private var stopPending = false
    private var launchPendingUntil = 0L
    private var createdLanguage = ""
    private var createdTheme = ""
    private var createdAppearance: LauncherAppearance? = null

    /** 连续刷新失败次数；一次成功即清零（重试节奏与提示见 [VirtualScreenPolicy]）。 */
    private var consecutiveRefreshFailures = 0
    private data class Entry(val label: String, val component: String, val packageName: String)

    /**
     * 让本页面的颜色令牌与控件默认样式都按**已保存的应用主题**解析。
     *
     * `values/` 与 `values-night/` 的资源限定符认的是**系统**深色模式，而应用主题可以和系统不同：
     * 用户选了深色、系统还是浅色时，本页背景会自己判深浅画成深色，而 Button / CheckBox /
     * EditText / ListView 的默认样式仍由 `Theme.AppCompat.DayNight.NoActionBar` 按系统解析成
     * 浅色（浅底深字），叠在深色页面上就是「副屏这页没跟主题走」的样子。
     * 在 attachBaseContext 阶段覆写 `uiMode` 之后，`getColor(R.color.*)`、`?attr/colorAccent`
     * 与控件默认样式就统一到同一套主题上了。
     */
    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(AppThemePreference.palette(AppLanguage.localizedContext(base)))
    }

    private fun cardDrawable(
        fillColor: Int = palette.cardBg.toArgb(),
        strokeColor: Int = palette.line.toArgb(),
        radiusDp: Int = 18,
        strokeWidthDp: Float = 1f,
    ): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(radiusDp).toFloat()
        setColor(fillColor)
        if ((strokeColor ushr 24) > 0) {
            setStroke((strokeWidthDp * resources.displayMetrics.density).toInt().coerceAtLeast(1), strokeColor)
        }
    }

    private fun ripplePillDrawable(
        fillColor: Int,
        strokeColor: Int,
        radiusDp: Int = 14,
        strokeWidthDp: Float = 1f,
    ): Drawable {
        val base = cardDrawable(fillColor, strokeColor, radiusDp, strokeWidthDp)
        val mask = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(radiusDp).toFloat()
            setColor(Color.WHITE)
        }
        val rippleColor = if (palette.isDark) 0x33FFFFFF else 0x22000000
        return RippleDrawable(ColorStateList.valueOf(rippleColor), base, mask)
    }

    private fun stylePillButton(
        button: Button,
        fillColor: Int,
        textColor: Int,
        strokeColor: Int,
        radiusDp: Int = 14,
        bold: Boolean = true,
    ) {
        button.isAllCaps = false
        button.stateListAnimator = null
        button.elevation = 0f
        button.background = ripplePillDrawable(fillColor, strokeColor, radiusDp)
        button.setTextColor(textColor)
        button.typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        button.minHeight = dp(40)
        button.minimumHeight = dp(40)
    }

    private fun themedBorderColor(focus: Boolean = false): Int {
        val app = palette.appearance
        return if (focus || app.borderScope == io.deepseekharness.mobile.launcher.CardBorderScope.ALL) {
            palette.borderColor.copy(alpha = if (palette.isDark) 0.42f else 0.32f).toArgb()
        } else {
            palette.line.toArgb()
        }
    }

    private fun styleModeChips(running: Boolean, activeMode: String) {
        val border = themedBorderColor()
        modeButtons.forEach { (mode, button) ->
            val selected = running && mode == activeMode
            val fill = if (selected) palette.accent.toArgb() else palette.cardBg.toArgb()
            val fg = if (selected) palette.onAccent.toArgb() else palette.cardInk.toArgb()
            val stroke = if (selected) palette.accent.toArgb() else border
            stylePillButton(button, fill, fg, stroke, radiusDp = 999, bold = selected)
            button.alpha = if (!running) 0.45f else if (selected || !actionPending) 1f else 0.65f
        }
    }

    private fun styleControlButtons(running: Boolean, recording: Boolean, hasSession: Boolean) {
        val accentSoft = palette.accentSoft.copy(alpha = palette.effectiveControlAlpha).toArgb()
        val accentLine = palette.accentLine.toArgb()
        val normalBg = palette.cardBg.toArgb()
        val normalLine = themedBorderColor()
        val cardInk = palette.cardInk.toArgb()
        stylePillButton(back, normalBg, cardInk, normalLine, radiusDp = 12, bold = false)
        stylePillButton(floating, accentSoft, palette.accent.toArgb(), accentLine, radiusDp = 12, bold = true)
        stylePillButton(pipButton, normalBg, cardInk, normalLine, radiusDp = 12, bold = false)
        if (recording) {
            stylePillButton(record, palette.amberSoft.toArgb(), palette.amberText.toArgb(), palette.amberLine.toArgb(), radiusDp = 12, bold = true)
        } else {
            stylePillButton(record, normalBg, cardInk, normalLine, radiusDp = 12, bold = false)
        }
        stylePillButton(stop, palette.redSoft.toArgb(), palette.redText.toArgb(), palette.redLine.toArgb(), radiusDp = 12, bold = true)

        back.alpha = if (back.isEnabled) 1f else 0.42f
        floating.alpha = if (floating.isEnabled) 1f else 0.42f
        pipButton.alpha = if (running) 1f else 0.42f
        record.alpha = if (record.isEnabled) 1f else 0.42f
        stop.alpha = if (hasSession && !stopPending) 1f else 0.42f
    }

    private fun localizedVirtualScreenError(): String {
        val code = VirtualScreenService.lastErrorCode
        val raw = VirtualScreenService.lastError
        if (code.isNotBlank()) {
            val generic = launcherErrorMessage("NATIVE_OPERATION_FAILED")
            val message = launcherErrorMessage(code)
            if (message != generic || raw.isBlank()) {
                val tr = (cachedLauncherText ?: LauncherText(this, AppLanguage.current(this)).also { cachedLauncherText = it })::tr
                val mapped = tr(message)
                if (mapped.isNotBlank()) return mapped
            }
        }
        return raw
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        AppOrientationPreference.apply(this)
        createdLanguage = AppLanguage.current(this)
        cachedLauncherText = LauncherText(this, createdLanguage)
        createdTheme = AppThemePreference.current(this)
        inPipMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode
        val appearance = LauncherAppearanceStore.read(this)
        createdAppearance = appearance
        val systemDark = (applicationContext.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val isDark = AppThemePreference.isDark(createdTheme, systemDark)
        palette = buildDshPalette(isDark, appearance)

        val shortScreen = resources.configuration.screenHeightDp < 480
        val surface = palette.bg.toArgb()
        val ink = palette.ink.toArgb()
        val cardInk = palette.cardInk.toArgb()
        val cardMuted = palette.cardMuted.toArgb()
        val cardBorder = themedBorderColor()
        val accentArgb = palette.accent.toArgb()

        // 顶层承载壁纸 / 深海极光背景 + 透明前景滚动层，使原生副屏与启动器视觉主题完全一致。
        val windowRoot = FrameLayout(this).apply {
            setBackgroundColor(surface)
        }
        val ambientBackdrop = View(this).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                intArrayOf(
                    palette.accent.copy(alpha = if (isDark) 0.16f else 0.10f).toArgb(),
                    surface,
                    palette.accentGlow.copy(alpha = if (isDark) 0.12f else 0.08f).toArgb(),
                ),
            )
        }
        windowRoot.addView(ambientBackdrop, FrameLayout.LayoutParams(-1, -1))
        val wallpaper = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            visibility = View.GONE
        }
        wallpaperView = wallpaper
        val scrimView = View(this).apply {
            setBackgroundColor(palette.bgScrim.toArgb())
            visibility = View.GONE
        }
        windowRoot.addView(wallpaper, FrameLayout.LayoutParams(-1, -1))
        windowRoot.addView(scrimView, FrameLayout.LayoutParams(-1, -1))
        appearance.backgroundUri?.let { uriString ->
            worker.execute {
                val bmp = LauncherAppearanceStore.decodeSampledBitmap(this, uriString, maxEdge = 1600)
                main.post {
                    if (isDestroyed) {
                        bmp?.recycle()
                        return@post
                    }
                    if (bmp != null && !bmp.isRecycled) {
                        val previous = wallpaperBitmap
                        wallpaperBitmap = bmp
                        wallpaper.setImageBitmap(bmp)
                        wallpaper.visibility = View.VISIBLE
                        scrimView.visibility = View.VISIBLE
                        previous?.recycle()
                    }
                }
            }
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.TRANSPARENT)
        }
        rootLayout = root
        windowRoot.addView(root, FrameLayout.LayoutParams(-1, -1))
        activeInstance?.takeIf { it !== this && !it.isFinishing && !it.isDestroyed }?.finish()
        activeInstance = this
        pendingEnterPip = intent?.getBooleanExtra(EXTRA_ENTER_PIP, false) == true
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            if (inPipMode) {
                view.setPadding(0, 0, 0, 0)
            } else {
                val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                view.setPadding(dp(14) + safe.left, safe.top + dp(6), dp(14) + safe.right, safe.bottom + dp(8))
            }
            insets
        }

        // 顶部页头：圆角返回胶囊 + 页面标题 + 运行态胶囊
        headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(2), 0, dp(8))
        }
        val backPageBtn = Button(this).apply {
            setText(R.string.virtual_screen_back)
            textSize = 13f
            setPadding(dp(14), 0, dp(14), 0)
            stylePillButton(this, palette.cardBg.toArgb(), cardInk, cardBorder, radiusDp = 999, bold = true)
            setOnClickListener { finish() }
        }
        val titleView = TextView(this).apply {
            text = getString(R.string.virtual_screen_title)
            textSize = 18f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(ink)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(12), 0, dp(8), 0)
        }
        statusBadge = TextView(this).apply {
            text = getString(R.string.virtual_screen_title)
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(10), dp(4), dp(10), dp(4))
            setTextColor(accentArgb)
            background = cardDrawable(palette.accentSoft.toArgb(), palette.accentLine.toArgb(), radiusDp = 999)
            visibility = View.GONE
        }
        headerRow.addView(backPageBtn, LinearLayout.LayoutParams(-2, dp(38)))
        headerRow.addView(titleView, LinearLayout.LayoutParams(0, -2, 1f))
        headerRow.addView(statusBadge, LinearLayout.LayoutParams(-2, -2))
        root.addView(headerRow)

        // 状态摘要玻璃卡
        statusCard = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = cardDrawable(palette.cardBg.toArgb(), themedBorderColor(focus = true), radiusDp = 14)
            setPadding(dp(12), dp(8), dp(12), dp(8))
        }
        status = TextView(this).apply {
            setTextColor(cardInk)
            textSize = 12.5f
            maxLines = if (shortScreen) 1 else 3
        }
        statusCard.addView(status, LinearLayout.LayoutParams(-1, -2))
        root.addView(statusCard, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) })

        content = FrameLayout(this)
        root.addView(content, LinearLayout.LayoutParams(-1, 0, 1f))
        // 容器尺寸变了（旋转、分屏）就按新容器重算一次画面尺寸：宽度偏好不变，
        // 但「能放下的最大画面」变了，不重算就会有一个方向上被裁掉。
        // applyPagePreviewSize 内部只在尺寸真的变了时改布局参数，因此不会被这次布局再触发一次。
        content.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> applyPagePreviewSize() }
        picker = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(picker, FrameLayout.LayoutParams(-1, -1))
        fun searchBackground(focused: Boolean) = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(16).toFloat()
            setColor(palette.cardBg.toArgb())
            setStroke(
                dp(if (focused) 2 else 1).coerceAtLeast(1),
                if (focused) accentArgb else cardBorder,
            )
        }
        val search = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(2), dp(6), dp(2))
            background = searchBackground(false)
        }
        val query = EditText(this).apply {
            hint = getString(R.string.virtual_screen_search)
            setSingleLine()
            setTextColor(cardInk)
            setHintTextColor(cardMuted)
            setBackgroundColor(Color.TRANSPARENT)
            setPadding(0, 0, 0, 0)
            textSize = 14f
            minHeight = dp(44)
            filters = arrayOf(android.text.InputFilter.LengthFilter(160))
        }
        val clear = ImageButton(this).apply {
            setImageResource(android.R.drawable.ic_menu_close_clear_cancel)
            setColorFilter(cardMuted, PorterDuff.Mode.SRC_IN)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(palette.surfaceMuted.copy(alpha = 0.72f).toArgb())
            }
            contentDescription = getString(R.string.virtual_screen_clear_search)
            visibility = View.GONE
            setOnClickListener { query.text.clear(); query.requestFocus() }
        }
        search.addView(query, LinearLayout.LayoutParams(0, dp(48), 1f))
        search.addView(clear, LinearLayout.LayoutParams(dp(40), dp(40)))
        query.setOnFocusChangeListener { _, focused -> search.background = searchBackground(focused) }
        query.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                clear.visibility = if (s.isNullOrEmpty()) View.GONE else View.VISIBLE
            }
            override fun afterTextChanged(s: Editable?) = Unit
        })
        picker.addView(search, LinearLayout.LayoutParams(-1, dp(52)).apply { bottomMargin = dp(8) })
        // 未授予「读取应用列表」时才显示：解释为什么列表里只有自己，并给出申请 / 设置页两个出口。
        // 权限在 AOSP 上不存在（AppListAccess.supported=false），那里这条提示条永远不出现。
        appListNotice = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardDrawable(palette.amberSoft.toArgb(), palette.amberLine.toArgb(), radiusDp = 16)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        appListNotice.addView(TextView(this).apply {
            text = getString(R.string.virtual_screen_app_list_permission)
            setTextColor(palette.amberText.toArgb())
            textSize = 12f
        })
        val appListActions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(8), 0, 0)
        }
        val grantBtn = Button(this).apply {
            setText(R.string.virtual_screen_app_list_grant)
            textSize = 12.5f
            stylePillButton(this, accentArgb, palette.onAccent.toArgb(), accentArgb, radiusDp = 12)
            setOnClickListener { requestAppListPermission() }
        }
        val settingsBtn = Button(this).apply {
            setText(R.string.virtual_screen_app_list_settings)
            textSize = 12.5f
            stylePillButton(this, palette.cardBg.toArgb(), cardInk, cardBorder, radiusDp = 12)
            setOnClickListener { openApplicationSettings() }
        }
        appListActions.addView(grantBtn, LinearLayout.LayoutParams(0, dp(40), 1f).apply { rightMargin = dp(8) })
        appListActions.addView(settingsBtn, LinearLayout.LayoutParams(0, dp(40), 1f))
        appListNotice.addView(appListActions)
        picker.addView(appListNotice, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })
        refreshAppListNotice()
        // 两档尺寸都从规格对象读：文案里的数字与真正建会话用的像素值同源，
        // 不会再出现「文案写 800 × 363、代码里却是 1280 × 580」这种两处各写一遍的漂移。
        val density = resources.displayMetrics.density
        val portraitSpec = VirtualScreenSpec.PORTRAIT
        val landscapeSpec = VirtualScreenSpec.LANDSCAPE
        val orientationCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardDrawable(palette.cardBg.toArgb(), cardBorder, radiusDp = 16)
            setPadding(dp(10), dp(6), dp(12), dp(8))
        }
        val landscape = CheckBox(this).apply {
            text = getString(
                R.string.virtual_screen_orientation_landscape,
                landscapeSpec.dpWidth(density),
                landscapeSpec.dpHeight(density),
            )
            textSize = 13.5f
            setTextColor(cardInk)
            CompoundButtonCompat.setButtonTintList(
                this,
                ColorStateList(
                    arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                    intArrayOf(accentArgb, palette.lineStrong.toArgb()),
                ),
            )
        }
        orientationCard.addView(landscape)
        orientationCard.addView(TextView(this).apply {
            text = getString(
                R.string.virtual_screen_orientation_hint,
                portraitSpec.dpWidth(density),
                portraitSpec.dpHeight(density),
            )
            setTextColor(cardMuted)
            textSize = 11.5f
            setPadding(dp(8), 0, 0, dp(2))
            visibility = if (shortScreen) View.GONE else View.VISIBLE
        })
        picker.addView(orientationCard, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })

        val list = ListView(this).apply {
            divider = null
            dividerHeight = dp(8)
            clipToPadding = false
            setPadding(0, dp(2), 0, dp(8))
            setSelector(android.R.color.transparent)
            isVerticalScrollBarEnabled = false
        }
        picker.addView(list, LinearLayout.LayoutParams(-1, 0, 1f))
        var entries = emptyList<Entry>()
        var shown = emptyList<Entry>()
        fun filter() {
            val value = query.text.toString().trim()
            shown = entries.filter { it.label.contains(value, true) || it.packageName.contains(value, true) }
            list.adapter = object : BaseAdapter() {
                override fun getCount(): Int = shown.size
                override fun getItem(position: Int): Entry = shown[position]
                override fun getItemId(position: Int): Long = position.toLong()
                override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                    val item = shown[position]
                    val row = (convertView as? LinearLayout) ?: LinearLayout(this@VirtualScreenActivity).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        setPadding(dp(12), dp(10), dp(12), dp(10))
                        background = ripplePillDrawable(palette.cardBg.toArgb(), cardBorder, radiusDp = 16)
                        val iconView = ImageView(this@VirtualScreenActivity).apply {
                            scaleType = ImageView.ScaleType.FIT_CENTER
                            tag = "icon"
                        }
                        val col = LinearLayout(this@VirtualScreenActivity).apply {
                            orientation = LinearLayout.VERTICAL
                            setPadding(dp(12), 0, dp(8), 0)
                            addView(TextView(this@VirtualScreenActivity).apply {
                                tag = "label"
                                textSize = 14.5f
                                typeface = Typeface.DEFAULT_BOLD
                                setTextColor(cardInk)
                                maxLines = 1
                                ellipsize = TextUtils.TruncateAt.END
                            })
                            addView(TextView(this@VirtualScreenActivity).apply {
                                tag = "pkg"
                                textSize = 11.5f
                                setTextColor(cardMuted)
                                maxLines = 1
                                ellipsize = TextUtils.TruncateAt.END
                            })
                        }
                        val chevron = TextView(this@VirtualScreenActivity).apply {
                            text = "›"
                            textSize = 20f
                            setTextColor(palette.iconMuted.toArgb())
                        }
                        addView(iconView, LinearLayout.LayoutParams(dp(36), dp(36)))
                        addView(col, LinearLayout.LayoutParams(0, -2, 1f))
                        addView(chevron, LinearLayout.LayoutParams(-2, -2))
                    }
                    row.findViewWithTag<TextView>("label").text = item.label
                    row.findViewWithTag<TextView>("pkg").text = item.packageName
                    val iconView = row.findViewWithTag<ImageView>("icon")
                    val cached = appIcons.getOrPut(item.packageName) {
                        runCatching { packageManager.getApplicationIcon(item.packageName) }.getOrNull()
                    }
                    if (cached != null) iconView.setImageDrawable(cached)
                    else iconView.setImageResource(android.R.drawable.sym_def_app_icon)
                    return row
                }
            }
        }
        query.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) { filter() }
            override fun afterTextChanged(s: Editable?) = Unit
        })
        list.setOnItemClickListener { _, _, position, _ ->
            if (VirtualScreenService.current != null || android.os.SystemClock.elapsedRealtime() < launchPendingUntil) return@setOnItemClickListener
            val selected = shown.getOrNull(position) ?: return@setOnItemClickListener
            if (!DeviceShellAccess.enabled(this)) { toast(getString(R.string.virtual_screen_shell_required)); return@setOnItemClickListener }
            if (Build.VERSION.SDK_INT < 29) { toast(getString(R.string.virtual_screen_android_required)); return@setOnItemClickListener }
            try {
                launchPendingUntil = android.os.SystemClock.elapsedRealtime() + 2000
                ContextCompat.startForegroundService(this, Intent(this, VirtualScreenService::class.java)
                    .putExtra("component", selected.component)
                    // 页面的横竖屏勾选就是本次会话的方向；自适应开关沿用设置页里的偏好：
                    // 关自适应时三项尺寸仍取方向预设（与改造前逐字一致），开自适应时由服务侧
                    // 按真实屏幕尺寸算规格。规格仍走三个整型 extra，让「页面已更新、会话服务
                    // 还是旧版」的升级中途组合也能正常起会话。
                    .putVirtualScreenStart(
                        VirtualScreenSpec.preset(landscape.isChecked),
                        VirtualScreenPreferences.read(this).adaptive,
                        if (landscape.isChecked) "landscape" else "portrait"
                    ))
                status.setText(R.string.virtual_screen_creating)
            } catch (_: Exception) { launchPendingUntil = 0; toast(getString(R.string.virtual_screen_start_failed)) }
        }
        controlsDock = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardDrawable(palette.cardBg.toArgb(), cardBorder, radiusDp = 20)
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }
        controlsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        back = Button(this).apply { setText(R.string.virtual_screen_app_back); setOnClickListener { sendBack() } }
        floating = Button(this).apply {
            setText(R.string.virtual_screen_floating)
            setOnClickListener {
                try { checkNotNull(VirtualScreenService.current).showOverlay(); finish() }
                catch (_: Exception) { toast(getString(R.string.virtual_screen_overlay_required)) }
            }
        }
        pipButton = Button(this).apply {
            setText(R.string.virtual_screen_pip)
            visibility = if (VirtualScreenPipController.isSupported(this@VirtualScreenActivity)) View.VISIBLE else View.GONE
            setOnClickListener { tryEnterPip() }
        }
        stop = Button(this).apply {
            setText(R.string.virtual_screen_stop)
            setOnClickListener { stopVirtualScreen() }
        }
        record = Button(this).apply { setText(R.string.virtual_screen_record_start); setOnClickListener { toggleRecording() } }
        val actionButtons = listOf(back, floating, pipButton, record, stop)
        actionButtons.forEachIndexed { idx, btn ->
            btn.textSize = 11f
            btn.maxLines = 1
            btn.ellipsize = TextUtils.TruncateAt.END
            btn.setPadding(dp(4), 0, dp(4), 0)
            btn.minimumWidth = 0
            controlsRow.addView(btn, LinearLayout.LayoutParams(0, dp(40), 1f).apply {
                if (idx < actionButtons.lastIndex) rightMargin = dp(5)
            })
        }
        controlsDock.addView(controlsRow, LinearLayout.LayoutParams(-1, -2))
        // 预览帧率切换：与 AI 侧的 mobile_virtual_screen_config 走同一条 config 动作，
        // 会话不重启；实际帧率受目标渲染与设备负载限制，状态行里的 fps 才是实测值。
        val modeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(4), 0, dp(6))
        }
        modes = HorizontalScrollView(this).apply {
            visibility = View.GONE
            isHorizontalScrollBarEnabled = true
            addView(modeRow)
        }
        listOf("limited" to getString(R.string.virtual_screen_mode_limited), "15fps" to "15fps", "30fps" to "30fps", "60fps" to "60fps", "120fps" to "120fps", "185fps" to "185fps").forEach { (mode, label) ->
            modeButtons[mode] = Button(this).apply {
                text = label; textSize = 12f
                setOnClickListener { selectMode(mode) }
            }
            modeRow.addView(modeButtons.getValue(mode), LinearLayout.LayoutParams(dp(80), dp(48)).apply {
                rightMargin = dp(6)
            })
        }
        // 独占一行并允许横向滚动：小屏不挤压按钮，也不挡住目标应用的底部内容。
        root.addView(modes, LinearLayout.LayoutParams(-1, -2))
        root.addView(controlsDock, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
        styleModeChips(running = false, activeMode = "")
        styleControlButtons(running = false, recording = false, hasSession = false)
        setContentView(windowRoot)
        if (inPipMode) {
            headerRow.visibility = View.GONE
            statusCard.visibility = View.GONE
            controlsDock.visibility = View.GONE
            modes.visibility = View.GONE
            rootLayout.setPadding(0, 0, 0, 0)
        }
        // 传入与页面同一枚令牌：状态栏/导航栏与页面底色同源，不会在安全区露出一条色带。
        AppThemePreference.applySafely(this, surface)
        fun loadEntries() {
            worker.execute {
                val found = runCatching {
                    @Suppress("DEPRECATION")
                    packageManager.getInstalledApplications(0).mapNotNull { app ->
                        if (app.packageName == packageName || !app.enabled) return@mapNotNull null
                        val component = packageManager.getLaunchIntentForPackage(app.packageName)?.component?.flattenToString() ?: return@mapNotNull null
                        if (runCatching { VirtualScreenPolicy.component(component) }.isFailure) return@mapNotNull null
                        val label = packageManager.getApplicationLabel(app).toString()
                            .filterNot { it.isISOControl() || it in '\u202a'..'\u202e' || it in '\u2066'..'\u2069' }.take(160)
                        Entry(label, component, app.packageName)
                    }.sortedBy { it.label.lowercase() }
                }.getOrDefault(emptyList())
                main.post {
                    if (isDestroyed) return@post
                    entries = found
                    appListHasEntries = found.isNotEmpty()
                    filter()
                    refreshAppListNotice()
                }
            }
        }
        reloadEntries = { loadEntries() }
        loadEntries()
    }

    private fun sendBack() {
        sendAction("back", getString(R.string.virtual_screen_back_failed), onSuccess = { sessionId ->
            VirtualScreenWorkflowRecorder.onBackPressed(sessionId)
        })
    }

    private fun toggleRecording() {
        if (VirtualScreenWorkflowRecorder.isRecording()) {
            VirtualScreenWorkflowRecorder.stopFromPreview(applicationContext)
        } else {
            val result = runCatching { VirtualScreenWorkflowRecorder.startCurrent(this) }
            toast(getString(if (result.isSuccess) R.string.virtual_screen_record_started else R.string.virtual_screen_record_failed))
        }
        updateControls(VirtualScreenService.current?.state())
    }

    /**
     * 等待服务完成真正的显示释放再更新页面。
     *
     * 直接调用 stopService 只会发出异步销毁请求；用户紧接着重新选择应用时，旧服务仍可能
     * 占着 [VirtualScreenService.current]，新启动就会被误判为 BUSY。requestStop 的 future
     * 在 onDestroy 完成后才结束，因此这里把等待放到 worker，不阻塞 UI 线程。
     */
    private fun stopVirtualScreen() {
        if (stopPending) return
        val service = VirtualScreenService.current
        if (service == null) {
            stopService(Intent(this, VirtualScreenService::class.java))
            return
        }
        stopPending = true
        updateControls(service.state())
        worker.execute {
            val result = runCatching { service.requestStop().get(30, TimeUnit.SECONDS) }
            main.post {
                stopPending = false
                if (isDestroyed) return@post
                if (result.isFailure || result.getOrNull() != true) {
                    toast(getString(R.string.virtual_screen_stop_failed))
                }
                updateControls(VirtualScreenService.current?.state())
            }
        }
    }

    /** 与 AI 侧的 mobile_virtual_screen_config 走同一条 config 动作，不重启会话。 */
    private fun selectMode(mode: String) {
        sendAction("config", getString(R.string.virtual_screen_mode_failed), mode)
    }

    private fun sendAction(action: String, failureMessage: String, mode: String? = null, onSuccess: ((String) -> Unit)? = null) {
        // 不把重复点击排成未来的操作；状态轮询也不能提前解除这道门禁。
        if (actionPending || !resumed) return
        val service = VirtualScreenService.current ?: return
        val snapshot = service.state()
        if (!snapshot.optBoolean("active")) return
        val request = JSONObject().put("sessionId", snapshot.optString("sessionId")).put("action", action)
        if (mode != null) request.put("previewMode", mode)
        actionPending = true
        updateControls(snapshot)
        worker.execute {
            val failed = runCatching { service.action(request) }.isFailure
            if (!failed) onSuccess?.invoke(request.getString("sessionId"))
            main.post {
                actionPending = false
                if (!isDestroyed) {
                    updateControls(VirtualScreenService.current?.state())
                    if (failed) toast(failureMessage)
                }
            }
        }
    }

    private fun updateControls(snapshot: JSONObject?) {
        val running = snapshot?.optBoolean("active") == true
        back.isEnabled = running && !actionPending
        floating.isEnabled = running
        pipButton.isEnabled = running
        stop.isEnabled = snapshot != null && !stopPending
        val recording = VirtualScreenWorkflowRecorder.isRecording()
        record.isEnabled = running && !stopPending && (recording || !VirtualScreenWorkflowRecorder.isBusy())
        record.text = if (recording) getString(R.string.virtual_screen_record_stop_count, VirtualScreenWorkflowRecorder.stepCount())
            else getString(R.string.virtual_screen_record_start)
        modes.visibility = if (running) View.VISIBLE else View.GONE
        val active = snapshot?.optString("previewMode").orEmpty()
            .let { if (it == "limited-fps") "limited" else it.removePrefix("realtime-") }
        modeButtons.forEach { (mode, button) -> button.isEnabled = running && !actionPending && mode != active }
        styleModeChips(running, active)
        styleControlButtons(running, recording, snapshot != null)
        statusBadge.visibility = if (running) View.VISIBLE else View.GONE
        if (running) {
            statusBadge.text = if (recording) getString(R.string.virtual_screen_record_stop_count, VirtualScreenWorkflowRecorder.stepCount())
                else active.ifBlank { getString(R.string.virtual_screen_mode_limited) }
        }
    }

    private val refresh = object : Runnable {
        override fun run() {
            if (!resumed) return
            try {
                val service = VirtualScreenService.current
                val snapshot = service?.state()
                val running = snapshot?.optBoolean("active") == true
                val picking = service == null
                if (picking != selecting || (running && preview == null)) {
                    selecting = picking
                    picker.visibility = if (picking) View.VISIBLE else View.GONE
                    if (!running) { preview?.let { content.removeView(it) }; preview = null }
                    else if (preview == null) {
                        val frame = VirtualScreenFrame(this@VirtualScreenActivity).also {
                            it.preview.report = { text -> status.text = text }
                            it.installResize(pageResizeGesture)
                            // 与小窗同一排芯片：画面上的出口位置与样式两处一致（本页的其余控制仍在页面上）。
                            it.installControls(VirtualScreenChrome.page(onBack = { finish() }, backLabel = getString(R.string.virtual_screen_back)))
                            it.applyTheme(
                                chromeColor = palette.headerBg.toArgb(),
                                chipBgColor = palette.accentSoft.toArgb(),
                                chipTextColor = palette.accent.toArgb(),
                                chipBorderColor = palette.accentLine.toArgb(),
                            )
                            it.setMinimalMode(inPipMode)
                            // 控制栏在 content 外；此处仅放画面，保留与小窗共用的缩放与坐标换算。
                            it.layoutParams = pagePreviewParams(pageWidthPreferencePx())
                            content.addView(it)
                        }
                        preview = frame
                    }
                    VirtualScreenPipController.updateParams(
                        this@VirtualScreenActivity,
                        running && !inPipMode,
                        pageSpec().widthPx,
                        pageSpec().heightPx,
                    )
                }
                if (running && preview != null && pendingEnterPip && !inPipMode) {
                    pendingEnterPip = false
                    tryEnterPip()
                } else if (!running && service == null && android.os.SystemClock.elapsedRealtime() >= launchPendingUntil) {
                    pendingEnterPip = false
                }
                updateControls(snapshot)
                if (!running) status.text = when {
                    service != null || android.os.SystemClock.elapsedRealtime() < launchPendingUntil -> getString(R.string.virtual_screen_creating)
                    VirtualScreenService.lastError.isNotEmpty() -> localizedVirtualScreenError()
                    else -> getString(R.string.virtual_screen_select_hint)
                }
            } catch (_: Throwable) {
                /*
                 * 轮询跑在主线程，异常逃出去会直接终结进程，所以必须在这里接住；但「接住」不等于
                 * 「就此停摆」——原来的写法在续期之前 return，一次偶发异常（服务正在重建、快照刚好
                 * 读到半张状态）就让控制条与帧率芯片永久停在那一下，只有离开再回到本页才会恢复，
                 * 而这期间画面其实还在变。这里改成降频重试：提示只发一次（免得 700ms 一次的循环
                 * 刷成一串 toast），连续失败到上限才停止续期。判定与文案在 VirtualScreenPolicy 里，
                 * 可脱离设备单测。
                 */
                consecutiveRefreshFailures += 1
                VirtualScreenPolicy.previewRefreshNotice(consecutiveRefreshFailures)?.let { notice ->
                    runCatching { toast(getString(if (notice == VirtualScreenPolicy.PreviewRefreshNotice.RETRYING) R.string.virtual_screen_refresh_retry else R.string.virtual_screen_refresh_failed)) }
                }
                if (VirtualScreenPolicy.previewRefreshShouldStop(consecutiveRefreshFailures)) return
                main.postDelayed(this, VirtualScreenPolicy.previewRefreshDelayMillis(consecutiveRefreshFailures))
                return
            }
            consecutiveRefreshFailures = 0
            main.postDelayed(this, VirtualScreenPolicy.previewRefreshDelayMillis(consecutiveRefreshFailures))
        }
    }

    /**
     * 当前会话的画面比例。状态里读不到宽高时 [VirtualScreenSpec.decodeState] 会回退竖屏预设，
     * 因此这里不会出现除零或 0 尺寸。
     */
    private fun pageSpec(): VirtualScreenSpec = VirtualScreenSpec.decodeState(VirtualScreenService.current?.state())

    /** 页面预览与小窗共用同一条宽度偏好（`0` = 跟随可用区域最大）。 */
    private fun pageWidthPreferencePx(): Int = VirtualScreenPreferences.read(this).overlayWidthPx

    /**
     * 页面预览的布局参数：用与小窗同一套 [VirtualScreenWindow.overlaySize]（同一比例、同一 94%/84% 上限），
     * 只把「屏幕」换成页面里的 content 容器。于是「能放下的最大画面」在页面里就是容器的 94% × 84%，
     * 用户拖出来的宽度两处一致，切换页面 / 小窗不会看到两种尺寸。
     */
    private fun pagePreviewParams(widthPx: Int): FrameLayout.LayoutParams {
        if (inPipMode) {
            return FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, android.view.Gravity.CENTER)
        }
        val metrics = resources.displayMetrics
        val containerWidth = content.width.takeIf { it > 0 } ?: metrics.widthPixels
        val containerHeight = content.height.takeIf { it > 0 } ?: metrics.heightPixels
        val size = VirtualScreenWindow.overlaySize(pageSpec(), containerWidth, containerHeight, metrics.density, widthPx)
        return FrameLayout.LayoutParams(size.widthPx, size.heightPx, android.view.Gravity.CENTER)
    }

    /** 按当前偏好重算页面画面尺寸；只在真的变了时改布局参数，避免与布局回调互相触发。 */
    private fun applyPagePreviewSize(widthPx: Int = pageWidthPreferencePx()) {
        val frame = preview ?: return
        val params = pagePreviewParams(widthPx)
        val current = frame.layoutParams
        if (current != null && current.width == params.width && current.height == params.height) return
        if (frame.width == params.width && frame.height == params.height) return
        frame.layoutParams = params
    }

    /**
     * 页面里的缩放手柄：与悬浮小窗共用同一份手势逻辑，区别只在「改什么」——
     * 页面里的画面不占独立窗口，改的是布局参数；落盘走同一条偏好键。
     */
    private val pageResizeGesture = VirtualScreenResizeGesture(
        displayWidthPx = { content.width.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels },
        displayHeightPx = { content.height.takeIf { it > 0 } ?: resources.displayMetrics.heightPixels },
        minWidthPx = { maxOf((VirtualScreenWindow.MIN_OVERLAY_WIDTH_DP * resources.displayMetrics.density).toInt(), VirtualScreenWindow.MIN_OVERLAY_WIDTH_PX) },
        aspectRatio = { pageSpec().aspectRatio },
        currentWidthPx = { preview?.width ?: 0 },
        applyWidth = { applyPagePreviewSize(it) },
        persistWidth = { VirtualScreenPreferences.saveOverlayWidth(this, it) },
    )

    override fun onStart() {
        super.onStart()
        AppForeground.onActivityStarted()
        TaskNotification.clear(this)
    }

    override fun onStop() {
        // 关闭画中画或退至后台时 Android 可能不立即 finish，必须在此卸载预览停止后台 60~185 FPS 拉帧。
        preview?.let { content.removeView(it) }
        preview = null
        if (io.deepseekharness.mobile.overlay.OverlayCoordinator.activeHost != io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.OVERLAY) {
            io.deepseekharness.mobile.overlay.OverlayCoordinator.transitionTo(
                io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.INLINE,
            )
        }
        AppForeground.onActivityStopped()
        TaskNotification.refreshTaskStatus(this)
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        AppOrientationPreference.apply(this)
        val latestAppearance = LauncherAppearanceStore.read(this)
        if (createdLanguage != AppLanguage.current(this) || createdTheme != AppThemePreference.current(this) || createdAppearance != latestAppearance) {
            recreate()
            return
        }
        resumed = true
        activeInstance = this
        // 从系统设置页回来时权限可能已经变了：只在「上次未授予、这次已授予」时重读清单。
        refreshAppListNotice()
        val host = if (inPipMode) io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.PIP
        else io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.FULLSCREEN
        io.deepseekharness.mobile.overlay.OverlayCoordinator.transitionTo(host)
        VirtualScreenService.current?.hideOverlay(host)
        val spec = pageSpec()
        VirtualScreenPipController.updateParams(this, VirtualScreenService.current != null && !selecting, spec.widthPx, spec.heightPx)
        main.post(refresh)
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        val service = VirtualScreenService.current ?: return
        if (!selecting) {
            val spec = pageSpec()
            // API 31+ 由 setAutoEnterEnabled 自动进画中画并回调 onPictureInPictureModeChanged(true)；
            // API 26-30 仅在 enterOnUserLeaveHint 返回 true 时切到 PIP，失败时绝不把 activeHost 卡死在 PIP。
            if (VirtualScreenPipController.enterOnUserLeaveHint(this, shouldEnter = true, width = spec.widthPx, height = spec.heightPx)) {
                service.hideOverlay(io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.PIP)
                io.deepseekharness.mobile.overlay.OverlayCoordinator.transitionTo(
                    io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.PIP,
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        setIntent(intent)
        val wantPip = intent?.getBooleanExtra(EXTRA_ENTER_PIP, false) == true
        pendingEnterPip = wantPip
        if (wantPip && resumed && preview != null && !inPipMode) {
            pendingEnterPip = false
            tryEnterPip()
        }
    }

    private fun tryEnterPip() {
        if (inPipMode || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isInPictureInPictureMode)) {
            io.deepseekharness.mobile.overlay.OverlayCoordinator.transitionTo(
                io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.PIP,
            )
            return
        }
        val service = VirtualScreenService.current
        if (service?.state()?.optBoolean("active") != true) {
            toast(getString(R.string.virtual_screen_pip_unavailable))
            return
        }
        val spec = pageSpec()
        service.hideOverlay(io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.PIP)
        io.deepseekharness.mobile.overlay.OverlayCoordinator.transitionTo(
            io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.PIP,
        )
        if (!VirtualScreenPipController.enterNow(this, spec.widthPx, spec.heightPx)) {
            io.deepseekharness.mobile.overlay.OverlayCoordinator.transitionTo(
                io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.FULLSCREEN,
            )
            toast(getString(R.string.virtual_screen_pip_unavailable))
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: android.content.res.Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        inPipMode = isInPictureInPictureMode
        val chromeVisibility = if (isInPictureInPictureMode) View.GONE else View.VISIBLE
        headerRow.visibility = chromeVisibility
        statusCard.visibility = chromeVisibility
        controlsDock.visibility = chromeVisibility
        modes.visibility = if (isInPictureInPictureMode || selecting) View.GONE else View.VISIBLE
        preview?.setMinimalMode(isInPictureInPictureMode)
        if (isInPictureInPictureMode) {
            rootLayout.setPadding(0, 0, 0, 0)
        } else {
            ViewCompat.requestApplyInsets(rootLayout)
        }
        val host = if (isInPictureInPictureMode) io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.PIP
        else io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.FULLSCREEN
        io.deepseekharness.mobile.overlay.OverlayCoordinator.transitionTo(host)
        if (isInPictureInPictureMode) VirtualScreenService.current?.hideOverlay(host)
        applyPagePreviewSize()
    }

    override fun onPause() {
        resumed = false; main.removeCallbacks(refresh)
        if (isFinishing) {
            preview?.let { content.removeView(it) }; preview = null
            if (activeInstance === this) activeInstance = null
            if (io.deepseekharness.mobile.overlay.OverlayCoordinator.activeHost != io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.OVERLAY) {
                io.deepseekharness.mobile.overlay.OverlayCoordinator.transitionTo(
                    io.deepseekharness.mobile.overlay.VirtualScreenSurfaceHost.INLINE,
                )
            }
        }
        super.onPause()
    }
    override fun onDestroy() {
        if (activeInstance === this) activeInstance = null
        main.removeCallbacksAndMessages(null)
        worker.shutdown()
        wallpaperView?.setImageDrawable(null)
        wallpaperView = null
        wallpaperBitmap?.recycle()
        wallpaperBitmap = null
        appIcons.clear()
        super.onDestroy()
    }

    /**
     * 重新判定「读取应用列表」并同步提示条。
     *
     * 只有「上次未授予、这次已授予」才重读清单：初次进入由 onCreate 自己发起读取，
     * 每次回到页面都再跑一遍 PackageManager 既无必要，也会把用户已经滚动到的位置冲掉。
     */
    private fun refreshAppListNotice() {
        val restricted = AppListAccess.needsGrant(this) && !appListHasEntries
        val grantedNow = appListRestricted && !restricted
        appListRestricted = restricted
        appListNotice.visibility = if (restricted) View.VISIBLE else View.GONE
        if (grantedNow) reloadEntries?.invoke()
    }

    /**
     * 申请国产 ROM 的「读取应用列表」权限。
     *
     * 系统没定义这条权限（AOSP 等）时直接返回；有的 ROM 不弹系统对话框，用户可改走
     * 提示条里的「应用设置」手动开启，回到本页时 [onResume] 会重新判定并重读清单。
     */
    private fun requestAppListPermission() {
        if (!AppListAccess.supported(this)) return
        if (AppListAccess.granted(this)) {
            refreshAppListNotice()
            return
        }
        ActivityCompat.requestPermissions(this, arrayOf(APP_LIST_PERMISSION), APP_LIST_PERMISSION_REQUEST)
    }

    /** 厂商 ROM 的「读取应用列表」开关就挂在应用详情页下，没有稳定的公开 Intent 可以直达。 */
    private fun openApplicationSettings() {
        val opened = runCatching {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")),
            )
        }.isSuccess
        if (!opened) toast(getString(R.string.virtual_screen_app_list_denied))
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != APP_LIST_PERMISSION_REQUEST) return
        refreshAppListNotice()
        if (AppListAccess.needsGrant(this) && !appListHasEntries) {
            toast(getString(R.string.virtual_screen_app_list_denied))
        }
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()
    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_LONG).show()

    internal companion object {
        /** 本页自己的权限请求码；其他请求不会走 [onRequestPermissionsResult] 的这条分支。 */
        const val APP_LIST_PERMISSION_REQUEST = 4101
        const val EXTRA_ENTER_PIP = "enterPip"
        @Volatile private var activeInstance: VirtualScreenActivity? = null

        internal fun notifyAutomationOverlay(status: String, label: String, telemetry: JSONObject?) {
            val activity = activeInstance ?: return
            activity.main.post {
                activity.preview?.updateAutomationState(status, label, telemetry)
            }
        }

        internal fun isActiveInPip(): Boolean {
            val activity = activeInstance ?: return false
            if (activity.isFinishing || activity.isDestroyed) return false
            return activity.inPipMode
        }

        internal fun isActiveFullscreen(): Boolean {
            val activity = activeInstance ?: return false
            if (activity.isFinishing || activity.isDestroyed) return false
            return activity.resumed && !activity.inPipMode
        }

        internal fun dismissIfActive() {
            val activity = activeInstance ?: return
            val close = {
                if (!activity.isFinishing && !activity.isDestroyed) activity.finish()
            }
            if (Looper.myLooper() == Looper.getMainLooper()) close() else activity.main.post(close)
        }

        internal fun requestPipIfActive(): Boolean {
            val activity = activeInstance ?: return false
            if (activity.isFinishing || activity.isDestroyed) return false
            if (activity.inPipMode || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && activity.isInPictureInPictureMode)) {
                return true
            }
            if (!activity.resumed) return false
            activity.main.post { activity.tryEnterPip() }
            return true
        }
    }
}
