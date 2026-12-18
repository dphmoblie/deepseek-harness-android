package io.deepseekharness.mobile.runtime

import java.io.File
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 无设备时固定恢复入口的接线；profile 未修复前不能丢掉重试依据。 */
class HarnessSwitchRecoveryContractTest {
    @Test
    fun unknownOrOldChromiumCanStillSwitchToBundled() {
        assertFalse(HarnessVersions.supportsIndependentFrontend(null))
        assertFalse(HarnessVersions.supportsIndependentFrontend(""))
        assertFalse(HarnessVersions.supportsIndependentFrontend("vendor-webview"))
        assertFalse(HarnessVersions.supportsIndependentFrontend("74.0.3729.185"))
        assertFalse(HarnessVersions.supportsIndependentFrontend("93.0.4577.82"))
        assertTrue(HarnessVersions.supportsIndependentFrontend("94.0.4606.85"))
        val manage = body("fun manageHarnessVersions(")
        val gate = manage.indexOf("target != HarnessVersions.BUNDLED && !harnessVersions.supportsIndependentFrontend()")
        assertTrue(gate in 0 until manage.indexOf("supervisor.stop()"))
        val start = body("fun startHarness(")
        assertTrue(start.contains("if (!harnessVersions.supportsIndependentFrontend()) useBundled()"))
        assertTrue(start.contains("HarnessVersions.fallBackToBundled(store)"))
    }

    @Test
    fun recoveryCommitsOnlyAfterProfileIsRebuilt() {
        val body = body("private fun recoverPendingHarnessSwitch(")
        val rollback = body.indexOf("rollbackSwitch()")
        val profile = body.indexOf("harnessVersions.prepareProfile()")
        val commit = body.indexOf("harnessVersions.commitSwitch()")
        assertTrue(rollback >= 0 && profile > rollback && commit > profile)
        val prepare = harnessBody("fun prepareProfile(")
        assertTrue(prepare.indexOf("requireLaunchable(version, cancelled)") in 0 until prepare.indexOf("run(\"prepare\""))
    }

    @Test
    fun coldHarnessAndUbuntuTerminalRecoverBeforeMountingTheSelectedPackage() {
        val start = body("fun startHarness(")
        assertTrue(start.lastIndexOf("recoverPendingHarnessSwitch(\"start\")") in
            0 until start.indexOf("harnessVersions.prepareForStart(selectedHarness, cancelled)"))
        assertFalse(start.contains("harnessVersions.prepareProfile()"))
        assertFalse(start.contains("runCatching { harnessVersions.rollbackSwitch"))
        val terminal = body("fun createTerminal(")
        assertTrue(terminal.indexOf("recoverPendingHarnessSwitch(\"terminal\")") in
            0 until terminal.indexOf("terminals.create("))
    }

    @Test
    fun verifiedPackageGetsItsOwnPreparationBudget() {
        val stages = StartupPackageStages()
        val seconds = TimeUnit.SECONDS
        stages.beginVerification(0)
        assertEquals(seconds.toNanos(300), stages.deadlineNanos())
        stages.beginPreparation(seconds.toNanos(299))
        stages.beginPreparation(seconds.toNanos(300))
        assertEquals(seconds.toNanos(479), stages.deadlineNanos())
    }

    @Test
    fun progressDrainedAfterVerificationTimeoutCannotSuppressFallback() {
        val stages = StartupPackageStages()
        stages.beginVerification(0)
        stages.beginPreparation(TimeUnit.SECONDS.toNanos(301))
        assertNull(stages.preparationDeadlineNanos)
    }

    @Test
    fun healthyLaunchAndSwitchDoNotRunFullVerificationBeforeStarting() {
        for (signature in listOf("fun beginSwitch(", "fun prepareForStart(")) {
            val source = harnessBody(signature)
            assertTrue(source.contains("requireLaunchable(version, cancelled)"))
            assertFalse(source.contains("verify("))
            assertFalse(source.contains("verifyAndPrepare"))
        }
        val launchable = harnessBody("private fun requireLaunchable(")
        val pending = launchable.indexOf("if (metadata.has(\"pendingAdaptation\") || metadata.has(\"pendingBridge\"))")
        assertTrue(pending in 0 until launchable.indexOf("run(\"verify\""))
        val switch = harnessBody("fun beginSwitch(")
        assertTrue(switch.indexOf("RuntimeModuleCache.invalidate(context)") in 0 until switch.indexOf("write(selection,"))
        for (signature in listOf("fun manageHarnessVersions(", "fun startHarness(")) {
            val source = body(signature)
            assertTrue(source.indexOf("HarnessLaunchRecovery.launch(") in 0 until source.indexOf("harnessVersions.verifyAfterFailure("))
        }
    }

    @Test
    fun failedSwitchKeepsItsRecoveryMarkerUntilTheOldProfileAndServiceAreRestored() {
        val manage = body("fun manageHarnessVersions(")
        val rollback = manage.indexOf("rollbackSwitch()")
        assertTrue(rollback >= 0)
        val profile = manage.indexOf("harnessVersions.prepareProfile()", rollback)
        val restart = manage.indexOf("if (wasRunning && !cancelled()) supervisor.startHarness(epoch)", rollback)
        val commit = manage.indexOf("if (rolledBack) harnessVersions.commitSwitch()", rollback)
        assertTrue(profile > rollback && restart > profile && commit > restart)
    }

    private fun body(signature: String): String {
        val relative = "src/main/java/io/deepseekharness/mobile/runtime/MobileRuntimeController.kt"
        val source = listOf(File(relative), File("app/$relative"), File("android/app/$relative"))
            .first { it.isFile }.readText()
        val start = source.indexOf(signature)
        assertTrue("找不到 $signature", start >= 0)
        return source.substring(start, source.indexOf("\n    }", start))
    }

    private fun harnessBody(signature: String): String {
        val relative = "src/main/java/io/deepseekharness/mobile/runtime/HarnessVersions.kt"
        val source = listOf(File(relative), File("app/$relative"), File("android/app/$relative"))
            .first { it.isFile }.readText()
        val start = source.indexOf(signature)
        assertTrue("找不到 $signature", start >= 0)
        return source.substring(start, source.indexOf("\n    }", start))
    }
}
