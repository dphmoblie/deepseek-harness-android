package io.deepseekharness.mobile.launcher

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import io.deepseekharness.mobile.*
import io.deepseekharness.mobile.overlay.OverlayBallPolicy
import io.deepseekharness.mobile.runtime.*
import io.deepseekharness.mobile.runtime.audit.AuditEvent
import io.deepseekharness.mobile.runtime.audit.AuditResult
import io.deepseekharness.mobile.runtime.audit.PrivateAuditLog
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticLevel
import io.deepseekharness.mobile.runtime.renderer.RenderTarget
import io.deepseekharness.mobile.runtime.renderer.RuntimePageRouter
import java.util.concurrent.atomic.AtomicLong

/** 原生启动入口只持有进程宿主的租约。配置变化不重建服务；不把临时访问凭据放进界面状态。 */
internal class LauncherRuntime(private val app: Context, val controller: MobileRuntimeController) {
    val files = LauncherFiles(app, controller)
    val store get() = controller.store
    private val audit = PrivateAuditLog(app)
    private val pages = RuntimePageRouter(app)
    private val generation = AtomicLong()
    val epoch: Long get() = generation.get()

    fun <T> audited(event: AuditEvent, action: () -> T): T {
        audit.record(event, AuditResult.STARTED)
        return try {
            action().also { audit.record(event, AuditResult.SUCCEEDED) }
        } catch (error: Exception) {
            audit.record(event, AuditResult.FAILED, (error as? RuntimeFailure)?.code)
            throw error
        }
    }

    fun cancelPage() = pages.cancel()
    fun cancelStart() {
        pages.cancel()
        generation.incrementAndGet()
        controller.requestStartCancellation()
    }

    fun stop() = audited(AuditEvent.RUNTIME_STOP) {
        RuntimeHost.cancelDeviceCommands()
        controller.stopRuntime().also {
            auxiliary("KEEP_ALIVE_SYNC_FAILED") { HarnessKeepAliveService.stop(app) }
            store.diagnostics.record(DiagnosticLevel.INFO, DiagnosticEvent.HARNESS_STOP,
                mapOf("result" to "ok", "phase" to it.phase.wireValue))
        }
    }

    fun start(expected: Long, startedAt: Long, syncAfterStart: Boolean = true): RuntimeStateSnapshot {
        val startEpoch = controller.currentStartEpoch()
        val elapsed = { SystemClock.elapsedRealtime() - startedAt }
        val timings = HarnessStartTimings(elapsed)
        return audited(AuditEvent.RUNTIME_START) {
            try {
                if (epoch != expected) throw RuntimeFailure(RuntimeSupervisor.START_CANCELLED_CODE, "启动已取消")
                controller.requireStartOperationIdle()
                RuntimeHost.ensureDeviceBridge(controller)
                val next = controller.startHarness(startEpoch, AppLanguage.current(app), timings)
                if (next.phase != RuntimePhase.RUNNING) throw RuntimeFailure("HARNESS_NOT_READY", "服务尚未就绪")
                store.diagnostics.record(DiagnosticLevel.INFO, DiagnosticEvent.HARNESS_START, mapOf(
                    "result" to "ok", "phase" to next.phase.wireValue, "elapsed_ms" to elapsed().toString(),
                ) + timings.fields)
                if (syncAfterStart) syncServices()
                next
            } catch (error: Exception) {
                store.diagnostics.record(DiagnosticLevel.ERROR, DiagnosticEvent.HARNESS_START, mapOf(
                    "result" to "failed", "code" to ((error as? RuntimeFailure)?.code ?: "HARNESS_START_FAILED"),
                    "elapsed_ms" to elapsed().toString(),
                ) + timings.fields)
                throw error
            }
        }
    }

    suspend fun open(target: RenderTarget, sessionId: String?, browser: String?, active: () -> Boolean) =
        pages.open(controller, target, sessionId, browser, active)

    // 附属服务失败不等于本机服务启动失败。分别记录，避免一条启动同时报告成功和失败。
    private fun auxiliary(code: String, action: () -> Unit) {
        try { action() } catch (_: Exception) {
            runCatching { store.diagnostics.record(DiagnosticLevel.WARN, DiagnosticEvent.KEEP_ALIVE,
                mapOf("result" to "failed", "code" to code)) }
        }
    }

