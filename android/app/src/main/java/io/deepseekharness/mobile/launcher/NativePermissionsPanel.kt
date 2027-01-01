package io.deepseekharness.mobile.launcher

import android.Manifest
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import io.deepseekharness.mobile.APP_LIST_PERMISSION
import io.deepseekharness.mobile.AppListAccess
import io.deepseekharness.mobile.SystemAssistant
import io.deepseekharness.mobile.accessibility.DeepSeekAccessibilityService
import io.deepseekharness.mobile.runtime.TaskLiveNotificationCompat
import io.deepseekharness.mobile.runtime.TaskLivePromotionPolicy

private enum class PermId { NOTIFICATION, MEDIA, APPLICATIONS, SHIZUKU, OVERLAY, ALL_FILES, ACCESSIBILITY, INSTALL_SOURCE }
private enum class PermStatus { UNKNOWN, GRANTED, DENIED, UNAVAILABLE, FAILED }
private data class PermItem(val id: PermId, val title: String, val use: String, val risk: String, val denied: String)

private val PERMS = listOf(
    PermItem(PermId.NOTIFICATION, "通知权限", "显示 AI 任务状态和完成提醒，以及后台保持、悬浮球和副屏服务通知。", "任务和服务状态可能显示在锁屏上；通知不包含会话正文，这项权限不能读取其他应用的通知。", "后台服务仍可运行，但 AI 任务状态、完成提醒和服务通知可能不可见。"),
    PermItem(PermId.MEDIA, "照片和视频读取", "读取共享存储中已获授权的照片和视频，供文件管理和 Harness 工具使用。", "照片和视频可能包含隐私。用于对话或 AI 操作时，内容可能发送给你配置的模型供应商。", "共享媒体读取受限；仍可使用应用私有文件或系统文件选择器。"),
    PermItem(PermId.APPLICATIONS, "读取应用列表", "部分国产系统需要此权限，才能列出目标应用，供你选择副屏和自动化白名单。", "应用可看到已安装应用的名称和包名。完整应用清单不会自动上传。", "应用选择器可能只显示本应用；不支持此权限的系统无需授权。"),
    PermItem(PermId.SHIZUKU, "Shizuku 设备操作", "让设备 Shell 和 AI 通过 Shizuku 执行设备命令与文件操作。", "设备命令可能修改文件、应用和系统设置。能力取决于 Shizuku 的启动方式，请只运行你信任的命令。", "设备 Shell 和相关 AI 操作不可用；Ubuntu 终端与 Harness 不受影响。"),
    PermItem(PermId.OVERLAY, "显示在其他应用上层", "在其他应用上显示悬浮球和小型 AI 对话窗口。", "悬浮窗口可能遮挡其他应用内容。可随时关闭悬浮球或在系统设置中撤销权限。", "悬浮球和悬浮 AI 窗口不可用；主应用仍可使用。"),
    PermItem(PermId.ALL_FILES, "所有文件访问", "访问共享存储中的投递区、附件和你选定的工作区目录。", "可读写共享存储中的大量文件，错误操作可能删除或覆盖数据。交给 AI 处理的内容可能发送给模型供应商。", "共享工作区和投递区不可用；应用私有文件与 Ubuntu 环境仍可使用。"),
    PermItem(PermId.ACCESSIBILITY, "无障碍服务", "读取目标应用界面并执行点击、输入、滑动等辅助操作。", "屏幕可能包含隐私，AI 操作可能产生实际后果。用于 AI 分析的屏幕内容可能发送给模型供应商，请按需配置白名单。", "依赖无障碍的自动化不可用；其他功能不受影响。"),
    PermItem(PermId.INSTALL_SOURCE, "安装未知应用", "通过系统安装器安装你下载并确认的应用更新。", "安装软件会替换应用程序，仍需在系统安装器中确认。请核对更新来源。", "应用内更新安装不可用；可手动从官方发布页下载和安装。"),
)

private fun granted(ctx: Context, vararg perms: String) = perms.all { ctx.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

private fun accessibilityStatus(ctx: Context): PermStatus {
    val enabled = runCatching { Settings.Secure.getInt(ctx.contentResolver, Settings.Secure.ACCESSIBILITY_ENABLED, 0) }.getOrNull() ?: return PermStatus.UNKNOWN
    if (enabled == 0) return PermStatus.DENIED
    val raw = runCatching { Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) }.getOrNull() ?: return PermStatus.UNKNOWN
    val own = raw.split(':').any { ComponentName.unflattenFromString(it.trim()) == ComponentName(ctx, DeepSeekAccessibilityService::class.java) }
    return if (own) PermStatus.GRANTED else PermStatus.DENIED
}

