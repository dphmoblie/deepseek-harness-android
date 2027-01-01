package io.deepseekharness.mobile.launcher

import java.util.Base64
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

/** 仅展示本页面显式打开的终端，不向界面发布会话标识、其他终端或内部设备命令输出。 */
internal data class ConsoleState(val kind: String? = null, val output: String = "", val exit: Int? = null) {
    val active get() = kind != null && exit == null
}

internal class LauncherConsole {
    private val data = MutableStateFlow(ConsoleState())
    val state = data.asStateFlow()
    @Volatile var session: String? = null
        private set
    // 伪终端可能拆开一个 UTF-8 字符；按字节维护有界尾部，避免分片解码永久丢字。
    private var tail = ByteArray(0)
    private val ansi = Regex("\\u001b\\[[0-?]*[ -/]*[@-~]")

    private class EarlyEvents(var bytes: ByteArray = ByteArray(0), var exit: Int? = null)
    private var creating: MutableMap<String, EarlyEvents>? = null

    /** 创建会话时读线程可能抢先回调。短暂分会话缓冲，绝不持锁等待远程服务。 */
    fun create(kind: String, open: () -> String) {
        synchronized(this) {
            check(creating == null && session == null)
            creating = linkedMapOf()
        }
        try {
            val id = open()
            synchronized(this) {
                val early = creating?.get(id)
                attach(kind, id)
                if (early != null) {
                    render(early.bytes)
                    early.exit?.let { exit(id, it) }
                }
            }
        } finally { synchronized(this) { creating = null } }
    }

    private fun early(id: String): EarlyEvents? {
        val pending = creating ?: return null
        if (session != null || id.length !in 1..128 || (pending.size >= 16 && id !in pending)) return null
        return pending.getOrPut(id) { EarlyEvents() }
    }

    @Synchronized fun attach(kind: String, id: String) {
        require(kind in setOf("ubuntu", "device") && id.isNotBlank() && session == null)
        tail = ByteArray(0)
        session = id
        data.value = ConsoleState(kind = kind)
    }

    @Synchronized fun append(id: String, payload: String, hidden: Boolean) {
        if (hidden || (id != session && creating == null) || payload.length !in 1..524_288) return
        val bytes = try { Base64.getDecoder().decode(payload) } catch (_: IllegalArgumentException) { return }
        if (id == session) render(bytes)
        else early(id)?.let { if (it.exit == null) it.bytes = clipped(it.bytes + bytes) }
    }

    // 左侧裁剪时跳过残缺的 UTF-8 续字节，不把半个字符显示成乱码。
    private fun clipped(bytes: ByteArray): ByteArray {
        if (bytes.size <= 32_768) return bytes
        var start = bytes.size - 32_768
        while (start < bytes.size && (bytes[start].toInt() and 0xC0) == 0x80) start++
        return bytes.copyOfRange(start, bytes.size)
    }

    private fun render(bytes: ByteArray) {
        tail = clipped(tail + bytes)
        val text = ansi.replace(tail.decodeToString(), "").replace("\r\n", "\n").replace('\r', '\n')
            .filter { it == '\t' || it == '\n' || !it.isISOControl() }
        data.value = data.value.copy(output = text)
    }

    @Synchronized fun exit(id: String, code: Int) {
        if (id != session) { early(id)?.exit = code; return }
        session = null
        tail = ByteArray(0)
        data.value = data.value.copy(exit = code)
    }

    @Synchronized fun clear() {
        tail = ByteArray(0)
        data.value = data.value.copy(output = "")
    }

    companion object {
        /** 简易终端仅接受单行手动输入及固定控制键，不能把多行粘贴当多条命令发送。 */
        fun input(text: String): String {
            val special = text in setOf("\u0003", "\t", "\u001b[A", "\u001b[B")
            require(text.length in 1..4097 && (special || (text.endsWith('\n') && isSingleLineInput(text.dropLast(1)))))
            return Base64.getEncoder().encodeToString(text.toByteArray(Charsets.UTF_8))
        }
    }
}

internal fun isSingleLineInput(text: String): Boolean = text.length <= 4096 && text.none {
    it.isISOControl() || it.code == 0x2028 || it.code == 0x2029
}
