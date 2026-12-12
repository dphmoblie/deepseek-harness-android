package io.deepseekharness.mobile.runtime

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URI
import java.util.Collections

class RuntimeReleaseCatalogTest {
    private val stable = Release("0.4.8", "2026-12-08T09:38:44Z", 'a', hasApk = true)
    private val standalone = Release("0.4.8-mobile-759", "2026-12-08T12:45:03Z", 'b')
    private val requests = Collections.synchronizedList(mutableListOf<String>())
    private val tagLookups = mutableListOf<String>()

    @Test
    fun downloadListKeepsOlderReleasesInOrderAndSkipsDuplicatesAndMismatchedArchives() {
        val latest = Release("0.4.9", "2026-12-11T12:00:00Z", 'c')
        val older = Release("0.4.6", "2026-12-05T12:00:00Z", 'd')
        val oldest = Release("0.3.7", "2026-11-05T12:00:00Z", 'e')
        val mismatched = standalone.copy(manifestArchiveSize = 22)
        val listing = catalog(latest, stable, mismatched, older, stable, oldest).list()

        assertFalse(listing.partial)
        val rows = listing.entries
        assertEquals(listOf(latest, stable, older, oldest).map { it.version },
            (0 until rows.length()).map { rows.getJSONObject(it).getString("version") })
        assertEquals(oldest.manifestUrl, rows.getJSONObject(3).getString("manifestUrl"))
        assertEquals(MANIFEST_DIGEST, rows.getJSONObject(3).getString("manifestSha256"))
    }

    @Test
    fun failedManifestLeavesOtherDownloadsAvailableAndIsReportedWhenNoneRemain() {
        val timeout = RuntimeFailure("DOWNLOAD_TIMEOUT", "timeout")
        val unavailable = standalone.copy(failure = timeout)
        val rejected = Release("0.4.6", "2026-12-05T12:00:00Z", 'd',
            failure = RuntimeFailure("MANIFEST_DIGEST_MISMATCH", "invalid"))
        val listing = catalog(unavailable, stable, rejected).list()

        assertTrue(listing.partial)
        assertEquals(1, listing.entries.length())
        assertEquals(stable.version, listing.entries.getJSONObject(0).getString("version"))
        assertEquals(timeout, assertThrows(RuntimeFailure::class.java) { catalog(unavailable, rejected).list() })
        assertEquals(0, catalog(rejected).list().entries.length())
    }

    @Test
    fun offersTheSameBaseStandaloneUpdateRegardlessOfCatalogOrder() {
        val entries = catalog(stable, standalone).checkUpdate(stable.manifest())

        assertEquals(1, entries.length())
        val update = entries.getJSONObject(0)
        assertEquals(standalone.version, update.getString("version"))
        assertEquals(standalone.manifestUrl, update.getString("manifestUrl"))
        assertEquals(MANIFEST_DIGEST, update.getString("manifestSha256"))
        assertEquals(listOf(standalone.version), requests)
    }

    @Test
    fun skipsTheOlderStableReleaseAfterInstallingTheStandaloneUpdate() {
        val entries = catalog(stable, standalone).checkUpdate(standalone.manifest())

        assertEquals(0, entries.length())
        assertEquals(emptyList<String>(), requests)
    }

    @Test
    fun skipsSameBaseApkPreviewsEvenWhenTheyWerePublishedLater() {
        val apkPreview = standalone.copy(hasApk = true)

        assertEquals(0, catalog(stable, apkPreview).checkUpdate(stable.manifest()).length())
        assertEquals(emptyList<String>(), requests)
    }

    @Test
    fun requiresPublicationDatesForSameBaseStableAndMobileUpdates() {
        val preview = standalone.copy(publishedAt = "invalid timestamp")

        assertEquals(0, catalog(stable, preview).checkUpdate(stable.manifest()).length())
        assertEquals(0, catalog(standalone).checkUpdate(stable.manifest()).length())
        assertEquals(emptyList<String>(), requests)
    }

