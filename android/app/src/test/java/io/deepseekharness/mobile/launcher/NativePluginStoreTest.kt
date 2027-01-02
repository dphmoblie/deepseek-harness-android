package io.deepseekharness.mobile.launcher

import io.deepseekharness.mobile.runtime.PluginStoreCatalog
import io.deepseekharness.mobile.runtime.PluginStoreRequest
import io.deepseekharness.mobile.runtime.StoreAction
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class NativePluginStoreTest {
    private val catalog = PluginStoreCatalog.parse(File("src/main/assets/support/plugin-store.json").readText())
    private val a = "0.2.2-rc.5"
    private val b = "0.3.0-rc.4"

    @Test fun `商店在插件管理下逐级返回且不增加底栏入口`() {
        val parent = listOf(Page.HOME, Page.PLUGINS)
        val branch = parent.navigating(Page.PLUGIN_STORE)
        assertTrue(shouldShowTaskProgress("插件商店", Page.PLUGIN_STORE))
        assertFalse(shouldShowTaskProgress("插件商店", Page.FILES))
        assertEquals(parent, branch.dropLast(1))
        assertEquals(parent, branch.navigating(Page.PLUGINS))
        assertEquals(listOf(Page.HOME, Page.SETTINGS), branch.navigating(Page.SETTINGS))
    }

    @Test fun `预览其它宿主不套用当前插件状态且下载与绑定分别显示`() {
        val group = catalog.forHost(a).getValue("dsh-context")
        val row = group.last()
        val copy = JSONObject().put("id", row.id).put("version", row.version).put("host", a)
            .put("selected", true).put("locked", true).put("enabled", true)
        val state = JSONObject().put("host", a).put("copies", JSONArray().put(copy)).put("downloads", JSONArray().put(copy))
        val inventory = StoreInventory(JSONObject().put("store", state), catalog)
        assertTrue(inventory.cached(row))
        assertTrue(inventory.prepared(row, a))
        assertTrue(inventory.hasUpdate(group.first(), a))
        assertFalse(inventory.prepared(row, b))
        assertFalse(inventory.hasUpdate(group.first(), b))
        assertTrue(inventory.referenced(row))
        assertNull(inventory.version(row.id, b))
        assertNull(StoreInventory(null, catalog).active)
    }

    @Test fun `侧聊按实际 Node 下界筛选且旧运行时仍可预下载`() {
        val id = "@eduwork/dsh-side-chat"
        fun inventory(node: String) = StoreInventory(JSONObject().put("store", JSONObject().put("host", a).put("node", node)), catalog)
        val group = catalog.forHost(b).getValue(id)
        for (node in listOf("24.19.0", "24.22.1-rc.1", "未知")) {
            val old = inventory(node)
            assertNull(old.recommended(group, a))
            assertNull(old.recommended(group, b))
            assertEquals(group.size, old.pendingDownloads(id, b).size)
        }
        assertEquals(group.first(), inventory("24.22.1").recommended(group, a))
        assertEquals(group.first(), inventory("24.23.0").recommended(group, b))
        assertEquals(group.first(), StoreInventory(null, catalog).recommended(group, b))
    }

    @Test fun `独立版按实际 React 选看板版本且预览不借用当前依赖`() {
        val board = "@linxin666/dsh-client-ui-task-board"
        val group = catalog.forHost(b).getValue(board)
        fun inventory(v: String) = StoreInventory(JSONObject().put("store", JSONObject().put("host", b).put("react", v)), catalog)
        val old = inventory("18.3.1")
        assertEquals("0.4.21", old.recommended(group, b)?.version)
        assertFalse(old.canBind(group.first(), b))
        assertEquals("0.4.37", inventory("19.3.1").recommended(group, b)?.version)
        assertNull(inventory("19.2.0").recommended(group, b))
        assertNull(inventory("未知").recommended(group, b))
        val target = "0.4.0-rc.2"
        assertEquals("0.4.46", old.recommended(catalog.forHost(target).getValue(board), target)?.version)
    }

    @Test fun `跨宿主勾选预下载时跳过已校验缓存且不改变绑定`() {
        val id = "@linxin666/dsh-client-ui-task-board"
        val state = JSONObject().put("host", a).put("react", "18.3.1")
        val cached = JSONObject().put("id", id).put("version", "0.4.21")
        state.put("downloads", JSONArray().put(cached))
        val inventory = StoreInventory(JSONObject().put("store", state), catalog)
        val plans = inventory.pendingDownloads(id, a)
        assertEquals(listOf("0.4.46", "0.4.37", "0.4.20"), plans.map { it.release.version })
        assertTrue(plans.all { it.action == StoreAction.DOWNLOAD && it.host in it.release.hosts && it.expectedActive == a })
        val selected = plans.filterNot { it.release.version == "0.4.37" }
        catalog.checkBatch(selected)
        assertEquals(2, selected.size)
        assertNull(inventory.selected(id, a))
        assertTrue(StoreInventory(null, catalog).pendingDownloads(id, a).isEmpty())
        assertTrue(inventory.pendingDownloads("unknown", a).isEmpty())
    }

    @Test fun `批量进度按已校验版本计数且不接受越界值`() {
        assertEquals(0, StoreBatchProgress(0, 3).percent)
        assertEquals(66, StoreBatchProgress(2, 3).percent)
        assertEquals(100, StoreBatchProgress(3, 3).percent)
        assertEquals(0, StoreBatchProgress(0, 1, "上下文洞察", "0.103.0").percent)
        assertThrows(IllegalArgumentException::class.java) { StoreBatchProgress(1, 0) }
        assertThrows(IllegalArgumentException::class.java) { StoreBatchProgress(4, 3) }
    }

    @Test fun `宿主列表当前优先且离线默认展示最新收录版本`() {
        assertEquals("0.4.0-rc.2", StoreInventory(null, catalog).hosts.first())
        val state = JSONObject().put("store", JSONObject().put("host", a))
        assertEquals(listOf(a, "0.4.0-rc.2", b), StoreInventory(state, catalog).hosts)
    }

    @Test fun `多版本预下载默认仅勾选当前宿主推荐兼容版本`() {
        val board = "@linxin666/dsh-client-ui-task-board"
        val state = JSONObject().put("store", JSONObject().put("host", b).put("react", "18.3.1"))
        val inventory = StoreInventory(state, catalog)
        val plans = inventory.pendingDownloads(board, b)
        assertEquals(setOf("0.4.21"), inventory.defaultDownloadSelection(plans, b))
        // 已缓存当前推荐版本时，默认不替用户全选其他旧版或跨宿主版本
        val cachedState = JSONObject().put("store", JSONObject().put("host", b).put("react", "18.3.1")
            .put("downloads", JSONArray().put(JSONObject().put("id", board).put("version", "0.4.21"))))
        val cachedInventory = StoreInventory(cachedState, catalog)
        assertTrue(cachedInventory.defaultDownloadSelection(cachedInventory.pendingDownloads(board, b), b).isEmpty())
    }

    @Test fun `宿主切换对比只反映真实绑定而不混入未安装推荐项`() {
        val emptyInventory = StoreInventory(JSONObject().put("store", JSONObject().put("host", a)), catalog)
        assertTrue(emptyInventory.bindingDiffs(b).isEmpty())
        val copy = JSONObject().put("id", "dsh-context").put("version", "0.102.0").put("host", a)
            .put("selected", true).put("locked", false).put("enabled", false)
        val boundInventory = StoreInventory(JSONObject().put("store", JSONObject().put("host", a)
            .put("copies", JSONArray().put(copy))), catalog)
        val diffs = boundInventory.bindingDiffs(b)
        assertEquals(1, diffs.size)
        assertEquals(HostBindingDiff("dsh-context", "0.102.0", true, null, false), diffs.single())
    }

    @Test fun `已下载视图可发现仅适配其他宿主的缓存以便清理`() {
        val sideChat = "@eduwork/dsh-side-chat"
        val download = JSONObject().put("id", sideChat).put("version", "0.1.5")
        val state = JSONObject().put("store", JSONObject().put("host", "0.4.0-rc.2").put("downloads", JSONArray().put(download)))
        val inventory = StoreInventory(state, catalog)
        val outside = inventory.cachedOutsideHost("0.4.0-rc.2")
        assertEquals(setOf(sideChat), outside.keys)
        assertEquals(listOf("0.1.5"), outside.getValue(sideChat).map { it.version })
    }

    @Test fun `商店提示按操作类型与禁用状态给出明确反馈`() {
        val row = catalog.forHost(a).getValue("dsh-context").first()
        val installActive = listOf(PluginStoreRequest(StoreAction.INSTALL, row, a, a))
        val installPreview = listOf(PluginStoreRequest(StoreAction.INSTALL, row, b, a))
        val download = listOf(PluginStoreRequest(StoreAction.DOWNLOAD, row, a, a))
        assertEquals("插件安装包已下载并校验", storeActionNotice(download, JSONObject()))
        assertEquals("已安装并绑定，下次启动生效", storeActionNotice(installActive, JSONObject()))
        assertEquals("已为所选版本预先绑定", storeActionNotice(installPreview, JSONObject()))
        val disabledCopy = JSONObject().put("id", row.id).put("version", row.version).put("host", a)
            .put("selected", true).put("enabled", false)
        val disabledResult = JSONObject().put("store", JSONObject().put("copies", JSONArray().put(disabledCopy)))
        assertEquals("已绑定，当前处于禁用状态，请前往插件管理启用", storeActionNotice(installActive, disabledResult))
        assertEquals("27 KiB", formatStoreSize(27118))
        assertEquals("3.7 MiB", formatStoreSize(3881000))
    }

    @Test fun `版本切换只显示已绑定的可信版本不输出事务路径`() {
        val row = catalog.forHost(a).getValue("dsh-context").first()
        val copy = JSONObject().put("id", row.id).put("host", a).put("version", row.version).put("integrity", row.integrity)
            .put("selected", true).put("enabled", true).put("transaction", "private")
        val index = JSONObject().put("format", 1).put("copies", JSONArray().put(copy))
        val result = catalog.bindings(index)
        assertEquals(1, result.length())
        assertFalse(result.getJSONObject(0).has("transaction"))
        copy.put("selected", false)
        assertEquals(0, catalog.bindings(index).length())
        copy.put("selected", true).put("id", "unknown")
        assertThrows(Exception::class.java) { catalog.bindings(index) }
    }
}
