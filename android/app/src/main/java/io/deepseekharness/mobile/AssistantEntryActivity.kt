package io.deepseekharness.mobile

import android.app.KeyguardManager
import android.content.Intent
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import io.deepseekharness.mobile.runtime.HarnessAccess
import io.deepseekharness.mobile.runtime.RuntimeHost
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withTimeoutOrNull

/**
 * 系统签名权限保护的单次唤醒。只认标准动作，不查看或转发屏幕上下文、文本、链接和会话参数。
 * 仅复用正在运行的服务，未就绪时和常驻通知共用入口，由用户在启动器决定是否启动。
 */
class AssistantEntryActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        val valid = savedInstanceState == null && intent?.action == Intent.ACTION_ASSIST && intent?.data == null
        setIntent(Intent())
        super.onCreate(savedInstanceState)
        if (!valid || !unlocked()) finish()
    }

    override fun onResume() {
        super.onResume()
        if (isFinishing) return
        lifecycleScope.launch {
            try {
                // 限制透明入口停留时间，避免短暂锁竞争或厂商系统服务异常让用户看不到反馈。
                val result = withTimeoutOrNull(2_000L) {
                    runInterruptible(Dispatchers.IO) { prepare() }
                } ?: Destination.App
                if (isFinishing || isDestroyed || !unlocked() || result == Destination.Ignore) return@launch
                if (result is Destination.Window) {
                    if (!result.current()) return@launch
                    if (runCatching { OverlayBallService.openForAssistant(result.access) }.getOrDefault(false)) return@launch
                }
                // 固定组件重新构造空意图。绝不从导出入口向对话页签发或传递凭据。
                runCatching { startActivity(Intent(this@AssistantEntryActivity, KeepAliveEntryActivity::class.java)) }
            } finally {
                finish()
            }
        }
    }

    override fun onPause() {
        super.onPause()
        // 等待期间用户已离开，不能在下一次解锁或返回桌面时冒出小窗。
        if (!isFinishing) finish()
    }

    private fun unlocked() = runCatching {
        val keyguard = getSystemService(KeyguardManager::class.java)
        !keyguard.isDeviceLocked && !keyguard.isKeyguardLocked && getSystemService(PowerManager::class.java).isInteractive
    }.getOrDefault(false)

    private fun prepare(): Destination {
        // 旧系统和部分定制系统无法读取当前角色，仍只接受清单中签名权限保护的系统请求。
        if (SystemAssistant.status(applicationContext) == SystemAssistant.Status.OTHER) return Destination.Ignore
        val controller = RuntimeHost.controllerOrNull() ?: return Destination.App
        val epoch = controller.currentStartEpoch()
        val access = runCatching {
            if (!controller.store.overlayBallEnabled() || !Settings.canDrawOverlays(this)) return Destination.App
            controller.openHarnessAccess()
        }.getOrNull() ?: return Destination.App
        return Destination.Window(access) { controller.canDisplayAssistant(access, epoch) }
    }

    private sealed interface Destination {
        data object Ignore : Destination
        data object App : Destination
        class Window(val access: HarnessAccess, val current: () -> Boolean) : Destination
    }
}
