package io.deepseekharness.mobile.launcher

import io.deepseekharness.mobile.ExternalBrowsers
import io.deepseekharness.mobile.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.Base64

class LauncherBoundariesTest {
    @Test fun `每次询问不接受未展示的包名或无效包名`() {
        val browser = ExternalBrowsers.Browser("org.example.browser", "浏览器")
        val request = BrowserPrompt(listOf(browser), "session-one")
        assertTrue(request.accepts(browser.packageName))
        assertFalse(request.accepts("org.example.hidden"))
        assertFalse(request.accepts(browser.label))
        assertFalse(request.accepts("org.example.browser\n"))
        assertEquals("session-one", request.sessionId)
        assertFalse(BrowserPrompt(emptyList(), null).accepts(browser.packageName))
    }

    @Test fun `协同界面不接收本机身份和中继地址`() {
        val row = JSONObject().put("device_id", "dev_" + "b".repeat(43)).put("mode", "lan").put("online", true)
        val raw = JSONObject().put("device_id", "本机信息").put("mode", "relay").put("keep_alive", true)
            .put("relay_url", "不允许传入界面的字段").put("peers", JSONArray().put(row))
        val state = PairingOperations.summary(raw)
        assertEquals("relay", state.mode)
        assertTrue(state.keepAlive)
        assertTrue(state.peers.single().online)
        assertFalse(state.toString().contains("本机信息"))
        assertFalse(state.toString().contains("不允许传入界面的字段"))
        row.put("device_id", "无效标识")
        assertThrows(IllegalArgumentException::class.java) { PairingOperations.summary(raw) }
    }

    @Test fun `模型探测仅列出本机保存凭据的供应商且端点变化必须重新确认`() {
        val custom = CustomModelProvider("sample", "自定义", CustomProviderApi.OPENAI_RESPONSES,
            "https://example.org:8443/api", emptyList())
        val initial = RuntimeSettings("", "", false, 14, configuredModelProviders = setOf(ModelProvider.DEEPSEEK),
            harnessConfiguredModelProviders = setOf(ModelProvider.OPENAI), customModelProviders = listOf(custom),
            configuredCustomModelProviders = setOf(custom.id))
        val choices = initial.catalogChoices()
        assertEquals(listOf("deepseek", "sample"), choices.map { it.id })
        assertEquals("https://example.org:8443", choices.last().endpoint)
        assertTrue(choices.first().canSelect)
        assertFalse(choices.last().canSelect)
        val changed = initial.copy(customModelProviders = listOf(custom.copy(baseUrl = "https://example.org:8443/another")))
        assertFalse(choices.last() in changed.catalogChoices())
    }

    @Test fun `续传只统计新增字节并按三秒窗口计算平均与预计剩余`() {
        val stats = LauncherDownloadStats()
        assertEquals(DownloadStats(0, 0, null, false), stats.sample(0, 1000, 2000))
        assertEquals(0, stats.sample(2000, 1200, 2000).speed)
        assertEquals(DownloadStats(100, 3, 7, false), stats.sample(3000, 1300, 2000))
        assertEquals(DownloadStats(80, 6, 7, false), stats.sample(6000, 1450, 2000))
        assertEquals(DownloadStats(0, 17, null, true), stats.sample(17000, 1450, 2000))
        assertEquals(0L, stats.sample(18000, 2000, 2000).etaSeconds ?: -1L)
    }

    @Test fun `新下载或进度回退时不沿用旧速度和耗时`() {
        val stats = LauncherDownloadStats()
        stats.sample(1000, 0, 0)
        assertNull(stats.sample(4000, 100, 0).etaSeconds)
        val zero = DownloadStats(0, 0, null, false)
        assertEquals(zero, stats.sample(4100, 50, 500))
        assertEquals(zero, stats.sample(5000, 200, 1000))
        assertEquals(zero, stats.sample(10, 200, 1000))
    }

    @Test fun `裁剪终端左边界不会产生半个汉字`() {
        val terminal = LauncherConsole()
        terminal.create("ubuntu") { "one" }
        val text = "你" + "a".repeat(32767)
        terminal.append("one", Base64.getEncoder().encodeToString(text.toByteArray()), false)
        assertEquals("a".repeat(32767), terminal.state.value.output)
    }

    @Test fun `单行终端拒绝控制符与多行粘贴并保留专用控制键`() {
        for (bad in listOf("one\ntwo\n", "one\r\n", "\u0000\n", "x\u2028y\n", "x".repeat(4097) + "\n")) {
            assertThrows(IllegalArgumentException::class.java) { LauncherConsole.input(bad) }
        }
        for (ok in listOf("单行\n", "\u0003", "\t", "\u001b[A", "\u001b[B")) {
            assertArrayEquals(ok.toByteArray(), Base64.getDecoder().decode(LauncherConsole.input(ok)))
        }
    }
}
