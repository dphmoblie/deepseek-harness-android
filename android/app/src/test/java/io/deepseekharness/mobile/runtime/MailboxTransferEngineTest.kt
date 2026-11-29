package io.deepseekharness.mobile.runtime

import io.deepseekharness.mobile.optionalMailboxRoot
import io.deepseekharness.mobile.optionalStorageGuestPath
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

/**
 * 投递区与共享目录合并搬运核心（[MailboxTransferEngine]）及桥参数解析的真实文件系统测试。
 *
 * 重点验证：任意已通过边界校验的外部目录（如共享目录 `/mnt/user/<N>` 或其子目录）都可以作为
 * 导出目标和导入来源，且导出自证、manifest/sha256 校验、工作区原子替换与投递区路径完全一致。
 */
class MailboxTransferEngineTest {
    @get:Rule
    val temporaryFolder = TemporaryFolder()

    @Test
    fun `exports workspace to a shared directory and imports it back with manifest verification`() {
        val runtimeParent = temporaryFolder.newFolder("runtime-parent")
        val workspace = File(runtimeParent, "current/root/1").apply { mkdirs() }
        File(workspace, "notes").mkdirs()
        File(workspace, "notes/plan.md").writeText("# 计划\n完成合并\n", Charsets.UTF_8)
        File(workspace, "README.txt").writeText("hello shared dir\n", Charsets.UTF_8)

        val sharedRoot = temporaryFolder.newFolder("shared-dir")
        val subDir = File(sharedRoot, "snapshots/2026").apply { mkdirs() }
        val events = mutableListOf<Map<String, String>>()
        val engine = MailboxTransferEngine(
            workspace = workspace,
            stagingParent = runtimeParent,
            recordOutcome = { _, fields -> events += fields },
            exchangeImport = ::exchangeDirectoriesOnJvm,
        )

        val exported = engine.exportWorkspaceToDirectory(
            subdirectory = null,
            outputDirectory = subDir,
            destinationDirectory = "snapshots/2026",
        )
        assertEquals(RuntimeMailboxLayout.EXPORT_TAR_NAME, exported.tarName)
        assertEquals(RuntimeMailboxLayout.EXPORT_MANIFEST_NAME, exported.manifestName)
        assertEquals("snapshots/2026", exported.destinationDirectory)
        assertEquals(3, exported.entryCount)
        val bundle = File(subDir, exported.exportDirectoryName)
        assertTrue(bundle.name.startsWith("dsh-workspace-"))
        assertTrue(File(bundle, RuntimeMailboxLayout.EXPORT_TAR_NAME).isFile)
        assertTrue(File(bundle, RuntimeMailboxLayout.EXPORT_MANIFEST_NAME).isFile)
        assertEquals(
            "${exported.tarSha256}  ${exported.tarName}\n",
            File(bundle, RuntimeMailboxLayout.EXPORT_SHA256_NAME).readText(),
        )

        // 把同一共享目录里的归档导回工作区的 mailbox-import/，验证端到端闭环。
        val imported = engine.importFromDirectory(bundle)
        assertTrue(imported.verified)
        assertEquals(RuntimeMailboxLayout.EXPORT_TAR_NAME, imported.tarName)
        assertEquals(RuntimeMailboxLayout.EXPORT_MANIFEST_NAME, imported.manifestName)
        assertEquals(RuntimeMailboxLayout.IMPORT_DIRECTORY, imported.target)
        assertEquals(3, imported.entryCount)

        val restored = File(workspace, "${RuntimeMailboxLayout.IMPORT_DIRECTORY}/notes/plan.md")
        assertTrue(restored.isFile)
        assertEquals("# 计划\n完成合并\n", restored.readText(Charsets.UTF_8))
        assertEquals(listOf("export", "import"), events.map { it["reason"] })
    }

    @Test
    fun `repeated export publishes independent bundles and preserves flat files`() {
        val workspace = temporaryFolder.newFolder("repeat-workspace")
        File(workspace, "note.txt").writeText("same contents")
        val parent = temporaryFolder.newFolder("repeat-parent")
        val output = temporaryFolder.newFolder("repeat-output")
        val artifactNames = setOf(
            RuntimeMailboxLayout.EXPORT_TAR_NAME,
            RuntimeMailboxLayout.EXPORT_MANIFEST_NAME,
            RuntimeMailboxLayout.EXPORT_SHA256_NAME,
        )
        artifactNames.forEach { File(output, it).writeText("existing $it") }
        val engine = MailboxTransferEngine(workspace, parent)

        val first = engine.exportWorkspaceToDirectory(null, output)
        val second = engine.exportWorkspaceToDirectory(null, output)

        val bundles = setOf(first.exportDirectoryName, second.exportDirectoryName)
        assertEquals(2, bundles.size)
        assertEquals(first.tarSha256, second.tarSha256)
        assertEquals(artifactNames + bundles, output.list().orEmpty().toSet())
        bundles.forEach { name -> assertEquals(artifactNames, File(output, name).list().orEmpty().toSet()) }
        artifactNames.forEach { assertEquals("existing $it", File(output, it).readText()) }
    }

