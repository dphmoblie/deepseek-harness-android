package io.deepseekharness.mobile

import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebViewClient
import io.deepseekharness.mobile.accessibility.AccessibilityAutomationPolicy
import io.deepseekharness.mobile.runtime.RuntimeStore
import io.deepseekharness.mobile.runtime.diagnostics.ClientIncidentLog
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticLevel
import java.util.concurrent.ForkJoinPool

/** 未迁移的高级管理页。不是桌面入口；用户主动进入并通过原生门禁后才允许加载桥。 */
class LegacyManagementActivity : BridgeActivity(), CompatibilitySettingsHost {
    @Volatile override var highRiskSettingsVisible = true
        private set

    override fun load() {
        if (io.deepseekharness.mobile.launcher.LauncherConsent.approvedVersion(this) == null) {
            finish()
            return
        }
        super.load()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(MobileRuntimePlugin::class.java)
        super.onCreate(savedInstanceState)
        bridge?.let { shellBridge ->
            val localUrl = shellBridge.localUrl
            // 外壳的 pushState 和前进/后退共用地址片段，滚动时也能识别当前页。
            shellBridge.setWebViewClient(object : BridgeWebViewClient(shellBridge) {
                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    super.doUpdateVisitedHistory(view, url, isReload)
                    highRiskSettingsVisible = AccessibilityAutomationPolicy.isHighRiskSettingsAddress(url, localUrl)
                }

                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                    super.onReceivedError(view, request, error)
                    val mainFrame = request?.isForMainFrame == true
                    val errCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error?.errorCode else null
                    val desc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error?.description?.toString() else null
                    val path = request?.url?.path?.take(64).orEmpty()
                    recordShellWebViewError(
                        level = if (mainFrame) DiagnosticLevel.ERROR else DiagnosticLevel.WARN,
                        code = if (mainFrame) "SHELL_LOAD_FAILED" else "SHELL_RESOURCE_FAILED",
                        reason = if (mainFrame) "main_load_error" else "sub_load_error",
                        status = errCode?.let { kotlin.math.abs(it) },
                        detail = listOf(path, desc.orEmpty()).filter { it.isNotEmpty() }.joinToString(" - "),
                    )
                }

                override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                    super.onReceivedHttpError(view, request, errorResponse)
                    val statusCode = errorResponse?.statusCode ?: return
                    if (statusCode < 400) return
                    val path = request?.url?.path?.take(64).orEmpty()
                    recordShellWebViewError(
                        level = if (statusCode >= 500) DiagnosticLevel.ERROR else DiagnosticLevel.WARN,
                        code = "SHELL_HTTP_$statusCode",
                        reason = if (request?.isForMainFrame == true) "main_http_error" else "sub_http_error",
                        status = statusCode,
                        detail = "HTTP $statusCode $path",
                    )
                }

                override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                    val crashed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) detail?.didCrash() == true else true
                    recordShellWebViewError(
                        level = DiagnosticLevel.ERROR,
                        code = "SHELL_RENDERER_GONE",
                        reason = if (crashed) "did_crash" else "killed_by_system",
                        status = null,
                        detail = if (crashed) "Shell WebView renderer crashed" else "Shell WebView renderer killed by system",
                    )
                    return super.onRenderProcessGone(view, detail)
                }
            })
            highRiskSettingsVisible = AccessibilityAutomationPolicy.isHighRiskSettingsAddress(shellBridge.webView.url, localUrl)
        }
        AppOrientationPreference.apply(this)
        AppWindowInsets.apply(this)
        applySystemFontScale()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val webView = bridge?.webView
                if (webView != null && webView.canGoBack()) {
                    webView.goBack()
                    return
                }
                // 页面历史见底后返回原生启动器，运行时仍由同一宿主持有。
                finish()
            }
        })

        /*
         * 外壳壁纸可能是视频：WebView 默认 `mediaPlaybackRequiresUserGesture = true`。
         * 用户刚选完壁纸时那次手势还能放行播放，但冷启动后没有任何用户手势，
         * AppBackground 里的 muted autoplay 会被拦下，壁纸就只剩一层底色。
         * 外壳只加载本仓库打包的本地页面，这里放开自动播放不会引入外部内容。
         */
        bridge?.webView?.settings?.mediaPlaybackRequiresUserGesture = false
    }

    override fun onStart() {
        super.onStart()
        AppForeground.onActivityStarted()
        io.deepseekharness.mobile.runtime.TaskNotification.clear(this)
    }

    override fun onStop() {
        AppForeground.onActivityStopped()
        io.deepseekharness.mobile.runtime.TaskNotification.refreshTaskStatus(this)
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        AppForeground.onActivityResumed(this)
        AppOrientationPreference.apply(this)
        NavigationBarPreference.apply(this)
        // 主题可能刚在 Web 侧被改过，系统深色模式也可能在后台切换过；每次回到前台重算一次状态栏，
        // 比在每条改动路径上分别通知可靠。
        AppThemePreference.applySafely(this)
        // 用户已经回到应用，界面本身就会显示运行时状态：任务通知在这里没有存在价值（登记册 §5.5）。
        io.deepseekharness.mobile.runtime.TaskNotification.clear(this)
        // 若有等待应用内确认的高危/极危 Root 命令，用户回到应用时立即打开警告确认页。
        io.deepseekharness.mobile.shizuku.RootApprovalCoordinator.presentIfPending(this)
    }

    override fun onPause() {
        AppForeground.onActivityPaused(this)
        super.onPause()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // `uiMode` 在 configChanges 列表里，系统切换深色**不会重建本 Activity**，
        // 所以这里必须自己重算：否则「跟随系统」时状态栏会一直停在旧配色。
        AppThemePreference.applySafely(this)
    }

    /**
     * 管理界面的字号跟随系统字号（登记册 5.6-I）。
     *
     * 外壳的 CSS 已经把字号全部 rem 化、根字号也不写死，但 **WebView 不会因为系统字号变大
     * 就改变 rem 基准**——只有 `WebSettings.textZoom` 能带上这件事。不接这一步，
     * 用户在系统设置里把字体调到最大，应用内文字仍然纹丝不动。
     *
     * 时机：`fontScale` **不在** `configChanges` 列表里（见 AndroidManifest 的 LegacyManagementActivity），
     * 所以系统改字号会重建 Activity，在 `onCreate` 里读一次就够；不需要额外监听。
     * `bridge` 在 `super.onCreate` 之后才可用，因此调用点放在那之后。
     */
    private fun applySystemFontScale() {
        val settings = bridge?.webView?.settings ?: return
        settings.textZoom = AppTextScale.percentOf(resources.configuration.fontScale)
    }

    private fun recordShellWebViewError(
        level: DiagnosticLevel,
        code: String,
        reason: String,
        status: Int?,
        detail: String?,
    ) {
        val app = applicationContext
        ForkJoinPool.commonPool().execute {
            runCatching {
                val store = RuntimeStore(app)
                val fields = buildMap {
                    put("component", "shell_webview")
                    put("reason", reason)
                    put("code", code)
                    if (status != null && status > 0) put("status", status.toString())
                }
                store.diagnostics.record(level, DiagnosticEvent.WEBVIEW_ERROR, fields)
                if (store.diagnostics.enabled()) {
                    ClientIncidentLog(app).record(
                        level = level,
                        source = "webview",
                        code = code,
                        component = "shell_webview",
                        action = reason,
                        status = status,
                        detail = detail,
                    )
                }
            }
        }
    }

}
