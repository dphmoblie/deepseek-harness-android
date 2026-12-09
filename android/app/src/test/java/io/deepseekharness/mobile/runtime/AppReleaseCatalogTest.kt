package io.deepseekharness.mobile.runtime

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest

/** 应用自更新的纯 JVM 断言：注入固定 JSON，不联网、不碰 android.*。 */
class AppReleaseCatalogTest {
    private val installed = InstalledAppInfo(versionName = "0.2.0", versionCode = 22L)
    private val digest = "b".repeat(64)
    private val notes = "本次更新修复了若干问题。"

    private fun apkUrl(tag: String) = "${GitHubReleases.DOWNLOAD_URL_PREFIX}$tag/app-remote-release.apk"

    private fun release(
        tag: String,
        body: String = notes,
        size: Long? = 4096L,
        digest: String? = this.digest,
        url: String = apkUrl(tag),
        assetName: String = AppReleaseCatalog.APK_ASSET,
        extraAsset: JSONObject? = null,
    ): JSONObject {
        val assets = JSONArray()
        val apk = JSONObject()
            .put("name", assetName)
            .put("browser_download_url", url)
        digest?.let { apk.put("digest", "sha256:$it") }
        size?.let { apk.put("size", it) }
        assets.put(apk)
        extraAsset?.let { assets.put(it) }
        return JSONObject().put("tag_name", tag).put("body", body).put("assets", assets)
    }

    private fun catalog(vararg releases: JSONObject): AppReleaseCatalog {
        val array = JSONArray()
        releases.forEach { array.put(it) }
        val payload = array.toString().toByteArray()
        return AppReleaseCatalog { payload }
    }

    // ---- 版本号比较 ----

    @Test
    fun ordersBuildSuffixAfterTheBareVersionOfTheSameRelease() {
        val bare = AppUpdateVersion.parse("0.2.0")!!
        val build = AppUpdateVersion.parse("0.2.0-mobile-308")!!
        val next = AppUpdateVersion.parse("0.2.1-mobile-2")!!
        assertTrue(bare < build)
        assertTrue(build < next)
        // 前导 v 只影响原文，不影响排序；缺后缀就是序号 0。
        assertEquals(0, AppUpdateVersion.parse("v0.2.0-mobile-308")!!.compareTo(build))
        assertEquals(0, AppUpdateVersion.parse("0.2.0-mobile-0")!!.compareTo(bare))
        assertTrue(AppUpdateVersion.parse("0.2.1")!! > AppUpdateVersion.parse("0.2.0-mobile-999")!!)
    }

    @Test
    fun rejectsTagsOutsideTheAcceptedShape() {
        for (bad in listOf("", "0.2", "0.2.0.1", "0.2.0-mobile", "0.2.0-mobile-x", "0.2.0-rc.1", "nightly", "v")) {
            assertNull("tag=$bad 不该被当成应用版本", AppUpdateVersion.parse(bad))
        }
        assertEquals("0.2.0", AppUpdateVersion.parse(" v0.2.0 ")?.text)
    }

    // ---- 只有严格更新才出现 available ----

    @Test
    fun offersOnlyStrictlyNewerReleases() {
        assertNull(catalog(release("v0.2.0")).availableRelease(installed, AppUpdateChannel.BETA))
        assertNull(catalog(release("v0.1.9-mobile-9")).availableRelease(installed, AppUpdateChannel.BETA))
        // 稳定版不跟随同版本测试构建，避免更新完成后再次提示同版本。
        assertNull(catalog(release("v0.2.0-mobile-308")).availableRelease(installed, AppUpdateChannel.BETA))
        val preview = InstalledAppInfo(versionName = "0.2.0-mobile-7", versionCode = 23L)
        assertEquals("0.2.0-mobile-308", catalog(release("v0.2.0-mobile-308")).availableRelease(preview, AppUpdateChannel.BETA)?.version)
        // 多个可选时取最大的那个，而不是列表里最靠前的。
        val picked = catalog(release("v0.2.0-mobile-308"), release("v0.2.1-mobile-2"), release("v0.3.0"))
        assertEquals("0.3.0", picked.availableRelease(installed, AppUpdateChannel.BETA)?.version)
    }

