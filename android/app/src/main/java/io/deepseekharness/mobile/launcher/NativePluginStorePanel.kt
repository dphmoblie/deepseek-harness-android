@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class, androidx.compose.material3.ExperimentalMaterial3Api::class)

package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.R
import io.deepseekharness.mobile.runtime.HarnessPackageCatalog
import io.deepseekharness.mobile.runtime.PluginStoreCatalog
import io.deepseekharness.mobile.runtime.PluginStoreRequest
import io.deepseekharness.mobile.runtime.StoreAction
import io.deepseekharness.mobile.runtime.StoreRelease
import org.json.JSONObject

private enum class StoreFilter(val label: String) {
    ALL("全部"), UPDATES("可更新"), COMMUNITY("社区"), OFFICIAL("官方"), BUNDLED("预装"), LOCAL("已下载"),
}

private val StoreAction.label get() = when (this) {
    StoreAction.DOWNLOAD -> "仅下载"
    StoreAction.INSTALL -> "安装并绑定"
    StoreAction.LOCK -> "锁定版本"
    StoreAction.UNLOCK -> "解除锁定"
    StoreAction.UNBIND -> "解除绑定"
    StoreAction.REMOVE -> "清理下载缓存"
}

private data class StoreIntro(val name: String, val description: String, val impact: String)

/** 按已校验版本计数，不把版本进度当作网络字节进度。 */
internal data class StoreBatchProgress(val completed: Int, val total: Int) {
    init { require(total in 2..128 && completed in 0..total) }
    val percent get() = completed * 100 / total
}

private val intros = mapOf(
    "dsh-context" to StoreIntro("上下文洞察", "查看上下文用量与缓存命中率", "可读取会话用量与工具活动。"),
    "@eduwork/dsh-side-chat" to StoreIntro("会话侧聊", "从任意消息开启临时分支", "可读取会话消息并创建分支。"),
    "@linxin666/dsh-client-ui-task-board" to StoreIntro("任务看板", "按进度分列管理会话任务", "可读写工作区任务信息并关联会话。"),
)

private fun JSONObject?.rows(key: String, limit: Int): List<JSONObject> {
    val array = this?.optJSONArray(key) ?: return emptyList()
    return (0 until minOf(limit, array.length())).mapNotNull { array.optJSONObject(it) }
}

/** 显示名、来源、版本只来自 APK；访客只提供与可信条目对应的状态，不接收远程图标或富文本。 */
internal class StoreInventory(payload: JSONObject?, private val catalog: PluginStoreCatalog) {
    private val info = payload?.optJSONObject("store")
    val active = info?.optString("host")?.takeIf { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }
    val node = info?.optString("node")?.takeIf { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }
    val react = info?.optString("react")?.takeIf { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }
    private val copies = info.rows("copies", 64)
    private val downloads = info.rows("downloads", 128)
    private val installed = payload.rows("plugins", 32)
    val hosts = (listOfNotNull(active) + catalog.hosts).distinct()
    fun selected(id: String, host: String) = copies.firstOrNull {
        it.optString("id") == id && it.optString("host") == host && it.optBoolean("selected")
    }
    fun version(id: String, host: String): String? = (selected(id, host)?.optString("version")
        ?: installed.firstOrNull { host == active && it.optString("id") == id }?.optString("version"))
        ?.takeIf { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }
    fun canBind(row: StoreRelease, host: String): Boolean {
        if (host !in row.hosts) return false
        // 浏览其他 Harness 仍共用当前 Ubuntu 的 Node；未安装运行时时允许离线浏览目录。
        if (active != null && row.minimumNode != null &&
            (node == null || HarnessPackageCatalog.compareVersions(node, row.minimumNode) < 0)) return false
        val minimum = row.react?.removePrefix("^") ?: return true
        // 预览不能借用当前宿主的 React；切换到目标环境时由访客按实际安装树再次核对。
        if (host != active) return true
        val actual = react ?: return false
        return actual.substringBefore('.') == minimum.substringBefore('.') && HarnessPackageCatalog.compareVersions(actual, minimum) >= 0
    }
    fun recommended(group: List<StoreRelease>, host: String) = group.firstOrNull { canBind(it, host) }
    fun hasUpdate(row: StoreRelease, host: String): Boolean = canBind(row, host) && version(row.id, host)?.let {
        HarnessPackageCatalog.compareVersions(row.version, it) > 0
    } == true
    fun cached(row: StoreRelease) = downloads.any { it.optString("id") == row.id && it.optString("version") == row.version }
    /** 下载缓存跨宿主共享。目标版本只用于校验收录关系，不会写入绑定。 */
    fun pendingDownloads(id: String, host: String): List<PluginStoreRequest> {
        val current = active ?: return emptyList()
        return catalog.releases.filter { it.id == id && !cached(it) }.map { row ->
            PluginStoreRequest(StoreAction.DOWNLOAD, row, if (host in row.hosts) host else row.hosts.first(), current)
        }
    }
    fun prepared(row: StoreRelease, host: String) = copies.any { it.optString("id") == row.id && it.optString("version") == row.version && it.optString("host") == host }
    fun referenced(row: StoreRelease) = copies.any { it.optString("id") == row.id && it.optString("version") == row.version && it.optBoolean("selected") }
}

