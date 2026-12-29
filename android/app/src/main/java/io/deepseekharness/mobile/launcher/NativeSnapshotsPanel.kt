package io.deepseekharness.mobile.launcher

import android.text.format.Formatter
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.runtime.RuntimeSessionSnapshotMeta
import io.deepseekharness.mobile.runtime.RuntimeSessionSnapshotState
import java.time.*
import java.time.format.DateTimeFormatter

private val TimeFormat = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")
private fun backupTime(ms: Long): String = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).format(TimeFormat)
private fun backupType(meta: RuntimeSessionSnapshotMeta, tr: (String) -> String): String = when (meta.kind) {
    "full" -> tr("完整备份")
    "light" -> tr("自动轻量备份")
    else -> if (meta.layoutVersion == 1) tr("旧会话快照") else tr("类型未知")
}
private fun backupVersion(meta: RuntimeSessionSnapshotMeta, tr: (String) -> String): String {
    val versions = listOfNotNull(meta.dshVersion, meta.runtimeVersion).map { it.trim() }.filter { it.isNotEmpty() }
    return if (versions.isEmpty()) tr("版本信息缺失") else "${tr("版本")} ${versions.joinToString(" / ")}"
}

@Composable
private fun SnapshotFacts(meta: RuntimeSessionSnapshotMeta, tr: (String) -> String) {
    val palette = LocalDshPalette.current
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(backupType(meta, tr), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(
            "${backupTime(meta.createdAtMs)} · ${tr("文件数")} ${meta.fileCount} · ${Formatter.formatShortFileSize(context, meta.totalBytes)}",
            color = palette.cardMuted,
            fontSize = 12.sp,
        )
        Text(backupVersion(meta, tr), color = palette.cardMuted, fontSize = 12.sp)
    }
}

@Composable
internal fun NativeSnapshotsPanel(
    state: RuntimeSessionSnapshotState?,
    busy: Boolean,
    running: Boolean,
    installed: Boolean,
    tr: (String) -> String,
    act: (String, String?) -> Unit,
) {
    val palette = LocalDshPalette.current
    val send: (String, String?) -> Unit = { action, id ->
        if (!busy && (action == "list" || action == "delete" || (installed && !running))) act(action, id)
    }
    val canBackup = installed && !running && !busy
    var pending by remember { mutableStateOf<Pair<String, RuntimeSessionSnapshotMeta>?>(null) }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) {
                DshSectionHeader(DshIcons.Archive, tr("本机数据备份"), tr("创建、恢复与管理本机备份"))
            }
            DshSecondaryButton(tr("刷新"), icon = DshIcons.Refresh, enabled = !busy, compact = true, onClick = { send("list", null) })
        }

        if (state == null) {
            if (busy) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = palette.accent)
                    Text(tr("正在读取备份"), color = palette.cardMuted, fontSize = 13.sp)
                }
            } else {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(tr("读取备份失败"), color = palette.red, fontSize = 13.sp)
                    DshSecondaryButton(tr("重试"), enabled = !busy, compact = true, onClick = { send("list", null) })
                }
            }
        } else {
            val context = LocalContext.current
            DshStatusRow(tr("已用空间"), "${Formatter.formatShortFileSize(context, state.totalBytes)} / ${Formatter.formatShortFileSize(context, state.maxBytes)}", showDivider = false)
            DshStatusRow(tr("备份数量"), "${state.snapshots.size} / ${state.maxCount}")
            if (!installed || running) {
                Text(
                    tr(if (!installed) "本机服务未安装，暂不能创建或恢复备份" else "运行中，暂不能创建或恢复备份"),
                    color = palette.red,
                    fontSize = 12.sp,
                )
            }
            DshPrimaryButton(tr("创建完整备份"), enabled = canBackup, glow = false, onClick = { send("create", null) })
            if (state.snapshots.isEmpty()) {
                Text(tr("暂无备份"), color = palette.cardMuted, fontSize = 13.sp)
            } else {
                state.snapshots.forEach { meta ->
                    key(meta.id) {
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            color = palette.surfaceSunken,
                            border = BorderStroke(1.dp, palette.line),
                        ) {
                            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                SnapshotFacts(meta, tr)
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                                    DshSecondaryButton(tr("恢复合并"), enabled = canBackup, compact = true, onClick = { pending = "restore" to meta })
                                    DshDangerQuietButton(tr("删除"), enabled = !busy, compact = true, onClick = { pending = "delete" to meta })
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    val target = pending
    if (target != null) {
        val (action, meta) = target
        val restore = action == "restore"
        val confirmEnabled = !busy && state?.snapshots?.contains(meta) == true && (!restore || (installed && !running))
        AlertDialog(
            onDismissRequest = { if (!busy) pending = null },
            title = { Text(tr(if (restore) "恢复此备份？" else "删除此备份？"), fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SnapshotFacts(meta, tr)
                    Text(
                        tr(if (restore) "将合并回填到本机数据，不会清空现有数据。" else "删除后不可撤销，且无法找回此备份。"),
                        color = if (restore) palette.cardMuted else palette.red,
                    )
                }
            },
            confirmButton = {
                TextButton(enabled = confirmEnabled, onClick = { if (confirmEnabled) { pending = null; send(action, meta.id) } }) {
                    Text(tr(if (restore) "确认恢复" else "确认删除"), color = if (restore) palette.accent else palette.red)
                }
            },
            dismissButton = { TextButton(enabled = !busy, onClick = { pending = null }) { Text(tr("取消")) } },
        )
    }
}
