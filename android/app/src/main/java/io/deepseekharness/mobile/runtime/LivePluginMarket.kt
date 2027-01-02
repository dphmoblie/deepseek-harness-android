package io.deepseekharness.mobile.runtime

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** 实时插件市场只允许连接两个固定只读源，不接受页面或远端下发的任意地址。 */
internal enum class LiveMarketSource(
    val wire: String,
    val label: String,
    val url: String,
    val host: String,
    val maxBytes: Int,
) {
    DSH_WORKSHOP(
        wire = "workshop",
        label = "DSH 创意工坊",
        url = "https://dsh-market.com/manifest/plugins.json",
        host = "dsh-market.com",
        maxBytes = 2 * 1024 * 1024,
    ),
    AWESOME_INDEX(
        wire = "awesome",
        label = "全量社区索引",
        url = "https://dshmarket.com/index.json",
        host = "dshmarket.com",
        maxBytes = 16 * 1024 * 1024,
    ),
    ;

    companion object {
        fun fromWire(value: String?): LiveMarketSource =
            entries.firstOrNull { it.wire == value } ?: DSH_WORKSHOP
    }
}

internal data class LiveMarketPlugin(
    val id: String,
    val npm: String?,
    val name: String,
    val nameEn: String,
    val description: String,
    val descriptionEn: String,
    val author: String,
    val repo: String?,
    val category: String,
    val latestVersion: String?,
    val declaredDshRange: String?,
    val stars: Int?,
    val downloads30d: Int?,
    val rank: Int?,
    val source: LiveMarketSource,
)

internal data class LiveMarketSnapshot(
    val source: LiveMarketSource,
    val items: List<LiveMarketPlugin>,
    val updatedAtMs: Long,
    val fromCache: Boolean,
)

internal data class LiveNpmVersion(
    val version: String,
    val dshRange: String?,
    val nodeRange: String?,
    val reactRange: String?,
    val unpackedBytes: Long?,
    val deprecated: String?,
)

internal data class LiveNpmPackageInfo(
    val id: String,
    val latest: String?,
    val versions: List<LiveNpmVersion>,
)

internal enum class LiveCompatState { COMPATIBLE, UNDECLARED, INCOMPATIBLE }

internal data class LiveCompatEvaluation(
    val state: LiveCompatState,
    val dshOk: Boolean?,
    val nodeOk: Boolean?,
    val reactOk: Boolean?,
)

/** 轻量 Semver 范围判定，对齐 npm `includePrerelease: true` 与访客脚本规则，用于前端实时版本预筛。 */
internal object LiveSemver {
    private val SIMPLE = Regex("""^(>=|<=|>|<|=|\^|~)?(\d+)(?:\.(\d+|x|X|\*))?(?:\.(\d+|x|X|\*))?(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$""")

    fun satisfies(actual: String?, rawRange: String?): Boolean {
        if (actual == null || rawRange == null) return false
        val version = actual.trim()
        val range = rawRange.trim()
        if (version.isEmpty() || range.isEmpty() || range.length > 256 || !HarnessPackageCatalog.VERSION.matches(version)) return false
        if (range == "*" || range.equals("x", ignoreCase = true) || range.equals("latest", ignoreCase = true)) return true
        return range.split("||").any { branch ->
            val trimmed = branch.trim()
            if (trimmed.isEmpty()) return@any false
            if (" - " in trimmed) {
                val parts = trimmed.split(" - ")
                if (parts.size != 2) return@any false
                matchToken(version, ">=${parts[0].trim()}") && matchToken(version, "<=${parts[1].trim()}")
            } else {
                val tokens = trimmed.split(Regex("""\s+""")).filter { it.isNotEmpty() }
                tokens.isNotEmpty() && tokens.all { matchToken(version, it) }
            }
        }
    }

