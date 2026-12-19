import { APP_VIEWS, SETTINGS_PAGE_META, settingsPageOf, settingsPath, type AppView, type SettingsPage } from './settingsDirectory'

/** 仅用于恢复有未保存输入的页面；旧版或来源不明的历史记录可能没有位置。 */
export function historyIndex(state: unknown): number | null {
  if (!state || typeof state !== 'object' || !('dshIndex' in state)) return null
  const index = state.dshIndex
  return typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 && index < Number.MAX_SAFE_INTEGER ? index : null
}

/**
 * 主视图：外壳历史栈的栈底，应用启动时也总是落在这里。
 *
 * 回到主视图之后再按返回键，WebView 已经没有可回退的历史（canGoBack() 为 false），
 * 原生侧据此把任务退到后台，而不是结束应用；从设置二级页到主视图的每一级都能原路退回。
 */
export const ROOT_VIEW: AppView = 'conversation'

/** 写进 history.state 的视图字段名。 */
const VIEW_STATE_KEY = 'dshView'
/** 写进 history.state 的前序视图字段名，用于前进/后退后仍能识别上一条历史记录。 */
const PREV_VIEW_STATE_KEY = 'dshPrevView'

function isAppView(value: unknown): value is AppView {
  return typeof value === 'string' && (APP_VIEWS as string[]).includes(value)
}

/** 只认本应用写入的历史状态：其它来源（含 null）一律视为未知，不把外部状态当成视图。 */
export function viewFromHistoryState(state: unknown): AppView | null {
  if (typeof state !== 'object' || state === null) return null
  const value = (state as Record<string, unknown>)[VIEW_STATE_KEY]
  return isAppView(value) ? value : null
}

export function prevViewFromHistoryState(state: unknown): AppView | null {
  if (typeof state !== 'object' || state === null) return null
  const value = (state as Record<string, unknown>)[PREV_VIEW_STATE_KEY]
  return isAppView(value) ? value : null
}

/** 当前地址去掉片段后的部分：主视图回写历史时用它，避免把上一个视图的片段留在地址栏里。 */
function currentPath(): string {
  return `${window.location.pathname}${window.location.search}`
}

/**
 * 视图与地址片段的唯一映射：主视图保持根地址干净，其余视图用 `#视图名`。
 * 地址与视图一一对应，回退或前进后不会出现「界面在一级、地址还停在二级」。
 */
function viewAddress(view: AppView): string {
  return view === ROOT_VIEW ? currentPath() : `#${view}`
}

export function viewFromHash(hash: string): AppView | null {
  const value = hash.startsWith('#') ? hash.slice(1) : hash
  return isAppView(value) ? value : null
}

/**
 * 导航入口：切换视图时必须同时写一条历史记录。
 *
 * 外壳过去只改 React 状态，WebView 里不存在任何可回退的历史（canGoBack() 恒为 false），
 * Android 的返回键与返回手势抵达时 Capacitor 外壳会直接结束 Activity —— 用户看到的就是
 * 「在设置二级页按返回直接退出应用」。写入历史后，返回键先回退到上一条记录，
 * 再由 popstate 把视图恢复成上一级。
 */
export function pushViewEntry(view: AppView, prev: AppView | null = null): void {
  const index = (historyIndex(window.history.state) ?? 0) + 1
  window.history.pushState(viewEntry(view, prev, index), '', viewAddress(view))
}

function viewEntry(view: AppView, prev: AppView | null, index: number) {
  return {
    [VIEW_STATE_KEY]: view,
    ...(prev === null ? {} : { [PREV_VIEW_STATE_KEY]: prev }),
    dshIndex: index,
  }
}

/**
 * 把当前这条历史记录校正成指定视图（不新增记录）。
 *
 * 用于首屏对齐，以及回退到无法识别的记录（如 WebView 恢复历史、外部写入）时把地址
 * 拉回视图，保证两者的对应关系在任何时刻都成立。
 */
export function replaceViewEntry(view: AppView, prev: AppView | null = null): void {
  const index = historyIndex(window.history.state) ?? 0
  window.history.replaceState(viewEntry(view, prev, index), '', viewAddress(view))
}

/** 重新框选与新建编排是跨分支入口；返回时只允许回到这两种已知来源。 */
export function settingsParent(page: SettingsPage, previous: AppView | null): SettingsPage | undefined {
  if (page === 'automation-recorder' && previous === 'settings-automation-editor') return 'automation-editor'
  if (page === 'automation-editor' && previous === 'settings-automation-create') return 'automation-create'
  return SETTINGS_PAGE_META[page].parent
}

export type NavDirection = 'none' | 'tab' | 'forward' | 'back'

function viewDepth(view: AppView): number {
  if (view === 'conversation' || view === 'plugins' || view === 'settings') return 0
  if (view === 'environment') return 2
  const page = settingsPageOf(view)
  if (page !== null) return settingsPath(page).length
  return 1
}

export function navDirectionOf(from: AppView, to: AppView): NavDirection {
  if (from === to) return 'none'
  const fromDepth = viewDepth(from)
  const toDepth = viewDepth(to)
  if (fromDepth === 0 && toDepth === 0) return 'tab'
  if (toDepth > fromDepth) return 'forward'
  if (toDepth < fromDepth) return 'back'
  return 'forward'
}
