package io.deepseekharness.mobile.runtime

import java.io.InputStream
import java.io.OutputStream
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 安装阶段进度的两处边界：
 *  1. [ProcessOutputTail] 的按行回调必须在任意分片下拼回完整行 —— 管道一次读多少字节没有承诺；
 *  2. [HarnessVersions.progressEvent] 只认脚本真的会打的阶段，陌生名字一律丢弃，
 *     否则界面会显示一个没有文案的键。
 */
class ProcessOutputTailTest {
    /** 每次最多吐 [chunk] 字节，模拟管道分片。 */
    private class ChunkedStream(text: String, private val chunk: Int) : InputStream() {
        private val bytes = text.toByteArray(Charsets.UTF_8)
        private var position = 0

        override fun read(): Int = if (position >= bytes.size) -1 else bytes[position++].toInt() and 0xFF

        override fun read(target: ByteArray, offset: Int, length: Int): Int {
            if (position >= bytes.size) return -1
            val count = minOf(length, chunk, bytes.size - position)
            bytes.copyInto(target, offset, position, position + count)
            position += count
            return count
        }
    }

    private class FakeProcess(private val stream: InputStream) : Process() {
        override fun getOutputStream(): OutputStream = OutputStream.nullOutputStream()
        override fun getInputStream(): InputStream = stream
        override fun getErrorStream(): InputStream = InputStream.nullInputStream()
        override fun waitFor(): Int = 0
        override fun exitValue(): Int = 0
        override fun destroy() = Unit
    }

    @Test
    fun `按行回调把跨分片的阶段行拼回完整 JSON`() {
        val lines = mutableListOf<String>()
        val text = "noise-1\r\nHARNESS-PROGRESS {\"stage\":\"fetch\",\"percent\":35}\n\n" +
            "HARNESS-PROGRESS {\"stage\":\"done\",\"percent\":100}\n"
        val tail = ProcessOutputTail.drain(FakeProcess(ChunkedStream(text, 7)), "test", onLine = { lines += it })
        tail.awaitClosed(1000)

        assertEquals(
            listOf(
                "noise-1",
                "HARNESS-PROGRESS {\"stage\":\"fetch\",\"percent\":35}",
                "HARNESS-PROGRESS {\"stage\":\"done\",\"percent\":100}",
            ),
            lines,
        )
        // 按行回调不影响尾部缓冲：日志面板仍然拿到完整输出。
        assertEquals(text, tail.snapshot())
        tail.close()
    }

    @Test
    fun `没有回调时也照常收尾部缓冲`() {
        val text = "a\r\nb\n"
        val tail = ProcessOutputTail.drain(FakeProcess(ChunkedStream(text, 3)), "test")
        tail.awaitClosed(1000)

        assertEquals(text, tail.snapshot())
        tail.close()
    }

    @Test
    fun `阶段行只接受已知阶段与 0 到 100 的完成度`() {
        assertEquals("fetch" to 35, HarnessVersions.progressEvent("HARNESS-PROGRESS {\"stage\":\"fetch\",\"percent\":35}"))
        // npm 日志与最终 JSON 都只是普通输出
        assertNull(HarnessVersions.progressEvent("added 1287 packages in 2m"))
        assertNull(HarnessVersions.progressEvent("{\"ok\":true}"))
        // 未知阶段：不显示没有文案的键
        assertNull(HarnessVersions.progressEvent("HARNESS-PROGRESS {\"stage\":\"download\",\"percent\":10}"))
        // 越界的完成度被夹到 0..100，而不是让界面画出超过 100% 的条
        assertEquals("fetch" to 100, HarnessVersions.progressEvent("HARNESS-PROGRESS {\"stage\":\"fetch\",\"percent\":140}"))
        assertEquals("fetch" to 0, HarnessVersions.progressEvent("HARNESS-PROGRESS {\"stage\":\"fetch\",\"percent\":-5}"))
        assertNull(HarnessVersions.progressEvent("HARNESS-PROGRESS 不是 JSON"))
    }

    @Test
    fun npmProgressCountsOfficialRequestsAndFlushesThrottledUpdatesAtStageEnd() {
        val events = mutableListOf<List<Any?>>()
        val completed = mutableListOf<NpmInstallProgress.Stage>()
        val tracker = NpmInstallProgress(
            { stage, percent, count, retries -> events.add(listOf(stage, percent, count, retries)) },
            { completed.add(it) },
        )
        val url = "https://registry.npmjs.org/@example%2ffixture"
        tracker.accept("HARNESS-PROGRESS {\"stage\":\"resolve\",\"percent\":15}", 0)
        tracker.accept("npm http fetch GET 200 $url 340ms (cache miss)", 2)
        tracker.accept("npm http fetch GET 304 $url 56ms attempt #2 (cache revalidated)", 3)
        tracker.accept("npm http fetch GET $url attempt 1 failed with ECONNRESET", 4)
        tracker.accept("npm http fetch GET $url attempt 2 failed with 503", 5)
        for (host in listOf("registry.npmjs.org.invalid", "registry.npmjs.org@invalid.example", "example.org")) {
            tracker.accept("npm http fetch GET 200 https://$host/pkg 110ms (cache miss)", 6)
            tracker.accept("npm http fetch GET https://$host/pkg attempt 1 failed with ECONNRESET", 6)
        }
        tracker.accept("npm http cache $url 3ms (cache hit)", 7)
        tracker.accept("npm http fetch GET 404 $url 4ms", 8)
        tracker.accept("npm http fetch GET 200 $url?secret=value 4ms", 9)
        tracker.accept("npm http fetch GET 200 $url 5ms", 10)
        assertEquals(listOf(listOf("resolve", 15, 0, 0), listOf("resolve", 15, 1, 0),
            listOf("resolve", 15, 2, 1)), events)
        tracker.accept("HARNESS-PROGRESS {\"stage\":\"lock\",\"percent\":25}", TimeUnit.SECONDS.toNanos(2))
        assertEquals(listOf(listOf("resolve", 15, 3, 2), listOf("lock", 25, 0, 0)), events.takeLast(2))
        for (attempt in 1..4) tracker.accept("npm http fetch GET $url attempt $attempt failed with 503", TimeUnit.SECONDS.toNanos(2))
        assertEquals(listOf(NpmInstallProgress.Stage("resolve", 3, 2000, null)), completed)
        tracker.accept("HARNESS-PROGRESS {\"stage\":\"bridge\",\"percent\":78}", TimeUnit.SECONDS.toNanos(3))
        assertEquals(listOf("lock", 25, 0, 3), events[events.lastIndex - 1])
        tracker.accept("npm http fetch GET 200 $url 16ms", TimeUnit.SECONDS.toNanos(4))
        assertEquals(listOf("bridge", 78, null, null), events.last())
    }

