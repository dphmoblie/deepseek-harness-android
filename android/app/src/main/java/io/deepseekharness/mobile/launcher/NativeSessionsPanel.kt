package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private const val SESSION_PAGE_SIZE = 20
private val SESSION_TIME_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")

private enum class SessionFilter(val label: String) {
    PRIMARY("主会话"),
    ALL("全部"),
    ARCHIVED("已归档"),
}

private data class SessionItem(
    val id: String,
    val title: String,
    val updated: String,
    val level: Int,
    val archived: Boolean,
    val parentId: String?,
    val search: String,
)

private fun parseSessions(catalog: JSONObject): List<SessionItem>? {
    val raw = catalog.optJSONArray("sessions") ?: return null
    val items = (0 until raw.length()).mapNotNull { i ->
        val o = raw.optJSONObject(i) ?: return@mapNotNull null
        val id = (o.opt("id") as? String)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        val title = (o.opt("title") as? String).orEmpty().trim()
        val agent = (o.opt("agentName") as? String).orEmpty().trim()
        SessionItem(
            id = id,
            title = title,
            updated = timeLabel(o.opt("updatedAt")),
            level = (o.opt("depth") as? Number)?.toInt()?.coerceIn(0, 4) ?: 0,
            archived = o.opt("archived") == true,
            parentId = (o.opt("parentId") as? String)?.takeIf { it.isNotBlank() },
            search = "$title $agent".lowercase(),
        )
    }
    val out = mutableListOf<SessionItem>()
    val seen = mutableSetOf<String>()
    fun add(item: SessionItem, level: Int) {
        if (!seen.add(item.id)) return
        out += item.copy(level = maxOf(level, item.level))
        items.filter { it.parentId == item.id }.forEach { add(it, maxOf(level, item.level) + 1) }
    }
    items.filter { it.parentId == null || items.none { p -> p.id == it.parentId } }.forEach { add(it, 0) }
    items.forEach { if (it.id !in seen) add(it, 0) }
    return out
}

private fun timeLabel(value: Any?): String {
    val ms = (value as? Number)?.toLong() ?: return ""
    return SESSION_TIME_FORMAT.format(Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()))
}

