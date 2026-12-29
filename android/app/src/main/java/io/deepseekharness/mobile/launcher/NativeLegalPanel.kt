package io.deepseekharness.mobile.launcher

import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.deepseekharness.mobile.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun NativeLegalPanel(context: Context, tr: (String) -> String) {
    val palette = LocalDshPalette.current
    val assets = context.applicationContext.assets
    var selected by remember { mutableStateOf<String?>(null) }
    var available by remember(assets) { mutableStateOf(emptyList<String>()) }
    LaunchedEffect(assets) {
        available = withContext(Dispatchers.IO) {
            listOf("LICENSE", "THIRD_PARTY_NOTICES.md") + assets.list("legal/licenses").orEmpty()
                .filter { it.endsWith(".txt") && '/' !in it && ".." !in it }.sorted().map { "licenses/$it" }
        }
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        DshSectionHeader(
            icon = DshIcons.Document,
            title = "DeepSeek Harness",
            subtitle = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
        )
        Text(
            tr("本软件完全免费且开源（MIT 许可），官方下载渠道只有本项目的 GitHub Releases。"),
            color = palette.cardMuted,
            fontSize = 13.sp,
            lineHeight = 19.sp,
        )
        val current = selected
        if (current == null) {
            available.forEach { name ->
                DshSecondaryButton(name.substringAfterLast('/'), fullWidth = true, onClick = { selected = name })
            }
        } else {
            DshSecondaryButton(tr("返回"), icon = DshIcons.ArrowLeft, compact = true, onClick = { selected = null })
            androidx.activity.compose.BackHandler { selected = null }
            var contents by remember(current) { mutableStateOf<String?>(null) }
            LaunchedEffect(current) {
                contents = withContext(Dispatchers.IO) {
                    if (current !in available) return@withContext ""
                    try { assets.open("legal/$current").bufferedReader().use { it.readText() } }
                    catch (_: java.io.IOException) { "" }
                }
            }
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(10.dp),
                color = palette.surfaceSunken,
                border = BorderStroke(1.dp, palette.line),
            ) {
                SelectionContainer {
                    Text(
                        contents?.ifEmpty { tr("读取失败") } ?: tr("加载中"),
                        Modifier.padding(12.dp),
                        color = palette.cardInk,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.5.sp,
                        lineHeight = 17.sp,
                    )
                }
            }
        }
    }
}