    @Test
    fun offersTheFinalBuildOfTheSameVersionToAnInstalledPreviewBuild() {
        // 预览先出、正式版后发，序号反而更小（0）：没有这条收敛路径，装了
        // 0.2.13-mobile-5 的设备永远收不到 0.2.13，只能手动装包。
        val preview = InstalledAppInfo(versionName = "0.2.13-mobile-5", versionCode = 35L)
        val catalog = catalog(release("v0.2.13"))
        assertEquals("0.2.13", catalog.availableRelease(preview, AppUpdateChannel.STABLE)?.version)
        assertTrue(
            catalog.state(
                preview,
                installAllowed = true,
                available = catalog.availableRelease(preview, AppUpdateChannel.STABLE),
            ).has(AppReleaseCatalog.UPDATE_KEY),
        )
    }

    @Test
    fun keepsRefusingOlderVersionsAndOlderBuildsOfTheSameVersion() {
        val preview = InstalledAppInfo(versionName = "0.2.13-mobile-5", versionCode = 35L)
        assertNull(catalog(release("v0.2.12")).availableRelease(preview, AppUpdateChannel.BETA))
        assertNull(catalog(release("v0.2.13-mobile-4"), release("v0.2.12-mobile-77")).availableRelease(preview, AppUpdateChannel.BETA))
        // 测试版在场时仍挑序号更大的预览构建：预览通道继续跟随预览。
        val both = catalog(release("v0.2.13"), release("v0.2.13-mobile-9"))
        assertEquals("0.2.13-mobile-9", both.availableRelease(preview, AppUpdateChannel.BETA)?.version)
    }

    @Test
    fun keepsTheExistingOrderingForAStableInstall() {
        // 稳定版安装完成后，同版本正式版与测试版都不再算更新；只有更高版本才提示。
        val stable = InstalledAppInfo(versionName = "0.2.13", versionCode = 35L)
        assertNull(catalog(release("v0.2.13")).availableRelease(stable, AppUpdateChannel.BETA))
        assertNull(catalog(release("v0.2.13-mobile-9")).availableRelease(stable, AppUpdateChannel.BETA))
        assertEquals("0.2.14-mobile-1", catalog(release("v0.2.14-mobile-1")).availableRelease(stable, AppUpdateChannel.BETA)?.version)
    }

    @Test
    fun refusesToOfferAnUpdateWhenTheInstalledVersionCannotBeParsed() {
        // 读不出本机版本就证明不了「严格更新」，宁可什么都不提示。
        assertNull(catalog(release("v0.2.1-mobile-2")).availableRelease(InstalledAppInfo(AppReleaseCatalog.UNKNOWN_VERSION, 22L), AppUpdateChannel.BETA))
        assertNull(catalog(release("v0.2.1-mobile-2")).availableRelease(InstalledAppInfo("0.2.0-custom", 22L), AppUpdateChannel.BETA))
    }

    @Test
    fun keepsTheAvailableKeyOutOfThePayloadWhenThereIsNoUpdate() {
        val catalog = catalog(release("v0.2.0"))
        val state = catalog.state(
            installed,
            installAllowed = true,
            available = catalog.availableRelease(installed, AppUpdateChannel.STABLE),
        )
        assertFalse(state.has(AppReleaseCatalog.UPDATE_KEY))
        assertEquals("0.2.0", state.getString("installedVersion"))
        assertEquals(22L, state.getLong("installedVersionCode"))
        assertTrue(state.getBoolean("installAllowed"))
    }

    @Test
    fun reportsTheAvailableUpdateWithBytesDigestAndNotes() {
        val catalog = catalog(release("v0.2.1-mobile-2"))
        val state = catalog.state(
            installed,
            installAllowed = false,
            available = catalog.availableRelease(installed, AppUpdateChannel.BETA),
        )
        val available = state.getJSONObject(AppReleaseCatalog.UPDATE_KEY)
        assertEquals("0.2.1-mobile-2", available.getString("version"))
        assertEquals(4096L, available.getLong("bytes"))
        assertEquals(digest, available.getString("sha256"))
        assertEquals(notes, available.getString("notes"))
        assertFalse(state.getBoolean("installAllowed"))
        // 下载地址只留在原生侧，不进桥载荷。
        assertFalse(available.has("url"))
    }

