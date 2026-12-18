package io.deepseekharness.mobile

import android.webkit.WebView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * 往 Harness 对话页注入异常观测与首次本机连接恢复脚本（纯 ES5，幂等）。
 *
 * 解决的问题：官方前端运行在系统 WebView 里，页面内发生的未捕获 JS 异常、Promise 拒绝、
 * 静态资源加载失败、本机 RPC/API 返回 4xx/5xx 或 WebSocket 异常断开，此前不会进入任何应用日志。
 *
 * 隐私与安全边界：
 * - 不注册任何 `@JavascriptInterface`，只通过标准 `console.error('[dsh-webview-diag] ...')`
 *   输出，由宿主 [HarnessActivity] 的 `WebChromeClient.onConsoleMessage` 接管与脱敏；
 * - 绝不读取请求体、响应体、请求头、Cookie、URL 查询参数或用户输入内容，仅记录路径桶、状态码与错误类名；
 * - 自带窗口限流（每 10 秒最多上报 24 条），防止异常风暴拖慢页面。
 */
internal object HarnessDiagnostics {
    const val SCRIPT: String = """(function () {
  if (typeof window === 'undefined' || window.__DSH_DIAG_INSTALLED__) return;
  window.__DSH_DIAG_INSTALLED__ = true;
  var winStart = Date.now();
  var sentCount = 0;
  function allowEmit() {
    var now = Date.now();
    if (now - winStart > 10000) { winStart = now; sentCount = 0; }
    if (sentCount >= 24) return false;
    sentCount += 1;
    return true;
  }
  function safePath(raw) {
    if (!raw || typeof raw !== 'string') return '';
    try {
      var u = new URL(raw, window.location.origin);
      var p = u.pathname || '/';
      return p.length > 64 ? p.slice(0, 64) : p;
    } catch (e) {
      return '';
    }
  }
  function safeMsg(raw) {
    if (raw == null) return '';
    var text = '';
    if (typeof raw === 'string') text = raw;
    else if (typeof raw === 'object') {
      var n = typeof raw.name === 'string' ? raw.name : '';
      var m = typeof raw.message === 'string' ? raw.message : '';
      text = n && m ? (n + ': ' + m) : (m || n || '');
    } else {
      text = String(raw);
    }
    text = text.replace(/[\r\n\t]+/g, ' ').trim();
    return text.length > 160 ? text.slice(0, 160) : text;
  }
  function emit(kind, code, status, path, msg) {
    if (!allowEmit()) return;
    try {
      var payload = { kind: kind };
      if (code) payload.code = code;
      if (typeof status === 'number' && isFinite(status)) payload.status = status;
      if (path) payload.path = path;
      if (msg) payload.msg = msg;
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[dsh-webview-diag] ' + JSON.stringify(payload));
      }
    } catch (e) { }
  }
  window.addEventListener('error', function (event) {
    try {
      if (event && event.target && event.target !== window && event.target.tagName) {
        var tag = String(event.target.tagName).toLowerCase();
        var src = event.target.src || event.target.href || '';
        emit('resource_error', 'WEBVIEW_RESOURCE_ERROR', 0, safePath(src), tag + ' load failed');
        return;
      }
      var err = event && event.error;
      var message = safeMsg(err || (event && event.message));
      var loc = event && event.filename ? (safePath(event.filename) + ':' + (event.lineno || 0)) : '';
      emit('js_error', 'WEBVIEW_JS_ERROR', 0, loc, message);
    } catch (e) { }
  }, true);
  window.addEventListener('unhandledrejection', function (event) {
    try {
      var reason = event ? event.reason : '';
      emit('unhandled_rejection', 'WEBVIEW_UNHANDLED_REJECTION', 0, '', safeMsg(reason));
    } catch (e) { }
  });
  if (typeof window.fetch === 'function') {
    var nativeFetch = window.fetch;
    window.fetch = function (input, init) {
      var reqUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
      var path = safePath(reqUrl);
      var promise;
      try {
        promise = nativeFetch.apply(this, arguments);
      } catch (syncErr) {
        emit('fetch_error', 'WEBVIEW_FETCH_ERROR', 0, path, safeMsg(syncErr));
        throw syncErr;
      }
      if (promise && typeof promise.then === 'function') {
        promise.then(
          function (res) {
            if (res && typeof res.status === 'number' && res.status >= 400) {
              emit('http_error', 'WEBVIEW_HTTP_' + res.status, res.status, path, 'HTTP ' + res.status);
            }
          },
          function (err) {
            if (err && err.name === 'AbortError') return;
            emit('fetch_error', 'WEBVIEW_FETCH_ERROR', 0, path, safeMsg(err));
          }
        );
      }
      return promise;
    };
  }
  if (typeof window.WebSocket === 'function') {
    var NativeWS = window.WebSocket;
    // 首次本机握手停滞时，让官方客户端提前进入原有重连流程。
    // 握手成功不等于收到就绪帧。收到任意首帧即撤销，不检查帧内容，也不干预后续连接。
    var firstMux = true;
    function watchInitialHandshake(ws) {
      if (!firstMux || window.top !== window || location.protocol !== 'http:' ||
          location.hostname !== '127.0.0.1' || document.visibilityState !== 'visible') return;
      if (ws.url !== 'ws://' + location.host + '/api/remote.mux') return;
      firstMux = false;
      var timer = setTimeout(function () {
        cancel();
        if (document.visibilityState === 'visible' &&
            (ws.readyState === NativeWS.CONNECTING || ws.readyState === NativeWS.OPEN)) {
          var wasOpen = ws.readyState === NativeWS.OPEN;
          try {
            ws.close();
            // 已打开的坏连接可能一直等不到对端的关闭帧。只向这条正在关闭的连接报告一次
            // 首帧超时，让官方传输层立刻清理在途请求并重试；不伪造成功、消息或关闭帧。
            if (wasOpen && ws.readyState === NativeWS.CLOSING) {
              ws.dispatchEvent(new Event('error'));
            }
          } catch (e) { }
        }
      }, 3500);
      function cancel() {
        clearTimeout(timer);
        ws.removeEventListener('message', cancel);
        document.removeEventListener('visibilitychange', cancel);
        ws.removeEventListener('close', cancel);
        window.removeEventListener('pagehide', cancel);
      }
      ws.addEventListener('message', cancel);
      document.addEventListener('visibilitychange', cancel);
      ws.addEventListener('close', cancel);
      window.addEventListener('pagehide', cancel);
    }
    function PatchedWS(url, protocols) {
      var ws = arguments.length > 1 ? new NativeWS(url, protocols) : new NativeWS(url);
      var path = safePath(typeof url === 'string' ? url : String(url));
      watchInitialHandshake(ws);
      ws.addEventListener('error', function () {
        emit('ws_error', 'WEBVIEW_WS_ERROR', 0, path, 'WebSocket connection error');
      });
      ws.addEventListener('close', function (ev) {
        if (ev && ev.code && ev.code !== 1000 && ev.code !== 1001) {
          emit('ws_close', 'WEBVIEW_WS_CLOSED', ev.code, path, 'WebSocket closed code=' + ev.code);
        }
      });
      return ws;
    }
    PatchedWS.prototype = NativeWS.prototype;
    PatchedWS.CONNECTING = NativeWS.CONNECTING;
    PatchedWS.OPEN = NativeWS.OPEN;
    PatchedWS.CLOSING = NativeWS.CLOSING;
    PatchedWS.CLOSED = NativeWS.CLOSED;
    try { window.WebSocket = PatchedWS; } catch (e) { }
  }
})();"""

    fun installDocumentStart(webView: WebView, originRule: String) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
        try {
            WebViewCompat.addDocumentStartJavaScript(webView, SCRIPT, setOf(originRule))
        } catch (_: Exception) {
            // 回退到 onPageFinished 注入，不中断页面加载。
        }
    }

    fun apply(webView: WebView) {
        webView.post {
            try {
                webView.evaluateJavascript(SCRIPT, null)
            } catch (_: Exception) {
                // 页面销毁中跳过。
            }
        }
    }
}
