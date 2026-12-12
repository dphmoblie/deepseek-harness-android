package io.deepseekharness.mobile.runtime.diagnostics

import android.content.SharedPreferences
import io.deepseekharness.mobile.runtime.RuntimeFailure
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNoException
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException
import java.lang.reflect.Proxy
import java.nio.file.Files
import java.nio.file.Path
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

class DiagnosticLogRetentionTest {
    @get:Rule val temporary = TemporaryFolder()

    // 本地已是次日，清理必须仍按 UTC 文件名判断，而不是本地日期或修改时间。
    private val clock = Clock.fixed(Instant.parse("2026-12-12T23:59:59Z"), ZoneOffset.ofHours(8))
    private val today = DiagnosticPolicy.utcDate(clock.instant())
    private val privateRoot get() = temporary.root.toPath().resolve("no-backup")
    private val originals get() = privateRoot.resolve(DIAGNOSTIC_DIRECTORY_NAME)
    private val cache get() = temporary.root.toPath().resolve("cache")

    // 只模拟实际使用的偏好方法。提交先更新内存，随后才返回写盘结果。
    private val values = mutableMapOf<String, Any?>()
    private val changes = mutableMapOf<String, Any?>()
    private var commit: () -> Boolean = { true }
    private val preferences = Proxy.newProxyInstance(
        javaClass.classLoader,
        arrayOf(SharedPreferences::class.java, SharedPreferences.Editor::class.java),
    ) { proxy, method, args ->
        when (method.name) {
            "getBoolean", "getInt" -> values[args[0]] ?: args[1]
            "edit" -> proxy
            "putBoolean", "putInt" -> proxy.also { changes[args[0] as String] = args[1] }
            "commit" -> {
                values.putAll(changes)
                changes.clear()
                commit()
            }
            else -> error("未预期的偏好操作：${method.name}")
        }
    } as SharedPreferences

    private fun log(delete: (Path) -> Boolean = Files::deleteIfExists) = DiagnosticLog(
        Files.createDirectories(privateRoot), cache, "test", preferences, clock, { _, _ -> }, delete,
    )

    private fun name(age: Long) = DiagnosticPolicy.fileName(today.minusDays(age))

    private fun file(directory: Path, name: String): Path =
        Files.write(Files.createDirectories(directory).resolve(name), byteArrayOf(65))

    @Test
    fun `普通写入按日节流_同日缩短期限立即清理并返回更新后的统计`() {
        val log = log()
        val expired = file(originals, name(2))
        val boundary = file(originals, name(1))
        val current = originals.resolve(name(0))
        log.setSettings(true, 30)
        val late = file(originals, name(31))
        log.record(DiagnosticLevel.INFO, DiagnosticEvent.APP_START)
        assertTrue(Files.exists(late))

        val state = log.setSettings(true, 1)
        assertFalse(Files.exists(expired))
        assertFalse(Files.exists(late))
        assertTrue(Files.exists(boundary))
        assertEquals(2, state.fileCount)
        assertEquals(Files.size(boundary) + Files.size(current), state.totalBytes)
        assertEquals(2, Files.readAllLines(current).count { "LOG_SETTINGS" in it })

        log.record(DiagnosticLevel.INFO, DiagnosticEvent.APP_START, instant = clock.instant().plusSeconds(1))
        assertFalse(Files.exists(boundary))
        assertTrue(Files.exists(current))
    }

    @Test
    fun `关闭收集仍按新期限清理_不创建目录也不碰原件以外的文件`() {
        val log = log()
        log.setSettings(false, 30)
        assertFalse(Files.exists(originals))
        val expired = file(originals, name(4))
        val retained = file(originals, name(3))
        val untouched = listOf(
            file(originals, "audit-2026-01-01.log"),
            file(originals, "diagnostic-2026-02-30.log"),
            file(originals, name(7) + ".bak"),
            file(originals.resolve(name(8)), name(9)),
            file(privateRoot.resolve("audit"), name(6)),
            file(privateRoot, "harness.log"),
            file(cache.resolve(DIAGNOSTIC_DIRECTORY_NAME), name(5)),
        )
        val state = log.setSettings(false, 3, false)
        assertFalse(state.enabled)
        assertFalse(state.includeHarnessLog)
        assertFalse(Files.exists(expired))
        assertEquals(1, state.fileCount)
        assertEquals(Files.size(retained), state.totalBytes)
        assertEquals(Files.getLastModifiedTime(retained).toMillis(), state.lastEntryAtMillis)
        assertFalse(Files.exists(originals.resolve(name(0))))
        untouched.forEach { assertEquals(1L, Files.size(it)) }
    }

