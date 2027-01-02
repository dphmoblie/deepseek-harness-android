package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject

private data class HarnessVersion(val version: String, val active: Boolean, val invalid: Boolean, val compatible: Boolean)
private data class Pending(val operation: String?, val version: String)

private fun JSONObject.textOrNull(key: String): String? =
    if (isNull(key)) null else optString(key).takeIf { it.isNotBlank() && it != "null" }

private fun harnessVersions(harness: JSONObject?): List<HarnessVersion> = buildList {
    val array = harness?.optJSONArray("installed") ?: return@buildList
    for (i in 0 until array.length()) {
        val item = array.optJSONObject(i) ?: continue
        val version = item.textOrNull("version") ?: continue
        add(HarnessVersion(version, item.optBoolean("active"), item.optBoolean("invalid"), item.optBoolean("compatible", true)))
    }
}

@Composable
private fun VersionRow(
    version: String,
    chip: String? = null,
    warn: Boolean = false,
    actions: @Composable RowScope.() -> Unit,
) {
    val palette = LocalDshPalette.current
    Column(Modifier.fillMaxWidth()) {
        HorizontalDivider(color = palette.lineFaint)
        Row(
            Modifier.fillMaxWidth().padding(vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(version, color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                if (!chip.isNullOrBlank()) {
                    DshStatusChip(chip, if (warn) DshChipTone.RED else DshChipTone.ACCENT)
                }
            }
            actions()
        }
    }
}

@Composable
internal fun NativeVersionsPanel(
    harness: JSONObject?,
    available: List<String>?,
    releases: List<String>?,
    busy: Boolean,
    running: Boolean,
    installed: Boolean,
    tr: (String) -> String,
    onHarness: (operation: String, version: String?) -> Unit,
    onUbuntu: (version: String?) -> Unit,
    harnessFirst: Boolean = false,
) {
    val palette = LocalDshPalette.current
    var pending by remember { mutableStateOf<Pending?>(null) }
    var query by remember { mutableStateOf("") }
    var page by remember(available) { mutableIntStateOf(0) }

    val active = harness?.textOrNull("active") ?: "bundled"
    val bundledVersion = harness?.textOrNull("bundledVersion")
    val envReady = harness?.optBoolean("environmentAvailable", true) ?: true
    val versions = remember(harness) { harnessVersions(harness) }

    @Composable
    fun ColumnScope.UbuntuSection() {
        DshSectionHeader(
            icon = DshIcons.HardDrive,
            title = tr("Ubuntu 运行时"),
            subtitle = tr("安装旧版会替换当前运行时，并先自动备份会话。"),
        )
        DshSecondaryButton(
            text = tr(if (releases == null) "获取在线版本" else "刷新在线版本"),
            icon = DshIcons.Refresh,
            enabled = !busy,
            fullWidth = true,
            onClick = { onUbuntu(null) },
        )
        if (releases == null) Text(tr("尚未获取在线版本，请手动点击上方按钮。"), color = palette.cardMuted, fontSize = 12.sp)
        else if (releases.isEmpty()) Text(tr("暂无可安装的 Ubuntu 版本。"), color = palette.cardMuted, fontSize = 12.sp)
        else releases.forEach { version ->
            VersionRow(version) {
                DshSecondaryButton(tr("安装"), enabled = !busy && !running, compact = true, onClick = { pending = Pending(null, version) })
            }
        }
    }

    @Composable
    fun ColumnScope.HarnessSection() {
        DshSectionHeader(
            icon = DshIcons.Blocks,
            title = tr("Harness 独立版本"),
            subtitle = tr("切换会启动目标版本，失败时自动恢复；运行中切换会重启，且需二次确认。"),
        )
        DshSecondaryButton(tr("查询本地版本"), icon = DshIcons.Refresh, enabled = !busy, fullWidth = true, onClick = { onHarness("list", null) })
        if (harness == null) {
            Text(tr("尚未获取本地版本信息。"), color = palette.cardMuted, fontSize = 12.sp)
        } else {
            val current = if (active == "bundled") "${tr("当前版本：内置")}${bundledVersion?.let { " $it" }.orEmpty()}" else "${tr("当前版本：")}$active"
            Text(current, color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
            if (!envReady && !running) {
                Text(tr("运行环境不可用，暂时无法安装新版本。"), color = palette.red, fontSize = 12.sp)
            }
            VersionRow(tr("内置版本"), bundledVersion?.let { "${tr("版本：")}$it" }) {
                if (active == "bundled") DshStatusChip(tr("当前使用"), DshChipTone.SUCCESS)
                else DshSecondaryButton(tr("切回内置"), enabled = !busy, compact = true, onClick = { pending = Pending("select", "bundled") })
            }
            if (versions.isEmpty()) Text(tr("暂无已安装的独立版本。"), color = palette.cardMuted, fontSize = 12.sp)
            versions.forEach { item ->
                val isCurrent = item.active || item.version == active
                val tags = listOfNotNull(
                    tr("当前使用").takeIf { isCurrent },
                    tr("已损坏").takeIf { item.invalid },
                    tr("不兼容").takeIf { envReady && !item.compatible },
                )
                VersionRow(item.version, tags.takeIf { it.isNotEmpty() }?.joinToString(" · "), item.invalid || (envReady && !item.compatible)) {
                    DshSecondaryButton(tr("切换"), enabled = !busy && !isCurrent && !item.invalid && (item.compatible || !envReady), compact = true, onClick = { pending = Pending("select", item.version) })
                    DshDangerQuietButton(tr("删除"), enabled = !busy && !running && !isCurrent, compact = true, onClick = { pending = Pending("delete", item.version) })
                }
            }
        }
        Text(tr("在线安装"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
        DshSecondaryButton(
            text = tr(if (available == null) "获取可安装版本" else "刷新可安装版本"),
            icon = DshIcons.Refresh,
            enabled = !busy && envReady,
            fullWidth = true,
            onClick = { onHarness("online", null) },
        )
        if (available == null) Text(tr("点击上方按钮手动获取可安装版本，不会自动联网。"), color = palette.cardMuted, fontSize = 12.sp)
        else if (available.isEmpty()) Text(tr("暂无可安装的版本。"), color = palette.cardMuted, fontSize = 12.sp)
        else {
            DshTextField(
                value = query,
                onValueChange = { query = it; page = 0 },
                enabled = !busy,
                label = tr("筛选版本"),
                placeholder = "0.x.x",
            )
            val filtered = remember(available, query) { available.filter { it.contains(query.trim(), ignoreCase = true) } }
            if (filtered.isEmpty()) Text(tr("没有匹配的版本。"), color = palette.cardMuted, fontSize = 12.sp)
            else {
                val pageCount = maxOf(1, (filtered.size + 9) / 10)
                val safePage = page.coerceIn(0, pageCount - 1)
                filtered.drop(safePage * 10).take(10).forEach { version ->
                    VersionRow(version) {
                        DshSecondaryButton(tr("安装"), enabled = !busy && !running && envReady, compact = true, onClick = { pending = Pending("install", version) })
                    }
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    DshSecondaryButton(tr("上一页"), enabled = !busy && safePage > 0, compact = true, onClick = { page = safePage - 1 })
                    Text("${tr("页码")} ${safePage + 1} / $pageCount", color = palette.cardMuted, fontSize = 12.sp)
                    DshSecondaryButton(tr("下一页"), enabled = !busy && safePage < pageCount - 1, compact = true, onClick = { page = safePage + 1 })
                }
            }
        }
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (harnessFirst && installed) {
            HarnessSection()
            HorizontalDivider(color = palette.line)
            UbuntuSection()
        } else {
            UbuntuSection()
            if (installed) {
                HorizontalDivider(color = palette.line)
                HarnessSection()
            }
        }
    }

    pending?.let { p ->
        val bundledLabel = "${tr("内置版本")}${bundledVersion?.let { " $it" }.orEmpty()}"
        val (title, confirm) = when (p.operation) {
            null -> tr("安装 Ubuntu 版本") to tr("确认安装")
            "select" -> tr("切换版本") to tr("确认切换")
            "delete" -> tr("删除独立版本") to tr("确认删除")
            else -> tr("安装独立版本") to tr("确认安装")
        }
        val message = when (p.operation) {
            null -> "${tr("确认安装 ")}${p.version}${tr("？旧版安装会替换当前运行时，并先自动备份会话。")}"
            "select" -> "${tr("确认切换到 ")}${if (p.version == "bundled") bundledLabel else p.version}${tr("？切换将启动目标版本，若正在运行会重启；若启动失败，将自动恢复到当前版本。")}"
            "delete" -> "${tr("确认删除版本 ")}${p.version}${tr("？删除后不可撤销。")}"
            else -> "${tr("确认安装版本 ")}${p.version}${tr("？")}"
        }
        AlertDialog(
            onDismissRequest = { pending = null },
            title = { Text(title, fontWeight = FontWeight.Bold) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(message)
                    if (p.operation == "select") {
                        val target = if (p.version == "bundled") bundledVersion else p.version
                        val source = if (active == "bundled") bundledVersion else active
                        val bindings = harness?.optJSONArray("pluginBindings")
                        val changes = (0 until minOf(64, bindings?.length() ?: 0)).mapNotNull { bindings?.optJSONObject(it) }
                            .filter { it.optString("host") == target || it.optString("host") == source }.groupBy { it.optString("id") }
                        if (changes.isNotEmpty()) Text(tr("插件版本管理"), fontWeight = FontWeight.Bold)
                        changes.forEach { (id, rows) ->
                            val to = rows.firstOrNull { it.optString("host") == target }
                            val label = when {
                                to == null -> tr("未绑定，不加载")
                                !to.optBoolean("enabled") -> tr("已禁用")
                                else -> "v" + to.optString("version")
                            }
                            Text("$id → $label", fontSize = 13.sp)
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pending = null
                        if (p.operation == null) onUbuntu(p.version) else onHarness(p.operation, p.version)
                    },
                    enabled = !busy && !(running && p.operation != "select"),
                ) { Text(confirm) }
            },
            dismissButton = { TextButton(onClick = { pending = null }) { Text(tr("取消")) } },
        )
    }
}
