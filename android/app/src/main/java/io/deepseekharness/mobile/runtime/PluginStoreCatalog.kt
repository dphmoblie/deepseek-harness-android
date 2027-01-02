package io.deepseekharness.mobile.runtime

import android.content.Context
import org.json.JSONArray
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
    val repository: String, val react: String?, val dependencies: Set<String>, val minimumNode: String?,
)

internal data class PluginStoreRequest(
    val action: StoreAction, val release: StoreRelease, val host: String, val expectedActive: String,
)

/** 实时市场 npm 插件的分宿主版本管理请求：只允许合法的非受保护 npm 包名与精确版本号。 */
internal data class LivePluginStoreRequest(
    val action: StoreAction,
    val id: String,
    val version: String,
    val host: String,
    val expectedActive: String,
) {
    fun arguments(active: String): List<String> {
        if (active != expectedActive || active.length > 64 || !HarnessPackageCatalog.VERSION.matches(active)) {
            throw RuntimeFailure("PLUGIN_STORE_STALE", "Harness 已切换，请重新确认插件版本")
        }
        if (action !in setOf(StoreAction.INSTALL, StoreAction.LOCK, StoreAction.UNLOCK, StoreAction.UNBIND) ||
            !LivePluginMarket.isAllowedNpmPackage(id) ||
            version.length > 64 || !HarnessPackageCatalog.VERSION.matches(version) ||
            host.length > 64 || !HarnessPackageCatalog.VERSION.matches(host)) {
            throw RuntimeFailure("PLUGIN_INPUT_INVALID", "插件版本参数无效")
        }
        val wire = if (action == StoreAction.INSTALL) "live-install" else action.wire
        return listOf(wire, id, version, host)
    }
}

