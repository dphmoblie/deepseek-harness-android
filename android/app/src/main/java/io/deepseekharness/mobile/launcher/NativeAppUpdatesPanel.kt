package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject

@Composable
internal fun NativeAppUpdatesPanel(
    state: JSONObject?,
    busy: Boolean,
    downloaded: Boolean,
    tr: (String) -> String,
    act: (String) -> Unit,
) {
    val palette = LocalDshPalette.current
    val beta = (state?.opt("channel") as? String) == "beta"
    val channelName = tr(if (beta) "测试版" else "稳定版")
    val installed = (state?.opt("installedVersion") as? String).orEmpty().ifBlank { tr("未知") }
    val allowed = state?.optBoolean("installAllowed", false) ?: true
    val update = state?.optJSONObject("available")
    val cached = state?.optBoolean("cached", false) == true
    val failed = state?.optBoolean("refreshFailed", false) == true
    val version = (update?.opt("version") as? String).orEmpty().ifBlank { tr("未知") }
    val bytes = update?.optLong("bytes", 0L) ?: 0L
    val notes = (update?.opt("notes") as? String).orEmpty().trim()

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DshSectionHeader(
            icon = DshIcons.Smartphone,
            title = tr("应用更新"),
            subtitle = tr("仅更新启动器，不更换 Ubuntu 运行时；不会自动检查、下载或安装，所有操作均需手动触发。"),
            chip = channelName,
            chipTone = if (beta) DshChipTone.AMBER else DshChipTone.ACCENT,
        )
        DshStatusRow(tr("当前启动器版本"), installed, showDivider = false)
        DshStatusRow(tr("当前频道"), channelName)
        Text(
            tr(
                if (beta) "当前为测试版：可能不稳定或导致数据丢失，建议切换回稳定版。"
                else "稳定版仅含正式版本；测试版可能不稳定或导致数据丢失，请谨慎切换。",
            ),
            color = if (beta) palette.red else palette.cardMuted,
            fontSize = 12.sp,
            lineHeight = 18.sp,
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DshSecondaryButton(
                text = tr(if (beta) "切换到稳定版" else "切换到测试版"),
                enabled = !busy,
                modifier = Modifier.weight(1f),
                onClick = { act(if (beta) "stable" else "beta") },
            )
            DshPrimaryButton(
                text = tr("检查更新"),
                enabled = !busy,
                glow = false,
                modifier = Modifier.weight(1f),
                onClick = { act("check") },
            )
        }
        if (busy) Text(tr("正在处理，请稍候…"), color = palette.cardMuted, fontSize = 12.sp)
        if (failed) DshInlineAlert(title = tr("操作失败"), message = tr("联网检查失败，当前显示本地状态，请稍后手动重试。"), isDanger = true)
        else if (cached) Text(tr("当前为本地缓存结果，未自动联网刷新。"), color = palette.cardMuted, fontSize = 12.sp)

        if (update != null) {
            DshStatusRow(tr("可用版本"), version)
            DshStatusRow(tr("下载大小"), sizeLabel(bytes, tr))
            if (notes.isNotEmpty()) {
                Text(tr("更新说明"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.Bold)
                Text(notes, color = palette.cardMuted, fontSize = 13.sp, lineHeight = 19.sp)
            }
        } else if (!failed) {
            Text(
                tr(if (state?.has("checkedAt") == true) "当前频道暂无可用更新。" else "尚未检查更新，请手动检查。"),
                color = palette.cardMuted,
                fontSize = 12.5.sp,
            )
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DshSecondaryButton(
                text = tr(if (downloaded) "已下载" else "下载更新"),
                enabled = update != null && !downloaded && !busy,
                modifier = Modifier.weight(1f),
                onClick = { act("download") },
            )
            DshPrimaryButton(
                text = tr("交给系统安装"),
                enabled = update != null && downloaded && allowed && !busy,
                glow = false,
                modifier = Modifier.weight(1f),
                onClick = { act("install") },
            )
        }
        if (downloaded) Text(tr("更新已下载，安装需在系统安装器中手动确认。"), color = palette.cardMuted, fontSize = 12.sp)
        if (state != null && !allowed) {
            DshInlineAlert(
                title = tr("缺少安装权限"),
                message = tr("缺少安装权限，请前往系统设置授权后再安装。"),
                action = { DshSecondaryButton(tr("前往系统设置"), enabled = !busy, compact = true, onClick = { act("permission") }) },
            )
        }
    }
}

private fun sizeLabel(bytes: Long, tr: (String) -> String): String = when {
    bytes <= 0L -> tr("大小未知")
    bytes >= 1024L * 1024L -> "%.1f ".format(bytes / 1048576.0) + tr("兆字节")
    bytes >= 1024L -> "%.1f ".format(bytes / 1024.0) + tr("千字节")
    else -> "$bytes " + tr("字节")
}
