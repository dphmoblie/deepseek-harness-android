package io.deepseekharness.mobile

import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import io.deepseekharness.mobile.runtime.renderer.EmbeddedRenderer
import java.io.ByteArrayInputStream

/**
 * 原生 Compose 启动器专用的 Chromium WebView 轻量预热器。
 *
 * 背景：切到纯 Kotlin Compose 启动器后，应用启动时不再装载任何 WebView；若等到 `startHarness`
 * 完成后在 `HarnessActivity.onCreate` 首次创建 WebView，会在主线程同步支付 400~900ms 的
 * Chromium 提供程序加载、CookieManager 初始化与 `sandboxed_process0` 渲染子进程冷启开销。
 *
 * 策略：
 * - 无可用 WebView（例如系统禁用 WebView）时严格空操作，绝不触发异常或阻塞原生启动器；
 * - 用户点击「打开对话」时立即与 `startHarness` 并行预热，首页已安装空闲态也可经 IdleHandler 预热；
 * - 持有一块 0x0 离屏 `about:blank` 预热视图维持渲染子进程存活，待 `HarnessActivity` 创建真实
 *   `WebView` 后立即销毁预热视图（渲染进程引用计数 1→2→1 不断裂），系统内存紧张或切后台时立即释放。
 */
internal object HarnessWebViewWarmup {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val lock = Any()
    private var warmupView: WebView? = null
    private var activeHarnessViews = 0
    private var warmRequested = false
    private var idleScheduled = false
    private var trimCallbackRegistered = false
    private var generation = 0L

    /** 立即触发预热（可在任意线程调用，实际初始化异步投递到主线程执行，不阻塞点击事件）。 */
    fun warmUp(context: Context) {
        if (EmbeddedRenderer.facts()?.first != true) return
        val app = context.applicationContext
        val token = synchronized(lock) {
            if (activeHarnessViews > 0 || warmupView != null || warmRequested) return
            warmRequested = true
            generation
        }
        mainHandler.post { performWarmUpOnMain(app, token) }
    }

    /** 首页首帧空闲后触发低优先级预热，不抢占首帧绘制与过渡动画。 */
    fun warmUpOnIdle(context: Context) {
        if (EmbeddedRenderer.facts()?.first != true) return
        val app = context.applicationContext
        val token = synchronized(lock) {
            if (activeHarnessViews > 0 || warmupView != null || warmRequested || idleScheduled) return
            idleScheduled = true
            generation
        }
        mainHandler.post {
            Looper.myQueue().addIdleHandler {
                val valid = synchronized(lock) {
                    idleScheduled = false
                    generation == token
                }
                if (valid && AppForeground.isForeground()) warmUp(app)
                false
            }
        }
    }

    /** `HarnessActivity` 真实 WebView 创建后调用：接棒渲染进程并立即释放预热视图。 */
    fun onHarnessWebViewAttached() {
        val toDestroy: WebView?
        synchronized(lock) {
            activeHarnessViews++
            generation++
            warmRequested = false
            toDestroy = warmupView
            warmupView = null
        }
        destroySafely(toDestroy)
    }

    /** `HarnessActivity` 销毁真实 WebView 时调用。 */
    fun onHarnessWebViewDetached() {
        synchronized(lock) {
            activeHarnessViews = (activeHarnessViews - 1).coerceAtLeast(0)
        }
    }

    /** 主动释放预热视图（例如后台内存回收）。 */
    fun release() {
        val toDestroy: WebView?
        synchronized(lock) {
            generation++
            warmRequested = false
            toDestroy = warmupView
            warmupView = null
        }
        destroySafely(toDestroy)
    }

    private fun performWarmUpOnMain(app: Context, token: Long) {
        val shouldCreate = synchronized(lock) {
            if (!warmRequested || generation != token || activeHarnessViews > 0 || warmupView != null) {
                if (generation == token) warmRequested = false
                false
            } else {
                true
            }
        }
        if (!shouldCreate) return
        if (EmbeddedRenderer.facts()?.first != true) {
            synchronized(lock) { if (generation == token) warmRequested = false }
            return
        }
        runCatching {
            CookieManager.getInstance().setAcceptCookie(true)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                WebView.startSafeBrowsing(app, null)
            }
            val view = WebView(app).apply {
                settings.apply {
                    javaScriptEnabled = false
                    domStorageEnabled = false
                    allowFileAccess = false
                    allowContentAccess = false
                    mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    javaScriptCanOpenWindowsAutomatically = false
                    safeBrowsingEnabled = true
                }
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean =
                        request?.url?.toString() != "about:blank"

                    override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? =
                        if (request?.url?.toString() == "about:blank") null
                        else WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))

                    override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                        synchronized(lock) {
                            if (warmupView === view) warmupView = null
                        }
                        destroySafely(view)
                        return true
                    }
                }
                loadUrl("about:blank")
            }
            val keep = synchronized(lock) {
                if (generation == token) warmRequested = false
                if (generation == token && activeHarnessViews == 0 && warmupView == null) {
                    warmupView = view
                    registerTrimCallbackLocked(app)
                    true
                } else {
                    false
                }
            }
            if (!keep) destroySafely(view)
        }.onFailure {
            synchronized(lock) { if (generation == token) warmRequested = false }
        }
    }

    private fun registerTrimCallbackLocked(app: Context) {
        if (trimCallbackRegistered) return
        trimCallbackRegistered = true
        app.registerComponentCallbacks(object : ComponentCallbacks2 {
            override fun onTrimMemory(level: Int) {
                if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN ||
                    level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL
                ) release()
            }

            override fun onConfigurationChanged(newConfig: Configuration) = Unit
            @Deprecated("Deprecated in Java")
            override fun onLowMemory() = release()
        })
    }

    private fun destroySafely(view: WebView?) {
        if (view == null) return
        val destroy = Runnable {
            runCatching {
                view.stopLoading()
                view.destroy()
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) destroy.run()
        else mainHandler.post(destroy)
    }
}
