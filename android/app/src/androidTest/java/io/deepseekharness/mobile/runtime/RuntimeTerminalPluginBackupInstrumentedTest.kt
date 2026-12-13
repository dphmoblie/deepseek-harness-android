package io.deepseekharness.mobile.runtime

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.nio.file.Files
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith

/** Exercises the real Android filesystem path used when preserving terminal plugins. */
@RunWith(AndroidJUnit4::class)
class RuntimeTerminalPluginBackupInstrumentedTest {
    @get:Rule
    val temporary = TemporaryFolder(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir)

    @Test
    fun resumesBackupAndRestoreWithFilesAlreadyMoved() {
        val root = Files.createTempDirectory(
            InstrumentationRegistry.getInstrumentation().targetContext.cacheDir.toPath(),
            "terminal-plugin-replay-test-",
        ).toFile()
        try {
            val runtimeParent = File(root, "runtime-parent").apply { mkdir() }
            val sourceRoot = File(root, "old-runtime").apply { mkdir() }
            val targetRoot = File(root, "new-runtime").apply { mkdir() }
            val modules = "root/.dsh/profiles/web/node_modules"
            val alreadyMoved = "$modules/first-plugin"
            val stillAtSource = "$modules/second-plugin"
            val handle = RuntimeTerminalPluginBackup.handle(runtimeParent, "123e4567-e89b-12d3-a456-426614174000")
            File(handle.directory, alreadyMoved).apply { mkdirs() }
            File(sourceRoot, stillAtSource).apply { mkdirs() }
            File(handle.directory, "profile.json").writeText(
                """
                {"entries":[
                  {"name":"first-plugin","relative":"$alreadyMoved"},
                  {"name":"second-plugin","relative":"$stillAtSource"}
                ],"bundles":["first-plugin","second-plugin"]}
                """.trimIndent(),
            )

            assertEquals(handle, RuntimeTerminalPluginBackup.backup(
                runtimeParent, sourceRoot, "123e4567-e89b-12d3-a456-426614174000",
            ))
            val restored = File(targetRoot, alreadyMoved)
            restored.parentFile?.mkdirs()
            Files.move(File(handle.directory, alreadyMoved).toPath(), restored.toPath())

            assertEquals(2, RuntimeTerminalPluginBackup.restore(handle, targetRoot, strict = true))
            assertTrue(restored.isDirectory)
            assertTrue(File(targetRoot, stillAtSource).isDirectory)
            assertFalse(handle.directory.exists())
            val profile = JSONObject(File(targetRoot, "root/.dsh/profiles/web/package.json").readText())
            assertEquals("first-plugin", profile.getJSONObject("dsh").getJSONObject("profile").getJSONArray("bundles").getString(0))
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun backupWritesRecoveryJournalWithThirdPartyPlugin() {
        val root = Files.createTempDirectory(
            InstrumentationRegistry.getInstrumentation().targetContext.cacheDir.toPath(),
            "terminal-plugin-backup-test-",
        ).toFile()
        try {
            val runtimeParent = File(root, "runtime-parent").apply { mkdirs() }
            val sourceRoot = File(root, "source-root").apply { mkdirs() }
            val plugin = File(sourceRoot, "root/.dsh/profiles/web/node_modules/third-party")
                .apply { mkdirs() }
            File(plugin, "package.json").writeText("{}")
            File(sourceRoot, "root/.dsh/profiles/web/package.json").apply {
                parentFile?.mkdirs()
                writeText(
                    """
                    {"dependencies":{"third-party":"1.2.3"},"dsh":{"profile":{"bundles":["existing","third-party"]}}}
                    """.trimIndent(),
                )
            }

            val handle = RuntimeTerminalPluginBackup.backup(runtimeParent, sourceRoot)

            assertNotNull("A third-party plugin should produce a backup", handle)
            val backup = requireNotNull(handle)
            val snapshot = File(backup.directory, "profile.json")
            assertTrue("The recovery journal should be written", snapshot.isFile)
            val entry = JSONObject(snapshot.readText()).getJSONArray("entries").getJSONObject(0)
            assertEquals("third-party", entry.getString("name"))
            assertTrue(File(backup.directory, entry.getString("relative")).isDirectory)
            assertFalse("Backup must move the plugin out of the old runtime", plugin.exists())

            val targetRoot = File(root, "target-root").apply { mkdirs() }
            val targetProfile = File(targetRoot, "root/.dsh/profiles/web/package.json").apply {
                parentFile?.mkdirs()
                writeText("{\"dsh\":{\"profile\":{\"bundles\":[\"new-runtime\"]}}}")
            }
            assertEquals(1, RuntimeTerminalPluginBackup.restore(backup, targetRoot, strict = true))
            assertTrue(File(targetRoot, entry.getString("relative")).isDirectory)
            assertFalse("A completed restore must consume the backup journal", backup.directory.exists())

            val mergedProfile = JSONObject(targetProfile.readText())
            val bundles = mergedProfile.getJSONObject("dsh").getJSONObject("profile").getJSONArray("bundles")
            assertEquals("new-runtime", bundles.getString(0))
            assertEquals("third-party", bundles.getString(1))
            assertEquals("1.2.3", mergedProfile.getJSONObject("dependencies").getString("third-party"))
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun preservesOfficialDownloadsWithoutPromotingTheirDependenciesOrReenablingDisabledBundles() {
        val source = temporary.newFolder("source")
        val target = temporary.newFolder("target")
        val web = "root/.dsh/profiles/web"
        val codex = "@deepseek-ai/dsh-subagent-codex"
        val claude = "@deepseek-ai/dsh-subagent-claude-code"
        val core = "@deepseek-ai/dsh-tool-subagent"
        for (name in listOf(codex, claude, core, "@openai/codex", "zod")) {
            val dir = File(source, "$web/node_modules/$name").apply { mkdirs() }
            File(dir, "package.json").writeText(JSONObject().put("name", name).toString())
        }
        File(source, "$web/package.json").writeText(
            """{"dependencies":{"$codex":"0.2.2-rc.5","$claude":"0.2.2-rc.5"},"dsh":{"profile":{"bundles":["@deepseek-ai/dsh-base","$codex"]}}}""",
        )
        val backup = requireNotNull(RuntimeTerminalPluginBackup.backup(temporary.root, source))
        assertTrue(File(source, "$web/node_modules/$core").isDirectory)
        assertEquals(4, RuntimeTerminalPluginBackup.restore(backup, target, strict = true))
        val restored = JSONObject(File(target, "$web/package.json").readText())
        val active = restored.getJSONObject("dsh").getJSONObject("profile").getJSONArray("bundles")
        assertEquals(1, active.length())
        assertEquals(codex, active.getString(0))
        for (name in listOf(codex, claude)) {
            assertTrue(File(target, "$web/node_modules/$name/package.json").isFile)
            assertEquals("0.2.2-rc.5", restored.getJSONObject("dependencies").getString(name))
        }
    }

    @Test
    fun abortsBeforeMovingAnyPackageWhenTheCombinedRootsExceedTheLimit() {
        val source = File(temporary.root, "current").apply { mkdirs() }
        val scopedModules = File(source, "root/.dsh/profiles/web/node_modules/@scope")
        repeat(256) { assertTrue(File(scopedModules, "plugin-$it").mkdirs()) }
        val overflow = File(source, "root/.dsh/profiles/node_modules/overflow")
        assertTrue(overflow.mkdirs())

        val failure = assertThrows(RuntimeFailure::class.java) {
            RuntimeTerminalPluginBackup.backup(temporary.root, source)
        }

        assertEquals("RUNTIME_PLUGIN_BACKUP_FAILED", failure.code)
        assertEquals(256, scopedModules.list()!!.size)
        assertTrue(overflow.isDirectory)
        assertTrue(RuntimeTerminalPluginBackup.pending(temporary.root).isEmpty())
    }

    @Test
    fun rejectsAnUnreplayableJournalBeforeMovingPackages() {
        val source = File(temporary.root, "current").apply { mkdirs() }
        val pkg = File(source, "root/.dsh/profiles/web/node_modules/plugin")
        assertTrue(pkg.mkdirs())
        File(source, "root/.dsh/profiles/web/package.json").writeText(
            JSONObject().put("dependencies", JSONObject().put("plugin", "x".repeat(1024 * 1024 - 100))).toString(),
        )

        val failure = assertThrows(RuntimeFailure::class.java) {
            RuntimeTerminalPluginBackup.backup(temporary.root, source)
        }

        assertEquals("RUNTIME_PLUGIN_BACKUP_FAILED", failure.code)
        assertTrue(pkg.isDirectory)
        assertTrue(RuntimeTerminalPluginBackup.pending(temporary.root).isEmpty())
    }

    @Test
    fun restoresTheLastPackageFromALegacyPlanAboveTheCurrentLimit() {
        val target = File(temporary.root, "current").apply { mkdirs() }
        val backup = RuntimeTerminalPluginBackup.handle(temporary.root, "123e4567-e89b-12d3-a456-426614174000")
        val modulesPath = "root/.dsh/profiles/web/node_modules"
        val entries = JSONArray()
        repeat(257) { index ->
            val name = "plugin-$index"
            entries.put(JSONObject().put("name", name).put("relative", "$modulesPath/$name"))
        }
        val lastPackage = File(backup.directory, "$modulesPath/plugin-256/saved")
        assertTrue(lastPackage.parentFile!!.mkdirs())
        lastPackage.writeText("saved plugin")
        File(backup.directory, "profile.json").writeText(JSONObject().put("entries", entries).toString())

        assertEquals(1, RuntimeTerminalPluginBackup.restore(backup, target, strict = true))
        assertEquals("saved plugin", File(target, "$modulesPath/plugin-256/saved").readText())
        assertFalse(backup.directory.exists())
    }
}
