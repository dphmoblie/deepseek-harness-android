package io.deepseekharness.mobile.runtime

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeFalse
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.RandomAccessFile
import java.nio.channels.Channels
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.SecureDirectoryStream
import java.nio.file.StandardOpenOption

class RuntimeWorkspaceFilesTest {
    @Rule
    @JvmField
    val temporaryFolder = TemporaryFolder()

    private fun manager(root: Path) = RuntimeWorkspaceFiles.forDefaultWorkspace(
        root.resolve("runtime/current").toFile(),
        root.resolve("cache").toFile(),
        root.toFile(),
    )

    private fun supportsSecureStreams(root: Path): Boolean =
        Files.newDirectoryStream(root).use { it is SecureDirectoryStream<*> }

    private fun workspace(root: Path): Path = Files.createDirectories(root.resolve("runtime/current/root/1"))

    @Test
    fun rejectsInvalidRelativePathsBeforeAccess() {
        val files = manager(temporaryFolder.root.toPath())
        for (path in listOf("", "/file", "../file", "nested/../file", "nested//file", "nested/./file", "nested\\file", "bad\u0000file", "bad\nfile", "bad\tfile", "x".repeat(241))) {
            assertEquals("WORKSPACE_PATH_INVALID", assertThrows(RuntimeFailure::class.java) { files.delete(path) }.code)
            assertEquals("WORKSPACE_PATH_INVALID", assertThrows(RuntimeFailure::class.java) { files.copyForSharing(path) }.code)
        }
    }

    @Test
    fun reportsWhenWorkspaceListingIsTruncated() {
        val root = temporaryFolder.root.toPath()
        assumeTrue(supportsSecureStreams(root))
        val workspace = workspace(root)
        Files.write(workspace.resolve("b.txt"), "b".toByteArray())
        Files.write(workspace.resolve("a.txt"), "a".toByteArray())
        val snapshot = manager(root).list(maxFiles = 1)
        assertEquals(listOf("a.txt"), snapshot.files)
        assertTrue(snapshot.truncated)
    }

    @Test
    fun defaultWorkspaceListsItsFilesAndNeverSharesOrDeletesGuestHomeSiblings() {
        val root = temporaryFolder.root.toPath()
        assumeTrue(supportsSecureStreams(root))
        val workspace = workspace(root)
        Files.write(workspace.resolve("report.md"), "report".toByteArray())
        val privateDir = Files.createDirectory(workspace.resolveSibling(".dsh"))
        val privateFile = Files.write(privateDir.resolve("settings.yaml"), "private".toByteArray())
        val files = manager(root)

        assertEquals(listOf("report.md"), files.list().files)
        assertEquals("report", files.copyForSharing("report.md").readText())
        assertEquals("WORKSPACE_FILE_UNAVAILABLE", assertThrows(RuntimeFailure::class.java) {
            files.copyForSharing(".dsh/settings.yaml")
        }.code)
        assertEquals("WORKSPACE_FILE_UNAVAILABLE", assertThrows(RuntimeFailure::class.java) {
            files.delete(".dsh/settings.yaml")
        }.code)
        assertEquals("private", privateFile.toFile().readText())
    }

    @Test
    fun readsStrictUtf8TextAndReturnsDigest() {
        val root = temporaryFolder.root.toPath()
        assumeTrue(supportsSecureStreams(root))
        val workspace = workspace(root)
        Files.write(workspace.resolve("report.txt"), "中文内容".toByteArray(Charsets.UTF_8))

        val snapshot = manager(root).readText("report.txt")

        assertEquals("report.txt", snapshot.relativePath)
        assertEquals("中文内容", snapshot.content)
        assertEquals(12, snapshot.bytes)
        assertEquals(
            "082516888f2d11c0affc46ead329ad836f3ab7e40444623315196c6fe712bb9a",
            snapshot.sha256,
        )
    }

    @Test
    fun rejectsInvalidUtf8AndNulText() {
        val root = temporaryFolder.root.toPath()
        assumeTrue(supportsSecureStreams(root))
        val workspace = workspace(root)
        Files.write(workspace.resolve("invalid.txt"), byteArrayOf(0xc3.toByte(), 0x28))
        Files.write(workspace.resolve("binary.txt"), byteArrayOf('o'.code.toByte(), 0, 'k'.code.toByte()))

        assertEquals("WORKSPACE_FILE_ENCODING_UNSUPPORTED", assertThrows(RuntimeFailure::class.java) {
            manager(root).readText("invalid.txt")
        }.code)
        assertEquals("WORKSPACE_FILE_TYPE_UNSUPPORTED", assertThrows(RuntimeFailure::class.java) {
            manager(root).readText("binary.txt")
        }.code)
    }

    @Test
    fun refusesUnsafeFallbackWhenSecureStreamsAreUnavailable() {
        val root = temporaryFolder.root.toPath()
        assumeFalse(supportsSecureStreams(root))
        val source = Files.write(workspace(root).resolve("file.txt"), "keep".toByteArray())
        val files = manager(root)
        assertEquals("WORKSPACE_SECURE_ACCESS_UNAVAILABLE", assertThrows(RuntimeFailure::class.java) { files.list() }.code)
        assertEquals("WORKSPACE_SECURE_ACCESS_UNAVAILABLE", assertThrows(RuntimeFailure::class.java) { files.delete("file.txt") }.code)
        assertEquals("WORKSPACE_SECURE_ACCESS_UNAVAILABLE", assertThrows(RuntimeFailure::class.java) { files.copyForSharing("file.txt") }.code)
        assertTrue(Files.exists(source))
    }