    @Test
    fun `digest sidecar reads accept the exact byte limit and reject one more byte`() {
        val parent = temporaryFolder.newFolder("bounded-parent")
        val workspace = File(parent, "current/root/1").apply { mkdirs() }
        File(workspace, "note.txt").writeText("conversation")
        val output = temporaryFolder.newFolder("bounded-output")
        val engine = MailboxTransferEngine(workspace, parent, exchangeImport = ::exchangeDirectoriesOnJvm)
        val export = engine.exportWorkspaceToDirectory(null, output)
        val bundle = File(output, export.exportDirectoryName)
        val digest = File(bundle, RuntimeMailboxLayout.EXPORT_SHA256_NAME)
        digest.writeText(export.tarSha256.padEnd(RuntimeMailboxLimits.MAX_DIGEST_FILE_BYTES, ' '))
        assertTrue(engine.importFromDirectory(bundle).verified)

        digest.appendText(" ")
        val failure = assertThrows(RuntimeFailure::class.java) { engine.importFromDirectory(bundle) }
        assertEquals(MailboxCodes.MANIFEST_INVALID, failure.code)
    }

    @Test
    fun `retry cleans only interrupted exports owned by the app`() {
        val workspace = temporaryFolder.newFolder("recovery-workspace")
        File(workspace, "note.txt").writeText("current contents")
        val parent = temporaryFolder.newFolder("recovery-parent")
        val output = temporaryFolder.newFolder("recovery-output")
        val hash = MailboxDigest.hex(MessageDigest.getInstance("SHA-256").digest(output.toPath().toRealPath().toString().toByteArray()))
        val records = File(parent, "mailbox-exports/$hash").apply { mkdirs() }
        val token = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
        fun previousExport(id: String, prefix: String, owner: String = token): File {
            File(records, id).writeText(token)
            return File(output, "$prefix$id").apply {
                mkdir()
                File(this, ".dsh-export-owner").writeText(owner)
                File(this, RuntimeMailboxLayout.EXPORT_TAR_NAME).writeText("previous contents")
            }
        }

        val interrupted = previousExport("11111111-1111-4111-8111-111111111111", ".dsh-export-")
        val mismatched = previousExport("22222222-2222-4222-8222-222222222222", ".dsh-export-", "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb")
        val published = previousExport("33333333-3333-4333-8333-333333333333", "dsh-workspace-")
        val extra = previousExport("44444444-4444-4444-8444-444444444444", ".dsh-export-")
        val extraFile = File(extra, "personal.txt").apply { writeText("keep me") }
        val unowned = File(output, ".dsh-export-personal").apply { mkdir() }
        val emptied = previousExport("55555555-5555-4555-8555-555555555555", ".dsh-export-")
        assertTrue(File(emptied, RuntimeMailboxLayout.EXPORT_TAR_NAME).delete())

        MailboxTransferEngine(workspace, parent).exportWorkspaceToDirectory(null, output)

        assertTrue(!interrupted.exists())
        assertTrue(!emptied.exists())
        assertTrue(mismatched.isDirectory)
        assertTrue(unowned.isDirectory)
        assertEquals("keep me", extraFile.readText())
        assertEquals("previous contents", File(published, RuntimeMailboxLayout.EXPORT_TAR_NAME).readText())
        assertTrue(!File(published, ".dsh-export-owner").exists())
        assertEquals(listOf("44444444-4444-4444-8444-444444444444"), records.list().orEmpty().toList())
    }

    @Test
    fun `import retry recovers private staging before and after directory exchange`() {
        val parent = temporaryFolder.newFolder("retry-import-parent")
        val workspace = File(parent, "current/root/1").apply { mkdirs() }
        val source = temporaryFolder.newFolder("retry-import-source")
        val committed = File(workspace, "mailbox-import/current.txt").apply {
            parentFile!!.mkdirs()
            writeText("installed contents")
        }
        val interrupted = File(parent, "mailbox-staging-11111111-1111-4111-8111-111111111111").apply { mkdir() }
        File(interrupted, "partial-file").writeText("partial")
        val exchanged = File(parent, "mailbox-staging-22222222-2222-4222-8222-222222222222").apply { mkdir() }
        File(exchanged, "old-file").writeText("previous contents")
        val unrelated = File(parent, "mailbox-staging-personal").apply { mkdir() }
        File(unrelated, "personal.txt").writeText("keep me")
        val shared = File(source, "mailbox-staging-33333333-3333-4333-8333-333333333333").apply { mkdir() }
        File(shared, "personal.txt").writeText("also keep me")

        val failure = assertThrows(RuntimeFailure::class.java) {
            MailboxTransferEngine(workspace, parent).importFromDirectory(source)
        }

        assertEquals(MailboxCodes.INPUT_INVALID, failure.code)
        assertTrue(!interrupted.exists())
        assertTrue(!exchanged.exists())
        assertEquals("installed contents", committed.readText())
        assertEquals("keep me", File(unrelated, "personal.txt").readText())
        assertEquals("also keep me", File(shared, "personal.txt").readText())
    }

