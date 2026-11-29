package io.deepseekharness.mobile.runtime

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MailboxDirectoryExchangeTest {
    @Test
    fun snapshotPublishesFromHostStorageWithoutOverwritingGuestFile() {
        val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir.toPath()
        val anchor = Files.createTempDirectory(cache, "snapshot-publish-")
        try {
            val host = Files.createDirectory(anchor.resolve("snapshots"))
            val guest = Files.createDirectories(anchor.resolve("current/root/.dsh"))
            val temporary = Files.createTempFile(host, "restore-", ".part").toFile()
            temporary.writeText("conversation")
            val target = guest.resolve("session.jsonl").toFile()
            target.writeText("new conversation")

            assertThrows(FileAlreadyExistsException::class.java) {
                RuntimeSharedFilePublisher.publishSnapshot(temporary, target, guest.toFile())
            }
            assertEquals("new conversation", target.readText())
            assertTrue(temporary.isFile)
            assertTrue(target.delete())
            RuntimeSharedFilePublisher.publishSnapshot(temporary, target, guest.toFile())
            assertEquals("conversation", target.readText())
            assertFalse(temporary.exists())
        } finally {
            MailboxTree.deleteTreeQuietly(anchor)
        }
    }

    @Test
    fun importsAndReplacesWithoutMovingOldDataOnFailure() {
        val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir.toPath()
        val anchor = Files.createTempDirectory(cache, "mailbox-exchange-")
        try {
            val workspace = Files.createDirectories(anchor.resolve("current/root/1"))
            val destination = workspace.resolve("mailbox-import")
            val first = Files.createDirectory(anchor.resolve("first"))
            first.resolve("old.txt").toFile().writeText("old")

            RuntimeSharedFilePublisher.exchangeMailbox(first, destination)
            assertFalse(Files.exists(first))
            assertEquals("old", destination.resolve("old.txt").toFile().readText())

            val second = Files.createDirectory(anchor.resolve("second"))
            second.resolve("new.txt").toFile().writeText("new")
            assertThrows(RuntimeFailure::class.java) {
                RuntimeSharedFilePublisher.exchangeMailbox(anchor.resolve("missing"), destination)
            }
            assertEquals("old", destination.resolve("old.txt").toFile().readText())

            RuntimeSharedFilePublisher.exchangeMailbox(second, destination)
            assertEquals("new", destination.resolve("new.txt").toFile().readText())
            assertEquals("old", second.resolve("old.txt").toFile().readText())
        } finally {
            MailboxTree.deleteTreeQuietly(anchor)
        }
    }
}