    @Test
    fun `关闭时拒绝目录链接和原件链接`() {
        val log = log()
        val outside = file(cache, name(5))
        try {
            Files.createSymbolicLink(originals, cache)
        } catch (failure: Exception) {
            if (failure !is IOException && failure !is UnsupportedOperationException && failure !is SecurityException) {
                throw failure
            }
            assumeNoException("当前环境无法创建符号链接", failure)
        }
        assertEquals(0, log.setSettings(false, 1).fileCount)
        assertTrue(Files.exists(outside))
        Files.delete(originals)
        val link = Files.createSymbolicLink(Files.createDirectory(originals).resolve(name(6)), outside)
        assertEquals(0, log.setSettings(false, 1).fileCount)
        assertTrue(Files.isSymbolicLink(link))
        assertTrue(Files.exists(outside))
    }

    @Test
    fun `单个删除失败不撤销保存或阻断其他清理_已节流的另一实例同日重试`() {
        val writer = log()
        val failed = file(originals, name(5))
        val other = file(originals, name(6))
        writer.setSettings(true, 30)
        val settings = log { path ->
            if (path == failed) throw IOException("模拟删除失败")
            Files.deleteIfExists(path)
        }
        val state = settings.setSettings(true, 0)
        assertEquals(1, state.retentionDays)
        assertEquals(2, state.fileCount)
        assertTrue(Files.exists(failed))
        assertFalse(Files.exists(other))
        writer.record(DiagnosticLevel.INFO, DiagnosticEvent.APP_START)
        assertFalse(Files.exists(failed))
        assertEquals(1, writer.state().fileCount)
    }

    @Test
    fun `保存失败不按临时设置删除或记录_并发写入等待原有设置恢复`() {
        val settings = log()
        val writer = log()
        val retained = file(originals, name(5))
        settings.setSettings(true, 30, true)
        val committing = CountDownLatch(1)
        val release = CountDownLatch(1)
        val writing = CountDownLatch(1)
        commit = {
            committing.countDown()
            release.await(5, TimeUnit.SECONDS)
            false
        }
        val pool = Executors.newFixedThreadPool(2)
        try {
            val saving = pool.submit<RuntimeFailure> {
                assertThrows(RuntimeFailure::class.java) { settings.setSettings(false, 1, false) }
            }
            assertTrue(committing.await(5, TimeUnit.SECONDS))
            val recording = pool.submit<Triple<Boolean, Int, Boolean>> {
                writing.countDown()
                val observed = Triple(writer.enabled(), writer.retentionDays(), writer.includeHarnessLog())
                writer.record(DiagnosticLevel.INFO, DiagnosticEvent.APP_START)
                observed
            }
            assertTrue(writing.await(5, TimeUnit.SECONDS))
            assertThrows(TimeoutException::class.java) { recording.get(100, TimeUnit.MILLISECONDS) }
            release.countDown()
            assertEquals("SETTINGS_WRITE_FAILED", saving.get(5, TimeUnit.SECONDS).code)
            assertEquals(Triple(true, 30, true), recording.get(5, TimeUnit.SECONDS))
        } finally {
            release.countDown()
            pool.shutdownNow()
        }
        assertTrue(Files.exists(retained))
        val lines = Files.readAllLines(originals.resolve(name(0)))
        assertEquals(1, lines.count { "LOG_SETTINGS" in it })
        assertTrue(lines.last().contains("APP_START"))
    }
}
