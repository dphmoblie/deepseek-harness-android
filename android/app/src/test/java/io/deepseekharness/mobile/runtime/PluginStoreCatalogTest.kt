package io.deepseekharness.mobile.runtime

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class PluginStoreCatalogTest {
    private val text = File("src/main/assets/support/plugin-store.json").readText()
    private val catalog = PluginStoreCatalog.parse(text)

    @Test fun `同一插件按宿主选出不同的最高候选且可指定旧版`() {
        val a = "0.2.2-rc.5"
        val b = "0.3.0-rc.4"
        val c = "0.4.0-rc.2"
        val id = "@linxin666/dsh-client-ui-task-board"
        assertEquals(listOf("0.4.21", "0.4.37", "0.4.46"), listOf(a,b,c).map { catalog.forHost(it).getValue(id).first().version })
        assertFalse(catalog.forHost(c).containsKey("@eduwork/dsh-side-chat"))
        val old = catalog.forHost(a).getValue(id).last()
        assertEquals(listOf("install", id, "0.4.20", a), catalog.arguments(PluginStoreRequest(StoreAction.INSTALL, old, a, b), b))
    }

    @Test fun `过期页面和伪造发行包不能下发访客命令`() {
        val r = catalog.releases.first()
        val host = r.hosts.first()
        val request = PluginStoreRequest(StoreAction.DOWNLOAD, r, host, host)
        for (changed in listOf(request.copy(expectedActive = "0.0.0"), request.copy(host = "../"),
            request.copy(release = r.copy(version = "latest")), request.copy(release = r.copy(integrity = "x")),
            request.copy(release = r.copy(id = "@deepseek-ai/dsh")))) {
            assertThrows(RuntimeFailure::class.java) { catalog.arguments(changed, host) }
        }
    }

    @Test fun `拒绝重复目录项和未固定摘要的发行版`() {
        val data = JSONObject(text)
        val rows = data.getJSONArray("releases")
        rows.put(rows.getJSONObject(0))
        assertThrows(RuntimeFailure::class.java) { PluginStoreCatalog.parse(data.toString()) }
        assertThrows(RuntimeFailure::class.java) { PluginStoreCatalog.parse(text.replace("sha512-", "sha1-")) }
        assertThrows(RuntimeFailure::class.java) { PluginStoreCatalog.parse(text.replace("^19.3.1", "latest")) }
        assertThrows(RuntimeFailure::class.java) { PluginStoreCatalog.parse(text.replace(">=24.22.1", "24.x")) }
        assertThrows(RuntimeFailure::class.java) { PluginStoreCatalog.parse(text.replace("ECNU/EduWork", "ECNU/../other")) }
    }

    @Test fun `跨版本下载按唯一依赖估算流量且拒绝目录中缺失或重复的依赖`() {
        val rows = catalog.releases.filter { it.id == "dsh-context" }.take(2)
        val data = JSONObject(text)
        val dependencies = data.getJSONArray("dependencies")
        val zod = (0 until dependencies.length()).map { dependencies.getJSONObject(it) }.single { it.getString("id") == "zod" }
        assertEquals(rows.sumOf { it.bytes } + zod.getLong("bytes"), catalog.downloadUpperBound(rows))
        assertEquals(0L, catalog.downloadUpperBound(emptyList()))
        dependencies.put(zod)
        assertThrows(RuntimeFailure::class.java) { PluginStoreCatalog.parse(data.toString()) }
        assertThrows(RuntimeFailure::class.java) { PluginStoreCatalog.parse(text.replace("\"id\": \"zod\"", "\"id\": \"other\"")) }
        assertThrows(RuntimeFailure::class.java) { PluginStoreCatalog.parse(text.replace("\"zod\"", "\"@deepseek-ai/dsh\"")) }
    }

    @Test fun `首个下载前拒绝混入安装命令及重复版本或过期条目`() {
        val host = "0.2.2-rc.5"
        val group = catalog.forHost(host).getValue("dsh-context")
        val first = PluginStoreRequest(StoreAction.DOWNLOAD, group.first(), host, host)
        val second = first.copy(release = group.last())
        catalog.checkBatch(listOf(first, second))
        catalog.checkBatch(listOf(first.copy(action = StoreAction.INSTALL)))
        for (bad in listOf(first.copy(host = "0.3.0-rc.4"), second.copy(action = StoreAction.INSTALL),
            second.copy(expectedActive = "0.3.0-rc.4"), second.copy(release = group.last().copy(bytes = 1)),
            second.copy(release = catalog.forHost(host).getValue("@eduwork/dsh-side-chat").first()))) {
            assertThrows(RuntimeFailure::class.java) { catalog.checkBatch(listOf(first, bad)) }
        }
        assertThrows(RuntimeFailure::class.java) { catalog.checkBatch(emptyList()) }
    }
}
