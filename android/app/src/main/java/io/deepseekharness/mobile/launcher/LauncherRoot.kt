package io.deepseekharness.mobile.launcher

import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.provider.Settings
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.kyant.backdrop.backdrops.layerBackdrop
import com.kyant.backdrop.backdrops.rememberLayerBackdrop
import io.deepseekharness.mobile.*
import io.deepseekharness.mobile.accessibility.AutomationControlAction
import io.deepseekharness.mobile.accessibility.AutomationControlStore
import io.deepseekharness.mobile.accessibility.AutomationRuntime
import io.deepseekharness.mobile.accessibility.MainScreenTaskHudPrefs
import io.deepseekharness.mobile.accessibility.MainScreenTaskPhase
import io.deepseekharness.mobile.accessibility.MainScreenTaskTracker
import io.deepseekharness.mobile.runtime.ModelProvider
import io.deepseekharness.mobile.runtime.PageNetworkAccess
import io.deepseekharness.mobile.runtime.RuntimePhase
import io.deepseekharness.mobile.runtime.RuntimeStore
import io.deepseekharness.mobile.runtime.TaskLiveNotificationCompat
import io.deepseekharness.mobile.runtime.TaskLivePromotionPolicy
import io.deepseekharness.mobile.runtime.TaskNotification
import io.deepseekharness.mobile.runtime.renderer.RenderTarget
import io.deepseekharness.mobile.virtualscreen.VirtualScreenActivity
import io.deepseekharness.mobile.virtualscreen.VirtualScreenService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/** 页面路由枚举：完整对齐远程仓库 src/settingsDirectory.tsx 的二三级层次。 */
internal enum class Page(val title: String, val eyebrow: String? = null) {
    HOME("首页"),
    PLUGINS("插件"),
    PLUGIN_STORE("插件商店", "插件管理"),
    SETTINGS("设置"),

    MODELS("模型与密钥", "设置"),
    MODELS_PROVIDERS("添加内置供应商", "设置 / 模型与密钥"),

    APPEARANCE("外观与显示", "设置"),
    APPEARANCE_DISPLAY("显示与配色", "设置 / 外观与显示"),
    APPEARANCE_BACKGROUND("背景与卡片", "设置 / 外观与显示"),
    APPEARANCE_DSH("对话页外观同步", "设置 / 外观与显示"),
    LANGUAGE("界面语言", "设置 / 外观与显示"),

    RUNTIME("运行与网络", "设置"),
    RUNTIME_KEEPALIVE("后台保活与悬浮球", "设置 / 运行与网络"),
    RUNTIME_ASSISTANT("系统智能助理", "设置 / 运行与网络"),
    RUNTIME_NETWORK("网络与浏览方式", "设置 / 运行与网络"),

    VERSIONS("版本管理", "设置"),
    ENVIRONMENT("Ubuntu 运行时", "设置 / 版本管理"),
    VERSIONS_RUNTIME("运行时版本", "设置 / 版本管理"),
    VERSIONS_HARNESS("Harness 上游版本", "设置 / 版本管理"),
    BACKUPS("数据备份", "设置 / 版本管理"),
    UPDATES("应用更新", "设置 / 版本管理"),
    PRESERVE("数据保留", "设置 / 版本管理"),
    CLEANUP("运行时占用与残留", "设置 / 版本管理"),

    FILES("文件管理"),
    STORAGE("共享目录", "设置 / 文件管理"),
    SESSIONS("会话工作区", "首页"),
    PAIRING("设备协同", "设置"),

    DEVICE_CONTROL("设备控制", "设置"),
    DEVICE_SHIZUKU("Shizuku 与设备 Shell", "设置 / 设备控制"),
    POLICY("Root 通道与电源", "设置 / 设备控制"),
    TERMINAL("终端", "设置 / 设备控制"),

    SECURITY("安全与权限", "设置"),
    PERMISSIONS("权限说明与授权", "设置 / 安全与权限"),

    AUTOMATION("自动化", "设置"),
    TARGETS("无障碍与白名单", "设置 / 自动化"),
    VIRTUAL("目标应用副屏", "设置 / 自动化"),
    WORKFLOWS("运行控制与规则", "设置 / 自动化"),
    AUTOMATION_CREATE("新建 / 录制工作流", "设置 / 运行控制与规则"),
    AUTOMATION_RULES("单步规则与应用参数", "设置 / 新建 / 录制工作流"),
    AUTOMATION_LIBRARY("已保存的应用自动化", "设置 / 运行控制与规则"),
    AUTOMATION_APP("应用自动化详情", "设置 / 已保存的应用自动化"),
    AUTOMATION_LOGS("会话运行记录与任务台账", "设置 / 运行控制与规则"),
    MAA("MAA 配置包", "设置 / 自动化"),
    HISTORY("运行记录", "设置 / 自动化"),

    DIAGNOSTICS_HUB("诊断与自检", "设置"),
    DIAGNOSTICS("日志记录与导出", "设置 / 诊断与自检"),
    DIAGNOSTICS_CAPABILITY("环境自检与设备能力", "设置 / 诊断与自检"),
    ABOUT("关于与反馈", "设置"),
    TERMS("免责条款", "设置 / 关于与反馈"),
}

private val navTabs: List<Pair<Page, ImageVector>> by lazy {
    listOf(Page.HOME to DshIcons.Chat, Page.PLUGINS to DshIcons.Blocks, Page.SETTINGS to DshIcons.Sliders)
}

/** 底栏切换重置分支，子页逐层返回。只存放枚举，不保存页面参数或权限数据。 */
internal fun List<Page>.navigating(target: Page): List<Page> = when {
    target == lastOrNull() -> this
    target == Page.HOME -> listOf(Page.HOME)
    target == Page.PLUGINS || target == Page.SETTINGS -> listOf(Page.HOME, target)
    target in this -> take(indexOf(target) + 1)
    else -> this + target
}