    private fun matchToken(actual: String, raw: String): Boolean {
        val token = raw.trim().removePrefix("v")
        if (token == "*" || token.equals("x", ignoreCase = true)) return true
        val match = SIMPLE.matchEntire(token) ?: return false
        val op = match.groupValues[1]
        val major = match.groupValues[2].toIntOrNull() ?: return false
        val minorRaw = match.groupValues[3]
        val patchRaw = match.groupValues[4]
        val pre = match.groupValues[5]
        val minorWild = minorRaw.isEmpty() || minorRaw.equals("x", true) || minorRaw == "*"
        val patchWild = patchRaw.isEmpty() || patchRaw.equals("x", true) || patchRaw == "*"
        val minor = if (minorWild) 0 else minorRaw.toIntOrNull() ?: return false
        val patch = if (patchWild) 0 else patchRaw.toIntOrNull() ?: return false
        val base = "$major.$minor.$patch$pre"
        return when (op) {
            ">=" -> HarnessPackageCatalog.compareVersions(actual, base) >= 0
            ">" -> {
                val bound = when {
                    minorWild -> "${major + 1}.0.0-0"
                    patchWild -> "$major.${minor + 1}.0-0"
                    else -> base
                }
                if (minorWild || patchWild) HarnessPackageCatalog.compareVersions(actual, bound) >= 0
                else HarnessPackageCatalog.compareVersions(actual, base) > 0
            }
            "<=" -> {
                when {
                    minorWild -> HarnessPackageCatalog.compareVersions(actual, "${major + 1}.0.0-0") < 0
                    patchWild -> HarnessPackageCatalog.compareVersions(actual, "$major.${minor + 1}.0-0") < 0
                    else -> HarnessPackageCatalog.compareVersions(actual, base) <= 0
                }
            }
            "<" -> HarnessPackageCatalog.compareVersions(actual, base) < 0
            "^" -> {
                val upper = when {
                    major > 0 -> "${major + 1}.0.0-0"
                    minor > 0 -> "0.${minor + 1}.0-0"
                    else -> "0.0.${patch + 1}-0"
                }
                HarnessPackageCatalog.compareVersions(actual, base) >= 0 &&
                    HarnessPackageCatalog.compareVersions(actual, upper) < 0
            }
            "~" -> {
                val upper = if (minorWild) "${major + 1}.0.0-0" else "$major.${minor + 1}.0-0"
                HarnessPackageCatalog.compareVersions(actual, base) >= 0 &&
                    HarnessPackageCatalog.compareVersions(actual, upper) < 0
            }
            "", "=" -> {
                when {
                    minorWild -> HarnessPackageCatalog.compareVersions(actual, "$major.0.0-0") >= 0 &&
                        HarnessPackageCatalog.compareVersions(actual, "${major + 1}.0.0-0") < 0
                    patchWild -> HarnessPackageCatalog.compareVersions(actual, "$major.$minor.0-0") >= 0 &&
                        HarnessPackageCatalog.compareVersions(actual, "$major.${minor + 1}.0-0") < 0
                    else -> HarnessPackageCatalog.compareVersions(actual, base) == 0
                }
            }
            else -> false
        }
    }

    fun evaluate(
        actualDsh: String?,
        actualNode: String?,
        actualReact: String?,
        checkReact: Boolean,
        version: LiveNpmVersion,
    ): LiveCompatEvaluation {
        val dshOk = version.dshRange?.let { actualDsh == null || satisfies(actualDsh, it) }
        val nodeOk = version.nodeRange?.let { actualNode == null || satisfies(actualNode, it) }
        val reactOk = if (!checkReact) null else version.reactRange?.let { actualReact != null && satisfies(actualReact, it) }
        val state = when {
            dshOk == false || nodeOk == false || reactOk == false -> LiveCompatState.INCOMPATIBLE
            dshOk == null -> LiveCompatState.UNDECLARED
            else -> LiveCompatState.COMPATIBLE
        }
        return LiveCompatEvaluation(state, dshOk, nodeOk, reactOk)
    }
}

/** 实时市场数据解析、本地缓存与只读 HTTPS 请求。远端字段一律按不可信纯文本清洗。 */
internal object LivePluginMarket {
    private const val PREFS = "dsh_live_plugin_market"
    private const val KEY_CONSENT = "live_market_consent"
    private const val KEY_SOURCE = "live_market_source"
    private const val CACHE_TTL_MS = 30 * 60_000L
    private const val NPM_PACKUMENT_LIMIT = 4 * 1024 * 1024
    private const val MAX_LIVE_VERSIONS = 40
    private val GITHUB_REPO = Regex("""^https://github\.com/([A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9][A-Za-z0-9._-]{0,95})(?:\.git)?/?$""")
    private val PROTECTED = setOf("react", "react-dom", "cordis", "dshmarket")

    fun hasConsent(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_CONSENT, false)

