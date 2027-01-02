package io.deepseekharness.mobile.runtime

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assume.assumeNoException
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.net.URI
import java.nio.file.Files

class BundledPluginInventoryTest {
    @get:Rule val temporary = TemporaryFolder()
    private val root get() = temporary.root
    private val home get() = File(root, "root/.dsh-mobile/plugin-manager")
    private val modules get() = File(root, "opt/dsh/node_modules")
    private val profile get() = File(root, "root/.dsh/profiles/web/package.json")
    private val lock get() = File(home, PluginInstallLock.FILE_NAME)
    private val dsh get() = File(modules, "@deepseek-ai/dsh/package.json")
    private val installed = RuntimeManifest(
        rawBytes = byteArrayOf(), runtimeId = "test", version = "1.0.0", architecture = "arm64-v8a",
        rootfs = RootfsArtifact(URI("https://example.com/archive?token=test"), "a".repeat(64), 1, 2, RootfsCompression.GZIP),
        shellArgv = listOf("/bin/sh", "-l"), harnessArgv = listOf("/usr/local/bin/dsh", "web", "--host", "127.0.0.1", "--port", "3080"),
        harnessUri = URI("http://127.0.0.1:3080"), harnessPort = 3080, dshVersion = "1.0.0",
        bundledPluginNames = listOf("dshmarket"),
    )

    private fun verifiedCount(manifest: RuntimeManifest = installed) =
        BundledPluginInventory.verifiedCount(root, manifest) { listOf("dshmarket") }

    private fun write(file: File, text: String) {
        requireNotNull(file.parentFile).mkdirs()
        file.writeText(text)
    }

    @Before fun prepare() {
        write(dsh, """{"name":"@deepseek-ai/dsh","version":"1.0.0","dependencies":{"dshmarket":"*"}}""")
        write(File(modules, "dshmarket/package.json"), """{"name":"dshmarket","version":"1.2.3"}""")
        write(profile, """{"dsh":{"profile":{"bundles":["dshmarket"]}}}""")
        write(lock, """{"schemaVersion":1,"plugins":[{"id":"dshmarket","version":"1.2.3","transaction":null,"source":"unknown","updatedAt":"2026-01-01T00:00:00.000Z"}]}""")
    }

    @Test fun `cold host recognizes bundled packages with no installed plugin copies`() {
        assertEquals(1, verifiedCount())
        File(home, "versions").mkdir()
        write(profile, """{"dsh":{"profile":{"bundles":[]}},"dshMobile":{"disabledBundles":["dshmarket"]}}""")
        assertEquals(1, verifiedCount())
    }

    @Test fun `有商店索引但版本副本丢失时不跳过修复`() {
        write(File(home, "store-v1.json"), "{}")
        assertNull(verifiedCount())
    }

    @Test fun `new versions and interrupted transactions require guest repair`() {
        val transaction = File(home, "transaction.json")
        write(transaction, "{}")
        assertNull(verifiedCount())
        transaction.delete()
        File(home, "versions/new-copy").mkdirs()
        assertNull(verifiedCount())
    }

    @Test fun `pnpm anchor dependencies and profile links resolve to one package`() {
        val anchorLink = File(modules, "@deepseek-ai/dsh").toPath()
        val shared = modules.toPath().resolve(".pnpm/dsh-disc/node_modules")
        val anchor = shared.resolve("@deepseek-ai/dsh")
        Files.createDirectories(anchor.parent)
        Files.move(anchorLink, anchor)
        val dependency = File(modules, "dshmarket").toPath()
        Files.move(dependency, shared.resolve("dshmarket"))
        val profileLink = File(profile.parentFile.parentFile, "node_modules/dshmarket").toPath()
        Files.createDirectories(profileLink.parent)
        try {
            Files.createSymbolicLink(anchorLink, anchorLink.parent.relativize(anchor))
            Files.createSymbolicLink(profileLink, profileLink.parent.relativize(shared.resolve("dshmarket")))
        } catch (error: Exception) {
            assumeNoException("filesystem cannot create symlinks", error)
        }
        assertEquals(1, verifiedCount())
    }

