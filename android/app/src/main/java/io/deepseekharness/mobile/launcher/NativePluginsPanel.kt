@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.runtime.PluginSourcePolicy
import org.json.JSONObject

private const val PLUGIN_PAGE_SIZE = 12

private enum class PluginFilter(val label: String) {
    ALL("全部"),
    ENABLED("已启用"),
    RELINKABLE("待补充链接"),
    THIRD_PARTY("第三方"),
}

private data class PluginChildUi(val id: String, val name: String, val enabled: Boolean, val effective: Boolean, val locked: Boolean)
private data class PluginUi(
    val id: String,
    val version: String?,
    val rollback: String?,
    val file: String?,
    val enabled: Boolean,
    val locked: Boolean,
    val official: Boolean,
    val installed: Boolean,
    val readable: Boolean,
    val preservedVersion: String?,
    val children: List<PluginChildUi>,
)
private data class PluginAction(val op: String, val titleKey: String, val id: String? = null, val enabled: Boolean? = null, val childId: String? = null, val detail: String? = null)

private fun JSONObject.strOrNull(key: String): String? =
    if (isNull(key)) null else optString(key).trim().takeIf { it.isNotEmpty() }

private fun parsePluginCatalog(catalog: JSONObject?): List<PluginUi> {
    val arr = catalog?.optJSONArray("plugins") ?: return emptyList()
    return buildList {
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val id = o.strOrNull("id") ?: continue
            val raw = o.optJSONArray("children")
            val children = buildList {
                if (raw != null) for (j in 0 until raw.length()) {
                    val c = raw.optJSONObject(j) ?: continue
                    val cid = c.strOrNull("id") ?: continue
                    add(PluginChildUi(cid, c.strOrNull("name") ?: cid, c.optBoolean("enabled", false), c.optBoolean("effectiveEnabled", false), c.optBoolean("protected", true)))
                }
            }
            val preserved = o.optJSONObject("preserved")?.takeIf { it.optBoolean("exists", false) }?.strOrNull("version")
            add(
                PluginUi(
                    id = id,
                    version = o.strOrNull("version"),
                    rollback = o.strOrNull("rollback"),
                    file = o.strOrNull("file"),
                    enabled = o.optBoolean("enabled", false),
                    locked = o.optBoolean("protected", true),
                    official = o.optBoolean("official", false),
                    installed = o.optBoolean("installed", false),
                    readable = o.optBoolean("readable", true),
                    preservedVersion = preserved,
                    children = children,
                ),
            )
        }
    }
}