    @Test
    fun copiesAndDeletesOnlyTheSelectedWorkspaceFile() {
        val root = temporaryFolder.root.toPath()
        assumeTrue(supportsSecureStreams(root))
        val source = Files.write(Files.createDirectories(workspace(root).resolve("nested")).resolve("file.txt"), "payload".toByteArray())
        val files = manager(root)
        val exported = files.copyForSharing("nested/file.txt")
        assertEquals("payload", exported.readText())
        assertTrue(Files.exists(source))
        files.delete("nested/file.txt")
        assertFalse(Files.exists(source))
        assertEquals("payload", exported.readText())
    }

    @Test
    fun oversizedFileReportsTheShareLimitAndCanStillBeDeleted() {
        val root = temporaryFolder.root.toPath()
        assumeTrue(supportsSecureStreams(root))
        val source = workspace(root).resolve("large.bin")
        RandomAccessFile(source.toFile(), "rw").use { it.setLength(64L * 1024 * 1024 + 1) }
        val files = manager(root)

        val failure = assertThrows(RuntimeFailure::class.java) {
            files.copyForSharing("large.bin")
        }
        assertEquals(RuntimeWorkspaceFiles.SHARE_FILE_TOO_LARGE, failure.code)
        assertEquals("工作区文件超过 64 MiB，无法打开或分享", failure.message)
        val previewFailure = assertThrows(RuntimeFailure::class.java) {
            WorkspaceFileSharing.copyFirstAvailable(files, listOf("missing.bin", "large.bin"))
        }
        assertEquals(failure.code, previewFailure.code)
        assertTrue(Files.exists(source))
        assertFalse(Files.exists(root.resolve("cache")))

        files.delete("large.bin")
        assertFalse(Files.exists(source))
    }

    @Test
    fun refusesSymbolicLinksAtEveryGuestControlledParent() {
        val root = temporaryFolder.root.toPath()
        assumeTrue(supportsSecureStreams(root))
        val outside = Files.createDirectory(root.resolve("outside"))
        val marker = Files.write(outside.resolve("file.txt"), "keep".toByteArray())
        val workspace = workspace(root)
        Files.createSymbolicLink(workspace.resolve("linked"), outside)
        val files = manager(root)
        assertTrue(files.list().files.isEmpty())
        assertThrows(RuntimeFailure::class.java) { files.copyForSharing("linked/file.txt") }
        assertThrows(RuntimeFailure::class.java) { files.delete("linked/file.txt") }
        val guestHome = workspace.parent
        Files.createDirectory(outside.resolve("1"))
        Files.write(outside.resolve("1/outside.txt"), "private".toByteArray())
        Files.move(guestHome, guestHome.resolveSibling("saved"))
        Files.createSymbolicLink(guestHome, outside)
        assertThrows(RuntimeFailure::class.java) { files.list() }
        assertThrows(RuntimeFailure::class.java) { files.copyForSharing("file.txt") }
        assertThrows(RuntimeFailure::class.java) { files.delete("file.txt") }
        assertEquals("keep", String(Files.readAllBytes(marker)))
    }

    @Test
    fun refusesSymbolicLinkAsFinalFile() {
        val root = temporaryFolder.root.toPath()
        assumeTrue(supportsSecureStreams(root))
        val marker = Files.write(root.resolve("outside.txt"), "keep".toByteArray())
        Files.createSymbolicLink(workspace(root).resolve("file.txt"), marker)
        assertThrows(RuntimeFailure::class.java) { manager(root).copyForSharing("file.txt") }
        assertThrows(RuntimeFailure::class.java) { manager(root).delete("file.txt") }
        assertEquals("keep", String(Files.readAllBytes(marker)))
    }

    @Test
    fun openedParentCannotBeRedirectedBeforeReadingOrDeleting() {
        val root = temporaryFolder.root.toPath()
        assumeTrue(supportsSecureStreams(root))
        val workspace = workspace(root)
        val directory = Files.createDirectory(workspace.resolve("nested"))
        Files.write(directory.resolve("file.txt"), "inside".toByteArray())
        val outside = Files.createDirectory(root.resolve("outside"))
        val marker = Files.write(outside.resolve("file.txt"), "outside".toByteArray())
        val saved = workspace.resolve("saved")
        manager(root).withFile("nested/file.txt") { parent, name, _ ->
            Files.move(directory, saved)
            Files.createSymbolicLink(directory, outside)
            val content = Channels.newInputStream(parent.newByteChannel(name, setOf(StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)))
                .use { String(it.readBytes()) }
            assertEquals("inside", content)
            parent.deleteFile(name)
        }
        assertFalse(Files.exists(saved.resolve("file.txt")))
        assertEquals("outside", String(Files.readAllBytes(marker)))
    }
}