    @Test
    fun prefersNumericMobileRevisionsAndChecksOnlyPotentialUpdates() {
        val older = Release("0.4.8-mobile-76", "2026-12-08T12:48:03Z", 'c')
        val next = Release("0.4.8-mobile-1000", "2026-12-08T12:47:03Z", 'd')

        val intermediate = Release("0.4.8-mobile-761", "2026-12-08T12:49:03Z", 'e')
        val entries = catalog(older, stable, standalone, intermediate, next).checkUpdate(standalone.manifest())

        assertEquals(next.version, entries.getJSONObject(0).getString("version"))
        assertEquals(listOf(next.version), requests)
    }

    @Test
    fun rejectsUnchangedArchivesAndInconsistentManifestsBeforeOfferingAnUpdate() {
        val unchanged = Release("0.4.12", "2026-12-08T12:49:03Z", 'a')
        val wrongVersion = Release("0.4.11", "2026-12-08T12:48:03Z", 'c', manifestVersion = "0.4.9")
        val wrongArchive = Release("0.4.10", "2026-12-08T12:47:03Z", 'd', manifestArchiveSize = 22)
        val wrongRuntime = Release("0.4.9", "2026-12-08T12:46:03Z", 'e', manifestRuntimeId = "other")

        val entries = catalog(stable, unchanged, wrongVersion, wrongArchive, wrongRuntime, standalone)
            .checkUpdate(stable.manifest())

        assertEquals(standalone.version, entries.getJSONObject(0).getString("version"))
        assertEquals(listOf(wrongVersion.version, wrongArchive.version, wrongRuntime.version, standalone.version), requests)
    }

    @Test
    fun sameBasePublishedBeforeStableCannotStartAnUpdateCycle() {
        val earlyPreview = Release("0.4.8-mobile-760", "2026-12-08T08:00:00Z", 'c', hasApk = true)
        val earlyStandalone = Release("0.4.8-mobile-761", "2026-12-08T08:10:00Z", 'd')
        val catalog = catalog(earlyPreview, earlyStandalone, stable, standalone)

        for (installed in listOf(earlyPreview, earlyStandalone, stable)) {
            val entries = catalog.checkUpdate(installed.manifest())
            assertEquals(standalone.version, entries.getJSONObject(0).getString("version"))
        }
        assertEquals(0, catalog.checkUpdate(standalone.manifest()).length())

        val installed = standalone.manifest()
        val bundled = earlyPreview.manifest()
        assertFalse(RuntimeUpdatePolicy.isAvailable(
            installed.runtimeId, installed.version, installed.rootfs.sha256,
            bundled.runtimeId, bundled.version, bundled.rootfs.sha256,
        ))
    }

    @Test
    fun findsInstalledStableByTagOutsideTheBoundedCatalog() {
        val previewRows = previewRows(GitHubReleases.MAX_RELEASES - 1)
        val catalog = catalog(*(previewRows + standalone).toTypedArray(), tagFallback = listOf(stable))

        assertEquals(standalone.version, catalog.checkUpdate(stable.manifest()).getJSONObject(0).getString("version"))
        assertEquals(listOf(stable.version), tagLookups)
        assertEquals(listOf(standalone.version), requests)
    }

    @Test
    fun offersTheStableReleaseWhenItAndTheInstalledPreviewAreOutsideTheBoundedCatalog() {
        val installed = Release("0.4.8-mobile-750", "2026-12-08T08:00:00Z", 'd', hasApk = true)
        val catalog = catalog(
            *previewRows(GitHubReleases.MAX_RELEASES).toTypedArray(),
            tagFallback = listOf(stable, installed),
        )

        assertEquals(stable.version, catalog.checkUpdate(installed.manifest()).getJSONObject(0).getString("version"))
        assertEquals(listOf(stable.version, installed.version), tagLookups)
        assertEquals(listOf(stable.version), requests)
    }

