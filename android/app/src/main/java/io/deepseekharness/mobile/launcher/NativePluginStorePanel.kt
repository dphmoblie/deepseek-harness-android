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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.R
import io.deepseekharness.mobile.runtime.HarnessPackageCatalog
import io.deepseekharness.mobile.runtime.LiveCompatState
import io.deepseekharness.mobile.runtime.LiveMarketPlugin
import io.deepseekharness.mobile.runtime.LiveMarketSnapshot
import io.deepseekharness.mobile.runtime.LiveMarketSource
import io.deepseekharness.mobile.runtime.LiveNpmPackageInfo
import io.deepseekharness.mobile.runtime.LivePluginStoreRequest
import io.deepseekharness.mobile.runtime.LiveSemver
import io.deepseekharness.mobile.runtime.PluginStoreCatalog
import io.deepseekharness.mobile.runtime.PluginStoreRequest
import io.deepseekharness.mobile.runtime.StoreAction
import io.deepseekharness.mobile.runtime.StoreRelease
import org.json.JSONObject

private const val LIVE_PAGE_SIZE = 24
private const val LIVE_VERSION_PAGE_SIZE = 12

private enum class StoreFilter(val label: String) {
    ALL("全部"),
    BOUND("已绑定"),
    UPDATES("可更新"),
    COMMUNITY("精选"),
    LIVE("实时市场"),
    OFFICIAL("官方"),
    BUNDLED("预装"),
    LOCAL("已下载"),
}

private enum class LiveCategory(val key: String, val label: String) {
    ALL("all", "全部类别"),
    TOOLS("tools", "工具"),
    UI("ui", "界面"),
    KNOWLEDGE("knowledge", "知识"),
    INTEGRATION("integration", "集成"),
    AGENT("agent", "智能体"),
    SECURITY("security", "安全"),
    UTILITY("utility", "实用"),
}

private val StoreAction.label get() = when (this) {
    StoreAction.DOWNLOAD -> "仅下载"
    StoreAction.INSTALL -> "安装并绑定"
    StoreAction.LOCK -> "锁定版本"
    StoreAction.UNLOCK -> "解除锁定"
    StoreAction.UNBIND -> "解除绑定"
    StoreAction.REMOVE -> "清理下载缓存"
}