private fun readStatus(ctx: Context, id: PermId): PermStatus = runCatching {
    when (id) {
        PermId.NOTIFICATION -> {
            val channelEnabled = ctx.getSystemService(NotificationManager::class.java)?.areNotificationsEnabled() == true
            if (Build.VERSION.SDK_INT >= 33) {
                if (granted(ctx, Manifest.permission.POST_NOTIFICATIONS) && channelEnabled) PermStatus.GRANTED else PermStatus.DENIED
            } else if (channelEnabled) PermStatus.GRANTED else PermStatus.DENIED
        }
        PermId.MEDIA -> if (Build.VERSION.SDK_INT >= 33) {
            if (granted(ctx, Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)) PermStatus.GRANTED else PermStatus.DENIED
        } else if (granted(ctx, Manifest.permission.READ_EXTERNAL_STORAGE)) PermStatus.GRANTED else PermStatus.DENIED
        PermId.APPLICATIONS -> when {
            !AppListAccess.supported(ctx) -> PermStatus.UNAVAILABLE
            AppListAccess.granted(ctx) -> PermStatus.GRANTED
            else -> PermStatus.DENIED
        }
        PermId.SHIZUKU -> if (runCatching { ctx.packageManager.getPackageInfo("moe.shizuku.privileged.api", 0) }.isSuccess) PermStatus.UNKNOWN else PermStatus.UNAVAILABLE
        PermId.OVERLAY -> if (Settings.canDrawOverlays(ctx)) PermStatus.GRANTED else PermStatus.DENIED
        PermId.ALL_FILES -> if (Build.VERSION.SDK_INT >= 30) {
            if (Environment.isExternalStorageManager()) PermStatus.GRANTED else PermStatus.DENIED
        } else PermStatus.UNAVAILABLE
        PermId.ACCESSIBILITY -> accessibilityStatus(ctx)
        PermId.INSTALL_SOURCE -> if (ctx.packageManager.canRequestPackageInstalls()) PermStatus.GRANTED else PermStatus.DENIED
    }
}.getOrElse { PermStatus.FAILED }

private fun statusLabel(status: PermStatus): String? = when (status) {
    PermStatus.GRANTED -> "已授权"
    PermStatus.DENIED -> "未授权"
    PermStatus.UNAVAILABLE -> "当前无需授权或不可用"
    PermStatus.FAILED -> "检查或申请失败"
    PermStatus.UNKNOWN -> null
}

private fun actionLabel(id: PermId): String = when (id) {
    PermId.NOTIFICATION -> if (Build.VERSION.SDK_INT >= 33) "授权" else "前往设置"
    PermId.MEDIA, PermId.APPLICATIONS, PermId.SHIZUKU -> "授权"
    PermId.ALL_FILES -> if (Build.VERSION.SDK_INT >= 30) "前往设置" else "授权"
    else -> "前往设置"
}

private fun openSystem(ctx: Context, intent: Intent): Boolean = try {
    ctx.startActivity(intent)
    true
} catch (_: Exception) {
    false
}

