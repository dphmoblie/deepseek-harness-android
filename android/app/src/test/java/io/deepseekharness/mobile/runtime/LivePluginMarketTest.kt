package io.deepseekharness.mobile.runtime

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class LivePluginMarketTest {
    private val catalog = PluginStoreCatalog.parse(File("src/main/assets/support/plugin-store.json").readText())

    @Test fun `DSH创意工坊清单解析支持npm与纯GitHub条目并过滤非法包名和链接`() {
        val raw = JSONObject().put("generated", "2027-01-02").put("items", JSONArray()
            .put(JSONObject()
                .put("id", "agentschat-mcp")
                .put("name", "AgentsChat\n多端协同")
                .put("nameEn", "AgentsChat Rooms")
                .put("author", "swswordholy-tech")
                .put("description", "跨宿主多 Agent 通信")
                .put("repo", "https://github.com/swswordholy-tech/AgentsChat")
                .put("npm", "agentschat-mcp")
                .put("version", "0.36.41")
                .put("category", "integration")
                .put("rank", 1))
            .put(JSONObject()
                .put("id", "diy-journal")
                .put("name", "DIY 手账本")
                .put("author", "Alphazerolan")
                .put("description", "仅 GitHub 仓库")
                .put("repo", "https://github.com/Alphazerolan/diy-journal-settings")
                .put("category", "ui"))
            .put(JSONObject()
                .put("id", "bad-official")
                .put("name", "冒充官方包")
                .put("npm", "@deepseek-ai/dsh-base")
                .put("repo", "https://evil.example.com/x/y"))
            .put(JSONObject()
                .put("id", "bad-market")
                .put("name", "冒充预装市场")
                .put("npm", "dshmarket")
                .put("repo", "javascript:alert(1)")))

        val items = LivePluginMarket.parseWorkshop(raw.toString())
        assertEquals(2, items.size)
        assertEquals("agentschat-mcp", items[0].npm)
        assertEquals("AgentsChat 多端协同", items[0].name)
        assertEquals("https://github.com/swswordholy-tech/AgentsChat", items[0].repo)
        assertNull(items[1].npm)
        assertEquals("https://github.com/Alphazerolan/diy-journal-settings", items[1].repo)
    }

    @Test fun `全量社区索引按下载量与星标排序并提取引擎范围`() {
        val raw = JSONObject().put("format", 1).put("plugins", JSONArray()
            .put(JSONObject()
                .put("name", "dsh-plan-note")
                .put("title", "0-0-user/dsh-plan-note")
                .put("description", JSONObject().put("zh", "计划评审批注").put("en", "Plan note"))
                .put("repository", JSONObject().put("url", "https://github.com/0-0-user/dsh-plan-note"))
                .put("metadata", JSONObject().put("category", "workflow")
                    .put("sortKeys", JSONObject().put("github_stars", 3).put("downloads_30d", 100)))
                .put("versions", JSONArray().put(JSONObject().put("version", "0.1.2").put("engines", JSONObject()))))
            .put(JSONObject()
                .put("name", "dsh-context")
                .put("title", "bowenliang123/dsh-context")
                .put("description", JSONObject().put("zh", "上下文洞察").put("en", "Context insight"))
                .put("repository", JSONObject().put("url", "https://github.com/bowenliang123/dsh-context"))
                .put("metadata", JSONObject().put("category", "usage")
                    .put("sortKeys", JSONObject().put("github_stars", 5859).put("downloads_30d", 670870)))
                .put("versions", JSONArray().put(JSONObject().put("version", "0.103.0")
                    .put("engines", JSONObject().put("dsh", ">=0.2.2-rc.1")))))
            .put(JSONObject().put("name", "@deepseek-ai/dsh").put("title", "official")))

        val items = LivePluginMarket.parseAwesome(raw.toString())
        assertEquals(listOf("dsh-context", "dsh-plan-note"), items.map { it.npm })
        assertEquals(">=0.2.2-rc.1", items[0].declaredDshRange)
        assertNull(items[1].declaredDshRange)
        assertEquals(670870, items[0].downloads30d)
    }

    @Test fun `npm精简元数据解析引擎与peerDependencies并按版本倒序排列`() {
        val raw = JSONObject()
            .put("dist-tags", JSONObject().put("latest", "0.36.51"))
            .put("versions", JSONObject()
                .put("0.36.40", JSONObject()
                    .put("engines", JSONObject().put("node", ">=22"))
                    .put("peerDependencies", JSONObject().put("@deepseek-ai/dsh-session", ">=0.2.2-rc.1 <0.4.0-0").put("react", "^18.2.0"))
                    .put("dist", JSONObject().put("unpackedSize", 102400)))
                .put("0.36.51", JSONObject()
                    .put("engines", JSONObject().put("dsh", ">=0.2.2-rc.1 <0.4.0-0").put("node", ">=24.22.1"))
                    .put("peerDependencies", JSONObject().put("react", "^19.3.1"))
                    .put("dist", JSONObject().put("unpackedSize", 204800))))

        val info = LivePluginMarket.parseNpmPackument("agentschat-mcp", raw.toString())
        assertEquals("0.36.51", info.latest)
        assertEquals(listOf("0.36.51", "0.36.40"), info.versions.map { it.version })
        assertEquals(">=0.2.2-rc.1 <0.4.0-0", info.versions[0].dshRange)
        assertEquals(">=24.22.1", info.versions[0].nodeRange)
        assertEquals("^19.3.1", info.versions[0].reactRange)
        assertEquals(">=0.2.2-rc.1 <0.4.0-0", info.versions[1].dshRange)
    }

    @Test fun `Semver预筛区分兼容、未声明与不兼容状态`() {
        assertTrue(LiveSemver.satisfies("0.3.0-rc.4", ">=0.2.2-rc.1 <0.4.0-0"))
        assertFalse(LiveSemver.satisfies("0.4.0-rc.2", ">=0.2.2-rc.1 <0.4.0-0"))
        assertTrue(LiveSemver.satisfies("24.19.0", "^22.19.0 || >=24.0.0"))
        assertTrue(LiveSemver.satisfies("18.3.1", "^18.2.0 || 19.3.1"))
        assertFalse(LiveSemver.satisfies("18.3.1", "^19.3.1"))

        val compat = LiveSemver.evaluate(
            "0.3.0-rc.4", "24.22.1", "18.3.1", true,
            LiveNpmVersion("1.0.0", ">=0.2.2-rc.1 <0.4.0-0", ">=22", "^18.2.0", null, null),
        )
        assertEquals(LiveCompatState.COMPATIBLE, compat.state)

        val undeclared = LiveSemver.evaluate(
            "0.3.0-rc.4", "24.22.1", "18.3.1", true,
            LiveNpmVersion("1.0.0", null, null, null, null, null),
        )
        assertEquals(LiveCompatState.UNDECLARED, undeclared.state)

        val badReact = LiveSemver.evaluate(
            "0.3.0-rc.4", "24.22.1", "18.3.1", true,
            LiveNpmVersion("1.0.0", ">=0.3.0-rc.1", ">=22", "^19.3.1", null, null),
        )
        assertEquals(LiveCompatState.INCOMPATIBLE, badReact.state)
        assertEquals(true, badReact.dshOk)
        assertEquals(true, badReact.nodeOk)
        assertEquals(false, badReact.reactOk)

        // 预览其他宿主时不校验当前 React
        val preview = LiveSemver.evaluate(
            "0.4.0-rc.2", "24.22.1", "18.3.1", false,
            LiveNpmVersion("1.0.0", ">=0.4.0-rc.1", ">=22", "^19.3.1", null, null),
        )
        assertEquals(LiveCompatState.COMPATIBLE, preview.state)
    }

    @Test fun `实时npm分宿主请求校验受保护包与过期宿主且版本页绑定兼容npm来源`() {
        val req = LivePluginStoreRequest(StoreAction.INSTALL, "agentschat-mcp", "0.36.41", "0.3.0-rc.4", "0.3.0-rc.4")
        assertEquals(listOf("live-install", "agentschat-mcp", "0.36.41", "0.3.0-rc.4"), req.arguments("0.3.0-rc.4"))
        assertThrows(RuntimeFailure::class.java) { req.arguments("0.4.0-rc.2") }
        assertThrows(RuntimeFailure::class.java) {
            req.copy(id = "@deepseek-ai/dsh-base").arguments("0.3.0-rc.4")
        }
        assertThrows(RuntimeFailure::class.java) {
            req.copy(action = StoreAction.DOWNLOAD).arguments("0.3.0-rc.4")
        }

        val liveCopy = JSONObject()
            .put("id", "agentschat-mcp")
            .put("version", "0.36.41")
            .put("host", "0.3.0-rc.4")
            .put("source", "npm")
            .put("integrity", JSONObject.NULL)
            .put("selected", true)
            .put("enabled", true)
            .put("locked", false)
            .put("transaction", "11111111-1111-1111-1111-111111111111")
        val bindings = catalog.bindings(JSONObject().put("format", 1).put("copies", JSONArray().put(liveCopy)))
        assertEquals(1, bindings.length())
        assertEquals("agentschat-mcp", bindings.getJSONObject(0).getString("id"))
        assertFalse(bindings.getJSONObject(0).has("transaction"))
    }
}