    fun setConsent(context: Context, enabled: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_CONSENT, enabled).apply()
    }

    fun selectedSource(context: Context): LiveMarketSource =
        LiveMarketSource.fromWire(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_SOURCE, null))

    fun setSelectedSource(context: Context, source: LiveMarketSource) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_SOURCE, source.wire).apply()
    }

    fun isAllowedNpmPackage(name: String?): Boolean {
        val candidate = name?.trim() ?: return false
        return candidate.length in 1..214 &&
            RuntimePluginManager.PACKAGE.matches(candidate) &&
            ".." !in candidate &&
            !candidate.startsWith("@deepseek-ai/") &&
            !candidate.startsWith("@deepseek-harness/") &&
            candidate !in PROTECTED
    }

    private fun cleanText(raw: String?, maxLen: Int): String =
        raw?.replace(Regex("""[\u0000-\u001F\u007F]"""), " ")
            ?.replace(Regex("""\s+"""), " ")
            ?.trim()
            ?.take(maxLen)
            .orEmpty()

    private fun cleanRepo(raw: String?): String? {
        val value = raw?.trim()?.removePrefix("git+") ?: return null
        val match = GITHUB_REPO.matchEntire(value) ?: return null
        val slug = match.groupValues[1]
        return if (".." in slug) null else "https://github.com/$slug"
    }

    private fun cleanVersion(raw: String?): String? =
        raw?.trim()?.takeIf { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }

    private fun normalizeCategory(raw: String?): String = when (raw?.trim()?.lowercase()) {
        "ui", "theme", "fun" -> "ui"
        "tools", "dev", "git", "browser", "wsl", "vision", "voice" -> "tools"
        "integration", "identity", "notify", "remote", "model", "market" -> "integration"
        "knowledge", "docs", "skill", "memory" -> "knowledge"
        "agent", "agi", "workflow", "session" -> "agent"
        "security" -> "security"
        "utility", "usage" -> "utility"
        else -> "other"
    }

    fun parseWorkshop(text: String): List<LiveMarketPlugin> {
        if (text.length !in 2..LiveMarketSource.DSH_WORKSHOP.maxBytes) {
            throw RuntimeFailure("PLUGIN_MARKET_INVALID", "实时市场数据格式无效")
        }
        val root = try { JSONObject(text) } catch (e: Exception) {
            throw RuntimeFailure("PLUGIN_MARKET_INVALID", "实时市场数据解析失败", e)
        }
        val items = root.optJSONArray("items") ?: throw RuntimeFailure("PLUGIN_MARKET_INVALID", "实时市场缺少插件列表")
        val seen = HashSet<String>()
        return buildList {
            for (i in 0 until minOf(items.length(), 2000)) {
                val obj = items.optJSONObject(i) ?: continue
                val id = cleanText(obj.optString("id"), 128).ifEmpty { continue }
                if (!seen.add(id)) continue
                val npm = obj.optString("npm").takeIf { isAllowedNpmPackage(it) }
                val repo = cleanRepo(obj.optString("repo"))
                if (npm == null && repo == null) continue
                val name = cleanText(obj.optString("name"), 120).ifEmpty { npm ?: id }
                val nameEn = cleanText(obj.optString("nameEn"), 120).ifEmpty { name }
                val desc = cleanText(obj.optString("description"), 600)
                val descEn = cleanText(obj.optString("descriptionEn"), 600).ifEmpty { desc }
                val author = cleanText(obj.optString("author"), 80).ifEmpty { "community" }
                val version = cleanVersion(obj.optString("version"))
                val rank = obj.optInt("rank", -1).takeIf { it > 0 }
                add(
                    LiveMarketPlugin(
                        id = npm ?: id,
                        npm = npm,
                        name = name,
                        nameEn = nameEn,
                        description = desc,
                        descriptionEn = descEn,
                        author = author,
                        repo = repo,
                        category = normalizeCategory(obj.optString("category")),
                        latestVersion = version,
                        declaredDshRange = null,
                        stars = null,
                        downloads30d = null,
                        rank = rank,
                        source = LiveMarketSource.DSH_WORKSHOP,
                    ),
                )
            }
        }
    }

    fun parseAwesome(text: String): List<LiveMarketPlugin> {
        if (text.length !in 2..LiveMarketSource.AWESOME_INDEX.maxBytes) {
            throw RuntimeFailure("PLUGIN_MARKET_INVALID", "全量社区索引数据格式无效")
        }
        val root = try { JSONObject(text) } catch (e: Exception) {
            throw RuntimeFailure("PLUGIN_MARKET_INVALID", "全量社区索引解析失败", e)
        }
        val items = root.optJSONArray("plugins") ?: throw RuntimeFailure("PLUGIN_MARKET_INVALID", "全量社区索引缺少插件列表")
        val seen = HashSet<String>()
        val list = ArrayList<LiveMarketPlugin>(minOf(items.length(), 12000))
        for (i in 0 until minOf(items.length(), 12000)) {
            val obj = items.optJSONObject(i) ?: continue
            val npm = obj.optString("name").takeIf { isAllowedNpmPackage(it) } ?: continue
            if (!seen.add(npm)) continue
            val title = cleanText(obj.optString("title"), 120)
            val author = title.substringBefore('/', "").ifEmpty { npm.removePrefix("@").substringBefore('/', "community") }
            val descObj = obj.optJSONObject("description")
            val descZh = cleanText(descObj?.optString("zh"), 600)
            val descEn = cleanText(descObj?.optString("en"), 600)
            val repo = cleanRepo(obj.optJSONObject("repository")?.optString("url"))
            val meta = obj.optJSONObject("metadata")
            val sortKeys = meta?.optJSONObject("sortKeys")
            val stars = sortKeys?.optInt("github_stars", -1)?.takeIf { it >= 0 }
            val downloads = sortKeys?.optInt("downloads_30d", -1)?.takeIf { it >= 0 }
            val versions = obj.optJSONArray("versions")
            val latestObj = if (versions != null && versions.length() > 0) versions.optJSONObject(0) else null
            val latestVer = cleanVersion(latestObj?.optString("version"))
            val dshRange = cleanText(latestObj?.optJSONObject("engines")?.optString("dsh"), 256).ifEmpty { null }
            list.add(
                LiveMarketPlugin(
                    id = npm,
                    npm = npm,
                    name = title.substringAfter('/').ifEmpty { npm },
                    nameEn = title.substringAfter('/').ifEmpty { npm },
                    description = descZh.ifEmpty { descEn },
                    descriptionEn = descEn.ifEmpty { descZh },
                    author = author,
                    repo = repo,
                    category = normalizeCategory(meta?.optString("category")),
                    latestVersion = latestVer,
                    declaredDshRange = dshRange,
                    stars = stars,
                    downloads30d = downloads,
                    rank = null,
                    source = LiveMarketSource.AWESOME_INDEX,
                ),
            )
        }
        list.sortWith(compareByDescending<LiveMarketPlugin> { it.downloads30d ?: -1 }.thenByDescending { it.stars ?: -1 })
        return list
    }

    fun parseNpmPackument(packageId: String, text: String): LiveNpmPackageInfo {
        if (!isAllowedNpmPackage(packageId) || text.length !in 2..NPM_PACKUMENT_LIMIT) {
            throw RuntimeFailure("PLUGIN_MARKET_INVALID", "npm 版本信息无效")
        }
        val root = try { JSONObject(text) } catch (e: Exception) {
            throw RuntimeFailure("PLUGIN_MARKET_INVALID", "npm 版本信息解析失败", e)
        }
        val latest = cleanVersion(root.optJSONObject("dist-tags")?.optString("latest"))
        val versionsObj = root.optJSONObject("versions") ?: throw RuntimeFailure("PLUGIN_MARKET_INVALID", "未找到可用版本")
        val parsed = ArrayList<LiveNpmVersion>()
        val keys = versionsObj.keys()
        while (keys.hasNext()) {
            val verKey = keys.next()
            val ver = cleanVersion(verKey) ?: continue
            val item = versionsObj.optJSONObject(verKey) ?: continue
            val engines = item.optJSONObject("engines")
            val peers = item.optJSONObject("peerDependencies")
            val dshEngine = cleanText(engines?.optString("dsh"), 256).ifEmpty {
                cleanText(item.optJSONObject("dsh")?.optJSONObject("engines")?.optString("dsh"), 256)
            }.ifEmpty {
                extractDshPeerRange(peers)
            }.ifEmpty { null }
            val nodeRange = cleanText(engines?.optString("node"), 256).ifEmpty { null }
            val reactRange = cleanText(peers?.optString("react"), 256).ifEmpty { null }
            val unpacked = item.optJSONObject("dist")?.optLong("unpackedSize", -1L)?.takeIf { it > 0L }
            val deprecated = cleanText(item.optString("deprecated"), 200).ifEmpty { null }
            parsed.add(LiveNpmVersion(ver, dshEngine, nodeRange, reactRange, unpacked, deprecated))
        }
        parsed.sortWith { a, b -> HarnessPackageCatalog.compareVersions(b.version, a.version) }
        return LiveNpmPackageInfo(packageId, latest, parsed.take(MAX_LIVE_VERSIONS))
    }

    private fun extractDshPeerRange(peers: JSONObject?): String {
        if (peers == null) return ""
        val keys = peers.keys()
        val ranges = ArrayList<String>()
        while (keys.hasNext()) {
            val k = keys.next()
            if (k == "@deepseek-ai/dsh" || k.startsWith("@deepseek-ai/dsh-")) {
                val r = cleanText(peers.optString(k), 256)
                if (r.isNotEmpty() && r !in ranges) ranges.add(r)
            }
        }
        return ranges.firstOrNull().orEmpty()
    }

    fun readCache(context: Context, source: LiveMarketSource): LiveMarketSnapshot? {
        val file = cacheFile(context, source)
        if (!file.isFile || file.length() !in 2..source.maxBytes.toLong()) return null
        return runCatching {
            val text = file.readText(Charsets.UTF_8)
            val items = parseBySource(source, text)
            LiveMarketSnapshot(source, items, file.lastModified(), fromCache = true)
        }.getOrNull()
    }

    fun fetchCatalog(context: Context, source: LiveMarketSource, forceRefresh: Boolean = false): LiveMarketSnapshot {
        val cached = readCache(context, source)
        if (!forceRefresh && cached != null && System.currentTimeMillis() - cached.updatedAtMs < CACHE_TTL_MS) {
            return cached
        }
        val body = httpGet(source.url, source.host, "application/json", source.maxBytes)
        val items = parseBySource(source, body)
        writeCache(context, source, body)
        return LiveMarketSnapshot(source, items, System.currentTimeMillis(), fromCache = false)
    }

    fun fetchNpmVersions(packageId: String): LiveNpmPackageInfo {
        if (!isAllowedNpmPackage(packageId)) throw RuntimeFailure("PLUGIN_INPUT_INVALID", "插件包名无效")
        val encoded = URLEncoder.encode(packageId, "UTF-8").replace("%2F", "%2f")
        val url = "https://registry.npmjs.org/$encoded"
        val body = httpGet(url, "registry.npmjs.org", "application/vnd.npm.install-v1+json", NPM_PACKUMENT_LIMIT)
        return parseNpmPackument(packageId, body)
    }

    private fun parseBySource(source: LiveMarketSource, text: String): List<LiveMarketPlugin> = when (source) {
        LiveMarketSource.DSH_WORKSHOP -> parseWorkshop(text)
        LiveMarketSource.AWESOME_INDEX -> parseAwesome(text)
    }

    private fun cacheFile(context: Context, source: LiveMarketSource): File =
        File(File(context.filesDir, "plugin-market-cache"), "${source.wire}.json")

    private fun writeCache(context: Context, source: LiveMarketSource, body: String) {
        runCatching {
            val file = cacheFile(context, source)
            file.parentFile?.mkdirs()
            val tmp = File(file.parentFile, "${source.wire}.tmp")
            tmp.writeText(body, Charsets.UTF_8)
            if (!tmp.renameTo(file)) {
                file.writeText(body, Charsets.UTF_8)
                tmp.delete()
            }
        }
    }

    private fun httpGet(rawUrl: String, expectedHost: String, accept: String, maxBytes: Int): String {
        val parsed = URL(rawUrl)
        if (!parsed.protocol.equals("https", ignoreCase = true) || !parsed.host.equals(expectedHost, ignoreCase = true)) {
            throw RuntimeFailure("PLUGIN_MARKET_UNAVAILABLE", "插件市场地址不受支持")
        }
        val conn = (parsed.openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            instanceFollowRedirects = false
            connectTimeout = 15_000
            readTimeout = 25_000
            setRequestProperty("Accept", accept)
            setRequestProperty("User-Agent", "deepseek-harness-mobile/plugin-store")
        }
        return try {
            val code = conn.responseCode
            if (code != HttpURLConnection.HTTP_OK) {
                throw RuntimeFailure("PLUGIN_MARKET_UNAVAILABLE", "无法连接插件市场（HTTP $code）")
            }
            val out = ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            conn.inputStream.use { stream ->
                var total = 0
                while (true) {
                    val n = stream.read(buf)
                    if (n < 0) break
                    total += n
                    if (total > maxBytes) throw RuntimeFailure("PLUGIN_MARKET_INVALID", "插件市场响应体积超限")
                    out.write(buf, 0, n)
                }
            }
            out.toString(Charsets.UTF_8.name())
        } catch (f: RuntimeFailure) {
            throw f
        } catch (e: Exception) {
            throw RuntimeFailure("PLUGIN_MARKET_UNAVAILABLE", "连接实时插件市场失败，请检查网络后重试", e)
        } finally {
            conn.disconnect()
        }
    }
}
