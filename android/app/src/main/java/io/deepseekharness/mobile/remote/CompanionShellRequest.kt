package io.deepseekharness.mobile.remote

import io.deepseekharness.mobile.runtime.RuntimeFailure
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** 已认证的设备桥只接收固定的执行与取消请求。 */
internal sealed interface CompanionShellRequest {
    val id: String

    data class Run(
        override val id: String,
        val peer: String,
        val generation: String,
        val script: String,
        val justification: String,
    ) : CompanionShellRequest

    data class Cancel(override val id: String) : CompanionShellRequest

    companion object {
        const val COMMAND = "companionShell"
        private val requestId = Regex("^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
        private val scriptControl = Regex("[\\x00-\\x08\\x0b-\\x1f\\x7f-\\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]")
        private val reasonControl = Regex("[\\p{Cc}\\p{Cf}]")

        fun parse(text: String): CompanionShellRequest {
            val input = runCatching { JSONObject(text) }.getOrElse { invalid() }
            val id = input.string("id").takeIf(requestId::matches) ?: invalid()
            return when (input.opt("action")) {
                "cancel" -> {
                    if (input.keys().asSequence().any { it !in setOf("action", "id") }) invalid()
                    Cancel(id)
                }
                "run" -> {
                    if (input.keys().asSequence().any { it !in setOf("action", "id", "peer", "generation", "script", "justification") }) invalid()
                    val peer = input.string("peer").takeIf(CompanionDeviceIdentity.DEVICE_ID::matches) ?: invalid()
                    val generation = input.string("generation").takeIf(requestId::matches) ?: invalid()
                    // 与两端插件按同一 UTF-8 字节数和显示控制字符规则验收。
                    val justification = input.string("justification")
                    val script = input.string("script")
                    if (!justification.validUtf8(512) || reasonControl.containsMatchIn(justification)) invalid()
                    if (script.isBlank() || !script.validUtf8(16 * 1024) || scriptControl.containsMatchIn(script)) invalid()
                    Run(id, peer, generation, script, justification)
                }
                else -> invalid()
            }
        }

        private fun JSONObject.string(key: String) = opt(key) as? String ?: invalid()

        private fun String.validUtf8(maxBytes: Int) = length <= maxBytes &&
            Charsets.UTF_8.newEncoder().canEncode(this) && toByteArray(Charsets.UTF_8).size <= maxBytes

        private fun invalid(): Nothing = throw RuntimeFailure("COMPANION_SHELL_INVALID", "协同命令参数无效")
    }
}

/** 取消可先于执行到达回环桥。同一执行标识在保留期内只能使用一次。 */
internal class CompanionShellRuns {
    internal class Run(private val worker: Thread) {
        private val cancelled = AtomicBoolean()
        private val finished = CountDownLatch(1)
        private var cleanupConfirmed = true

        fun cancel() {
            if (cancelled.compareAndSet(false, true)) worker.interrupt()
        }

        fun check() {
            if (cancelled.get() || Thread.currentThread().isInterrupted) {
                throw RuntimeFailure("COMPANION_SHELL_CANCELLED", "协同命令已取消")
            }
        }

        fun finish(confirmed: Boolean) {
            cleanupConfirmed = confirmed
            finished.countDown()
        }

        fun awaitCleanup(): Boolean = finished.await(4, TimeUnit.SECONDS) && cleanupConfirmed
    }

    private var active: Pair<String, Run>? = null
    private val seen = LinkedHashMap<String, Long>()
    private val unconfirmed = mutableSetOf<String>()

    @Synchronized
    fun begin(id: String): Run {
        prune()
        if (seen.containsKey(id)) throw RuntimeFailure("COMPANION_SHELL_CANCELLED", "协同命令已经结束或取消")
        if (active != null) throw RuntimeFailure("COMPANION_SHELL_BUSY", "本机已有协同命令正在执行")
        return Run(Thread.currentThread()).also {
            remember(id)
            active = id to it
        }
    }

    @Synchronized
    fun finish(run: Run, cleanupConfirmed: Boolean) {
        val current = active
        if (current?.second === run) {
            seen[current.first] = System.nanoTime()
            if (!cleanupConfirmed) unconfirmed.add(current.first)
            run.finish(cleanupConfirmed)
            active = null
        }
    }

    fun cancel(id: String) {
        val run = synchronized(this) {
            prune()
            remember(id)
            if (id in unconfirmed) cleanupUnconfirmed()
            active?.takeIf { it.first == id }?.second?.also(Run::cancel)
        } ?: return
        if (!run.awaitCleanup()) cleanupUnconfirmed()
    }

    private fun remember(id: String) {
        if (seen.containsKey(id)) return
        if (seen.size >= MAX_RECORDS) {
            throw RuntimeFailure("COMPANION_SHELL_BUSY", "协同命令记录已达到上限")
        }
        seen[id] = System.nanoTime()
    }

    private fun prune() {
        val now = System.nanoTime()
        seen.entries.removeAll {
            val expired = it.key != active?.first && now - it.value >= RETENTION_NANOS
            if (expired) unconfirmed.remove(it.key)
            expired
        }
    }

    private fun cleanupUnconfirmed(): Nothing =
        throw RuntimeFailure("SHELL_CLEANUP_UNCONFIRMED", "安卓设备未确认协同命令已退出")

    private companion object {
        const val MAX_RECORDS = 256
        val RETENTION_NANOS = TimeUnit.MINUTES.toNanos(5)
    }
}
