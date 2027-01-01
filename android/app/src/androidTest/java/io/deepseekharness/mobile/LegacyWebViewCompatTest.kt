package io.deepseekharness.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.view.View
import android.view.ViewGroup
import io.deepseekharness.mobile.launcher.LauncherConsent
import io.deepseekharness.mobile.launcher.LauncherText
import org.junit.Assume.assumeTrue
import android.os.Build
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.webkit.WebViewAssetLoader
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * 在系统 WebView 里检查应用外壳和内置对话页的启动。
 *
 * 为什么必须上设备：`scripts/webview-compat-scan.mjs` 只能静态数调用点，`node:vm` 里的假内核
 * 只能证明补丁语义。产品上真正发生的故障是「安卓 10 出厂 WebView（Chromium 74）把
 * `?.` 当 SyntaxError」和「点开面板报 `X is not a function`」——只有真的把产物塞进系统 WebView
 * 才看得见。CI 里这个用例挂在 API 26、27、29 模拟器上（见 `.github/workflows/android-build.yml`
 * 的 `webview-android10` 作业，默认只在 workflow_dispatch 里跑）。
 *
 * 断言三件事：
 * 1. 页面**没有**解析期/API 缺失类错误（`SyntaxError`、`is not a function`、`is not defined`）；
 * 2. `#root` 真的被渲染出来（产物确实执行了，而不是白屏停在空壳）；
 * 3. 注入脚本补的那些 API 在页面里都是函数（缺哪个，失败信息里直接点名）。
 *
 * 明确不管的错误：没有 dsh 后端时前端必然报网络/鉴权失败（`Failed to fetch`、401/500），
 * 那是用例环境造成的，不是兼容性问题，不能算失败。
 */
@RunWith(AndroidJUnit4::class)
class LegacyWebViewCompatTest {
    @Test
    fun shellRendersAndCanCallNativeBridge() {
        assumeTrue("纯原生构建没有兼容管理页", BuildConfig.LEGACY_MANAGEMENT)
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val language = ctx.getSharedPreferences("app_language", 0)
        val consent = ctx.getSharedPreferences("native_launcher", 0)
        val previousLanguage = language.all["language"] as? String
        val version = consent.all["terms_version"] as? Int
        val intro = consent.all["intro_v1"] as? Boolean
        try {
            // 只在仪器测试中设置同版本记录，生产环境的原生门禁不能被启动参数绕过。
            assertTrue(AppLanguage.save(ctx, "zh-CN"))
            LauncherConsent.accept(ctx, LauncherText.requiredVersion(ctx))
            LauncherConsent.finishIntro(ctx)
            val intent = Intent().setClassName(ctx, "io.deepseekharness.mobile.LegacyManagementActivity")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            verifyManagement(intent)
        } finally {
            language.edit().putString("language", previousLanguage).commit()
            consent.edit().apply {
                if (version != null) putInt("terms_version", version) else remove("terms_version")
                if (intro != null) putBoolean("intro_v1", intro) else remove("intro_v1")
            }.commit()
        }
    }

    private fun browser(view: View): WebView? {
        if (view is WebView) return view
        if (view is ViewGroup) for (index in 0 until view.childCount) browser(view.getChildAt(index))?.let { return it }
        return null
    }

    private fun verifyManagement(intent: Intent) {
        ActivityScenario.launch<Activity>(intent).use { scenario ->
            val view = AtomicReference<WebView?>()
            scenario.onActivity { activity -> view.set(browser(activity.window.decorView)) }
            assertTrue("应用外壳未渲染", waitForRootChildren(view.get()) > 0)

            val bridgeReady = evaluate(view.get()) {
                """
                (function () {
                    var root = document.documentElement;
                    var runtime = window.Capacitor && window.Capacitor.Plugins.MobileRuntime;
                    if (!runtime || typeof runtime.getAppLanguage !== 'function') return false;
                    runtime.getAppLanguage().then(function (result) {
                        root.setAttribute('data-bridge-check', typeof result.configured === 'boolean' ? 'ok' : 'invalid');
                    }, function () { root.setAttribute('data-bridge-check', 'failed'); });
                    return true;
                })()
                """
            }
            assertEquals("应用外壳未注册语言接口", "true", bridgeReady)

            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
            var result = ""
            while (System.nanoTime() < deadline) {
                result = evaluate(view.get()) {
                    "document.documentElement.getAttribute('data-bridge-check')"
                }
                if (result != "null") break
                Thread.sleep(100)
            }
            assertEquals("语言接口未返回有效结果", "ok", result)
        }
    }

    @Test
    fun harnessBundleBootsInSystemWebViewWithoutMissingFunctions() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val fixtureContext = instrumentation.context
        assertTrue(
            "androidTest 资源缺少 harness/index.html（先构建 harness-web/dist）",
            fixtureContext.assets.list("harness").orEmpty().contains("index.html"),
        )

        val origin = "https://appassets.androidplatform.net"
        val fixture = WebViewAssetLoader.AssetsPathHandler(fixtureContext)
        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/") { path -> fixture.handle("harness/$path") }
            .build()
        val console = Collections.synchronizedList(mutableListOf<String>())
        val finished = CountDownLatch(1)
        val webView = AtomicReference<WebView?>()

