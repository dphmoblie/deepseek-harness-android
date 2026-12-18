package io.deepseekharness.mobile

import android.os.SystemClock
import android.webkit.WebView

/** 只检查编辑能力与命中区域，不取文本，不改焦点，不解锁等待用户选择工作区或模型的输入框。 */
internal object HarnessInputReadiness {
    const val SCRIPT = """(function () {
  if (document.visibilityState !== 'visible') return false;
  var nodes = document.querySelectorAll('[data-phase] [data-composer-input], [data-phase] textarea');
  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i];
    if (n.disabled || n.readOnly || n.matches(':disabled') || n.closest('[inert], [aria-disabled="true"]')) continue;
    if (n.tagName !== 'TEXTAREA' && !n.isContentEditable) continue;
    var box = n.getBoundingClientRect();
    if (box.width < 16 || box.height < 5) continue;
    var style = getComputedStyle(n);
    if (style.visibility !== 'visible' || style.opacity === '0') continue;
    var target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (target && n.contains(target)) return true;
  }
  return false;
})()"""

    /** 从同一次打开接单计时。只观测首份文档，超过上限不将缺模型、无工作区等情况误判为启动失败。 */
    fun observe(view: WebView, openedAt: Long, isCurrent: () -> Boolean, record: (String, Long) -> Unit) {
        val started = SystemClock.elapsedRealtime()
        var candidate = false
        fun probe() {
            if (!isCurrent() || !view.isAttachedToWindow) return
            try {
                view.evaluateJavascript(SCRIPT) { result ->
                    if (!isCurrent() || !view.isAttachedToWindow) return@evaluateJavascript
                    val now = SystemClock.elapsedRealtime()
                    val sinceCommit = now - started
                    // 会话恢复时编辑器可能短暂挂载后又锁定。至少跨一帧复核，不把占位态记成就绪。
                    when {
                        result == "true" && candidate -> record("input_ready", now - openedAt)
                        sinceCommit >= 25_000 -> record("input_unavailable", now - openedAt)
                        else -> {
                            candidate = result == "true"
                            if (candidate) view.postOnAnimation(::probe)
                            else view.postDelayed(::probe, if (sinceCommit < 1500) 100L else 500L)
                        }
                    }
                }
            } catch (_: RuntimeException) {
                // 内核销毁、渲染进程退出时停止采样，不能因此影响正常对话。
            }
        }
        view.postDelayed(::probe, 100L)
    }
}
