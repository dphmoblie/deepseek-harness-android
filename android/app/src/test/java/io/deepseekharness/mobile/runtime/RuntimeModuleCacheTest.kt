package io.deepseekharness.mobile.runtime

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

class RuntimeModuleCacheTest {
    private val secret = UUID.randomUUID().toString()
    private var generation: String? = "a".repeat(64)
    private var previous: String? = null
    private var bytes: ByteArray? = signedCandidate()

    private fun signedCandidate(): ByteArray {
        val payload = "[\"测试\",[]]"
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(), "HmacSHA256"))
        val sig = mac.doFinal("dsh-module-cache-v1\u0000$payload".toByteArray()).joinToString("") { "%02x".format(it) }
        return "$sig\n$payload".toByteArray()
    }

    private fun launch(writable: Boolean = true) = RuntimeModuleCache(
        read = { previous }, save = { if (writable) previous = it; writable },
        fingerprint = { generation }, candidate = { bytes },
    )

    private fun learn() {
        val cache = launch()
        assertEquals("record", cache.prepare(eligible = true, verified = false))
        assertNull(previous)
        assertEquals("recorded", cache.confirm(secret))
        assertEquals("disabled", cache.confirm(secret))
    }

    @Test fun `完整启动后只授权同代次已验证运行时且凭证单次消费`() {
        learn()
        val first = launch()
        val hash = first.prepare(true, true)!!
        assertTrue(hash.matches(Regex("[0-9a-f]{64}")))
        assertEquals("verified", first.confirm(UUID.randomUUID().toString()))
        assertEquals(hash, launch().prepare(true, true))
        // 模拟失败、取消或进程退出，不再调用确认。
        assertNull(previous)
        assertEquals("record", launch().prepare(true, true))
    }

    @Test fun `更换运行时或插件及修复后不能沿用旧表`() {
        learn()
        assertNull(launch(false).prepare(true, true))
        generation = "b".repeat(64)
        assertEquals("record", launch().prepare(true, true))
        learn()
        assertNull(launch().prepare(false, true))
        assertNull(previous)
        learn()
        assertEquals("record", launch().prepare(true, false))
        generation = null
        assertNull(launch().prepare(true, true))
    }

    @Test fun `凭证读写异常或重复准备不能续签上次的授权`() {
        learn()
        val broken = RuntimeModuleCache(
            read = { throw IllegalStateException() }, save = { previous = it; true },
            fingerprint = { error("读取失败时不能继续扫描") }, candidate = { bytes },
        )
        assertNull(broken.prepare(true, true))
        assertNull(previous)
        assertEquals("disabled", broken.confirm(secret))
        learn()
        val cache = launch()
        assertTrue(cache.prepare(true, true) != null)
        assertNull(cache.prepare(false, true))
        assertEquals("disabled", cache.confirm(secret))
        learn()
        val locked = RuntimeModuleCache(
            read = { previous }, save = { throw IllegalStateException() },
            fingerprint = { error("删除失败时不能继续扫描") }, candidate = { bytes },
        )
        assertNull(locked.prepare(true, true))
        assertEquals("disabled", locked.confirm(secret))
    }

    @Test fun `拒绝跨次签名和学习期间发生的链接变化`() {
        val first = launch()
        first.prepare(true, false)
        assertEquals("miss", first.confirm(UUID.randomUUID().toString()))
        assertNull(previous)
        val second = launch()
        second.prepare(true, false)
        generation = "其他依赖树"
        assertEquals("miss", second.confirm(secret))
        assertNull(previous)
    }

    @Test fun `损坏超长或替换候选时不续签`() {
        for (bad in listOf(null, byteArrayOf(), ByteArray(2097153), signedCandidate().also { it[it.lastIndex] = 0 })) {
            bytes = signedCandidate()
            learn()
            val next = launch()
            next.prepare(true, true)
            bytes = bad
            assertEquals("miss", next.confirm(secret))
            assertNull(previous)
        }
        previous = "${generation}:../../other"
        assertEquals("record", launch().prepare(true, true))
    }

    @Test fun `仅服务会话可传入学习标志或完整摘要`() {
        val input = ProotArgvInput("/runner", "/root", listOf("/bin/sh"), harnessPidFilePath = "/pid")
        fun flags(mode: String, session: Boolean = true) = RuntimeCommand.prootArgv(
            input.copy(moduleResolution = mode, harnessPidFilePath = if (session) "/pid" else null),
        ).filter { it.startsWith("DSH_MOBILE_RESOLUTION=") }
        for (mode in listOf("record", "a".repeat(64))) {
            assertEquals(listOf("DSH_MOBILE_RESOLUTION=$mode"), flags(mode))
            assertTrue(flags(mode, false).isEmpty())
        }
        for (mode in listOf("", "../other", "a".repeat(65), "record\nmore")) assertTrue(flags(mode).isEmpty())
    }

    @Test fun `宿主只读取固定目录的普通小文件`() {
        val root = Files.createTempDirectory("module-cache").toFile()
        try {
            val dir = root.resolve("usr/local/lib").also { it.mkdirs() }
            val file = dir.resolve(".dsh-module-cache-v1")
            assertNull(RuntimeModuleCache.readCandidate(root))
            file.writeBytes(signedCandidate())
            assertTrue(RuntimeModuleCache.readCandidate(root)!!.contentEquals(signedCandidate()))
            file.writeBytes(ByteArray(2097153))
            assertNull(RuntimeModuleCache.readCandidate(root))
            Files.delete(file.toPath())
            val other = dir.resolve("other").also { it.writeBytes(signedCandidate()) }
            if (runCatching { Files.createSymbolicLink(file.toPath(), other.toPath()) }.isSuccess) {
                assertNull(RuntimeModuleCache.readCandidate(root))
                Files.delete(file.toPath())
                assertFalse(file.exists())
            }
        } finally { root.deleteRecursively() }
    }
}
