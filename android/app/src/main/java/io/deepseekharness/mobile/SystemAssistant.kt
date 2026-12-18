package io.deepseekharness.mobile

import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings

/** 仅暴露本应用的状态，不返回、记录或保存其他助理的包名。 */
internal object SystemAssistant {
    enum class Status(val wire: String) {
        DEFAULT("default"), OTHER("other"), UNKNOWN("unknown"), UNAVAILABLE("unavailable")
    }

    fun status(context: Context): Status {
        val available = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val roles = runCatching { context.getSystemService(RoleManager::class.java) }.getOrNull()
            val supported = runCatching { roles?.isRoleAvailable(RoleManager.ROLE_ASSISTANT) }.getOrNull()
            if (supported == true) {
                runCatching { roles?.isRoleHeld(RoleManager.ROLE_ASSISTANT) }.getOrNull()?.let {
                    return if (it) Status.DEFAULT else Status.OTHER
                }
            }
            supported
        } else null

        // Android 8、9 及没有公开角色接口的系统只读本用户的旧版设置。读取被拒不等于未选择。
        val value = runCatching { Settings.Secure.getString(context.contentResolver, "assistant") }.getOrNull()
        return legacyStatus(available, value, context.packageName)
    }

    internal fun legacyStatus(available: Boolean?, value: String?, ownPackage: String): Status {
        if (value == null) return if (available == false) Status.UNAVAILABLE else Status.UNKNOWN
        if (value.isEmpty()) return Status.OTHER
        if (value.length > 512 || !COMPONENT.matches(value)) return Status.UNKNOWN
        return if (value.substringBefore('/') == ownPackage) Status.DEFAULT else Status.OTHER
    }

    private val COMPONENT = Regex("[a-zA-Z0-9_.]+/\\.?[a-zA-Z0-9_$]+(?:\\.[a-zA-Z0-9_$]+)*")

    /** 助理角色并非所有系统都允许直接申请。只打开系统提供的选择页，由用户完成变更。 */
    fun openSettings(context: Context): Boolean {
        val actions = listOf(Settings.ACTION_VOICE_INPUT_SETTINGS, Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)
        return actions.any { action ->
            runCatching {
                val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                val flags = PackageManager.MATCH_DEFAULT_ONLY or PackageManager.MATCH_SYSTEM_ONLY
                context.packageManager.queryIntentActivities(intent, flags).any candidate@{ target ->
                    val info = target.activityInfo?.takeIf { it.exported } ?: return@candidate false
                    runCatching { context.startActivity(Intent(intent).setClassName(info.packageName, info.name)) }.isSuccess
                }
            }.getOrDefault(false)
        }
    }
}
