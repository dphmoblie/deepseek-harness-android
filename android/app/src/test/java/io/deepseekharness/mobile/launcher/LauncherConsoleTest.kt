package io.deepseekharness.mobile.launcher

import org.junit.Assert.*
import org.junit.Test
import java.util.Base64

/** 仅用 Kotlin/JDK 对象验证早到事件、会话隔离与输出边界。 */
class LauncherConsoleTest {
    private fun enc(s: String) = Base64.getEncoder().encodeToString(s.toByteArray(Charsets.UTF_8))
    private fun enc(b: ByteArray) = Base64.getEncoder().encodeToString(b)
    private fun started(id: String = "s", kind: String = "ubuntu"): LauncherConsole =
        LauncherConsole().apply { create(kind) { id } }

    @Test
    fun 创建期间同步早到的输出与退出不丢失() {
        val c = LauncherConsole()
        c.create("ubuntu") { c.append("s", enc("早到"), false); c.exit("s", 11); "s" }
        assertEquals("ubuntu", c.state.value.kind)
        assertEquals("早到", c.state.value.output)
        assertEquals(11, c.state.value.exit ?: -1)
        assertFalse(c.state.value.active)
        assertNull(c.session)
    }

    @Test
    fun 隐藏输入与其他会话隔离() {
        val c = LauncherConsole()
        c.create("device") {
            c.append("本会话", enc("可见"), false); c.append("本会话", enc("隐藏"), true)
            c.append("他会话", enc("越界"), false); "本会话"
        }
        assertEquals("可见", c.state.value.output)
        c.append("他会话", enc("迟到"), false); c.append("本会话", enc("隐藏"), true)
        assertEquals("可见", c.state.value.output)
        assertEquals("本会话", c.session)
    }

    @Test
    fun 异常后清理创建状态并允许重试() {
        val c = LauncherConsole()
        try {
            c.create("ubuntu") { c.append("半途", enc("丢弃"), false); throw IllegalStateException("失败") }
            fail("应抛出异常")
        } catch (e: IllegalStateException) {
            assertEquals("失败", e.message)
        }
        assertNull(c.session)
        assertFalse(c.state.value.active)
        c.create("ubuntu") { c.append("重试", enc("成功"), false); "重试" }
        assertEquals("成功", c.state.value.output)
        assertTrue(c.state.value.active)
        assertEquals("重试", c.session)
    }

    @Test
    fun 退出后不再接收迟到输出() {
        val c = started("已退出")
        c.append("已退出", enc("保留"), false)
        c.exit("已退出", 3)
        c.append("已退出", enc("迟到"), false)
        assertEquals("保留", c.state.value.output)
        assertEquals(3, c.state.value.exit ?: -1)
        assertFalse(c.state.value.active)
        assertNull(c.session)
    }

    @Test
    fun 分片UTF8跨回调完整还原() {
        val c = started("分片")
        val bytes = "你好".toByteArray(Charsets.UTF_8)
        c.append("分片", enc(bytes.copyOfRange(0, 2)), false)
        c.append("分片", enc(bytes.copyOfRange(2, bytes.size)), false)
        assertEquals("你好", c.state.value.output)
    }

    @Test
    fun 尾部有界只保留最新字节() {
        val c = started("有界")
        c.append("有界", enc("X" + "Y".repeat(32_768)), false)
        val output = c.state.value.output
        assertEquals(32_768, output.length)
        assertEquals("Y".repeat(32_768), output)
        assertFalse(output.contains('X'))
    }

    @Test
    fun 坏编码与异常控制字符被安全处理() {
        val c = started("编码")
        c.append("编码", "不是Base64!!", false)
        assertEquals("", c.state.value.output)
        c.append("编码", enc("A\u0000B\u0007C\u001B[31m红\u001B[0m\r\nD\rE\tF"), false)
        assertEquals("ABC红\nD\nE\tF", c.state.value.output)
        val bad = started("坏字节")
        bad.append("坏字节", enc(byteArrayOf(0xC3.toByte(), 0x28.toByte())), false)
        assertEquals("\uFFFD(", bad.state.value.output)
        assertEquals("坏字节", bad.session)
    }
}