/** 插件管理页面（1:1 还原远程仓库 PluginSettings.tsx + PluginSettings.css）。 */
@Composable
internal fun NativePluginsPanel(
    catalog: JSONObject?,
    installed: Boolean,
    busy: Boolean,
    running: Boolean,
    tr: (String) -> String,
    onGoHome: () -> Unit,
    onStore: (String) -> Unit,
    onRequest: (operation: String, id: String?, enabled: Boolean?, childId: String?, source: String?) -> Unit,
    progressBanner: @Composable () -> Unit = {},
) {
    val palette = LocalDshPalette.current
    val blocked = busy || running || !installed
    val plugins = remember(catalog) { parsePluginCatalog(catalog) }
    val managed = remember(catalog) {
        val copies = catalog?.optJSONObject("store")?.optJSONArray("copies")
        (0 until minOf(64, copies?.length() ?: 0)).mapNotNull { copies?.optJSONObject(it)?.optString("id") }.toSet()
    }
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableStateOf(PluginFilter.ALL) }
    var filterOpen by remember { mutableStateOf(false) }
    var actionsOpen by remember { mutableStateOf(false) }
    var hideOfficial by rememberSaveable { mutableStateOf(false) }
    var importing by remember { mutableStateOf(false) }
    var disablePending by remember { mutableStateOf(false) }
    var limit by remember(catalog) { mutableIntStateOf(PLUGIN_PAGE_SIZE) }
    var expanded by remember(catalog) { mutableStateOf(setOf<String>()) }
    var pending by remember { mutableStateOf<PluginAction?>(null) }

    if (importing) {
        PluginImportView(
            blocked = blocked,
            busy = busy,
            running = running,
            tr = tr,
            onBack = { importing = false },
            onGoHome = onGoHome,
            onSubmit = { id, source ->
                importing = false
                onRequest("import", id, null, null, source)
            },
        )
        return
    }

    // 标题 + 工具栏（对应 .plugin-heading）
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(tr("插件管理"), modifier = Modifier.weight(1f), color = palette.ink, fontSize = 26.sp,
                fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp)
            DshSecondaryButton(tr("插件商店"), icon = DshIcons.Compass, compact = true, onClick = { onStore("") })
        }
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            verticalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            DshPrimaryButton(
                text = tr("导入插件"),
                icon = DshIcons.Plus,
                enabled = !blocked,
                onClick = { importing = true },
                compact = true,
                fullWidth = false,
                glow = false,
                modifier = Modifier.align(Alignment.CenterVertically),
            )
            DshSecondaryButton(
                text = tr(if (hideOfficial) "显示官方包" else "隐藏官方包"),
                icon = if (hideOfficial) DshIcons.Eye else DshIcons.EyeOff,
                onClick = { hideOfficial = !hideOfficial },
                compact = true,
                modifier = Modifier.align(Alignment.CenterVertically),
            )
            DshIconButton(
                icon = DshIcons.MoreHorizontal,
                contentDescription = tr("更多插件操作"),
                onClick = { actionsOpen = !actionsOpen },
                size = 38.dp,
                modifier = Modifier.align(Alignment.CenterVertically),
            )
        }
    }

    progressBanner()

    if (running) {
        DshInlineAlert(
            title = tr("请先停止运行环境"),
            message = tr("仍可搜索和查看插件包"),
            icon = DshIcons.Lock,
            action = {
                DshSecondaryButton(tr("前往首页停止"), onClick = onGoHome, compact = true)
            },
        )
    }

    if (actionsOpen) {
        DshCard(contentPadding = PaddingValues(10.dp), verticalSpacing = 8.dp) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                DshSecondaryButton(
                    text = tr("刷新"),
                    icon = DshIcons.Refresh,
                    enabled = installed && !busy,
                    onClick = { actionsOpen = false; onRequest("list", null, null, null, null) },
                    compact = true,
                )
                DshDangerQuietButton(
                    text = tr("禁用全部第三方插件"),
                    enabled = !blocked,
                    onClick = { actionsOpen = false; disablePending = true },
                    compact = true,
                )
            }
        }
    }

    if (disablePending) {
        DshInlineAlert(
            title = tr("要禁用全部第三方插件吗？"),
            message = tr("官方组件和安全组件会保留，第三方插件只会被停用，不会删除插件或数据。之后可以在列表中逐个重新启用。"),
            icon = DshIcons.AlertTriangle,
            action = {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                    DshSecondaryButton(tr("取消"), onClick = { disablePending = false }, compact = true)
                    DshDangerQuietButton(
                        tr("禁用"),
                        enabled = !blocked,
                        onClick = { disablePending = false; onRequest("disable", null, null, null, null) },
                        compact = true,
                    )
                }
            },
        )
    }

    // 统一搜索与筛选栏
    DshSearchBar(
        value = query,
        onValueChange = { query = it; limit = PLUGIN_PAGE_SIZE },
        placeholder = tr("搜索插件包名或子插件…"),
        leadingSearchIcon = true,
        filterActive = filter != PluginFilter.ALL,
        onFilterClick = { filterOpen = !filterOpen },
    )

    if (filterOpen) {
        DshCard(contentPadding = PaddingValues(8.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                PluginFilter.entries.forEach { item ->
                    val active = filter == item
                    Surface(
                        onClick = { filter = item; filterOpen = false },
                        shape = RoundedCornerShape(999.dp),
                        color = if (active) palette.accentSoft else palette.surface,
                        border = BorderStroke(1.dp, if (active) palette.accentLine else palette.lineStrong),
                    ) {
                        Text(
                            tr(item.label),
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                            color = if (active) palette.accent else palette.ink,
                            fontSize = 12.5.sp,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                        )
                    }
                }
            }
        }
    }

    // 空态（未安装 / 无插件 / 无匹配结果）
    val needle = query.trim().lowercase()
    val filtered = remember(plugins, needle, filter, hideOfficial) {
        plugins.filter { group ->
            if (filter == PluginFilter.ENABLED && !group.enabled) return@filter false
            if (filter == PluginFilter.RELINKABLE && (group.installed || group.preservedVersion == null)) return@filter false
            if (group.official && (hideOfficial || filter == PluginFilter.THIRD_PARTY)) return@filter false
            needle.isEmpty() || group.id.lowercase().contains(needle) ||
                group.file?.lowercase()?.contains(needle) == true ||
                group.children.any { it.id.lowercase().contains(needle) || it.name.lowercase().contains(needle) }
        }
    }

    if (!installed || plugins.isEmpty()) {
        DashedEmptyCard(
            emote = "✦",
            riceTone = true,
            message = tr("暂无插件。安装运行环境后点击「刷新」。"),
            action = if (installed) {
                { DshSecondaryButton(tr("刷新"), icon = DshIcons.Refresh, enabled = !busy, onClick = { onRequest("list", null, null, null, null) }, compact = true) }
            } else null,
        )
    } else if (filtered.isEmpty()) {
        DashedEmptyCard(emote = "Zzz", message = tr("没有符合条件的插件"))
    } else {
        val shown = filtered.take(limit)
        listOf(true, false).forEach { isOfficial ->
            val section = shown.filter { it.official == isOfficial }
            if (section.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        tr(if (isOfficial) "官方插件" else "第三方插件"),
                        color = palette.ink,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    section.forEach { group ->
                        PluginPackageCard(
                            group = group,
                            onStore = if (group.id in managed) ({ onStore(group.id) }) else null,
                            isExpanded = group.id in expanded,
                            locked = blocked,
                            tr = tr,
                            onToggleExpand = { expanded = if (group.id in expanded) expanded - group.id else expanded + group.id },
                            onAsk = { pending = it },
                            onRepair = { pending = PluginAction("repair", "修复插件") },
                        )
                    }
                }
            }
        }
        if (filtered.size > limit) {
            DshSecondaryButton(tr("加载更多"), fullWidth = true, onClick = { limit += PLUGIN_PAGE_SIZE })
        }
    }

    pending?.let { act ->
        AlertDialog(
            onDismissRequest = { pending = null },
            title = { Text(tr(act.titleKey), fontWeight = FontWeight.Bold) },
            text = { Text(tr("请确认执行该操作") + (act.detail?.let { "\n$it" } ?: "")) },
            confirmButton = {
                TextButton(enabled = !blocked, onClick = { pending = null; onRequest(act.op, act.id, act.enabled, act.childId, null) }) {
                    Text(tr("确认"))
                }
            },
            dismissButton = { TextButton(onClick = { pending = null }) { Text(tr("取消")) } },
        )
    }
}

