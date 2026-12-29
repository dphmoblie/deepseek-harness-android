package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.runtime.renderer.PageAppearance

/** 3 栏对话页主题实时预览（1:1 还原 AppearancePreview.tsx 的 HarnessThemePreview，按 0.179 亮度定字色）。 */
@Composable
internal fun HarnessThemePreviewCard(
    accent: Color,
    background: Color,
    surface: Color,
    syncBackground: Boolean,
    sidebarOpacity: Int = 92,
    surfaceOpacity: Int = 92,
    rightPanelOpacity: Int = 92,
    controlOpacity: Int = 100,
) {
    val palette = LocalDshPalette.current
    val surfaceRgb = DshColorMath.parseRgb(String.format("#%06X", surface.toArgb() and 0xFFFFFF))
    val textColor = if (DshColorMath.isLightSurface(surfaceRgb)) Color(0xFF0F1115) else Color(0xFFF9FAFB)
    val mainAlpha = (surfaceOpacity / 100f) * (if (syncBackground) 0.62f else 0.92f)
    val rightColor = if (syncBackground) surface.copy(alpha = rightPanelOpacity / 100f) else background
    val accentRgb = DshColorMath.parseRgb(String.format("#%06X", accent.toArgb() and 0xFFFFFF))
    val onSend = Color(DshColorMath.pickOnColorArgb(accentRgb))

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(92.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(background)
            .border(1.dp, palette.line, RoundedCornerShape(14.dp)),
    ) {
        Column(
            Modifier.weight(1f).fillMaxHeight().background(surface.copy(alpha = sidebarOpacity / 100f)),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterVertically),
        ) {
            Icon(DshIcons.PanelLeft, null, tint = textColor, modifier = Modifier.size(18.dp))
            Text("$sidebarOpacity%", color = textColor, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
        }
        Column(
            Modifier.weight(1.35f).fillMaxHeight().background(surface.copy(alpha = mainAlpha)),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterVertically),
        ) {
            Box(
                Modifier.size(26.dp).clip(CircleShape).background(accent.copy(alpha = controlOpacity / 100f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(DshIcons.ArrowUp, null, tint = onSend, modifier = Modifier.size(15.dp))
            }
            Text("$surfaceOpacity%", color = textColor, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
        }
        Column(
            Modifier.weight(1f).fillMaxHeight().background(rightColor),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterVertically),
        ) {
            Icon(DshIcons.PanelRight, null, tint = textColor, modifier = Modifier.size(18.dp))
            Text("$rightPanelOpacity%", color = textColor, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
internal fun NativeThemePanel(
    info: PageAppearance?,
    busy: Boolean,
    tr: (String) -> String,
    pick: () -> Unit,
    sync: () -> Unit,
    edit: (String) -> Unit,
) {
    val palette = LocalDshPalette.current
    var confirmingReset by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        DshSectionHeader(
            icon = DshIcons.Refresh,
            title = tr("对话页外观同步"),
            subtitle = tr("仅设置应用内对话外观，不影响外部浏览器。"),
            chip = info?.let { tr(if (it.synced) "已同步" else "未同步") },
            chipTone = if (info?.synced == true) DshChipTone.SUCCESS else DshChipTone.NEUTRAL,
        )
        HarnessThemePreviewCard(
            accent = palette.accent,
            background = palette.bg,
            surface = palette.surface,
            syncBackground = info?.syncBackground == true,
            controlOpacity = palette.appearance.controlOpacity,
        )
        if (info == null) {
            Text(tr(if (busy) "正在读取外观设置" else "外观设置暂不可用"), color = palette.cardMuted, fontSize = 13.sp)
        } else {
            DshPrimaryButton(tr("手动同步启动器配色"), enabled = !busy, glow = false, onClick = sync)
            val kind = when (info.backgroundKind) {
                "image" -> tr("图片")
                "video" -> tr("视频")
                else -> tr("无")
            }
            DshStatusRow(tr("背景类型"), kind)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DshSecondaryButton(tr("选择图片或视频"), enabled = !busy, fullWidth = false, modifier = Modifier.weight(1f), onClick = pick)
                DshSecondaryButton(tr("清除背景"), enabled = !busy && info.backgroundKind != null, fullWidth = false, modifier = Modifier.weight(1f), onClick = { edit("remove") })
            }
            DshToggleRow(
                title = tr("启用背景"),
                subtitle = tr("启用后视频会自动播放；开关不会因选择素材而自动改变。"),
                checked = info.syncBackground,
                enabled = !busy,
                onCheckedChange = { on -> edit(if (on) "enable" else "disable") },
            )
            Text(tr("关闭不撤销长期读取权限；清除背景会撤销该权限。"), color = palette.cardMuted, fontSize = 12.sp)
            DshDangerQuietButton(tr("取消主题同步"), enabled = !busy, fullWidth = true, onClick = { confirmingReset = true })
        }
    }

    if (confirmingReset) {
        AlertDialog(
            onDismissRequest = { confirmingReset = false },
            title = { Text(tr("确认取消主题同步？"), fontWeight = FontWeight.Bold) },
            text = { Text(tr("将同时清除背景引用和授权，且无法撤销。")) },
            confirmButton = {
                TextButton(onClick = { confirmingReset = false; edit("reset") }, enabled = !busy) {
                    Text(tr("确认取消"), color = palette.red)
                }
            },
            dismissButton = { TextButton(onClick = { confirmingReset = false }) { Text(tr("保留")) } },
        )
    }
}