@Composable
private fun DownloadChoice(row: StoreRelease, checked: Boolean, onChange: (Boolean) -> Unit) {
    val palette = LocalDshPalette.current
    // 整行共用一个勾选节点，窄屏上版本号和支持的宿主可以分别换行。
    Row(
        Modifier.fillMaxWidth().background(if (checked) palette.accentSoft else palette.surfaceMuted, RoundedCornerShape(12.dp))
            .toggleable(checked, role = Role.Checkbox, onValueChange = onChange).heightIn(min = 48.dp).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked, onCheckedChange = null, colors = CheckboxDefaults.colors(checkedColor = palette.accent))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text("v${row.version} · ${(row.bytes + 1023) / 1024} KiB", color = palette.ink, fontWeight = FontWeight.SemiBold)
            Text("DSH ${row.hosts.joinToString(" · ")}", color = palette.muted, fontSize = 12.sp)
            row.minimumNode?.let { Text("Node.js ≥ $it", color = palette.muted, fontSize = 12.sp) }
            row.react?.let { Text("React $it", color = palette.muted, fontSize = 12.sp) }
        }
    }
}

@Composable
private fun StoreSheet(title: String, close: () -> Unit, body: @Composable ColumnScope.() -> Unit) {
    val palette = LocalDshPalette.current
    ModalBottomSheet(onDismissRequest = close, containerColor = palette.surface, contentColor = palette.ink,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 18.dp, end = 18.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(title, fontWeight = FontWeight.Bold, fontSize = 20.sp)
            body()
        }
    }
}