@Composable
private fun PluginPackageCard(
    group: PluginUi,
    onStore: (() -> Unit)?,
    isExpanded: Boolean,
    locked: Boolean,
    tr: (String) -> String,
    onToggleExpand: () -> Unit,
    onAsk: (PluginAction) -> Unit,
    onRepair: () -> Unit,
) {
    val palette = LocalDshPalette.current
    val relinkable = !group.installed && group.preservedVersion != null

    DshCard(contentPadding = PaddingValues(12.dp), verticalSpacing = 8.dp) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .clickable(onClick = onToggleExpand)
                .padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            Box(
                Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)).background(palette.accentSoft),
                contentAlignment = Alignment.Center,
            ) {
                Icon(DshIcons.Blocks, null, tint = palette.accent, modifier = Modifier.size(18.dp))
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(group.id, color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    "${group.version?.let { "v$it" } ?: tr("未安装")} · ${tr(if (group.enabled) "已启用" else "已禁用")}",
                    color = palette.cardMuted,
                    fontSize = 12.sp,
                )
            }
            Icon(
                if (isExpanded) DshIcons.ChevronDown else DshIcons.ArrowRight,
                null,
                tint = palette.muted,
                modifier = Modifier.size(16.dp),
            )
        }

        // 双状态徽标
        FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            DshStatusChip(
                tr(if (group.installed) "当前环境：已链接" else "当前环境：未链接"),
                if (group.installed) DshChipTone.SUCCESS else DshChipTone.NEUTRAL,
            )
            DshStatusChip(
                if (group.preservedVersion != null) "${tr("手机保留区")}：v${group.preservedVersion}" else tr("手机保留区：无副本"),
                DshChipTone.NEUTRAL,
            )
            if (!group.readable) DshStatusChip(tr("配置不可读"), DshChipTone.RED)
            if (relinkable) DshStatusChip(tr("待补充链接"), DshChipTone.AMBER)
        }

        HorizontalDivider(color = palette.line)
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            if (group.locked) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    Icon(DshIcons.Lock, null, tint = palette.muted, modifier = Modifier.size(14.dp))
                    Text(tr("此核心组件受保护，随运行时更新"), color = palette.cardMuted, fontSize = 12.sp)
                }
            } else {
                Text(tr("修改在下次启动时生效"), color = palette.cardMuted, fontSize = 12.sp, modifier = Modifier.weight(1f))
                DshSecondaryButton(
                    text = tr(if (group.enabled) "禁用插件包" else "启用插件包"),
                    enabled = !locked,
                    onClick = {
                        onAsk(PluginAction("enable", if (group.enabled) "禁用插件" else "启用插件", group.id, !group.enabled, detail = group.id))
                    },
                    compact = true,
                )
            }
        }

        if (isExpanded) {
            group.file?.let { Text(it, color = palette.cardMuted, fontSize = 11.5.sp) }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (onStore != null) {
                    DshSecondaryButton(tr("插件版本管理"), onClick = onStore, icon = DshIcons.Layers, compact = true)
                } else {
                    DshSecondaryButton(
                        text = tr("更新所属插件包"),
                        icon = DshIcons.Refresh,
                        enabled = !locked && !group.official,
                        onClick = { onAsk(PluginAction("update", "更新插件", group.id, detail = group.id)) },
                        compact = true,
                    )
                    DshSecondaryButton(
                        text = tr("回滚到上一版本"),
                        icon = DshIcons.Undo,
                        enabled = !locked && !group.locked && group.rollback != null,
                        onClick = { onAsk(PluginAction("rollback", "回滚插件", group.id, detail = "${group.id} → ${group.rollback}")) },
                        compact = true,
                    )
                }
            }
            if (relinkable) {
                DshInlineAlert(
                    title = tr("待补充链接"),
                    message = "${tr("手机保留区")}：v${group.preservedVersion}",
                    action = { DshSecondaryButton(tr("立即补充链接"), enabled = !locked, onClick = onRepair, compact = true) },
                )
            }
            group.children.forEach { child ->
                HorizontalDivider(color = palette.lineFaint)
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(child.id, color = palette.cardInk, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            "${child.name} · ${tr(if (child.effective) "已启用" else "已禁用")}",
                            color = palette.cardMuted,
                            fontSize = 11.5.sp,
                        )
                    }
                    if (child.locked) {
                        DshStatusChip(tr("受保护"), DshChipTone.NEUTRAL)
                    } else {
                        DshSecondaryButton(
                            text = tr(if (child.enabled) "禁用" else "启用"),
                            enabled = !locked && group.enabled,
                            onClick = {
                                onAsk(PluginAction("child", if (child.enabled) "禁用子项" else "启用子项", group.id, !child.enabled, childId = child.id, detail = child.name))
                            },
                            compact = true,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PluginImportView(
    blocked: Boolean,
    busy: Boolean,
    running: Boolean,
    tr: (String) -> String,
    onBack: () -> Unit,
    onGoHome: () -> Unit,
    onSubmit: (String?, String) -> Unit,
) {
    val palette = LocalDshPalette.current
    var source by remember { mutableStateOf("") }
    var expected by remember { mutableStateOf("") }
    var optionsOpen by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }

    DshPageHeader(title = tr("导入插件"), backDescription = tr("返回插件管理"), onBack = onBack)
    if (running) {
        DshInlineAlert(
            title = tr("请先停止运行环境"),
            message = tr("运行环境正在处理，完成后可修改插件"),
            icon = DshIcons.Lock,
            action = { DshSecondaryButton(tr("前往首页停止"), onClick = onGoHome, compact = true) },
        )
    }

    val id = expected.trim().ifBlank { null }
    val candidate = source.trim()
    val validId = id == null || (id.length <= 214 && PluginSourcePolicy.classify(id) == "npm")
    val validSource = PluginSourcePolicy.classify(candidate) != null

    DshCard {
        Text(tr("插件来源"), color = palette.cardInk, fontSize = 16.sp, fontWeight = FontWeight.Bold)
        Text(
            tr("支持 npm 包名、HTTPS 压缩包直链和 git+https 仓库地址。导入时不执行包内的安装脚本；来源校验不通过时不会下载。"),
            color = palette.cardMuted,
            fontSize = 13.sp,
            lineHeight = 19.sp,
        )
        DshTextField(
            value = source,
            onValueChange = { if (it.length <= PluginSourcePolicy.MAX && it.none(Char::isISOControl)) source = it },
            placeholder = tr("例如插件包名，或 https://…/plugin.tgz"),
            enabled = !busy,
            isError = candidate.isNotEmpty() && !validSource,
        )
        HorizontalDivider(color = palette.line)
        Row(
            Modifier.fillMaxWidth().clickable { optionsOpen = !optionsOpen }.padding(vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(tr("预期包名（可选）"), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Icon(DshIcons.ChevronDown, null, tint = palette.muted, modifier = Modifier.size(16.dp))
        }
        if (optionsOpen) {
            DshTextField(
                value = expected,
                onValueChange = { if (it.length <= 214 && it.none(Char::isISOControl)) expected = it },
                placeholder = tr("预期包名"),
                enabled = !busy,
                isError = !validId,
            )
            Text(
                tr("通过链接导入时，可填写预期包名，以核对安装结果；如果链接中有多个插件包，可用它指定要安装的包。"),
                color = palette.cardMuted,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        }
        DshPrimaryButton(
            text = tr("导入"),
            enabled = !blocked && validSource && validId,
            onClick = { confirm = true },
            glow = false,
        )
        Text(tr("导入后将在下次启动时生效"), color = palette.cardMuted, fontSize = 12.sp)
    }

    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text(tr("导入插件"), fontWeight = FontWeight.Bold) },
            text = { Text(tr("导入后将在下次启动时生效")) },
            confirmButton = {
                TextButton(onClick = { confirm = false; onSubmit(id, candidate) }, enabled = !blocked && validSource && validId) {
                    Text(tr("确认"))
                }
            },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text(tr("取消")) } },
        )
    }
}