/** 会话工作区（支持首页内嵌模式，1:1 还原 orig_home_scroll.png 与 SessionManager.tsx/.css）。 */
@Composable
internal fun NativeSessionsPanel(
    catalog: JSONObject?,
    busy: Boolean,
    running: Boolean,
    embedded: Boolean = false,
    tr: (String) -> String,
    refresh: () -> Unit,
    onNewSession: () -> Unit = {},
    open: (String, Boolean) -> Unit,
    delete: (String) -> Unit,
) {
    val palette = LocalDshPalette.current
    val sessions = remember(catalog) { catalog?.takeIf { it.optString("status") == "ready" }?.let(::parseSessions) }
    var query by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf(SessionFilter.PRIMARY) }
    var page by remember { mutableIntStateOf(0) }
    var pendingDeleteId by remember { mutableStateOf<String?>(null) }

    val filtered = remember(sessions, query, filter) {
        sessions.orEmpty().filter { item ->
            val matchFilter = when (filter) {
                SessionFilter.PRIMARY -> !item.archived && item.level == 0
                SessionFilter.ALL -> !item.archived
                SessionFilter.ARCHIVED -> item.archived
            }
            matchFilter && (query.isBlank() || item.search.contains(query.trim().lowercase()))
        }
    }
    val pages = maxOf(1, (filtered.size + SESSION_PAGE_SIZE - 1) / SESSION_PAGE_SIZE)
    val current = page.coerceIn(0, pages - 1)
    val visible = filtered.drop(current * SESSION_PAGE_SIZE).take(SESSION_PAGE_SIZE)

    val body: @Composable ColumnScope.() -> Unit = {
        if (embedded) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(tr("会话工作区"), color = palette.cardInk, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                DshSecondaryButton(
                    text = tr("新建会话"),
                    icon = DshIcons.Plus,
                    enabled = !busy,
                    onClick = onNewSession,
                    compact = true,
                )
            }
            HorizontalDivider(color = palette.lineFaint)
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            DshSearchBar(
                value = query,
                onValueChange = { query = it.take(200); page = 0 },
                placeholder = tr("搜索会话"),
            )
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                if (!embedded) {
                    DshSecondaryButton(
                        text = tr("刷新"),
                        icon = DshIcons.Refresh,
                        enabled = !busy,
                        onClick = refresh,
                        compact = true,
                    )
                } else {
                    Spacer(Modifier.width(1.dp))
                }
                Text(
                    tr("{0} 个会话").replace("{0}", filtered.size.toString()),
                    color = palette.cardMuted,
                    fontSize = 12.sp,
                )
            }
        }

        DshSegmentedControl(
            options = SessionFilter.entries.map { it to tr(it.label) },
            selected = filter,
            onSelect = { filter = it; page = 0 },
        )

        if (sessions == null) {
            DashedEmptyCard(
                emote = if (busy) null else "!",
                errorTone = !busy,
                message = tr(if (busy) "正在读取会话…" else "会话列表不可用"),
                action = if (!busy) {
                    { DshSecondaryButton(tr("刷新"), icon = DshIcons.Refresh, onClick = refresh, compact = true) }
                } else null,
            )
        } else if (visible.isEmpty()) {
            DashedEmptyCard(
                emote = "Zzz",
                title = tr(if (sessions.isEmpty()) "暂无会话" else "没有匹配的会话"),
                message = tr(if (sessions.isEmpty()) "点上方「新建会话」开始第一次对话。" else "试试更换筛选条件或搜索关键词。"),
            )
        } else {
            if (catalog?.optBoolean("truncated") == true) {
                Text(tr("仅显示最近的会话"), color = palette.cardMuted, fontSize = 12.sp)
            }
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                visible.forEach { item ->
                    Column(
                        Modifier.fillMaxWidth().padding(start = (item.level.coerceIn(0, 3) * 14).dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(14.dp),
                            color = palette.surfaceSunken,
                            border = BorderStroke(1.dp, palette.line),
                        ) {
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clickable(enabled = !busy) { open(item.id, false) }
                                    .padding(10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Box(
                                    Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).background(palette.accentSoft),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(DshIcons.Chat, null, tint = palette.accent, modifier = Modifier.size(18.dp))
                                }
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Text(
                                        item.title.ifBlank { tr("未命名会话") },
                                        color = palette.cardInk,
                                        fontSize = 14.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text(item.updated.ifBlank { tr("未知") }, color = palette.cardMuted, fontSize = 12.sp, maxLines = 1)
                                        if (item.archived) DshStatusChip(tr("已归档"), DshChipTone.NEUTRAL)
                                    }
                                }
                                if (item.archived) {
                                    DshIconButton(
                                        icon = DshIcons.Clean,
                                        contentDescription = tr("删除"),
                                        onClick = { pendingDeleteId = item.id },
                                        enabled = !running && !busy,
                                        size = 36.dp,
                                        tint = palette.red,
                                    )
                                }
                            }
                        }
                        if (pendingDeleteId == item.id) {
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp),
                                color = palette.redSoft,
                                border = BorderStroke(1.dp, palette.dangerLine),
                            ) {
                                Row(
                                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 9.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(tr("删除后无法恢复，确认永久删除吗？"), Modifier.weight(1f), color = palette.redText, fontSize = 12.sp)
                                    DshSecondaryButton(tr("取消"), onClick = { pendingDeleteId = null }, compact = true)
                                    DshDangerQuietButton(
                                        tr("永久删除"),
                                        enabled = !running && !busy,
                                        onClick = { pendingDeleteId = null; delete(item.id) },
                                        compact = true,
                                    )
                                }
                            }
                        }
                    }
                }
            }
            if (pages > 1) {
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    DshSecondaryButton(tr("上一页"), enabled = !busy && current > 0, onClick = { page = current - 1 }, compact = true)
                    Text("${current + 1} / $pages", color = palette.cardMuted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    DshSecondaryButton(tr("下一页"), enabled = !busy && current < pages - 1, onClick = { page = current + 1 }, compact = true)
                }
            }
        }
    }

    DshCard(contentPadding = PaddingValues(18.dp), verticalSpacing = 12.dp, content = body)
}