    @Test
    fun appUpdatesAlwaysSelectTheLauncherOnlyApkWhenBothApksArePublished() {
        val tag = "v0.2.1"
        val remoteAsset = JSONObject()
            .put("name", AppReleaseCatalog.APK_ASSET)
            .put("browser_download_url", apkUrl(tag))
            .put("size", 1024L)
            .put("digest", "sha256:${"c".repeat(64)}")
        val catalog = catalog(release(tag, assetName = "app-release.apk",
            url = "${GitHubReleases.DOWNLOAD_URL_PREFIX}$tag/app-release.apk", extraAsset = remoteAsset))

        val update = catalog.availableRelease(installed, AppUpdateChannel.STABLE)!!
        assertEquals(remoteAsset.getString("browser_download_url"), update.url)
        assertEquals(1024L, update.bytes)
        assertEquals("c".repeat(64), update.sha256)
    }

    @Test
    fun fullOnlyReleasesNeverBecomeAnAppUpdateFallback() {
        val fullOnly = release("v0.3.0", assetName = "app-release.apk",
            url = "${GitHubReleases.DOWNLOAD_URL_PREFIX}v0.3.0/app-release.apk")
        assertNull(catalog(fullOnly).availableRelease(installed, AppUpdateChannel.STABLE))
        assertEquals("0.2.1", catalog(fullOnly, release("v0.2.1"))
            .availableRelease(installed, AppUpdateChannel.STABLE)?.version)
    }

    @Test
    fun latestStableLookupAlsoRequiresTheLauncherOnlyApk() {
        val releases = JSONArray()
        repeat(GitHubReleases.MAX_RELEASES) { releases.put(JSONObject()) }
        val tag = "v0.2.1"
        var latest = release(tag)
        val catalog = AppReleaseCatalog(
            latestStableRelease = {
                GitHubReleases.parseSingleRelease(latest.toString().toByteArray())
            },
            catalogBytes = { releases.toString().toByteArray() },
        )

        assertEquals(apkUrl(tag), catalog.availableRelease(installed, AppUpdateChannel.STABLE)?.url)
        latest = release(tag, assetName = "app-release.apk",
            url = "${GitHubReleases.DOWNLOAD_URL_PREFIX}$tag/app-release.apk")
        assertNull(catalog.availableRelease(installed, AppUpdateChannel.STABLE))
    }

    // ---- 更新频道 ----

    @Test
    fun stableChannelNeverOffersBetaBuildsToAStableInstall() {
        // 同一份目录：stable 看不到任何测试构建，beta 照常选中。
        val catalog = catalog(release("v0.2.1-mobile-2"))
        assertNull(catalog.availableRelease(installed, AppUpdateChannel.STABLE))
        assertEquals("0.2.1-mobile-2", catalog.availableRelease(installed, AppUpdateChannel.BETA)?.version)
    }

    @Test
    fun stableChannelPicksTheNewestStableNotTheNewestBuild() {
        val catalog = catalog(release("v0.2.1"), release("v0.2.2-mobile-3"))
        assertEquals("0.2.1", catalog.availableRelease(installed, AppUpdateChannel.STABLE)?.version)
        assertEquals("0.2.2-mobile-3", catalog.availableRelease(installed, AppUpdateChannel.BETA)?.version)
    }

    @Test
    fun findsTheLatestStableReleaseBeyondThePreviewWindow() {
        val previews = JSONArray().put(JSONObject())
        val latestPreview = GitHubReleases.MAX_RELEASES - 1
        repeat(latestPreview) { previews.put(release("v0.3.0-mobile-${it + 1}")) }
        val stable = release("v0.2.1").toString().toByteArray()
        var latestChecks = 0
        val catalog = AppReleaseCatalog(
            latestStableRelease = {
                latestChecks++
                GitHubReleases.parseSingleRelease(stable)
            },
            catalogBytes = { previews.toString().toByteArray() },
        )

        assertEquals("0.2.1", catalog.availableRelease(installed, AppUpdateChannel.STABLE)?.version)
        assertEquals("0.3.0-mobile-$latestPreview", catalog.availableRelease(installed, AppUpdateChannel.BETA)?.version)
        assertEquals(1, latestChecks)
    }

