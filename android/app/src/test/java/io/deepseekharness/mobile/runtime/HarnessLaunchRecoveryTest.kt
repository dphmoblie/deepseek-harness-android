package io.deepseekharness.mobile.runtime

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class HarnessLaunchRecoveryTest {
    @get:Rule val temp = TemporaryFolder()
    private val selected = "0.3.0-rc.4"

    @Test
    fun healthyPackageStartsWithoutVerification() {
        val result = HarnessLaunchRecovery.launch(selected, { false }, { error("unexpected scan") }) { "running" }
        assertEquals("running", result)
    }

    @Test
    fun packageFailureTriggersOneRepairAndAtMostOneRetry() {
        val events = mutableListOf<String>()
        val error = assertThrows(RuntimeFailure::class.java) {
            HarnessLaunchRecovery.launch(selected, { false }, { events += "repair" }) {
                events += "launch"
                throw RuntimeFailure("HARNESS_MODULE_MISSING", "缺少模块")
            }
        }
        assertEquals("HARNESS_MODULE_MISSING", error.code)
        assertEquals(listOf("launch", "repair", "launch"), events)
    }

    @Test
    fun unrelatedFailuresAndBundledLaunchNeverInspectTheIndependentPackage() {
        for ((version, code) in listOf(
            selected to "HARNESS_PORT_IN_USE", selected to RuntimeSupervisor.START_CANCELLED_CODE,
            selected to "HARNESS_START_FAILED", selected to "HARNESS_START_INTERRUPTED",
            selected to "HARNESS_START_TIMEOUT", selected to "HARNESS_AUTH_UNAVAILABLE",
            selected to "PROOT_PTRACE_DENIED", HarnessVersions.BUNDLED to "HARNESS_EXITED",
        )) {
            val failure = assertThrows(RuntimeFailure::class.java) {
                HarnessLaunchRecovery.launch(version, { false }, { error("unexpected scan") }) { throw RuntimeFailure(code, code) }
            }
            assertEquals(code, failure.code)
        }
    }

    @Test
    fun profileErrorsAndTimeoutsNeverCountAsBrokenPackages() {
        val malformed = "HARNESS_PACKAGE_INVALID"
        assertEquals(malformed, HarnessVersions.packageFailureCode(malformed, timedOut = false, preparing = false))
        assertEquals("HARNESS_PREPARE_FAILED", HarnessVersions.packageFailureCode(malformed, timedOut = false, preparing = true))
        assertEquals("HARNESS_PACKAGE_TIMEOUT", HarnessVersions.packageFailureCode(malformed, timedOut = true, preparing = true))
        assertEquals("HARNESS_PACKAGE_FAILED", HarnessVersions.packageFailureCode("unknown", timedOut = false, preparing = false))
        for (code in listOf("HARNESS_PACKAGE_INVALID", "HARNESS_ABI_MISMATCH", "HARNESS_PREPARE_FAILED")) {
            var fallback = false
            val result = runCatching {
                HarnessLaunchRecovery.checkOrFallback({ false }, { fallback = true }) { throw RuntimeFailure(code, code) }
            }
            assertEquals(code != "HARNESS_PREPARE_FAILED", fallback)
            assertEquals(fallback, result.isSuccess)
        }
    }

    @Test
    fun cancelledIdleSnapshotIsNotSuccessfulEvenOnRetry() {
        for (retry in listOf(false, true)) {
            var stopped = false
            var repaired = false
            val failure = assertThrows(RuntimeFailure::class.java) {
                HarnessLaunchRecovery.launch(selected, { stopped }, { repaired = true }) {
                    if (retry && !repaired) throw RuntimeFailure("HARNESS_EXITED", "提前退出")
                    stopped = true
                    RuntimePhase.READY
                }
            }
            assertEquals(RuntimeSupervisor.START_CANCELLED_CODE, failure.code)
            assertEquals(retry, repaired)
        }
    }

    @Test
    fun onlyConfirmedDamageCanChangeTheDefaultAndNeverDuringAnExplicitSwitch() {
        for (code in listOf("HARNESS_INTEGRITY_INVALID", "HARNESS_PACKAGE_TIMEOUT", "HARNESS_PROFILE_CONFLICT")) {
            for (switching in listOf(true, false)) {
                var bundled = false
                val result = runCatching {
                    HarnessLaunchRecovery.launch(
                        selected, { false }, { throw RuntimeFailure(code, code) },
                        if (switching) null else ({ bundled = true }),
                    ) {
                        if (!bundled) throw RuntimeFailure("HARNESS_EXITED", "提前退出")
                        "running"
                    }
                }
                assertEquals(!switching && code == "HARNESS_INTEGRITY_INVALID", bundled)
                if (bundled) assertEquals("running", result.getOrThrow())
                else assertEquals(code, (result.exceptionOrNull() as RuntimeFailure).code)
            }
        }
    }

    @Test
    fun stopDuringRepairPreventsBothRetryAndFallback() {
        var cancelled = false
        var attempts = 0
        val failure = assertThrows(RuntimeFailure::class.java) {
            HarnessLaunchRecovery.launch(selected, { cancelled }, {
                cancelled = true
                throw RuntimeFailure("HARNESS_INTEGRITY_INVALID", "包损坏")
            }, { error("unexpected fallback") }) {
                attempts++
                throw RuntimeFailure("HARNESS_EXITED", "提前退出")
            }
        }
        assertEquals(RuntimeSupervisor.START_CANCELLED_CODE, failure.code)
        assertEquals(1, attempts)
    }

    @Test
    fun directLaunchRejectsMissingEntryWithoutParsingTheInventory() {
        val directory = temp.newFolder()
        File(directory, "inventory.json").writeText("未读取的清单")
        val entry = File(directory, "node_modules/@deepseek-ai/dsh/lib/bin.js")
        assertThrows(RuntimeFailure::class.java) { HarnessVersions.requireEntryFiles(directory) }
        requireNotNull(entry.parentFile).mkdirs()
        entry.writeText("entry")
        HarnessVersions.requireEntryFiles(directory)
        assertTrue(HarnessVersions.needsProfileRepair(directory))
    }
}
