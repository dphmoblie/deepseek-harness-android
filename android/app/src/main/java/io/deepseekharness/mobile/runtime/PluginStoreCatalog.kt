package io.deepseekharness.mobile.runtime

import android.content.Context
import org.json.JSONObject

/** 商店命令只在原生启动器和受控访客之间传递，不扩展网页导入接口。 */
internal enum class StoreAction(val wire: String) {
    DOWNLOAD("download"), INSTALL("install"),
    LOCK("lock"), UNLOCK("unlock"),
    UNBIND("unbind"), REMOVE("remove"),
}

internal data class StoreRelease(
    val id: String, val version: String, val hosts: Set<String>, val author: String,
    val license: String, val bytes: Long, val integrity: String,
)

internal data class PluginStoreRequest(
    val action: StoreAction, val release: StoreRelease, val host: String, val expectedActive: String,
)

/** 目录随 APK 签名。界面不能指定下载地址、路径、命令、摘要或未收录的版本。 */
internal class PluginStoreCatalog private constructor(val releases: List<StoreRelease>) {
    val hosts = releases.flatMap { it.hosts }.distinct().sortedWith(HarnessPackageCatalog::compareVersions)
    fun forHost(host: String) = releases.filter { host in it.hosts }.groupBy { it.id }

    fun arguments(request: PluginStoreRequest, active: String): List<String> {
        if (active != request.expectedActive || !validVersion(active)) {
            throw RuntimeFailure("PLUGIN_STORE_STALE", "Harness 已切换，请重新确认插件版本")
        }
        val row = releases.firstOrNull { it == request.release && request.host in it.hosts }
            ?: throw RuntimeFailure("PLUGIN_INPUT_INVALID", "未收录该插件版本")
        return listOf(request.action.wire, row.id, row.version, request.host)
    }

    companion object {
        private fun validVersion(v: String) = v.length <= 64 && HarnessPackageCatalog.VERSION.matches(v)
        private val digest = Regex("sha512-[A-Za-z0-9+/]{86}==")

        fun load(context: Context) = context.assets.open("support/plugin-store.json").bufferedReader().use { parse(it.readText()) }

        fun parse(text: String): PluginStoreCatalog {
            try {
                require(text.length in 1..131072)
                val data = JSONObject(text)
                require(data.getInt("format") == 1)
                val items = data.getJSONArray("releases")
                require(items.length() in 1..128)
                val rows = List(items.length()) { i ->
                    val item = items.getJSONObject(i)
                    val targets = item.getJSONArray("hosts")
                    require(targets.length() in 1..32)
                    val hosts = List(targets.length()) { targets.getString(it) }.toSet()
                    require(hosts.size == targets.length() && hosts.all(::validVersion))
                    val id = item.getString("id")
                    require(id.length in 1..214 && RuntimePluginManager.PACKAGE.matches(id) && ".." !in id)
                    require(!id.startsWith("@deepseek-ai/") && !id.startsWith("@deepseek-harness/") && id !in setOf("react", "react-dom", "cordis", "dshmarket"))
                    StoreRelease(id, item.getString("version"), hosts, item.getString("author"), item.getString("license"),
                        item.getLong("bytes"), item.getString("integrity")).also {
                        require(validVersion(it.version) && digest.matches(it.integrity) && it.bytes in 1..8388608L)
                        require(listOf(it.author, it.license).all { s -> s.length in 1..96 && s.none(Char::isISOControl) })
                    }
                }
                require(rows.distinctBy { it.id to it.version }.size == rows.size)
                return PluginStoreCatalog(rows.sortedWith { a, b -> HarnessPackageCatalog.compareVersions(b.version, a.version) })
            } catch (failure: Exception) {
                throw RuntimeFailure("PLUGIN_CONFIG_INVALID", "插件商店目录无效", failure)
            }
        }
    }
}