    @Test
    fun npmFailureRetainsLastStageAndOnlyReportsKnownNetworkErrors() {
        fun finish(timedOut: Boolean, terminal: String?): NpmInstallProgress.Stage? {
            val tracker = NpmInstallProgress({ _, _, _, _ -> }, {})
            tracker.accept("HARNESS-PROGRESS {\"stage\":\"fetch\",\"percent\":35}", 0)
            tracker.accept("npm http fetch GET https://registry.npmjs.org/pkg attempt 1 failed with ETIMEDOUT", 100)
            if (terminal != null) tracker.accept("npm error code $terminal", 200)
            return tracker.finish(timedOut, TimeUnit.SECONDS.toNanos(4))
        }
        val timeout = NpmInstallProgress.Stage("fetch", 0, 4000, "ETIMEDOUT")
        assertEquals(timeout, finish(true, null))
        for (code in listOf("EAI_AGAIN", "ECONNECTIONTIMEOUT", "EIDLETIMEOUT", "ERESPONSETIMEOUT", "ETRANSFERTIMEOUT")) {
            assertEquals(timeout.copy(error = code), finish(false, code))
            assertTrue(NpmInstallProgress.errorHint(code)!!.contains("DNS"))
        }
        for (code in listOf("ERESOLVE", "ENOSPC", "EINTEGRITY", "ETARGET", "E404")) {
            assertEquals(timeout.copy(error = code), finish(false, code))
            assertFalse(NpmInstallProgress.errorHint(code)!!.contains("DNS"))
        }
        assertEquals(timeout.copy(error = null), finish(false, "UNKNOWN_CODE"))
        assertEquals(timeout.copy(error = null), finish(false, "EAI_AGAIN extra text"))
        val head = "exit=1 signal=- error=- stdout=0B stderr=381B"
        assertEquals(head, HarnessVersions.safeProcessDetail("$head | npm error https://example.org/private"))
        val streamed = head.substringBefore(" stderr=")
        assertEquals(streamed, HarnessVersions.safeProcessDetail(streamed))
        assertEquals("", HarnessVersions.safeProcessDetail("npm error https://example.org/private"))
    }

    @Test
    fun `捕获到鉴权入口行时立即唤醒启动等待而不是睡满轮询周期`() {
        val output = PipedOutputStream()
        val input = PipedInputStream(output)
        val tail = ProcessOutputTail.drain(FakeProcess(input), "harness", harnessPort = 3080)
        try {
            val token = "a".repeat(43)
            val writer = Thread {
                Thread.sleep(30)
                output.write("dsh web: http://127.0.0.1:3080/?token=$token\n".toByteArray(Charsets.UTF_8))
                output.flush()
            }
            writer.isDaemon = true
            val startedNs = System.nanoTime()
            writer.start()
            tail.awaitLaunchSignal(2000)
            val elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedNs)

            assertEquals("http://127.0.0.1:3080/?token=$token", tail.harnessLaunchUrl())
            assertTrue("expected wake before full timeout, elapsed=${elapsedMs}ms", elapsedMs < 1000)
        } finally {
            runCatching { output.close() }
            tail.close()
        }
    }

    @Test
    fun `输出流提前关闭且未打印入口行时仅首次立即唤醒后续仍按超时等待避免空转`() {
        val tail = ProcessOutputTail.drain(FakeProcess(ChunkedStream("fatal error\n", 64)), "harness", harnessPort = 3080)
        try {
            tail.awaitClosed(1000)

            val firstStartNs = System.nanoTime()
            tail.awaitLaunchSignal(500)
            val firstElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - firstStartNs)
            assertTrue("首次感知流关闭应立即返回, elapsed=${firstElapsedMs}ms", firstElapsedMs < 200)

            val secondStartNs = System.nanoTime()
            tail.awaitLaunchSignal(120)
            val secondElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - secondStartNs)
            assertTrue("后续等待应按轮询周期休眠而非空转, elapsed=${secondElapsedMs}ms", secondElapsedMs >= 80)
        } finally {
            tail.close()
        }
    }
}
