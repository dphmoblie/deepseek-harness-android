package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun NativeCleanupPanel(
    info: CleanupSummary?,
    busy: Boolean,
    running: Boolean,
    installed: Boolean,
    tr: (String) -> String,
    action: (String, String?) -> Unit,
    onReset: (String) -> Unit,
) {
    val palette = LocalDshPalette.current
    val context = LocalContext.current
    val idle = !running && !busy
    val cacheShown = info?.cacheEntries?.filter { it.present }.orEmpty()
    val ledgerOk = info?.pluginLedger == "ok"
    val hasResidue = info != null && info.count > 0
    val hasCache = cacheShown.isNotEmpty()
    val format = { bytes: Long -> android.text.format.Formatter.formatFileSize(context, bytes.coerceAtLeast(0L)) }
    var dialog by remember { mutableStateOf<String?>(null) }
    var targetPlugin by remember { mutableStateOf<String?>(null) }
    var resetInput by remember { mutableStateOf("") }
    LaunchedEffect(busy, dialog) { if (busy || dialog != "reset") resetInput = "" }
    val close = { dialog = null; targetPlugin = null }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.weight(1f)) {
                DshSectionHeader(DshIcons.Database, tr("运行时清理"), tr("统计占用并清理可回收残留"))
            }
            DshSecondaryButton(tr("刷新"), icon = DshIcons.Refresh, enabled = !busy, compact = true, onClick = { action("status", null) })
        }

        if (running) {
            DshInlineAlert(title = tr("运行时正在运行"), message = tr("运行时正在运行，请先停止服务和终端再执行清理。"))
        }

        if (info == null) {
            Text(tr(if (busy) "加载中" else "无法读取清理信息"), color = palette.cardMuted, fontSize = 13.sp)
        } else {
            Text(tr("残留清理"), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
            DshStatusRow(tr("残留运行时份数"), "${info.count} · ${format(info.bytes)}", showDivider = false)
            if (info.truncated) Text(tr("结果已截断，当前统计仅为下限"), color = palette.cardMuted, fontSize = 12.sp)
            DshPrimaryButton(tr("清理残留"), enabled = idle && hasResidue, glow = false, onClick = { dialog = "residue" })

            HorizontalDivider(color = palette.line)
            Text(tr("缓存清理"), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
            if (!hasCache) {
                Text(tr("没有可清理的缓存"), color = palette.cardMuted, fontSize = 12.5.sp)
            } else {
                cacheShown.forEachIndexed { idx, entry ->
                    val label = when (entry.name) {
                        "diagnostics" -> tr("诊断导出")
                        "share" -> tr("工作区分享暂存")
                        "proot-tmp" -> tr("PRoot 临时目录")
                        else -> entry.name
                    }
                    DshStatusRow(label, "${entry.files} ${tr("个文件")} · ${format(entry.bytes)}", showDivider = idx > 0)
                }
                DshStatusRow(tr("缓存合计"), "${info.cacheFiles} ${tr("个文件")} · ${format(info.cacheBytes)}")
            }
            DshSecondaryButton(tr("清理缓存"), enabled = idle && hasCache, fullWidth = true, onClick = { dialog = "cache" })

            HorizontalDivider(color = palette.line)
            Text(tr("插件数据"), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
            DshStatusRow(tr("已登记包数"), "${info.pluginChecked}", showDivider = false)
            when (info.pluginLedger) {
                "ok" -> {
                    if (info.pluginPackages.isEmpty()) Text(tr("没有已登记的插件包"), color = palette.cardMuted, fontSize = 12.5.sp)
                    info.pluginPackages.forEach { pkg ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(pkg.id, color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                                Text(
                                    if (pkg.present) "${pkg.files} ${tr("个文件")} · ${format(pkg.bytes)}" else tr("还没有数据"),
                                    color = palette.cardMuted,
                                    fontSize = 12.sp,
                                )
                            }
                            DshSecondaryButton(
                                tr("只清这个插件"),
                                enabled = pkg.present && idle,
                                compact = true,
                                onClick = { targetPlugin = pkg.id; dialog = "pluginOne" },
                            )
                        }
                    }
                }
                "missing" -> Text(tr("插件数据清单缺失，无法清理"), color = palette.cardMuted, fontSize = 12.sp)
                "invalid" -> Text(tr("插件数据清单无效，无法清理"), color = palette.cardMuted, fontSize = 12.sp)
                "unwritable" -> Text(tr("插件数据目录不可写，无法清理"), color = palette.cardMuted, fontSize = 12.sp)
                else -> Text(tr("插件数据状态异常，无法清理"), color = palette.cardMuted, fontSize = 12.sp)
            }
            DshSecondaryButton(tr("清理插件数据"), enabled = idle && ledgerOk, fullWidth = true, onClick = { targetPlugin = null; dialog = "pluginAll" })

            if (info.removed != null || info.failed != null || info.reclaimed != null) {
                HorizontalDivider(color = palette.line)
                Text(tr("上次结果"), color = palette.cardInk, fontSize = 14.sp, fontWeight = FontWeight.Bold)
                info.lastTarget?.let { DshStatusRow(tr("上次目标"), tr(it), showDivider = false) }
                DshStatusRow(tr("已清理"), info.removed?.toString() ?: "—")
                DshStatusRow(tr("失败"), info.failed?.toString() ?: "—")
                DshStatusRow(tr("回收空间"), info.reclaimed?.let(format) ?: "—")
            }
        }

        HorizontalDivider(color = palette.line)
        Text(tr("重置运行环境"), color = palette.red, fontSize = 14.sp, fontWeight = FontWeight.Bold)
        Text(
            tr(if (installed) "会停止服务、尝试自动备份会话，并清除当前 Ubuntu 运行时。" else "当前未检测到完整运行时，仍可重置以清理未完成的工作区。"),
            color = palette.cardMuted,
            fontSize = 12.5.sp,
        )
        DshDangerQuietButton(
            text = tr("重置运行环境"),
            icon = DshIcons.Clean,
            enabled = !busy,
            fullWidth = true,
            onClick = { resetInput = ""; dialog = "reset" },
        )
    }

    if (dialog == "reset") {
        AlertDialog(
            onDismissRequest = { dialog = null; resetInput = "" },
            title = { Text(tr("确认重置运行环境"), fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(tr("将停止服务、尝试自动备份会话并清除当前 Ubuntu 运行时。请输入 RESET_RUNTIME 以确认。"))
                    DshTextField(
                        value = resetInput,
                        onValueChange = { if (it.length <= 32) resetInput = it },
                        enabled = !busy,
                        label = tr("输入 RESET_RUNTIME"),
                        placeholder = "RESET_RUNTIME",
                    )
                }
            },
            confirmButton = {
                TextButton(
                    onClick = { dialog = null; resetInput = ""; onReset("RESET_RUNTIME") },
                    enabled = resetInput == "RESET_RUNTIME" && !busy,
                ) { Text(tr("确认重置"), color = palette.red) }
            },
            dismissButton = { TextButton(onClick = { dialog = null; resetInput = "" }) { Text(tr("取消")) } },
        )
    } else dialog?.let { kind ->
        val target = targetPlugin
        val title = when (kind) {
            "residue" -> tr("确认清理残留")
            "cache" -> tr("确认清理缓存")
            "pluginOne" -> tr("确认只清该插件")
            else -> tr("确认清理插件数据")
        }
        val body = when (kind) {
            "residue" -> tr("只删除已弃用的运行时残留目录，不影响当前运行时和可切换的旧版本。")
            "cache" -> tr("仅删除临时缓存，不清除当前运行时、会话和已下载的升级包。")
            "pluginOne" -> "${tr("只清理此插件的数据，保留插件本体与其他插件：")}\n${target.orEmpty()}"
            else -> tr("清理全部插件数据，但保留插件本体（安装包）。")
        }
        val enabled = when (kind) {
            "residue" -> idle && hasResidue
            "cache" -> idle && hasCache
            "pluginOne" -> idle && ledgerOk && target != null && info?.pluginPackages?.any { it.id == target && it.present } == true
            else -> idle && ledgerOk
        }
        val execute = {
            when (kind) {
                "residue" -> action("residue", null)
                "cache" -> action("cache", null)
                "pluginOne" -> target?.let { action("plugin", it) }
                else -> action("plugin", null)
            }
            close()
        }
        AlertDialog(
            onDismissRequest = close,
            title = { Text(title, fontWeight = FontWeight.Bold) },
            text = { Text(body) },
            confirmButton = { TextButton(onClick = execute, enabled = enabled) { Text(tr("确认清理"), color = palette.red) } },
            dismissButton = { TextButton(onClick = close) { Text(tr("取消")) } },
        )
    }
}
