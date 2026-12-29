package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.deepseekharness.mobile.accessibility.AccessibilityPasswordPolicy
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
// 待确认操作锁定状态快照，避免旧授权
private data class PendingAccess(val snapshot: TargetAccess, val op: String, val pkg: String? = null)

// 复用宿主策略并限制长度
private fun accessPkgOk(p: String) = p.isNotEmpty() && p.length <= 160 && io.deepseekharness.mobile.accessibility.AccessibilityAutomationPolicy.validPackage(p)

private fun accessOpLabel(op: String, locked: Boolean, tr: (String) -> String) = tr(when (op) {
    "add" -> "添加应用"; "remove" -> "移出白名单"; "enforce" -> "开启白名单"
    "allowAll" -> "关闭白名单"; "set" -> if (locked) "更换验证密码" else "设置验证密码"; else -> "清除验证密码"
})

@Composable
internal fun NativeAutomationAccessPanel(state: TargetAccess?, busy: Boolean, tr: (String) -> String, refresh: () -> Unit,
    submit: (TargetAccess, String, String?, String?, String?) -> Unit) {
    var pending by remember { mutableStateOf<PendingAccess?>(null) }; var notice by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }; var input by remember { mutableStateOf("") }; var page by remember { mutableStateOf(0) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_PAUSE) pending = null }
        owner.lifecycle.addObserver(obs); onDispose { owner.lifecycle.removeObserver(obs) }
    }
    // 状态或忙碌变化、退后台即失效，不保留旧弹窗
    SideEffect { if (pending != null && (busy || pending?.snapshot != state)) pending = null }
    fun ask(op: String, pkg: String? = null) { if (!busy) state?.let { pending = PendingAccess(it, op, pkg) } }
    fun tryAdd() {
        val s = state ?: return; val p = input.trim()
        notice = when {
            !accessPkgOk(p) -> "包名无效"; p in s.fixed -> "固定应用不可修改"
            p in s.packages -> "应用已在列表中"; else -> null
        }
        if (notice == null) ask("add", p)
    }
    fun confirm(d: PendingAccess, old: String?, fresh: String?) {
        val s = d.snapshot; val p = d.pkg; val pkgOp = d.op == "add" || d.op == "remove"
        val bad = busy || state != s || (pkgOp && (p == null || !accessPkgOk(p))) ||
            (d.op == "add" && p != null && (p in s.fixed || p in s.packages)) ||
            (d.op == "remove" && p != null && (p in s.fixed || p !in s.packages)) ||
            (s.protectedByPassword && old.isNullOrEmpty()) || (d.op == "set" && (fresh == null || fresh.length !in 6..64)) ||
            (d.op == "clear" && !s.protectedByPassword)
        pending = null
        if (bad) return
        if (d.op == "add") input = ""
        submit(s, d.op, if (pkgOp) p else null, if (s.protectedByPassword) old else null, if (d.op == "set") fresh else null)
    }
    val shown = pending?.takeIf { !busy && state != null && it.snapshot == state }
    if (shown != null) key(shown) { AccessConfirmDialog(shown, tr, { pending = null }) { old, fresh -> confirm(shown, old, fresh) } }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) { Text(tr("无障碍自动化授权"), Modifier.weight(1f)); TextButton(refresh, enabled = !busy) { Text(tr("刷新")) } }
        val s = state
        if (s == null) Text(tr(if (busy) "加载中…" else "操作失败，请重试")) else {
            Row(verticalAlignment = Alignment.CenterVertically) { Text(tr("白名单总开关"), Modifier.weight(1f)); Switch(s.enforced, { on -> if (on != s.enforced) ask(if (on) "enforce" else "allowAll") }, enabled = !busy) }
            Text(tr(if (s.enforced) "仅已授权应用可用无障碍自动化" else "已关闭白名单，更多普通应用可用"))
            OutlinedTextField(query, { if (it.length <= 160) { query = it; page = 0 } }, modifier = Modifier.fillMaxWidth(), label = { Text(tr("搜索包名")) }, singleLine = true, enabled = !busy)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(input, { if (it.length <= 160 && it.none(Char::isISOControl)) input = it }, modifier = Modifier.weight(1f), label = { Text(tr("添加包名")) }, singleLine = true, enabled = !busy)
                Button({ tryAdd() }, enabled = !busy) { Text(tr("添加")) }
            }
            notice?.let { Text(tr(it)) }
            val filtered = s.packages.filter { it.contains(query, ignoreCase = true) }; val pages = maxOf(1, (filtered.size + 4) / 5); val cur = page.coerceIn(0, pages - 1)
            LaunchedEffect(pages) { if (page >= pages) page = pages - 1 }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(tr("已授权应用"), Modifier.weight(1f)); Text(tr("页码") + " ${cur + 1}/${pages}")
                TextButton({ if (cur > 0) page = cur - 1 }, enabled = cur > 0) { Text(tr("上一页")) }; TextButton({ if (cur < pages - 1) page = cur + 1 }, enabled = cur < pages - 1) { Text(tr("下一页")) }
            }
            val rows = filtered.drop(cur * 5).take(5)
            if (rows.isEmpty()) Text(tr("无匹配应用"))
            rows.forEach { pkg ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(pkg, Modifier.weight(1f)); if (pkg in s.fixed) Text(tr("固定")) else TextButton({ ask("remove", pkg) }, enabled = !busy) { Text(tr("删除")) }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(tr("验证密码"), Modifier.weight(1f))
                if (s.protectedByPassword) { TextButton({ ask("set") }, enabled = !busy) { Text(tr("更换密码")) }; TextButton({ ask("clear") }, enabled = !busy) { Text(tr("清除密码")) } } else Button({ ask("set") }, enabled = !busy) { Text(tr("设置密码")) }
            }
        }
    }
}
// 弹窗内用 remember 保存密码，随弹窗销毁
@Composable
private fun AccessConfirmDialog(d: PendingAccess, tr: (String) -> String, onCancel: () -> Unit, onConfirm: (String?, String?) -> Unit) {
    val s = d.snapshot; val needOld = s.protectedByPassword; val isSet = d.op == "set"; val off = d.op == "allowAll"
    var old by remember { mutableStateOf("") }; var new1 by remember { mutableStateOf("") }; var new2 by remember { mutableStateOf("") }
    var agree by remember { mutableStateOf(false) }; var err by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        properties = androidx.compose.ui.window.DialogProperties(securePolicy = androidx.compose.ui.window.SecureFlagPolicy.SecureOn),
        onDismissRequest = onCancel,
        title = { Text(accessOpLabel(d.op, needOld, tr)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                d.pkg?.let { Text(tr("包名") + " " + it) }
                if (off) {
                    Text(tr("关闭后，未在授权列表中的普通应用也可使用无障碍自动化。"))
                    Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(agree, { agree = it }); Text(tr("我已知晓影响并确认关闭")) }
                }
                if (needOld) AccessPasswordField(old, { old = it; err = null }, "当前密码", tr)
                if (isSet) {
                    AccessPasswordField(new1, { new1 = it; err = null }, "新密码", tr); AccessPasswordField(new2, { new2 = it; err = null }, "确认新密码", tr)
                    Text(tr("密码需为 6 至 64 位，首尾不得含空格"))
                }
                err?.let { Text(tr(it)) }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val e = when {
                    needOld && old.isEmpty() -> "请输入当前密码"
                    isSet && !AccessibilityPasswordPolicy.validPassword(new1) -> "密码需为 6 至 64 位，首尾不得含空格"
                    isSet && new1 != new2 -> "两次密码不一致"
                    else -> null
                }
                if (e != null) err = e else onConfirm(if (needOld) old else null, if (isSet) new1 else null)
            }, enabled = !off || agree) { Text(tr("确认")) }
        },
        dismissButton = { TextButton(onCancel) { Text(tr("取消")) } },
    )
}
@Composable private fun AccessPasswordField(value: String, onChange: (String) -> Unit, label: String, tr: (String) -> String) {
    OutlinedTextField(value, { if (it.length <= AccessibilityPasswordPolicy.MAX_LENGTH) onChange(it) }, modifier = Modifier.fillMaxWidth(), label = { Text(tr(label)) }, singleLine = true,
        visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
}