    @Test
    fun stableChannelMergesLatestStableWhenTheWindowAlreadyHasAnOlderStable() {
        val releases = JSONArray().put(release("v0.3.0"))
        repeat(GitHubReleases.MAX_RELEASES - 1) { index -> releases.put(release("v0.3.0-mobile-" + (index + 1))) }
        var latestChecks = 0
        val catalog = AppReleaseCatalog(
            latestStableRelease = { latestChecks++; GitHubReleases.parseSingleRelease(release("v0.4.0").toString().toByteArray()) },
            catalogBytes = { releases.toString().toByteArray() },
        )
        assertEquals("0.4.0", catalog.availableRelease(installed, AppUpdateChannel.STABLE)?.version)
        assertEquals(1, latestChecks)
    }

    @Test
    fun extraStableLookupFailurePreservesAnAvailableCatalogCandidate() {
        val releases = JSONArray().put(release("v0.3.0"))
        repeat(GitHubReleases.MAX_RELEASES - 1) { releases.put(JSONObject()) }
        val catalog = AppReleaseCatalog(
            latestStableRelease = { throw RuntimeFailure("DOWNLOAD_TIMEOUT", "更新查询超时") },
            catalogBytes = { releases.toString().toByteArray() },
        )

        assertEquals("0.3.0", catalog.availableRelease(installed, AppUpdateChannel.STABLE)?.version)
        val current = InstalledAppInfo(versionName = "0.3.0", versionCode = 30L)
        val failure = assertThrows(RuntimeFailure::class.java) {
            catalog.availableRelease(current, AppUpdateChannel.STABLE)
        }
        assertEquals("DOWNLOAD_TIMEOUT", failure.code)
    }

    @Test
    fun stableChannelStillConvergesAPreviewInstallToTheSameVersionStable() {
        // 收敛路径与频道正交：切回正式版频道后仍能收到同版本正式版与更高正式版。
        val preview = InstalledAppInfo(versionName = "0.2.13-mobile-5", versionCode = 35L)
        assertEquals("0.2.13", catalog(release("v0.2.13")).availableRelease(preview, AppUpdateChannel.STABLE)?.version)
        assertEquals("0.2.14", catalog(release("v0.2.14")).availableRelease(preview, AppUpdateChannel.STABLE)?.version)
    }

    @Test
    fun stableChannelIgnoresNewerBetaBuildsForAPreviewInstall() {
        // 预览安装在 stable 频道下不收任何测试构建，哪怕它更新。
        val preview = InstalledAppInfo(versionName = "0.2.13-mobile-5", versionCode = 35L)
        val catalog = catalog(release("v0.2.13-mobile-9"), release("v0.2.14-mobile-1"))
        assertNull(catalog.availableRelease(preview, AppUpdateChannel.STABLE))
    }

    @Test
    fun unknownChannelIdentifiersFallBackToStable() {
        // fromId 只认两个合法值；load 把 null 映射成 DEFAULT（需要 Context，不在纯 JVM 覆盖）。
        assertNull(AppUpdateChannel.fromId(null))
        assertNull(AppUpdateChannel.fromId(""))
        assertNull(AppUpdateChannel.fromId("nightly"))
        assertEquals(AppUpdateChannel.STABLE, AppUpdateChannel.DEFAULT)
        assertEquals(AppUpdateChannel.STABLE, AppUpdateChannel.fromId("stable"))
        assertEquals(AppUpdateChannel.BETA, AppUpdateChannel.fromId("beta"))
    }

    @Test
    fun channelBackupAcceptsOnlyTheTwoPersistedValues() {
        assertEquals(AppUpdateChannel.STABLE, AppUpdateChannel.parseBackup(" stable\n"))
        assertEquals(AppUpdateChannel.BETA, AppUpdateChannel.parseBackup("beta"))
        assertNull(AppUpdateChannel.parseBackup("nightly"))
        assertNull(AppUpdateChannel.parseBackup(null))
    }