@Composable
internal fun LauncherRoot(activity: MainActivity, appearance: Int, activate: () -> LauncherViewModel, guard: (Boolean) -> Unit) {
    var revision by remember { mutableIntStateOf(0) }
    var firstRun by rememberSaveable { mutableStateOf(false) }
    var visualAppearance by remember { mutableStateOf(LauncherAppearanceStore.read(activity)) }
    val rootScope = rememberCoroutineScope()
    val text = remember(appearance, revision) { LauncherText(activity, AppLanguage.current(activity)) }
    val step = remember(text) { LauncherConsent.step(activity, text.version) }
    val mode = remember(appearance, revision) { AppThemePreference.current(activity) }
    val tr = text::tr
    val night = AppThemePreference.isDark(mode, isSystemInDarkTheme())
    val selectLanguage: (String) -> Unit = { language ->
        if (AppLanguage.save(activity, language)) {
            revision++
            val appCtx = activity.applicationContext
            rootScope.launch(Dispatchers.IO) {
                runCatching { RuntimeStore(appCtx).syncHarnessLocale(language) }
                OverlayBallService.refreshAppearance()
                VirtualScreenService.refreshAppearance()
                TaskNotification.refreshTaskStatus(appCtx)
                MainScreenTaskTracker.onPreferenceChanged(appCtx, MainScreenTaskHudPrefs.isEnabled(appCtx))
            }
        } else {
            Toast.makeText(activity, tr("保存失败"), Toast.LENGTH_LONG).show()
        }
    }
    val updateAppearance: (LauncherAppearance) -> Unit = { next ->
        val saved = LauncherAppearanceStore.save(activity, next)
        visualAppearance = saved
        syncHarnessThemeIfActive(activity, saved)
    }

    DshTheme(dark = night, appearance = visualAppearance) {
        val palette = LocalDshPalette.current
        DshGlassBackdropHost(
            modifier = Modifier.fillMaxSize(),
            backdropContent = {
                Box(Modifier.fillMaxSize().background(palette.bg))
                DeepSeaAtmosphere()
                if (visualAppearance.hasBackground) DshWallpaperLayer(activity, visualAppearance)
            },
        ) {
            Surface(Modifier.fillMaxSize(), color = Color.Transparent, contentColor = palette.ink) {
                when (step) {
                    EntryStep.LANGUAGE -> Box(
                        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 18.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        // 对齐 orig_language.png：居中单卡、多语言提示与 5 语选择
                        DshCard(modifier = Modifier.widthIn(max = 460.dp), cornerRadius = 20.dp, contentPadding = PaddingValues(20.dp), verticalSpacing = 10.dp) {
                            Icon(DshIcons.Language, null, tint = palette.ink, modifier = Modifier.size(28.dp))
                            Text(
                                "选择语言 / Choose your language",
                                color = palette.ink,
                                fontSize = 21.sp,
                                lineHeight = 26.sp,
                                fontWeight = FontWeight.Bold,
                            )
                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text("请选择应用语言，之后可在设置中更改。", color = palette.muted, fontSize = 12.5.sp, lineHeight = 17.sp)
                                Text("請選擇應用程式語言，之後可在設定中變更。", color = palette.muted, fontSize = 12.5.sp, lineHeight = 17.sp)
                                Text("Choose an app language. You can change it later in Settings.", color = palette.muted, fontSize = 12.5.sp, lineHeight = 17.sp)
                                Text("アプリの言語を選択してください。設定からいつでも変更できます。", color = palette.muted, fontSize = 12.5.sp, lineHeight = 17.sp)
                                Text("앱 언어를 선택하세요. 설정에서 언제든지 변경할 수 있습니다.", color = palette.muted, fontSize = 12.5.sp, lineHeight = 17.sp)
                            }
                            Languages(null, selectLanguage)
                            DshSecondaryButton(
                                text = "跳过，使用简体中文",
                                fullWidth = true,
                                onClick = { selectLanguage("zh-CN") },
                            )
                        }
                    }
                    EntryStep.TERMS -> {
                        BackHandler { activity.finishAndRemoveTask() }
                        NativeDisclaimerView(
                            remember(text) { text.disclaimer(false) },
                            {
                                LauncherConsent.accept(activity, text.version)
                                revision++
                            },
                            activity::finishAndRemoveTask,
                        )
                    }
                    EntryStep.INTRO -> Box(
                        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 24.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        // 对齐 orig_onboarding.png：3 步路线图胶囊 + 鲸鱼欢迎条 + 免费声明框 + 渐变主按钮
                        DshCard(modifier = Modifier.widthIn(max = 520.dp), cornerRadius = 20.dp, contentPadding = PaddingValues(22.dp), verticalSpacing = 14.dp) {
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                StepPill(tr("1 · 声明"), active = true)
                                StepPill(tr("2 · 模型"), active = false)
                                StepPill(tr("3 · 环境"), active = false)
                            }
                            WhaleWelcomeChip("开源免费 · 鲸鱼娘护航", tr)
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                                Icon(DshIcons.Gift, null, tint = palette.ink, modifier = Modifier.size(22.dp))
                                Text(tr("免费声明"), color = palette.ink, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                            }
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp),
                                color = palette.surfaceSunken,
                                border = BorderStroke(1.dp, palette.lineStrong),
                            ) {
                                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Text(tr("本软件完全免费且开源（MIT 许可），官方下载渠道只有本项目的 GitHub Releases。"), color = palette.ink, fontSize = 14.sp, lineHeight = 21.sp)
                                    Text("• " + tr("没有付费版、付费激活或付费代装。如果你为它付过钱，请立即申请退款，并向收费平台举报。"), color = palette.muted, fontSize = 13.5.sp, lineHeight = 20.sp)
                                    Text("• " + tr("模型 API 的费用由模型供应商收取，需要你自己承担；软件本身不收取任何费用。"), color = palette.muted, fontSize = 13.5.sp, lineHeight = 20.sp)
                                    Text("• " + tr("本项目与任何第三方售卖、代装或所谓「内部渠道」无关。"), color = palette.muted, fontSize = 13.5.sp, lineHeight = 20.sp)
                                    Text(tr("先配置模型，再安装 Ubuntu 运行时。设备权限可以按需开启。"), color = palette.muted, fontSize = 12.5.sp, lineHeight = 18.sp)
                                }
                            }
                            DshPrimaryButton(
                                text = tr("我已了解"),
                                trailingIcon = DshIcons.ArrowRight,
                                enabled = true,
                                onClick = { firstRun = true; LauncherConsent.finishIntro(activity); revision++ },
                                modifier = Modifier.testTag("intro-next"),
                            )
                        }
                    }
                    EntryStep.HOME -> {
                        var owner by remember { mutableStateOf<LauncherViewModel?>(null) }
                        LaunchedEffect(Unit) { owner = activate() }
                        owner?.let { vm ->
                            NativeShell(
                                activity = activity,
                                vm = vm,
                                text = text,
                                firstRun = firstRun,
                                visualAppearance = visualAppearance,
                                onUpdateAppearance = updateAppearance,
                                onRefreshAppearance = { visualAppearance = LauncherAppearanceStore.read(activity) },
                                guard = guard,
                                language = selectLanguage,
                            ) {
                                AppThemePreference.applySafely(activity)
                                syncHarnessThemeIfActive(activity, visualAppearance)
                                revision++
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StepPill(label: String, active: Boolean) {
    val palette = LocalDshPalette.current
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = if (active) palette.accentSoft else palette.surfaceSunken,
        border = BorderStroke(1.dp, if (active) palette.accentLine else palette.line),
    ) {
        Text(
            label,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
            color = if (active) palette.accent else palette.muted,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

private enum class NavMotion { TAB, PUSH, POP }

private val DshNavEaseOut = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)

@Composable
private fun Reader(
    scrollState: ScrollState = rememberScrollState(),
    content: @Composable ColumnScope.() -> Unit,
) {
    Box(
        Modifier
            .fillMaxSize()
            .navigationBarsPadding()
            .padding(bottom = 70.dp),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier
                .widthIn(max = 760.dp)
                .fillMaxWidth()
                .verticalScroll(scrollState)
                .statusBarsPadding()
                .padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            content = content,
        )
    }
}

@Composable
private fun Languages(current: String?, change: (String) -> Unit) {
    val palette = LocalDshPalette.current
    val names = listOf("简体中文", "繁體中文", "English", "日本語", "한국어")
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        AppLanguage.SUPPORTED.forEachIndexed { index, language ->
            val selected = language == current
            Surface(
                onClick = { change(language) },
                modifier = Modifier.fillMaxWidth().testTag("language-$language"),
                shape = RoundedCornerShape(12.dp),
                color = if (selected) palette.accentSoft else palette.surfaceSunken.copy(alpha = palette.controlAlpha),
                border = BorderStroke(1.dp, if (selected) palette.accentLine else palette.lineStrong),
            ) {
                Row(
                    Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(names[index], fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium, color = if (selected) palette.accent else palette.ink)
                    if (selected) Icon(DshIcons.Check, null, tint = palette.accent, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

@Composable
private fun NativeShell(
    activity: MainActivity,
    vm: LauncherViewModel,
    text: LauncherText,
    firstRun: Boolean,
    visualAppearance: LauncherAppearance,
    onUpdateAppearance: (LauncherAppearance) -> Unit,
    onRefreshAppearance: () -> Unit,
    guard: (Boolean) -> Unit,
    language: (String) -> Unit,
    redraw: () -> Unit,
) {
    val palette = LocalDshPalette.current
    val reducedMotion = LocalDshReducedMotion.current
    val focusManager = LocalFocusManager.current
    val state by vm.state.collectAsStateWithLifecycle()
    val liveMainTask by MainScreenTaskTracker.state.collectAsStateWithLifecycle()
    val tr = text::tr
    val historySaver = remember {
        androidx.compose.runtime.saveable.listSaver<List<Page>, String>(
            save = { pages -> pages.map { it.name } },
            restore = { names ->
                names.mapNotNull { id -> Page.entries.firstOrNull { it.name == id } }
                    .fold(listOf(Page.HOME)) { pages, next -> pages.navigating(next) }
            },
        )
    }
    var history by rememberSaveable(stateSaver = historySaver) {
        mutableStateOf(if (firstRun) listOf(Page.HOME, Page.PERMISSIONS) else listOf(Page.HOME))
    }
    var storeQuery by remember { mutableStateOf("") }
    val pluginPageState = androidx.compose.runtime.saveable.rememberSaveableStateHolder()
    val page = history.last()
    val pageScrolls = remember { mutableStateMapOf<Page, ScrollState>() }
    var navMotion by remember { mutableStateOf(NavMotion.TAB) }
    var confirmation by remember { mutableStateOf<String?>(null) }
    var automationConsent by remember { mutableStateOf<AutomationControlAction?>(null) }
    var selectedModelProvider by remember { mutableStateOf<ModelProvider?>(null) }
    var noviceHelpTab by remember { mutableStateOf<NoviceHelpTab?>(null) }
    var noviceDismissed by remember { mutableStateOf(FirstUseGuidePrefs.isDismissed(activity)) }
    var noviceReopened by remember { mutableStateOf(false) }
    var firstUseCompleted by remember { mutableStateOf(FirstUseGuidePrefs.isCompleted(activity)) }
    var dismissedNotice by remember { mutableStateOf<String?>(null) }
    var dismissedError by remember { mutableStateOf<String?>(null) }

    val owner = LocalLifecycleOwner.current

    LaunchedEffect(state.running) {
        if (state.running && !firstUseCompleted) {
            FirstUseGuidePrefs.markCompleted(activity)
            firstUseCompleted = true
        }
    }
    LaunchedEffect(state.notice) { if (state.notice != null) dismissedNotice = null }
    LaunchedEffect(state.error) { if (state.error != null) dismissedError = null }

    fun navigate(target: Page) {
        if (page == target) return
        focusManager.clearFocus()
        vm.cancelNavigation()
        navMotion = when {
            target in setOf(Page.HOME, Page.PLUGINS, Page.SETTINGS) -> NavMotion.TAB
            target in history -> NavMotion.POP
            else -> {
                pageScrolls.remove(target)
                NavMotion.PUSH
            }
        }
        history = history.navigating(target)
    }
    fun back() {
        if (history.size < 2) return
        focusManager.clearFocus()
        vm.cancelNavigation()
        navMotion = NavMotion.POP
        history = history.dropLast(1)
    }

    SideEffect {
        guard(
            state.browserPrompt != null || page in setOf(
                Page.TARGETS, Page.HISTORY, Page.POLICY, Page.PRESERVE, Page.CLEANUP,
                Page.APPEARANCE_DISPLAY, Page.APPEARANCE_BACKGROUND, Page.APPEARANCE_DSH,
                Page.MAA, Page.MODELS, Page.MODELS_PROVIDERS, Page.PERMISSIONS, Page.WORKFLOWS,
                Page.AUTOMATION_CREATE, Page.AUTOMATION_RULES, Page.AUTOMATION_LIBRARY,
                Page.AUTOMATION_APP, Page.AUTOMATION_LOGS,
                Page.TERMINAL, Page.STORAGE, Page.PAIRING, Page.VIRTUAL, Page.DIAGNOSTICS,
                Page.DIAGNOSTICS_CAPABILITY, Page.FILES, Page.RUNTIME_NETWORK, Page.RUNTIME_KEEPALIVE,
                Page.UPDATES, Page.BACKUPS, Page.SESSIONS, Page.PLUGINS, Page.PLUGIN_STORE, Page.VERSIONS,
                Page.ENVIRONMENT, Page.VERSIONS_RUNTIME, Page.VERSIONS_HARNESS,
            ),
        )
    }

    val uploadPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        vm.completeUpload(uri.takeIf { page == Page.FILES })
    }
    LaunchedEffect(state.upload, state.busy, page) {
        val request = state.upload
        if (page == Page.FILES && !state.busy && request != null && vm.startUploadPicker(request)) {
            try { uploadPicker.launch(arrayOf("*/*")) }
            catch (_: Exception) { vm.completeUpload(null); vm.pickerFailed() }
        }
    }
    val dshBackgroundPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (page == Page.APPEARANCE_DSH && uri != null) vm.theme("pick", uri)
    }
    val launcherWallpaperPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (page == Page.APPEARANCE_BACKGROUND && uri != null) {
            val saved = LauncherAppearanceStore.saveBackground(activity, uri)
            if (saved != null) onRefreshAppearance()
            else Toast.makeText(activity, tr("请选择有效的图片或视频文件"), Toast.LENGTH_SHORT).show()
        }
    }
    val automationPages = setOf(
        Page.WORKFLOWS, Page.AUTOMATION_CREATE, Page.AUTOMATION_RULES,
        Page.AUTOMATION_LIBRARY, Page.AUTOMATION_APP, Page.AUTOMATION_LOGS, Page.MAA,
    )
    val packagePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (page in automationPages && uri != null) vm.importMaa(uri)
    }
    val workflowPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (page in automationPages && uri != null) vm.importWorkflow(uri)
    }
    val scanner = rememberLauncherForActivityResult(ScanContract()) { result ->
        if (page == Page.PAIRING) result.contents?.let { vm.pairing("pair", it) }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null && page == Page.STORAGE) vm.addDirectory(uri)
    }
    LaunchedEffect(state.pickerRequested, state.browseShared, state.busy, page) {
        if (page == Page.STORAGE && !state.busy) {
            if (state.browseShared) navigate(Page.FILES)
            else if (state.pickerRequested) {
                vm.pickerOpened()
                try { picker.launch(null) } catch (_: Exception) { vm.pickerFailed() }
            }
        }
    }
    BackHandler {
        when {
            page == Page.HOME -> activity.moveTaskToBack(true)
            page == Page.FILES && !state.directory?.path.isNullOrBlank() && !state.busy ->
                vm.listFiles(state.place, state.directory!!.path!!.substringBeforeLast('/', ""), null)
            else -> back()
        }
    }
    LaunchedEffect(state.settings?.keepScreenAwake) {
        if (state.settings?.keepScreenAwake == true) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
    LaunchedEffect(page) {
        if (page in automationPages) owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { vm.observeWorkflow() }
    }
    // 运行时已安装时，待首页首帧与动效安定后在主线程空闲期预热 Chromium WebView，缩短首次进入对话等待。
    LaunchedEffect(state.installed) {
        if (state.installed) {
            kotlinx.coroutines.delay(350L)
            io.deepseekharness.mobile.HarnessWebViewWarmup.warmUpOnIdle(activity)
        }
    }
    var loaded by remember(page) { mutableStateOf(false) }
    LaunchedEffect(page, state.busy, state.status != null) {
        if (!loaded && !state.busy && state.status != null) {
            loaded = true
            when (page) {
                Page.HOME -> if (state.installed && state.sessions == null) vm.sessions()
                Page.TARGETS -> vm.readTargets()
                Page.HISTORY -> vm.readHistory(null)
                Page.POLICY -> vm.policy(false)
                Page.PRESERVE -> vm.preserve("status", null)
                Page.CLEANUP -> vm.cleanup("status", null)
                Page.APPEARANCE_DSH, Page.RUNTIME_KEEPALIVE -> vm.overlay()
                Page.PAIRING -> vm.pairing("refresh", null)
                Page.VIRTUAL -> vm.virtualSettings(null)
                Page.DIAGNOSTICS -> vm.readDiagnostics(false)
                Page.RUNTIME_NETWORK -> vm.browsers()
                Page.PLUGIN_STORE -> vm.pluginStore(emptyList())
                Page.PLUGINS -> if (state.installed) vm.plugins("list", null, null, null, null)
                Page.FILES -> vm.listFiles(state.place, state.directory?.path.orEmpty(), null)
                Page.MAA -> vm.maa("list", "", null)
                Page.WORKFLOWS, Page.AUTOMATION_CREATE, Page.AUTOMATION_LIBRARY -> vm.workflow("list", null)
                Page.AUTOMATION_RULES -> {
                    vm.workflow("list", null)
                    val target = state.appRulesPkg.ifBlank { state.selectedAppPackage }
                    if (target.isNotBlank()) vm.loadAppRules(target)
                }
                Page.AUTOMATION_APP -> {
                    val pkg = state.selectedAppPackage
                    if (pkg.isNotBlank()) vm.loadAutomationAppDetail(pkg) else vm.workflow("list", null)
                }
                Page.AUTOMATION_LOGS -> vm.loadAutomationLogs()
                Page.VERSIONS, Page.ENVIRONMENT, Page.VERSIONS_RUNTIME, Page.VERSIONS_HARNESS -> vm.readVersions()
                Page.SESSIONS -> vm.sessions()
                Page.STORAGE -> vm.storage()
                Page.UPDATES -> vm.updateApp("local")
                Page.BACKUPS -> vm.backups("list", null)
                else -> Unit
            }
        }
    }

    val draft = state.draft
    if (draft != null && page in automationPages) {
        Reader {
            state.error?.let { DshInlineAlert(tr("操作失败"), tr(launcherErrorMessage(it)), isDanger = true) }
            NativeWorkflowEditor(
                draft = draft,
                revise = { vm.writeDraftFull(draft, null, it) },
                busy = state.busy,
                tr = tr,
                save = { vm.writeDraftFull(draft, it, null) },
                close = vm::closeDraft,
                onResolvePatch = vm::resolveWorkflowPatch,
                onRevertPatch = vm::revertWorkflowPatch,
            )
        }
        return
    }
    if (automationConsent != null) {
        BackHandler { automationConsent = null }
        val (version, terms) = remember(text) { text.automation(activity) }
        NativeDisclaimerView(terms, {
            automationConsent?.let { vm.automationControl(it, version) }
            automationConsent = null
        }, { automationConsent = null })
        return
    }
    if (page == Page.TERMS) {
        NativeDisclaimerView(remember(text) { text.disclaimer(true) }, null, ::back)
        return
    }

    val download = state.status?.takeIf { it.phase == RuntimePhase.DOWNLOADING }
    val latest by rememberUpdatedState(download)
    var telemetry by remember(download != null, state.task) { mutableStateOf<DownloadStats?>(null) }
    LaunchedEffect(download != null, state.task) {
        if (download == null) return@LaunchedEffect
        val stats = LauncherDownloadStats()
        while (true) {
            val current = latest ?: break
            telemetry = stats.sample(android.os.SystemClock.elapsedRealtime(), current.downloadedBytes, current.totalBytes)
            kotlinx.coroutines.delay(1_000)
        }
    }

    val contentBackdrop = rememberLayerBackdrop()
    Box(Modifier.fillMaxSize().testTag("native-shell")) {
        Box(Modifier.fillMaxSize().layerBackdrop(contentBackdrop)) {
            AnimatedContent(
                targetState = page,
                transitionSpec = {
                    if (reducedMotion) {
                        EnterTransition.None togetherWith ExitTransition.None
                    } else {
                        when (navMotion) {
                            NavMotion.PUSH -> (
                                fadeIn(tween(150, easing = DshNavEaseOut)) +
                                    slideInHorizontally(tween(165, easing = DshNavEaseOut)) { (it * 0.055f).toInt() }
                                ) togetherWith (
                                fadeOut(tween(110, easing = DshNavEaseOut)) +
                                    slideOutHorizontally(tween(150, easing = DshNavEaseOut)) { -(it * 0.035f).toInt() }
                                )
                            NavMotion.POP -> (
                                fadeIn(tween(145, easing = DshNavEaseOut)) +
                                    slideInHorizontally(tween(155, easing = DshNavEaseOut)) { -(it * 0.05f).toInt() }
                                ) togetherWith (
                                fadeOut(tween(105, easing = DshNavEaseOut)) +
                                    slideOutHorizontally(tween(145, easing = DshNavEaseOut)) { (it * 0.04f).toInt() }
                                )
                            NavMotion.TAB -> fadeIn(tween(120, easing = DshNavEaseOut)) togetherWith
                                fadeOut(tween(95, easing = DshNavEaseOut))
                        }
                    }
                },
                label = "dshPageMotion",
            ) { activePage ->
                val page = activePage
                val scrollState = pageScrolls.getOrPut(page) { ScrollState(0) }
                Reader(scrollState = scrollState) {
                        val hasCustomTitle = page in setOf(Page.HOME, Page.SETTINGS, Page.PLUGINS, Page.FILES)
                        // 页头：首页、设置、插件、文件各自采用原版专属头部，其余二三级页统一使用 DshPageHeader
                        if (!hasCustomTitle) {
                            DshPageHeader(
                                title = tr(page.title),
                                eyebrow = page.eyebrow?.split(" / ")?.joinToString(" / ") { tr(it) },
                                backDescription = tr("返回"),
                                onBack = ::back,
                            )
                            // 二三级子页的活动任务进度卡紧跟页头标题下方显示
                            ActiveTaskProgressCard(state, page, activity, download, telemetry, tr)
                        }

                        // 主屏无障碍 AI 任务实况进度卡（在首页、自动化与保活页实时同步展示）
                        if (liveMainTask.visible && page in setOf(
                                Page.HOME, Page.SETTINGS, Page.AUTOMATION, Page.WORKFLOWS,
                                Page.AUTOMATION_LIBRARY, Page.AUTOMATION_APP, Page.AUTOMATION_LOGS,
                                Page.TARGETS, Page.MAA, Page.RUNTIME_KEEPALIVE,
                            )
                        ) {
                            DshLiveMainScreenTaskCard(
                                snapshot = liveMainTask,
                                tr = tr,
                                onOpenChat = { vm.launch(RenderTarget.EMBEDDED) },
                                onOpenTargets = { navigate(Page.TARGETS) },
                                onPause = { MainScreenTaskTracker.performUserControl(activity, "pause") },
                                onResume = { MainScreenTaskTracker.performUserControl(activity, "resume") },
                                onStop = { MainScreenTaskTracker.performUserControl(activity, "stop") },
                                onDismiss = { MainScreenTaskTracker.dismissByUser(activity) },
                            )
                        }

                        when (page) {
                            Page.HOME -> HomePanel(
                                state = state,
                                liveTaskPhase = liveMainTask.phase.takeIf { liveMainTask.visible && it != MainScreenTaskPhase.IDLE },
                                tr = tr,
                                vm = vm,
                                firstUseCompleted = firstUseCompleted,
                                noviceDismissed = noviceDismissed,
                                noviceReopened = noviceReopened,
                                onDismissNovice = {
                                    noviceReopened = false
                                    noviceDismissed = true
                                    FirstUseGuidePrefs.setDismissed(activity, true)
                                },
                                onReopenNovice = {
                                    noviceReopened = true
                                    noviceDismissed = false
                                    FirstUseGuidePrefs.setDismissed(activity, false)
                                },
                                onOpenNoviceHelp = { noviceHelpTab = it },
                                navigate = ::navigate,
                                confirm = { confirmation = it },
                                progressBanner = { ActiveTaskProgressCard(state, page, activity, download, telemetry, tr) },
                            )
                            Page.SETTINGS -> NativeSettingsHome(
                                state = state,
                                vm = vm,
                                noviceBannerHidden = noviceDismissed || firstUseCompleted,
                                onDismissNoviceBanner = {
                                    noviceDismissed = true
                                    FirstUseGuidePrefs.setDismissed(activity, true)
                                },
                                onOpenNoviceHelp = { noviceHelpTab = it },
                                tr = tr,
                                navigate = ::navigate,
                                progressBanner = { ActiveTaskProgressCard(state, page, activity, download, telemetry, tr) },
                            )
                            Page.PLUGIN_STORE -> {
                                val installedHosts = remember(state.harness) {
                                    buildSet {
                                        state.harness?.optString("bundledVersion")?.takeIf { it.isNotBlank() && it != "null" }?.let(::add)
                                        val arr = state.harness?.optJSONArray("installed")
                                        if (arr != null) for (i in 0 until arr.length()) {
                                            val item = arr.optJSONObject(i) ?: continue
                                            if (!item.optBoolean("invalid")) {
                                                item.optString("version").takeIf { it.isNotBlank() && it != "null" }?.let(::add)
                                            }
                                        }
                                    }
                                }
                                NativePluginStorePanel(
                                    catalog = state.pluginStore, plugins = state.plugins, installed = state.installed,
                                    running = state.running, busy = state.busy, initialQuery = storeQuery,
                                    installedHosts = installedHosts,
                                    liveConsent = state.liveMarketConsent,
                                    liveSource = state.liveMarketSource,
                                    liveMarket = state.liveMarket,
                                    liveMarketLoading = state.liveMarketLoading,
                                    liveMarketError = state.liveMarketError,
                                    liveNpmVersions = state.liveNpmVersions,
                                    liveNpmLoadingId = state.liveNpmLoadingId,
                                    liveNpmError = state.liveNpmError,
                                    tr = tr,
                                    onAction = vm::pluginStore,
                                    onLiveAction = vm::pluginStoreLive,
                                    onLiveConsent = vm::setLiveMarketConsent,
                                    onLoadLiveMarket = vm::loadLiveMarket,
                                    onInspectLiveVersions = vm::inspectLivePluginVersions,
                                    onImportGit = { repoUrl -> vm.plugins("import", null, null, null, "git+$repoUrl.git") },
                                    onVersions = { navigate(Page.VERSIONS_HARNESS) },
                                    onGoHome = { navigate(Page.HOME) }, onPlugins = { navigate(Page.PLUGINS) },
                                    onConsumeInitialQuery = { storeQuery = "" },
                                )
                            }
                            Page.PLUGINS -> pluginPageState.SaveableStateProvider("plugins") {
                                NativePluginsPanel(
                                    catalog = state.plugins,
                                    installed = state.installed,
                                    busy = state.busy,
                                    running = state.running,
                                    tr = tr,
                                    onGoHome = { navigate(Page.HOME) },
                                    onRequest = vm::plugins,
                                    onStore = { query -> storeQuery = query; navigate(Page.PLUGIN_STORE) },
                                    progressBanner = { ActiveTaskProgressCard(state, page, activity, download, telemetry, tr) },
                                )
                            }
                            Page.MODELS -> state.settings?.let { settings ->
                                NativeModelsPanel(
                                    settings = settings,
                                    selectedProvider = selectedModelProvider,
                                    catalog = state.catalog,
                                    busy = state.busy,
                                    canOpenHarness = state.installed && !state.busy,
                                    revision = state.modelRevision,
                                    tr = tr,
                                    onSelectProvider = { selectedModelProvider = it },
                                    onOpenAddBuiltin = { navigate(Page.MODELS_PROVIDERS) },
                                    onOpenHarness = { vm.launch(RenderTarget.EMBEDDED) },
                                    onSave = { provider, key -> vm.configure(provider, key) },
                                    onRemove = { vm.configure(it) },
                                    onProbe = vm::probe,
                                    onSelectDefault = vm::selectDefault,
                                    onSaveCustom = vm::custom,
                                )
                            }
                            Page.MODELS_PROVIDERS -> state.settings?.let { settings ->
                                NativeBuiltinProvidersPicker(settings = settings, tr = tr) { provider ->
                                    selectedModelProvider = provider
                                    back()
                                }
                            }
                            Page.APPEARANCE -> DshCard(contentPadding = PaddingValues(top = 18.dp, bottom = 4.dp), verticalSpacing = 0.dp) {
                                Box(Modifier.padding(horizontal = 18.dp, vertical = 2.dp)) {
                                    DshSectionHeader(
                                        icon = DshIcons.Palette,
                                        title = tr("主题与显示"),
                                        subtitle = tr("语言、字号配色、背景外观与对话页主题同步"),
                                    )
                                }
                                Spacer(Modifier.height(14.dp))
                                DshRowItem(
                                    title = tr("界面语言"),
                                    subtitle = tr("立即生效并保存"),
                                    badge = when (text.language) {
                                        "zh-TW" -> "繁體中文"
                                        "en" -> "English"
                                        "ja" -> "日本語"
                                        "ko" -> "한국어"
                                        else -> "简体中文"
                                    },
                                    icon = DshIcons.Language,
                                    onClick = { navigate(Page.LANGUAGE) },
                                )
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("显示与配色"), DshIcons.Sliders, subtitle = tr("字号、屏幕常亮、方向与主题配色"), onClick = { navigate(Page.APPEARANCE_DISPLAY) })
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("背景与卡片"), DshIcons.ImageIcon, subtitle = tr("背景图片或视频、卡片透明度与取色"), onClick = { navigate(Page.APPEARANCE_BACKGROUND) })
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("对话页外观同步"), DshIcons.Refresh, subtitle = tr("将主题、透明度与背景同步到 Harness"), onClick = { navigate(Page.APPEARANCE_DSH) })
                            }
                            Page.APPEARANCE_DISPLAY -> NativeAppearancePanel(
                                scopeMode = "display",
                                activity = activity,
                                appearance = visualAppearance,
                                fontSize = state.settings?.terminalFontSize ?: 14,
                                keepScreenAwake = state.settings?.keepScreenAwake ?: true,
                                busy = state.busy,
                                onChangeFontSize = { size -> vm.configure { it.copy(terminalFontSize = size) } },
                                onChangeKeepAwake = { awake -> vm.configure { it.copy(keepScreenAwake = awake) } },
                                onUpdateAppearance = onUpdateAppearance,
                                onPickWallpaper = {},
                                onClearWallpaper = {},
                                onResetAppearance = {},
                                tr = tr,
                                redrawTheme = redraw,
                            )
                            Page.APPEARANCE_BACKGROUND -> NativeAppearancePanel(
                                scopeMode = "background",
                                activity = activity,
                                appearance = visualAppearance,
                                fontSize = state.settings?.terminalFontSize ?: 14,
                                keepScreenAwake = state.settings?.keepScreenAwake ?: true,
                                busy = state.busy,
                                onChangeFontSize = {},
                                onChangeKeepAwake = {},
                                onUpdateAppearance = onUpdateAppearance,
                                onPickWallpaper = {
                                    try { launcherWallpaperPicker.launch(arrayOf("image/*", "video/*")) }
                                    catch (_: Exception) { vm.pickerFailed() }
                                },
                                onClearWallpaper = {
                                    LauncherAppearanceStore.clearBackground(activity)
                                    onRefreshAppearance()
                                },
                                onResetAppearance = {
                                    LauncherAppearanceStore.reset(activity)
                                    onRefreshAppearance()
                                },
                                tr = tr,
                                redrawTheme = redraw,
                            )
                            Page.APPEARANCE_DSH -> {
                                DshCard {
                                    NativeThemePanel(state.appearance, state.busy, tr, {
                                        try { dshBackgroundPicker.launch(arrayOf("image/*", "video/*")) }
                                        catch (_: Exception) { vm.pickerFailed() }
                                    }, {
                                        val syncSurface = visualAppearance.cardColorHex?.let { DshColorMath.parseArgb(it) } ?: palette.surface.toArgb()
                                        vm.theme("sync", palette = intArrayOf(palette.accent.toArgb(), palette.bg.toArgb(), syncSurface))
                                    }, { vm.theme(it) })
                                }
                                state.overlay?.let {
                                    DshCard { NativeOverlayPreferences(it.edge, it.size, it.mode, state.busy, tr, vm::overlay) }
                                }
                            }
                            Page.LANGUAGE -> DshCard {
                                Languages(text.language) { value ->
                                    if (!state.busy) {
                                        language(value)
                                        if (AppLanguage.saved(activity) == value) vm.language(value)
                                    }
                                }
                            }
                            Page.RUNTIME -> DshCard(contentPadding = PaddingValues(top = 18.dp, bottom = 4.dp), verticalSpacing = 0.dp) {
                                Box(Modifier.padding(horizontal = 18.dp)) {
                                    DshSectionHeader(DshIcons.Power, tr("运行与网络"), tr("后台保活、预启动、悬浮球与浏览方式"))
                                }
                                Spacer(Modifier.height(14.dp))
                                DshRowItem(tr("后台保活与悬浮球"), DshIcons.Bell, subtitle = tr("后台保活、预启动、悬浮球与通知状态"), onClick = { navigate(Page.RUNTIME_KEEPALIVE) })
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("系统智能助理"), DshIcons.Bot, subtitle = tr("设置默认助理，用系统手势唤醒对话"), onClick = { navigate(Page.RUNTIME_ASSISTANT) })
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("网络与浏览方式"), DshIcons.Wifi, subtitle = tr("对话页联网范围与系统浏览器"), onClick = { navigate(Page.RUNTIME_NETWORK) })
                            }
                            Page.RUNTIME_KEEPALIVE -> state.settings?.let { settings ->
                                var mainHudOn by remember { mutableStateOf(MainScreenTaskHudPrefs.isEnabled(activity)) }
                                val notificationsEnabled = remember(state.status, page) {
                                    runCatching { NotificationManagerCompat.from(activity).areNotificationsEnabled() }.getOrDefault(false)
                                }
                                val promotedState = remember(state.status, page) {
                                    TaskLiveNotificationCompat.promotedNotificationPermissionState(activity)
                                }
                                DshCard(contentPadding = PaddingValues(18.dp), verticalSpacing = 12.dp) {
                                    val overlayGranted = Settings.canDrawOverlays(activity)
                                    DshSectionHeader(
                                        icon = DshIcons.Bell,
                                        title = tr("后台保活"),
                                        subtitle = tr("通过前台服务降低应用在后台被系统结束的概率"),
                                        chip = tr(if (settings.keepRuntimeInBackground && state.running) "前台服务运行中" else "前台服务未运行"),
                                        chipTone = if (settings.keepRuntimeInBackground && state.running) DshChipTone.SUCCESS else DshChipTone.NEUTRAL,
                                    )
                                    DshToggleRow(
                                        title = tr("主屏无障碍任务进度浮窗"),
                                        subtitle = tr("AI 使用无障碍操作主屏时，在屏幕顶部显示实时步骤、思考计时与急停胶囊（无需悬浮窗权限）"),
                                        checked = mainHudOn,
                                        enabled = true,
                                        onCheckedChange = { v ->
                                            mainHudOn = v
                                            MainScreenTaskHudPrefs.setEnabled(activity, v)
                                        },
                                    )
                                    DshToggleRow(
                                        title = tr("后台保活 Harness"),
                                        subtitle = tr("开启后会显示常驻通知，切到后台时尽量保持运行"),
                                        checked = settings.keepRuntimeInBackground,
                                        enabled = !state.busy,
                                        onCheckedChange = { v -> vm.configure { it.copy(keepRuntimeInBackground = v) } },
                                    )
                                    DshToggleRow(
                                        title = tr("打开应用时预启动服务"),
                                        subtitle = tr("打开应用时预先启动本机服务，但不自动进入对话页"),
                                        checked = settings.prewarmHarness,
                                        enabled = !state.busy,
                                        onCheckedChange = { v -> vm.configure { it.copy(prewarmHarness = v) } },
                                    )
                                    DshToggleRow(
                                        title = tr("悬浮球"),
                                        subtitle = tr(if (overlayGranted) "点按打开快捷菜单，长按呼出对话小窗" else "需要「显示在其他应用上层」权限才能使用"),
                                        checked = settings.overlayBallEnabled,
                                        enabled = !state.busy,
                                        onCheckedChange = { v ->
                                            if (v && !overlayGranted) navigate(Page.PERMISSIONS)
                                            else vm.configure { it.copy(overlayBallEnabled = v) }
                                        },
                                    )
                                    if (!overlayGranted) {
                                        DshSecondaryButton(
                                            text = tr("前往系统设置开启"),
                                            icon = DshIcons.ExternalLink,
                                            onClick = { navigate(Page.PERMISSIONS) },
                                        )
                                    }
                                    state.overlay?.let {
                                        NativeOverlayPreferences(it.edge, it.size, it.mode, state.busy, tr, vm::overlay)
                                    }
                                    DshStatusRow(tr("前台服务"), tr(if (settings.keepRuntimeInBackground && state.running) "运行中" else "未运行"))
                                    DshStatusRow(tr("运行时阶段"), tr(if (state.running) "运行中" else if (state.installed) "已就绪" else "未安装"))
                                    DshStatusRow(tr("悬浮窗权限"), tr(if (overlayGranted) "已授予" else "未授予"))
                                    DshStatusRow(tr("系统通知权限"), tr(if (notificationsEnabled) "已开启" else "未开启"))
                                    if (android.os.Build.VERSION.SDK_INT >= TaskLivePromotionPolicy.ANDROID_16_API_LEVEL) {
                                        val promoLabel = when (promotedState) {
                                            "granted" -> "已开启"
                                            "prompt" -> "未开启（可能被折叠进通知栏）"
                                            else -> "系统不支持"
                                        }
                                        DshStatusRow(tr("状态栏实时动态通知"), tr(promoLabel))
                                    }
                                    if (!notificationsEnabled || promotedState == "prompt") {
                                        DshSecondaryButton(
                                            text = tr("打开任务进度通知设置"),
                                            icon = DshIcons.ExternalLink,
                                            fullWidth = true,
                                            onClick = {
                                                TaskNotification.ensureActiveChannel(activity)
                                                val intents = TaskLiveNotificationCompat.buildPromotionSettingsIntents(activity.packageName)
                                                for (candidate in intents) {
                                                    if (runCatching { activity.startActivity(candidate) }.isSuccess) break
                                                }
                                            },
                                        )
                                    }
                                    Text(
                                        tr("仅降低被系统回收的概率；若进程被系统结束，再次使用时需重新连接"),
                                        color = palette.cardMuted,
                                        fontSize = 12.sp,
                                        lineHeight = 18.sp,
                                    )
                                }
                            }
                            Page.RUNTIME_ASSISTANT -> DshCard {
                                val assistantStatus = remember { SystemAssistant.status(activity) }
                                val label = when (assistantStatus) {
                                    SystemAssistant.Status.DEFAULT -> "已设为默认"
                                    SystemAssistant.Status.OTHER -> "未设为默认"
                                    SystemAssistant.Status.UNAVAILABLE -> "当前无需授权或不可用"
                                    SystemAssistant.Status.UNKNOWN -> "状态未知"
                                }
                                DshSectionHeader(
                                    icon = DshIcons.Bot,
                                    title = tr("系统智能助理"),
                                    subtitle = tr("设为系统助理后，可通过系统快捷键或手势呼出本应用；此项完全可选，可在系统设置中随时更换。"),
                                    chip = tr(label),
                                    chipTone = if (assistantStatus == SystemAssistant.Status.DEFAULT) DshChipTone.SUCCESS else DshChipTone.NEUTRAL,
                                )
                                if (assistantStatus != SystemAssistant.Status.UNAVAILABLE) {
                                    DshSecondaryButton(
                                        text = tr("前往系统助理设置"),
                                        icon = DshIcons.ExternalLink,
                                        fullWidth = true,
                                        onClick = { SystemAssistant.openSettings(activity) },
                                    )
                                }
                            }
                            Page.RUNTIME_NETWORK -> {
                                state.settings?.let { settings ->
                                    DshCard {
                                        DshSectionHeader(DshIcons.Wifi, tr("网络访问"), tr("限制 Harness 对话页面的联网范围"))
                                        val options = listOf(
                                            Triple(PageNetworkAccess.APP, "仅本机和插件市场", "默认隔离模式，限制对话页外连。"),
                                            Triple(PageNetworkAccess.HTTP, "额外允许 HTTP（明文）", "允许访问明文 HTTP 地址。"),
                                            Triple(PageNetworkAccess.HTTPS, "额外允许 HTTPS", "允许访问加密 HTTPS 地址。"),
                                            Triple(PageNetworkAccess.ALL, "额外允许 HTTP 和 HTTPS", "放开对话页常用联网协议。"),
                                        )
                                        options.forEach { (mode, title, desc) ->
                                            val active = settings.pageNetworkAccess == mode
                                            Surface(
                                                onClick = { if (!state.busy) vm.configure { it.copy(pageNetworkAccess = mode) } },
                                                modifier = Modifier.fillMaxWidth(),
                                                shape = RoundedCornerShape(12.dp),
                                                color = if (active) palette.accentSoft else palette.surface,
                                                border = BorderStroke(1.dp, if (active) palette.accent else palette.lineStrong),
                                            ) {
                                                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                                    Text(tr(title), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                                                    Text(tr(desc), color = palette.cardMuted, fontSize = 12.sp)
                                                }
                                            }
                                        }
                                        Text(tr("放开联网后页面可向外部发送数据（HTTP 传输为明文），跨域请求仍受浏览器同源策略限制"), color = palette.cardMuted, fontSize = 12.sp)
                                    }
                                }
                                DshCard {
                                    DshSectionHeader(DshIcons.ExternalLink, tr("外部浏览器"), tr("可直接启动本机服务，无需先打开应用内对话。请选择可信的浏览器。"))
                                    Choice(tr("每次询问"), state.browser == null, !state.busy) { vm.browser(null) }
                                    state.browsers.forEach { browser ->
                                        Choice("${browser.label}\n${browser.packageName}", state.browser == browser.packageName, !state.busy) { vm.browser(browser.packageName) }
                                    }
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        DshSecondaryButton(tr("刷新"), enabled = !state.busy, onClick = vm::browsers)
                                        DshPrimaryButton(
                                            tr("用外部浏览器打开"),
                                            icon = DshIcons.ExternalLink,
                                            enabled = state.installed && !state.busy,
                                            glow = false,
                                            modifier = Modifier.weight(1f),
                                            onClick = { vm.launch(RenderTarget.EXTERNAL) },
                                        )
                                    }
                                }
                            }
                            Page.VERSIONS -> {
                                // 1:1 还原 orig_versions.png：7 张独立白卡
                                DshLinkCard(tr("Ubuntu 运行时"), DshIcons.HardDrive, subtitle = tr("安装、更新、修复与重置运行环境"), onClick = { navigate(Page.ENVIRONMENT) })
                                DshLinkCard(tr("运行时版本"), DshIcons.HardDrive, subtitle = tr("切换上一版或恢复内置环境"), onClick = { navigate(Page.VERSIONS_RUNTIME) })
                                DshLinkCard(tr("Harness 上游版本"), DshIcons.Blocks, subtitle = tr("安装官方 dsh，管理默认版本"), onClick = { navigate(Page.VERSIONS_HARNESS) })
                                DshLinkCard(tr("数据备份"), DshIcons.Archive, subtitle = tr("创建、恢复与管理本机备份"), onClick = { navigate(Page.BACKUPS) })
                                DshLinkCard(tr("应用更新"), DshIcons.Smartphone, subtitle = tr("检查更新与设置更新频道"), onClick = { navigate(Page.UPDATES) })
                                DshLinkCard(tr("数据保留"), DshIcons.Shield, subtitle = tr("查看并取回更新保留的数据"), onClick = { navigate(Page.PRESERVE) })
                                DshLinkCard(tr("运行时占用与残留"), DshIcons.Database, subtitle = tr("统计占用并清理可回收残留"), onClick = { navigate(Page.CLEANUP) })
                            }
                            Page.ENVIRONMENT -> {
                                DshCard {
                                    DshSectionHeader(
                                        icon = DshIcons.HardDrive,
                                        title = tr("Ubuntu 运行时"),
                                        subtitle = state.status?.installedVersion?.let { "v$it" } ?: tr("未安装"),
                                        chip = tr(if (state.running) "运行中" else if (state.installed) "已就绪" else "未安装"),
                                        chipTone = if (state.installed) DshChipTone.SUCCESS else DshChipTone.NEUTRAL,
                                    )
                                    if (!state.running && !(state.installed && state.harnessVersionBusy)) {
                                        DshPrimaryButton(
                                            text = tr(if (state.installed) "保留数据修复" else "安装运行时"),
                                            enabled = !state.busy && state.settings != null,
                                            glow = false,
                                            onClick = { confirmation = if (state.installed) "保留数据修复" else "安装运行时" },
                                        )
                                    }
                                    DshStatusRow(tr("架构"), state.status?.architecture ?: "arm64-v8a")
                                    state.status?.installedVersion?.let { DshStatusRow(tr("当前版本"), it) }
                                }
                                DshCard {
                                    NativeVersionsPanel(state.harness, state.online, state.ubuntu, state.busy, state.running, state.installed, tr, vm::harness, vm::ubuntu)
                                }
                            }
                            Page.VERSIONS_RUNTIME -> DshCard {
                                NativeLocalVersionsPanel(state.localVersions, state.pinned, state.ubuntu, state.busy, state.running, tr, vm::library)
                            }
                            Page.VERSIONS_HARNESS -> DshCard {
                                NativeVersionsPanel(state.harness, state.online, state.ubuntu, state.busy, state.running, state.installed, tr, vm::harness, vm::ubuntu, harnessFirst = true)
                            }
                            Page.BACKUPS -> DshCard {
                                state.restoreCounts?.let { (restored, skipped) -> Text("${tr("已恢复")} $restored · ${tr("已跳过")} $skipped", color = palette.green) }
                                NativeSnapshotsPanel(state.backups, state.busy, state.running, state.installed, tr, vm::backups)
                            }
                            Page.UPDATES -> DshCard { NativeAppUpdatesPanel(state.updates, state.busy, state.downloaded, tr, vm::updateApp) }
                            Page.PRESERVE -> DshCard { NativePreservePanel(state.preserved, state.busy, state.running, tr, vm::preserve) }
                            Page.CLEANUP -> DshCard { NativeCleanupPanel(state.cleanup, state.busy, state.running, state.installed, tr, vm::cleanup, vm::resetRuntime) }
                            Page.FILES -> NativeFilesPanel(
                                place = state.place,
                                directory = state.directory,
                                busy = state.busy,
                                tr = tr,
                                onBack = ::back,
                                onList = vm::listFiles,
                                onOpen = vm::openFile,
                                onEdit = vm::editText,
                                onUpload = vm::prepareUpload,
                                onMutate = vm::mutate,
                                progressBanner = { ActiveTaskProgressCard(state, page, activity, download, telemetry, tr) },
                            )
                            Page.STORAGE -> DshCard {
                                NativeStoragePanel(state.storage, state.busy, tr, vm::requestDirectory, vm::removeDirectory, vm::shared, vm::storage) { navigate(Page.PERMISSIONS) }
                            }
                            Page.SESSIONS -> NativeSessionsPanel(
                                catalog = state.sessions,
                                busy = state.busy,
                                running = state.running,
                                embedded = false,
                                tr = tr,
                                refresh = vm::sessions,
                                onNewSession = { vm.launch(RenderTarget.EMBEDDED) },
                                open = vm::openSession,
                                delete = vm::deleteSession,
                            )
                            Page.PAIRING -> DshCard {
                                NativeCompanionPanel(state.pairing, state.busy, tr, {
                                    try {
                                        scanner.launch(
                                            ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                                                .setPrompt(tr("扫描电脑协同面板的配对二维码"))
                                                .setBeepEnabled(false).setBarcodeImageEnabled(false).setOrientationLocked(false),
                                        )
                                    } catch (_: Exception) {
                                        Toast.makeText(activity, tr("相机界面暂不可打开"), Toast.LENGTH_SHORT).show()
                                    }
                                }, vm::pairing)
                            }
                            Page.DEVICE_CONTROL -> DshCard(contentPadding = PaddingValues(top = 18.dp, bottom = 4.dp), verticalSpacing = 0.dp) {
                                Box(Modifier.padding(horizontal = 18.dp)) {
                                    DshSectionHeader(DshIcons.Smartphone, tr("设备控制"), tr("Shizuku、设备 Shell 与 Root 通道"))
                                }
                                Spacer(Modifier.height(14.dp))
                                DshRowItem(tr("Shizuku 与设备 Shell"), DshIcons.Terminal, subtitle = tr("Shizuku 授权连接与设备终端"), onClick = { navigate(Page.DEVICE_SHIZUKU) })
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("Root 通道与电源"), DshIcons.Key, subtitle = tr("KernelSU 权限模式、安全护栏与重启/关机"), onClick = { navigate(Page.POLICY) })
                            }
                            Page.DEVICE_SHIZUKU -> DshCard {
                                DshSectionHeader(DshIcons.Terminal, tr("Shizuku 与设备 Shell"), tr("Shizuku 授权连接与设备终端"))
                                DshPrimaryButton(tr("授权 Shizuku"), enabled = !state.busy, glow = false, onClick = vm::requestShizuku)
                                DshSecondaryButton(tr("打开终端"), icon = DshIcons.Terminal, fullWidth = true, onClick = { navigate(Page.TERMINAL) })
                            }
                            Page.SECURITY -> DshCard(contentPadding = PaddingValues(top = 18.dp, bottom = 4.dp), verticalSpacing = 0.dp) {
                                Box(Modifier.padding(horizontal = 18.dp)) {
                                    DshSectionHeader(DshIcons.Shield, tr("安全与权限"), tr("系统权限引导与 AI 高危操作控制"))
                                }
                                Spacer(Modifier.height(14.dp))
                                DshRowItem(tr("权限说明与授权"), DshIcons.Shield, subtitle = tr("查看系统权限用途并集中申请"), onClick = { navigate(Page.PERMISSIONS) })
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("AI 高危操作控制"), DshIcons.ShieldAlert, subtitle = tr("Shizuku 命令与设备能力的权限"), onClick = { navigate(Page.POLICY) })
                            }
                            Page.PERMISSIONS -> {
                                DshCard(contentPadding = PaddingValues(0.dp)) {
                                    NativePermissionsPanel(tr, vm::requestShizuku)
                                }
                                DshPrimaryButton(tr("继续"), enabled = true, onClick = { navigate(Page.HOME) })
                            }
                            Page.POLICY -> DshCard {
                                NativeDevicePolicyPanel(
                                    state.devicePolicy, state.busy, tr, vm::changePolicy,
                                    { vm.policy(true) },
                                    { action -> activity.requestDevicePowerAction(action, vm::executePowerAction, vm::reportErrorCode) },
                                )
                            }
                            Page.TERMINAL -> DshCard {
                                val console by vm.console.state.collectAsStateWithLifecycle()
                                state.settings?.let { settings ->
                                    var size by remember(settings.terminalFontSize) { mutableFloatStateOf(settings.terminalFontSize.toFloat()) }
                                    Text("${tr("终端字号")} · ${size.toInt()}", fontWeight = FontWeight.Medium)
                                    Slider(
                                        value = size, onValueChange = { size = it }, valueRange = 11f..24f, steps = 12,
                                        enabled = !state.busy, onValueChangeFinished = {
                                            val value = size.toInt().coerceIn(11, 24)
                                            if (value != settings.terminalFontSize) vm.configure { it.copy(terminalFontSize = value) }
                                        },
                                    )
                                }
                                NativeTerminalPanel(console.active, console.kind, console.output, console.exit,
                                    state.settings?.terminalFontSize ?: 14, state.busy, state.installed, tr,
                                    vm::openTerminal, vm::sendTerminal, vm::closeTerminal, vm.console::clear)
                            }
                            Page.AUTOMATION -> DshCard(contentPadding = PaddingValues(top = 18.dp, bottom = 4.dp), verticalSpacing = 0.dp) {
                                Box(Modifier.padding(horizontal = 18.dp)) {
                                    DshSectionHeader(DshIcons.Bot, tr("自动化能力"), tr("无障碍服务、目标应用副屏与规则控制"))
                                }
                                Spacer(Modifier.height(14.dp))
                                DshRowItem(tr("无障碍与白名单"), DshIcons.Shield, subtitle = tr("服务状态、允许的应用名单与验证密码"), onClick = { navigate(Page.TARGETS) })
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("目标应用副屏"), DshIcons.Monitor, subtitle = tr("启停控制、分辨率、帧率与悬浮窗"), onClick = { navigate(Page.VIRTUAL) })
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("运行控制与规则"), DshIcons.Sliders, subtitle = tr("总开关、当前任务、运行记录与规则配置"), onClick = { navigate(Page.WORKFLOWS) })
                            }
                            Page.TARGETS -> DshCard { NativeAutomationAccessPanel(state.access, state.busy, tr, vm::readTargets, vm::changeTargets) }
                            Page.VIRTUAL -> DshCard {
                                NativeVirtualPreferences(state.virtual, state.busy, tr, vm::virtualSettings) {
                                    activity.startActivity(Intent(activity, VirtualScreenActivity::class.java))
                                }
                            }
                            Page.WORKFLOWS -> {
                                val automationVersion = remember(text) { text.automationVersion(activity) }
                                fun startOrResume(action: AutomationControlAction) {
                                    if (AutomationControlStore.hasAcknowledged(activity, automationVersion)) {
                                        vm.automationControl(action, automationVersion)
                                    } else {
                                        automationConsent = action
                                    }
                                }
                                NativeAutomationHubPanel(
                                    runtime = state.automation,
                                    serviceStatus = state.serviceStatus,
                                    maaProgress = state.maaProgress,
                                    workflowRun = state.run,
                                    recording = state.recording,
                                    busy = state.busy,
                                    tr = tr,
                                    onStart = { startOrResume(AutomationControlAction.START) },
                                    onPause = { vm.automationControl(AutomationControlAction.PAUSE) },
                                    onResume = { startOrResume(AutomationControlAction.RESUME) },
                                    onEmergencyStop = { vm.automationControl(AutomationControlAction.EMERGENCY_STOP) },
                                    onControlMaa = vm::controlMaa,
                                    onOpenCreate = { navigate(Page.AUTOMATION_CREATE) },
                                    onOpenLibrary = { navigate(Page.AUTOMATION_LIBRARY) },
                                    onOpenLogs = { navigate(Page.AUTOMATION_LOGS) },
                                )
                            }
                            Page.AUTOMATION_CREATE -> {
                                val candidates = remember(state.access, state.workflows, state.maaPackages, state.rulePackages) {
                                    val fixed = state.access?.fixed.orEmpty().toSet()
                                    (state.access?.packages.orEmpty() +
                                        state.workflows?.workflows.orEmpty().map { it.packageName } +
                                        state.maaPackages.orEmpty().map { it.packageName } +
                                        state.rulePackages)
                                        .filter { it.isNotBlank() && it !in fixed }
                                        .distinct()
                                        .sorted()
                                }
                                NativeAutomationCreatePanel(
                                    candidatePackages = candidates,
                                    recording = state.recording,
                                    running = state.automation == AutomationRuntime.RUNNING,
                                    busy = state.busy,
                                    tr = tr,
                                    onStartRecording = { pkg, name, w, h, ov, prev ->
                                        vm.startRecording(pkg, name, w, h, ov, prev, activity)
                                    },
                                    onStopRecording = vm::stopRecording,
                                    onCreateManual = vm::createWorkflowForPackage,
                                    onImportWorkflow = {
                                        try { workflowPicker.launch(arrayOf("application/json", "text/plain", "*/*")) }
                                        catch (_: Exception) { vm.pickerFailed() }
                                    },
                                    onImportMaaZip = {
                                        try { packagePicker.launch(arrayOf("application/zip", "application/x-zip-compressed")) }
                                        catch (_: Exception) { vm.pickerFailed() }
                                    },
                                    onOpenRules = { pkg ->
                                        if (pkg.isNotBlank()) vm.loadAppRules(pkg)
                                        navigate(Page.AUTOMATION_RULES)
                                    },
                                )
                            }
                            Page.AUTOMATION_RULES -> {
                                val candidates = remember(state.access, state.workflows, state.maaPackages, state.rulePackages) {
                                    val fixed = state.access?.fixed.orEmpty().toSet()
                                    (state.access?.packages.orEmpty() +
                                        state.workflows?.workflows.orEmpty().map { it.packageName } +
                                        state.maaPackages.orEmpty().map { it.packageName } +
                                        state.rulePackages)
                                        .filter { it.isNotBlank() && it !in fixed }
                                        .distinct()
                                        .sorted()
                                }
                                LaunchedEffect(candidates, state.appRulesPkg, state.busy) {
                                    if (state.appRulesPkg.isBlank() && candidates.isNotEmpty() && !state.busy) {
                                        vm.loadAppRules(candidates.first())
                                    }
                                }
                                AutomationRulesAndConfigCards(
                                    selectedPackage = state.appRulesPkg,
                                    candidatePackages = candidates,
                                    showPackageSelector = true,
                                    rules = state.appRules,
                                    appConfigState = state.appConfigState,
                                    busy = state.busy,
                                    tr = tr,
                                    onSelectPackage = vm::loadAppRules,
                                    onRefresh = vm::loadAppRules,
                                    onToggleRule = vm::toggleAppRule,
                                    onDeleteRule = vm::deleteAppRule,
                                    onReadRuleForEdit = vm::readAppRuleForEdit,
                                    onSaveRule = vm::saveAppRule,
                                    onSaveAppConfig = vm::saveAppConfig,
                                )
                            }
                            Page.AUTOMATION_LIBRARY -> NativeAutomationLibraryPanel(
                                workflows = state.workflows,
                                maaPackages = state.maaPackages,
                                rulePackages = state.rulePackages,
                                batchPreflight = state.batchPreflight,
                                busy = state.busy,
                                canRun = state.automation == AutomationRuntime.RUNNING,
                                tr = tr,
                                onRefresh = { vm.workflow("list", null) },
                                onOpenApp = { pkg ->
                                    vm.selectAutomationApp(pkg)
                                    navigate(Page.AUTOMATION_APP)
                                },
                                onPreflightBatch = vm::preflightBatch,
                                onRunMultiAppBatch = vm::runMultiAppBatch,
                            )
                            Page.AUTOMATION_APP -> {
                                val pkg = state.selectedAppPackage
                                val appFlows = remember(state.workflows, pkg) {
                                    state.workflows?.workflows.orEmpty().filter { it.packageName == pkg }
                                }
                                val maaForApp = remember(state.maaPackages, pkg) {
                                    state.maaPackages.orEmpty().firstOrNull { it.packageName == pkg }
                                }
                                LaunchedEffect(maaForApp?.id, state.maaDetail?.id, state.busy) {
                                    if (maaForApp != null && state.maaDetail?.id != maaForApp.id && !state.busy) {
                                        vm.loadMaaDetail(maaForApp.id)
                                    }
                                }
                                NativeAutomationAppDetailPanel(
                                    packageName = pkg,
                                    workflows = appFlows,
                                    activeWorkflowDetailId = state.activeWorkflowDetailId,
                                    activeWorkflowSteps = state.activeWorkflowSteps,
                                    maaDetail = state.maaDetail?.takeIf { maaForApp != null && it.id == maaForApp.id },
                                    hasMaaPackage = maaForApp != null,
                                    appQueue = state.appQueue,
                                    run = state.run,
                                    maaProgress = state.maaProgress,
                                    maaConflict = state.maaConflict,
                                    maaHistory = state.maaHistory,
                                    maaHistoryDetail = state.maaHistoryDetail,
                                    maaFailureFrame = state.maaFailureFrame,
                                    reviewWorkflow = state.reviewWorkflow,
                                    reviewRevisions = state.reviewRevisions,
                                    appConfigState = state.appConfigState,
                                    appRules = state.appRules,
                                    surfaceHost = state.surfaceHost,
                                    busy = state.busy,
                                    canRun = state.automation == AutomationRuntime.RUNNING,
                                    tr = tr,
                                    onRefresh = { if (pkg.isNotBlank()) vm.loadAutomationAppDetail(pkg) },
                                    onSelectWorkflowPreview = vm::loadWorkflowStepsPreview,
                                    onActionWorkflow = vm::workflow,
                                    onToggleWorkflowEnabled = vm::toggleWorkflowEnabled,
                                    onDeleteWorkflow = vm::deleteWorkflowDirect,
                                    onOpenReview = vm::openWorkflowReview,
                                    onCloseReview = vm::closeWorkflowReview,
                                    onRollbackReview = vm::rollbackWorkflowReview,
                                    onResolvePatch = vm::resolveWorkflowPatch,
                                    onRevertPatch = vm::revertWorkflowPatch,
                                    onSaveAppQueue = vm::saveAppQueue,
                                    onRecomputeMaaDetail = { id, t, draftObj -> vm.loadMaaDetail(id, t, draftObj) },
                                    onSaveMaaState = vm::saveMaaState,
                                    onDeleteMaaPackage = { id -> vm.deleteMaa(id); back() },
                                    onRunMaa = vm::runMaa,
                                    onDismissMaaConflict = vm::dismissMaaConflict,
                                    onControlMaa = vm::controlMaa,
                                    onLoadMaaHistory = vm::loadMaaHistory,
                                    onLoadMaaHistoryDetail = vm::loadMaaHistoryDetail,
                                    onLoadMaaFailureFrame = vm::loadMaaFailureFrame,
                                    onClearMaaFailureFrame = vm::clearMaaFailureFrame,
                                    onSwitchHost = { host, pkgOverride, w, h ->
                                        vm.switchSurfaceHost(activity, host, pkgOverride.ifBlank { pkg }, w, h)
                                    },
                                    onToggleRule = vm::toggleAppRule,
                                    onDeleteRule = vm::deleteAppRule,
                                    onReadRuleForEdit = vm::readAppRuleForEdit,
                                    onSaveRule = vm::saveAppRule,
                                    onSaveAppConfig = vm::saveAppConfig,
                                    onOpenCreate = { navigate(Page.AUTOMATION_CREATE) },
                                )
                            }
                            Page.AUTOMATION_LOGS, Page.HISTORY -> NativeAutomationLogsPanel(
                                taskState = state.automationTaskState,
                                sessionRuns = state.sessionRuns,
                                maaProgress = state.maaProgress,
                                history = state.history,
                                detail = state.detail,
                                failureFrame = state.maaFailureFrame,
                                busy = state.busy,
                                tr = tr,
                                onRefreshAll = vm::loadAutomationLogs,
                                onCancelTask = vm::cancelAutomationTask,
                                onReadHistory = vm::readHistory,
                                onLoadFailureFrame = vm::loadMaaFailureFrame,
                                onClearFailureFrame = vm::clearMaaFailureFrame,
                            )
                            Page.MAA -> {
                                LaunchedEffect(state.maaPackages, state.maaDetail, state.busy) {
                                    val first = state.maaPackages?.firstOrNull()
                                    if (first != null && state.maaDetail == null && !state.busy) {
                                        vm.loadMaaDetail(first.id)
                                    }
                                }
                                NativeMaaPanel(
                                    detail = state.maaDetail,
                                    progress = state.maaProgress,
                                    conflict = state.maaConflict,
                                    history = state.maaHistory,
                                    historyDetail = state.maaHistoryDetail,
                                    failureFrame = state.maaFailureFrame,
                                    surfaceHost = state.surfaceHost,
                                    busy = state.busy,
                                    canRun = state.automation == AutomationRuntime.RUNNING,
                                    tr = tr,
                                    onRecomputeDetail = { id, t, draftObj -> vm.loadMaaDetail(id, t, draftObj) },
                                    onSaveState = vm::saveMaaState,
                                    onDeletePackage = vm::deleteMaa,
                                    onRun = vm::runMaa,
                                    onDismissConflict = vm::dismissMaaConflict,
                                    onControl = vm::controlMaa,
                                    onSwitchHost = { host, targetPkg, w, h ->
                                        vm.switchSurfaceHost(activity, host, targetPkg, w, h)
                                    },
                                    onLoadHistory = vm::loadMaaHistory,
                                    onLoadHistoryDetail = vm::loadMaaHistoryDetail,
                                    onLoadFailureFrame = vm::loadMaaFailureFrame,
                                    onClearFailureFrame = vm::clearMaaFailureFrame,
                                )
                            }
                            Page.DIAGNOSTICS_HUB -> DshCard(contentPadding = PaddingValues(top = 18.dp, bottom = 4.dp), verticalSpacing = 0.dp) {
                                Box(Modifier.padding(horizontal = 18.dp)) {
                                    DshSectionHeader(DshIcons.Document, tr("诊断与自检"), tr("日志记录、环境自检与设备能力"))
                                }
                                Spacer(Modifier.height(14.dp))
                                DshRowItem(tr("日志记录与导出"), DshIcons.Document, subtitle = tr("诊断记录开关、保留天数、查看与分享"), onClick = { navigate(Page.DIAGNOSTICS) })
                                HorizontalDivider(color = palette.line)
                                DshRowItem(tr("环境自检与设备能力"), DshIcons.Bug, subtitle = tr("运行时自检、修复与设备能力检测"), onClick = { navigate(Page.DIAGNOSTICS_CAPABILITY) })
                            }
                            Page.DIAGNOSTICS -> DshCard {
                                NativeDiagnosticsPanel(state.diagnosticState, state.diagnosticText, state.busy, tr,
                                    vm::readDiagnostics, vm::configureDiagnostics, vm::diagnostics, vm::clearDiagnostics)
                            }
                            Page.DIAGNOSTICS_CAPABILITY -> DshCard {
                                DshSectionHeader(DshIcons.Bug, tr("环境自检与设备能力"), tr("运行时自检、修复与设备能力检测"))
                                DshPrimaryButton(tr("运行时自检"), enabled = !state.busy && state.installed, glow = false, onClick = vm::checkRuntime)
                                state.checks.forEach { (id, result) ->
                                    val tone = when (result) {
                                        "ok" -> DshChipTone.SUCCESS
                                        "warn" -> DshChipTone.AMBER
                                        "fail" -> DshChipTone.RED
                                        else -> DshChipTone.NEUTRAL
                                    }
                                    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                                        Text(id, color = palette.cardInk, fontSize = 13.sp, modifier = Modifier.weight(1f))
                                        DshStatusChip(result, tone)
                                    }
                                }
                            }
                            Page.ABOUT -> DshCard {
                                NativeLegalPanel(activity, tr)
                                HorizontalDivider(color = palette.line)
                                DshSecondaryButton(tr("免责条款"), icon = DshIcons.Document, fullWidth = true, onClick = { navigate(Page.TERMS) })
                            }
                            Page.TERMS -> Unit
                        }
                    }
                }
            }

        // 悬浮液态玻璃底栏 Dock（基于 Kyant0/AndroidLiquidGlass 实时折射下方滚动卡片与内容）
        CompositionLocalProvider(LocalDshContentBackdrop provides contentBackdrop) {
            val dockShape = RoundedCornerShape(26.dp)
            val dockAlpha = (palette.cardAlpha * 0.72f).coerceIn(0.24f, 0.88f)
            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 10.dp)
                    .fillMaxWidth()
                    .widthIn(max = 460.dp)
                    .dshLiquidGlass(
                        shape = dockShape,
                        surfaceColor = palette.cardBg.copy(alpha = dockAlpha),
                        backdrop = LocalDshBackdrop.current,
                        blurOverrideDp = if (palette.appearance.glassStyle == GlassStyle.NONE) 0 else palette.appearance.effectiveBlurDp.coerceAtLeast(10),
                        refractionScale = 1.15f,
                        withShadow = true,
                        highlightAlpha = 1.0f,
                    )
                    .border(
                        1.dp,
                        if (palette.appearance.glassStyle != GlassStyle.NONE) {
                            palette.glassSpecularTop.copy(alpha = if (palette.isDark) 0.24f else 0.72f)
                        } else palette.line,
                        dockShape,
                    ),
            ) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 6.dp, vertical = 5.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    navTabs.forEach { (item, icon) ->
                        val active = page == item ||
                            (item == Page.HOME && page == Page.SESSIONS) ||
                            (item == Page.PLUGINS && page == Page.PLUGIN_STORE) ||
                            (item == Page.SETTINGS && page !in listOf(Page.HOME, Page.SESSIONS, Page.PLUGINS, Page.PLUGIN_STORE))
                        val pillShape = RoundedCornerShape(20.dp)
                        val tabPillBg by animateColorAsState(
                            targetValue = if (active) palette.accentSoft.copy(alpha = if (palette.appearance.isGlassActive) 0.76f else 1f) else Color.Transparent,
                            animationSpec = tween(150),
                            label = "dockTabBg",
                        )
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .heightIn(min = 46.dp)
                                .clip(pillShape)
                                .background(tabPillBg)
                                .then(
                                    if (active && palette.appearance.glassStyle != GlassStyle.NONE) {
                                        Modifier.border(
                                            1.dp,
                                            palette.glassSpecularTop.copy(alpha = if (palette.isDark) 0.22f else 0.65f),
                                            pillShape,
                                        )
                                    } else Modifier,
                                )
                                .dshSelectable(
                                    selected = active,
                                    pressedScale = 0.94f,
                                    haptic = DshHapticKind.TICK,
                                    role = Role.Tab,
                                    onSelect = { navigate(item) },
                                )
                                .padding(top = 5.dp, bottom = 6.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Icon(icon, null, tint = if (active) palette.accent else palette.muted, modifier = Modifier.size(18.dp))
                                Text(
                                    tr(item.title),
                                    color = if (active) palette.accent else palette.muted,
                                    fontSize = 10.5.sp,
                                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                                    maxLines = 1,
                                )
                            }
                            if (active) {
                                Box(
                                    Modifier
                                        .align(Alignment.BottomCenter)
                                        .offset(y = 3.dp)
                                        .size(width = 14.dp, height = 2.dp)
                                        .clip(CircleShape)
                                        .background(palette.accent),
                                )
                            }
                        }
                    }
                }
            }

            // 悬浮底部 Toast（只显示对应语言的处理措施，不暴露原始技术错误码）
            val activeError = state.error?.takeIf { it != dismissedError }
            val activeNotice = state.notice?.takeIf { it != dismissedNotice }
            if (activeError != null) {
                DshFloatingToast(
                    message = tr(launcherErrorMessage(activeError)),
                    isError = true,
                    actionLabel = if (page != Page.DIAGNOSTICS) tr("排障日志") else null,
                    onAction = if (page != Page.DIAGNOSTICS) { { dismissedError = activeError; navigate(Page.DIAGNOSTICS) } } else null,
                    onDismiss = { dismissedError = activeError },
                    modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 86.dp),
                )
            } else if (activeNotice != null) {
                DshFloatingToast(
                    message = tr(activeNotice),
                    isError = false,
                    onDismiss = { dismissedNotice = activeNotice },
                    modifier = Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 86.dp),
                )
            }
        }
    }

    noviceHelpTab?.let { tab ->
        NativeNoviceHelpDialog(
            initialTab = tab,
            onClose = { noviceHelpTab = null },
            onOpenModels = { navigate(Page.MODELS) },
            onOpenDiagnostics = { navigate(Page.DIAGNOSTICS) },
            tr = tr,
        )
    }

    state.browserPrompt?.let { prompt ->
        AlertDialog(
            onDismissRequest = { vm.selectBrowser(prompt, null) },
            title = { Text(tr("选择浏览器"), fontWeight = FontWeight.Bold) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Text(tr("本次选择不会更改默认浏览器。请只选择你信任的应用。"))
                    prompt.choices.forEach { item ->
                        TextButton({ vm.selectBrowser(prompt, item.packageName) }, Modifier.fillMaxWidth(), enabled = !state.busy) {
                            Text("${item.label}\n${item.packageName}", Modifier.weight(1f))
                        }
                    }
                }
            },
            confirmButton = { TextButton({ vm.selectBrowser(prompt, null) }) { Text(tr("取消")) } },
        )
    }
    state.editor?.let { draft ->
        NativeTextEditor(draft, state.busy, state.error, tr, vm::closeText) { vm.saveText(draft, it) }
    }
    confirmation?.let { label ->
        AlertDialog(
            onDismissRequest = { confirmation = null },
            title = { Text(tr(label), fontWeight = FontWeight.Bold) },
            text = { Text(tr("将安装所选运行时。替换前会尝试备份会话，请提前备份重要文件。")) },
            confirmButton = { TextButton({ confirmation = null; vm.install(label == "保留数据修复") }, enabled = !state.busy && !state.running) { Text(tr("确认")) } },
            dismissButton = { TextButton({ confirmation = null }) { Text(tr("取消")) } },
        )
    }
}

