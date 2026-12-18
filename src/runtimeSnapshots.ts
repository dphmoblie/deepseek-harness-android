import type {
  AccessibilityAutomationState, KeepAliveState, RuntimeProgress, RuntimeState, ShizukuState,
} from './platform/types'
import { PENDING_ARCHITECTURE } from './ui/runtimeStatus'

export const EMPTY_RUNTIME: RuntimeState = {
  phase: 'not-installed',
  architecture: PENDING_ARCHITECTURE,
  updateAvailable: false,
  downloadedBytes: 0,
  totalBytes: 0,
  runnerAvailable: false,
}

export const EMPTY_SHIZUKU: ShizukuState = {
  installed: false,
  running: false,
  permission: 'undetermined',
  connected: false,
}

/** 后台保持状态未知时的占位值：一律按“未开启、未运行”处理，不做保活承诺。 */
export const EMPTY_KEEP_ALIVE: KeepAliveState = {
  keepRuntimeInBackground: false,
  foregroundServiceActive: false,
  notificationPermission: 'unsupported',
  deviceShellReady: false,
  reconnectRequired: false,
  lastIntent: 'unknown',
}

// 读取之前的占位状态：什么都还没读到，因此列表空、密码标记为未设置。
// 真实取值由 getAccessibilityAutomationState 回填，这里不预置任何包名。
// 总开关与服务状态取**最保守**的一侧（关着、未连上）：占位值出现在界面上时不能说成「正在跑」。
export const EMPTY_ACCESSIBILITY: AccessibilityAutomationState = {
  enabled: false,
  whitelistEnabled: true,
  allowedPackages: [],
  alwaysAllowedPackages: [],
  passwordConfigured: false,
  automationRuntime: 'off',
  serviceStatus: 'off',
}

export function mergeRuntimeProgress(state: RuntimeState, progress: RuntimeProgress): RuntimeState {
  return {
    ...state,
    phase: progress.phase,
    downloadedBytes: progress.downloadedBytes,
    totalBytes: progress.totalBytes,
    errorCode: progress.phase === 'error' ? progress.errorCode : undefined,
  }
}

/**
 * 轮询快照的「值相等」判据：逐字段 `Object.is`。
 *
 * 为什么必须有这层比较：**桥调用回来的是新对象**。`src/platform/native.ts` 的每个读取都走
 * Capacitor 桥（JSON 序列化），再过一遍 `src/platform/validation.ts` 的
 * `validateShizukuState` / `validateKeepAliveState` / `validateOverlayBallState`，
 * 而这三个校验函数都以**新的对象字面量**返回。于是「5 秒一次的轮询读到的东西一个字都没变」
 * 这件事，在 React 眼里是三个全新的引用 —— `Object.is` 的免渲染短路永远不命中，
 * 结果就是每 5 秒把当前挂载的整棵视图白渲染一遍。
 *
 * 为什么不引第三方深比较：这里要比的三类快照（`ShizukuState` / `KeepAliveState` /
 * `OverlayBallState`，见 `src/platform/types.ts`）都是**扁平对象**，字段全是布尔/字符串/数字，
 * 逐键 `Object.is` 就是完整语义，不需要再加一个依赖。
 *
 * 键取**并集**而不是只遍历 `previous` 的键：可选字段（`version`、`lastPhase`、
 * `lastUpdatedAtMillis`）在缺省时是「这个键不存在」而不是「值为 undefined」，
 * 只比一侧会漏掉「一侧多出一个字段」的变化。任一侧缺键时另一侧读到 `undefined`，
 * 两侧都缺即相等，正是想要的语义。
 */
export function sameSnapshot<T extends object>(previous: T, next: T): boolean {
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)])
  for (const key of keys) {
    const left = (previous as Record<string, unknown>)[key]
    const right = (next as Record<string, unknown>)[key]
    if (!Object.is(left, right)) return false
  }
  return true
}

/** 完整比较无障碍自动化状态快照：包含总开关、服务连接态与自动白名单，防止轮询丢弃状态变更。 */
export function sameAccessibilityState(
  previous: AccessibilityAutomationState,
  next: AccessibilityAutomationState,
): boolean {
  return previous.enabled === next.enabled &&
    previous.whitelistEnabled === next.whitelistEnabled &&
    previous.passwordConfigured === next.passwordConfigured &&
    previous.automationRuntime === next.automationRuntime &&
    previous.serviceStatus === next.serviceStatus &&
    previous.allowedPackages.length === next.allowedPackages.length &&
    previous.allowedPackages.every((value, index) => value === next.allowedPackages[index]) &&
    previous.alwaysAllowedPackages.length === next.alwaysAllowedPackages.length &&
    previous.alwaysAllowedPackages.every((value, index) => value === next.alwaysAllowedPackages[index])
}