    fun syncServices() {
        auxiliary("KEEP_ALIVE_SYNC_FAILED") {
            val running = controller.state().phase == RuntimePhase.RUNNING
            val keep = store.keepRuntimeInBackground() || (running && RuntimeHost.companionClient(controller).gateway.keepAlive())
            if (HarnessKeepAlivePolicy.shouldRunService(keep, running)) HarnessKeepAliveService.start(app)
            else HarnessKeepAliveService.stop(app)
        }
        auxiliary("OVERLAY_SYNC_FAILED") {
            if (OverlayBallPolicy.shouldShowBall(store.overlayBallEnabled(), Settings.canDrawOverlays(app))) OverlayBallService.start(app)
            else OverlayBallService.stop(app)
        }
    }

    /** 仅更新本次提交的字段，未修改的凭据、模型和自定义供应商原样保留。 */
    fun save(provider: ModelProvider? = null, key: String? = null, custom: ProviderEdit? = null, change: (RuntimeSettings) -> RuntimeSettings = { it }) {
        val before = store.settings()
        val next = change(before)
        val update = if (provider != null && key != null) mapOf(provider to RuntimeValidation.requireProviderApiKey(key)) else emptyMap()
        val remove = if (provider != null && key == null) setOf(provider) else emptySet()
        val providers = if (custom == null) before.customModelProviders else {
            val changed = custom.applyTo(before.customModelProviders)
            RuntimeValidation.customModelProviders(store.customProvidersToJson(changed))
        }
        val customKeys = if (custom?.next != null && key != null) mapOf(custom.next.id to RuntimeValidation.requireProviderApiKey(key)) else emptyMap()
        val clear = if (custom?.next != null && custom.clearKey) setOf(custom.next.id) else emptySet()
        var restartFailure: Exception? = null
        controller.saveSettings(next, update, remove, providers, customKeys, clear,
            defaultModels = next.defaultModels.takeIf { it != before.defaultModels },
            overlayBallEnabledUpdate = next.overlayBallEnabled.takeIf { it != before.overlayBallEnabled },
            prewarmHarnessUpdate = next.prewarmHarness.takeIf { it != before.prewarmHarness },
            pageNetworkAccessUpdate = next.pageNetworkAccess.takeIf { it != before.pageNetworkAccess },
            onSaved = { _, _ -> }, onRestarted = { restartFailure = it })
        // 控制器释放生命周期锁后再同步前台服务，避免与宿主租约形成锁顺序反转。
        syncServices()
        restartFailure?.let { throw RuntimeFailure("SETTINGS_RESTART_FAILED", "设置已保存，服务重启失败", it) }
    }

    fun requestShizuku() {
        val event = AuditEvent.SHIZUKU_PERMISSION
        audit.record(event, AuditResult.STARTED)
        try {
            val granted = controller.requestShizukuPermission().permission == "granted"
            audit.record(event, if (granted) AuditResult.SUCCEEDED else AuditResult.DENIED)
        } catch (e: Exception) {
            val result = when ((e as? RuntimeFailure)?.code) {
                "SHIZUKU_PERMISSION_DENIED" -> AuditResult.DENIED
                "SHIZUKU_PERMISSION_INTERRUPTED" -> AuditResult.CANCELLED
                else -> AuditResult.FAILED
            }
            audit.record(event, result)
            throw e
        }
    }
}

/** 不保存密钥。仅允许替换编辑时见过的那一项，防止过期表单覆盖其他供应商。 */
internal data class ProviderEdit(val previous: CustomModelProvider?, val next: CustomModelProvider?, val clearKey: Boolean) {
    fun applyTo(items: List<CustomModelProvider>): List<CustomModelProvider> {
        if (previous == null) {
            require(next != null && !clearKey && items.none { it.id == next.id })
            return items + next
        }
        require(next == null || previous.id == next.id)
        if (items.singleOrNull { it.id == previous.id } != previous) throw RuntimeFailure("SETTINGS_CHANGED", "请刷新供应商配置")
        return items.mapNotNull { if (it.id == previous.id) next else it }
    }
}
