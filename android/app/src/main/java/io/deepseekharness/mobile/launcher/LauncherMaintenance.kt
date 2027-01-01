package io.deepseekharness.mobile.launcher

import android.app.Application
import io.deepseekharness.mobile.HarnessKeepAliveService
import io.deepseekharness.mobile.RuntimeResiduePayload
import io.deepseekharness.mobile.runtime.*
import io.deepseekharness.mobile.runtime.audit.AuditEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticEvent
import io.deepseekharness.mobile.runtime.diagnostics.DiagnosticLevel
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption

internal data class CacheEntrySummary(val name: String, val present: Boolean, val files: Int, val bytes: Long)
internal data class PluginCleanupEntry(val id: String, val present: Boolean, val files: Int, val bytes: Long)

internal data class CleanupSummary(
    val count: Int,
    val bytes: Long,
    val truncated: Boolean,
    val cacheEntries: List<CacheEntrySummary> = emptyList(),
    val cacheFiles: Int = 0,
    val cacheBytes: Long = 0L,
    val pluginLedger: String = "missing",
    val pluginChecked: Int = 0,
    val pluginPackages: List<PluginCleanupEntry> = emptyList(),
    val removed: Int? = null,
    val failed: Int? = null,
    val reclaimed: Long? = null,
    val lastTarget: String? = null,
)

/** 只调用原有的缓存、残留与插件数据清理器；不接受任意文件路径。操作之后重新盘点。 */
internal fun LauncherRuntime.maintenance(app: Application, action: String, packageName: String? = null): CleanupSummary {
    val inventory = RuntimeResiduePayload({ RuntimeResidueInventory(store.runtimeParent).report() }, controller::retireStaleResidue)
    var lastTarget: String? = null
    val result = if (action == "status") null else audited(AuditEvent.DATA_CLEANUP) {
        if (controller.state().phase == RuntimePhase.RUNNING) throw RuntimeFailure("RUNTIME_BUSY", "请先停止运行环境")
        when (action) {
            "residue" -> {
                lastTarget = "残留运行时"
                controller.retireStaleResidue().let { Triple(it.cleaned, it.failed, it.reclaimedBytes) }
            }
            "cache" -> {
                lastTarget = "缓存"
                val outcome = controller.clearRuntimeCache(app.cacheDir)
                recordCleanupDiagnostic("cache", outcome)
                Triple(outcome.removed, outcome.failed, outcome.bytes)
            }
            "plugin" -> {
                val targetPkg = validatePluginCleanupTarget(packageName, inspectPluginCleanup(controller).third.map { it.id })
                lastTarget = targetPkg ?: "全部已登记插件的数据"
                val outcome = controller.purgePluginData(targetPkg)
                    ?: throw RuntimeFailure("CLEANUP_LEDGER_UNAVAILABLE", "插件版本账本不可用，未清理任何数据")
                recordCleanupDiagnostic("plugin_data", outcome)
                Triple(outcome.removed, outcome.failed, outcome.bytes)
            }
            else -> throw RuntimeFailure("CLEANUP_INVALID", "无效清理操作")
        }
    }
    return buildCleanupSummary(app, inventory, controller, result, lastTarget)
}

internal fun LauncherRuntime.resetRuntime(app: Application, confirmation: String): RuntimeResetResult {
    if (confirmation != "RESET_RUNTIME") {
        throw RuntimeFailure("RESET_CONFIRMATION_INVALID", "重置确认文本无效")
    }
    cancelStart()
    runCatching { HarnessKeepAliveService.stop(app) }
    return audited(AuditEvent.RUNTIME_RESET) {
        RuntimeHost.cancelDeviceCommands()
        controller.reset(confirmation)
    }
}

private fun LauncherRuntime.recordCleanupDiagnostic(reason: String, outcome: RuntimeCleanupOutcome) {
    val fields = mutableMapOf(
        "reason" to reason,
        "result" to if (outcome.ok) "ok" else "failed",
        "files" to outcome.files.toString(),
        "bytes" to outcome.bytes.coerceAtLeast(0L).toString(),
        "count" to outcome.scope.toString(),
    )
    if (outcome.failed > 0) fields["code"] = "CLEANUP_PARTIAL_FAILED"
    runCatching {
        store.diagnostics.record(
            if (outcome.ok) DiagnosticLevel.INFO else DiagnosticLevel.WARN,
            DiagnosticEvent.CLEANUP,
            fields,
        )
    }
}

