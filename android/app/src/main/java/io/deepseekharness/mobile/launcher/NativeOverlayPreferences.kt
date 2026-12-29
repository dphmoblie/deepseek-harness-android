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
import io.deepseekharness.mobile.overlay.OverlayBallPolicy.OverlayBallSize
import io.deepseekharness.mobile.overlay.OverlayBallPolicy.OverlayCompletionMode
import io.deepseekharness.mobile.overlay.OverlayBallPolicy.OverlayEdgeStyle

/** 悬浮球外观与完成提示偏好（Porcelain 样式）。 */
@Composable
internal fun NativeOverlayPreferences(
    edge: OverlayEdgeStyle,
    size: OverlayBallSize,
    mode: OverlayCompletionMode,
    busy: Boolean,
    tr: (String) -> String,
    save: (String, String) -> Unit,
) {
    val palette = LocalDshPalette.current
    var pendingAi by remember { mutableStateOf<OverlayCompletionMode?>(null) }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        HorizontalDivider(color = palette.lineFaint)
        Text(tr("悬浮球侧边样式"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
        DshSegmentedControl(
            options = OverlayEdgeStyle.entries.map { it to edgeLabel(it, tr) },
            selected = edge,
            enabled = !busy,
            onSelect = { save("edgeStyle", it.wireValue) },
        )
        Text(tr("悬浮球尺寸"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
        DshSegmentedControl(
            options = OverlayBallSize.entries.map { it to sizeLabel(it, tr) },
            selected = size,
            enabled = !busy,
            onSelect = { save("ballSize", it.wireValue) },
        )
        Text(tr("任务完成提示"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            OverlayCompletionMode.entries.forEach { item ->
                val active = mode == item
                Surface(
                    onClick = {
                        if (busy) return@Surface
                        if (item == OverlayCompletionMode.AI_REPLY) pendingAi = item
                        else save("completionMode", item.wireValue)
                    },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    color = if (active) palette.accentSoft else palette.surfaceSunken,
                    border = BorderStroke(1.dp, if (active) palette.accent else palette.line),
                ) {
                    Row(
                        Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(modeLabel(item, tr), color = if (active) palette.accent else palette.cardInk, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        if (active) Icon(DshIcons.Check, null, tint = palette.accent, modifier = Modifier.size(16.dp))
                    }
                }
            }
        }
    }
    pendingAi?.let { item ->
        AlertDialog(
            onDismissRequest = { pendingAi = null },
            title = { Text(tr("隐私提示"), fontWeight = FontWeight.Bold) },
            text = { Text(tr("任务完成后，AI 回复内容会直接显示在悬浮窗中，可能暴露隐私。请确认当前环境安全。")) },
            confirmButton = {
                TextButton(onClick = { save("completionMode", item.wireValue); pendingAi = null }, enabled = !busy) {
                    Text(tr("确认开启"))
                }
            },
            dismissButton = { TextButton(onClick = { pendingAi = null }) { Text(tr("取消")) } },
        )
    }
}

private fun edgeLabel(item: OverlayEdgeStyle, tr: (String) -> String) = when (item) {
    OverlayEdgeStyle.WHALE_PEEK -> tr("鲸鱼探头")
    OverlayEdgeStyle.EDGE_LINE -> tr("贴边细线")
    OverlayEdgeStyle.MINI_TAB -> tr("迷你标签")
    OverlayEdgeStyle.FULL_ORB -> tr("完整圆球")
}

private fun sizeLabel(item: OverlayBallSize, tr: (String) -> String) = when (item) {
    OverlayBallSize.COMPACT -> tr("紧凑")
    OverlayBallSize.STANDARD -> tr("标准")
    OverlayBallSize.LARGE -> tr("大号")
}

private fun modeLabel(item: OverlayCompletionMode, tr: (String) -> String) = when (item) {
    OverlayCompletionMode.WHALE_LINE -> tr("鲸鱼一句")
    OverlayCompletionMode.AI_REPLY -> tr("AI 回复")
    OverlayCompletionMode.SIMPLE -> tr("简洁提示")
    OverlayCompletionMode.OFF -> tr("关闭")
}