@Composable
internal fun NativePermissionsPanel(tr: (String) -> String, onShizuku: () -> Unit) {
    val palette = LocalDshPalette.current
    val ctx = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val status = remember { mutableStateMapOf<PermId, PermStatus>() }
    var assistant by remember { mutableStateOf(SystemAssistant.Status.UNKNOWN) }
    var notificationRequested by remember { mutableStateOf(false) }
    var expanded by remember { mutableStateOf<PermId?>(null) }
    var failed by remember { mutableStateOf(false) }

    fun refresh() {
        PERMS.forEach { status[it.id] = readStatus(ctx, it.id) }
        assistant = SystemAssistant.status(ctx)
    }
    val notificationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { refresh() }
    val mediaLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { refresh() }
    val appListLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { refresh() }

    LaunchedEffect(Unit) { refresh() }
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) refresh() }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    fun open(intent: Intent) { failed = !openSystem(ctx, intent) }
    fun authorize(id: PermId) {
        val pkg = ctx.packageName
        when (id) {
            PermId.NOTIFICATION ->
                if (Build.VERSION.SDK_INT >= 33 && !granted(ctx, Manifest.permission.POST_NOTIFICATIONS) && !notificationRequested) {
                    notificationRequested = true
                    notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                } else {
                    open(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg))
                }
            PermId.MEDIA -> mediaLauncher.launch(
                if (Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)
                else arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE),
            )
            PermId.APPLICATIONS -> if (AppListAccess.needsGrant(ctx)) appListLauncher.launch(APP_LIST_PERMISSION)
            PermId.OVERLAY -> open(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$pkg")))
            PermId.ALL_FILES -> if (Build.VERSION.SDK_INT >= 30) open(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$pkg")))
            PermId.ACCESSIBILITY -> open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            PermId.INSTALL_SOURCE -> open(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$pkg")))
            PermId.SHIZUKU -> onShizuku()
        }
    }

    Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        DshSectionHeader(
            icon = DshIcons.Shield,
            title = tr("权限说明与授权"),
            subtitle = tr("请先了解每项权限的用途和风险。你可以跳过任意项目，稍后在使用对应功能时重新申请。"),
        )
        Text(
            tr("授权不会自动开启悬浮球、自动化或设备命令功能；所有权限都可在系统设置中撤销。"),
            color = palette.cardMuted,
            fontSize = 12.sp,
            lineHeight = 18.sp,
        )
        if (failed) {
            DshInlineAlert(title = tr("操作失败"), message = tr("无法打开系统页面，请稍后重试。"), isDanger = true)
        }
        PERMS.forEach { item ->
            val current = status[item.id] ?: PermStatus.UNKNOWN
            val chipTone = when (current) {
                PermStatus.GRANTED -> DshChipTone.SUCCESS
                PermStatus.FAILED -> DshChipTone.RED
                else -> DshChipTone.NEUTRAL
            }
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                color = palette.surfaceSunken,
                border = BorderStroke(1.dp, palette.line),
            ) {
                Column(Modifier.fillMaxWidth()) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable { expanded = if (expanded == item.id) null else item.id }
                            .padding(horizontal = 12.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(tr(item.title), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                        statusLabel(current)?.let { DshStatusChip(tr(it), chipTone) }
                    }
                    if (expanded == item.id) {
                        HorizontalDivider(color = palette.lineFaint)
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("${tr("用途：")}${tr(item.use)}", color = palette.cardMuted, fontSize = 12.sp, lineHeight = 17.sp)
                            Text("${tr("风险：")}${tr(item.risk)}", color = palette.cardMuted, fontSize = 12.sp, lineHeight = 17.sp)
                            Text("${tr("拒绝后：")}${tr(item.denied)}", color = palette.cardMuted, fontSize = 12.sp, lineHeight = 17.sp)
                            Spacer(Modifier.height(2.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                if (current != PermStatus.UNAVAILABLE && current != PermStatus.GRANTED) {
                                    DshPrimaryButton(
                                        tr(actionLabel(item.id)),
                                        enabled = true,
                                        compact = true,
                                        fullWidth = false,
                                        glow = false,
                                        onClick = {
                                            failed = false
                                            try { authorize(item.id) } catch (_: Exception) { failed = true }
                                        },
                                    )
                                }
                                DshSecondaryButton(
                                    tr("应用详情"),
                                    compact = true,
                                    onClick = { open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${ctx.packageName}"))) },
                                )
                            }
                            if (item.id == PermId.NOTIFICATION && Build.VERSION.SDK_INT >= TaskLivePromotionPolicy.ANDROID_16_API_LEVEL) {
                                DshSecondaryButton(
                                    tr("实时通知设置"),
                                    compact = true,
                                    onClick = {
                                        failed = !TaskLiveNotificationCompat.buildPromotionSettingsIntents(ctx.packageName).any { openSystem(ctx, it) }
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            color = palette.surfaceSunken,
            border = BorderStroke(1.dp, palette.line),
        ) {
            Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val assistantLabel = when (assistant) {
                    SystemAssistant.Status.DEFAULT -> "已设为默认"
                    SystemAssistant.Status.OTHER -> "未设为默认"
                    SystemAssistant.Status.UNAVAILABLE -> "当前无需授权或不可用"
                    SystemAssistant.Status.UNKNOWN -> "状态未知"
                }
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(tr("系统默认助理"), color = palette.cardInk, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    DshStatusChip(tr(assistantLabel), if (assistant == SystemAssistant.Status.DEFAULT) DshChipTone.SUCCESS else DshChipTone.NEUTRAL)
                }
                Text(tr("设为系统助理后，可通过系统快捷键或手势呼出本应用；此项完全可选，可在系统设置中随时更换。"), color = palette.cardMuted, fontSize = 12.sp, lineHeight = 17.sp)
                if (assistant != SystemAssistant.Status.UNAVAILABLE) {
                    DshSecondaryButton(tr("前往系统助理设置"), icon = DshIcons.ExternalLink, compact = true, onClick = { failed = !SystemAssistant.openSettings(ctx) })
                }
            }
        }
    }
}
