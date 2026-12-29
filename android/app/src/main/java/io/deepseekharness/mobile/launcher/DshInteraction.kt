package io.deepseekharness.mobile.launcher

import android.animation.ValueAnimator
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Indication
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner

/** 按压与回弹统一高响应弹簧刚度（介于 StiffnessMedium 1500 与 StiffnessHigh 10000 之间）。 */
internal const val DSH_PRESS_STIFFNESS = 4200f

/** 系统级「移除动画」无障碍状态（`!ValueAnimator.areAnimatorsEnabled()`）。 */
internal val LocalDshReducedMotion = staticCompositionLocalOf { false }

/**
 * 监听系统无障碍减动效开关，每次回到前台（`ON_RESUME`）自动同步最新系统设置。
 */
@Composable
internal fun rememberSystemReducedMotion(): Boolean {
    var reduced by remember { mutableStateOf(!runCatching { ValueAnimator.areAnimatorsEnabled() }.getOrDefault(true)) }
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                reduced = !runCatching { ValueAnimator.areAnimatorsEnabled() }.getOrDefault(true)
            }
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    return reduced
}

internal enum class DshHapticKind {
    NONE,
    TICK,
    CLICK,
    CONFIRM,
    REJECT,
}

/**
 * 原生触感微震动封装：遵循系统触感总开关（不传 IGNORE_GLOBAL_SETTING），异常静默降级。
 */
internal object DshHaptics {
    fun perform(view: View, kind: DshHapticKind) {
        if (kind == DshHapticKind.NONE) return
        val constant = when (kind) {
            DshHapticKind.TICK -> HapticFeedbackConstants.CLOCK_TICK
            DshHapticKind.CLICK -> HapticFeedbackConstants.CONTEXT_CLICK
            DshHapticKind.CONFIRM -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.CONFIRM
            } else {
                HapticFeedbackConstants.CLOCK_TICK
            }
            DshHapticKind.REJECT -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.REJECT
            } else {
                HapticFeedbackConstants.LONG_PRESS
            }
            DshHapticKind.NONE -> return
        }
        runCatching { view.performHapticFeedback(constant) }
    }

    fun toggle(view: View, checked: Boolean) {
        perform(view, if (checked) DshHapticKind.CONFIRM else DshHapticKind.TICK)
    }
}

/**
 * 统一触感按压修饰器：
 * - GPU `graphicsLayer` 弹簧按压微缩放（0 布局重排，减动效开启时自动跳过缩放）；
 * - 原生涟漪反馈（置于裁切形状之后以贴合圆角边界）；
 * - 干脆的原生微震动（`CONTEXT_CLICK` / `CLOCK_TICK`）；
 * - 完整无障碍读屏角色（`Role.Button` 等）与操作标签（`onClickLabel`）。
 */
internal fun Modifier.dshPressable(
    enabled: Boolean = true,
    pressedScale: Float = 0.97f,
    haptic: DshHapticKind = DshHapticKind.CLICK,
    role: Role = Role.Button,
    onClickLabel: String? = null,
    indication: Indication? = null,
    onClick: () -> Unit,
): Modifier = composed {
    val view = LocalView.current
    val reducedMotion = LocalDshReducedMotion.current
    val interactionSource = remember { MutableInteractionSource() }
    val isPressed by interactionSource.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (enabled && isPressed && !reducedMotion) pressedScale else 1f,
        animationSpec = spring(
            dampingRatio = 0.74f,
            stiffness = DSH_PRESS_STIFFNESS,
        ),
        label = "dshPressScale",
    )
    val resolvedIndication = indication ?: ripple()
    this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .clickable(
            interactionSource = interactionSource,
            indication = resolvedIndication,
            enabled = enabled,
            onClickLabel = onClickLabel,
            role = role,
            onClick = {
                DshHaptics.perform(view, haptic)
                onClick()
            },
        )
}

/**
 * 适用于底栏 Tab、分段胶囊与单选项的触感选择修饰器（原生暴露 `selected` 状态给 TalkBack）。
 */
internal fun Modifier.dshSelectable(
    selected: Boolean,
    enabled: Boolean = true,
    pressedScale: Float = 0.96f,
    haptic: DshHapticKind = DshHapticKind.TICK,
    role: Role = Role.Tab,
    onSelect: () -> Unit,
): Modifier = composed {
    val view = LocalView.current
    val reducedMotion = LocalDshReducedMotion.current
    val interactionSource = remember { MutableInteractionSource() }
    val isPressed by interactionSource.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (enabled && isPressed && !reducedMotion) pressedScale else 1f,
        animationSpec = spring(
            dampingRatio = 0.74f,
            stiffness = DSH_PRESS_STIFFNESS,
        ),
        label = "dshSelectScale",
    )
    this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .selectable(
            selected = selected,
            interactionSource = interactionSource,
            indication = ripple(),
            enabled = enabled,
            role = role,
            onClick = {
                if (!selected) DshHaptics.perform(view, haptic)
                onSelect()
            },
        )
}