private val LiveMarketSource.uiLabel get() = when (this) {
    LiveMarketSource.DSH_WORKSHOP -> "DSH 创意工坊"
    LiveMarketSource.AWESOME_INDEX -> "全量社区索引"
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

private sealed interface StorePendingAction {
    data class Curated(val requests: List<PluginStoreRequest>) : StorePendingAction
    data class LiveNpm(val request: LivePluginStoreRequest, val displayName: String, val repo: String?) : StorePendingAction
    data class GitImport(val displayName: String, val repo: String) : StorePendingAction
}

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

private fun storeInstallNotice(id: String, host: String, expectedActive: String, result: JSONObject): String {
    val copies = result.optJSONObject("store")?.optJSONArray("copies")
    val disabled = (0 until minOf(128, copies?.length() ?: 0)).mapNotNull { copies?.optJSONObject(it) }
        .firstOrNull { it.optString("id") == id && it.optString("host") == host && it.optBoolean("selected") }
        ?.optBoolean("enabled", true) == false
    return when {
        disabled -> "已绑定，当前处于禁用状态，请前往插件管理启用"
        host == expectedActive -> "已安装并绑定，下次启动生效"
        else -> "已为所选版本预先绑定"
    }
}

internal fun storeActionNotice(requests: List<PluginStoreRequest>, result: JSONObject): String {
    val first = requests.firstOrNull() ?: return "插件商店已更新"
    return when (first.action) {
        StoreAction.DOWNLOAD -> "插件安装包已下载并校验"
        StoreAction.INSTALL -> storeInstallNotice(first.release.id, first.host, first.expectedActive, result)
        StoreAction.LOCK -> "已锁定插件版本"
        StoreAction.UNLOCK -> "已解除版本锁定"
        StoreAction.UNBIND -> "已解除插件绑定"
        StoreAction.REMOVE -> "已清理下载缓存"
    }
}

internal fun storeLiveActionNotice(request: LivePluginStoreRequest, result: JSONObject): String = when (request.action) {
    StoreAction.INSTALL -> storeInstallNotice(request.id, request.host, request.expectedActive, result)
    StoreAction.LOCK -> "已锁定插件版本"
    StoreAction.UNLOCK -> "已解除版本锁定"
    StoreAction.UNBIND -> "已解除插件绑定"
    else -> "插件商店已更新"
}

private fun JSONObject?.rows(key: String, limit: Int): List<JSONObject> {
    val array = this?.optJSONArray(key) ?: return emptyList()
    return (0 until minOf(limit, array.length())).mapNotNull { array.optJSONObject(it) }
}

/** 显示名、来源、版本只来自 APK 或清洗后的只读市场响应；访客只提供本地状态。 */
internal class StoreInventory(payload: JSONObject?, private val catalog: PluginStoreCatalog) {
    private val info = payload?.optJSONObject("store")
    val active = info?.optString("host")?.takeIf { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }
    val node = info?.optString("node")?.takeIf { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }
    val react = info?.optString("react")?.takeIf { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }
    private val copies = info.rows("copies", 128)
    private val downloads = info.rows("downloads", 128)
    private val installed = payload.rows("plugins", 64)
    /** 当前宿主置顶，其余按版本从新到旧排列，避免离线或首帧默认落到最旧版本。 */
    val hosts = (listOfNotNull(active) + catalog.hosts.reversed() + copies.map { it.optString("host") }
        .filter { it.length <= 64 && HarnessPackageCatalog.VERSION.matches(it) }).distinct()
    fun selected(id: String, host: String) = copies.firstOrNull {
        it.optString("id") == id && it.optString("host") == host && it.optBoolean("selected")
    }
    fun copiesFor(id: String, host: String) = copies.filter { it.optString("id") == id && it.optString("host") == host }
    fun boundLiveIds(host: String): List<String> = copies
        .filter { it.optString("host") == host && it.optBoolean("selected") && it.optString("source") == "npm" }
        .map { it.optString("id") }
        .distinct()
    fun allBoundLiveIds(): List<String> = copies
        .filter { it.optString("source") == "npm" }
        .map { it.optString("id") }
        .distinct()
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
    fun preparedVersion(id: String, version: String, host: String) = copies.any {
        it.optString("id") == id && it.optString("version") == version && it.optString("host") == host
    }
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
    "@linxin666/dsh-client-ui-task-board" -> DshIcons.Workflow to palette.amberText
    else -> DshIcons.Blocks to palette.accent
}

private fun categoryIcon(category: String, palette: DshPalette) = when (category) {
    "ui" -> DshIcons.Palette to palette.accent
    "tools" -> DshIcons.Sliders to palette.green
    "knowledge" -> DshIcons.Document to palette.amberText
    "integration" -> DshIcons.LinkDevice to palette.accent
    "agent" -> DshIcons.Workflow to palette.green
    "security" -> DshIcons.Shield to palette.amberText
    else -> DshIcons.Blocks to palette.accent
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
    liveConsent: Boolean = false,
    liveSource: LiveMarketSource = LiveMarketSource.DSH_WORKSHOP,
    liveMarket: LiveMarketSnapshot? = null,
    liveMarketLoading: Boolean = false,
    liveMarketError: String? = null,
    liveNpmVersions: Map<String, LiveNpmPackageInfo> = emptyMap(),
    liveNpmLoadingId: String? = null,
    liveNpmError: String? = null,
    tr: (String) -> String,
    onAction: (List<PluginStoreRequest>) -> Unit,
    onLiveAction: (LivePluginStoreRequest, String?) -> Unit = { _, _ -> },
    onLiveConsent: (Boolean) -> Unit = {},
    onLoadLiveMarket: (LiveMarketSource, Boolean) -> Unit = { _, _ -> },
    onInspectLiveVersions: (String, Boolean) -> Unit = { _, _ -> },
    onImportGit: (String) -> Unit = {},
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
    var liveCategory by rememberSaveable { mutableStateOf(LiveCategory.ALL) }
    var liveLimit by rememberSaveable(liveSource, query, filter, liveCategory) { mutableIntStateOf(LIVE_PAGE_SIZE) }
    var choosing by remember { mutableStateOf(false) }
    var curatedDetails by remember { mutableStateOf<String?>(null) }
    var liveDetails by remember { mutableStateOf<LiveMarketPlugin?>(null) }
    var liveVersionLimit by remember(liveDetails) { mutableIntStateOf(LIVE_VERSION_PAGE_SIZE) }
    var pending by remember { mutableStateOf<StorePendingAction?>(null) }

    LaunchedEffect(initialQuery) {
        if (initialQuery.isNotBlank()) {
            when {
                initialQuery in intros -> curatedDetails = initialQuery
                initialQuery in inventory.allBoundLiveIds() -> {
                    val found = liveMarket?.items?.firstOrNull { it.npm == initialQuery }
                    liveDetails = found ?: LiveMarketPlugin(
                        id = initialQuery, npm = initialQuery, name = initialQuery, nameEn = initialQuery,
                        description = "", descriptionEn = "", author = "npm", repo = null,
                        category = "other", latestVersion = inventory.version(initialQuery, host),
                        declaredDshRange = null, stars = null, downloads30d = null, rank = null, source = liveSource,
                    )
                }
                else -> query = initialQuery.take(128)
            }
            onConsumeInitialQuery()
        }
    }
    LaunchedEffect(liveDetails?.npm, liveConsent) {
        val npmId = liveDetails?.npm
        if (npmId != null && liveConsent) onInspectLiveVersions(npmId, false)
    }

    val blocked = running || busy || !installed || active == null
    val rows = catalog.forHost(host)
    val recommended = rows.mapValues { (_, group) -> inventory.recommended(group, host) }
    val updates = recommended.values.filterNotNull().count { inventory.hasUpdate(it, host) }
    val cachedOutside = remember(plugins, catalog, host) { inventory.cachedOutsideHost(host) }
    val boundLiveIds = remember(plugins, catalog, host) { inventory.boundLiveIds(host) }
    val search = query.trim()
    fun contains(vararg values: String?) = search.isEmpty() || values.any { it != null && it.contains(search, ignoreCase = true) }
    fun askCurated(action: StoreAction, release: StoreRelease, targetHost: String = host) {
        val current = active ?: return
        if (!blocked) pending = StorePendingAction.Curated(listOf(PluginStoreRequest(action, release, targetHost, current)))
    }
    fun askLive(action: StoreAction, npmId: String, version: String, displayName: String, repo: String?, targetHost: String = host) {
        val current = active ?: return
        if (!blocked) pending = StorePendingAction.LiveNpm(LivePluginStoreRequest(action, npmId, version, targetHost, current), displayName, repo)
    }

    // 1. 顶部宿主版本卡片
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

    // 2. 实时插件市场接入提示与数据源切换卡
    if (!liveConsent) {
        DshCard(contentPadding = PaddingValues(14.dp), verticalSpacing = 9.dp) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(DshIcons.Globe, null, tint = palette.accent, modifier = Modifier.size(18.dp))
                Text(tr("连接实时社区插件市场"), fontWeight = FontWeight.Bold, color = palette.ink, fontSize = 15.sp)
            }
            Text(
                tr("开启后将仅以只读方式连接 dsh-market.com（可选切至 dshmarket.com 全量索引）获取实时社区插件列表，不上传本机密钥或会话。社区插件启用后会在 Harness 中运行代码，安装仍禁用安装脚本并按 Harness 版本隔离绑定。"),
                color = palette.cardMuted, fontSize = 12.5.sp, lineHeight = 18.sp,
            )
            DshPrimaryButton(tr("确认并连接实时市场"), enabled = true, onClick = { onLiveConsent(true) }, glow = false)
        }
    } else {
        DshCard(contentPadding = PaddingValues(12.dp), verticalSpacing = 8.dp) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(DshIcons.Globe, null, tint = palette.accent, modifier = Modifier.size(16.dp))
                Text(tr("实时市场数据源"), fontWeight = FontWeight.Bold, color = palette.ink, fontSize = 13.5.sp, modifier = Modifier.weight(1f))
                DshSecondaryButton(
                    tr("刷新"), enabled = !liveMarketLoading, icon = DshIcons.Refresh, compact = true,
                    onClick = { onLoadLiveMarket(liveSource, true) },
                )
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                LiveMarketSource.entries.forEach { src ->
                    val selected = liveSource == src
                    Surface(
                        onClick = { if (!liveMarketLoading || !selected) onLoadLiveMarket(src, false) },
                        shape = RoundedCornerShape(99.dp),
                        color = if (selected) palette.accentSoft else palette.surface,
                        border = BorderStroke(1.dp, if (selected) palette.accentLine else palette.line),
                    ) {
                        Text(
                            tr(src.uiLabel),
                            color = if (selected) palette.accent else palette.ink,
                            modifier = Modifier.padding(horizontal = 11.dp, vertical = 7.dp),
                            fontSize = 12.5.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                        )
                    }
                }
                Surface(
                    onClick = { onLiveConsent(false) },
                    shape = RoundedCornerShape(99.dp),
                    color = palette.surfaceMuted,
                    border = BorderStroke(1.dp, palette.line),
                ) {
                    Text(tr("仅离线精选"), color = palette.muted, modifier = Modifier.padding(horizontal = 11.dp, vertical = 7.dp), fontSize = 12.5.sp)
                }
            }
            when {
                liveMarketLoading -> Text(
                    tr(if (liveSource == LiveMarketSource.AWESOME_INDEX) "正在拉取全量社区索引（约 7 MB）…" else "正在同步实时社区插件列表…"),
                    color = palette.cardMuted, fontSize = 12.sp,
                )
                liveMarketError != null -> DshInlineAlert(
                    title = tr("实时市场加载失败"),
                    message = tr(launcherErrorMessage(liveMarketError)),
                    isDanger = true,
                    action = { DshSecondaryButton(tr("重试"), onClick = { onLoadLiveMarket(liveSource, true) }, compact = true) },
                )
                liveMarket != null -> Text(
                    "${tr(liveMarket.source.uiLabel)} · ${liveMarket.items.size} ${tr("个社区插件")}" +
                        if (liveMarket.fromCache) " · ${tr("本地缓存")}" else "",
                    color = palette.cardMuted, fontSize = 12.sp,
                )
            }
        }
    }

    // 3. 搜索栏与分类标签
    DshSearchBar(query, { query = it.take(128) }, tr("搜索插件名、包名或作者"), leadingSearchIcon = true)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        StoreFilter.entries.forEach { category ->
            if (category == StoreFilter.LIVE && !liveConsent) return@forEach
            val selected = filter == category
            val suffix = when {
                category == StoreFilter.UPDATES && updates > 0 -> " $updates"
                category == StoreFilter.BOUND && (boundLiveIds.size + rows.keys.count { inventory.selected(it, host) != null }) > 0 ->
                    " ${boundLiveIds.size + rows.keys.count { inventory.selected(it, host) != null }}"
                else -> ""
            }
            Surface(onClick = { filter = category }, shape = RoundedCornerShape(99.dp),
                color = if (selected) palette.accentSoft else palette.surface,
                border = BorderStroke(1.dp, if (selected) palette.accentLine else palette.line)) {
                Text(tr(category.label) + suffix,
                    color = if (selected) palette.accent else palette.ink, modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp), fontSize = 13.sp)
            }
        }
    }
    if (liveConsent && liveMarket != null && filter in listOf(StoreFilter.ALL, StoreFilter.LIVE)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            LiveCategory.entries.forEach { cat ->
                val selected = liveCategory == cat
                Surface(onClick = { liveCategory = cat }, shape = RoundedCornerShape(99.dp),
                    color = if (selected) palette.accentSoft else palette.surfaceMuted,
                    border = BorderStroke(1.dp, if (selected) palette.accentLine else palette.line)) {
                    Text(tr(cat.label), color = if (selected) palette.accent else palette.muted,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp), fontSize = 12.sp)
                }
            }
        }
    }

    // 4. 内置精选社区插件（支持离线预下载和 SHA-512 校验）
    val visibleCurated = rows.filter { (id, group) ->
        val intro = intros[id] ?: return@filter false
        contains(id, tr(intro.name), tr(intro.description), group.first().author) && when (filter) {
            StoreFilter.BOUND -> inventory.selected(id, host) != null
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

    if (rows.isEmpty() && filter == StoreFilter.COMMUNITY) {
        Text(tr("此版本暂无已收录的社区插件"), color = palette.muted, fontSize = 13.sp)
    }
    if (visibleCurated.isNotEmpty()) Text(tr("内置精选（支持离线预下载）") + "  ${visibleCurated.size}", fontWeight = FontWeight.Bold, color = palette.ink)
    visibleCurated.forEach { (id, group) ->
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
                .dshPressable(pressedScale = 0.985f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = { curatedDetails = id }),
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
                    update -> DshPrimaryButton(tr("更新"), true, { curatedDetails = id }, compact = true, fullWidth = false)
                    version == null && !incompatible -> DshSecondaryButton(tr("安装"), onClick = { curatedDetails = id }, compact = true)
                    version == null -> DshSecondaryButton(tr("详情"), onClick = { curatedDetails = id }, compact = true)
                    else -> DshSecondaryButton(tr("版本"), onClick = { curatedDetails = id }, compact = true)
                }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                DshStatusChip(tr("内置精选"), DshChipTone.NEUTRAL)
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

    // 5. 已绑定的实时市场插件（离线也可管理锁定/解绑/切换本地副本）
    val boundLiveItems = remember(boundLiveIds, liveMarket, search, filter, host) {
        if (filter !in listOf(StoreFilter.ALL, StoreFilter.BOUND, StoreFilter.LOCAL)) emptyList()
        else boundLiveIds.filter { it !in visibleCurated.keys }.map { npmId ->
            liveMarket?.items?.firstOrNull { it.npm == npmId } ?: LiveMarketPlugin(
                id = npmId, npm = npmId, name = npmId, nameEn = npmId, description = "", descriptionEn = "",
                author = "npm", repo = null, category = "other", latestVersion = inventory.version(npmId, host),
                declaredDshRange = null, stars = null, downloads30d = null, rank = null, source = liveSource,
            )
        }.filter { contains(it.npm, it.name, it.nameEn, it.author, it.description) }
    }
    if (boundLiveItems.isNotEmpty() && filter != StoreFilter.LIVE) {
        Text(tr("已绑定的实时插件") + "  ${boundLiveItems.size}", fontWeight = FontWeight.Bold, color = palette.ink)
        boundLiveItems.forEach { item ->
            val npmId = item.npm ?: item.id
            val sel = inventory.selected(npmId, host)
            val ver = sel?.optString("version")
            val locked = sel?.optBoolean("locked") == true
            val disabled = sel?.optBoolean("enabled", true) == false
            val badge = categoryIcon(item.category, palette)
            DshCard(
                modifier = Modifier.clip(RoundedCornerShape(18.dp))
                    .dshPressable(pressedScale = 0.985f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = { liveDetails = item }),
                contentPadding = PaddingValues(13.dp),
                verticalSpacing = 8.dp,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(38.dp).background(badge.second.copy(alpha = .11f), RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                        Icon(badge.first, null, tint = badge.second, modifier = Modifier.size(21.dp))
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(item.name, fontWeight = FontWeight.Bold, color = palette.ink, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("$npmId · v${ver ?: "—"}", color = palette.cardMuted, fontSize = 11.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    DshSecondaryButton(tr("版本"), onClick = { liveDetails = item }, compact = true)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    DshStatusChip(tr(if (locked) "已锁定" else "已绑定"), DshChipTone.ACCENT)
                    if (disabled) DshStatusChip(tr("已禁用"), DshChipTone.AMBER)
                }
            }
        }
    }

    // 6. 实时市场社区插件列表（分页渲染）
    val visibleLive = remember(liveConsent, liveMarket, search, filter, liveCategory, host, visibleCurated.keys) {
        if (!liveConsent || liveMarket == null || filter !in listOf(StoreFilter.ALL, StoreFilter.LIVE)) emptyList()
        else liveMarket.items.filter { item ->
            if (filter == StoreFilter.ALL && item.npm != null && item.npm in visibleCurated.keys) return@filter false
            if (liveCategory != LiveCategory.ALL && item.category != liveCategory.key) return@filter false
            contains(item.id, item.npm, item.name, item.nameEn, item.author, item.description, item.descriptionEn)
        }
    }
    if (visibleLive.isNotEmpty()) {
        Text(tr("实时社区市场") + "  ${visibleLive.size}", fontWeight = FontWeight.Bold, color = palette.ink)
        visibleLive.take(liveLimit).forEach { item ->
            val npmId = item.npm
            val sel = npmId?.let { inventory.selected(it, host) }
            val ver = npmId?.let { inventory.version(it, host) }
            val locked = sel?.optBoolean("locked") == true
            val disabled = sel?.optBoolean("enabled", true) == false
            val badge = categoryIcon(item.category, palette)
            val dshHintCompat = item.declaredDshRange?.let { LiveSemver.satisfies(host, it) }
            DshCard(
                modifier = Modifier.clip(RoundedCornerShape(18.dp))
                    .dshPressable(pressedScale = 0.985f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = { liveDetails = item }),
                contentPadding = PaddingValues(13.dp),
                verticalSpacing = 7.dp,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(38.dp).background(badge.second.copy(alpha = .11f), RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                        Icon(badge.first, null, tint = badge.second, modifier = Modifier.size(21.dp))
                    }
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(item.name, fontWeight = FontWeight.Bold, color = palette.ink, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (item.description.isNotBlank()) {
                            Text(item.description, color = palette.cardMuted, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                        val metaParts = buildList {
                            (ver ?: item.latestVersion)?.let { add("v$it") }
                            add(item.author)
                            item.stars?.let { add("★ $it") }
                            item.downloads30d?.let { add("↓ $it") }
                        }
                        Text(metaParts.joinToString(" · "), color = palette.cardMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    DshSecondaryButton(
                        tr(when {
                            ver != null -> "版本"
                            npmId != null -> "安装"
                            else -> "详情"
                        }),
                        onClick = { liveDetails = item },
                        compact = true,
                    )
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (npmId != null) DshStatusChip("npm", DshChipTone.NEUTRAL)
                    else DshStatusChip("GitHub", DshChipTone.NEUTRAL)
                    when {
                        locked -> DshStatusChip(tr("已锁定"), DshChipTone.ACCENT)
                        sel != null -> DshStatusChip(tr("已绑定"), DshChipTone.ACCENT)
                        ver != null -> DshStatusChip(tr("已安装"), DshChipTone.ACCENT)
                    }
                    if (disabled) DshStatusChip(tr("已禁用"), DshChipTone.AMBER)
                    if (dshHintCompat == false && ver == null) DshStatusChip(tr("不兼容当前环境"), DshChipTone.RED)
                }
            }
        }
        if (visibleLive.size > liveLimit) {
            DshSecondaryButton(
                "${tr("加载更多")} (${liveLimit} / ${visibleLive.size})",
                onClick = { liveLimit += LIVE_PAGE_SIZE },
                fullWidth = true,
            )
        }
    }

    // 7. 其他宿主已下载缓存
    if (visibleOutsideCached.isNotEmpty()) {
        Text(tr("其他版本已下载缓存") + "  ${visibleOutsideCached.size}", fontWeight = FontWeight.Bold, color = palette.ink)
        visibleOutsideCached.forEach { (id, group) ->
            val intro = intros.getValue(id)
            val badge = pluginBadge(id, palette)
            DshCard(
                modifier = Modifier.clip(RoundedCornerShape(18.dp))
                    .dshPressable(pressedScale = 0.985f, haptic = DshHapticKind.CLICK, role = Role.Button, onClick = { curatedDetails = id }),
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
                    DshSecondaryButton(tr("管理缓存"), onClick = { curatedDetails = id }, compact = true)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    DshStatusChip(tr("其他 DSH"), DshChipTone.NEUTRAL)
                    DshStatusChip(tr("已下载"), DshChipTone.SUCCESS)
                }
            }
        }
    }

    // 8. 官方按需 & 预装组件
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
            Text(tr("随运行时提供，在插件管理中查看状态；进入对话也可直接打开预装的 dshmarket 市场。"), color = palette.cardMuted, fontSize = 13.sp)
            DshSecondaryButton(tr("前往插件管理"), onClick = onPlugins, compact = true)
        }
    }
    val hasAnyItem = visibleCurated.isNotEmpty() || boundLiveItems.isNotEmpty() || visibleLive.isNotEmpty() ||
        visibleOutsideCached.isNotEmpty() || official.isNotEmpty() || bundled.isNotEmpty()
    if (!hasAnyItem && !(rows.isEmpty() && filter == StoreFilter.COMMUNITY && search.isEmpty())) {
        Text(tr("没有匹配的插件"), color = palette.muted, fontSize = 13.sp)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        DshSecondaryButton(tr("刷新"), !busy, {
            onAction(emptyList())
            if (liveConsent) onLoadLiveMarket(liveSource, true)
        }, compact = true, icon = DshIcons.Refresh)
        DshSecondaryButton(tr("版本管理"), onClick = onVersions, compact = true)
    }

    // 9. 宿主版本选择弹窗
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
                    Text("${tr("内置精选")} $otherCount", fontSize = 12.sp, color = palette.muted)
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

    // 10. 统一详情 / 二次确认底部弹窗（支持内置精选 + 实时 npm 分宿主绑定 + GitHub 仓库导入）
    val currentPending = pending
    val chosenCurated = curatedDetails
    val chosenLive = liveDetails
    if (currentPending != null || chosenCurated != null || chosenLive != null) {
        val sheetTitle = when {
            currentPending is StorePendingAction.Curated ->
                tr(if (currentPending.requests.size > 1) "选择下载版本" else currentPending.requests.first().action.label)
            currentPending is StorePendingAction.LiveNpm -> tr(currentPending.request.action.label)
            currentPending is StorePendingAction.GitImport -> tr("通过 Git 导入")
            chosenCurated != null -> tr(intros.getValue(chosenCurated).name)
            else -> chosenLive!!.name
        }
        StoreSheet(sheetTitle, { pending = null; curatedDetails = null; liveDetails = null }) {
            when (currentPending) {
                is StorePendingAction.Curated -> {
                    val reqs = currentPending.requests
                    val first = reqs.first()
                    val row = first.release
                    val batch = reqs.size > 1
                    var selectedVersions by remember(reqs, host) { mutableStateOf(inventory.defaultDownloadSelection(reqs, host)) }
                    val plans = if (batch) reqs.filter { it.release.version in selectedVersions } else reqs
                    val compatibleVersions = remember(reqs, host, plugins) {
                        reqs.filter { inventory.canBind(it.release, host) }.map { it.release.version }.toSet()
                    }
                    Text(tr(intros.getValue(row.id).name), fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Text("${row.id} · npm\nGitHub · ${row.repository}\n${row.license}", color = palette.muted, fontSize = 13.sp)
                    if (running) {
                        DshInlineAlert(
                            title = tr("请先停止运行环境"),
                            message = tr("停止后即可继续执行此操作。"),
                            icon = DshIcons.Lock,
                            action = { DshSecondaryButton(tr("前往首页停止"), onClick = { pending = null; curatedDetails = null; onGoHome() }, compact = true) },
                        )
                    }
                    if (batch) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (compatibleVersions.isNotEmpty()) {
                                DshSecondaryButton(tr("仅选兼容"), onClick = { selectedVersions = compatibleVersions }, compact = true)
                            }
                            DshSecondaryButton(tr("全选"), onClick = { selectedVersions = reqs.map { it.release.version }.toSet() }, compact = true)
                            DshSecondaryButton(tr("清空"), onClick = { selectedVersions = emptySet() }, compact = true)
                        }
                        reqs.forEach { plan ->
                            val version = plan.release.version
                            DownloadChoice(
                                row = plan.release, host = host, compatible = inventory.canBind(plan.release, host),
                                checked = version in selectedVersions, tr = tr,
                            ) { checked ->
                                selectedVersions = if (checked) selectedVersions + version else selectedVersions - version
                            }
                        }
                        Text(tr("已选") + " ${plans.size} / ${reqs.size}", fontWeight = FontWeight.SemiBold)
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
                        pending = null
                        curatedDetails = null
                        onAction(plans)
                    })
                    DshSecondaryButton(tr(if (chosenCurated != null) "返回" else "取消"), onClick = { pending = null }, fullWidth = true)
                }

                is StorePendingAction.LiveNpm -> {
                    val req = currentPending.request
                    Text(currentPending.displayName, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Text(
                        "${req.id} · npm" + (currentPending.repo?.let { "\n$it" }.orEmpty()),
                        color = palette.muted, fontSize = 13.sp,
                    )
                    if (running) {
                        DshInlineAlert(
                            title = tr("请先停止运行环境"),
                            message = tr("停止后即可继续执行此操作。"),
                            icon = DshIcons.Lock,
                            action = { DshSecondaryButton(tr("前往首页停止"), onClick = { pending = null; liveDetails = null; onGoHome() }, compact = true) },
                        )
                    }
                    val old = inventory.version(req.id, req.host)
                    val change = if (old != null && req.action == StoreAction.INSTALL) "v$old → " else ""
                    Text("DSH ${req.host} · ${change}v${req.version}", fontWeight = FontWeight.SemiBold)
                    Text(tr(when (req.action) {
                        StoreAction.INSTALL -> "将从 npm 官方源隔离安装到当前宿主的独立版本目录，强制禁用安装脚本并拒绝原生二进制扩展；启用后插件会在 Harness 中运行代码，请确认来源可信。"
                        StoreAction.UNBIND -> "解除后该版本不再加载此插件，保留插件数据。"
                        else -> "锁定后需先解锁才能更换插件版本。"
                    }), color = palette.muted, fontSize = 13.sp)
                    DshPrimaryButton(tr("确认"), !blocked && active == req.expectedActive, {
                        pending = null
                        liveDetails = null
                        onLiveAction(req, currentPending.displayName)
                    })
                    DshSecondaryButton(tr("返回"), onClick = { pending = null }, fullWidth = true)
                }

                is StorePendingAction.GitImport -> {
                    Text(currentPending.displayName, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Text(currentPending.repo, color = palette.muted, fontSize = 13.sp)
                    Text(
                        tr("将通过 git+https 地址导入此插件（不执行安装脚本，需要运行环境内可用 git），导入后按当前运行时单版本管理并在下次启动生效。"),
                        color = palette.muted, fontSize = 13.sp,
                    )
                    DshPrimaryButton(tr("确认"), !blocked, {
                        val repo = currentPending.repo
                        pending = null
                        liveDetails = null
                        onImportGit(repo)
                    })
                    DshSecondaryButton(tr("返回"), onClick = { pending = null }, fullWidth = true)
                }

                null -> if (chosenCurated != null) {
                    Text(chosenCurated, color = palette.muted, fontSize = 13.sp)
                    catalog.releases.firstOrNull { it.id == chosenCurated }?.let {
                        Text("GitHub · ${it.repository} · ${it.license}", color = palette.muted, fontSize = 12.sp)
                    }
                    if (running) {
                        DshInlineAlert(
                            title = tr("请先停止运行环境"),
                            message = tr("停止后即可下载、安装或管理插件版本。"),
                            icon = DshIcons.Lock,
                            action = { DshSecondaryButton(tr("前往首页停止"), onClick = { curatedDetails = null; onGoHome() }, compact = true) },
                        )
                    } else if (!installed) {
                        DshInlineAlert(
                            title = tr("请先安装 Ubuntu 运行时"),
                            message = tr("安装运行环境后可下载和绑定社区插件。"),
                            action = { DshSecondaryButton(tr("前往首页"), onClick = { curatedDetails = null; onGoHome() }, compact = true) },
                        )
                    }
                    Text("DSH $host · " + tr("插件版本管理"), fontWeight = FontWeight.SemiBold)
                    val selected = inventory.selected(chosenCurated, host)
                    val locked = selected?.optBoolean("locked") == true
                    if (locked) {
                        DshInlineAlert(title = tr("已锁定"), message = tr("锁定后需先解锁才能更换插件版本。"), icon = DshIcons.Lock)
                    }
                    if (selected != null && selected.optBoolean("enabled", true) == false) {
                        DshInlineAlert(
                            title = tr("已禁用"),
                            message = tr("该插件当前处于禁用状态，更换版本不会自动启用，请前往插件管理开启。"),
                            action = { DshSecondaryButton(tr("前往插件管理"), onClick = { curatedDetails = null; onPlugins() }, compact = true) },
                        )
                    }
                    val hostRows = rows[chosenCurated].orEmpty()
                    if (host != active && active != null && hostRows.any { it.react != null }) {
                        Text(tr("预览时暂不校验目标 Harness 的 React 版本，切换环境时将自动核对。"), color = palette.muted, fontSize = 12.sp)
                    }
                    if (hostRows.isEmpty()) {
                        Text(tr("无匹配版本"), color = palette.muted)
                        val cachedOnly = catalog.releases.filter { it.id == chosenCurated && inventory.cached(it) }
                        cachedOnly.forEach { row ->
                            HorizontalDivider(color = palette.line)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("v${row.version}", fontWeight = FontWeight.Bold)
                                Text("DSH ${row.hosts.joinToString(" · ")}", fontSize = 12.sp, color = palette.muted)
                                DshStatusChip(tr("已下载"), DshChipTone.SUCCESS)
                            }
                            if (!inventory.referenced(row)) {
                                DshSecondaryButton(tr("清理下载缓存"), !blocked, { askCurated(StoreAction.REMOVE, row, row.hosts.first()) }, compact = true)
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
                            else if (row == recommended[chosenCurated]) DshStatusChip(tr("推荐"), DshChipTone.SUCCESS)
                            if (cached) DshStatusChip(tr("已下载"), DshChipTone.SUCCESS)
                            if (prepared && !bound) DshStatusChip(tr("本地副本"))
                            if (bound && !selected.optBoolean("enabled", true)) DshStatusChip(tr("已禁用"), DshChipTone.AMBER)
                        }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (bound) {
                                val action = if (locked) StoreAction.UNLOCK else StoreAction.LOCK
                                DshSecondaryButton(tr(action.label), !blocked, { askCurated(action, row) }, compact = true)
                                DshSecondaryButton(tr("解除绑定"), !blocked && !locked, { askCurated(StoreAction.UNBIND, row) }, compact = true)
                            } else {
                                DshPrimaryButton(tr(if (prepared) "切换到此版本" else "安装并绑定"), !blocked && !locked && compatible,
                                    { askCurated(StoreAction.INSTALL, row) }, compact = true, fullWidth = false)
                            }
                            if (!cached) DshSecondaryButton(tr("仅下载"), !blocked, { askCurated(StoreAction.DOWNLOAD, row) }, compact = true)
                            else if (!inventory.referenced(row)) DshSecondaryButton(tr("清理下载缓存"), !blocked, { askCurated(StoreAction.REMOVE, row) }, compact = true)
                        }
                    }
                    val missing = inventory.pendingDownloads(chosenCurated, host)
                    if (missing.size > 1 || missing.any { it.host != host }) {
                        DshSecondaryButton(tr(if (missing.size > 1) "选择下载版本" else "下载其他版本"), !blocked,
                            { pending = StorePendingAction.Curated(missing) }, icon = DshIcons.Download, fullWidth = true)
                    }
                    if (liveConsent) {
                        DshSecondaryButton(tr("查看实时 npm 全部版本"), onClick = {
                            val intro = intros.getValue(chosenCurated)
                            val repo = catalog.releases.firstOrNull { it.id == chosenCurated }?.repository?.let { "https://github.com/$it" }
                            curatedDetails = null
                            liveDetails = LiveMarketPlugin(
                                id = chosenCurated, npm = chosenCurated, name = tr(intro.name), nameEn = intro.name,
                                description = tr(intro.description), descriptionEn = intro.description,
                                author = catalog.releases.firstOrNull { it.id == chosenCurated }?.author ?: "community",
                                repo = repo, category = "tools", latestVersion = null, declaredDshRange = null,
                                stars = null, downloads30d = null, rank = null, source = liveSource,
                            )
                        }, icon = DshIcons.Globe, fullWidth = true)
                    }
                    DshSecondaryButton(tr("关闭"), onClick = { curatedDetails = null }, fullWidth = true)
                } else if (chosenLive != null) {
                    val npmId = chosenLive.npm
                    Text((npmId ?: chosenLive.id) + " · " + chosenLive.author, color = palette.muted, fontSize = 13.sp)
                    chosenLive.repo?.let { Text(it, color = palette.muted, fontSize = 12.sp) }
                    if (chosenLive.description.isNotBlank()) {
                        Text(chosenLive.description, color = palette.cardInk, fontSize = 13.sp, lineHeight = 19.sp)
                    }
                    if (running) {
                        DshInlineAlert(
                            title = tr("请先停止运行环境"),
                            message = tr("停止后即可下载、安装或管理插件版本。"),
                            icon = DshIcons.Lock,
                            action = { DshSecondaryButton(tr("前往首页停止"), onClick = { liveDetails = null; onGoHome() }, compact = true) },
                        )
                    } else if (!installed) {
                        DshInlineAlert(
                            title = tr("请先安装 Ubuntu 运行时"),
                            message = tr("安装运行环境后可下载和绑定社区插件。"),
                            action = { DshSecondaryButton(tr("前往首页"), onClick = { liveDetails = null; onGoHome() }, compact = true) },
                        )
                    }
                    if (npmId == null) {
                        DshInlineAlert(
                            title = tr("仅提供 GitHub 仓库"),
                            message = tr("该条目未发布 npm 包，需通过 Git 地址导入，暂不支持按 Harness 版本多副本绑定。"),
                        )
                        chosenLive.repo?.let { repo ->
                            DshPrimaryButton(tr("通过 Git 导入"), !blocked, {
                                pending = StorePendingAction.GitImport(chosenLive.name, repo)
                            }, glow = false)
                        }
                    } else {
                        Text("DSH $host · " + tr("插件版本管理"), fontWeight = FontWeight.SemiBold)
                        val selected = inventory.selected(npmId, host)
                        val locked = selected?.optBoolean("locked") == true
                        if (locked) {
                            DshInlineAlert(title = tr("已锁定"), message = tr("锁定后需先解锁才能更换插件版本。"), icon = DshIcons.Lock)
                        }
                        if (selected != null && !selected.optBoolean("enabled", true)) {
                            DshInlineAlert(
                                title = tr("已禁用"),
                                message = tr("该插件当前处于禁用状态，更换版本不会自动启用，请前往插件管理开启。"),
                                action = { DshSecondaryButton(tr("前往插件管理"), onClick = { liveDetails = null; onPlugins() }, compact = true) },
                            )
                        }
                        if (host != active && active != null) {
                            Text(tr("预览时暂不校验目标 Harness 的 React 版本，切换环境时将自动核对。"), color = palette.muted, fontSize = 12.sp)
                        }

                        // 本地已准备的该宿主副本（离线也可管理锁定/解绑/切换）
                        val localCopies = inventory.copiesFor(npmId, host)
                        val npmInfo = liveNpmVersions[npmId]
                        val npmVersionSet = npmInfo?.versions?.map { it.version }?.toSet().orEmpty()
                        val localOnlyCopies = localCopies.filter { it.optString("version") !in npmVersionSet }
                        localOnlyCopies.forEach { copy ->
                            val ver = copy.optString("version")
                            val bound = copy.optBoolean("selected")
                            HorizontalDivider(color = palette.line)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("v$ver", fontWeight = FontWeight.Bold)
                                if (bound) DshStatusChip(tr(if (locked) "已锁定" else "已绑定"), DshChipTone.ACCENT)
                                else DshStatusChip(tr("本地副本"))
                                if (bound && !copy.optBoolean("enabled", true)) DshStatusChip(tr("已禁用"), DshChipTone.AMBER)
                            }
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (bound) {
                                    val act = if (locked) StoreAction.UNLOCK else StoreAction.LOCK
                                    DshSecondaryButton(tr(act.label), !blocked, { askLive(act, npmId, ver, chosenLive.name, chosenLive.repo) }, compact = true)
                                    DshSecondaryButton(tr("解除绑定"), !blocked && !locked, { askLive(StoreAction.UNBIND, npmId, ver, chosenLive.name, chosenLive.repo) }, compact = true)
                                } else {
                                    DshPrimaryButton(tr("切换到此版本"), !blocked && !locked, {
                                        askLive(StoreAction.INSTALL, npmId, ver, chosenLive.name, chosenLive.repo)
                                    }, compact = true, fullWidth = false)
                                }
                            }
                        }

                        // 实时 npm 版本列表
                        when {
                            !liveConsent -> DshSecondaryButton(tr("确认并连接实时市场"), onClick = { onLiveConsent(true) }, fullWidth = true)
                            liveNpmLoadingId == npmId -> Text(tr("正在查询 npm 版本与兼容信息…"), color = palette.muted, fontSize = 13.sp)
                            liveNpmError != null && npmInfo == null -> DshInlineAlert(
                                title = tr("无法读取 npm 版本"),
                                message = tr(launcherErrorMessage(liveNpmError)),
                                isDanger = true,
                                action = { DshSecondaryButton(tr("重试"), onClick = { onInspectLiveVersions(npmId, true) }, compact = true) },
                            )
                            npmInfo != null -> {
                                val shownVersions = npmInfo.versions.take(liveVersionLimit)
                                shownVersions.forEach { v ->
                                    val eval = LiveSemver.evaluate(host, inventory.node, inventory.react, host == active, v)
                                    val bound = selected?.optString("version") == v.version
                                    val prepared = inventory.preparedVersion(npmId, v.version, host)
                                    HorizontalDivider(color = palette.line)
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text("v${v.version}", fontWeight = FontWeight.Bold)
                                        v.unpackedBytes?.let { Text(formatStoreSize(it), fontSize = 12.sp, color = palette.muted) }
                                        v.dshRange?.let { Text("DSH $it", fontSize = 12.sp, color = if (eval.dshOk == false) palette.amberText else palette.muted) }
                                        v.nodeRange?.let { Text("Node.js $it", fontSize = 12.sp, color = if (eval.nodeOk == false) palette.amberText else palette.muted) }
                                        v.reactRange?.let { Text("React $it", fontSize = 12.sp, color = if (eval.reactOk == false) palette.amberText else palette.muted) }
                                        when (eval.state) {
                                            LiveCompatState.COMPATIBLE -> if (!bound) DshStatusChip(tr("适配当前环境"), DshChipTone.SUCCESS)
                                            LiveCompatState.UNDECLARED -> DshStatusChip(tr("未声明兼容范围"), DshChipTone.AMBER)
                                            LiveCompatState.INCOMPATIBLE -> DshStatusChip(tr("不兼容当前环境"), DshChipTone.RED)
                                        }
                                        if (v.version == npmInfo.latest) DshStatusChip(tr("最新"), DshChipTone.NEUTRAL)
                                        if (bound) DshStatusChip(tr(if (locked) "已锁定" else "已绑定"), DshChipTone.ACCENT)
                                        if (prepared && !bound) DshStatusChip(tr("本地副本"))
                                        if (bound && !selected.optBoolean("enabled", true)) DshStatusChip(tr("已禁用"), DshChipTone.AMBER)
                                    }
                                    v.deprecated?.let { Text(it, fontSize = 11.5.sp, color = palette.amberText) }
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        if (bound) {
                                            val act = if (locked) StoreAction.UNLOCK else StoreAction.LOCK
                                            DshSecondaryButton(tr(act.label), !blocked, { askLive(act, npmId, v.version, chosenLive.name, chosenLive.repo) }, compact = true)
                                            DshSecondaryButton(tr("解除绑定"), !blocked && !locked, { askLive(StoreAction.UNBIND, npmId, v.version, chosenLive.name, chosenLive.repo) }, compact = true)
                                        } else {
                                            DshPrimaryButton(
                                                tr(if (prepared) "切换到此版本" else "安装并绑定"),
                                                !blocked && !locked && eval.state != LiveCompatState.INCOMPATIBLE,
                                                { askLive(StoreAction.INSTALL, npmId, v.version, chosenLive.name, chosenLive.repo) },
                                                compact = true,
                                                fullWidth = false,
                                            )
                                        }
                                    }
                                }
                                if (npmInfo.versions.size > liveVersionLimit) {
                                    DshSecondaryButton(
                                        tr("显示更多历史版本"),
                                        onClick = { liveVersionLimit += LIVE_VERSION_PAGE_SIZE },
                                        fullWidth = true,
                                    )
                                }
                            }
                        }
                    }
                    DshSecondaryButton(tr("关闭"), onClick = { liveDetails = null }, fullWidth = true)
                }
            }
        }
    }
}
