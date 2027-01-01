package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** 免责声明文案，字段全部由调用方传入。 */
internal data class DisclaimerText(
    val title: String,
    val introduction: String,
    val points: List<String>,
    val version: String,
    val confirm: String,
    val accept: String,
    val decline: String,
    val close: String,
)

/** 原生 Compose 免责声明页：Porcelain 弹窗视觉，保留单一纵向滚动区域与全部既有 testTag/语义断言。 */
@Composable
internal fun NativeDisclaimerView(
    text: DisclaimerText,
    onAccept: (() -> Unit)?,
    onExit: () -> Unit,
) {
    // 只随文案重置且不持久化，重建后默认未勾选。
    var checked by remember(text) { mutableStateOf(false) }
    val palette = LocalDshPalette.current
    val cs = MaterialTheme.colorScheme
    Box(
        Modifier.fillMaxSize().background(if (palette.appearance.hasBackground) Color.Transparent else cs.background),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 560.dp)
                .fillMaxWidth()
                .testTag("disclaimer-scroll")
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp, vertical = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                Modifier
                    .size(44.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(palette.surfaceMuted),
                contentAlignment = Alignment.Center,
            ) {
                Icon(DshIcons.Document, null, tint = palette.accent, modifier = Modifier.size(22.dp))
            }
            Text(
                text.title,
                Modifier.semantics { heading() },
                color = cs.onBackground,
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold,
            )
            if (text.introduction.isNotBlank()) {
                Text(text.introduction, color = cs.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium, lineHeight = 21.sp)
            }
            text.points.forEachIndexed { index, point ->
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Text(
                        "${index + 1}.",
                        Modifier
                            .background(cs.primaryContainer, RoundedCornerShape(8.dp))
                            .padding(horizontal = 8.dp, vertical = 3.dp)
                            .clearAndSetSemantics {},
                        color = cs.onPrimaryContainer,
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                    )
                    val formatted = remember(point, cs.onBackground, cs.onSurfaceVariant) {
                        val match = Regex("^([^:：]{2,48})([:：]\\s*)(.*)$").find(point)
                        if (match == null) buildAnnotatedString { append(point) }
                        else buildAnnotatedString {
                            withStyle(SpanStyle(fontWeight = FontWeight.SemiBold, color = cs.onBackground)) {
                                append(match.groupValues[1])
                                append(match.groupValues[2])
                            }
                            append(match.groupValues[3])
                        }
                    }
                    Text(formatted, Modifier.weight(1f), color = cs.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium, lineHeight = 21.sp)
                }
            }
            if (text.version.isNotBlank()) {
                Text(
                    text.version,
                    color = cs.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                    fontFamily = FontFamily.Monospace,
                )
            }
            HorizontalDivider(color = cs.outlineVariant)
            if (onAccept == null) {
                Button(
                    onClick = onExit,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp).testTag("disclaimer-exit"),
                    shape = RoundedCornerShape(12.dp),
                ) { Text(text.close, fontWeight = FontWeight.SemiBold) }
            } else {
                // 整行是唯一可点击语义节点；Checkbox 不单独接收点击。
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .testTag("disclaimer-confirm")
                        .toggleable(checked, role = Role.Checkbox) { checked = it }
                        .heightIn(min = 48.dp)
                        .padding(vertical = 4.dp, horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Checkbox(checked = checked, onCheckedChange = null)
                    Text(text.confirm, Modifier.weight(1f), color = cs.onBackground, style = MaterialTheme.typography.bodyMedium)
                }
                Button(
                    onClick = { if (checked) onAccept() },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp).testTag("disclaimer-accept"),
                    enabled = checked,
                    shape = RoundedCornerShape(12.dp),
                ) { Text(text.accept, fontWeight = FontWeight.SemiBold) }
                OutlinedButton(
                    onClick = onExit,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("disclaimer-exit"),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, palette.accentLine),
                ) { Text(text.decline, fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}
