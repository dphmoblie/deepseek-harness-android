package io.deepseekharness.mobile.launcher

import android.content.Context
import io.deepseekharness.mobile.shizuku.*
import io.deepseekharness.mobile.runtime.RuntimeFailure

internal data class PolicyChoice(val key: String, val title: String, val allowed: Boolean)
internal data class DevicePolicyState(
    val root: Boolean, val maximum: Boolean, val highRisk: Boolean, val categories: List<PolicyChoice>,
    val availability: String? = null, val degraded: List<String> = emptyList(),
) {
    /** 同意仅对用户看到的权限组合生效；探测码不参与授权，不接受新造的分类名。 */
    fun verify(expected: DevicePolicyState, key: String) {
        if (expected.copy(availability = null, degraded = emptyList()) != copy(availability = null, degraded = emptyList())) {
            throw RuntimeFailure("SETTINGS_CHANGED", "设置已变更，请刷新")
        }
        when (key) {
            "root", "highRisk" -> Unit
            "maximum" -> require(root)
            else -> require(highRisk && HighRiskCategory.fromWire(key) != null && categories.any { it.key == key })
        }
    }
}

/** 只读取手动开关。进入权限页不触发提权探测，操作不发起设备命令。 */
internal object LauncherDevicePolicy {
    fun read(app: Context, probe: Boolean = false): DevicePolicyState {
        val result = if (probe) RootEngineAccess.status(app, RootEngineAccess.packageChecker(app), refresh = true) else null
        val current = HighRiskPermissionStore.status(app)
        return DevicePolicyState(RootEngineAccess.enabled(app), RootEngineAccess.guardProfile(app) == RootCommandGuard.Profile.MAXIMUM,
            current.enabled, HighRiskCategory.entries.map { PolicyChoice(it.wireValue, it.title, current.isCategoryEnabled(it)) },
            result?.let { it.kernelSuStatus + " · " + it.reason },
            if (result?.degraded == true) result.degradations.ifEmpty { listOf("HARDENING_UNAVAILABLE") } else emptyList())
    }

    @Synchronized fun set(app: Context, expected: DevicePolicyState, key: String, on: Boolean): DevicePolicyState {
        val state = read(app)
        state.verify(expected, key)
        when (key) {
            "root", "maximum" -> {
                val enabled = if (key == "root") on else state.root
                val maximum = if (key == "maximum") on else state.maximum
                RootEngineAccess.save(app, if (enabled) RootEngineAccess.Mode.READ_WRITE else RootEngineAccess.Mode.OFF,
                    if (maximum) RootCommandGuard.Profile.MAXIMUM else RootCommandGuard.Profile.STRICT)
                KernelSuProbe.clearCache()
                RootSandboxProbe.clearCache()
            }
            "highRisk" -> HighRiskPermissionStore.update(app, enabled = on)
            else -> HighRiskPermissionStore.update(app, categoryUpdates = mapOf(requireNotNull(HighRiskCategory.fromWire(key)) to on))
        }
        return read(app)
    }

    /** 仅在系统生物识别或锁屏凭据确认后调用；编译期常量命令，绝不接收外部脚本。 */
    fun executePowerAction(app: Context, action: String) {
        if (RootEngineAccess.mode(app) != RootEngineAccess.Mode.READ_WRITE) {
            throw RuntimeFailure("ROOT_ENGINE_UNAVAILABLE", "根通道当前不可用，无法执行电源操作")
        }
        val script = when (action) {
            "reboot" -> "reboot"
            "powerOff" -> "reboot -p"
            else -> throw RuntimeFailure("DEVICE_POWER_ACTION_INVALID", "电源动作只能是 reboot 或 powerOff")
        }
        val result = RootCommandRunner.runSystemAction(script)
        if (!result.ok) {
            throw RuntimeFailure(result.errorCode ?: "DEVICE_POWER_FAILED", "设备电源操作失败")
        }
    }
}