        instrumentation.runOnMainSync {
            val view = WebView(context)
            view.settings.javaScriptEnabled = true
            view.settings.domStorageEnabled = true
            view.settings.databaseEnabled = true
            view.webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                    console.add("${message.messageLevel()}: ${message.message()}")
                    return true
                }
            }
            view.webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest,
                ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

                override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) = Unit

                override fun onPageFinished(view: WebView, url: String?) {
                    finished.countDown()
                }
            }
            // 与 HarnessActivity 一样，支持 document-start 的内核先执行原生注入；
            // Android 10 出厂 WebView 在首屏使用前端入口自带的脚本。
            HarnessPolyfill.installDocumentStart(view, origin)
            webView.set(view)
            view.loadUrl("$origin/index.html")
        }

        try {
            assertTrue("页面 20 秒内没有加载完成", finished.await(20, TimeUnit.SECONDS))
            val userAgent = evaluate(webView.get()) { "navigator.userAgent" }
            val rootChildren = waitForRootChildren(webView.get())
            val probes = evaluate(webView.get()) {
                """
                (function () {
                   var names = ['Object.hasOwn', 'Array.prototype.at', 'String.prototype.replaceAll',
                     'Element.prototype.replaceChildren',
                    'Promise.allSettled', 'AbortSignal.any', 'AbortSignal.timeout',
                    'Promise.withResolvers', 'URL.canParse', 'structuredClone'];
                  var missing = [];
                  for (var i = 0; i < names.length; i += 1) {
                    var path = names[i].split('.');
                    var target = window;
                    for (var j = 0; j < path.length - 1; j += 1) { target = target[path[j]]; }
                    if (!target || typeof target[path[path.length - 1]] !== 'function') { missing.push(names[i]); }
                  }
                  if (typeof window.structuredClone === 'function') {
                    var ops = [{ op: 'set', path: ['welcomeNoticeVersion'], value: 'v1' }];
                    var saved = window.structuredClone(ops);
                    ops[0].path[0] = 'changed';
                    if (saved[0].path[0] !== 'welcomeNoticeVersion') missing.push('structuredClone.path');
                  }
                  return missing.join(',');
                })()
                """
            }
            // 模块能力和布局能力分别检测。旧系统必须拿到有效样式，新系统保留原布局。
            val layout = evaluate(webView.get()) {
                """
                (function () {
                  var nativeLayout = false;
                  try { nativeLayout = CSS.supports('selector(:has(> *))'); } catch (error) {}
                  var root = document.documentElement;
                  if (nativeLayout) return !root.hasAttribute('data-dsh-legacy-layout');
                  var styles = document.querySelectorAll('style#dsh-legacy-layout');
                  return root.hasAttribute('data-dsh-legacy-layout') && styles.length === 1 &&
                    !!styles[0].sheet && styles[0].sheet.cssRules.length > 0;
                })()
                """
            }
            val failures = console.filter { line ->
                val text = line.lowercase()
                text.contains("syntaxerror") ||
                    text.contains("is not a function") ||
                    text.contains("is not defined")
            }
            val message = buildString {
                append("UA: ").append(userAgent).append('\n')
                append("SDK: ").append(Build.VERSION.SDK_INT).append('\n')
                append("#root 子节点: ").append(rootChildren).append('\n')
                append("缺失 API: ").append(probes.ifEmpty { "无" }).append('\n')
                append("控制台: ").append(console.joinToString(" | "))
            }
            assertEquals("页面缺少注入脚本承诺的 API：$probes\n$message", "", probes)
            assertEquals("控制台出现兼容类错误：$failures\n$message", emptyList<String>(), failures)
            assertEquals("手机布局补丁与内核能力不匹配\n$message", "true", layout)
            assertTrue("#root 没有被渲染（产物没执行或白屏）\n$message", rootChildren > 0)
        } finally {
            instrumentation.runOnMainSync {
                webView.get()?.destroy()
            }
        }
    }

    /** 轮询 `#root` 的子节点数；白屏时返回 0，不抛异常。 */
    private fun waitForRootChildren(webView: WebView?): Int {
        val deadline = System.nanoTime() + 20_000_000_000L
        var observed = 0
        while (System.nanoTime() < deadline) {
            observed = evaluate(webView) {
                "(document.getElementById('root') ? document.getElementById('root').childElementCount : 0)"
            }.toIntOrNull() ?: 0
            if (observed > 0) return observed
            Thread.sleep(100)
        }
        return observed
    }

    /** 在主线程上 `evaluateJavascript` 并把结果（JSON 字符串）解码成纯文本。 */
    private fun evaluate(webView: WebView?, script: () -> String): String {
        val view = webView ?: return ""
        val result = AtomicReference("")
        val latch = CountDownLatch(1)
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.runOnMainSync {
            view.evaluateJavascript(script()) { value ->
                result.set(value ?: "")
                latch.countDown()
            }
        }
        if (!latch.await(5, TimeUnit.SECONDS)) return ""
        return result.get().trim().removeSurrounding("\"").replace("\\u003c", "<")
    }
}
