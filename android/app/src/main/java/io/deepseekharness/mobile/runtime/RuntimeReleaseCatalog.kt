package io.deepseekharness.mobile.runtime

import org.json.JSONArray
import org.json.JSONObject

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

    /**
     * 可用版本条目，新的在前（GitHub 按发布时间倒序返回），最多 [MAX_ENTRIES] 条。
     *
     * 失败策略：目录取不到、目录不是 JSON 数组，一律抛 [RuntimeFailure] 让界面显示真实的失败；
     * 单个发布的清单**内容**不合格只跳过那一个发布。「取不到」和「没有可用版本」必须能区分开：
     * 把前者显示成后者，就是在编造一个让人以为已经查过了的事实。
     */
    fun list(): JSONArray {
        val releases = GitHubReleases.parse(catalogBytes())
        val entries = JSONArray()
        val seen = mutableSetOf<String>()
        for (release in releases) {
            if (entries.length() >= MAX_ENTRIES) break
            val asset = GitHubReleases.asset(release, MANIFEST_ASSET) ?: continue
            val manifest = manifestOrNull(asset) ?: continue
            // 清单里的 version 已被 RuntimeManifest.parse 钉成 `^[A-Za-z0-9._-]{1,96}$`（标识形态），
            // 兜底的 tag 侧也过同样的校验，所以条目里的 version 一定落在前端 IDENTIFIER_PATTERN 内。
            val version = if (manifest.version.isNotBlank()) {
                manifest.version
            } else {
                GitHubReleases.versionFromTag(release.tag) ?: continue
            }
            if (!seen.add(version)) continue
            entries.put(installableEntry(version, release, manifest, asset))
        }
        return entries
    }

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
                manifest.architecture != installed.architecture || manifest.rootfs.url.toString() != candidate.rootfs.url ||
                manifest.rootfs.sha256 != candidate.rootfs.sha256 || manifest.rootfs.compressedBytes != candidate.rootfs.bytes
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

        /** 列表上限：目录再长，界面也不该一次拿到无限多条。 */
        const val MAX_ENTRIES = 40

        /**
         * 「内容不合格」的失败码：跳过这一个发布即可。
         *
         * 其余 [RuntimeFailure]（网络、HTTP、TLS、重定向、文件系统）一律上抛——那些是「取不到」。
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
