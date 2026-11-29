package io.deepseekharness.mobile.runtime

import android.content.Context
import android.content.ContextWrapper
import android.content.SharedPreferences
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RuntimeMaintenanceRecoveryInstrumentedTest {
    @Test
    fun resetContinuesAfterUserHomeHasBeenStaged() = withStore { store, installer ->
        val preservedHome = File(store.runtimeParent, "preserve-$nonce/guest-home").apply { mkdirs() }
        File(preservedHome, "notes.txt").writeText("user data")
        store.currentRoot.mkdir()
        File(store.currentRoot, "runtime-file").writeText("runtime data")
        store.currentManifest.writeText("runtime manifest")
        val journal = File(store.runtimeParent, "promotion.pending").apply { writeText("$nonce\nreset\n") }

        assertTrue(installer.recoverPendingPromotion())
        assertFalse(store.currentRoot.exists())
        assertFalse(store.currentManifest.exists())
        assertEquals("user data", File(preservedHome, "notes.txt").readText())
        assertFalse(journal.exists())
        assertFalse(installer.recoverPendingPromotion())
    }

    @Test
    fun retainedVersionPublishesItsManifestAfterRootWasMoved() = withStore { store, installer ->
        store.retainedRoot.mkdir()
        File(store.retainedRoot, "runtime-file").writeText("previous runtime")
        store.backupManifest.writeText("previous manifest")
        val journal = File(store.runtimeParent, "promotion.pending").apply { writeText("$nonce\nretain\n") }

        assertTrue(installer.recoverPendingPromotion())
        assertEquals("previous runtime", File(store.retainedRoot, "runtime-file").readText())
        assertEquals("previous manifest", store.retainedManifest.readText())
        assertFalse(store.backupManifest.exists())
        assertFalse(journal.exists())
        assertFalse(installer.recoverPendingPromotion())
    }

    private fun withStore(action: (RuntimeStore, RuntimeInstaller) -> Unit) {
        val target = InstrumentationRegistry.getInstrumentation().targetContext
        val root = Files.createTempDirectory(target.cacheDir.toPath(), "runtime-maintenance-test-").toFile()
        val context = object : ContextWrapper(target) {
            override fun getApplicationContext(): Context = this
            override fun getNoBackupFilesDir(): File = root
            override fun getFilesDir(): File = root
            override fun getSharedPreferences(name: String, mode: Int): SharedPreferences =
                target.getSharedPreferences("runtime-test-${root.name}-$name", mode)
        }
        try {
            val store = RuntimeStore(context)
            store.runtimeParent.mkdir()
            action(store, RuntimeInstaller(store, RuntimeStatus(store)))
        } finally {
            root.deleteRecursively()
        }
    }

    private companion object {
        const val nonce = "123e4567-e89b-12d3-a456-426614174000"
    }
}
