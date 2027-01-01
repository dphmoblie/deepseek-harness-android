package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.runtime.StorageDirsState

@Composable
internal fun NativeStoragePanel(
    state: StorageDirsState?,
    busy: Boolean,
    tr: (String) -> String,
    pick: () -> Unit,
    remove: (String) -> Unit,
    browse: (String) -> Unit,
    refresh: () -> Unit,
    permissions: () -> Unit,
) {
    val palette = LocalDshPalette.current
    var pendingPath by remember { mutableStateOf<String?>(null) }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DshSectionHeader(
            icon = DshIcons.Folder,
            title = tr("共享目录"),
            subtitle = tr("绑定后，访客与 AI 将获得对应目录的访问权限；更改在重启后生效。"),
        )
        if (state == null) {
            Text(tr("正在读取目录状态…"), color = palette.cardMuted, fontSize = 13.sp)
        } else {
            DshStatusRow(tr("支持情况"), tr(if (state.supported) "支持" else "不支持"), showDivider = false)
            DshStatusRow(tr("授权状态"), tr(if (state.granted) "已授权" else "未授权"))
            DshStatusRow(tr("目录上限"), state.maxDirectories.toString())
            if (state.entries.isEmpty()) Text(tr("尚未绑定共享目录"), color = palette.cardMuted, fontSize = 13.sp)
            state.entries.forEach { status ->
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = palette.surfaceSunken,
                    border = BorderStroke(1.dp, palette.line),
                ) {
                    Row(
                        Modifier.fillMaxWidth().padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(status.entry.displayName, color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            DshStatusChip(tr(if (status.available) "可用" else "不可用"), if (status.available) DshChipTone.SUCCESS else DshChipTone.AMBER)
                        }
                        DshSecondaryButton(tr("浏览"), enabled = !busy && status.available, compact = true, onClick = { browse(status.guestPath) })
                        DshDangerQuietButton(tr("移除"), enabled = !busy, compact = true, onClick = { pendingPath = status.entry.path })
                    }
                }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DshSecondaryButton(tr("刷新"), icon = DshIcons.Refresh, enabled = !busy, onClick = refresh)
            DshPrimaryButton(
                text = tr("选择目录"),
                enabled = !busy && state?.supported == true && state.granted && state.entries.size < state.maxDirectories,
                glow = false,
                modifier = Modifier.weight(1f),
                onClick = pick,
            )
        }
        if (state?.supported == true && !state.granted) {
            DshSecondaryButton(tr("申请授权"), enabled = !busy, fullWidth = true, onClick = permissions)
        }
    }

    pendingPath?.let { path ->
        AlertDialog(
            onDismissRequest = { if (!busy) pendingPath = null },
            title = { Text(tr("移除共享目录？"), fontWeight = FontWeight.Bold) },
            text = { Text("${state?.entries?.singleOrNull { it.entry.path == path }?.entry?.displayName.orEmpty()}\n${tr("仅移除绑定，不会删除该目录中的数据。")}") },
            confirmButton = {
                TextButton(onClick = { pendingPath = null; remove(path) }, enabled = !busy) {
                    Text(tr("移除绑定"), color = palette.red)
                }
            },
            dismissButton = { TextButton(onClick = { pendingPath = null }, enabled = !busy) { Text(tr("取消")) } },
        )
    }
}
