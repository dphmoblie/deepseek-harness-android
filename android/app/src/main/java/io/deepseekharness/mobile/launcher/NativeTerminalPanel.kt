package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun NativeTerminalPanel(
    active: Boolean, kind: String?, output: String, exitCode: Int?, fontSize: Int,
    busy: Boolean, installed: Boolean, tr: (String) -> String,
    open: (String) -> Unit, send: (String) -> Unit, close: () -> Unit, clear: () -> Unit,
) {
    val hasSession = active && !kind.isNullOrBlank()
    val canSend = hasSession && !busy
    var input by remember(hasSession) { mutableStateOf("") }
    var askClose by remember(hasSession) { mutableStateOf(false) }
    val scroll = rememberScrollState()
    var follow by remember { mutableStateOf(true) }
    var lastScroll by remember { mutableStateOf(0) }
    // 仅原样发送用户输入并追加回车，不构造预置命令。
    val submit = {
        if (canSend) {
            send(input + "\n")
            input = ""
        }
    }
    // 仅在底部时跟随新输出，用户上滚后停止自动拉回。
    LaunchedEffect(scroll.value) {
        if (scroll.maxValue == 0 || scroll.value >= scroll.maxValue) follow = true
        else if (scroll.value < lastScroll) follow = false
        lastScroll = scroll.value
    }
    LaunchedEffect(scroll.maxValue, follow) {
        if (follow) scroll.scrollTo(scroll.maxValue)
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(tr("这是简易控制台，不是全屏终端模拟器。请勿输入密码。"))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = { open("ubuntu") },
                enabled = installed && !busy && !hasSession,
                modifier = Modifier.weight(1f),
            ) { Text(tr("Ubuntu 终端")) }
            Button(
                onClick = { open("device") },
                enabled = !busy && !hasSession,
                modifier = Modifier.weight(1f),
            ) { Text(tr("设备 Shell")) }
        }
        if (!installed) Text(tr("Ubuntu 运行时尚未安装。"), color = MaterialTheme.colorScheme.error)
        if (busy) Text(tr("处理中…"), style = MaterialTheme.typography.bodySmall)
        if (hasSession) {
            val title = when (kind) {
                "ubuntu" -> tr("Ubuntu 终端")
                "device" -> tr("设备 Shell")
                else -> tr("当前会话")
            }
            Text(tr("当前会话：") + title, style = MaterialTheme.typography.titleSmall)
        }
        if (exitCode != null) Text(tr("退出码：") + exitCode)
        Surface(
            modifier = Modifier.fillMaxWidth().height(260.dp),
            shape = MaterialTheme.shapes.small,
            color = MaterialTheme.colorScheme.surfaceVariant,
        ) {
            Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(8.dp)) {
                SelectionContainer {
                    Text(
                        text = output.ifEmpty { tr("暂无输出") },
                        fontFamily = FontFamily.Monospace,
                        fontSize = fontSize.sp,
                    )
                }
            }
        }
        OutlinedTextField(
            value = input,
            onValueChange = { next -> if (isSingleLineInput(next)) input = next },
            modifier = Modifier.fillMaxWidth(),
            enabled = canSend,
            singleLine = true,
            label = { Text(tr("输入（仅暂存，不保存）")) },
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton(onClick = { send("\u0003") }, enabled = canSend, modifier = Modifier.weight(1f)) { Text(tr("Ctrl+C 中断")) }
            TextButton(onClick = { send("\t") }, enabled = canSend, modifier = Modifier.weight(1f)) { Text(tr("Tab 补全")) }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton(onClick = { send("\u001b[A") }, enabled = canSend, modifier = Modifier.weight(1f)) { Text(tr("上键")) }
            TextButton(onClick = { send("\u001b[B") }, enabled = canSend, modifier = Modifier.weight(1f)) { Text(tr("下键")) }
        }
        Button(onClick = submit, enabled = canSend, modifier = Modifier.fillMaxWidth()) { Text(tr("发送")) }
        if (hasSession) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = clear, enabled = !busy, modifier = Modifier.weight(1f)) { Text(tr("清屏")) }
                OutlinedButton(onClick = { askClose = true }, enabled = !busy, modifier = Modifier.weight(1f)) { Text(tr("关闭")) }
            }
        }
        if (askClose) {
            AlertDialog(
                onDismissRequest = { askClose = false },
                title = { Text(tr("关闭会话？")) },
                text = { Text(tr("将结束当前终端会话。")) },
                confirmButton = {
                    TextButton(onClick = { askClose = false; close(); input = "" }) { Text(tr("确认关闭")) }
                },
                dismissButton = { TextButton(onClick = { askClose = false }) { Text(tr("取消")) } },
            )
        }
    }
}
