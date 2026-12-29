package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private data class PendingEnable(val key: String, val snapshot: DevicePolicyState)

@Composable
internal fun NativeDevicePolicyPanel(
    state: DevicePolicyState?,
    busy: Boolean,
    tr: (String) -> String,
    change: (String, Boolean, DevicePolicyState) -> Unit,
    refresh: () -> Unit,
    onPowerAction: (String) -> Unit = {},
) {
    val palette = LocalDshPalette.current
    var pending by remember { mutableStateOf<PendingEnable?>(null) }
    var expanded by remember { mutableStateOf(false) }
    val s = state

    LaunchedEffect(s, busy) { if (busy || pending?.snapshot != s) pending = null }
    val owner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_PAUSE) pending = null
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    val request: (String, Boolean) -> Unit = { key, on ->
        if (!busy && s != null) if (on) pending = PendingEnable(key, s) else change(key, false, s)
    }
    fun titleOf(key: String, snap: DevicePolicyState) = when (key) {
        "root" -> tr("根通道读写")
        "maximum" -> tr("根通道最大档")
        "highRisk" -> tr("AI 高危操作控制")
        else -> snap.categories.firstOrNull { it.key == key }?.let { tr(it.title) } ?: key
    }
    fun impactOf(key: String): String = when (key) {
        "root" -> tr("开启后，AI 可通过根通道读写设备内容。根通道依赖设备管理器授予的根权限，本页不代为授权，也不代表系统已授权。")
        "maximum" -> tr("开启后，常规运维与动态脚本可免除常规询问；高危与极危操作仍需在应用内确认。该档位依赖根通道与管理器授权。")
        "highRisk" -> tr("开启后会恢复已选的 Shizuku、副屏和宿主权限。符合授权的操作可能直接执行，请逐项核对。")
        else -> tr("授权后，助手可在该范围内执行操作，可能不再逐次询问。请确认确实需要此权限。")
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DshSectionHeader(
            icon = DshIcons.ShieldAlert,
            title = tr("设备权限"),
            subtitle = tr("本页管理应用授权，不代替系统授权。点刷新会探测根通道及隔离能力。"),
            chip = s?.availability,
            chipTone = if (s?.degraded?.isNotEmpty() == true) DshChipTone.AMBER else DshChipTone.NEUTRAL,
        )
        DshSecondaryButton(tr("刷新并探测可用性"), icon = DshIcons.Refresh, enabled = !busy, fullWidth = true, onClick = refresh)

        if (s == null) {
            Text(tr("暂无设备策略状态，请刷新探测。"), color = palette.cardMuted, fontSize = 13.sp)
        } else {
            if (s.degraded.isNotEmpty()) {
                DshInlineAlert(
                    title = tr("当前处于降级状态"),
                    message = s.degraded.joinToString("、"),
                )
            }
            DshToggleRow(
                title = tr("根通道读写"),
                subtitle = tr("根通道依赖管理器授权；本页不代替系统授权。"),
                checked = s.root,
                enabled = !busy,
                onCheckedChange = { on -> request("root", on) },
            )
            DshToggleRow(
                title = tr("根通道最大档"),
                subtitle = if (!s.root) tr("最大档仅在根通道开启后可设置。")
                else tr("允许常规运维与动态脚本免除常规询问，高危与极危操作仍需应用内确认。"),
                checked = s.maximum,
                enabled = !busy && s.root,
                onCheckedChange = { on -> request("maximum", on) },
            )
            if (s.root) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    DshDangerQuietButton(tr("重启设备"), icon = DshIcons.Power, enabled = !busy, modifier = Modifier.weight(1f), onClick = { onPowerAction("reboot") })
                    DshDangerQuietButton(tr("关机"), icon = DshIcons.Power, enabled = !busy, modifier = Modifier.weight(1f), onClick = { onPowerAction("powerOff") })
                }
                Text(tr("快捷电源操作仅由用户手动触发，需通过系统锁屏或生物识别确认，不会交给 AI。"), color = palette.cardMuted, fontSize = 12.sp)
            }
            DshToggleRow(
                title = tr("AI 高危操作控制"),
                subtitle = tr("Shizuku、副屏和宿主高危能力的分级总开关。"),
                checked = s.highRisk,
                enabled = !busy,
                onCheckedChange = { on -> request("highRisk", on) },
            )
            DshSecondaryButton(
                text = tr(if (expanded) "收起细项" else "展开细项"),
                enabled = !busy,
                compact = true,
                onClick = { expanded = !expanded },
            )
            if (expanded) {
                if (!s.highRisk) Text(tr("仅总开关开启后可设置细项。"), color = palette.cardMuted, fontSize = 12.sp)
                if (s.categories.isEmpty()) Text(tr("暂无细项。"), color = palette.cardMuted, fontSize = 12.sp)
                s.categories.forEach { c ->
                    DshToggleRow(
                        title = tr(c.title),
                        checked = c.allowed,
                        enabled = !busy && s.highRisk,
                        onCheckedChange = { on -> request(c.key, on) },
                    )
                }
            }
        }
    }

    val p = pending
    if (p != null && s != null) {
        val stale = p.snapshot != s
        var confirmed by remember(p) { mutableStateOf(false) }
        val enabledItems = p.snapshot.categories.filter { it.allowed }
        AlertDialog(
            onDismissRequest = { if (!busy) pending = null },
            title = { Text(titleOf(p.key, p.snapshot), fontWeight = FontWeight.Bold) },
            text = {
                Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(impactOf(p.key))
                    if (p.key == "root" && s.maximum) {
                        Text(tr("当前保存的是最大档，启用时将恢复生效。"), color = palette.red)
                        Text(impactOf("maximum"))
                    }
                    if (p.key == "highRisk") {
                        if (enabledItems.isEmpty()) Text(tr("当前没有已开启的细项。"))
                        else {
                            Text(tr("当前已开启的细项："))
                            enabledItems.forEach { Text("· " + tr(it.title)) }
                        }
                        Text(tr("开启总开关后，上述已开启的细项将恢复生效。"))
                    }
                    if (stale) Text(tr("状态已变化，请重新打开确认。"), color = palette.red)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(confirmed, { confirmed = it }, enabled = !busy && !stale)
                        Text(tr("我已了解该能力及具体影响"), fontSize = 12.5.sp)
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = confirmed && !busy && !stale,
                    onClick = { change(p.key, true, p.snapshot); pending = null },
                ) { Text(tr("确认开启")) }
            },
            dismissButton = { TextButton(onClick = { pending = null }) { Text(tr("取消")) } },
        )
    }
}