/** 仅 null 表示清理全部插件；空白或不在账本中的包名一律拒绝，绝不降级成全量清理。 */
internal fun validatePluginCleanupTarget(packageName: String?, allowedIds: Collection<String>): String? {
    if (packageName == null) return null
    if (packageName.isBlank() || packageName !in allowedIds) {
        throw RuntimeFailure("CLEANUP_PLUGIN_UNKNOWN", "账本里没有这个插件，请刷新后再试")
    }
    return packageName
}

internal fun inspectCacheCleanup(cacheDir: File): Triple<List<CacheEntrySummary>, Int, Long> {
    var totalFiles = 0
    var totalBytes = 0L
    val entries = RuntimeCacheEntries.CLEARABLE.map { name ->
        val target = File(cacheDir, name)
        val present = try { Files.exists(target.toPath(), LinkOption.NOFOLLOW_LINKS) } catch (_: Throwable) { true }
        val size = RuntimeResidueSizing.of(target)
        totalFiles += size.entries
        totalBytes += size.bytes
        CacheEntrySummary(name, present, size.entries, size.bytes)
    }
    return Triple(entries, totalFiles, totalBytes)
}

internal fun parsePluginCleanupState(raw: org.json.JSONObject): Triple<String, Int, List<PluginCleanupEntry>> {
    val ledger = raw.optString("ledger", "missing").ifBlank { "missing" }
    val checked = raw.optInt("checked", 0).coerceAtLeast(0)
    val rows = raw.optJSONArray("packages")
    val packages = buildList {
        if (rows != null) {
            for (i in 0 until rows.length()) {
                val item = rows.optJSONObject(i) ?: continue
                val id = item.optString("id").takeIf { it.isNotBlank() } ?: continue
                add(PluginCleanupEntry(
                    id = id,
                    present = item.optBoolean("present"),
                    files = item.optInt("files").coerceAtLeast(0),
                    bytes = item.optLong("bytes").coerceAtLeast(0L),
                ))
            }
        }
    }
    return Triple(ledger, checked, packages)
}

private fun inspectPluginCleanup(controller: MobileRuntimeController): Triple<String, Int, List<PluginCleanupEntry>> =
    runCatching { parsePluginCleanupState(controller.pluginCleanupState()) }
        .getOrElse { Triple("invalid", 0, emptyList()) }

private fun buildCleanupSummary(
    app: Application,
    inventory: RuntimeResiduePayload,
    controller: MobileRuntimeController,
    result: Triple<Int, Int, Long>?,
    lastTarget: String?,
): CleanupSummary {
    val status = inventory.status()
    val (cacheEntries, cacheFiles, cacheBytes) = inspectCacheCleanup(app.cacheDir)
    val (ledger, checked, packages) = inspectPluginCleanup(controller)
    return CleanupSummary(
        count = status["count"] as Int,
        bytes = status["bytes"] as Long,
        truncated = status["truncated"] as Boolean,
        cacheEntries = cacheEntries,
        cacheFiles = cacheFiles,
        cacheBytes = cacheBytes,
        pluginLedger = ledger,
        pluginChecked = checked,
        pluginPackages = packages,
        removed = result?.first,
        failed = result?.second,
        reclaimed = result?.third,
        lastTarget = lastTarget,
    )
}

internal typealias PreserveEntry = PreserveStore.Stamp
internal data class PreserveSummary(val entries: List<PreserveEntry>, val result: PreserveReceipt? = null)
internal data class PreserveReceipt(val files: Int, val bytes: Long, val skippedSymlinks: Int)

internal fun LauncherRuntime.preservation(action: String, entry: PreserveEntry?): PreserveSummary {
    val receipt = when (action) {
        "status" -> null
        "recover" -> audited(AuditEvent.RUNTIME_SNAPSHOT) {
            requireNotNull(entry)
            val result = controller.recoverPreservedData(entry.id, entry)
            PreserveReceipt(result.files, result.bytes, result.skippedSymlinks)
        }
        "discard" -> audited(AuditEvent.DATA_CLEANUP) {
            requireNotNull(entry)
            if (!controller.discardPreservedData(entry.id, entry)) throw RuntimeFailure("PRESERVE_CHANGED", "暂存数据已变更，请刷新")
            null
        }
        else -> throw RuntimeFailure("PRESERVE_INVALID_ID", "无效操作")
    }
    return PreserveSummary(controller.preserveState().summaries(), receipt)
}
