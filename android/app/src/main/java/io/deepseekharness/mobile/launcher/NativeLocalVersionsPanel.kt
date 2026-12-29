package io.deepseekharness.mobile.launcher

import android.text.format.Formatter
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.runtime.RuntimeVersionInfo
import io.deepseekharness.mobile.runtime.RuntimeVersionPolicy

private enum class SlotKind { Current, Previous, Bundled, Library }
private fun kindOf(slot: String): SlotKind = when (slot) {
    RuntimeVersionPolicy.SLOT_CURRENT -> SlotKind.Current
    RuntimeVersionPolicy.SLOT_PREVIOUS -> SlotKind.Previous
    RuntimeVersionPolicy.SLOT_BUNDLED -> SlotKind.Bundled
    else -> SlotKind.Library
}
private fun safeText(raw: String?): String? =
    raw?.trim()?.takeIf { it.isNotEmpty() && !RuntimeVersionPolicy.SHA256_PATTERN.matches(it) }
private fun slotLabel(kind: SlotKind, tr: (String) -> String): String = when (kind) {
    SlotKind.Current -> tr("当前版本")
    SlotKind.Previous -> tr("上一版本")
    SlotKind.Bundled -> tr("内置版本")
    SlotKind.Library -> tr("本地库")
}
private data class Confirm(val action: String, val slot: String)

@Composable
internal fun NativeLocalVersionsPanel(
    items: List<RuntimeVersionInfo>?,
    pinned: Set<String>,
    online: List<String>?,
    busy: Boolean,
    running: Boolean,
    tr: (String) -> String,
    act: (String, String?) -> Unit,
) {
    val palette = LocalDshPalette.current
    val context = LocalContext.current
    var confirm by remember { mutableStateOf<Confirm?>(null) }
    val list = items.orEmpty()
    val hasCurrent = list.any { it.slot == RuntimeVersionPolicy.SLOT_CURRENT }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) {
                DshSectionHeader(DshIcons.HardDrive, tr("本地版本"), tr("切换上一版或恢复内置环境"))
            }
            DshSecondaryButton(tr("刷新"), icon = DshIcons.Refresh, enabled = !busy, compact = true, onClick = { act("list", null) })
        }
        if (running) Text(tr("运行时正在运行，暂不能切换版本"), color = palette.amberText, fontSize = 12.sp)
        if (items == null) Text(tr("正在读取本地版本…"), color = palette.cardMuted, fontSize = 13.sp)
        if (items != null && list.isEmpty()) Text(tr("暂无本地版本"), color = palette.cardMuted, fontSize = 13.sp)
        list.forEach { item ->
            val kind = kindOf(item.slot)
            if (kind == SlotKind.Library && !RuntimeVersionPolicy.SHA256_PATTERN.matches(item.slot)) return@forEach
            val active = item.active || kind == SlotKind.Current
            val switchable = !busy && !running && hasCurrent && !active && when (kind) {
                SlotKind.Previous, SlotKind.Bundled -> true
                SlotKind.Library -> RuntimeVersionPolicy.SHA256_PATTERN.matches(item.slot)
                SlotKind.Current -> false
            }
            val deletable = !busy && !active && when (kind) {
                SlotKind.Previous -> true
                SlotKind.Library -> RuntimeVersionPolicy.SHA256_PATTERN.matches(item.slot)
                else -> false
            }
            val pinnedNow = item.slot in pinned
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                color = palette.surfaceSunken,
                border = BorderStroke(1.dp, if (active) palette.accentLine else palette.line),
            ) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(slotLabel(kind, tr), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                        if (active) DshStatusChip(tr("当前使用"), DshChipTone.SUCCESS)
                    }
                    Text("${tr("版本")} ${safeText(item.version) ?: safeText(item.dshVersion) ?: tr("未知")}", color = palette.cardInk, fontSize = 13.sp)
                    Text("${tr("大小")} ${Formatter.formatFileSize(context, item.extractedBytes.coerceAtLeast(0L))}", color = palette.cardMuted, fontSize = 12.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (kind != SlotKind.Current) {
                            DshSecondaryButton(tr("切换"), enabled = switchable, compact = true, onClick = { confirm = Confirm("switch", item.slot) })
                        }
                        if (kind == SlotKind.Previous || kind == SlotKind.Library) {
                            DshDangerQuietButton(tr("删除"), enabled = deletable, compact = true, onClick = { confirm = Confirm("delete", item.slot) })
                        }
                        if (kind == SlotKind.Library) {
                            DshSecondaryButton(tr(if (pinnedNow) "解锁" else "锁定"), enabled = !busy, compact = true, onClick = { act(if (pinnedNow) "unpin" else "pin", item.slot) })
                        }
                    }
                }
            }
        }
        HorizontalDivider(color = palette.line)
        Text(tr("在线版本"), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(tr("仅下载到版本库，不会自动切换"), color = palette.cardMuted, fontSize = 12.sp)
        if (online == null) {
            Text(tr("尚未获取在线版本"), color = palette.cardMuted, fontSize = 12.sp)
        } else {
            val versions = online.filter { safeText(it) != null }
            if (versions.isEmpty()) Text(tr("暂无在线版本"), color = palette.cardMuted, fontSize = 12.sp)
            versions.forEach { raw ->
                val version = safeText(raw) ?: return@forEach
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
                    Text("${tr("版本")} $version", modifier = Modifier.weight(1f), color = palette.cardInk, fontSize = 13.5.sp)
                    DshSecondaryButton(tr("下载"), enabled = !busy, compact = true, onClick = { act("download", raw) })
                }
            }
        }
    }

    confirm?.let { c ->
        val target = list.singleOrNull { it.slot == c.slot && !it.active } ?: return@let
        val isSwitch = c.action == "switch"
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text(tr(if (isSwitch) "确认切换版本？" else "确认删除版本？"), fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("${slotLabel(kindOf(target.slot), tr)} · ${target.version}")
                    Text(
                        tr(
                            if (isSwitch) "切换前请先备份当前数据，切换后需要重启运行时。确定切换吗？"
                            else "删除后不可撤销，该版本将被永久移除。确定删除吗？",
                        ),
                    )
                }
            },
            confirmButton = {
                TextButton(
                    onClick = { confirm = null; act(c.action, c.slot) },
                    enabled = !busy && (!isSwitch || !running),
                ) { Text(tr(if (isSwitch) "确认切换" else "确认删除"), color = if (isSwitch) palette.accent else palette.red) }
            },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text(tr("取消")) } },
        )
    }
}