@Composable
internal fun NativePluginStorePanel(
    catalog: PluginStoreCatalog?, plugins: JSONObject?, installed: Boolean, running: Boolean, busy: Boolean,
    initialQuery: String, tr: (String) -> String, onAction: (List<PluginStoreRequest>) -> Unit,
    onVersions: () -> Unit,
) {
    val palette = LocalDshPalette.current
    if (catalog == null) {
        if (!busy) DshSecondaryButton(tr("刷新"), onClick = { onAction(emptyList()) })
        return
    }
    val inventory = remember(plugins, catalog) { StoreInventory(plugins, catalog) }
    val active = inventory.active
    var preview by rememberSaveable(active) { mutableStateOf<String?>(null) }
    val host = preview?.takeIf { it in inventory.hosts } ?: inventory.hosts.first()
    var query by rememberSaveable(initialQuery) { mutableStateOf(initialQuery) }
    var filter by rememberSaveable { mutableStateOf(StoreFilter.ALL) }
    var choosing by remember { mutableStateOf(false) }
    var details by remember { mutableStateOf(initialQuery.takeIf { it in intros }) }
    var pending by remember { mutableStateOf<List<PluginStoreRequest>>(emptyList()) }
    val blocked = running || busy || !installed || active == null
    val rows = catalog.forHost(host)
    val recommended = rows.mapValues { (_, group) -> inventory.recommended(group, host) }
    val updates = recommended.values.filterNotNull().count { inventory.hasUpdate(it, host) }
    val search = query.trim()
    fun contains(vararg values: String) = values.any { it.contains(search, ignoreCase = true) }
    fun ask(action: StoreAction, release: StoreRelease) {
        if (!blocked && active != null) pending = listOf(PluginStoreRequest(action, release, host, active))
    }
    DshCard(focus = true, contentPadding = PaddingValues(15.dp), modifier = Modifier.clickable { choosing = true }) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(tr(if (host == active) "当前使用" else "预览版本"), color = if (host == active) palette.green else palette.muted, fontSize = 12.sp)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("DSH $host", fontSize = 20.sp, color = palette.ink, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f, false))
                    Icon(DshIcons.ChevronDown, null, tint = palette.ink, modifier = Modifier.size(18.dp))
                }
                Text(tr("按版本浏览") + " →", fontSize = 13.sp, color = palette.accent, fontWeight = FontWeight.SemiBold)
            }
            Image(painterResource(R.drawable.overlay_whale_happy), contentDescription = null, modifier = Modifier.size(74.dp))
        }
    }
    if (host != active && active != null) {
        DshInlineAlert(title = "DSH $active", message = tr("预先绑定不改变当前环境，切换 Harness 后才会加载。"),
            action = { DshSecondaryButton(tr("返回当前版本"), onClick = { preview = null }, compact = true) })
    }
    if (!installed || running || (!busy && active == null)) {
        Text(tr(when {
            !installed -> "请先安装 Ubuntu 运行时"
            running -> "请先停止 Harness 和 Ubuntu 终端"
            else -> "未能读取当前 Harness 版本"
        }), color = palette.muted, fontSize = 13.sp)
    }
    DshSearchBar(query, { query = it.take(128) }, tr("搜索插件名、包名或作者"), leadingSearchIcon = true,
        filterActive = filter != StoreFilter.ALL, onFilterClick = { filter = if (filter == StoreFilter.ALL) StoreFilter.LOCAL else StoreFilter.ALL })
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        StoreFilter.entries.forEach { category ->
            val selected = filter == category
            Surface(onClick = { filter = category }, shape = RoundedCornerShape(99.dp),
                color = if (selected) palette.accentSoft else palette.surface,
                border = BorderStroke(1.dp, if (selected) palette.accentLine else palette.line)) {
                Text(tr(category.label) + if (category == StoreFilter.UPDATES) " $updates" else "",
                    color = if (selected) palette.accent else palette.ink, modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp), fontSize = 13.sp)
            }
        }
    }
    val visible = rows.filter { (id, group) ->
        val intro = intros[id] ?: return@filter false
        contains(id, tr(intro.name), group.first().author) && when (filter) {
            StoreFilter.UPDATES -> recommended[id]?.let { inventory.hasUpdate(it, host) } == true
            StoreFilter.LOCAL -> group.any { inventory.cached(it) || inventory.prepared(it, host) }
            StoreFilter.ALL, StoreFilter.COMMUNITY -> true
            else -> false
        }
    }
    if (visible.isNotEmpty()) Text(tr("社区插件") + "  ${visible.size}", fontWeight = FontWeight.Bold, color = palette.ink)
    visible.forEach { (id, group) ->
        val intro = intros.getValue(id)
        val newest = recommended[id] ?: group.first()
        val version = inventory.version(id, host)
        val update = inventory.hasUpdate(newest, host)
        val badge = when (id) {
            "dsh-context" -> DshIcons.Layers to palette.accent
            "@eduwork/dsh-side-chat" -> DshIcons.MessageSquareText to palette.green
            else -> DshIcons.Workflow to palette.amberText
        }
        DshCard(modifier = Modifier.clickable { details = id }, contentPadding = PaddingValues(13.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(38.dp).background(badge.second.copy(alpha = .11f), RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                    Icon(badge.first, null, tint = badge.second, modifier = Modifier.size(21.dp))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(tr(intro.name), fontWeight = FontWeight.Bold, color = palette.ink, fontSize = 16.sp)
                    Text(tr(intro.description), color = palette.cardMuted, fontSize = 12.sp)
                    val label = when {
                        update -> "$version → ${newest.version}"
                        version == null && recommended[id] == null -> tr("无匹配版本")
                        else -> "v${version ?: newest.version}"
                    }
                    Text("$label · ${newest.author}", color = palette.cardMuted, fontSize = 11.sp)
                }
                if (update) DshPrimaryButton(tr("更新"), true, { details = id }, compact = true, fullWidth = false)
                else DshSecondaryButton(tr(if (version == null && recommended[id] != null) "安装" else "版本"), onClick = { details = id }, compact = true)
            }
        }
    }
    val official = listOf("Codex" to "@deepseek-ai/dsh-subagent-codex", "Claude Code" to "@deepseek-ai/dsh-subagent-claude-code")
        .filter { filter in listOf(StoreFilter.ALL, StoreFilter.OFFICIAL) && contains(it.first, it.second, tr("官方")) }
    if (official.isNotEmpty()) {
        Text(tr("官方按需下载"), fontWeight = FontWeight.Bold, color = palette.ink)
        DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 6.dp) {
            official.forEach { (name, id) ->
                Text("$name · " + tr("子智能体"), fontWeight = FontWeight.SemiBold, color = palette.ink)
                Text(id, color = palette.cardMuted, fontSize = 12.sp)
            }
            Text(tr("在 Harness 对话的官方插件页安装，不使用社区包覆盖。"), color = palette.cardMuted, fontSize = 13.sp)
        }
    }
    val bundled = listOf("dshmarket", "@deepseek-harness/dsh-mobile-shizuku").filter {
        filter in listOf(StoreFilter.ALL, StoreFilter.BUNDLED) && contains(it, tr("预装"))
    }
    if (bundled.isNotEmpty()) {
        Text(tr("预装"), fontWeight = FontWeight.Bold, color = palette.ink)
        DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 6.dp) {
            bundled.forEach { id -> Text(id, color = palette.ink, fontWeight = FontWeight.Medium) }
            Text(tr("随运行时提供，在插件管理中查看状态。"), color = palette.cardMuted, fontSize = 13.sp)
        }
    }
    if (visible.isEmpty() && official.isEmpty() && bundled.isEmpty()) Text(tr("没有匹配的插件"), color = palette.muted)
    if (rows.isEmpty()) Text(tr("此版本暂无已收录的社区插件"), color = palette.muted)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        DshSecondaryButton(tr("刷新"), !busy, { onAction(emptyList()) }, compact = true, icon = DshIcons.Refresh)
        DshSecondaryButton(tr("版本管理"), onClick = onVersions, compact = true)
    }
    if (choosing) StoreSheet(tr("按 Harness 版本浏览"), { choosing = false }) {
        Text(tr("只切换商店列表，不会切换运行环境。"), color = palette.muted)
        inventory.hosts.forEach { candidate ->
            val other = catalog.forHost(candidate)
            val differences = catalog.forHost(active.orEmpty()).keys.union(other.keys).mapNotNull { id ->
                val from = active?.let { inventory.version(id, it) ?: inventory.recommended(catalog.forHost(it)[id].orEmpty(), it)?.version }
                val to = inventory.version(id, candidate) ?: inventory.recommended(other[id].orEmpty(), candidate)?.version
                if (from == to || active == null) null else tr(intros[id]?.name ?: id) + "  " + (from ?: "—") + " → " + (to ?: tr("无匹配版本"))
            }
            Surface(onClick = { preview = candidate; choosing = false; filter = StoreFilter.ALL; query = "" },
                shape = RoundedCornerShape(16.dp), color = if (host == candidate) palette.accentSoft else palette.surfaceMuted) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("DSH $candidate" + if (active == candidate) " · " + tr("当前使用") else "", color = palette.ink, fontWeight = FontWeight.SemiBold)
                    differences.forEach { Text(it, fontSize = 12.sp, color = palette.muted) }
                }
            }
        }
    }
    val chosen = details
    if (pending.isNotEmpty()) {
        val first = pending.first()
        val row = first.release
        val batch = pending.size > 1
        var excluded by remember(pending) { mutableStateOf(emptySet<String>()) }
        val plans = pending.filterNot { it.release.version in excluded }
        StoreSheet(tr(if (batch) "选择下载版本" else first.action.label), { pending = emptyList() }) {
            Text(tr(intros.getValue(row.id).name), fontSize = 18.sp, fontWeight = FontWeight.Bold)
            Text("${row.id} · npm\nGitHub · ${row.repository}\n${row.license}", color = palette.muted, fontSize = 13.sp)
            if (batch) {
                pending.forEach { plan ->
                    val version = plan.release.version
                    DownloadChoice(plan.release, version !in excluded) { checked ->
                        excluded = if (checked) excluded - version else excluded + version
                    }
                }
                Text(tr("已选") + " ${plans.size} / ${pending.size}", fontWeight = FontWeight.SemiBold)
            } else {
                val old = inventory.version(row.id, first.host)
                val change = if (old != null && first.action == StoreAction.INSTALL) "$old → " else ""
                Text("DSH ${first.host} · $change${row.version}")
            }
            if (first.action == StoreAction.DOWNLOAD || first.action == StoreAction.INSTALL &&
                !inventory.cached(row) && !inventory.prepared(row, first.host)) {
                val bytes = catalog.downloadUpperBound(plans.map { it.release })
                Text(tr("最多下载（含依赖）") + " ${(bytes + 1023) / 1024} KiB", color = palette.muted, fontSize = 13.sp)
            }
            Text(tr(when (first.action) {
                StoreAction.INSTALL -> "仅在绑定的 Harness 版本加载。安装不执行脚本，启用后插件可运行代码。"
                StoreAction.DOWNLOAD -> "仅缓存校验后的安装包，不改变已启用的插件。"
                StoreAction.UNBIND -> "解除后该版本不再加载此插件，保留插件数据。"
                StoreAction.REMOVE -> "仅清理主包缓存，保留插件数据。"
                else -> "锁定后需先解锁才能更换插件版本。"
            }), color = palette.muted)
            if (first.action == StoreAction.INSTALL) Text(tr(intros.getValue(row.id).impact), color = palette.muted)
            DshPrimaryButton(tr("确认"), plans.isNotEmpty() && !blocked && active == first.expectedActive, {
                pending = emptyList()
                details = null
                onAction(plans)
            })
            DshSecondaryButton(tr("取消"), onClick = { pending = emptyList() }, fullWidth = true)
        }
    } else if (chosen != null) StoreSheet(tr(intros.getValue(chosen).name), { details = null }) {
        Text(chosen, color = palette.muted, fontSize = 13.sp)
        catalog.releases.firstOrNull { it.id == chosen }?.let {
            Text("GitHub · ${it.repository} · ${it.license}", color = palette.muted, fontSize = 12.sp)
        }
        Text("DSH $host · " + tr("插件版本管理"), fontWeight = FontWeight.SemiBold)
        val selected = inventory.selected(chosen, host)
        val locked = selected?.optBoolean("locked") == true
        if (rows[chosen].isNullOrEmpty()) Text(tr("无匹配版本"), color = palette.muted)
        rows[chosen].orEmpty().forEach { row ->
            val bound = selected?.optString("version") == row.version
            val compatible = inventory.canBind(row, host)
            val cached = inventory.cached(row)
            val prepared = inventory.prepared(row, host)
            HorizontalDivider(color = palette.line)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("v${row.version}", fontWeight = FontWeight.Bold)
                row.minimumNode?.let { minimum ->
                    val current = if (active != null) " · ${tr("当前使用")} ${inventory.node ?: "—"}" else ""
                    Text("Node.js ≥ $minimum$current", fontSize = 12.sp, color = if (compatible) palette.muted else palette.amberText)
                }
                row.react?.let { requirement ->
                    val current = if (host == active) " · ${tr("当前使用")} ${inventory.react ?: "—"}" else ""
                    Text("React $requirement$current", fontSize = 12.sp, color = if (compatible) palette.muted else palette.amberText)
                }
                if (!compatible) DshStatusChip(tr("无匹配版本"), DshChipTone.RED)
                if (bound) DshStatusChip(tr(if (locked) "已锁定" else "已绑定"), DshChipTone.ACCENT)
                if (cached) DshStatusChip(tr("已下载"), DshChipTone.SUCCESS)
                if (prepared && !bound) DshStatusChip(tr("本地副本"))
                if (bound && selected?.optBoolean("enabled") == false) DshStatusChip(tr("已禁用"))
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (bound) {
                    val action = if (locked) StoreAction.UNLOCK else StoreAction.LOCK
                    DshSecondaryButton(tr(action.label), !blocked, { ask(action, row) }, compact = true)
                    DshSecondaryButton(tr("解除绑定"), !blocked && !locked, { ask(StoreAction.UNBIND, row) }, compact = true)
                } else {
                    DshPrimaryButton(tr(if (prepared) "切换到此版本" else "安装并绑定"), !blocked && !locked && compatible,
                        { ask(StoreAction.INSTALL, row) }, compact = true, fullWidth = false)
                }
                if (!cached) DshSecondaryButton(tr("仅下载"), !blocked, { ask(StoreAction.DOWNLOAD, row) }, compact = true)
                else if (!inventory.referenced(row)) DshSecondaryButton(tr("清理下载缓存"), !blocked, { ask(StoreAction.REMOVE, row) }, compact = true)
            }
        }
        val missing = inventory.pendingDownloads(chosen, host)
        if (missing.size > 1 || missing.any { it.host != host }) {
            DshSecondaryButton(tr(if (missing.size > 1) "选择下载版本" else "下载其他版本"), !blocked,
                { pending = missing }, icon = DshIcons.Download, fullWidth = true)
        }
        DshSecondaryButton(tr("关闭"), onClick = { details = null }, fullWidth = true)
    }
}
