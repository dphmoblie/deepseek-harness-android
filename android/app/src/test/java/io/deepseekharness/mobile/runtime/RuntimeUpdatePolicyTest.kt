package io.deepseekharness.mobile.runtime

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RuntimeUpdatePolicyTest {
    private val runtimeId = "ubuntu-24.04-arm64-deepseek-harness"

    @Test
    fun detectsNewerBundledReleaseOfTheSameRuntime() {
        assertTrue(
            RuntimeUpdatePolicy.isAvailable(
                runtimeId,
                "0.1.7",
                "a".repeat(64),
                runtimeId,
                "0.1.8",
                "b".repeat(64),
            ),
        )
    }

    @Test
    fun oauthFixPreviewUpgradesThePreviousStableRuntime() {
        assertTrue(RuntimeUpdatePolicy.isAvailable(runtimeId, "0.3.0", "a".repeat(64), runtimeId, "0.3.1-mobile-1", "b".repeat(64)))
        assertTrue(RuntimeUpdatePolicy.compareVersions("0.3.1", "0.3.1-mobile-1") > 0)
    }

    @Test
    fun previewBuildNumbersAreOrderedAcrossADigitBoundary() {
        val earlier = "0.4.6-mobile-999"
        val later = "0.4.6-mobile-1000"
        assertTrue(RuntimeUpdatePolicy.compareVersions(later, earlier) > 0)
        assertTrue(RuntimeUpdatePolicy.compareVersions(earlier, later) < 0)
        assertTrue(RuntimeUpdatePolicy.compareVersions("0.4.6", later) > 0)
    }

    @Test
    fun doesNotDowngradeANewerRemoteRelease() {
        assertFalse(
            RuntimeUpdatePolicy.isAvailable(
                runtimeId,
                "0.1.9",
                "a".repeat(64),
                runtimeId,
                "0.1.8",
                "b".repeat(64),
            ),
        )
    }

    @Test
    fun doesNotOfferUnorderedSameBaseBundledUpdatesOverAMobileRuntime() {
        val mobile = "0.4.8-mobile-759"
        val installedDigest = "a".repeat(64)
        val bundledDigest = "b".repeat(64)

        assertFalse(RuntimeUpdatePolicy.isAvailable(runtimeId, mobile, installedDigest, runtimeId, "0.4.8", bundledDigest))
        assertFalse(RuntimeUpdatePolicy.isAvailable(runtimeId, mobile, installedDigest, runtimeId, "0.4.8-mobile-760", bundledDigest))
        assertTrue(RuntimeUpdatePolicy.isAvailable(runtimeId, mobile, installedDigest, runtimeId, "0.4.9", bundledDigest))
        assertTrue(RuntimeUpdatePolicy.isAvailable(runtimeId, mobile, installedDigest, runtimeId, "0.4.9-mobile-761", bundledDigest))
    }

    @Test
    fun ignoresDifferentRuntimeIdsEqualVersionsAndUnavailableManifests() {
        assertFalse(RuntimeUpdatePolicy.isAvailable(runtimeId, "0.1.7", "a".repeat(64), "other", "0.1.8", "b".repeat(64)))
        assertFalse(RuntimeUpdatePolicy.isAvailable(runtimeId, "0.1.8", "a".repeat(64), runtimeId, "0.1.8", "b".repeat(64)))
        assertFalse(RuntimeUpdatePolicy.isAvailable(null, "0.1.7", "a".repeat(64), runtimeId, "0.1.8", "b".repeat(64)))
        assertFalse(RuntimeUpdatePolicy.isAvailable(runtimeId, "custom-label", "a".repeat(64), runtimeId, "0.1.8", "b".repeat(64)))
    }

    @Test
    fun comparesPrereleasesBeforeStableReleases() {
        assertTrue(RuntimeUpdatePolicy.compareVersions("0.1.8", "0.1.8-rc.6") > 0)
        assertTrue(
            RuntimeUpdatePolicy.compareVersions(
                "0.1.9-mobile-shizuku.5",
                "0.1.9-mobile-shizuku.4",
            ) > 0,
        )
        assertTrue(RuntimeUpdatePolicy.compareVersions("0.1.9", "0.1.10") < 0)
        assertTrue(RuntimeUpdatePolicy.compareVersions("2026.08.18", "2026.08.17") > 0)
        assertTrue(RuntimeUpdatePolicy.compareVersions("custom", "0.1.8") == 0)
    }
}