    @Test
    fun `export rejects a parent that would leave the published files outside the browser path limits`() {
        val workspace = temporaryFolder.newFolder("limit-workspace")
        val parent = temporaryFolder.newFolder("limit-parent")
        val output = temporaryFolder.newFolder("limit-output")
        val engine = MailboxTransferEngine(workspace, parent)

        val failure = assertThrows(RuntimeFailure::class.java) {
            engine.exportWorkspaceToDirectory(null, output, "x".repeat(RuntimeMailboxLimits.MAX_PATH_CHARS - 30))
        }

        assertEquals(MailboxCodes.PATH_INVALID, failure.code)
        assertTrue(output.list().orEmpty().isEmpty())
    }

    @Test
    fun `rejects missing workspace or missing external directory with controlled codes`() {
        val runtimeParent = temporaryFolder.newFolder("missing-parent")
        val missingWorkspace = File(runtimeParent, "not-installed/root/1")
        val sharedDir = temporaryFolder.newFolder("shared-empty")

        val engine = MailboxTransferEngine(missingWorkspace, runtimeParent)
        val noWorkspace = assertThrows(RuntimeFailure::class.java) {
            engine.exportWorkspaceToDirectory(null, sharedDir)
        }
        assertEquals(MailboxCodes.WORKSPACE_UNAVAILABLE, noWorkspace.code)

        missingWorkspace.mkdirs()
        val missingSource = File(sharedDir, "does-not-exist")
        val noSource = assertThrows(RuntimeFailure::class.java) {
            engine.importFromDirectory(missingSource)
        }
        assertEquals(MailboxCodes.UNAVAILABLE, noSource.code)

        val noTar = assertThrows(RuntimeFailure::class.java) {
            engine.importFromDirectory(sharedDir)
        }
        assertEquals(MailboxCodes.INPUT_INVALID, noTar.code)
    }

    @Test
    fun `validates optional guestPath and mailbox root bridge parameters strictly`() {
        assertEquals(null, optionalStorageGuestPath(JSONObject()))
        assertEquals("/mnt/user/1", optionalStorageGuestPath(JSONObject().put("guestPath", "/mnt/user/1")))
        assertEquals(
            StorageDirCodes.PATH_INVALID,
            assertThrows(RuntimeFailure::class.java) {
                optionalStorageGuestPath(JSONObject().put("guestPath", "   "))
            }.code,
        )
        assertEquals(
            StorageDirCodes.PATH_INVALID,
            assertThrows(RuntimeFailure::class.java) {
                optionalStorageGuestPath(JSONObject().put("guestPath", 42))
            }.code,
        )

        assertEquals(null, optionalMailboxRoot(JSONObject()))
        assertEquals("inbox", optionalMailboxRoot(JSONObject().put("root", "inbox")))
        assertEquals("outbox", optionalMailboxRoot(JSONObject().put("root", "outbox")))
        assertEquals(
            "MAILBOX_ROOT_INVALID",
            assertThrows(RuntimeFailure::class.java) {
                optionalMailboxRoot(JSONObject().put("root", "other"))
            }.code,
        )
    }

    @Test
    fun `re-importing from shared directory atomically replaces prior mailbox-import content`() {
        val runtimeParent = temporaryFolder.newFolder("replace-parent")
        val workspace = File(runtimeParent, "current/root/1").apply { mkdirs() }
        val prior = File(workspace, "${RuntimeMailboxLayout.IMPORT_DIRECTORY}/stale.txt").apply {
            parentFile?.mkdirs()
            writeText("stale", Charsets.UTF_8)
        }
        val sub = File(workspace, "bundle").apply { mkdirs() }
        File(sub, "fresh.txt").writeText("fresh", Charsets.UTF_8)

        val sharedDir = temporaryFolder.newFolder("shared-replace")
        val engine = MailboxTransferEngine(workspace, runtimeParent, exchangeImport = ::exchangeDirectoriesOnJvm)
        val exported = engine.exportWorkspaceToDirectory("bundle", sharedDir)
        engine.importFromDirectory(File(sharedDir, exported.exportDirectoryName))

        assertTrue(!prior.exists())
        assertEquals(
            "fresh",
            File(workspace, "${RuntimeMailboxLayout.IMPORT_DIRECTORY}/bundle/fresh.txt").readText(Charsets.UTF_8),
        )
    }
}

/** JVM fixture for the Android-only directory exchange syscall. */
internal fun exchangeDirectoriesOnJvm(source: Path, destination: Path) {
    val previous = source.resolveSibling("${source.fileName}.previous")
    if (Files.exists(destination)) Files.move(destination, previous, StandardCopyOption.ATOMIC_MOVE)
    Files.move(source, destination, StandardCopyOption.ATOMIC_MOVE)
    if (Files.exists(previous)) Files.move(previous, source, StandardCopyOption.ATOMIC_MOVE)
}
