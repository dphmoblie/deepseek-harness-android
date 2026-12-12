package io.deepseekharness.mobile.runtime

import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Callable
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * 运行时可用版本目录。
 *
 * 只认 GitHub 发布里的 `runtime-manifest.json`。这里**不再查 npm registry**：
 * 安装对象是 Android 运行时镜像（清单 + rootfs + 自定义入口），npm 上的 `@deepseek-ai/dsh`
 * 包版本装不进这台设备；两个源混在一起时界面会列出一些「点不动」的版本
 * （dsh 有版本号，却没有对应的安卓镜像可下），所以只留能真正下载并校验的那一个源。
 *
 * 官方发布不等于已通过 Android 验证；这里只为「有受校验清单」的构建提供下载入口。
 * `manifestUrl` / `manifestSha256` 是**同源摘要校验**（GitHub 为资产提供的 digest）：
 * 它证明下载到的清单与这次发布的资产一致，**不是供应链签名**，也不证明发布者是谁。
 */
class RuntimeReleaseCatalog internal constructor(
    private val catalogBytes: () -> ByteArray,
    private val releaseByVersion: (String) -> GitHubReleases.Release?,
    private val fetchManifest: (GitHubReleases.Asset) -> RuntimeManifest,
) {
    constructor(http: RuntimeHttp = RuntimeHttp()) : this(
        catalogBytes = { http.catalogBytes(GitHubReleases.URL) },
        releaseByVersion = http::releaseByVersion,
        fetchManifest = { asset ->
            val uri = RuntimeValidation.requireHttpsUri(asset.url, rejectPrivateHost = true)
            RuntimeManifest.parse(http.downloadBytes(uri, asset.sha256, RuntimeLimits.MAX_MANIFEST_BYTES), uri.host)
        },
    )

    data class Listing(val entries: JSONArray, val partial: Boolean)

    /** 手动下载不按已安装版本过滤。单份清单取不到时保留其它已校验项，全部取不到则报错。 */
    fun list(): Listing {
        val tasks = GitHubReleases.parse(catalogBytes()).mapNotNull { release ->
            val asset = GitHubReleases.asset(release, MANIFEST_ASSET) ?: return@mapNotNull null
            val rootfs = GitHubReleases.asset(release, ROOTFS_ASSET) ?: return@mapNotNull null
            if (rootfs.bytes !in 1..RuntimeLimits.MAX_COMPRESSED_BYTES) return@mapNotNull null
            Callable {
                val manifest = manifestOrNull(asset) ?: return@Callable null
                if (!matchesArchive(manifest, rootfs)) return@Callable null
                installableEntry(manifest.version, release, manifest, asset)
            }
        }
        // invokeAll 按提交顺序返回；慢清单不能让整页串行等待 20 次网络超时。
        val results = try {
            manifestWorkers.invokeAll(tasks, 30, TimeUnit.SECONDS)
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            throw RuntimeFailure("RELEASE_CATALOG_FAILED", "版本目录读取已中断", error)
        }
        val entries = JSONArray()
        val seen = mutableSetOf<String>()
        var failure: RuntimeFailure? = null
        for (result in results) {
            if (result.isCancelled) {
                if (failure == null) failure = RuntimeFailure("DOWNLOAD_TIMEOUT", "版本清单读取超时")
                continue
            }
            val entry = try {
                result.get()
            } catch (error: ExecutionException) {
                val cause = error.cause as? RuntimeFailure ?: throw error
                if (failure == null) failure = cause
                continue
            } ?: continue
            if (seen.add(entry.getString("version"))) entries.put(entry)
            if (entries.length() >= MAX_ENTRIES) break
        }
        if (entries.length() == 0 && failure != null) throw failure
        return Listing(entries, partial = failure != null)
    }

    private fun matchesArchive(manifest: RuntimeManifest, rootfs: GitHubReleases.Asset): Boolean =
        manifest.rootfs.url.toString() == rootfs.url && manifest.rootfs.sha256 == rootfs.sha256 &&
            manifest.rootfs.compressedBytes == rootfs.bytes

    /**
     * 首页只提示正式版与独立运行时。相同基线下，先按正式版的发布时间分组，
     * 再按组内版本号排序，避免两种比较规则让三个版本互相成为更新。
     */
    fun checkUpdate(installed: RuntimeManifest): JSONArray {
        val catalog = GitHubReleases.parseCatalog(catalogBytes())
        val releases = catalog.releases.mapNotNull { release ->
            GitHubReleases.versionFromTag(release.tag)?.let { it to release }
        }.toMap().toMutableMap()
        val installedBase = RuntimeUpdatePolicy.numberedMobileBase(installed.version)
        val base = installedBase ?: installed.version
        val candidates = releases.mapNotNull { (version, release) -> candidateOrNull(version, release, installed) }
            .toMutableList()
        var lookupFailure: RuntimeFailure? = null
        fun loadMissingRelease(version: String): GitHubReleases.Release? {
            if (version in releases) return null
            val release = try {
                releaseByVersion(version)
            } catch (failure: RuntimeFailure) {
                if (lookupFailure == null) lookupFailure = failure
                return null
            }
            if (release != null) releases[version] = release
            return release
        }
        if (catalog.mayHaveMore) {
            // The stable release can itself be an update for an installed preview outside the list.
            if (installedBase != null || candidates.any { it.mobileBase == base }) {
                loadMissingRelease(base)?.let { release ->
                    candidateOrNull(base, release, installed)?.let(candidates::add)
                }
            }
            if (installedBase != null && candidates.any { it.version == base || it.mobileBase == base }) {
                loadMissingRelease(installed.version)
            }
        }
        val installedRelease = releases[installed.version]?.takeIf { release ->
            GitHubReleases.asset(release, ROOTFS_ASSET)?.sha256 == installed.rootfs.sha256
        }
        val installedAfterStable = installedBase != null &&
            isAfterStable(installedRelease, releases[installedBase])

        val newer = candidates.mapNotNull { candidate ->
            val sameBase = candidate.version == base || candidate.mobileBase == base
            if (sameBase && lookupFailure != null) return@mapNotNull null
            val stable = if (candidate.mobileBase == installed.version) installedRelease else releases[candidate.mobileBase]
            val afterStable = isAfterStable(candidate.release, stable)
            if (sameBase && installedBase != null &&
                (candidate.version == base || releases[base] != null) &&
                (releases[base]?.publishedAt == null || installedRelease?.publishedAt == null)
            ) return@mapNotNull null
            if (RuntimeUpdatePolicy.compareVersions(candidate.version, installed.version, afterStable, installedAfterStable) <= 0) {
                return@mapNotNull null
            }
            candidate to afterStable
        }.sortedWith { (left, leftAfterStable), (right, rightAfterStable) ->
            RuntimeUpdatePolicy.compareVersions(right.version, left.version, rightAfterStable, leftAfterStable)
        }

        for ((candidate) in newer) {
            val manifest = manifestOrNull(candidate.asset) ?: continue
            if (manifest.version != candidate.version || manifest.runtimeId != installed.runtimeId ||
                manifest.architecture != installed.architecture || !matchesArchive(manifest, candidate.rootfs)
            ) continue
            return JSONArray().put(installableEntry(candidate.version, candidate.release, manifest, candidate.asset))
        }
        lookupFailure?.let { throw it }
        return JSONArray()
    }

    private fun candidateOrNull(version: String, release: GitHubReleases.Release, installed: RuntimeManifest): Candidate? {
        if (RuntimeUpdatePolicy.numberedMobileBase(version) != null && release.hasApkAssets) return null
        val asset = GitHubReleases.asset(release, MANIFEST_ASSET) ?: return null
        val rootfs = GitHubReleases.asset(release, ROOTFS_ASSET) ?: return null
        if (rootfs.sha256 == installed.rootfs.sha256 || rootfs.bytes !in 1..RuntimeLimits.MAX_COMPRESSED_BYTES) return null
        return Candidate(version, release, asset, rootfs)
    }

    private data class Candidate(
        val version: String,
        val release: GitHubReleases.Release,
        val asset: GitHubReleases.Asset,
        val rootfs: GitHubReleases.Asset,
    ) {
        val mobileBase = RuntimeUpdatePolicy.numberedMobileBase(version)
    }

    private fun isAfterStable(release: GitHubReleases.Release?, stable: GitHubReleases.Release?): Boolean =
        stable?.publishedAt != null && release != null && !release.hasApkAssets &&
            release.publishedAt?.isAfter(stable.publishedAt) == true

    private fun manifestOrNull(asset: GitHubReleases.Asset): RuntimeManifest? = try {
        fetchManifest(asset)
    } catch (failure: RuntimeFailure) {
        if (failure.code !in CONTENT_REJECT_CODES) throw failure
        null
    }

    private fun installableEntry(
        version: String,
        release: GitHubReleases.Release,
        manifest: RuntimeManifest,
        asset: GitHubReleases.Asset,
    ): JSONObject = JSONObject().put("version", version)
        .put("notes", release.notes.trim().take(AppReleaseCatalog.MAX_NOTES_CHARS))
        .put("manifestUrl", asset.url)
        .put("manifestSha256", asset.sha256)
        .apply { manifest.dshVersion?.let { put("dshVersion", it) } }

    companion object {
        const val MANIFEST_ASSET = "runtime-manifest.json"
        private const val ROOTFS_ASSET = "rootfs.bundle"
        private val manifestWorkers = Executors.newFixedThreadPool(4)

        /** 列表上限：目录再长，界面也不该一次拿到无限多条。 */
        const val MAX_ENTRIES = 40

        /**
         * 「内容不合格」的失败码：跳过这一个发布即可。
         *
         * 其余 [RuntimeFailure]（网络、HTTP、TLS、重定向、文件系统）是「取不到」，交由调用方报告。
         */
        private val CONTENT_REJECT_CODES = setOf(
            "MANIFEST_INVALID",
            "MANIFEST_SIZE_INVALID",
            "MANIFEST_SCHEMA_UNSUPPORTED",
            "MANIFEST_DIGEST_MISMATCH",
            "ARCHITECTURE_UNSUPPORTED",
            "ENTRYPOINT_NOT_ALLOWED",
            "DOWNLOAD_HOST_NOT_ALLOWED",
            "DOWNLOAD_TOO_LARGE",
            "DIGEST_INVALID",
            "URL_INVALID",
            "URL_HOST_NOT_ALLOWED",
        )
    }
}