    @Test
    fun unsetChannelDefaultsToBetaForInstalledPreviewBuildsAndStableOtherwise() {
        assertEquals(AppUpdateChannel.BETA, AppUpdateChannel.defaultForInstalled("0.4.6-mobile-690"))
        assertEquals(AppUpdateChannel.STABLE, AppUpdateChannel.defaultForInstalled("0.4.6"))
        assertEquals(AppUpdateChannel.STABLE, AppUpdateChannel.defaultForInstalled(null))
        assertEquals(AppUpdateChannel.STABLE, AppUpdateChannel.defaultForInstalled("unknown"))
        assertEquals(AppUpdateChannel.STABLE, AppUpdateChannel.defaultForInstalled("0.4.6-custom"))
    }

    // ---- 更新说明 ----

    @Test
    fun truncatesNotesToTheFrontendLimitAndTrimsTheEdges() {
        assertEquals(4000, AppReleaseCatalog.MAX_NOTES_CHARS)
        val long = "更".repeat(AppReleaseCatalog.MAX_NOTES_CHARS + 120)
        val available = catalog(release("v0.2.1", body = "\n  $long  \n")).availableRelease(installed, AppUpdateChannel.STABLE)!!
        assertEquals(AppReleaseCatalog.MAX_NOTES_CHARS, available.notes.length)
        assertTrue(available.notes.startsWith("更"))
        assertEquals("没有正文", catalog(release("v0.2.1", body = "  没有正文  ")).availableRelease(installed, AppUpdateChannel.STABLE)!!.notes)
        // 恰好等于上限时不能少一个字。
        val exact = "更".repeat(AppReleaseCatalog.MAX_NOTES_CHARS)
        assertEquals(AppReleaseCatalog.MAX_NOTES_CHARS, catalog(release("v0.2.1", body = exact)).availableRelease(installed, AppUpdateChannel.STABLE)!!.notes.length)
    }

    // ---- 资产校验 ----

    @Test
    fun requiresAWellFormedSha256DigestOnTheApkAsset() {
        for (bad in listOf("c".repeat(63), "C".repeat(64), "c".repeat(65), "z".repeat(64), "", null)) {
            assertNull("digest=$bad 的包不该被当成可用更新", catalog(release("v0.2.1", digest = bad)).availableRelease(installed, AppUpdateChannel.STABLE))
        }
    }

    @Test
    fun requiresAnApkAssetWithAUsableSize() {
        val tooBig = RuntimeLimits.MAX_COMPRESSED_BYTES + 1
        for (bad in listOf<Long?>(0L, -1L, tooBig, null)) {
            assertNull("size=$bad 的包不该被当成可用更新", catalog(release("v0.2.1", size = bad)).availableRelease(installed, AppUpdateChannel.STABLE))
        }
        assertEquals(1L, catalog(release("v0.2.1", size = 1L)).availableRelease(installed, AppUpdateChannel.STABLE)?.bytes)
        assertNull(catalog(release("v0.2.1", assetName = "app-debug.apk")).availableRelease(installed, AppUpdateChannel.STABLE))
    }

    @Test
    fun dropsApkAssetsWhoseDownloadUrlIsNotThisRepository() {
        val foreign = catalog(release("v0.2.1", url = "https://example.com/app-release.apk"))
        assertNull(foreign.availableRelease(installed, AppUpdateChannel.STABLE))
        val plainHttp = catalog(release("v0.2.1", url = "http://github.com/dphmoblie/deepseek-harness-android/releases/download/v0.2.1/app-release.apk"))
        assertNull(plainHttp.availableRelease(installed, AppUpdateChannel.STABLE))
    }

    @Test
    fun ignoresReleasesWhoseTagIsNotAnAppVersion() {
        assertNull(catalog(release("nightly")).availableRelease(installed, AppUpdateChannel.STABLE))
        assertNull(catalog(release("v0.2.1-rc.1")).availableRelease(installed, AppUpdateChannel.STABLE))
    }

    // ---- 落地目录 ----