private fun syncHarnessThemeIfActive(context: Context, appearance: LauncherAppearance) {
    runCatching {
        OverlayBallService.refreshAppearance()
        VirtualScreenService.refreshAppearance()
        if (HarnessThemeBridge.syncedAt(context) <= 0L) return
        val mode = AppThemePreference.current(context)
        val systemDark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val isDark = AppThemePreference.isDark(mode, systemDark)
        val resolved = buildDshPalette(isDark, appearance)
        val syncSurface = appearance.cardColorHex?.let { DshColorMath.parseArgb(it) } ?: resolved.surface.toArgb()
        fun hex(argb: Int) = "#" + (argb and 0xFFFFFF).toString(16).padStart(6, '0')
        val payload = HarnessThemeBridge.state(context)
            .put("mode", mode)
            .put("accent", hex(resolved.accent.toArgb()))
            .put("background", hex(resolved.bg.toArgb()))
            .put("surface", hex(syncSurface))
            .put("surfaceOpacity", appearance.cardOpacity)
        if (HarnessThemeBridge.save(context, payload)) {
            HarnessThemeBridge.refresh()
        }
    }
}

/** 按页面作用域决定是否展示顶部任务进度卡，防止切换至设置等页面时残留插件管理等跨页标签。 */
internal fun shouldShowTaskProgress(task: String, page: Page): Boolean = when (task) {
    "预启动", "启动服务", "正在进入对话", "正在停止运行环境",
    "安装运行时", "保留数据修复", "Harness 版本", "重置运行环境" -> true
    "插件管理" -> page == Page.PLUGINS
    "插件商店" -> page == Page.PLUGIN_STORE
    "文件管理", "上传文件", "编辑", "分享" -> page == Page.FILES
    "共享目录", "选择目录", "移除共享目录" -> page == Page.STORAGE
    "自动化工作流" -> page in setOf(Page.WORKFLOWS, Page.AUTOMATION_CREATE, Page.AUTOMATION_RULES, Page.AUTOMATION_LIBRARY, Page.AUTOMATION_APP)
    "配置包", "导入配置包" -> page in setOf(Page.MAA, Page.WORKFLOWS, Page.AUTOMATION_CREATE, Page.AUTOMATION_LIBRARY, Page.AUTOMATION_APP)
    "无障碍自动化授权" -> page == Page.TARGETS
    "历史记录" -> page in setOf(Page.HISTORY, Page.AUTOMATION_LOGS, Page.AUTOMATION_APP, Page.MAA)
    "诊断日志", "清空诊断日志" -> page == Page.DIAGNOSTICS
    "运行时自检" -> page == Page.DIAGNOSTICS_CAPABILITY
    "设备协同" -> page == Page.PAIRING
    "副屏设置", "目标应用副屏" -> page in setOf(Page.VIRTUAL, Page.WORKFLOWS, Page.AUTOMATION_APP, Page.MAA)
    "AI 高危操作控制", "设备电源操作", "Shizuku 设备操作" -> page in setOf(Page.POLICY, Page.DEVICE_CONTROL, Page.DEVICE_SHIZUKU)
    "悬浮球", "应用内对话外观" -> page in setOf(Page.APPEARANCE_DSH, Page.RUNTIME_KEEPALIVE, Page.APPEARANCE)
    "数据保留" -> page == Page.PRESERVE
    "运行时清理" -> page == Page.CLEANUP
    "本机数据备份" -> page == Page.BACKUPS
    "版本管理", "获取在线版本" -> page in setOf(Page.VERSIONS, Page.ENVIRONMENT, Page.VERSIONS_RUNTIME, Page.VERSIONS_HARNESS)
    "启动器更新" -> page == Page.UPDATES
    "获取可用模型", "测试连接" -> page in setOf(Page.MODELS, Page.MODELS_PROVIDERS)
    "打开终端", "终端输入", "关闭终端" -> page == Page.TERMINAL
    "会话工作区", "删除归档会话", "刷新", "保存", "界面语言", "兼容管理页" -> false
    else -> page != Page.SETTINGS
}

