package io.deepseekharness.mobile.runtime.renderer

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import io.deepseekharness.mobile.AppAuthenticationState
import io.deepseekharness.mobile.ExternalBrowsers
import io.deepseekharness.mobile.HarnessActivity
import io.deepseekharness.mobile.HarnessOpenRequests
import io.deepseekharness.mobile.HarnessPageUrl
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import io.deepseekharness.mobile.runtime.HarnessAccess
import io.deepseekharness.mobile.runtime.HarnessWebAuth
import io.deepseekharness.mobile.runtime.MobileRuntimeController
import io.deepseekharness.mobile.runtime.RuntimeFailure

internal enum class RenderTarget { EMBEDDED, EXTERNAL }

/** 按用户选择派发。运行时凭据只在本次调用栈中使用，不进入启动器界面或持久化状态。 */
internal class RuntimePageRouter(private val context: Context) {
    private val requests = HarnessOpenRequests(SystemClock::elapsedRealtime)

    fun cancel() = requests.invalidate()

    suspend fun open(controller: MobileRuntimeController, target: RenderTarget, requestedSession: String?,
                     browser: String?, active: () -> Boolean) {
        val sessionId = try { HarnessPageUrl.requireValidSessionId(requestedSession) } catch (_: IllegalArgumentException) {
            throw RuntimeFailure("SESSION_ID_INVALID", "会话标识格式无效")
        }
        if (!active()) cancelled()
        val request = requests.accept()
        val epoch = controller.currentStartEpoch()
        fun valid() = active() && requests.isCurrent(request) && controller.currentStartEpoch() == epoch
        val access = controller.openHarnessAccess()
        if (!valid()) cancelled()
        // 获取凭据和授权在后台做，最终复核与导航在主线程连续完成，不能越过用户返回或停止。
        if (target == RenderTarget.EXTERNAL) {
            val intent = externalIntent(access, browser, sessionId)
            withContext(Dispatchers.Main.immediate) {
                if (!valid() || !controller.canDisplayAssistant(access, epoch) || !requests.commit(request)) cancelled()
                context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        } else {
            EmbeddedRenderer.requireSupport(access)
            val authorization = controller.authorizeHarnessAccess(access) { valid() && requests.commit(request) }
            // 即使所有者正在销毁，也要收回已经登记但未能派发的授权。
            withContext(NonCancellable + Dispatchers.Main.immediate) {
                try {
                    if (!valid() || !controller.canDisplayAssistant(access, epoch)) cancelled()
                    context.startActivity(Intent(context, HarnessActivity::class.java)
                        .putExtra(HarnessActivity.EXTRA_OPENED_AT, request.acceptedAtMillis)
                        .apply {
                            if (sessionId == null) putExtra(HarnessActivity.EXTRA_RESET_TO_HOME, true)
                            else putExtra(HarnessActivity.EXTRA_SESSION_ID, sessionId)
                        }
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                } catch (error: Throwable) {
                    AppAuthenticationState.revokeHarness(authorization)
                    throw error
                }
            }
        }
    }

    private fun externalIntent(access: HarnessAccess, preferred: String?, sessionId: String?): Intent {
        val token = access.browserToken ?: throw RuntimeFailure("HARNESS_BROWSER_HANDOFF_UNAVAILABLE", "浏览器交接不可用")
        val uri = HarnessWebAuth.browserLaunchUrl(access.url, token, sessionId)
            ?: throw RuntimeFailure("HARNESS_BROWSER_HANDOFF_INVALID", "浏览器入口无效")
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uri.toASCIIString())).addCategory(Intent.CATEGORY_BROWSABLE)
        // 指定的包失效时必须重新选择，不能把临时鉴权交给另一个默认处理程序。
        val verified = ExternalBrowsers.select(context, preferred)
            ?: throw RuntimeFailure("EXTERNAL_BROWSER_UNAVAILABLE", "请重新选择浏览器")
        return intent.setPackage(verified.packageName)
    }

    private fun cancelled(): Nothing = throw RuntimeFailure("HARNESS_OPEN_CANCELLED", "打开请求已取消")
}