    @Test fun `changed profiles or damaged ledgers require guest repair`() {
        write(profile, """{"dsh":{"profile":{"bundles":["different"]}}}""")
        assertNull(verifiedCount())
        prepare()
        lock.writeText("{")
        assertNull(verifiedCount())
    }

    @Test fun `an upgrade must refresh a stale bundled version or non bundled ledger`() {
        val manifest = File(modules, "dshmarket/package.json")
        write(manifest, """{"name":"dshmarket","version":"1.2.4"}""")
        assertNull(verifiedCount())
        write(lock, lock.readText().replace("1.2.3", "1.2.4"))
        assertEquals(1, verifiedCount())
        write(lock, lock.readText().replace("unknown", "npm"))
        assertNull(verifiedCount())
    }

    @Test fun `runtime plugin links must resolve inside one of the guest plugin roots`() {
        val link = File(modules, "dshmarket").toPath()
        val special = File(root, "opt/dsh/plugins/dshmarket").toPath()
        Files.createDirectories(special.parent)
        Files.move(link, special)
        try {
            Files.createSymbolicLink(link, link.parent.relativize(special))
        } catch (error: Exception) {
            assumeNoException("filesystem cannot create symlinks", error)
        }
        assertEquals(1, verifiedCount())
        Files.delete(link)
        val unexpected = File(root, "opt/dsh/private-copy").toPath()
        Files.move(special, unexpected)
        Files.createSymbolicLink(link, link.parent.relativize(unexpected))
        assertNull(verifiedCount())
    }

    @Test fun `package not declared by the installed runtime requires guest repair`() {
        assertNull(verifiedCount(installed.copy(bundledPluginNames = listOf("another"))))
    }

    @Test fun `installed metadata preserves only validated bundle names across process restart`() {
        val original = JSONObject("""{"mobile":{"extra":"private","dsh":{"profile":{"bundles":["dshmarket"],"private":true}}}}""")
        val metadata = installed.copy(bundledPluginNames = RuntimeManifest.installedBundleNames(original))
            .installedMetadataBytes().toString(Charsets.UTF_8)
        val namesOnDisk = RuntimeManifest.installedBundleNames(JSONObject(metadata))
        assertFalse(metadata.contains("private"))
        assertFalse(metadata.contains("token"))
        assertEquals(listOf("dshmarket"), namesOnDisk)
        assertEquals(1, verifiedCount(installed.copy(bundledPluginNames = namesOnDisk)))

        val invalid = JSONObject("""{"mobile":{"dsh":{"profile":{"bundles":["dshmarket","../escape"]}}}}""")
        val invalidMetadata = installed.copy(bundledPluginNames = RuntimeManifest.installedBundleNames(invalid))
            .installedMetadataBytes().toString(Charsets.UTF_8)
        val invalidNames = RuntimeManifest.installedBundleNames(JSONObject(invalidMetadata))
        assertEquals(emptyList<String>(), invalidNames)
        assertNull(verifiedCount(installed.copy(bundledPluginNames = invalidNames)))
    }

    @Test fun `legacy metadata uses only APK profile packages that this dsh version directly depends on`() {
        val legacy = installed.copy(bundledPluginNames = RuntimeManifest.installedBundleNames(JSONObject()))
        assertEquals(1, verifiedCount(legacy))
        assertNull(BundledPluginInventory.verifiedCount(root, legacy) { listOf("another") })
        assertNull(verifiedCount(legacy.copy(dshVersion = "2.0.0")))
        assertNull(verifiedCount(legacy.copy(dshVersion = null)))
        write(dsh, """{"name":"@deepseek-ai/dsh","version":"1.0.0","dependencies":{}}""")
        assertNull(verifiedCount(legacy))
    }

    @Test fun `missing changed or ambiguous package resolutions require guest repair`() {
        val manifest = File(modules, "dshmarket/package.json")
        manifest.delete()
        assertNull(verifiedCount())
        write(manifest, """{"version":"2.0.0"}""")
        assertNull(verifiedCount())
        prepare()
        write(File(profile.parentFile, "node_modules/dshmarket/package.json"), manifest.readText())
        assertNull(verifiedCount())
    }
}