/** 面向用户的可操作处理措施（不向悬浮提示暴露底层错误码）。 */
internal fun launcherErrorMessage(code: String): String = when (code) {
    "HARNESS_WEBVIEW_INCOMPATIBLE", "HARNESS_WEBVIEW_UNAVAILABLE" -> "应用内浏览器不可用，请到设置切换外部浏览器。"
    "HARNESS_BROWSER_UNAVAILABLE" -> "没有可用的浏览器，请先安装常用浏览器后再试。"
    "EXTERNAL_BROWSER_UNAVAILABLE" -> "所选浏览器当前不可用，请重新选择浏览器。"
    "RUNTIME_NOT_INSTALLED", "RUNTIME_SOURCE_NEEDED" -> "尚未安装 Ubuntu 运行时，请先回到首页完成安装。"
    "RUNTIME_OPERATION_BUSY" -> "运行时正在处理安装或版本操作，请等待完成后再试。"
    "STORAGE_DIR_NEEDS_PERMISSION" -> "请先授予所有文件访问权限后再操作。"
    "STORAGE_DIR_PICKER_UNAVAILABLE" -> "当前设备无法打开系统目录选择器，请检查系统文件应用后重试。"
    "STORAGE_DIR_NOT_FOUND" -> "找不到该共享目录，请返回共享目录页重新添加。"
    "FILES_UPLOAD_FAILED", "FILES_TARGET_INVALID" -> "文件操作未完成，请刷新目录后重试。"
    "RUNTIME_BUSY" -> "请先停止 Harness 和 Ubuntu 终端后再操作。"
    "BRIDGE_TIMEOUT" -> "设备长时间未响应，请刷新确认状态后再试。"
    "SETTINGS_RESTART_FAILED" -> "设置已保存，但服务重启失败，请回到首页手动重启服务。"
    "VIRTUAL_SCREEN_CONFLICT" -> "副屏正在使用中，请先停止当前副屏任务后再试。"
    "VIRTUAL_SCREEN_NOT_RUNNING" -> "副屏尚未启动，请先在「目标应用副屏」选择应用或先运行任务。"
    "VIRTUAL_SCREEN_UNSUPPORTED" -> "目标应用副屏需要 Android 10 或更高版本。"
    "VIRTUAL_SCREEN_LAUNCH_UNRESOLVED" -> "设备上未找到该目标应用的可启动入口，请先确认已安装对应应用。"
    "OVERLAY_PERMISSION_REQUIRED" -> "请先在系统设置中授予「显示在其他应用上层」悬浮窗权限。"
    "PIP_UNAVAILABLE" -> "当前设备不支持画中画模式，或系统已禁用画中画权限。"
    "ACTIVITY_UNAVAILABLE" -> "当前页面暂不可用，请返回重试。"
    "VIRTUAL_SCREEN_UNAVAILABLE", "VIRTUAL_SCREEN_STOPPED", "VIRTUAL_SCREEN_BUSY" -> "副屏当前不可用，请打开原生副屏确认连接状态后重试。"
    "DEVICE_SHELL_DISABLED" -> "请先到高危权限与设备操作开启 AI Shell 后再试。"
    "SETTINGS_CHANGED", "PRESERVE_CHANGED", "WORKFLOW_CHANGED" -> "数据已更新，请先刷新页面后再试。"
    "WORKFLOW_BUSY" -> "当前已有自动化任务在运行，请先停止后再启动新任务。"
    "WORKFLOW_INVALID", "AUTOMATION_WORKFLOW_INVALID", "AUTOMATION_WORKFLOW_NOT_FOUND", "AUTOMATION_WORKFLOW_CORRUPT" ->
        "工作流配置不可用，请刷新列表或检查步骤设置。"
    "AUTOMATION_WORKFLOW_EXISTS" -> "已存在同名标识的工作流，请修改后再保存。"
    "AUTOMATION_WORKFLOW_SCREEN_MISMATCH" -> "工作流画布宽高配置不完整，请同时填写或留空跟随副屏。"
    "AUTOMATION_WORKFLOW_PATTERN_UNSUPPORTED", "AUTOMATION_WORKFLOW_PATTERN_INVALID" ->
        "工作流里的文字匹配规则不受支持，请改用普通文字或简化表达式。"
    "AUTOMATION_NO_TASKS" -> "当前未勾选任何可执行任务，请先确认配置包任务列表。"
    "MAA_IMPORT_FAILED" -> "无法读取该配置包，请确认选择的是有效的 ZIP 配置包后重试。"
    "ACCESSIBILITY_SERVICE_DISABLED" -> "请先在系统无障碍设置中开启 Harness 无障碍服务。"
    "ACCESSIBILITY_PASSWORD_REQUIRED" -> "请先输入当前验证密码。"
    "ACCESSIBILITY_PASSWORD_INVALID" -> "验证密码错误，请核对后重新输入。"
    "ACCESSIBILITY_PASSWORD_LOCKED" -> "密码输入错误次数过多，请稍后再试。"
    "AUTOMATION_APP_NOT_ALLOWED" -> "目标应用未在授权白名单内，请先前往「无障碍与白名单」添加。"
    "AUTOMATION_DISABLED" -> "自动化总开关未开启，请先点击「开启自动化」。"
    "DIAGNOSTIC_EXPORT_EMPTY" -> "当前还没有可导出的诊断日志。"
    "POWER_CONFIRM_CANCELLED" -> "已取消系统身份确认，未执行电源操作。"
    "POWER_CONFIRM_UNAVAILABLE" -> "请先在系统设置中开启锁屏密码或生物识别，再执行电源操作。"
    "ROOT_ENGINE_UNAVAILABLE" -> "根通道当前不可用，请先检查 Root 授权状态。"
    "DEVICE_POWER_FAILED" -> "设备电源操作未能执行，请检查 Root 授权后重试。"
    "CLEANUP_LEDGER_UNAVAILABLE" -> "插件版本账本不可用，为保护数据未执行清理，请刷新后重试。"
    "CLEANUP_PLUGIN_UNKNOWN" -> "账本里找不到该插件，请刷新列表后再试。"
    "RESET_CONFIRMATION_INVALID" -> "重置确认文本不匹配，请按提示完整输入后再试。"
    "DOWNLOAD_NETWORK_UNAVAILABLE", "DOWNLOAD_TIMEOUT", "DOWNLOAD_FAILED" -> "网络连接中断或下载超时，请检查网络后继续下载。"
    "HARNESS_PORT_IN_USE" -> "本机服务端口被占用，请先停止占用端口的程序后重试。"
    "HARNESS_START_TIMEOUT", "HARNESS_EXITED" -> "服务启动未能在预期时间内完成，请重试或查看诊断日志。"
    "SHIZUKU_SERVICE_TIMEOUT", "SHIZUKU_SERVICE_FAILED", "SHIZUKU_BINDER_TIMEOUT", "SHIZUKU_BINDER_UNAVAILABLE" ->
        "无法连接 Shizuku，请打开 Shizuku 确认或重启服务后再试。"
    "LANGUAGE_SYNC_FAILED" -> "界面语言同步失败，请稍后重新切换。"
    "PLUGIN_INPUT_INVALID" -> "插件来源或参数无效，请核对后重试。"
    "PLUGIN_STORE_IN_USE" -> "请先解除版本锁定或绑定，已接管的插件请在商店管理。"
    "PLUGIN_STORE_STALE" -> "Harness 已切换，请刷新商店后重新确认。"
    "PLUGIN_STORE_INTEGRITY" -> "安装包校验失败，请重新下载。"
    "PLUGIN_DEPENDENCY_UNSUPPORTED" -> "插件依赖不适配此 Harness，请选择其他版本。"
    "PLUGIN_ENGINE_UNSUPPORTED" -> "插件不适配当前 Harness 或 Node.js 版本，请切换版本或升级运行时。"
    "PLUGIN_NATIVE_UNSUPPORTED" -> "该插件包含原生二进制扩展，暂不支持在手机端安装。"
    "PLUGIN_MARKET_UNAVAILABLE" -> "无法连接实时插件市场，请检查网络后重试。"
    "PLUGIN_MARKET_INVALID" -> "实时插件市场返回数据无效，请稍后刷新重试。"
    "PLUGIN_UPDATE_FAILED" -> "插件下载或安装失败，请检查网络和存储空间。"
    "SOURCE_INCOMPLETE" -> "版本信息已过期，请刷新版本列表后重试。"
    else -> "操作未能完成，请刷新页面或检查相关设置后重试。"
}

