@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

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

@Composable
internal fun NativeCatalogPanel(
    choice: CatalogChoice,
    result: CatalogSnapshot?,
    busy: Boolean,
    tr: (String) -> String,
    onSelectDefault: (CatalogChoice, String) -> Unit,
) {
    val palette = LocalDshPalette.current
    val hit = result?.takeIf { it.choice == choice } ?: return
    var expanded by remember(hit) { mutableStateOf(false) }

    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(10.dp),
        color = if (hit.ok) palette.greenSoft else palette.redSoft,
        border = BorderStroke(1.dp, if (hit.ok) palette.greenLine else palette.redLine),
    ) {
        Text(
            "${tr(if (hit.ok) "测试成功" else "测试失败")} · ${tr("耗时：")}${hit.millis} ${tr("毫秒")}",
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
            color = if (hit.ok) palette.green else palette.redText,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Medium,
        )
    }

    val models = hit.takeIf { it.ok }?.models.orEmpty().filter { it.isNotBlank() }
    if (hit.ok && hit.models != null) {
        if (models.isEmpty()) {
            Text(tr("暂无可用模型"), color = palette.cardMuted, fontSize = 12.sp)
        } else {
            val shown = if (expanded) models else models.take(1)
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                shown.forEach { model ->
                    Surface(
                        onClick = { if (choice.canSelect && !busy) onSelectDefault(choice, model) },
                        shape = RoundedCornerShape(999.dp),
                        color = palette.surface,
                        border = BorderStroke(1.dp, palette.line),
                    ) {
                        Row(
                            Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(model, color = palette.cardInk, fontSize = 12.5.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
            if (models.size > 1) {
                DshSecondaryButton(
                    text = if (expanded) tr("收起") else tr("显示全部 {0} 个").replace("{0}", models.size.toString()),
                    onClick = { expanded = !expanded },
                    compact = true,
                )
            }
        }
    }
}
