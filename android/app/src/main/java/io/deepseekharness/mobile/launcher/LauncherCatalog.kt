package io.deepseekharness.mobile.launcher

import io.deepseekharness.mobile.runtime.*
import java.net.URI

/** 确认框与实际探测对应同一份已保存配置，凭据只在请求函数内存活。 */
internal data class CatalogChoice(val id: String, val label: String, val endpoint: String?, val canSelect: Boolean,
                                  val provider: CustomModelProvider? = null)
internal data class CatalogSnapshot(val choice: CatalogChoice, val ok: Boolean, val millis: Long, val models: List<String>?)

internal fun RuntimeSettings.catalogChoices(): List<CatalogChoice> = buildList {
    ModelProvider.entries.filter { it in configuredModelProviders }.forEach {
        add(CatalogChoice(it.wireValue, it.wireValue, null, true))
    }
    customModelProviders.filter { it.id in configuredCustomModelProviders }.forEach { item ->
        val target = runCatching { URI(item.baseUrl) }.getOrNull() ?: return@forEach
        val host = target.host ?: return@forEach
        val port = if (target.port < 0) "" else ":${target.port}"
        add(CatalogChoice(item.id, item.name, "${target.scheme}://$host$port", false, item))
    }
}

internal fun RuntimeStore.probeCatalog(choice: CatalogChoice, fetch: Boolean): CatalogSnapshot {
    val credential = synchronized(this) {
        if (choice !in settings().catalogChoices()) throw RuntimeFailure("SETTINGS_CHANGED", "供应商已更改，请刷新")
        readModelCredential(RuntimeValidation.requireModelProviderId(choice.id))
    }
    val base = choice.provider?.baseUrl
    val api = choice.provider?.api?.wireValue
    val snapshot = if (fetch) {
        val result = ModelCatalogProbe.list(choice.id, base, null, api, credential)
        val models = result.models.mapNotNull { runCatching { RuntimeValidation.requireModelId(it.id) }.getOrNull() }.distinct()
        CatalogSnapshot(choice, result.ok, result.latencyMs, models)
    } else {
        val result = ModelConnectivityProbe.probe(choice.id, base, null, api, credential)
        CatalogSnapshot(choice, result.ok, result.latencyMs, null)
    }
    // 网络期间不持有存储锁；如果端点、协议或凭据已换，旧响应不能成为新配置的测试结果。
    synchronized(this) {
        if (choice !in settings().catalogChoices() || readModelCredential(choice.id) != credential) {
            throw RuntimeFailure("SETTINGS_CHANGED", "供应商已更改，请刷新")
        }
    }
    return snapshot
}
