package io.deepseekharness.mobile.virtualscreen

import android.hardware.display.DisplayManager

/**
 * 副屏建屏 flag 分档回退与防误触策略（纯 Kotlin，JVM 单测直接覆盖）。
 *
 * 部分定制 ROM（如缺 ADD_TRUSTED_DISPLAY 的系统）在携带隐藏标志位时会直接抛
 * SecurityException 或 IllegalArgumentException；按能力从高到低逐档尝试可以稳健降级。
 */
internal object VirtualScreenDisplayPolicy {
    private const val FLAG_SUPPORTS_TOUCH = 1 shl 6
    private const val FLAG_DESTROY_CONTENT_ON_REMOVAL = 1 shl 8
    private const val FLAG_TRUSTED = 1 shl 10
    private const val FLAG_OWN_DISPLAY_GROUP = 1 shl 11
    private const val FLAG_ALWAYS_UNLOCKED = 1 shl 12
    private const val FLAG_TOUCH_FEEDBACK_DISABLED = 1 shl 13
    private const val FLAG_OWN_FOCUS = 1 shl 14
    private const val FLAG_DEVICE_DISPLAY_GROUP = 1 shl 15
    private const val FLAG_STEAL_TOP_FOCUS_DISABLED = 1 shl 16

    data class FlagTier(val flags: Int, val independentFocus: Boolean, val label: String)

    fun flagTiers(sdkInt: Int, trusted: Boolean): List<FlagTier> {
        val base = DisplayManager.VIRTUAL_DISPLAY_FLAG_PUBLIC or
            DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY or
            FLAG_SUPPORTS_TOUCH or
            FLAG_DESTROY_CONTENT_ON_REMOVAL
        val tiers = mutableListOf<FlagTier>()
        if (trusted && sdkInt >= 34) {
            tiers += FlagTier(
                base or FLAG_TRUSTED or FLAG_OWN_FOCUS or FLAG_STEAL_TOP_FOCUS_DISABLED or
                    FLAG_TOUCH_FEEDBACK_DISABLED or FLAG_OWN_DISPLAY_GROUP or FLAG_ALWAYS_UNLOCKED or
                    FLAG_DEVICE_DISPLAY_GROUP,
                independentFocus = true,
                label = "api34_full",
            )
            tiers += FlagTier(
                base or FLAG_TRUSTED or FLAG_OWN_FOCUS or FLAG_STEAL_TOP_FOCUS_DISABLED,
                independentFocus = true,
                label = "api34_focus",
            )
        }
        if (trusted && sdkInt >= 33) {
            tiers += FlagTier(
                base or FLAG_TRUSTED or FLAG_TOUCH_FEEDBACK_DISABLED,
                independentFocus = false,
                label = "api33_trusted",
            )
            tiers += FlagTier(base or FLAG_TRUSTED, independentFocus = false, label = "api33_trusted_min")
        }
        tiers += FlagTier(base or FLAG_TOUCH_FEEDBACK_DISABLED, independentFocus = false, label = "base_no_feedback")
        tiers += FlagTier(base, independentFocus = false, label = "base_minimal")
        return tiers.distinctBy { it.flags }
    }

    /** 仅自动化活跃运行（或等待 AI 自动执行）时锁定直接手操；暂停/空闲/结束立即解锁。 */
    fun shouldTouchLock(automationStatus: String): Boolean =
        automationStatus == "running" || automationStatus == "waiting_ai"

    fun touchLockReason(automationStatus: String): String =
        if (shouldTouchLock(automationStatus)) "自动化运行中，请先暂停再手动操作" else ""
}
