@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class, androidx.compose.material3.ExperimentalMaterial3Api::class)

package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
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
import androidx.compose.ui.draw.clip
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
internal data class StoreBatchProgress(
    val completed: Int,
    val total: Int,
    val nameKey: String? = null,
    val version: String? = null,
) {
    init { require(total in 1..128 && completed in 0..total) }
    val percent get() = completed * 100 / total
}

internal data class HostBindingDiff(
    val id: String,
    val fromVersion: String?,
    val fromDisabled: Boolean,
    val toVersion: String?,
    val toDisabled: Boolean,
)

private val intros = mapOf(
    "dsh-context" to StoreIntro("上下文洞察", "查看上下文用量与缓存命中率", "可读取会话用量与工具活动。"),
    "@eduwork/dsh-side-chat" to StoreIntro("会话侧聊", "从任意消息开启临时分支", "可读取会话消息并创建分支。"),
    "@linxin666/dsh-client-ui-task-board" to StoreIntro("任务看板", "按进度分列管理会话任务", "可读写工作区任务信息并关联会话。"),
)

internal fun storePluginNameKey(id: String): String = intros[id]?.name ?: id

internal fun formatStoreSize(bytes: Long): String {
    if (bytes < 1024L * 1024L) return "${(bytes + 1023L) / 1024L} KiB"
    val tenths = (bytes * 10L + 512L * 1024L) / (1024L * 1024L)
    return "${tenths / 10}.${tenths % 10} MiB"
}