/** 目录随 APK 签名。界面不能指定下载地址、路径、命令、摘要或未收录的版本。 */
internal class PluginStoreCatalog private constructor(
    val releases: List<StoreRelease>, private val dependencyBytes: Map<String, Long>,
) {
    val hosts = releases.flatMap { it.hosts }.distinct().sortedWith(HarnessPackageCatalog::compareVersions)
    fun forHost(host: String) = releases.filter { host in it.hosts }.groupBy { it.id }

    /** 估算压缩包流量上限。同一依赖在一个批次中只下载一次，已有缓存还能进一步减少流量。 */
    fun downloadUpperBound(rows: List<StoreRelease>): Long = rows.sumOf { it.bytes } +
        rows.flatMap { it.dependencies }.toSet().sumOf { dependencyBytes.getValue(it) }

    /** 先校验整批，再执行首个请求。只有同一插件的不同版本可以合并预下载。 */
    fun checkBatch(requests: List<PluginStoreRequest>) {
        if (requests.size !in 1..releases.size || requests.distinctBy { it.release.version }.size != requests.size ||
            requests.size > 1 && requests.any { it.action != StoreAction.DOWNLOAD || it.release.id != requests.first().release.id }) {
            throw RuntimeFailure("PLUGIN_INPUT_INVALID", "插件下载列表无效")
        }
        // 此处只检查页面快照一致性。每次真正执行前仍需在生命周期锁内核对当前宿主。
        requests.forEach { arguments(it, requests.first().expectedActive) }
    }

    /** 版本页仅需绑定关系，不向界面传递保留区路径、事务号和依赖清单。 */
    fun bindings(index: JSONObject): JSONArray {
        require(index.getInt("format") == 1)
        val copies = index.getJSONArray("copies")
        require(copies.length() <= 128)
        val result = JSONArray()
        for (i in 0 until copies.length()) {
            val c = copies.getJSONObject(i)
            if (!c.getBoolean("selected")) continue
            val host = c.getString("host")
            val id = c.getString("id")
            val version = c.getString("version")
            val source = c.optString("source", "catalog")
            if (source == "npm") {
                require(LivePluginMarket.isAllowedNpmPackage(id) && validVersion(version) && validVersion(host))
                result.put(JSONObject().put("id", id).put("host", host).put("version", version)
                    .put("enabled", c.getBoolean("enabled")))
            } else {
                val release = releases.single { it.id == id && it.version == version &&
                    host in it.hosts && it.integrity == c.getString("integrity") }
                result.put(JSONObject().put("id", release.id).put("host", host).put("version", release.version)
                    .put("enabled", c.getBoolean("enabled")))
            }
        }
        return result
    }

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
        private val repository = Regex("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9][A-Za-z0-9._-]{0,95}")
        private val digest = Regex("sha512-[A-Za-z0-9+/]{86}==")

        private fun checkedPackage(item: JSONObject): String {
            val id = item.getString("id")
            require(id.length in 1..214 && RuntimePluginManager.PACKAGE.matches(id) && ".." !in id)
            require(!id.startsWith("@deepseek-ai/") && !id.startsWith("@deepseek-harness/") && id !in setOf("react", "react-dom", "cordis", "dshmarket"))
            require(validVersion(item.getString("version")) && digest.matches(item.getString("integrity")))
            require(item.getLong("bytes") in 1..8388608L)
            return id
        }

        fun load(context: Context) = context.assets.open("support/plugin-store.json").bufferedReader().use { parse(it.readText()) }

        fun parse(text: String): PluginStoreCatalog {
            try {
                require(text.length in 1..131072)
                val data = JSONObject(text)
                require(data.getInt("format") == 1)
                val sources = data.getJSONObject("plugins")
                val dependencies = data.getJSONArray("dependencies")
                require(dependencies.length() <= 128)
                val sizes = mutableMapOf<String, Long>()
                for (i in 0 until dependencies.length()) {
                    val dep = dependencies.getJSONObject(i)
                    val id = checkedPackage(dep)
                    require(!sources.has(id) && !sizes.containsKey(id))
                    sizes[id] = dep.getLong("bytes")
                }
                val items = data.getJSONArray("releases")
                require(items.length() in 1..128)
                val rows = List(items.length()) { i ->
                    val item = items.getJSONObject(i)
                    val targets = item.getJSONArray("hosts")
                    require(targets.length() in 1..32)
                    val hosts = List(targets.length()) { targets.getString(it) }.toSet()
                    require(hosts.size == targets.length() && hosts.all(::validVersion))
                    val id = checkedPackage(item)
                    val required = item.getJSONArray("dependencies")
                    require(required.length() <= sizes.size)
                    val deps = List(required.length()) { required.getString(it) }.toSet()
                    require(deps.size == required.length() && sizes.keys.containsAll(deps))
                    val repo = sources.getJSONObject(id).getString("repository")
                    require(repository.matches(repo) && ".." !in repo)
                    // 仅预筛精确的 Node 下界，不将复杂的版本范围猜成下界。
                    val minimumNode = if (item.has("node")) {
                        val range = item.getString("node")
                        require(range.startsWith(">=") && validVersion(range.drop(2)) && '-' !in range)
                        range.drop(2)
                    } else null
                    // 界面仅预筛目录中明确的 React 主版本范围；真正生效前访客会逐项核对包声明。
                    val react = if (item.has("react")) item.getString("react") else null
                    require(react == null || (react.startsWith("^") && validVersion(react.drop(1)) &&
                        '-' !in react && !react.startsWith("^0.")))
                    StoreRelease(id, item.getString("version"), hosts, item.getString("author"), item.getString("license"),
                        item.getLong("bytes"), item.getString("integrity"), repo, react, deps, minimumNode).also {
                        require(listOf(it.author, it.license).all { s -> s.length in 1..96 && s.none(Char::isISOControl) })
                    }
                }
                require(rows.distinctBy { it.id to it.version }.size == rows.size)
                return PluginStoreCatalog(rows.sortedWith { a, b -> HarnessPackageCatalog.compareVersions(b.version, a.version) }, sizes)
            } catch (failure: Exception) {
                throw RuntimeFailure("PLUGIN_CONFIG_INVALID", "插件商店目录无效", failure)
            }
        }
    }
}