    @Test
    fun failedTagLookupPreservesIndependentlyVerifiedUpdatesAndIsRetryableOtherwise() {
        val newerRelease = Release("0.4.9", "2026-12-08T13:00:00Z", 'd', hasApk = true)
        val lookupFailure = RuntimeFailure("DOWNLOAD_HTTP_ERROR", "tag lookup failed")
        val previewRows = previewRows(GitHubReleases.MAX_RELEASES - 2)
        val catalog = catalog(*(previewRows + standalone + newerRelease).toTypedArray(), lookupFailure = lookupFailure)
        assertEquals(newerRelease.version, catalog.checkUpdate(stable.manifest()).getJSONObject(0).getString("version"))
        assertEquals(listOf(stable.version), tagLookups)
        assertEquals(listOf(newerRelease.version), requests)

        val withoutNewerRelease = catalog(
            *(previewRows(GitHubReleases.MAX_RELEASES - 1) + standalone).toTypedArray(),
            lookupFailure = lookupFailure,
        )
        assertEquals(lookupFailure, assertThrows(RuntimeFailure::class.java) {
            withoutNewerRelease.checkUpdate(stable.manifest())
        })
    }

    private fun previewRows(count: Int): List<Release> = List(count) { index ->
        Release("0.4.8-mobile-${1000 + index}", "2026-12-08T12:00:00Z", 'c', hasApk = true)
    }

    private fun catalog(
        vararg releases: Release,
        tagFallback: List<Release> = emptyList(),
        lookupFailure: RuntimeFailure? = null,
    ): RuntimeReleaseCatalog = RuntimeReleaseCatalog(
        catalogBytes = { JSONArray(releases.map { it.toJson() }).toString().toByteArray() },
        releaseByVersion = { version ->
            tagLookups += version
            lookupFailure?.let { throw it }
            tagFallback.firstOrNull { it.version == version }?.let {
                GitHubReleases.parseSingleRelease(it.toJson().toString().toByteArray())
            }
        },
        fetchManifest = { asset ->
            val release = (releases.asList() + tagFallback).first { it.manifestUrl == asset.url }
            requests += release.version
            release.failure?.let { throw it }
            release.manifest()
        },
    )

    private data class Release(
        val version: String,
        val publishedAt: String,
        val digestChar: Char,
        val hasApk: Boolean = false,
        val manifestVersion: String = version,
        val manifestArchiveSize: Long = 10,
        val manifestRuntimeId: String = "ubuntu-24.04-arm64-deepseek-harness",
        val failure: RuntimeFailure? = null,
    ) {
        private val url = "${GitHubReleases.DOWNLOAD_URL_PREFIX}v$version"
        private val rootfsUrl = "$url/rootfs.bundle"
        private val rootfsDigest = digestChar.toString().repeat(64)
        val manifestUrl = "$url/runtime-manifest.json"

        fun toJson(): JSONObject {
            val assets = JSONArray()
                .put(asset("runtime-manifest.json", manifestUrl, MANIFEST_DIGEST, 512))
                .put(asset("rootfs.bundle", rootfsUrl, rootfsDigest, 10))
            // Even an APK without a usable download digest is still an APK release.
            if (hasApk) assets.put(JSONObject().put("name", "app-release.apk"))
            return JSONObject().put("tag_name", "v$version").put("published_at", publishedAt)
                .put("assets", assets)
        }

        fun manifest(): RuntimeManifest = RuntimeManifest(
            rawBytes = byteArrayOf(),
            runtimeId = manifestRuntimeId,
            version = manifestVersion,
            architecture = "arm64-v8a",
            rootfs = RootfsArtifact(URI(rootfsUrl), rootfsDigest, manifestArchiveSize, 20, RootfsCompression.GZIP),
            shellArgv = listOf("/bin/bash", "--login"),
            harnessArgv = listOf("/usr/local/bin/dsh", "web", "--host", "127.0.0.1", "--port", "3080"),
            harnessUri = URI("http://127.0.0.1:3080"),
            harnessPort = 3080,
        )

        private fun asset(name: String, url: String, hash: String, size: Long): JSONObject = JSONObject()
            .put("name", name).put("browser_download_url", url).put("digest", "sha256:$hash").put("size", size)
    }

    private companion object {
        val MANIFEST_DIGEST = "f".repeat(64)
    }
}