    @Test
    fun commitTurnsThePartialDownloadIntoTheOnlyRetainedApk() {
        withCacheDir { cacheDir ->
            val partial = AppUpdateStorage.partialFile(cacheDir, "0.2.1-mobile-2", digest)
            partial.writeBytes(byteArrayOf(1, 2, 3))
            val older = AppUpdateStorage.partialFile(cacheDir, "0.2.0-mobile-308", digest)
            older.writeBytes(byteArrayOf(9))
            val legacy = File(AppUpdateStorage.prepare(cacheDir), "app-release-0.2.1-mobile-2.apk")
            legacy.writeBytes(byteArrayOf(9))

            val apk = AppUpdateStorage.commit(cacheDir, "0.2.1-mobile-2", digest)

            assertEquals("app-release-0.2.1-mobile-2-$digest.apk", apk.name)
            assertEquals(3, apk.readBytes().size)
            assertFalse(partial.exists())
            assertFalse(older.exists())
            assertFalse(legacy.exists())
            assertEquals(apk.name, AppUpdateStorage.downloaded(cacheDir, "0.2.1-mobile-2", digest)?.name)
            assertNull(AppUpdateStorage.downloaded(cacheDir, "0.2.2", digest))
        }
    }

    @Test
    fun sameVersionApksWithDifferentDigestsNeverShareAResumeFileOrInstalledCandidate() {
        withCacheDir { cacheDir ->
            val remoteDigest = "c".repeat(64)
            val embeddedPartial = AppUpdateStorage.partialFile(cacheDir, "0.2.1", digest)
            embeddedPartial.writeBytes(byteArrayOf(1))
            val remotePartial = AppUpdateStorage.partialFile(cacheDir, "0.2.1", remoteDigest)
            assertFalse(remotePartial.exists())
            assertEquals(embeddedPartial, AppUpdateStorage.partialFile(cacheDir, "0.2.1", digest))
            assertEquals(1, embeddedPartial.readBytes().size)
            remotePartial.writeBytes(byteArrayOf(2, 3))

            val remoteApk = AppUpdateStorage.commit(cacheDir, "0.2.1", remoteDigest)

            assertEquals(remoteApk, AppUpdateStorage.downloaded(cacheDir, "0.2.1", remoteDigest))
            assertNull(AppUpdateStorage.downloaded(cacheDir, "0.2.1", digest))
            assertFalse(embeddedPartial.exists())
            assertFalse(remotePartial.exists())
        }
    }

    @Test
    fun neverTreatsAHalfDownloadedFileAsAnInstallableUpdate() {
        withCacheDir { cacheDir ->
            AppUpdateStorage.partialFile(cacheDir, "0.2.1", digest).writeBytes(byteArrayOf(1))
            assertNull(AppUpdateStorage.downloaded(cacheDir, "0.2.1", digest))
            assertNull(AppUpdateStorage.downloaded(File(cacheDir, "not-created-yet"), "0.2.1", digest))
        }
    }

    @Test
    fun refusesToCommitAnUpdateThatWasNeverDownloaded() {
        withCacheDir { cacheDir ->
            val failure = assertThrows(RuntimeFailure::class.java) { AppUpdateStorage.commit(cacheDir, "0.2.1", digest) }
            assertEquals("APP_UPDATE_FILE_MISSING", failure.code)
        }
    }

    @Test
    fun refusesVersionsThatCouldEscapeTheDownloadDirectory() {
        withCacheDir { cacheDir ->
            val failure = assertThrows(RuntimeFailure::class.java) { AppUpdateStorage.partialFile(cacheDir, "../0.2.1", digest) }
            assertEquals("APP_UPDATE_VERSION_INVALID", failure.code)
        }
    }

    // ---- 安装前检查 ----

    @Test
    fun refusesInstallWithoutTheUnknownSourcesPermission() {
        withCacheDir { cacheDir ->
            AppUpdateStorage.partialFile(cacheDir, "0.2.1", digest).writeBytes(byteArrayOf(1))
            val apk = AppUpdateStorage.commit(cacheDir, "0.2.1", digest)
            val failure = assertThrows(RuntimeFailure::class.java) {
                AppUpdateInstallPolicy.requireInstallable(installAllowed = false, apk = apk, release = downloadedRelease())
            }
            assertEquals("APP_UPDATE_INSTALL_PERMISSION", failure.code)
            // 授权后同一个文件就能交给系统安装器：被拦下的是权限，不是文件。
            assertEquals(apk, AppUpdateInstallPolicy.requireInstallable(installAllowed = true, apk = apk, release = downloadedRelease()))
        }
    }

