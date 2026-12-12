package io.deepseekharness.mobile.runtime

/**
 * Harness 对话页面的网络访问档位。
 *
 * 页面只从本机回环地址加载。固定来源以外的请求按协议放行，HTTP 与 HTTPS 两档互不包含：
 *
 *  - [APP]：只允许本机 Harness 源与插件市场资源站（默认，等同引入该设置前的行为）；
 *  - [HTTP]：仅额外允许明文 `http`；
 *  - [HTTPS]：仅额外允许加密的 `https`；
 *  - [ALL]：额外允许 `http` 和 `https`，不开放其他协议。
 *
 * 它只影响**页面自己发起**的请求，不改变外部主框架导航的拦截（见
 * `HarnessActivity.RestrictedWebViewClient.shouldOverrideUrlLoading`），也不改变插件市场
 * 那条固定来源的规则。缺键或旧值损坏时按 [APP] 处理：读不出来就放开是最坏的默认值。
 */
enum class PageNetworkAccess(val wireValue: String) {
    APP("app"),
    HTTP("http"),
    HTTPS("https"),
    ALL("all"),
    ;

    companion object {
        fun parse(value: String): PageNetworkAccess? = entries.firstOrNull { it.wireValue == value }

        fun fromStored(value: String?): PageNetworkAccess = value?.let(::parse) ?: APP
    }
}
