package io.deepseekharness.mobile.remote

import io.deepseekharness.mobile.runtime.RuntimeFailure
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.nio.file.Files
import java.security.MessageDigest
import java.util.concurrent.Callable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class CompanionInboxTest {
    @get:Rule
    val temporary = TemporaryFolder()

    @Test
    fun `正确文本落盘且重复名称保留原件`() {
        val root = temporary.newFolder().toPath()
        val inbox = CompanionInbox(root)
        val content = "协同收件"
        val receipt = inbox.receive("报告.md", content, digest(content))

        assertEquals(content.toByteArray().size, receipt.bytes)
        assertEquals(digest(content), receipt.sha256)
        assertEquals(content, root.resolve("报告.md").toFile().readText())
        assertEquals("FILE_ALREADY_EXISTS", assertThrows(RuntimeFailure::class.java) {
            inbox.receive("报告.md", "other", digest("other"))
        }.code)
        assertEquals(content, root.resolve("报告.md").toFile().readText())
        assertEquals(listOf("报告.md"), root.toFile().list()?.toList())
    }

    @Test
    fun `正文越界或校验失败时没有文件发布`() {
        val root = temporary.newFolder().toPath()
        val inbox = CompanionInbox(root)
        val tooLarge = "中".repeat(22_000)

        assertEquals("REMOTE_FILE_TOO_LARGE", assertThrows(RuntimeFailure::class.java) {
            inbox.receive("large.txt", tooLarge, digest(tooLarge))
        }.code)
        assertEquals("REMOTE_FILE_ENCODING_UNSUPPORTED", assertThrows(RuntimeFailure::class.java) {
            inbox.receive("invalid.txt", "\uD800", digest(""))
        }.code)
        assertEquals("FILE_DIGEST_MISMATCH", assertThrows(RuntimeFailure::class.java) {
            inbox.receive("digest.txt", "content", digest("different"))
        }.code)
        for (path in listOf("nested/report.txt", "../report.txt", "desktop.ini", "CON.txt", ".secret.txt", "report.exe")) {
            assertEquals("PATH_INVALID", assertThrows(RuntimeFailure::class.java) {
                inbox.receive(path, "content", digest("content"))
            }.code)
        }
        assertTrue(root.toFile().list()?.isEmpty() == true)
    }

    @Test
    fun `不同收件实例并发发布同名文件时保留首次成功的正文`() {
        val root = temporary.newFolder().toPath()
        val executor = Executors.newFixedThreadPool(2)
        val ready = CountDownLatch(2)
        try {
            val outcomes = executor.invokeAll(listOf("first", "second").map { content ->
                Callable {
                    val inbox = CompanionInbox(root)
                    ready.countDown()
                    check(ready.await(5, TimeUnit.SECONDS))
                    try {
                        inbox.receive("report.txt", content, digest(content))
                        content to "ok"
                    } catch (error: RuntimeFailure) {
                        content to error.code
                    }
                }
            }).map { it.get() }
            assertEquals(setOf("ok", "FILE_ALREADY_EXISTS"), outcomes.map { it.second }.toSet())
            assertEquals(outcomes.single { it.second == "ok" }.first, Files.readAllBytes(root.resolve("report.txt")).decodeToString())
            assertEquals(listOf("report.txt"), root.toFile().list()?.toList())
        } finally {
            executor.shutdownNow()
        }
    }

    private fun digest(content: String): String = MessageDigest.getInstance("SHA-256")
        .digest(content.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
}