/** 活动任务进度卡（始终渲染在各页面标题下方，进度条速度跟随真实文件/阶段加载逻辑）。 */
@Composable
private fun ActiveTaskProgressCard(
    state: LauncherState,
    page: Page,
    activity: MainActivity,
    download: io.deepseekharness.mobile.runtime.RuntimeStateSnapshot?,
    telemetry: DownloadStats?,
    tr: (String) -> String,
) {
    val task = state.task?.takeIf { shouldShowTaskProgress(it, page) } ?: return
    val palette = LocalDshPalette.current
    val batch = state.storeProgress?.takeIf { task == "插件商店" }
    val progress = batch?.takeIf { it.total > 1 }?.percent ?: state.progress ?: state.status?.let { s ->
        when {
            s.phase == RuntimePhase.DOWNLOADING && s.totalBytes > 0 ->
                (s.downloadedBytes * 100L / s.totalBytes).toInt().coerceIn(0, 100)
            s.phase == RuntimePhase.VERIFYING -> 90
            s.phase == RuntimePhase.EXTRACTING -> 94
            s.phase == RuntimePhase.PREPARING -> 97
            else -> null
        }
    }
    DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 8.dp) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(tr(task), fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp, color = palette.cardInk)
            Text(
                batch?.takeIf { it.total > 1 }?.let { tr("已下载") + " ${it.completed} / ${it.total}" } ?: progress?.let { "$it%" } ?: tr("处理中"),
                color = palette.accent,
                fontWeight = FontWeight.Bold,
                fontSize = 13.sp,
            )
        }
        batch?.nameKey?.let { key ->
            val version = batch.version?.let { " v$it" }.orEmpty()
            Text("${tr(key)}$version", fontSize = 12.sp, color = palette.cardMuted)
        }
        WhaleProgressTrack(progress = progress?.let { it / 100f })
        if (download != null) telemetry?.let { sample ->
            val size = android.text.format.Formatter.formatShortFileSize(activity, download.downloadedBytes)
            val rate = android.text.format.Formatter.formatShortFileSize(activity, sample.speed)
            val eta = sample.etaSeconds?.let { " · ${tr("预计剩余")} ${it}s" }.orEmpty()
            Text("$size · $rate/s · ${sample.elapsedSeconds}s$eta", fontSize = 12.sp, color = palette.cardMuted)
            if (sample.stalled) Text(tr("下载暂时没有进展"), fontSize = 12.sp, color = palette.amberText)
        }
    }
}