internal fun storeActionNotice(requests: List<PluginStoreRequest>, result: JSONObject): String {
    val first = requests.firstOrNull() ?: return "插件商店已更新"
    return when (first.action) {
        StoreAction.DOWNLOAD -> "插件安装包已下载并校验"
        StoreAction.INSTALL -> {
            val copies = result.optJSONObject("store")?.optJSONArray("copies")
            val disabled = (0 until minOf(64, copies?.length() ?: 0)).mapNotNull { copies?.optJSONObject(it) }
                .firstOrNull { it.optString("id") == first.release.id && it.optString("host") == first.host && it.optBoolean("selected") }
                ?.optBoolean("enabled", true) == false
            when {
                disabled -> "已绑定，当前处于禁用状态，请前往插件管理启用"
                first.host == first.expectedActive -> "已安装并绑定，下次启动生效"
                else -> "已为所选版本预先绑定"
            }
        }
        StoreAction.LOCK -> "已锁定插件版本"
        StoreAction.UNLOCK -> "已解除版本锁定"
        StoreAction.UNBIND -> "已解除插件绑定"
        StoreAction.REMOVE -> "已清理下载缓存"
    }
}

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
    /** 当前宿主置顶，其余按版本从新到旧排列，避免离线或首帧默认落到最旧版本。 */
    val hosts = (listOfNotNull(active) + catalog.hosts.reversed()).distinct()
    fun selected(id: String, host: String) = copies.firstOrNull {
        it.optString("id") == id && it.optString("host") == host && it.optBoolean("selected")
    }
    fun installedPlugin(id: String) = installed.firstOrNull { it.optString("id") == id }
    fun version(id: String, host: String): String? = (selected(id, host)?.optString("version")
        ?: installed.firstOrNull { host == active && it.optString("id") == id }?.optString("version"))
        ?.takeIf { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }
    fun nodeCompatible(row: StoreRelease): Boolean {
        // 浏览其他 Harness 仍共用当前 Ubuntu 的 Node；未安装运行时时允许离线浏览目录。
        if (active == null || row.minimumNode == null) return true
        return node != null && HarnessPackageCatalog.compareVersions(node, row.minimumNode) >= 0
    }
    fun reactCompatible(row: StoreRelease, host: String): Boolean {
        val minimum = row.react?.removePrefix("^") ?: return true
        // 预览不能借用当前宿主的 React；切换到目标环境时由访客按实际安装树再次核对。
        if (host != active) return true
        val actual = react ?: return false
        return actual.substringBefore('.') == minimum.substringBefore('.') &&
            HarnessPackageCatalog.compareVersions(actual, minimum) >= 0
    }
    fun canBind(row: StoreRelease, host: String): Boolean =
        host in row.hosts && nodeCompatible(row) && reactCompatible(row, host)
    fun recommended(group: List<StoreRelease>, host: String) = group.firstOrNull { canBind(it, host) }
    fun hasUpdate(row: StoreRelease, host: String): Boolean = canBind(row, host) && version(row.id, host)?.let {
        HarnessPackageCatalog.compareVersions(row.version, it) > 0
    } == true
    fun cached(row: StoreRelease) = downloads.any { it.optString("id") == row.id && it.optString("version") == row.version }
    /** 仅适配其他 DSH、但本机已有下载缓存的社区插件，便于在「已下载」中直接查看和清理。 */
    fun cachedOutsideHost(host: String): Map<String, List<StoreRelease>> {
        val currentIds = catalog.forHost(host).keys
        return catalog.releases.filter { it.id !in currentIds && cached(it) }.groupBy { it.id }
    }
    /** 下载缓存跨宿主共享。目标版本只用于校验收录关系，不会写入绑定。 */
    fun pendingDownloads(id: String, host: String): List<PluginStoreRequest> {
        val current = active ?: return emptyList()
        return catalog.releases.filter { it.id == id && !cached(it) }.map { row ->
            PluginStoreRequest(StoreAction.DOWNLOAD, row, if (host in row.hosts) host else row.hosts.first(), current)
        }
    }
    /** 多版本预下载默认仅勾选当前浏览宿主的推荐兼容版本，避免一次性勾选全部历史旧版或不兼容版本。 */
    fun defaultDownloadSelection(plans: List<PluginStoreRequest>, host: String): Set<String> {
        if (plans.size <= 1) return plans.map { it.release.version }.toSet()
        return setOfNotNull(plans.firstOrNull { canBind(it.release, host) }?.release?.version)
    }
    /** 只对比真实绑定关系，不把未安装的目录推荐版本混写成目标宿主已绑定状态。 */
    fun bindingDiffs(candidate: String): List<HostBindingDiff> {
        val current = active ?: return emptyList()
        if (current == candidate) return emptyList()
        val ids = copies.filter {
            it.optBoolean("selected") && (it.optString("host") == current || it.optString("host") == candidate)
        }.map { it.optString("id") }.distinct()
        return ids.mapNotNull { id ->
            val from = selected(id, current)
            val to = selected(id, candidate)
            val fromVersion = from?.optString("version")?.takeIf { it.isNotBlank() }
            val toVersion = to?.optString("version")?.takeIf { it.isNotBlank() }
            val fromDisabled = from?.optBoolean("enabled", true) == false
            val toDisabled = to?.optBoolean("enabled", true) == false
            if (fromVersion == toVersion && fromDisabled == toDisabled) null
            else HostBindingDiff(id, fromVersion, fromDisabled, toVersion, toDisabled)
        }
    }
    fun prepared(row: StoreRelease, host: String) = copies.any { it.optString("id") == row.id && it.optString("version") == row.version && it.optString("host") == host }
    fun referenced(row: StoreRelease) = copies.any { it.optString("id") == row.id && it.optString("version") == row.version && it.optBoolean("selected") }
}

@Composable
private fun DownloadChoice(
    row: StoreRelease,
    host: String,
    compatible: Boolean,
    checked: Boolean,
    tr: (String) -> String,
    onChange: (Boolean) -> Unit,
) {
    val palette = LocalDshPalette.current
    // 整行共用一个勾选节点，窄屏上版本号和支持的宿主可以分别换行。
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
            .background(if (checked) palette.accentSoft else palette.surfaceMuted)
            .toggleable(checked, role = Role.Checkbox, onValueChange = onChange).heightIn(min = 48.dp).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked, onCheckedChange = null, colors = CheckboxDefaults.colors(checkedColor = palette.accent))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("v${row.version} · ${formatStoreSize(row.bytes)}", color = palette.ink, fontWeight = FontWeight.SemiBold)
                when {
                    host in row.hosts && compatible -> DshStatusChip(tr("适配当前浏览"), DshChipTone.SUCCESS)
                    host in row.hosts -> DshStatusChip(tr("不兼容当前环境"), DshChipTone.RED)
                    else -> DshStatusChip(tr("其他 DSH"), DshChipTone.NEUTRAL)
                }
            }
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

private fun pluginBadge(id: String, palette: DshPalette) = when (id) {
    "dsh-context" -> DshIcons.Layers to palette.accent
    "@eduwork/dsh-side-chat" -> DshIcons.MessageSquareText to palette.green
    else -> DshIcons.Workflow to palette.amberText
}

