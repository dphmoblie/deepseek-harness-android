package io.deepseekharness.mobile.runtime

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNoException
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths

class PluginLinkPrototypeTest {
    @get:Rule val temporary = TemporaryFolder()
    private val original = "packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n"
    private val relative = "root/.dsh/profiles/web/pnpm-workspace.yaml"

    private fun createRoot(): Path {
        val root = temporary.newFolder("current").toPath().toRealPath()
        val file = root.resolve(relative)
        Files.createDirectories(file.parent)
        Files.write(file, original.toByteArray())
        return root
    }

    @Test fun onlyLabBundled741IsEligible() {
        val digest = "27f7878ecb8052a8f9398578141bb5ddb3f3b6dcd488bc055ffc82d0277e1dda"
        fun enabled(pkg: String = "io.deepseekharness.mobile.pluginlab", version: String = "0.4.7-mobile-741",
                    sha: String = digest, bundled: Boolean = true) = PluginLinkPrototype.enabled(pkg, version, sha, bundled)
        assertTrue(enabled())
        for (suffix in listOf("", ".test", ".coexist", ".pluginlab.test")) assertFalse(enabled("io.deepseekharness.mobile$suffix"))
        assertFalse(enabled(version = "0.4.7-mobile-742"))
        assertFalse(enabled(sha = "0".repeat(64)))
        assertFalse(enabled(bundled = false))
    }

    @Test fun overlayIsIsolatedRepeatableAndLeavesOriginalUntouched() {
        val root = createRoot()
        val mount = requireNotNull(PluginLinkPrototype.workspaceMount(root))
        val source = Paths.get(mount.source)
        assertEquals(root.parent, source.parent)
        assertEquals("/$relative", mount.target)
        assertEquals(original + "\npackageImportMethod: copy\nstoreDir: /root/.local/share/pnpm/store\n", source.toFile().readText())
        assertEquals(mount, PluginLinkPrototype.workspaceMount(root))
        assertEquals(original, root.resolve(relative).toFile().readText())
        // 上次绑定的副本被改过时既不信任也不覆盖。
        Files.write(source, "custom".toByteArray())
        assertNull(PluginLinkPrototype.workspaceMount(root))
        assertEquals("custom", source.toFile().readText())
    }

    @Test fun customMissingAndAlreadyConfiguredWorkspacesAreSkipped() {
        val root = createRoot()
        val file = root.resolve(relative)
        for (extra in listOf("storeDir: /custom\n", "packageImportMethod: copy\n", "# user\n", "a".repeat(8192))) {
            Files.write(file, (original + extra).toByteArray())
            assertNull(PluginLinkPrototype.workspaceMount(root))
            assertEquals(original + extra, file.toFile().readText())
        }
        Files.write(file, original.toByteArray())
        Files.createFile(file.resolveSibling(".npmrc"))
        assertNull(PluginLinkPrototype.workspaceMount(root))
        Files.delete(file)
        assertNull(PluginLinkPrototype.workspaceMount(root))
        assertFalse(Files.exists(root.resolveSibling("pluginlab-web-workspace.yaml")))
    }

    @Test fun skipsLinksInWorkspaceAndParents() {
        val root = createRoot()
        val file = root.resolve(relative)
        val real = Files.move(file, file.resolveSibling("real.yaml"))
        try { Files.createSymbolicLink(file, real) } catch (error: Exception) { assumeNoException(error); return }
        assertNull(PluginLinkPrototype.workspaceMount(root))
        Files.delete(file)
        Files.move(real, file)
        val folder = file.parent
        val elsewhere = Files.move(folder, folder.resolveSibling("elsewhere"))
        Files.createSymbolicLink(folder, elsewhere)
        assertNull(PluginLinkPrototype.workspaceMount(root))
        assertEquals(original, file.toFile().readText())
    }
}
