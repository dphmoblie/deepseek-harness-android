package io.deepseekharness.mobile.runtime

import android.content.Context
import org.json.JSONObject
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException

/** 只持久化公开发布元数据；已安装包事实与权限态保持实时查询。 */
internal class AppUpdateCache(
    private val storage: Storage,
    private val catalog: AppReleaseCatalog = AppReleaseCatalog(),
    private val now: () -> Long = System::currentTimeMillis,
) {
    interface Storage {
        fun read(key: String): String?
        fun write(key: String, value: String)
    }

    private data class Snapshot(
        val installed: InstalledAppInfo,
        val channel: AppUpdateChannel,
        val checkedAt: Long,
        val available: AppReleaseCatalog.Release?,
    )
    private data class Result(val snapshot: Snapshot, val cached: Boolean)
    /** 同一台设备两个频道各自排队：并发检查互不共享请求，也不互相覆盖缓存。 */
    private data class LookupKey(val installed: InstalledAppInfo, val channel: AppUpdateChannel)
    private val inFlight = mutableMapOf<LookupKey, CompletableFuture<Snapshot>>()

    fun state(
        installed: InstalledAppInfo,
        installAllowed: Boolean,
        channel: AppUpdateChannel,
        forceRefresh: Boolean = false,
    ): JSONObject {
        val result = lookup(installed, channel, forceRefresh)
        return catalog.state(installed, installAllowed, result.snapshot.available)
            .put("cached", result.cached)
            .put("checkedAt", result.snapshot.checkedAt)
            .put("channel", channel.id)
    }

    /**
     * 纯本地状态（绝不触网）：立即返回本机已装版本、安装权限与已持久化频道；
     * 仅当缓存里存在同版本同频道的有效快照时附带 `cached`/`checkedAt`/`available`，
     * 绝不泄露旧版本或另一频道的候选。远端刷新失败时可带 `refreshFailed = true`。
     */
    fun localState(
        installed: InstalledAppInfo,
        installAllowed: Boolean,
        channel: AppUpdateChannel,
        refreshFailed: Boolean = false,
    ): JSONObject {
        val stored = synchronized(this) { read(channel)?.takeIf { usable(it, installed, channel) } }
        val payload = catalog.state(installed, installAllowed, stored?.available)
            .put("channel", channel.id)
        if (stored != null) {
            payload.put("cached", true).put("checkedAt", stored.checkedAt)
        }
        if (refreshFailed) {
            payload.put("refreshFailed", true)
        }
        return payload
    }

    fun availableRelease(installed: InstalledAppInfo, channel: AppUpdateChannel): AppReleaseCatalog.Release? =
        lookup(installed, channel, forceRefresh = false).snapshot.available

    private fun lookup(installed: InstalledAppInfo, channel: AppUpdateChannel, forceRefresh: Boolean): Result {
        val key = LookupKey(installed, channel)
        val pending: CompletableFuture<Snapshot>
        val refresh: Boolean
        synchronized(this) {
            val stored = read(channel)
            if (!forceRefresh && stored != null && usable(stored, installed, channel)) return Result(stored, cached = true)
            val existing = inFlight[key]
            if (existing == null) {
                refresh = true
                pending = CompletableFuture<Snapshot>().also { inFlight[key] = it }
            } else {
                refresh = false
                pending = existing
            }
        }
        if (refresh) {
            try {
                val available = catalog.availableRelease(installed, channel)
                val snapshot = Snapshot(installed, channel, now(), available)
                synchronized(this) { storage.write(snapshotKey(channel), encode(snapshot)) }
                pending.complete(snapshot)
            } catch (error: Throwable) {
                // A failed forced check must not replace a previously verified release.
                pending.completeExceptionally(error)
            } finally {
                synchronized(this) { inFlight.remove(key) }
            }
        }
        return try {
            Result(pending.get(), cached = false)
        } catch (error: ExecutionException) {
            throw (error.cause ?: error)
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            throw RuntimeFailure("APP_UPDATE_STATE_FAILED", "应用更新检查已中断", error)
        }
    }

    private fun usable(snapshot: Snapshot, installed: InstalledAppInfo, channel: AppUpdateChannel): Boolean {
        if (snapshot.channel != channel) return false
        if (snapshot.installed != installed || snapshot.checkedAt > now()) return false
        return snapshot.available?.let { catalog.isUpdateOf(installed, it) }
            ?: (now() - snapshot.checkedAt < NO_UPDATE_TTL_MILLIS)
    }

    private fun snapshotKey(channel: AppUpdateChannel): String = "snapshot_${channel.id}"

    private fun read(channel: AppUpdateChannel): Snapshot? = try {
        val text = storage.read(snapshotKey(channel)) ?: storage.read(LEGACY_SNAPSHOT_KEY)
        if (text == null || text.length > MAX_CACHE_CHARS) null else decode(JSONObject(text))
    } catch (_: Exception) {
        null
    }

    private fun decode(json: JSONObject): Snapshot? {
        // 旧缓存可能指向带运行时的整包，必须重查，不能沿用到「只更新应用」。
        if (json.opt("schema") != 4) return null
        val channel = AppUpdateChannel.fromId(json.opt("channel") as? String) ?: return null
        val name = json.opt("installedVersion") as? String ?: return null
        if (!GitHubReleases.isIdentifier(name)) return null
        val code = integer(json.opt("installedVersionCode")) ?: return null
        val checkedAt = integer(json.opt("checkedAt"))?.takeIf { it > 0 } ?: return null
        val installed = InstalledAppInfo(name, code)
        val release = if (json.has("available")) {
            val item = json.optJSONObject("available") ?: return null
            val version = item.opt("version") as? String ?: return null
            if (AppUpdateVersion.parse(version)?.text != version) return null
            val url = item.opt("url") as? String ?: return null
            if (url.length > GitHubReleases.MAX_URL_CHARS || !url.startsWith(GitHubReleases.DOWNLOAD_URL_PREFIX)) return null
            if (!url.endsWith("/${AppReleaseCatalog.APK_ASSET}")) return null
            RuntimeValidation.requireHttpsUri(url, rejectPrivateHost = true)
            val bytes = integer(item.opt("bytes"))?.takeIf { it in 1..RuntimeLimits.MAX_COMPRESSED_BYTES } ?: return null
            val sha256 = item.opt("sha256") as? String ?: return null
            RuntimeValidation.requireSha256(sha256)
            val notes = item.opt("notes") as? String ?: return null
            if (notes.length > AppReleaseCatalog.MAX_NOTES_CHARS) return null
            AppReleaseCatalog.Release(version, url, bytes, sha256, notes).also {
                if (!catalog.isUpdateOf(installed, it)) return null
            }
        } else null
        return Snapshot(installed, channel, checkedAt, release)
    }

    private fun encode(snapshot: Snapshot): String {
        val json = JSONObject().put("schema", 4)
            .put("channel", snapshot.channel.id)
            .put("installedVersion", snapshot.installed.versionName)
            .put("installedVersionCode", snapshot.installed.versionCode)
            .put("checkedAt", snapshot.checkedAt)
        snapshot.available?.let { release ->
            json.put("available", JSONObject().put("version", release.version).put("url", release.url)
                .put("bytes", release.bytes).put("sha256", release.sha256).put("notes", release.notes))
        }
        return json.toString().also { check(it.length <= MAX_CACHE_CHARS) }
    }

    private fun integer(value: Any?): Long? = when (value) {
        is Int -> value.toLong()
        is Long -> value
        else -> null
    }?.takeIf { it in 0..9_007_199_254_740_991L }

    companion object {
        const val NO_UPDATE_TTL_MILLIS = 24 * 60 * 60 * 1000L
        const val MAX_CACHE_CHARS = 32 * 1024
        private const val LEGACY_SNAPSHOT_KEY = "snapshot"
        private var instance: AppUpdateCache? = null

        @Synchronized
        fun from(context: Context): AppUpdateCache {
            instance?.let { return it }
            val preferences = context.applicationContext.getSharedPreferences("dsh-app-update-cache", Context.MODE_PRIVATE)
            return AppUpdateCache(object : Storage {
                override fun read(key: String): String? = preferences.getString(key, null)
                override fun write(key: String, value: String) {
                    preferences.edit().putString(key, value).apply()
                }
            }).also { instance = it }
        }
    }
}
