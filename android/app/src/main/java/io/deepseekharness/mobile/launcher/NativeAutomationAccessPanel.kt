package io.deepseekharness.mobile.launcher

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.deepseekharness.mobile.accessibility.AccessibilityPasswordPolicy

// 待确认操作锁定状态快照，避免旧授权
private data class PendingAccess(val snapshot: TargetAccess, val op: String, val pkg: String? = null)

// 复用宿主策略并限制长度
private fun accessPkgOk(p: String) =
    p.isNotEmpty() && p.length <= 160 && io.deepseekharness.mobile.accessibility.AccessibilityAutomationPolicy.validPackage(p)

private fun accessOpLabel(op: String, locked: Boolean, tr: (String) -> String) = tr(
    when (op) {
        "add" -> "添加应用"
        "remove" -> "移出白名单"
        "enforce" -> "开启白名单"
        "allowAll" -> "关闭白名单"
        "set" -> if (locked) "更换验证密码" else "设置验证密码"
        else -> "清除验证密码"
    },
)

@Composable
internal fun NativeAutomationAccessPanel(
    state: TargetAccess?,
    busy: Boolean,
    tr: (String) -> String,
    refresh: () -> Unit,
    submit: (TargetAccess, String, String?, String?, String?) -> Unit,
) {
    val palette = LocalDshPalette.current
    var pending by remember { mutableStateOf<PendingAccess?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }
    var input by remember { mutableStateOf("") }
    var page by remember { mutableIntStateOf(0) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_PAUSE) pending = null }
        owner.lifecycle.addObserver(obs)
        onDispose { owner.lifecycle.removeObserver(obs) }
    }
    // 状态或忙碌变化、退后台即失效，不保留旧弹窗
    SideEffect { if (pending != null && (busy || pending?.snapshot != state)) pending = null }

    fun ask(op: String, pkg: String? = null) {
        if (!busy) state?.let { pending = PendingAccess(it, op, pkg) }
    }
    fun tryAdd() {
        val s = state ?: return
        val p = input.trim()
        notice = when {
            !accessPkgOk(p) -> "包名无效"
            p in s.fixed -> "固定应用不可修改"
            p in s.packages -> "应用已在列表中"
            else -> null
        }
        if (notice == null) ask("add", p)
    }
    fun confirm(d: PendingAccess, old: String?, fresh: String?) {
        val s = d.snapshot
        val p = d.pkg
        val pkgOp = d.op == "add" || d.op == "remove"
        val bad = busy || state != s || (pkgOp && (p == null || !accessPkgOk(p))) ||
            (d.op == "add" && p != null && (p in s.fixed || p in s.packages)) ||
            (d.op == "remove" && p != null && (p in s.fixed || p !in s.packages)) ||
            (s.protectedByPassword && old.isNullOrEmpty()) ||
            (d.op == "set" && (fresh == null || fresh.length !in 6..64)) ||
            (d.op == "clear" && !s.protectedByPassword)
        pending = null
        if (bad) return
        if (d.op == "add") input = ""
        submit(s, d.op, if (pkgOp) p else null, if (s.protectedByPassword) old else null, if (d.op == "set") fresh else null)
    }

    val shown = pending?.takeIf { !busy && state != null && it.snapshot == state }
    if (shown != null) {
        key(shown) {
            AccessConfirmDialog(shown, tr, { pending = null }) { old, fresh -> confirm(shown, old, fresh) }
        }
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val s = state
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) {
                DshSectionHeader(
                    icon = DshIcons.Shield,
                    title = tr("无障碍自动化授权"),
                    subtitle = tr(if (s?.enforced != false) "仅已授权应用可用无障碍自动化" else "已关闭白名单，更多普通应用可用"),
                    chip = s?.let { "${it.packages.size} ${tr("个应用")}" },
                    chipTone = if (s?.enforced == true) DshChipTone.SUCCESS else DshChipTone.AMBER,
                )
            }
            DshIconButton(
                icon = DshIcons.Refresh,
                contentDescription = tr("刷新"),
                enabled = !busy,
                onClick = refresh,
            )
        }

        if (s == null) {
            Text(tr(if (busy) "加载中…" else "操作失败，请重试"), color = palette.cardMuted, fontSize = 13.sp)
        } else {
            DshToggleRow(
                title = tr("白名单总开关"),
                subtitle = tr(if (s.enforced) "仅已授权应用可用无障碍自动化" else "已关闭白名单，更多普通应用可用"),
                checked = s.enforced,
                enabled = !busy,
                onCheckedChange = { on -> if (on != s.enforced) ask(if (on) "enforce" else "allowAll") },
            )

            DshSearchBar(
                value = query,
                onValueChange = { if (it.length <= 160) { query = it; page = 0 } },
                placeholder = tr("搜索包名"),
                leadingSearchIcon = true,
            )

            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                DshTextField(
                    value = input,
                    onValueChange = { if (it.length <= 160 && it.none(Char::isISOControl)) { input = it; notice = null } },
                    label = tr("添加包名"),
                    placeholder = "com.example.app",
                    enabled = !busy,
                    modifier = Modifier.weight(1f),
                )
                DshPrimaryButton(
                    text = tr("添加"),
                    icon = DshIcons.Plus,
                    enabled = !busy && input.isNotBlank(),
                    compact = false,
                    fullWidth = false,
                    glow = false,
                    onClick = ::tryAdd,
                )
            }

            notice?.let { DshInlineAlert(tr("包名校验"), tr(it), isDanger = true) }

            val filtered = s.packages.filter { it.contains(query, ignoreCase = true) }
            val pages = maxOf(1, (filtered.size + 5) / 6)
            val cur = page.coerceIn(0, pages - 1)
            LaunchedEffect(pages) { if (page >= pages) page = pages - 1 }

            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("${tr("已授权应用")} (${filtered.size})", color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                if (pages > 1) {
                    Text("${cur + 1} / $pages", color = palette.cardMuted, fontSize = 12.sp)
                }
            }

            val rows = filtered.drop(cur * 6).take(6)
            if (rows.isEmpty()) {
                Text(tr("无匹配应用"), color = palette.cardMuted, fontSize = 13.sp)
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    rows.forEach { pkg ->
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                            color = palette.surfaceSunken.copy(alpha = palette.controlAlpha),
                            border = BorderStroke(1.dp, palette.line),
                        ) {
                            Row(
                                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 9.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(
                                    pkg,
                                    color = palette.cardInk,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                if (pkg in s.fixed) {
                                    DshStatusChip(tr("固定"), DshChipTone.ACCENT)
                                } else {
                                    DshDangerQuietButton(
                                        text = tr("删除"),
                                        enabled = !busy,
                                        compact = true,
                                        onClick = { ask("remove", pkg) },
                                    )
                                }
                            }
                        }
                    }
                }
            }
            if (pages > 1) {
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    DshSecondaryButton(tr("上一页"), enabled = cur > 0, compact = true, onClick = { if (cur > 0) page = cur - 1 })
                    DshSecondaryButton(tr("下一页"), enabled = cur < pages - 1, compact = true, onClick = { if (cur < pages - 1) page = cur + 1 })
                }
            }

            HorizontalDivider(color = palette.line)

            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(tr("验证密码"), color = palette.cardInk, fontWeight = FontWeight.Bold, fontSize = 13.5.sp)
                    Text(
                        tr(if (s.protectedByPassword) "已启用密码保护，变更白名单前需校验" else "尚未设置验证密码"),
                        color = palette.cardMuted,
                        fontSize = 12.sp,
                    )
                }
                if (s.protectedByPassword) {
                    DshSecondaryButton(tr("更换密码"), enabled = !busy, compact = true, onClick = { ask("set") })
                    DshDangerQuietButton(tr("清除密码"), enabled = !busy, compact = true, onClick = { ask("clear") })
                } else {
                    DshPrimaryButton(tr("设置密码"), icon = DshIcons.Lock, enabled = !busy, compact = true, fullWidth = false, glow = false, onClick = { ask("set") })
                }
            }
        }
    }
}