/** 虚线圆角鲸鱼娘空状态卡片（对齐 orig_plugins.png）。 */
@Composable
internal fun DashedEmptyCard(
    emote: String? = null,
    errorTone: Boolean = false,
    riceTone: Boolean = false,
    title: String? = null,
    message: String,
    action: (@Composable () -> Unit)? = null,
) {
    val palette = LocalDshPalette.current
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .dshLiquidGlass(
                shape = RoundedCornerShape(18.dp),
                surfaceColor = palette.cardBg.copy(alpha = (palette.cardAlpha * 0.85f).coerceIn(0.28f, 1f)),
                refractionScale = 0.65f,
                highlightAlpha = 0.65f,
            ),
    ) {
        androidx.compose.foundation.Canvas(Modifier.matchParentSize()) {
            drawRoundRect(
                color = palette.lineStrong,
                cornerRadius = androidx.compose.ui.geometry.CornerRadius(18.dp.toPx(), 18.dp.toPx()),
                style = Stroke(
                    width = 1.dp.toPx(),
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 10f)),
                ),
            )
        }
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            WhaleStickerCard(size = 84.dp, emote = emote, errorTone = errorTone, riceTone = riceTone)
            if (!title.isNullOrBlank()) {
                Text(title, color = palette.cardInk, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            }
            Text(message, color = palette.cardMuted, fontSize = 13.5.sp, lineHeight = 20.sp)
            action?.invoke()
        }
    }
}
