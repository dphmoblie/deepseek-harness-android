package io.deepseekharness.mobile.runtime.renderer

import android.webkit.WebView
import io.deepseekharness.mobile.runtime.HarnessAccess
import io.deepseekharness.mobile.runtime.RuntimeFailure

/** 仅应用内渲染器需要 Chromium。外部浏览器和运行时安装、切换、启动都不调用此检查。 */
internal object EmbeddedRenderer {
    // 读取提供程序信息，不创建 WebView。未安装和无法探测在诊断中是两个不同状态。
    fun facts(): Pair<Boolean, String?>? = runCatching {
        val provider = WebView.getCurrentWebViewPackage()
        (provider != null) to provider?.versionName
    }.getOrNull()

    fun unavailableCode(independent: Boolean, provider: Pair<Boolean, String?>?): String? = when {
        provider?.first == false -> "HARNESS_WEBVIEW_UNAVAILABLE"
        // 内置前端有语法降级；未经降级的独立客户端使用 Chromium 94 才支持的静态初始化块。
        independent && (provider?.second?.substringBefore('.')?.toIntOrNull() ?: 0) < 94 -> "HARNESS_WEBVIEW_INCOMPATIBLE"
        else -> null
    }

    fun supports(access: HarnessAccess): Boolean = unavailableCode(access.independentFrontend, facts()) == null

    fun requireSupport(access: HarnessAccess) {
        val code = unavailableCode(access.independentFrontend, facts()) ?: return
        throw RuntimeFailure(code, "应用内浏览器无法显示此版本，请改用外部浏览器")
    }
}

/** 过渡管理入口与主界面隔离。没有可用内核时仍可使用原生设置和外部浏览器。 */
internal object CompatibilityManagement {
    fun open(app: android.content.Context, valid: () -> Boolean) {
        check(io.deepseekharness.mobile.BuildConfig.LEGACY_MANAGEMENT)
        if (EmbeddedRenderer.facts()?.first != true) throw RuntimeFailure("HARNESS_WEBVIEW_UNAVAILABLE", "当前无法打开兼容管理页")
        if (valid()) app.startActivity(android.content.Intent().setClassName(app, "io.deepseekharness.mobile.LegacyManagementActivity")
            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
