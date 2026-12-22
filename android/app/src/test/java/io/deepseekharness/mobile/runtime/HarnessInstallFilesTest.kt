package io.deepseekharness.mobile.runtime

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.FileNotFoundException
import java.net.InetAddress
import java.security.MessageDigest

class HarnessInstallFilesTest {
    @get:Rule val folder = TemporaryFolder()
    private val entry = HarnessPackageCatalog.Entry("0.3.0-rc.4", "unused", emptyList())
    private val mounts = listOf(ProotBindMount("/normal/hosts", "/etc/hosts"), ProotBindMount("/dev"))

    @Test fun privateDnsResultAndLockOnlyApplyToCurrentInstallation() {
        val bytes = """{"lockfileVersion":3}""".toByteArray()
        val cache = folder.newFolder()
        val bound = HarnessInstallFiles(cache).use { files ->
            files.prepare(entry, InetAddress.getByName("203.0.113.12")) { path ->
                assertEquals("support/harness-locks/0.3.0-rc.4.json", path)
                bytes.inputStream()
            }
            assertEquals(MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }, files.lockDigest)
            val result = files.mounts(mounts)
            assertEquals(3, result.size)
            assertEquals("/normal/hosts", mounts.first().source)
            assertEquals("/etc/hosts", result[0].target)
            assertEquals(mounts[1], result[1])
            val hosts = File(result[0].source).readText()
            assertTrue(hosts.startsWith("127.0.0.1 localhost\n"))
            assertTrue(hosts.endsWith("203.0.113.12 registry.npmjs.org\n"))
            assertEquals("/root/.dsh-mobile/npm-install", result[2].target)
            assertArrayEquals(bytes, File(result[2].source, "lock.json").readBytes())
            File(result[2].source, "retry").writeText("archive")
            result
        }
        assertFalse(File(bound.first().source).exists())
        assertFalse(File(bound.last().source, "lock.json").exists())
        assertTrue(File(bound.last().source, "retry").exists())
        // 新版本没有预置锁，也不能继承上一次的 DNS 绑定。成功后只释放安装目录。
        var removed = false
        val cleanup = RuntimeResidueCleanup(strictDelete = { file, parent ->
            assertEquals(File(cache, RuntimeCacheEntries.PROOT_TMP), parent)
            assertEquals(File(parent, "harness-npm"), file)
            removed = true
        })
        HarnessInstallFiles(cache, cleanup).use { files ->
            files.prepare(entry.copy(version = "0.3.0-rc.5"), null) { throw FileNotFoundException() }
            assertEquals("-", files.lockDigest)
            assertEquals(mounts, files.mounts(mounts).dropLast(1))
            files.installed = true
        }
        assertTrue(removed)
    }

    @Test fun incompleteOrOversizedLockIsNeverPublished() {
        for (size in listOf(0, 8 * 1024 * 1024 + 1)) {
            val cache = folder.newFolder()
            HarnessInstallFiles(cache).use { files ->
                assertThrows(RuntimeFailure::class.java) {
                    files.prepare(entry, null) { ByteArray(size).inputStream() }
                }
                assertEquals("-", files.lockDigest)
                assertTrue(File(files.mounts(mounts).last().source).list()!!.isEmpty())
            }
        }
    }

    @Test fun rejectsUnsafeAddressesAndPaths() {
        assertNull(RuntimeDns.npmHosts(null))
        assertNull(RuntimeDns.npmHosts(InetAddress.getByName("2001:db8::1")))
        assertThrows(RuntimeFailure::class.java) { RuntimeDns.npmHosts(InetAddress.getByName("127.0.0.1")) }
        val cache = folder.newFolder()
        assertThrows(RuntimeFailure::class.java) {
            HarnessInstallFiles(cache).use { files ->
                files.prepare(entry.copy(version = "../other"), null) { error("Unexpected asset lookup") }
            }
        }
        File(cache, RuntimeCacheEntries.PROOT_TMP).writeText("keep")
        assertThrows(RuntimeFailure::class.java) {
            HarnessInstallFiles(cache).use { files ->
                files.prepare(entry, null) { error("Unexpected asset lookup") }
            }
        }
        assertEquals("keep", File(cache, RuntimeCacheEntries.PROOT_TMP).readText())
    }
}
