package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
internal fun NativeCompanionPanel(
    status: PairingStatus?, busy: Boolean, tr: (String) -> String,
    scan: () -> Unit, submit: (String, String?) -> Unit,
) {
    var relayAddr by remember { mutableStateOf("") }
    var pendingRevoke by remember { mutableStateOf<PairedDevice?>(null) }
    val s = status
    val ready = s != null && !busy
    val modeName = { mode: String ->
        when (mode) {
            "lan" -> tr("局域网")
            "relay" -> tr("中继")
            else -> tr("未知")
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = scan, enabled = ready) { Text(tr("扫码配对")) }
            OutlinedButton(onClick = { submit("refresh", null) }, enabled = !busy) { Text(tr("刷新")) }
        }
        if (s == null) {
            Text(tr("未读取配对状态，请先刷新。"))
        } else {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(tr("保活"), modifier = Modifier.weight(1f))
                Switch(
                    checked = s.keepAlive,
                    onCheckedChange = { submit("keep", (!s.keepAlive).toString()) },
                    enabled = ready,
                )
            }
            Text(tr("配对后，协同保活会在本机服务运行时使用前台服务。"))
            Text(tr("当前模式：") + modeName(s.mode))
            OutlinedButton(onClick = { submit("lan", null) }, enabled = ready) { Text(tr("切换局域网")) }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = relayAddr,
                    onValueChange = { if (it.length <= 240 && it.none(Char::isISOControl)) relayAddr = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text(tr("中继地址（可留空）")) },
                    singleLine = true,
                    enabled = ready,
                )
                Button(
                    onClick = {
                        submit("relay", relayAddr.trim().takeIf { it.isNotEmpty() })
                        relayAddr = ""
                    },
                    enabled = ready,
                ) { Text(tr("选择中继")) }
            }
            if (s.peers.isEmpty()) {
                Text(tr("暂无已配对设备"))
            } else {
                s.peers.forEachIndexed { index, peer ->
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("${tr("电脑")} #${index + 1} · ${modeName(peer.mode)}")
                            Text("${if (peer.online) tr("在线") else tr("离线")} · ${tr("末四位标识")} ${peer.id.takeLast(4)}")
                        }
                        OutlinedButton(onClick = { pendingRevoke = peer }, enabled = ready) { Text(tr("解除配对")) }
                    }
                }
            }
        }
        pendingRevoke?.let { target ->
            AlertDialog(
                onDismissRequest = { pendingRevoke = null },
                title = { Text(tr("解除配对")) },
                text = { Text(tr("确认解除这台电脑的配对吗？") + " · " + target.id.takeLast(4)) },
                confirmButton = {
                    TextButton(
                        onClick = {
                            submit("revoke", target.id)
                            pendingRevoke = null
                        },
                        enabled = !busy && s?.peers?.any { it.id == target.id } == true,
                    ) { Text(tr("确认解除")) }
                },
                dismissButton = { TextButton(onClick = { pendingRevoke = null }) { Text(tr("取消")) } },
            )
        }
    }
}
