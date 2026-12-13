import { t } from '../i18n'
import type { PageNetworkAccess, RuntimeState } from '../platform/types'

/**
 * 内置 PRoot 运行器唯一支持的 ABI。
 *
 * 与原生 `RuntimeStore.RUNNER_ABI`（`android/.../runtime/RuntimeStore.kt`）以及
 * `android/app/build.gradle` 的 `abiFilters 'arm64-v8a'` 是同一个值：三处改一处就得同时改。
 */
const RUNNER_ABI = 'arm64-v8a'

/** 首次状态还没回来时的架构占位值（即 `EMPTY_RUNTIME.architecture`），不是真实读数。 */
export const PENDING_ARCHITECTURE = '检测中'

/**
 * 「缺少本机运行组件」的两类原因。
 *
 * 原生 `RuntimeStore.runnerAvailable()` 只回一个布尔，失败分支有两处：设备首选 ABI 不是
 * arm64-v8a，或者 APK 的 `nativeLibraryDir` 里缺 `libdsh_proot.so` / `libdsh_proot_loader.so`。
 * 两者的处置完全相反——前者换安装包毫无用处、只能换设备；后者必须换官方安装包——所以不能
 * 合成一句「请安装支持当前 arm64 设备的新版应用」：在架构不符的设备上，那句话只会把用户
 * 推去找一个永远不会存在的安装包。
 *
 * 前端已经拿到了 `architecture`（原生取 `Build.SUPPORTED_ABIS.first()`），因此不用改原生
 * 协议就能分开。状态还没到位时返回 `null`：占位架构不能替用户断言原因。
 */
export function runnerIssue(runtime: RuntimeState): 'abi' | 'library' | null {
  if (runtime.runnerAvailable) return null
  if (runtime.architecture === RUNNER_ABI) return 'library'
  if (runtime.architecture === PENDING_ARCHITECTURE) return null
  return 'abi'
}

/** 运行组件不可用时的说明：按原因给出真正能做的下一步。 */
export function runnerIssueMessage(runtime: RuntimeState): string {
  return runnerIssue(runtime) === 'abi'
    ? t("这台设备的首选 CPU 架构是 {0}，内置 PRoot 运行器只有 arm64-v8a 版本；换装新版应用不会改变这一点。", runtime.architecture)
    : t("这个安装包里没有可用的 PRoot 运行器（libdsh_proot.so / libdsh_proot_loader.so 缺失或不可读）。请安装官方发布的 arm64 安装包。")
}

/** 环境详情里「运行组件」那一行的值：不可用时带上原因，别只留一个「不可用」。 */
export function runnerStatusLabel(runtime: RuntimeState): string {
  if (runtime.runnerAvailable) return t("可用")
  switch (runnerIssue(runtime)) {
    case 'abi': return t("不可用（设备架构不是 arm64-v8a）")
    case 'library': return t("不可用（安装包缺少运行器）")
    default: return t("不可用")
  }
}

export function runtimeInstalled(runtime: RuntimeState): boolean {
  return runtime.installedVersion !== undefined || ['ready', 'running', 'stopping'].includes(runtime.phase)
}

export function runtimeTransitioning(runtime: RuntimeState): boolean {
  return ['preparing', 'downloading', 'verifying', 'extracting'].includes(runtime.phase)
}

/**
 * 页面网络访问的四档；HTTP 与 HTTPS 各自独立。
 *
 * 文案与 `HarnessPageNetworkPolicy` 的行为一一对应；改动档位时两边要一起改，
 * 否则用户在设置里看到的描述会与真实放行范围不符。
 */
export const PAGE_NETWORK_ACCESS_OPTIONS: Array<{ value: PageNetworkAccess; label: string; hint: string }> = [
  { value: 'app', label: '仅本应用内', hint: '仅访问本机 Harness 与插件市场' },
  { value: 'https', label: '允许 HTTPS 连接', hint: '额外允许 HTTPS 资源，不开放明文 HTTP' },
  // 这一档只放开明文：公网 https 仍然拒绝，想放得全得选下一档。
  { value: 'http', label: '允许 HTTP 连接', hint: '额外允许明文 HTTP，不含公网 HTTPS' },
  { value: 'all', label: '全部网络连接', hint: '额外允许 HTTP 和 HTTPS 资源，不允许页面跳转到外部网站' },
]

export function pageNetworkAccessLabel(value: PageNetworkAccess | undefined): string {
  const fallback = PAGE_NETWORK_ACCESS_OPTIONS[0]
  return (PAGE_NETWORK_ACCESS_OPTIONS.find(option => option.value === (value ?? 'app')) ?? fallback).label
}
