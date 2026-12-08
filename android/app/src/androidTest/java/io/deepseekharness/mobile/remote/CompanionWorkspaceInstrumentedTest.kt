package io.deepseekharness.mobile.remote

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.deepseekharness.mobile.runtime.RuntimeFailure
import io.deepseekharness.mobile.runtime.RuntimeWorkspaceFiles
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest

@RunWith(AndroidJUnit4::class)
class CompanionWorkspaceInstrumentedTest {
    @Test
    fun readsWorkspaceTextWithoutFollowingGuestSymlinks() = withPrivateDirectory { root ->
        val runtime = root.resolve("current")
        val workspace = Files.createDirectories(runtime.resolve("root/1"))
        val content = "设备协同测试"
        Files.write(workspace.resolve("report.txt"), content.toByteArray(Charsets.UTF_8))
        val outside = Files.write(root.resolve("outside.txt"), byteArrayOf(42))
        Files.createSymbolicLink(workspace.resolve("linked.txt"), outside)

        val files = RuntimeWorkspaceFiles.forDefaultWorkspace(runtime.toFile(), root.toFile(), root.toFile())
        val snapshot = files.readText("report.txt")
        assertEquals(content, snapshot.content)
        assertEquals(digest(content), snapshot.sha256)
        assertEquals(listOf("report.txt"), files.list().files)
        assertThrows(RuntimeFailure::class.java) { files.readText("linked.txt") }
    }

    @Test
    fun publishesReceiptAtomicallyAndPreservesExistingName() = withPrivateDirectory { root ->
        val inboxRoot = root.resolve("inbox")
        val inbox = CompanionInbox(inboxRoot)
        inbox.prepare()
        val content = "收件正文"
        val target = inboxRoot.resolve("report.md")
        assertFalse(Files.exists(target))

        val receipt = inbox.receive("report.md", content, digest(content))
        assertEquals(content, target.toFile().readText())
        assertEquals(digest(content), receipt.sha256)
        assertEquals("FILE_ALREADY_EXISTS", assertThrows(RuntimeFailure::class.java) {
            inbox.receive("report.md", "重复内容", digest("重复内容"))
        }.code)
        assertEquals(content, target.toFile().readText())
        assertEquals(listOf("report.md"), inboxRoot.toFile().list()?.toList())
    }

    private fun withPrivateDirectory(action: (Path) -> Unit) {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val root = Files.createTempDirectory(context.noBackupFilesDir.toPath(), "companion-test-")
        try {
            action(root)
        } finally {
            // Files.walk 不跟随用例创建的符号链接，清理范围仅为本次临时目录。
            Files.walk(root).use { paths ->
                paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
            }
        }
    }

    private fun digest(content: String): String = MessageDigest.getInstance("SHA-256")
        .digest(content.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
}
