package io.deepseekharness.mobile.runtime

import android.system.Os
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class ManagedFilesTest {
    @Test
    fun directoryOperationsKeepOriginalOnCollisionAndDoNotTraverseLinks() {
        val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
        val sandbox = Files.createTempDirectory(cache.toPath(), "managed-files-test-").toFile()
        try {
            val workspace = sandbox.resolve("workspace").apply { mkdir() }
            val outside = sandbox.resolve("elsewhere").apply { mkdir() }
            outside.resolve("outside.txt").writeText("原件")
            Files.createSymbolicLink(workspace.resolve("alias").toPath(), outside.toPath())
            val files = ManagedFiles(workspace, "", RuntimeDirectoryBrowser.SHARED_STORAGE)
            files.write("folder", "notes")
            files.write("file", "notes/草稿.md")
            workspace.resolve("notes/草稿.md").writeText("内容")
            files.write("copy", "notes", "copy")
            files.write("move", "notes/草稿.md", "plan.md")
            assertEquals("内容", workspace.resolve("copy/草稿.md").readText())
            assertEquals("内容", workspace.resolve("plan.md").readText())
            assertEquals("FILES_TARGET_EXISTS", assertThrows(RuntimeFailure::class.java) {
                files.write("move", "plan.md", "copy/草稿.md")
            }.code)
            assertThrows(RuntimeFailure::class.java) { files.write("delete", "alias/outside.txt") }
            assertEquals("原件", outside.resolve("outside.txt").readText())
            files.write("delete", "copy")
            assertFalse(workspace.resolve("copy").exists())
        } finally {
            Files.deleteIfExists(sandbox.resolve("workspace/alias").toPath())
            sandbox.deleteRecursively()
        }
    }

    @Test
    fun guestRootListsHiddenPathsAndLinksAcrossPages() = withGuestRoot { sandbox, root, files ->
        root.resolve(".config").mkdir()
        root.resolve(".config/设置.txt").writeText("设置")
        repeat(270) { root.resolve("项目-%03d.txt".format(it)).createNewFile() }
        val outside = sandbox.resolve("outside").apply { mkdir() }
        outside.resolve("original.txt").writeText("原件")
        val link = root.resolve("符号链接").toPath()
        Files.createSymbolicLink(link, outside.toPath())
        try {
            val first = files.list(null)
            val second = files.list(null, checkNotNull(first.nextCursor))
            assertTrue(first.truncated)
            assertFalse(second.truncated)
            assertEquals(272, (first.entries + second.entries).map { it.name }.distinct().size)
            assertEquals(".config", first.entries.first().name)
            assertEquals("设置", files.readText(".config/设置.txt").text)
            assertEquals("symlink", (first.entries + second.entries).single { it.name == "符号链接" }.kind)
            assertThrows(RuntimeFailure::class.java) { files.list("符号链接") }
            assertThrows(RuntimeFailure::class.java) { files.readText("符号链接/original.txt") }
            files.write("copy", "符号链接", "链接副本")
            assertTrue(Files.isSymbolicLink(root.resolve("链接副本").toPath()))
            files.write("delete", "链接副本")
            files.write("delete", "符号链接")
            assertEquals("原件", outside.resolve("original.txt").readText())
        } finally {
            Files.deleteIfExists(root.resolve("链接副本").toPath())
            Files.deleteIfExists(link)
        }
    }

    @Test
    fun textEditAndBinaryReplacementCheckOriginalAndKeepPermissions() = withGuestRoot { sandbox, root, files ->
        val script = root.resolve(".脚本").apply { writeText("原内容\n") }
        val permissions = 0b111101000
        Os.chmod(script.path, permissions)
        val first = files.readText(".脚本")
        assertEquals("原内容\n", first.text)
        files.writeText(".脚本", "编辑后\n", first.revision, sandbox)
        assertEquals("编辑后\n", script.readText())
        assertEquals(permissions, Os.stat(script.path).st_mode and 0b111111111)
        assertEquals("FILES_CONFLICT", assertThrows(RuntimeFailure::class.java) {
            files.writeText(".脚本", "覆盖", first.revision, sandbox)
        }.code)
        val payload = byteArrayOf(0, 1, -1, 20)
        val staged = ManagedFiles.stage(sandbox) { payload.inputStream() }
        try {
            files.replace(".脚本", staged, files.identity(".脚本"))
            assertArrayEquals(payload, script.readBytes())
            assertEquals(permissions, Os.stat(script.path).st_mode and 0b111111111)
            assertEquals("FILES_TEXT_UNSUPPORTED", assertThrows(RuntimeFailure::class.java) {
                files.readText(".脚本")
            }.code)
        } finally {
            staged.delete()
        }
        assertFalse(root.listFiles().orEmpty().any { it.name.startsWith(".dsh-file-tmp-") })
    }

    private fun withGuestRoot(test: (File, File, ManagedFiles) -> Unit) {
        val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
        val sandbox = Files.createTempDirectory(cache.toPath(), "managed-files-test-").toFile()
        try {
            val root = sandbox.resolve("current/root").apply { mkdirs() }
            val files = ManagedFiles(sandbox, "current/root", RuntimeDirectoryBrowser.SHARED_STORAGE, includeLinks = true)
            test(sandbox, root, files)
        } finally {
            sandbox.deleteRecursively()
        }
    }
}