// 弹窗内用 remember 保存密码，随弹窗销毁
@Composable
private fun AccessConfirmDialog(
    d: PendingAccess,
    tr: (String) -> String,
    onCancel: () -> Unit,
    onConfirm: (String?, String?) -> Unit,
) {
    val palette = LocalDshPalette.current
    val s = d.snapshot
    val needOld = s.protectedByPassword
    val isSet = d.op == "set"
    val off = d.op == "allowAll"
    var old by remember { mutableStateOf("") }
    var new1 by remember { mutableStateOf("") }
    var new2 by remember { mutableStateOf("") }
    var agree by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        properties = androidx.compose.ui.window.DialogProperties(securePolicy = androidx.compose.ui.window.SecureFlagPolicy.SecureOn),
        onDismissRequest = onCancel,
        containerColor = palette.surface,
        titleContentColor = palette.ink,
        textContentColor = palette.muted,
        title = { Text(accessOpLabel(d.op, needOld, tr), fontWeight = FontWeight.Bold) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                d.pkg?.let { DshStatusChip(it, DshChipTone.ACCENT) }
                if (off) {
                    DshInlineAlert(tr("注意风险"), tr("关闭后，未在授权列表中的普通应用也可使用无障碍自动化。"))
                    DshToggleRow(
                        title = tr("我已知晓影响并确认关闭"),
                        checked = agree,
                        showDivider = false,
                        onCheckedChange = { agree = it },
                    )
                }
                if (needOld) AccessPasswordField(old, { old = it; err = null }, "当前密码", tr)
                if (isSet) {
                    AccessPasswordField(new1, { new1 = it; err = null }, "新密码", tr)
                    AccessPasswordField(new2, { new2 = it; err = null }, "确认新密码", tr)
                    Text(tr("密码需为 6 至 64 位，首尾不得含空格"), color = palette.cardMuted, fontSize = 11.5.sp)
                }
                err?.let { DshInlineAlert(tr("校验未通过"), tr(it), isDanger = true) }
            }
        },
        confirmButton = {
            DshPrimaryButton(
                text = tr("确认"),
                enabled = !off || agree,
                compact = true,
                fullWidth = false,
                glow = false,
                onClick = {
                    val e = when {
                        needOld && old.isEmpty() -> "请输入当前密码"
                        isSet && !AccessibilityPasswordPolicy.validPassword(new1) -> "密码需为 6 至 64 位，首尾不得含空格"
                        isSet && new1 != new2 -> "两次密码不一致"
                        else -> null
                    }
                    if (e != null) err = e else onConfirm(if (needOld) old else null, if (isSet) new1 else null)
                },
            )
        },
        dismissButton = {
            DshSecondaryButton(tr("取消"), compact = true, onClick = onCancel)
        },
    )
}

@Composable
private fun AccessPasswordField(value: String, onChange: (String) -> Unit, label: String, tr: (String) -> String) {
    DshTextField(
        value = value,
        onValueChange = { if (it.length <= AccessibilityPasswordPolicy.MAX_LENGTH) onChange(it) },
        label = tr(label),
        singleLine = true,
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
    )
}