    @Test
    fun refusesInstallWhenTheApkIsMissing() {
        withCacheDir { cacheDir ->
            val failure = assertThrows(RuntimeFailure::class.java) {
                AppUpdateInstallPolicy.requireInstallable(installAllowed = true, apk = null, release = downloadedRelease())
            }
            assertEquals("APP_UPDATE_FILE_MISSING", failure.code)
            val gone = File(cacheDir, "app-release-0.2.1.apk")
            assertThrows(RuntimeFailure::class.java) {
                AppUpdateInstallPolicy.requireInstallable(installAllowed = true, apk = gone, release = downloadedRelease())
            }
        }
    }

    @Test
    fun neverSubstitutesAnOldOrOtherChannelApkForTheCurrentRelease() {
        withCacheDir { cacheDir ->
            AppUpdateStorage.partialFile(cacheDir, "0.2.3-mobile-1", digest).writeBytes(byteArrayOf(1))
            AppUpdateStorage.commit(cacheDir, "0.2.3-mobile-1", digest)
            for (version in listOf("0.2.2", "0.2.4")) {
                val failure = assertThrows(RuntimeFailure::class.java) {
                    AppUpdateInstallPolicy.requireInstallable(
                        true, AppUpdateStorage.downloaded(cacheDir, version, digest), downloadedRelease(version = version),
                    )
                }
                assertEquals("APP_UPDATE_FILE_MISSING", failure.code)
            }
        }
    }

    @Test
    fun revalidatesTheDownloadedApkSizeAndDigestBeforeInstalling() {
        withCacheDir { cacheDir ->
            AppUpdateStorage.partialFile(cacheDir, "0.2.1", digest).writeBytes(byteArrayOf(1))
            val apk = AppUpdateStorage.commit(cacheDir, "0.2.1", digest)
            val release = downloadedRelease()
            apk.writeBytes(byteArrayOf(1, 2))
            assertEquals("APP_UPDATE_SIZE_INVALID", assertThrows(RuntimeFailure::class.java) {
                AppUpdateInstallPolicy.requireInstallable(true, apk, release)
            }.code)
            apk.writeBytes(byteArrayOf(2))
            assertEquals("APP_UPDATE_DIGEST_MISMATCH", assertThrows(RuntimeFailure::class.java) {
                AppUpdateInstallPolicy.requireInstallable(true, apk, release)
            }.code)
            apk.writeBytes(byteArrayOf(1))
            assertEquals(apk, AppUpdateInstallPolicy.requireInstallable(true, apk, release))
        }
    }

    @Test
    fun updateActionsRequireTheCurrentlyDisplayedVersionAndDigest() {
        val release = downloadedRelease()
        assertEquals(release, AppUpdateInstallPolicy.requireCandidate(release, release.version, release.sha256))
        for ((current, version, digest) in listOf(
            Triple(release, "0.2.0", release.sha256),
            Triple(release, release.version, "c".repeat(64)),
            Triple(null, release.version, release.sha256),
        )) {
            assertEquals("APP_UPDATE_CANDIDATE_CHANGED", assertThrows(RuntimeFailure::class.java) {
                AppUpdateInstallPolicy.requireCandidate(current, version, digest)
            }.code)
        }
    }

    private fun downloadedRelease(version: String = "0.2.1") = AppReleaseCatalog.Release(
        version, apkUrl("v$version"), 1L,
        MailboxDigest.hex(MessageDigest.getInstance("SHA-256").digest(byteArrayOf(1))), "",
    )

    /** 建一个临时 cacheDir，用完删掉；单测不落任何持久状态。 */
    private fun withCacheDir(block: (File) -> Unit) {
        val cacheDir = Files.createTempDirectory("app-updates").toFile()
        try {
            block(cacheDir)
        } finally {
            cacheDir.deleteRecursively()
        }
    }
}