/** 首页（1:1 还原 orig_light_home.png / orig_home_uninstalled.png / orig_home_ready.png / orig_home_scroll.png）。 */
@Composable
private fun HomePanel(
    state: LauncherState,
    liveTaskPhase: MainScreenTaskPhase?,
    tr: (String) -> String,
    vm: LauncherViewModel,
    firstUseCompleted: Boolean,
    noviceDismissed: Boolean,
    noviceReopened: Boolean,
    onDismissNovice: () -> Unit,
    onReopenNovice: () -> Unit,
    onOpenNoviceHelp: (NoviceHelpTab) -> Unit,
    navigate: (Page) -> Unit,
    confirm: (String) -> Unit,
    progressBanner: @Composable () -> Unit = {},
) {
    val palette = LocalDshPalette.current
    val status = state.status ?: return
    val preparing = state.task in setOf("预启动", "启动服务", "正在进入对话")
    val stopping = state.task == "正在停止运行环境"
    val launching = state.task == "正在进入对话"
    val transitioning = status.phase in setOf(RuntimePhase.DOWNLOADING, RuntimePhase.VERIFYING, RuntimePhase.EXTRACTING, RuntimePhase.PREPARING)
    val canOpen = state.installed && !state.harnessVersionBusy && (!state.busy || state.task == "预启动")
    val modelReady = state.settings?.let { hasAnyModelCredential(it) } == true

    // 严格保留 AGENTS.md #2 四种空闲/进行态文案
    val screenTitle = when {
        status.phase == RuntimePhase.ERROR -> "运行环境出现问题"
        !state.installed -> "准备运行环境"
        launching -> "正在进入对话"
        stopping -> "正在停止运行环境"
        else -> "对话已就绪"
    }
    val (cardTitle, cardHint) = when {
        stopping -> "正在停止本机服务" to "停止完成后即可重新打开对话。"
        launching -> "正在打开 Harness 对话" to "正在启动本机服务并进入对话…"
        preparing -> "正在启动本机服务" to "服务启动后，点击「打开对话」进入对话。"
        !state.installed -> "首次使用需要准备运行环境" to "安装时会校验运行时完整性；从网络下载的，中断后可以继续。"
        state.running -> "点击「打开对话」进入对话" to "本机服务正在运行，打开后即可继续对话。"
        !status.runnerAvailable -> "运行环境不可用" to "请检查运行时状态"
        else -> "点击「打开对话」开始" to "打开对话时才会启动本机服务。"
    }
    val whaleMood = when {
        launching || preparing || transitioning -> WhaleMood.BUSY
        status.phase == RuntimePhase.ERROR -> WhaleMood.ERROR
        state.running -> WhaleMood.RUNNING
        state.installed -> WhaleMood.READY
        else -> WhaleMood.IDLE
    }
    val panelTone = if (status.phase == RuntimePhase.ERROR) palette.red else null

    // 1. 顶部标题行：左「HARNESS 对话 / 大标题」，右「状态胶囊 + 设置图标钮」
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(Modifier.weight(1f).padding(end = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            DshEyebrow(tr("Harness 对话"))
            Text(
                tr(screenTitle),
                modifier = Modifier.semantics { heading() },
                color = palette.ink,
                fontSize = 27.sp,
                lineHeight = 32.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.6).sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PhaseBadge(status.phase, tr)
            DshIconButton(
                icon = DshIcons.Sliders,
                contentDescription = tr("打开应用设置"),
                onClick = { navigate(Page.SETTINGS) },
                mutedSurface = true,
            )
        }
    }

    // 进度条紧贴首页大标题文字下方
    progressBanner()

    // 2. Hero 启动卡片（.launch-panel）
    DshCard(focus = true, tone = panelTone, cornerRadius = 20.dp, contentPadding = PaddingValues(20.dp), verticalSpacing = 16.dp) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            WhaleHeroBadge(
                mood = whaleMood,
                tr = tr,
                liveTaskPhase = liveTaskPhase,
                stopping = stopping,
            )
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(tr(cardTitle), color = palette.cardInk, fontSize = 18.5.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold)
                Text(tr(cardHint), color = palette.cardMuted, fontSize = 13.sp, lineHeight = 19.sp)
            }
        }

        HorizontalDivider(color = palette.line)

        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            if (!state.installed && !transitioning) {
                DshPrimaryButton(
                    text = tr(if (status.phase == RuntimePhase.ERROR) "重试安装" else "安装运行环境"),
                    icon = DshIcons.Download,
                    enabled = !state.busy && state.settings != null,
                    onClick = { confirm("安装运行时") },
                )
            }
            if (state.installed && (status.updateAvailable || state.onlineRuntimeUpdate != null) && !transitioning && !state.running) {
                DshPrimaryButton(
                    text = tr("更新运行环境"),
                    icon = DshIcons.Refresh,
                    enabled = !state.busy,
                    onClick = { if (status.updateAvailable) confirm("安装运行时") else navigate(Page.VERSIONS) },
                )
            }
            if (state.installed && !transitioning) {
                DshPrimaryButton(
                    text = tr("打开对话"),
                    icon = DshIcons.Play,
                    enabled = canOpen,
                    onClick = { vm.launch(RenderTarget.EMBEDDED) },
                    modifier = Modifier.testTag("open-harness"),
                )
            }
            if (state.running || preparing) {
                DshSecondaryButton(
                    text = tr("停止"),
                    icon = DshIcons.Square,
                    enabled = preparing || !state.busy,
                    fullWidth = true,
                    onClick = vm::stopService,
                )
            }
            if (status.phase == RuntimePhase.ERROR && state.installed) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DshSecondaryButton(tr("打开终端排查"), icon = DshIcons.Terminal, modifier = Modifier.weight(1f), onClick = { navigate(Page.TERMINAL) })
                    DshSecondaryButton(tr("查看日志与反馈"), icon = DshIcons.Bug, modifier = Modifier.weight(1f), onClick = { navigate(Page.DIAGNOSTICS) })
                }
            }
        }
    }

    if (!status.runnerAvailable) {
        DshInlineAlert(
            title = tr("缺少本机运行组件"),
            message = tr("运行环境不可用"),
        )
    }

    // 3. 初次使用三步引导卡（NoviceLaunchGuide）
    if (!transitioning) {
        NativeNoviceLaunchGuide(
            installed = state.installed,
            modelReady = modelReady,
            isError = status.phase == RuntimePhase.ERROR,
            firstUseCompleted = firstUseCompleted || state.running,
            dismissed = noviceDismissed,
            manuallyReopened = noviceReopened,
            onDismiss = onDismissNovice,
            onReopen = onReopenNovice,
            onOpenModels = { navigate(Page.MODELS) },
            onOpenDiagnostics = { navigate(Page.DIAGNOSTICS) },
            onOpenHelp = onOpenNoviceHelp,
            tr = tr,
        )
    }

    // 4. 已安装时内嵌会话工作区（1:1 对齐 orig_home_scroll.png）
    if (state.installed && !transitioning) {
        NativeSessionsPanel(
            catalog = state.sessions,
            busy = state.busy,
            running = state.running,
            embedded = true,
            tr = tr,
            refresh = vm::sessions,
            onNewSession = { vm.launch(RenderTarget.EMBEDDED) },
            open = vm::openSession,
            delete = vm::deleteSession,
        )
    }
}

@Composable
internal fun Toggle(label: String, checked: Boolean, enabled: Boolean, change: (Boolean) -> Unit) {
    DshToggleRow(title = label, checked = checked, enabled = enabled, showDivider = false, onCheckedChange = change)
}

@Composable
internal fun Choice(label: String, selected: Boolean, enabled: Boolean, action: () -> Unit) {
    val palette = LocalDshPalette.current
    Surface(
        onClick = action,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = if (selected) palette.accentSoft else palette.surfaceSunken,
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.line),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(label, Modifier.weight(1f), color = if (selected) palette.accent else palette.cardInk, fontSize = 13.5.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium)
            if (selected) Icon(DshIcons.Check, null, tint = palette.accent, modifier = Modifier.size(16.dp))
        }
    }
}