@Composable
internal fun NativePluginStorePanel(
    catalog: PluginStoreCatalog?,
    plugins: JSONObject?,
    installed: Boolean,
    running: Boolean,
    busy: Boolean,
    initialQuery: String,
    installedHosts: Set<String> = emptySet(),
    tr: (String) -> String,
    onAction: (List<PluginStoreRequest>) -> Unit,
    onVersions: () -> Unit,
    onGoHome: () -> Unit = {},
    onPlugins: () -> Unit = {},
    onConsumeInitialQuery: () -> Unit = {},
) {
    val palette = LocalDshPalette.current
    if (catalog == null || (installed && plugins == null && busy)) {
        DshCard(contentPadding = PaddingValues(16.dp), verticalSpacing = 10.dp) {
            Text(tr(if (busy) "正在读取插件与环境信息…" else "尚未读取插件商店目录"), color = palette.cardMuted, fontSize = 13.5.sp)
            if (!busy) DshSecondaryButton(tr("刷新"), onClick = { onAction(emptyList()) }, compact = true, icon = DshIcons.Refresh)
        }
        return
    }
    val inventory = remember(plugins, catalog) { StoreInventory(plugins, catalog) }
    val active = inventory.active
    var preview by rememberSaveable(active) { mutableStateOf<String?>(null) }
    val host = preview?.takeIf { it in inventory.hosts } ?: inventory.hosts.first()
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf(StoreFilter.ALL) }
    var choosing by remember { mutableStateOf(false) }
    var details by remember { mutableStateOf<String?>(null) }
    var pending by remember { mutableStateOf<List<PluginStoreRequest>>(emptyList()) }
    LaunchedEffect(initialQuery) {
        if (initialQuery.isNotBlank()) {
            if (initialQuery in intros) details = initialQuery
            else query = initialQuery.take(128)
            onConsumeInitialQuery()
        }
    }
    val blocked = running || busy || !installed || active == null
    val rows = catalog.forHost(host)
    val recommended = rows.mapValues { (_, group) -> inventory.recommended(group, host) }
    val updates = recommended.values.filterNotNull().count { inventory.hasUpdate(it, host) }
    val cachedOutside = remember(plugins, catalog, host) { inventory.cachedOutsideHost(host) }
    val search = query.trim()
    fun contains(vararg values: String) = values.any { it.contains(search, ignoreCase = true) }
    fun ask(action: StoreAction, release: StoreRelease, targetHost: String = host) {
        val current = active ?: return
        if (!blocked) pending = listOf(PluginStoreRequest(action, release, targetHost, current))
    }

    DshCard(
        focus = true,
        contentPadding = PaddingValues(15.dp),
        modifier = Modifier.clip(RoundedCornerShape(20.dp))
            .dshPressable(pressedScale = 0.988f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = { choosing = true }),
    ) {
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
        DshInlineAlert(
            title = "${tr("当前使用")} DSH $active · ${tr("正在预览")} DSH $host",
            message = tr("预先绑定不改变当前环境，切换 Harness 后才会加载。"),
            action = { DshSecondaryButton(tr("返回当前版本"), onClick = { preview = null }, compact = true) },
        )
    }
    when {
        !installed -> DshInlineAlert(
            title = tr("请先安装 Ubuntu 运行时"),
            message = tr("安装运行环境后可下载和绑定社区插件。"),
            action = { DshSecondaryButton(tr("前往首页"), onClick = onGoHome, compact = true) },
        )
        running -> DshInlineAlert(
            title = tr("请先停止运行环境"),
            message = tr("运行中只能浏览和查看版本，停止后才能下载、安装或解绑插件。"),
            icon = DshIcons.Lock,
            action = { DshSecondaryButton(tr("前往首页停止"), onClick = onGoHome, compact = true) },
        )
        !busy && active == null -> DshInlineAlert(
            title = tr("未能读取当前 Harness 版本"),
            message = tr("请刷新商店状态后再操作。"),
            action = { DshSecondaryButton(tr("刷新"), onClick = { onAction(emptyList()) }, compact = true, icon = DshIcons.Refresh) },
        )
    }
    // 分类标签常驻展开在搜索框下方，搜索栏不再保留语义冲突的筛选按钮。
    DshSearchBar(query, { query = it.take(128) }, tr("搜索插件名、包名或作者"), leadingSearchIcon = true)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        StoreFilter.entries.forEach { category ->
            val selected = filter == category
            val suffix = if (category == StoreFilter.UPDATES && updates > 0) " $updates" else ""
            Surface(onClick = { filter = category }, shape = RoundedCornerShape(99.dp),
                color = if (selected) palette.accentSoft else palette.surface,
                border = BorderStroke(1.dp, if (selected) palette.accentLine else palette.line)) {
                Text(tr(category.label) + suffix,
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
    val visibleOutsideCached = if (filter == StoreFilter.LOCAL) {
        cachedOutside.filter { (id, group) ->
            val intro = intros[id] ?: return@filter false
            contains(id, tr(intro.name), group.first().author)
        }
    } else emptyMap()
    if (rows.isEmpty() && filter in listOf(StoreFilter.ALL, StoreFilter.COMMUNITY)) {
        Text(tr("此版本暂无已收录的社区插件"), color = palette.muted, fontSize = 13.sp)
    }
    if (visible.isNotEmpty()) Text(tr("社区插件") + "  ${visible.size}", fontWeight = FontWeight.Bold, color = palette.ink)
    visible.forEach { (id, group) ->
        val intro = intros.getValue(id)
        val newest = recommended[id] ?: group.first()
        val selectedCopy = inventory.selected(id, host)
        val version = inventory.version(id, host)
        val update = inventory.hasUpdate(newest, host)
        val locked = selectedCopy?.optBoolean("locked") == true
        val disabled = selectedCopy?.optBoolean("enabled", true) == false
        val hasCache = group.any { inventory.cached(it) }
        val incompatible = recommended[id] == null
        val badge = pluginBadge(id, palette)
        DshCard(
            modifier = Modifier.clip(RoundedCornerShape(18.dp))
                .dshPressable(pressedScale = 0.985f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = { details = id }),
            contentPadding = PaddingValues(13.dp),
            verticalSpacing = 8.dp,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(38.dp).background(badge.second.copy(alpha = .11f), RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                    Icon(badge.first, null, tint = badge.second, modifier = Modifier.size(21.dp))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(tr(intro.name), fontWeight = FontWeight.Bold, color = palette.ink, fontSize = 16.sp)
                    Text(tr(intro.description), color = palette.cardMuted, fontSize = 12.sp)
                    val label = when {
                        update -> "v$version → v${newest.version}"
                        version != null -> "v$version"
                        incompatible -> tr("不兼容当前环境")
                        else -> "v${newest.version}"
                    }
                    Text("$label · ${newest.author}", color = palette.cardMuted, fontSize = 11.sp)
                }
                when {
                    update -> DshPrimaryButton(tr("更新"), true, { details = id }, compact = true, fullWidth = false)
                    version == null && !incompatible -> DshSecondaryButton(tr("安装"), onClick = { details = id }, compact = true)
                    version == null -> DshSecondaryButton(tr("详情"), onClick = { details = id }, compact = true)
                    else -> DshSecondaryButton(tr("版本"), onClick = { details = id }, compact = true)
                }
            }
            if (selectedCopy != null || version != null || hasCache || incompatible) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    when {
                        locked -> DshStatusChip(tr("已锁定"), DshChipTone.ACCENT)
                        selectedCopy != null -> DshStatusChip(tr("已绑定"), DshChipTone.ACCENT)
                        version != null -> DshStatusChip(tr("已安装"), DshChipTone.ACCENT)
                    }
                    if (disabled) DshStatusChip(tr("已禁用"), DshChipTone.AMBER)
                    if (hasCache) DshStatusChip(tr("已下载"), DshChipTone.SUCCESS)
                    if (incompatible && version == null) DshStatusChip(tr("不兼容当前环境"), DshChipTone.RED)
                }
            }
        }
    }
    if (visibleOutsideCached.isNotEmpty()) {
        Text(tr("其他版本已下载缓存") + "  ${visibleOutsideCached.size}", fontWeight = FontWeight.Bold, color = palette.ink)
        visibleOutsideCached.forEach { (id, group) ->
            val intro = intros.getValue(id)
            val badge = pluginBadge(id, palette)
            DshCard(
                modifier = Modifier.clip(RoundedCornerShape(18.dp))
                    .dshPressable(pressedScale = 0.985f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = { details = id }),
                contentPadding = PaddingValues(13.dp),
                verticalSpacing = 8.dp,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(38.dp).background(badge.second.copy(alpha = .11f), RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                        Icon(badge.first, null, tint = badge.second, modifier = Modifier.size(21.dp))
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(tr(intro.name), fontWeight = FontWeight.Bold, color = palette.ink, fontSize = 16.sp)
                        Text(group.joinToString(" · ") { "v${it.version}" }, color = palette.cardMuted, fontSize = 12.sp)
                    }
                    DshSecondaryButton(tr("管理缓存"), onClick = { details = id }, compact = true)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    DshStatusChip(tr("其他 DSH"), DshChipTone.NEUTRAL)
                    DshStatusChip(tr("已下载"), DshChipTone.SUCCESS)
                }
            }
        }
    }
    val official = listOf("Codex" to "@deepseek-ai/dsh-subagent-codex", "Claude Code" to "@deepseek-ai/dsh-subagent-claude-code")
        .filter { filter in listOf(StoreFilter.ALL, StoreFilter.OFFICIAL) && contains(it.first, it.second, tr("官方")) }
    if (official.isNotEmpty()) {
        Text(tr("官方按需下载"), fontWeight = FontWeight.Bold, color = palette.ink)
        DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 8.dp) {
            official.forEach { (name, id) ->
                val state = inventory.installedPlugin(id)
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text("$name · " + tr("子智能体"), fontWeight = FontWeight.SemiBold, color = palette.ink)
                        Text(id, color = palette.cardMuted, fontSize = 12.sp)
                    }
                    if (state?.optBoolean("installed") == true) {
                        DshStatusChip(
                            tr(if (state.optBoolean("enabled")) "已启用" else "已禁用"),
                            if (state.optBoolean("enabled")) DshChipTone.SUCCESS else DshChipTone.AMBER,
                        )
                    }
                }
            }
            Text(tr("在 Harness 对话的官方插件页安装，不使用社区包覆盖。"), color = palette.cardMuted, fontSize = 13.sp)
        }
    }
    val bundled = listOf("dshmarket", "@deepseek-harness/dsh-mobile-shizuku").filter {
        filter in listOf(StoreFilter.ALL, StoreFilter.BUNDLED) && contains(it, tr("预装"))
    }
    if (bundled.isNotEmpty()) {
        Text(tr("预装"), fontWeight = FontWeight.Bold, color = palette.ink)
        DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 8.dp) {
            bundled.forEach { id ->
                val state = inventory.installedPlugin(id)
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(id, color = palette.ink, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                    if (state != null) {
                        DshStatusChip(
                            tr(if (state.optBoolean("enabled")) "已启用" else "已禁用"),
                            if (state.optBoolean("enabled")) DshChipTone.SUCCESS else DshChipTone.AMBER,
                        )
                    }
                }
            }
            Text(tr("随运行时提供，在插件管理中查看状态。"), color = palette.cardMuted, fontSize = 13.sp)
            DshSecondaryButton(tr("前往插件管理"), onClick = onPlugins, compact = true)
        }
    }
    val hasAnyItem = visible.isNotEmpty() || visibleOutsideCached.isNotEmpty() || official.isNotEmpty() || bundled.isNotEmpty()
    if (!hasAnyItem && !(rows.isEmpty() && filter in listOf(StoreFilter.ALL, StoreFilter.COMMUNITY) && search.isEmpty())) {
        Text(tr("没有匹配的插件"), color = palette.muted, fontSize = 13.sp)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        DshSecondaryButton(tr("刷新"), !busy, { onAction(emptyList()) }, compact = true, icon = DshIcons.Refresh)
        DshSecondaryButton(tr("版本管理"), onClick = onVersions, compact = true)
    }
    if (choosing) StoreSheet(tr("按 Harness 版本浏览"), { choosing = false }) {
        Text(tr("只切换商店列表，不会切换运行环境。"), color = palette.muted)
        inventory.hosts.forEach { candidate ->
            val otherCount = catalog.forHost(candidate).size
            val diffs = inventory.bindingDiffs(candidate)
            val isLocalInstalled = candidate == active || candidate in installedHosts
            Surface(onClick = { preview = candidate; choosing = false },
                shape = RoundedCornerShape(16.dp), color = if (host == candidate) palette.accentSoft else palette.surfaceMuted) {
                Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("DSH $candidate", color = palette.ink, fontWeight = FontWeight.SemiBold)
                        if (active == candidate) DshStatusChip(tr("当前使用"), DshChipTone.SUCCESS)
                        else if (isLocalInstalled) DshStatusChip(tr("本机已安装"), DshChipTone.ACCENT)
                    }
                    Text("${tr("社区插件")} $otherCount", fontSize = 12.sp, color = palette.muted)
                    diffs.forEach { diff ->
                        val fromText = when {
                            diff.fromVersion == null -> tr("未绑定")
                            diff.fromDisabled -> "v${diff.fromVersion}（${tr("已禁用")}）"
                            else -> "v${diff.fromVersion}"
                        }
                        val toText = when {
                            diff.toVersion == null -> tr("未绑定")
                            diff.toDisabled -> "v${diff.toVersion}（${tr("已禁用")}）"
                            else -> "v${diff.toVersion}"
                        }
                        Text("${tr(storePluginNameKey(diff.id))}  $fromText → $toText", fontSize = 12.sp, color = palette.muted)
                    }
                }
            }
        }
    }
    // 详情与二次确认共用同一弹窗实例，避免互斥挂载造成的闪退再弹起。
    val chosen = details
    if (pending.isNotEmpty() || chosen != null) {
        val sheetTitle = if (pending.isNotEmpty()) {
            tr(if (pending.size > 1) "选择下载版本" else pending.first().action.label)
        } else {
            tr(intros.getValue(chosen!!).name)
        }
        StoreSheet(sheetTitle, { pending = emptyList(); details = null }) {
            if (pending.isNotEmpty()) {
                val first = pending.first()
                val row = first.release
                val batch = pending.size > 1
                var selectedVersions by remember(pending, host) { mutableStateOf(inventory.defaultDownloadSelection(pending, host)) }
                val plans = if (batch) pending.filter { it.release.version in selectedVersions } else pending
                val compatibleVersions = remember(pending, host, plugins) {
                    pending.filter { inventory.canBind(it.release, host) }.map { it.release.version }.toSet()
                }
                Text(tr(intros.getValue(row.id).name), fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Text("${row.id} · npm\nGitHub · ${row.repository}\n${row.license}", color = palette.muted, fontSize = 13.sp)
                if (running) {
                    DshInlineAlert(
                        title = tr("请先停止运行环境"),
                        message = tr("停止后即可继续执行此操作。"),
                        icon = DshIcons.Lock,
                        action = { DshSecondaryButton(tr("前往首页停止"), onClick = { pending = emptyList(); details = null; onGoHome() }, compact = true) },
                    )
                }
                if (batch) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (compatibleVersions.isNotEmpty()) {
                            DshSecondaryButton(tr("仅选兼容"), onClick = { selectedVersions = compatibleVersions }, compact = true)
                        }
                        DshSecondaryButton(tr("全选"), onClick = { selectedVersions = pending.map { it.release.version }.toSet() }, compact = true)
                        DshSecondaryButton(tr("清空"), onClick = { selectedVersions = emptySet() }, compact = true)
                    }
                    pending.forEach { plan ->
                        val version = plan.release.version
                        DownloadChoice(
                            row = plan.release,
                            host = host,
                            compatible = inventory.canBind(plan.release, host),
                            checked = version in selectedVersions,
                            tr = tr,
                        ) { checked ->
                            selectedVersions = if (checked) selectedVersions + version else selectedVersions - version
                        }
                    }
                    Text(tr("已选") + " ${plans.size} / ${pending.size}", fontWeight = FontWeight.SemiBold)
                } else {
                    val old = inventory.version(row.id, first.host)
                    val change = if (old != null && first.action == StoreAction.INSTALL) "v$old → " else ""
                    Text("DSH ${first.host} · ${change}v${row.version}")
                }
                if (first.action == StoreAction.DOWNLOAD || first.action == StoreAction.INSTALL &&
                    !inventory.cached(row) && !inventory.prepared(row, first.host)) {
                    val bytes = catalog.downloadUpperBound(plans.map { it.release })
                    Text(tr("最多下载（含依赖）") + " ${formatStoreSize(bytes)}", color = palette.muted, fontSize = 13.sp)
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
                DshSecondaryButton(tr(if (chosen != null) "返回" else "取消"), onClick = { pending = emptyList() }, fullWidth = true)
            } else if (chosen != null) {
                Text(chosen, color = palette.muted, fontSize = 13.sp)
                catalog.releases.firstOrNull { it.id == chosen }?.let {
                    Text("GitHub · ${it.repository} · ${it.license}", color = palette.muted, fontSize = 12.sp)
                }
                if (running) {
                    DshInlineAlert(
                        title = tr("请先停止运行环境"),
                        message = tr("停止后即可下载、安装或管理插件版本。"),
                        icon = DshIcons.Lock,
                        action = { DshSecondaryButton(tr("前往首页停止"), onClick = { details = null; onGoHome() }, compact = true) },
                    )
                } else if (!installed) {
                    DshInlineAlert(
                        title = tr("请先安装 Ubuntu 运行时"),
                        message = tr("安装运行环境后可下载和绑定社区插件。"),
                        action = { DshSecondaryButton(tr("前往首页"), onClick = { details = null; onGoHome() }, compact = true) },
                    )
                }
                Text("DSH $host · " + tr("插件版本管理"), fontWeight = FontWeight.SemiBold)
                val selected = inventory.selected(chosen, host)
                val locked = selected?.optBoolean("locked") == true
                if (locked) {
                    DshInlineAlert(
                        title = tr("已锁定"),
                        message = tr("锁定后需先解锁才能更换插件版本。"),
                        icon = DshIcons.Lock,
                    )
                }
                if (selected != null && selected.optBoolean("enabled", true) == false) {
                    DshInlineAlert(
                        title = tr("已禁用"),
                        message = tr("该插件当前处于禁用状态，更换版本不会自动启用，请前往插件管理开启。"),
                        action = { DshSecondaryButton(tr("前往插件管理"), onClick = { details = null; onPlugins() }, compact = true) },
                    )
                }
                val hostRows = rows[chosen].orEmpty()
                if (host != active && active != null && hostRows.any { it.react != null }) {
                    Text(tr("预览时暂不校验目标 Harness 的 React 版本，切换环境时将自动核对。"), color = palette.muted, fontSize = 12.sp)
                }
                if (hostRows.isEmpty()) {
                    Text(tr("无匹配版本"), color = palette.muted)
                    val cachedOnly = catalog.releases.filter { it.id == chosen && inventory.cached(it) }
                    cachedOnly.forEach { row ->
                        HorizontalDivider(color = palette.line)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("v${row.version}", fontWeight = FontWeight.Bold)
                            Text("DSH ${row.hosts.joinToString(" · ")}", fontSize = 12.sp, color = palette.muted)
                            DshStatusChip(tr("已下载"), DshChipTone.SUCCESS)
                        }
                        if (!inventory.referenced(row)) {
                            DshSecondaryButton(tr("清理下载缓存"), !blocked, { ask(StoreAction.REMOVE, row, row.hosts.first()) }, compact = true)
                        }
                    }
                }
                hostRows.forEach { row ->
                    val bound = selected?.optString("version") == row.version
                    val nodeOk = inventory.nodeCompatible(row)
                    val reactOk = inventory.reactCompatible(row, host)
                    val compatible = inventory.canBind(row, host)
                    val cached = inventory.cached(row)
                    val prepared = inventory.prepared(row, host)
                    HorizontalDivider(color = palette.line)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("v${row.version}", fontWeight = FontWeight.Bold)
                        row.minimumNode?.let { minimum ->
                            val current = if (active != null) " · ${tr("当前使用")} ${inventory.node ?: "—"}" else ""
                            Text("Node.js ≥ $minimum$current", fontSize = 12.sp, color = if (nodeOk) palette.muted else palette.amberText)
                        }
                        row.react?.let { requirement ->
                            val current = if (host == active) " · ${tr("当前使用")} ${inventory.react ?: "—"}" else ""
                            Text("React $requirement$current", fontSize = 12.sp, color = if (reactOk) palette.muted else palette.amberText)
                        }
                        if (!compatible) DshStatusChip(tr("不兼容当前环境"), DshChipTone.RED)
                        if (bound) DshStatusChip(tr(if (locked) "已锁定" else "已绑定"), DshChipTone.ACCENT)
                        else if (row == recommended[chosen]) DshStatusChip(tr("推荐"), DshChipTone.SUCCESS)
                        if (cached) DshStatusChip(tr("已下载"), DshChipTone.SUCCESS)
                        if (prepared && !bound) DshStatusChip(tr("本地副本"))
                        if (bound && !selected.optBoolean("enabled", true)) DshStatusChip(tr("已禁用"), DshChipTone.AMBER)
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
    }
}
