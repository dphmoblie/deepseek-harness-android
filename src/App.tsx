import { readLanguage, saveLanguage, t, useLanguage } from './i18n'
import { useHarnessVersionActivity } from './harnessVersionActivity'
import { PluginSettings } from './components/PluginSettings'
import { AppDisclaimer } from './components/AppDisclaimer'
import { AppBackground } from './components/AppBackground'
import { LanguageSettings } from './components/LanguageSettings'
import { SessionManager } from './components/SessionManager'
import type { DiagnosticRead } from './ui/logs'
import { FilesScreen, type FilesRoot } from './screens/FilesScreen'
import {
  ROOT_VIEW, viewFromHistoryState, prevViewFromHistoryState, viewFromHash, pushViewEntry,
  replaceViewEntry, type NavDirection, navDirectionOf,
} from './viewHistory'
import { PermissionGuideDialog, RepairDialog, ResetDialog, UpdateDialog } from './screens/Dialogs'
import {
  keepAliveGuideResolved, overlayFailureGuide, overlayGuideResolved, type PermissionGuide,
} from './ui/permissionGuide'
import { RuntimeVersionsScreen, VersionsPage } from './screens/RuntimeVersionsScreen'
import {
  SETTINGS_PAGE_META, VERSION_DETAIL_PAGES, VERSION_PAGE_ICONS, isSettingsView, isSupportPage,
  settingsPageOf, type AppView, type SettingsPage, isPluginView,
} from './settingsDirectory'
import { useCallback, useEffect, useRef, useState } from 'react'
import { DeepSeaAtmosphere, WhaleBootStage } from './components/WhaleMascot'
import { triggerHaptic } from './platform/haptics'
import { errorMessage, runtimeErrorMessage, type NoticeTone } from './ui/messages'
import {
  FILES_STORAGE_DIRECTORY_BUSY_ID, STORAGE_DIR_ADD_BUSY_ID, STORAGE_DIR_CANCELLED, storageDirErrorCode,
  storageDirMessage, storageDirRemoveBusyId,
} from './ui/storageDir'
import { PhaseBadge } from './ui/phase'
import { AlertTriangle, CheckCircle2, Loader2, Settings2, Wifi, X } from 'lucide-react'
import { Onboarding, ONBOARDING_STORAGE_KEY } from './components/Onboarding'
import type { InstallableRelease } from './components/OnlineRuntimeInstall'
import { FirstRunPermissions, FIRST_RUN_PERMISSIONS_STORAGE_KEY } from './components/FirstRunPermissions'
import { hasConfiguredModelCredential } from './modelProviders'
import { CompanionPanel } from './components/CompanionPanel'
import { AppUpdateReminderDialog } from './components/AppUpdateReminderDialog'
import { useAppUpdateReminder } from './appUpdateReminder'
import { runtimeBridge } from './platform/native'
import { Capacitor } from '@capacitor/core'
import { observeKeyboardInset } from './keyboardInset'
import { applyShellFontScale, SHELL_FONT_BASELINE_PX } from './shellFont'
import { acknowledgeAppDisclaimer, isAppDisclaimerAcknowledged } from './appDisclaimer'
import type { SelfCheckOperation } from './runtimeSelfCheck'
import type {
  AccessibilityAutomationAction, AccessibilityAutomationState, AppUpdateChannel, ExternalBrowserState,
  KeepAliveState, MailboxDirectoryState, MailboxExportResult, MailboxImportResult, MailboxRoot,
  MailboxState, OverlayBallState, RuntimeInstallResult, RuntimePhase, RuntimeProgress, RuntimeSource,
  RuntimeSettings, RuntimeSettingsUpdate, RuntimeState, ShizukuState, StorageAccessState,
  StorageDirectoryState, StorageDirsState,
} from './platform/types'
import { PENDING_ARCHITECTURE, runnerIssueMessage, runtimeInstalled } from './ui/runtimeStatus'
import { AppSidebar, BottomNavigation, Brand } from './components/AppNavigation'
import { ConversationScreen } from './screens/ConversationScreen'
import { EnvironmentScreen } from './screens/EnvironmentScreen'
import { TerminalScreen } from './screens/TerminalScreen'
import { SettingsHomeScreen } from './screens/SettingsHomeScreen'
import {
  type SettingsDraft, type SettledCredentialsSnapshot, AUTOSAVE_BUSY_ID, draftFromSettings,
  settingsUpdateFromDraft, omitSettled,
} from './settingsDraft'
import type { LastStopReason } from './screens/settings/settingsTypes'
import { SettingsPageRow } from './screens/settings/SettingsPage'
import { SettingsScreen } from './screens/settings/SettingsScreen'

interface Notice {
  id: number
  message: string
  tone: NoticeTone
}

const EMPTY_RUNTIME: RuntimeState = {
  phase: 'not-installed',
  architecture: PENDING_ARCHITECTURE,
  updateAvailable: false,
  downloadedBytes: 0,
  totalBytes: 0,
  runnerAvailable: false,
}

const EMPTY_SHIZUKU: ShizukuState = {
  installed: false,
  running: false,
  permission: 'undetermined',
  connected: false,
}

/** 后台保持状态未知时的占位值：一律按“未开启、未运行”处理，不做保活承诺。 */
const EMPTY_KEEP_ALIVE: KeepAliveState = {
  keepRuntimeInBackground: false,
  foregroundServiceActive: false,
  notificationPermission: 'unsupported',
  deviceShellReady: false,
  reconnectRequired: false,
  lastIntent: 'unknown',
}

/**
 * 重置确认的考虑时间（秒）。
 *
 * 重置会连同用户数据一起清除，所以确认按钮在这段时间内保持禁用，给用户一个反悔的机会；
 * 但不再要求输入确认词——在手机上敲单词既费力又拦不住真正的误触。
 * 交给原生侧的确认口令（`RESET_RUNTIME`）不变，这里只改交互。
 */
/**
 * 通知权限申请的兜底超时：系统对话框在极端情况下可能不返回结果，
 * 超时后按“未授予”处理，避免界面一直停留在忙碌状态。
 */
const NOTIFICATION_PERMISSION_TIMEOUT_MS = 30_000

/**
 * 保存「后台保持」后，等待前台服务真正进入前台的宽限期。
 *
 * 前台服务由 Android 异步拉起（`startForegroundService` 之后才由服务自己 `startForeground`），
 * 保存后紧接着读取原生状态会看到「尚未生效」。复核必须等一小段时间，
 * 否则会把正常启动中的服务误报成未生效。
 */
const FOREGROUND_SERVICE_SETTLE_MS = 1500

/**
 * 后台状态轮询的周期（登记册 5.6-C）。
 *
 * 5 秒是「前台服务被系统结束」这类变化能被用户察觉的上限：更密没有必要（原生侧的变化本身不频繁），
 * 更疏会让「刚在系统设置里改了权限」的反馈显得迟钝。轮询只在页面可见时进行。
 */
const BACKGROUND_POLL_INTERVAL_MS = 5000

/**
 * 单飞的陈旧逃逸时间。
 *
 * 单飞本身有风险：桥调用若卡死不返回，`Promise.allSettled` 永不结束，轮询会被**永久**停住——
 * 那比「重复请求」糟得多。因此超过这个时间仍未结束就视为陈旧，允许下一轮重试。
 * 取 30 秒而不是 5 秒：真机上安装/更新运行时的单次读取确实可能超过一个轮询周期，
 * 太短会让单飞形同虚设。
 */
const BACKGROUND_REFRESH_STALE_MS = 30_000

/**
 * 用户动作的看门狗。
 *
 * 桥调用在真机上可能**永不返回**（provider 掉线、原生线程池打满、WebView 与 Service
 * 之间的回调丢失）。`run()` 用互斥锁挡重复提交，一旦某次调用卡死，锁就不会释放：
 * 界面从此永久停在「处理中」，用户只能杀进程——这比「操作失败」糟得多。
 *
 * 看门狗只做一件事：到点后**释放界面互斥并提示超时**，不取消底层请求
 * （Capacitor 没有取消语义，强杀会留下半截的原生操作）。晚到的真实结果由下一次
 * 状态刷新收口，界面不会因为「超时那一刻的乐观判断」而说谎。
 */
const ACTION_WATCHDOG_MS = 45_000

// 冷启动串行包含插件恢复（30s）、修复（90s）、预检（30s）与就绪等待（120s），另留清理余量。
const HARNESS_START_TIMEOUT_MS = 6 * 60_000
const RUNTIME_UPDATE_RECHECK_MS = 5 * 60_000

/**
 * 安装/更新的看门狗。
 *
 * 这一步包含真实下载（数百 MB）与解压，正常耗时以分钟计，不能用 [ACTION_WATCHDOG_MS]。
 * 取 15 分钟只为兜住「桥彻底失联」：正常情况下进度事件会持续刷新界面，
 * 用户不会看到这一条。
 */
const INSTALL_WATCHDOG_MS = 15 * 60_000

/**
 * 启动链状态读取的超时。
 *
 * 门屏是否结束只取决于 `getState()` 是否返回。它若卡死，`booting` 永远为真，
 * 用户面对的是一个没有任何按钮的加载页——连「重试」都点不到。
 */
const BOOT_STATE_TIMEOUT_MS = 15_000

/**
 * 「文件已不在目录里」的两个受控码：投递区与共享目录各一个（两族错误码都是已发布契约，
 * 不能为了省事合成一个）。只有这两个码会触发「重读目录 + 过期说明」，
 * 其余失败（没有可处理的应用、分享缓存不可用、路径非法）原样抛出。
 */
const DIRECTORY_MISSING_CODES: ReadonlySet<string> = new Set(['MAILBOX_DIRECTORY_NOT_FOUND', 'STORAGE_DIR_NOT_A_DIRECTORY'])

/** 从桥接错误里取受控码；取不到返回空串（当作「不是目录过期」处理）。 */
function errorCodeOf(error: unknown): string {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') return error.code
  return ''
}

/**
 * 保存设置后的前台服务生效复核。
 *
 * 「后台保持」与「悬浮球」各有一个前台服务，都由 Android 异步拉起：保存后紧接着读取原生状态
 * 会看到「尚未生效」。这里等宽限期过后再读一次，把最新状态交给调用方判断与提示；
 * 复核本身失败时静默保留「设置已保存」的提示，不猜测服务状态，也不误报未生效。
 */
function recheckForegroundServiceAfterSettle<T>(read: () => Promise<T>, onSettled: (latest: T) => void): void {
  window.setTimeout(() => {
    void read().then(onSettled).catch(() => {
      // 复核失败时保留「设置已保存」的提示：不猜测服务状态，也不误报未生效。
    })
  }, FOREGROUND_SERVICE_SETTLE_MS)
}

function mergeRuntimeProgress(state: RuntimeState, progress: RuntimeProgress): RuntimeState {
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
function sameSnapshot<T extends object>(previous: T, next: T): boolean {
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)])
  for (const key of keys) {
    const left = (previous as Record<string, unknown>)[key]
    const right = (next as Record<string, unknown>)[key]
    if (!Object.is(left, right)) return false
  }
  return true
}

/**
 * 从桥调用抛出的异常里取出原生错误码；取不到就回 `undefined`。
 *
 * 为什么不能写成 `error instanceof Error && error.code === 'RUNTIME_CLOSED'`：
 * 原生侧的错误码挂在 Capacitor 的 `CapacitorException` 上（`@capacitor/core` 里
 * `this.code = code`），它在真实设备上**未必**是 `Error` 的实例，只保证「是个带 `code` 的对象」。
 * [errorMessage] 早就按后者判断（`'code' in error`），这里必须与它同一口径——
 * 两边对「什么算有码的错误」判断不一致时，会出现「文案认得这个码、重试却不认得」的诡异分裂。
 */
function bridgedRuntimeCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = error.code
  return typeof code === 'string' ? code : undefined
}

// 读取之前的占位状态：什么都还没读到，因此列表空、密码标记为未设置。
// 真实取值由 getAccessibilityAutomationState 回填，这里不预置任何包名。
// 总开关与服务状态取**最保守**的一侧（关着、未连上）：占位值出现在界面上时不能说成「正在跑」。
const EMPTY_ACCESSIBILITY: AccessibilityAutomationState = {
  enabled: false,
  whitelistEnabled: true,
  allowedPackages: [],
  alwaysAllowedPackages: [],
  passwordConfigured: false,
  automationRuntime: 'off',
  serviceStatus: 'off',
}

/**
 * 给可能长时间不返回的系统交互加超时兜底。
 * 只在“超时后可安全降级”的场景使用。
 */
function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T | null> {
  return new Promise(resolve => {
    const timer = window.setTimeout(() => resolve(null), milliseconds)
    promise.then(
      value => {
        window.clearTimeout(timer)
        resolve(value)
      },
      () => {
        window.clearTimeout(timer)
        resolve(null)
      },
    )
  })
}

/**
 * 把桥调用抛出的任意拒绝值规整成 `Error`，并**保留 `code`**。
 *
 * 两个约束必须同时满足：`prefer-promise-reject-errors` 要求拒绝值是 Error；但原生侧的
 * `CapacitorException` 未必是 Error 实例（见 [bridgedRuntimeCode] 的解释），
 * 而 [errorMessage] 正是靠 `'code' in error` 认出它的。直接 `new Error(reason)` 会把 code
 * 丢掉，用户看到的就从「运行时已关闭，旧连接已失效；已尝试重新连接，请再试一次」
 * 退化成一句通用失败文案——比原样透传更糟。
 */
function toErrorWithCode(reason: unknown): Error {
  if (reason instanceof Error) return reason
  const code = typeof reason === 'object' && reason !== null && 'code' in reason && typeof reason.code === 'string'
    ? reason.code
    : undefined
  return Object.assign(new Error(code ?? 'BRIDGE_CALL_FAILED'), code === undefined ? {} : { code })
}

/**
 * 超时即**失败**的桥调用包装。
 *
 * [withTimeout] 走的是「超时降级成 null」的路线，只适合调用方本来就把 null 当成正常结果
 * （权限询问被系统悄悄吞掉时就该按未授予处理）。启动链上的状态读取不能用那个口径：
 * 「读不到」必须是一条可见的错误，不能伪装成「没有状态」——否则门屏会在没有任何提示的
 * 情况下停在加载页。超时拒绝的错误带 `code`，由 [errorMessage] 统一翻成文案。
 */
function withBridgeTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(Object.assign(new Error('BRIDGE_TIMEOUT'), { code: 'BRIDGE_TIMEOUT' }))
    }, milliseconds)
    promise.then(
      value => {
        window.clearTimeout(timer)
        resolve(value)
      },
      error => {
        window.clearTimeout(timer)
        reject(toErrorWithCode(error))
      },
    )
  })
}

interface RuntimeUpdateSuggestion {
  installedVersion: string
  release: InstallableRelease
}

export function App() {
  const language = useLanguage()
  /**
   * 语言门禁的启动探测：本地没有语言记录时，先问原生再决定要不要弹门禁。
   *
   * 语言的**真值是原生偏好**，localStorage 只是缓存：清应用数据、WebView 数据被回收、
   * 存储被限制，都会让这里读不到，而用户其实早就选过。过去只认 localStorage，
   * 结果是「原生存着 en，界面却先弹一次语言门禁」；点保存失败时更是永远停在首启。
   *
   * 探测期间显示启动页而不是门禁：否则每次冷启动都会先闪一下选择框。
   */
  const [languageProbe, setLanguageProbe] = useState(() => readLanguage() === null)
  useEffect(() => {
    if (readLanguage() !== null) { setLanguageProbe(false); return }
    let cancelled = false
    void runtimeBridge.getAppLanguage()
      .then(state => {
        if (cancelled) return
        // configured=false 是真首启：原生只是回落到 zh-CN，不能替他做选择。
        if (state.configured && readLanguage() === null) return saveLanguage(state.language)
      })
      .catch(() => { /* 旧原生没有这条桥：按「没选过」处理，门禁照常询问。 */ })
      .finally(() => { if (!cancelled) setLanguageProbe(false) })
    return () => { cancelled = true }
  }, [])
  useEffect(() => { document.documentElement.lang = language ?? 'zh-CN' }, [language])
  /**
   * 输入法弹起时把界面整体让出被遮挡的高度（见 [observeKeyboardInset]）。
   *
   * 让位写成一个 CSS 变量而不是量某个输入框：终端页、设置页、对话框里的输入框都靠
   * `.app-shell` 的这条下内边距一起抬起来，输入区最下端就贴在输入法框上沿。
   */
  useEffect(() => observeKeyboardInset(
    window.visualViewport ?? undefined,
    inset => { document.documentElement.style.setProperty('--keyboard-inset', `${inset}px`) },
    () => window.innerHeight,
  ), [])
  const [navState, setNavState] = useState<{ view: AppView; dir: NavDirection }>({ view: ROOT_VIEW, dir: 'none' })
  const activeView = navState.view
  const navDir = navState.dir
  const headerRef = useRef<HTMLElement | null>(null)
  /**
   * 当前视图的同步真值：导航与历史回退都先改它再改状态。
   * 同一视图重复导航（例如启动成功后再次切到设置）由此判重，不会往历史里堆冗余记录。
   */
  const activeViewRef = useRef<AppView>(activeView)
  useEffect(() => {
    headerRef.current?.classList.remove('is-scrolled')
  }, [activeView])
  /**
   * 当前这条历史记录被压入时所在的视图，也就是真实的上一级。
   * 未知时为 null：历史回退/前进之后无法再知道相邻记录是谁。
   */
  const previousViewRef = useRef<AppView | null>(null)
  const [runtime, setRuntime] = useState<RuntimeState>(EMPTY_RUNTIME)
  const [settings, setSettings] = useState<RuntimeSettings | null>(null)
  /**
   * 主题页的「字号」控制整个应用界面：设置页、对话页与应用内终端一起缩放。
   * dsh 自己界面的字号仍由 dsh 自己设置，这里不碰它。
   */
  useEffect(() => {
    applyShellFontScale(settings?.terminalFontSize ?? SHELL_FONT_BASELINE_PX)
  }, [settings?.terminalFontSize])
  const [settingsReadStatus, setSettingsReadStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  /** 系统浏览器清单与选择；只在该页面需要，读不到时隐藏选择器。 */
  const [externalBrowsers, setExternalBrowsers] = useState<ExternalBrowserState | null>(null)
  const settingsReadRevision = useRef(0)
  const settingsPageReadPending = useRef(false)
  /**
   * 后台轮询的两件状态必须放在 ref 里，**不能放在 effect 闭包里**：
   * 这个 effect 的依赖里有若干 `useCallback`，桥调用引起的状态更新会让它们换标识、
   * 从而让 effect 重跑；闭包里的变量会随之被重置——「单飞」会静默失效，
   * 定时器也会被反复清掉再武装。放 ref 才能跨 effect 重跑保住语义。
   */
  const backgroundRefreshInFlight = useRef(false)
  const backgroundRefreshStartedAt = useRef(0)
  /**
   * 在途轮次的编号。
   *
   * 陈旧逃逸允许「上一轮还没结束就再发一轮」，于是多轮会同时在飞。结算时必须能分辨
   * 「我是被接管的那一轮，还是当前这一轮」，否则晚到的旧轮次会清掉新一轮的在途标志，
   * 单飞保护直接失效（真机上表现为请求一层层堆积）。
   */
  const backgroundRefreshRound = useRef(0)
  const backgroundPollTimer = useRef<number | null>(null)
  /**
   * 「一轮对话刚结束」的基线序号，来自原生侧 `turnCompletionSequence`。
   *
   * `null` 表示还没读到过：应用冷启动时这个序号往往已经不是 0（此前跑过若干轮），
   * 首次读到只记基线、不跳视图，否则每次打开应用都会被历史完成事件拽回对话界面。
   * 同一 WebView 对应同一原生进程，忽略晚到的旧序号，避免同一次完成重复切页。
   * 与轮询状态放在一起的原因相同：必须跨 effect 重跑保住，否则每次重跑都会退化成「首次读到」。
   */
  const lastTurnCompletionSequence = useRef<number | null>(null)
  /**
   * 设置区未保存的草稿。
   *
   * 它必须由 App 持有：设置首页与五个二级页是**不同的组件**，页内状态在切页时随卸载消失
   * —— 用户刚输入的 API Key 只要切一次页就再也找不回来。草稿放在设置区之上，
   * 区内所有页面共享同一份未保存内容。
   */
  const [settingsDraft, setSettingsDraft] = useState<SettingsDraft | null>(null)
  /**
   * 草稿的同步真值。
   *
   * 「离开这一页就保存」发生在组件卸载之后（页面 key 变化会重建 SettingsScreen），那时
   * React 状态还没传到回调里，所以写盘必须读这份 ref，而不是闭包里的 `settingsDraft`。
   */
  const settingsDraftRef = useRef<SettingsDraft | null>(null)
  settingsDraftRef.current = settingsDraft
  /**
   * 草稿里是否有用户尚未保存的输入。
   *
   * 为真时后台刷新（进入设置页时的重读、以及任何迟到的读取结果）**不覆盖**草稿：
   * 刷新是为了同步原生侧改动，绝不能把用户正在输入的内容（典型是 API Key）清掉。
   * 只在保存成功后复位：离开设置区**不再**复位，草稿要活到进程结束。
   *
   * 它只供回调判断（离开页面时要不要写盘），不再有可渲染的「保存」按钮，因此不需要镜像 state。
   */
  const settingsDraftDirty = useRef(false)
  const [settingsSavePending, setSettingsSavePending] = useState(false)
  const [settingsRestarting, setSettingsRestarting] = useState(false)
  const lastSettingsRestart = useRef<{ revision: number; errorCode?: string }>({ revision: 0 })
  const settingsRestartTimer = useRef<number | null>(null)
  const finishSettingsRestart = useCallback(() => {
    if (settingsRestartTimer.current === null) return
    window.clearTimeout(settingsRestartTimer.current)
    settingsRestartTimer.current = null
    setSettingsRestarting(false)
  }, [])
  /**
   * 把当前草稿写盘的回调。
   *
   * 用 ref 转一次，是因为「离开页面」的判定写在很靠前的 effect 里，而写盘函数要用到
   * 后面才定义的 `saveSettings`（`const`，在渲染期间还不存在）。渲染完成后赋值，
   * effect 执行时必然已经就绪。
   */
  const flushSettingsDraftRef = useRef<((options?: { background?: boolean }) => Promise<boolean>) | null>(null)
  /** 上一次渲染所在的设置页；用来判定「刚离开了哪一页」。 */
  const settingsPageRef = useRef<SettingsPage | null>(null)
  /** Incremented for each local edit so a late save cannot discard newer input. */
  const settingsDraftRevision = useRef(0)
  const [shizuku, setShizuku] = useState<ShizukuState>(EMPTY_SHIZUKU)
  const [accessibility, setAccessibility] = useState<AccessibilityAutomationState>(EMPTY_ACCESSIBILITY)
  // 启动、轮询和回前台共享读取代次，旧读数不能回滚白名单、密码保护或自动化状态。
  const accessibilityReadRevision = useRef(0)
  const [keepAlive, setKeepAlive] = useState<KeepAliveState>(EMPTY_KEEP_ALIVE)
  /** 只接受最新一轮后台状态读取，旧桥回包不能覆盖前台刚读到的状态。 */
  const keepAliveReadRevision = useRef(0)
  // 查询失败与「没有权限」分开记录，保留最近一次快照供开关关闭操作使用。
  const [overlayBall, setOverlayBall] = useState<OverlayBallState | null>(null)
  const [overlayBallUpdating, setOverlayBallUpdating] = useState(false)
  const overlayBallWriteInFlight = useRef(false)
  const overlayBallWriteGeneration = useRef(0)
  const [overlayBallReadFailed, setOverlayBallReadFailed] = useState(false)
  const overlayBallReadRevision = useRef(0)
  /**
   * 外置投递区状态。null 表示尚未读到快照（界面显示「未读取」，不给可点的按钮）；
   * [mailboxReadFailed] 单独记录读取失败，避免把「读取失败」显示成「投递区不可用」。
   */
  const [mailbox, setMailbox] = useState<MailboxState | null>(null)
  const [mailboxDirectory, setMailboxDirectory] = useState<MailboxDirectoryState | null>(null)
  const [mailboxDirectoryReadFailed, setMailboxDirectoryReadFailed] = useState(false)
  const [storageAccess, setStorageAccess] = useState<StorageAccessState | null>(null)
  /**
   * 目录白名单（访客内 `/mnt/user/<序号>` 的唯一来源）。与投递区同一套口径：
   * null 表示尚未读到快照，读取失败单独记录，绝不把「读取失败」显示成「没有目录」——
   * 后者会让用户以为自己的选择被清空了。
   */
  const [storageDirs, setStorageDirs] = useState<StorageDirsState | null>(null)
  const storageDirsRef = useRef<StorageDirsState | null>(null)
  const [mailboxReadFailed, setMailboxReadFailed] = useState(false)
  const [storageDirsReadFailed, setStorageDirsReadFailed] = useState(false)
  /**
   * 「文件管理」页当前浏览的根，以及共享目录那份目录快照。
   *
   * 子目录光标只取当前根匹配的快照；共享目录还保留宿主路径以识别被重新分配的槽位。
   */
  const [filesRoot, setFilesRoot] = useState<FilesRoot>({ kind: 'mailbox', root: 'inbox' })
  const filesRootRef = useRef(filesRoot)
  const filesDirectoryPath = useRef<string | undefined>(undefined)
  const filesViewWasOpen = useRef(false)
  const [storageDirectory, setStorageDirectory] = useState<StorageDirectoryState | null>(null)
  const [storageDirectoryReadFailed, setStorageDirectoryReadFailed] = useState(false)
  const [failedFilesDirectoryPath, setFailedFilesDirectoryPath] = useState<string>()
  const mailboxReadRevision = useRef(0)
  const mailboxDirectoryReadRevision = useRef(0)
  const storageDirectoryReadRevision = useRef(0)
  /**
   * 本次会话内最近一次导入/导出的结果。
   *
   * 只放在界面状态里，原生侧不保存历史：重进应用后显示为「本次会话还没有搬运」，
   * 而不是编造一份上一次的记录。
   */
  const [lastMailboxImport, setLastMailboxImport] = useState<MailboxImportResult | null>(null)
  const [lastMailboxExport, setLastMailboxExport] = useState<MailboxExportResult | null>(null)
  const [archiveTransfer, setArchiveTransfer] = useState<'import' | 'export' | null>(null)
  const archiveTransferInFlight = useRef(false)
  const [diagnostic, setDiagnostic] = useState<DiagnosticRead>(undefined)
  const diagnosticReadRevision = useRef(0)
  const readDiagnostic = useCallback(() => {
    const revision = ++diagnosticReadRevision.current
    setDiagnostic(undefined)
    void runtimeBridge.getDiagnosticLogState()
      .then(next => { if (revision === diagnosticReadRevision.current) setDiagnostic(next) })
      .catch(() => { if (revision === diagnosticReadRevision.current) setDiagnostic(null) })
  }, [])
  const [booting, setBooting] = useState(true)
  /**
   * 首次启动应用级免责条款门禁：未同意当前版本条款前阻止进入主界面与任何后台预启动；
   * 用户点「不同意并退出」时直接调用原生 exitApp 退出应用。
   */
  const [appDisclaimerOpen, setAppDisclaimerOpen] = useState(() => !isAppDisclaimerAcknowledged())
  const [disclaimerDeclined, setDisclaimerDeclined] = useState(false)
  /** 设置页「免责条款」入口触发的只读回看弹窗。 */
  const [disclaimerViewerOpen, setDisclaimerViewerOpen] = useState(false)
  const acceptAppDisclaimer = useCallback(() => {
    acknowledgeAppDisclaimer()
    setDisclaimerDeclined(false)
    setAppDisclaimerOpen(false)
  }, [])
  const declineAppDisclaimer = useCallback(() => {
    setDisclaimerDeclined(true)
    void runtimeBridge.exitApp().catch(() => {
      // 浏览器标签页或旧宿主无法自动关闭窗口时，保持门禁锁定并显示手动退出提示。
    })
  }, [])
  const openDisclaimerViewer = useCallback(() => {
    setDisclaimerViewerOpen(true)
  }, [])
  const [onboardingOpen, setOnboardingOpen] = useState(() => {
    try { return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === null } catch { return true }
  })
  /**
   * 首次进入 Android 应用前的权限说明与授权流程。
   *
   * 浏览器预览没有系统权限，不显示这层门禁；Android 上只显示一次，拒绝某项不会
   * 阻塞其它功能，之后仍可在各功能设置里单独补授权。
   */
  const [firstRunPermissionsOpen, setFirstRunPermissionsOpen] = useState(() => {
    if (!Capacitor.isNativePlatform()) return false
    try { return window.localStorage.getItem(FIRST_RUN_PERMISSIONS_STORAGE_KEY) === null } catch { return true }
  })
  const [busy, setBusy] = useState<string | null>(null)
  /**
   * Harness 版本安装/切换/删除等长操作是否还在跑。
   *
   * 这个状态必须活在 App 而不是版本页：用户离开版本页后操作不会停，原生生命周期锁仍被占着。
   * 首页与环境页据此提前禁用启动/修复；真正兜底的是原生 `startHarness` 的快速失败。
   */
  const { activity: harnessActivity, onActivityChange: onHarnessActivityChange } = useHarnessVersionActivity(runtimeBridge)
  const harnessVersionBusy = harnessActivity !== null
  const [runtimeVersionBusy, setRuntimeVersionBusy] = useState(false)
  /*
   * 读取 Harness 版本列表也占原生长操作闸门。它与安装/切换分开计数：
   * 组件卸载后读取结束仍要减掉，不能把仍在进行的安装误判成已结束。
   */
  const [harnessListBusy, setHarnessListBusy] = useState(0)
  const reportHarnessListBusy = useCallback((delta: 1 | -1) => {
    setHarnessListBusy(current => Math.max(0, current + delta))
  }, [])
  const versionOperationBusy = harnessVersionBusy || runtimeVersionBusy || harnessListBusy > 0
  const [notice, setNotice] = useState<Notice | null>(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [repairOpen, setRepairOpen] = useState(false)
  /**
   * 悬浮球 / 后台保持启动受阻时的权限指引弹窗。
   *
   * 由「保存后延迟复核」与「通知权限被拒」两个路径置位；服务确认运行或用户关闭后清空。
   * 不放具体错误字符串，只放 [PermissionGuide] 的受控判别值。
   */
  const [permissionGuide, setPermissionGuide] = useState<PermissionGuide | null>(null)
  /**
   * 待用户确认的运行时安装；`null` 表示没有待确认的安装。
   *
   * 只在**已经装过运行时**时才需要提醒（首次安装没有会话可丢、也没有旧 dsh 的会话格式问题，
   * 弹窗只会挡路）。`version` 只用于弹窗文案；已安装运行时的替换统一提示「已更新」。
   */
  const [pendingInstall, setPendingInstall] = useState<{ source?: RuntimeSource; version: string | null } | null>(null)
  const noticeId = useRef(0)
  const busyRef = useRef<string | null>(null)
  /**
   * 在途操作的令牌序号。
   *
   * 只用 `busyRef` 的字符串值判断「这次 `finally` 该不该释放锁」是不够的：同一个操作可以
   * 被点了两次（第一次被看门狗放行后用户再点一次），两轮的 id 字符串完全一样，
   * 晚到的第一轮 `finally` 会把第二轮的锁释放掉——界面看起来又能点，实际已有两个请求在飞。
   * 每次进入 `run()` 取一个新令牌，释放时比对令牌，才是真正的「只释放自己那把锁」。
   */
  const busyToken = useRef(0)
  const runtimeStateRevision = useRef(0)
  /**
   * 运行阶段与「用户是否点过停止」的记录。
   *
   * 运行环境会被 dsh 自己在空闲后停掉（profile 里 idleStopMinutes: 15），随后再被自动拉起，
   * 端口与临时凭据都会变。没有这段记录时，「自行停止」与「崩溃」在界面上完全一样。
   */
  const wasRunning = useRef(false)
  const stopRequested = useRef(false)
  const [lastStop, setLastStop] = useState<LastStopReason>('none')
  /**
   * 「打开应用时预启动服务」的执行记录。
   *
   * `settingSeen` 记上一次看到的值：只有「由关变开」才预启动，因此用户手动停止后相位回到
   * ready 不会把它重新拉起（那是「相位在变」，不是「设置刚变」）；用户在本次会话里打开
   * 开关则立刻生效，不必等下次冷启动。
   * `inFlight` 留着这次预启动的 promise，是为了让用户中途点开时**等**它，而不是并发再发一次
   * `startHarness`：原生对重复启动会立刻返回「还没运行」的快照，紧接着的打开就会报错。
   */
  const prewarmSettingSeen = useRef(false)
  const prewarmInFlight = useRef<Promise<RuntimeState | null> | null>(null)

  const notify = useCallback((message: string, tone: NoticeTone = 'info') => {
    noticeId.current += 1
    setNotice({ id: noticeId.current, message, tone })
    if (tone === 'success') {
      triggerHaptic('success')
    } else if (tone === 'error') {
      triggerHaptic('error')
    } else {
      triggerHaptic('light')
    }
  }, [])

  const terminalError = useCallback((message: string) => notify(message, 'error'), [notify])

  /**
   * 写入设置草稿。[dirty] 为假表示这次只改「正在看什么」（例如点击供应商卡片），
   * 草稿里的值没有变化，不应妨碍后台刷新同步。
   */
  const updateSettingsDraft = useCallback((update: (current: SettingsDraft) => SettingsDraft, dirty = true) => {
    if (dirty) {
      settingsDraftDirty.current = true
      settingsDraftRevision.current += 1
    }
    setSettingsDraft(current => (current === null ? current : update(current)))
  }, [])

  /**
   * 用落盘设置重建草稿并解除「未保存」标记。
   *
   * 只有两类调用点：**用户重新进入设置二级页**（他要看的是落盘值），以及用户主动保存成功后。
   * 重建只换落盘字段：用户本次会话输入过的凭据原样保留（界面显示为掩码），否则「保存成功后
   * 回到这一页，密钥框空着」会让人以为自己没填成功、白填一遍。
   *
   * 后台刷新**不得**走这里：重建会换掉用户眼前的输入框内容，正在键入的那一格会被清空、
   * 正在组合的输入法会被打断。后台只该刷新只读状态（见 [applyRefreshedSettings]）。
   */
  const resyncSettingsDraft = useCallback((next: RuntimeSettings) => {
    settingsDraftDirty.current = false
    settingsDraftRevision.current += 1
    setSettingsDraft(current => {
      const draft = draftFromSettings(next, current)
      // A successful save has applied every pending clear marker. Do not leave
      // the marker in memory, or the credential button will falsely stay dirty.
      return { ...draft, clearedProviders: [], clearedCustomProviders: [] }
    })
  }, [])

  /**
   * 只刷新只读状态、保留用户眼睛底下的输入。
   *
   * Harness 网页凭据状态是只读的（界面不提供改写入口），可以随时同步；其余字段一律以草稿为准。
   * 后台同步（前台恢复、窗口 focus）走这条路径 —— 用户没有动作，界面就不该有任何可见变化。
   */
  const refreshDraftPresence = useCallback((next: RuntimeSettings) => {
    setSettingsDraft(current => (current === null ? draftFromSettings(next) : {
      ...current,
      settings: {
        ...current.settings,
        harnessConfiguredModelProviders: next.harnessConfiguredModelProviders,
        harnessConfiguredCustomModelProviders: next.harnessConfiguredCustomModelProviders,
        deepSeekAccountConfigured: next.deepSeekAccountConfigured,
      },
    }))
  }, [])

  /**
   * Applies a fresh native snapshot without discarding unsaved form input.
   *
   * `rebuildDraft` 只给「用户刚进入设置二级页」用：那时他要看的是落盘值。后台刷新一律
   * 只是刷新只读状态，避免把正在编辑的输入框清空、把输入法的组合过程打断。
   */
  const applyRefreshedSettings = useCallback((next: RuntimeSettings, options?: { rebuildDraft?: boolean }) => {
    setSettings(next)
    if (options?.rebuildDraft === true && !settingsDraftDirty.current) {
      resyncSettingsDraft(next)
      return
    }
    refreshDraftPresence(next)
  }, [refreshDraftPresence, resyncSettingsDraft])

  const readSettings = useCallback(() => {
    const revision = ++settingsReadRevision.current
    void withBridgeTimeout(runtimeBridge.getSettings(), BOOT_STATE_TIMEOUT_MS)
      .then(next => {
        if (revision !== settingsReadRevision.current) return
        const pageRead = settingsPageReadPending.current
        settingsPageReadPending.current = false
        applyRefreshedSettings(next, { rebuildDraft: pageRead })
        if (pageRead) setSettingsReadStatus('idle')
      })
      .catch(() => {
        if (revision !== settingsReadRevision.current || !settingsPageReadPending.current) return
        settingsPageReadPending.current = false
        setSettingsReadStatus('failed')
      })
  }, [applyRefreshedSettings])

  const readAccessibility = useCallback(async (isActive: () => boolean) => {
    const revision = ++accessibilityReadRevision.current
    try {
      const next = await runtimeBridge.getAccessibilityAutomationState()
      if (!isActive() || revision !== accessibilityReadRevision.current) return
      // 服务状态和自动项也可能独立变化；内容全相同时才复用旧引用，避免轮询触发整页重绘。
      setAccessibility(previous => (
        previous.enabled === next.enabled &&
        previous.serviceStatus === next.serviceStatus &&
        previous.automationRuntime === next.automationRuntime &&
        previous.whitelistEnabled === next.whitelistEnabled &&
        previous.passwordConfigured === next.passwordConfigured &&
        previous.allowedPackages.length === next.allowedPackages.length &&
        previous.allowedPackages.every((value, index) => value === next.allowedPackages[index]) &&
        previous.alwaysAllowedPackages.length === next.alwaysAllowedPackages.length &&
        previous.alwaysAllowedPackages.every((value, index) => value === next.alwaysAllowedPackages[index])
          ? previous
          : next
      ))
    } catch {
      // 可选能力读取失败时保留上次状态，不阻塞启动或反复弹出提示。
    }
  }, [])

  const readOverlayBall = useCallback(async (isCurrent?: () => boolean) => {
    const revision = ++overlayBallReadRevision.current
    try {
      const next = await runtimeBridge.getOverlayBallState()
      if (revision === overlayBallReadRevision.current && !overlayBallWriteInFlight.current && (isCurrent?.() ?? true)) {
        // 值没变就不要写状态：桥调用给的是新引用，写进去 React 只会认为「变了」并重渲染整棵视图。
        setOverlayBall(previous => (previous !== null && sameSnapshot(previous, next) ? previous : next))
        setOverlayBallReadFailed(false)
      }
      return next
    } catch (error) {
      if (revision === overlayBallReadRevision.current && !overlayBallWriteInFlight.current && (isCurrent?.() ?? true)) setOverlayBallReadFailed(true)
      throw error
    }
  }, [])

  /**
   * 读取投递区、存储权限档与目录白名单。
   *
   * 三个载荷一起并行读：它们互相决定对方的显示 —— 投递区是否可用由「所有文件访问」决定，
   * 目录白名单能不能添加也由它决定，分开读会出现「显示需要授权但按钮可点」这类
   * 自相矛盾的瞬间。失败时清除旧快照并单独提示读取失败，旧权限不能继续授权写入。
   *
   * 三路用同一个版本号收口：它们是**一屏状态**，版本不一致就会出现「投递区是新的、
   * 白名单是旧的」这种半个屏幕的组合，比整体用上一批快照更难解释。
   */
  const readMailbox = useCallback(async (isCurrent?: () => boolean) => {
    const revision = ++mailboxReadRevision.current
    try {
      const [nextMailbox, nextStorage, nextDirs] = await withBridgeTimeout(Promise.all([
        runtimeBridge.getMailboxState(),
        runtimeBridge.getStorageAccessState(),
        runtimeBridge.getStorageDirs(),
      ]), BOOT_STATE_TIMEOUT_MS)
      if (revision === mailboxReadRevision.current && (isCurrent?.() ?? true)) {
        setMailbox(nextMailbox)
        setStorageAccess(nextStorage)
        storageDirsRef.current = nextDirs
        setStorageDirs(nextDirs)
        const root = filesRootRef.current
        if (!nextMailbox.available) {
          mailboxDirectoryReadRevision.current += 1
          setMailboxDirectory(null)
        }
        if (root.kind === 'storage' && !nextDirs.entries.some(entry => entry.guestPath === root.guestPath && entry.path === root.path && entry.available)) {
          storageDirectoryReadRevision.current += 1
          setStorageDirectory(null)
        }
        setMailboxReadFailed(false)
        setStorageDirsReadFailed(false)
      }
      return nextMailbox
    } catch (error) {
      if (revision === mailboxReadRevision.current && (isCurrent?.() ?? true)) {
        mailboxDirectoryReadRevision.current += 1
        storageDirectoryReadRevision.current += 1
        setMailbox(null)
        setStorageAccess(null)
        storageDirsRef.current = null
        setStorageDirs(null)
        setMailboxDirectory(null)
        setStorageDirectory(null)
        setMailboxReadFailed(true)
        setStorageDirsReadFailed(true)
      }
      throw error
    }
  }, [])

  /** 读取固定投递区根目录下的当前子目录；只接受桥接层返回的受控快照。 */
  const readMailboxDirectory = useCallback(async (root: MailboxRoot, subdirectory?: string, isCurrent?: () => boolean): Promise<MailboxDirectoryState> => {
    const revision = ++mailboxDirectoryReadRevision.current
    try {
      const next = await withBridgeTimeout(runtimeBridge.getMailboxDirectory(root, subdirectory), BOOT_STATE_TIMEOUT_MS)
      if (next.root !== root || next.path !== subdirectory) throw new Error('投递区目录响应与请求不一致')
      const selected = filesRootRef.current
      if (revision === mailboxDirectoryReadRevision.current && selected.kind === 'mailbox' && selected.root === root && (isCurrent?.() ?? true)) {
        setMailboxDirectory(next)
        setMailboxDirectoryReadFailed(false)
      }
      return next
    } catch (error) {
      const selected = filesRootRef.current
      if (revision === mailboxDirectoryReadRevision.current && selected.kind === 'mailbox' && selected.root === root && (isCurrent?.() ?? true)) {
        setMailboxDirectory(null)
        setMailboxDirectoryReadFailed(true)
        setFailedFilesDirectoryPath(subdirectory)
      }
      throw error
    }
  }, [])

  /**
   * 读取共享目录（白名单里某一条）下的当前子目录；只接受桥接层返回的受控快照。
   *
   * 与投递区那条结构相同但**不共用**：两条链路的修订号必须各自独立，否则用户在
   * 投递区里快速点几下就能把共享目录那次读取的结果丢掉（反之亦然）。
   */
  const readStorageDirectory = useCallback(async (guestPath: string, subdirectory?: string, isCurrent?: () => boolean): Promise<StorageDirectoryState> => {
    const revision = ++storageDirectoryReadRevision.current
    try {
      const next = await withBridgeTimeout(runtimeBridge.getStorageDirectory(guestPath, subdirectory), BOOT_STATE_TIMEOUT_MS)
      if (next.guestPath !== guestPath || next.path !== subdirectory) throw new Error('共享目录响应与请求不一致')
      const selected = filesRootRef.current
      const selectedEntry = selected.kind === 'storage'
        ? storageDirsRef.current?.entries.find(entry => entry.guestPath === selected.guestPath && entry.path === selected.path && entry.available)
        : undefined
      if (revision === storageDirectoryReadRevision.current && selected.kind === 'storage' && selected.guestPath === guestPath && selectedEntry?.path === selected.path && (isCurrent?.() ?? true)) {
        setStorageDirectory(next)
        setStorageDirectoryReadFailed(false)
      }
      return next
    } catch (error) {
      const selected = filesRootRef.current
      if (revision === storageDirectoryReadRevision.current && selected.kind === 'storage' && selected.guestPath === guestPath && (isCurrent?.() ?? true)) {
        setStorageDirectory(null)
        setStorageDirectoryReadFailed(true)
        setFailedFilesDirectoryPath(subdirectory)
      }
      throw error
    }
  }, [])

  const readCurrentFilesDirectory = useCallback(async (isCurrent: () => boolean = () => true) => {
    const request = readMailbox(isCurrent)
    const revision = mailboxReadRevision.current
    const next = await request
    if (revision !== mailboxReadRevision.current || !isCurrent()) return
    const root = filesRootRef.current
    const path = filesDirectoryPath.current
    const stillSelected = () => isCurrent() && filesRootRef.current === root && filesDirectoryPath.current === path
    if (root.kind === 'mailbox' && next.available) {
      await readMailboxDirectory(root.root, path, stillSelected).catch(() => {})
    } else if (root.kind === 'storage' && storageDirsRef.current?.entries.some(entry => entry.guestPath === root.guestPath && entry.path === root.path && entry.available)) {
      await readStorageDirectory(root.guestPath, path, stillSelected).catch(() => {})
    }
  }, [readMailbox, readMailboxDirectory, readStorageDirectory])

  // 授权可能发生在首次权限引导或其他页面，进入文件页时补读尚未取得的目录。
  useEffect(() => {
    const opened = activeView === 'files' && !filesViewWasOpen.current
    filesViewWasOpen.current = activeView === 'files'
    if (!opened || mailbox === null) return
    const directory = filesRoot.kind === 'mailbox' ? mailboxDirectory : storageDirectory
    if (directory === null) void readCurrentFilesDirectory().catch(() => {})
  }, [activeView, filesRoot, mailbox, mailboxDirectory, readCurrentFilesDirectory, storageDirectory])

  /**
   * 视图导航入口（取代直接调用裸的 setState）：只有视图真的变化才写历史并重渲染。
   */
  const setActiveView = useCallback((next: AppView) => {
    const current = activeViewRef.current
    if (current === next) return
    activeViewRef.current = next
    previousViewRef.current = current
    setNavState({ view: next, dir: navDirectionOf(current, next) })
    pushViewEntry(next, current)
  }, [])

  /**
   * 屏幕内返回按钮：回到上一级视图。
   *
   * 上一级正好就是目标视图时回退历史，而不是再压一条新记录 —— 否则历史会变成
   * 「主视图 → 设置 → 二级页 → 设置」，用户此后按系统返回键会被重新送回二级页。
   * 上一级不是目标视图时（例如从终端跳到设置首页）保持普通导航语义：压入目标视图。
   * 视图切换由回退后的 popstate 完成，与系统返回键走同一条路径。
   */
  const backToView = useCallback((target: AppView) => {
    if (previousViewRef.current !== target) {
      setActiveView(target)
      return
    }
    previousViewRef.current = null
    window.history.back()
  }, [setActiveView])

  /**
   * 历史回退与前进（系统返回键/返回手势、浏览器后退/前进按钮）只改变历史位置，
   * 这里把视图同步到历史所在的那条记录上。
   *
   * 刻意不在这里写新记录：回退过程中 pushState 会截断前进方向的历史并不断堆积记录，
   * 返回键就再也回不到真正的上一级。
   */
  useEffect(() => {
    // 应用始终从主视图启动（启动 Harness 的流程依赖主视图），首屏就把栈底记录校正成主视图：
    // WebView 恢复历史时地址可能残留上一次的片段，这里顺手清掉，避免视图与地址不一致。
    replaceViewEntry(activeViewRef.current)
    const handlePopState = (event: PopStateEvent): void => {
      const prev = activeViewRef.current
      const restored = viewFromHistoryState(event.state) ?? viewFromHash(window.location.hash) ?? ROOT_VIEW
      const restoredPrev = prevViewFromHistoryState(event.state)
      activeViewRef.current = restored
      previousViewRef.current = restoredPrev
      setNavState({ view: restored, dir: navDirectionOf(prev, restored) })
      // 记录无法识别时把地址拉回视图，避免出现「界面在主视图、地址停在二级页」。
      replaceViewEntry(restored, restoredPrev)
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  /**
   * 移动端屏幕左边缘右滑返回手势（Edge Swipe Back）：
   * 在非根视图（非 conversation）时，若触点从屏幕最左边缘（<= 30px）起手，
   * 且向右滑动超过 75px 且纵向偏差较小时，触发返回上一级并伴随轻微触感振动。
   */
  useEffect(() => {
    if (activeView === ROOT_VIEW || resetOpen || repairOpen || pendingInstall !== null || appDisclaimerOpen || disclaimerViewerOpen || onboardingOpen || firstRunPermissionsOpen) return

    let startX = 0
    let startY = 0
    let tracking = false

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return
      const touch = event.touches[0]
      if (touch.clientX <= 30) {
        startX = touch.clientX
        startY = touch.clientY
        tracking = true
      }
    }

    const handleTouchEnd = (event: TouchEvent) => {
      if (!tracking) return
      tracking = false
      if (event.changedTouches.length === 0) return
      const touch = event.changedTouches[0]
      const deltaX = touch.clientX - startX
      const deltaY = Math.abs(touch.clientY - startY)

      if (deltaX > 75 && deltaY < deltaX * 0.75) {
        triggerHaptic('light')
        if (activeView === 'settings') {
          backToView('conversation')
        } else if (activeView === 'plugins-import') {
          backToView('plugins')
        } else if (activeView === 'terminal') {
          backToView(previousViewRef.current ?? 'settings-device-shizuku')
        } else {
          const currentPage = settingsPageOf(activeView)
          const parentPage = currentPage === null ? undefined : SETTINGS_PAGE_META[currentPage].parent
          backToView(parentPage === undefined ? 'settings' : SETTINGS_PAGE_META[parentPage].view)
        }
      }
    }

    const handleTouchCancel = () => {
      tracking = false
    }

    window.addEventListener('touchstart', handleTouchStart, { passive: true })
    window.addEventListener('touchend', handleTouchEnd, { passive: true })
    window.addEventListener('touchcancel', handleTouchCancel, { passive: true })

    return () => {
      window.removeEventListener('touchstart', handleTouchStart)
      window.removeEventListener('touchend', handleTouchEnd)
      window.removeEventListener('touchcancel', handleTouchCancel)
    }
  }, [activeView, backToView, resetOpen, repairOpen, pendingInstall, appDisclaimerOpen, disclaimerViewerOpen, onboardingOpen, firstRunPermissionsOpen])

  /**
   * 「离开这一页就保存」。
   *
   * 判定单位是**设置页**：切到另一个二级/三级页、返回上级、回对话、系统返回键与边缘滑动
   * 返回，都会让 `activeView` 变化，从而落到这里。写盘读的是 [settingsDraftRef]（同步真值），
   * 因为下一个渲染里 SettingsScreen 会按新的 page 重建，闭包里的旧草稿已经拿不到了。
   *
   * 离开设置区时也走这条路：草稿不再随离开丢弃，用户填一半去对话、再回来接着填，
   * 这一份输入至少已经落盘，进程被回收也不会白填。
   */
  useEffect(() => {
    const nextPage = isSettingsView(activeView) ? settingsPageOf(activeView) : null
    const previousPage = settingsPageRef.current
    settingsPageRef.current = nextPage
    if (previousPage === null || previousPage === nextPage) return
    if (!settingsDraftDirty.current) return
    // 后台保存：用户已经在去别处的路上，不该再被一个前台进度占住界面。
    void flushSettingsDraftRef.current?.({ background: true })
  }, [activeView])

  /**
   * 被系统切到后台（含息屏）时也保存一次。
   *
   * 这是「离开页面」之外的兜底：用户可能再也不回这个应用，进程被回收时内存里的输入就没了。
   * 只是尽力而为 —— WebView 进入后台后桥调用可能被系统挂起，失败由用户回到应用时的重试承担。
   *
   * 不再要求「当前在设置区」：草稿活到进程结束，在对话页被切到后台时它同样需要落盘。
   */
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState !== 'hidden') return
      if (!settingsDraftDirty.current) return
      void flushSettingsDraftRef.current?.({ background: true })
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [])

  useEffect(() => {
    if (!settingsSavePending || archiveTransfer !== null || busy !== null || busyRef.current !== null || versionOperationBusy || settingsRestarting) return
    setSettingsSavePending(false)
    if (settingsDraftDirty.current) void flushSettingsDraftRef.current?.({ background: true })
  }, [archiveTransfer, busy, settingsSavePending, settingsRestarting, versionOperationBusy])

  useEffect(() => () => {
    if (settingsRestartTimer.current !== null) window.clearTimeout(settingsRestartTimer.current)
    settingsRestartTimer.current = null
  }, [])

  /**
   * 设置草稿的作用范围是**本次应用会话**，不再限定在设置区。
   *
   * 离开设置区（去对话、终端、文件）不再丢弃：用户填了一半跑去别处、再回来接着填，
   * 是这条需求的原话（「离开设置区即丢弃能不能改成退出应用丢弃」）。代价是内存里的
   * API Key 也跟着活到进程结束 —— 这是换「填过的密钥不会白填」付出的确定代价，
   * 界面只显示掩码，进程一结束就没了。真正落盘靠上面的 visibilitychange 兜底。
   *
   * 历史回退/前进可能不经 [openSettings] 直接把二级页恢复出来，这里用已有的设置快照
   * 补建一份草稿，避免页面一直停在「正在读取设置」。
   */
  useEffect(() => {
    if (isSettingsView(activeView) && settingsDraft === null && settings !== null) {
      setSettingsDraft(draftFromSettings(settings))
    }
  }, [activeView, settings, settingsDraft])

  useEffect(() => {
    if (notice === null) return
    const timer = window.setTimeout(() => setNotice(current => current?.id === notice.id ? null : current), 3600)
    return () => window.clearTimeout(timer)
  }, [notice])

  /**
   * 记录一次**实时**运行阶段变化：运行环境自行停止时给一次性提示。
   *
   * 为什么需要它：运行环境会被 dsh 自己在空闲后停掉（profile 里 idleStopMinutes: 15），
   * 随后又被自动拉起——端口与临时凭据都会变，旧会话接不回去。没有提示时，这种停止与
   * 崩溃在界面上完全一样。用户自己点过停止时不再提示（他知道自己做了什么），
   * 只在「上次停止」一行留下记录。
   *
   * 为什么只处理原生侧主动推送的阶段变化：状态快照（getState）可能落后于实际状态，
   * 用它判断「刚才还在运行、现在停了」会误报；推送到前端的阶段变化才是真正的实时信号。
   * `stopping` 是过渡态，等落到最终阶段再判定；`error` 与安装阶段不属于「自行停止」，
   * 由既有的错误与进度界面负责，这里只把「运行中」的标记清掉。
   */
  const noteLivePhase = useCallback((phase: RuntimePhase) => {
    if (phase === 'running') {
      wasRunning.current = true
      // 新一次运行开始时清掉上一次的停止意图，否则它会吃掉下一次自行停止的提示。
      stopRequested.current = false
      return
    }
    if (phase === 'stopping') return
    if (!wasRunning.current) return
    wasRunning.current = false
    const userRequested = stopRequested.current
    stopRequested.current = false
    if (phase !== 'ready') return
    setLastStop(userRequested ? 'user' : 'self')
    if (userRequested) return
    notify(t("运行环境已自行停止（可能是空闲自动停止）；点「打开 Harness」会重新启动，旧会话需要重新连接。"), 'info')
  }, [notify])

  /** 快照读取（挂载、启动、停止后的 getState）同样要维护「上一次是否在运行」，但它不触发提示。 */
  useEffect(() => {
    if (runtime.phase !== 'running') return
    wasRunning.current = true
    stopRequested.current = false
  }, [runtime.phase])

  useEffect(() => {
    let cancelled = false
    let removeProgress: (() => Promise<void>) | undefined
    let removeSettingsRestart: (() => Promise<void>) | undefined
    let progressRevision = 0
    let latestProgress: RuntimeProgress | undefined

    const progressHandlePromise = runtimeBridge.addRuntimeProgressListener(progress => {
      if (cancelled) return
      progressRevision += 1
      runtimeStateRevision.current += 1
      latestProgress = progress
      // 先判读这次阶段变化，再用它更新状态：自行停止的判定依赖更新前的「运行中」标记。
      noteLivePhase(progress.phase)
      setRuntime(current => mergeRuntimeProgress(current, progress))
    })
      .then(handle => {
        if (cancelled) return handle.remove()
        removeProgress = handle.remove
      })
      .catch(error => {
        if (!cancelled) notify(errorMessage(error), 'error')
      })

    void runtimeBridge.addSettingsHarnessRestartListener(({ state, errorCode }) => {
      if (cancelled) return
      lastSettingsRestart.current = { revision: lastSettingsRestart.current.revision + 1, errorCode }
      finishSettingsRestart()
      runtimeStateRevision.current += 1
      noteLivePhase(state.phase)
      setRuntime(state)
      if (errorCode !== undefined) notify(t("设置已保存，但 Harness 重启失败（{0}）", errorCode), 'error')
      const restartKeepAliveRevision = ++keepAliveReadRevision.current
      void runtimeBridge.getKeepAliveState()
        .then(next => { if (!cancelled && restartKeepAliveRevision === keepAliveReadRevision.current) setKeepAlive(next) })
        .catch(() => {})
    }).then(handle => {
      if (cancelled) return handle.remove()
      removeSettingsRestart = handle.remove
    }).catch(() => {})

    void (async () => {
      const revisionBeforeSnapshot = progressRevision
      const applySnapshot = (nextRuntime: RuntimeState) => {
        if (cancelled) return
        setRuntime(progressRevision === revisionBeforeSnapshot || latestProgress === undefined
          ? nextRuntime
          : mergeRuntimeProgress(nextRuntime, latestProgress))
      }
      const initialSnapshot = runtimeBridge.getState()
      try {
        applySnapshot(await withBridgeTimeout(initialSnapshot, BOOT_STATE_TIMEOUT_MS))
      } catch (error) {
        if (!cancelled) {
          setRuntime(current => ({ ...current, phase: 'error', errorCode: 'STATE_UNAVAILABLE' }))
          notify(errorMessage(error), 'error')
          // 旧控制器收尾可能超过门屏上限。等待原请求完成，但只替换这次初始化留下的错误。
          const revision = runtimeStateRevision.current
          const action = busyToken.current
          if (bridgedRuntimeCode(error) === 'BRIDGE_TIMEOUT') {
            void initialSnapshot.then(next => {
              if (cancelled || busyToken.current !== action) return
              setRuntime(current => current.errorCode === 'STATE_UNAVAILABLE' && runtimeStateRevision.current === revision
                ? next
                : current)
            }).catch(() => {})
          }
        }
      } finally {
        if (!cancelled) setBooting(false)
      }
    })()

    const initialSettingsRevision = settingsReadRevision.current
    void runtimeBridge.getSettings()
      .then(next => { if (!cancelled && initialSettingsRevision === settingsReadRevision.current) setSettings(next) })
      .catch(error => { if (!cancelled) notify(errorMessage(error), 'error') })

    void runtimeBridge.getShizukuState()
      .then(next => { if (!cancelled) setShizuku(next) })
      .catch(() => {
        // Shizuku 是可选能力，查不到状态绝不能阻塞 Harness 对话启动。
      })

    void readAccessibility(() => !cancelled)

    const initialKeepAliveRevision = ++keepAliveReadRevision.current
    void runtimeBridge.getKeepAliveState()
      .then(next => {
        if (cancelled || initialKeepAliveRevision !== keepAliveReadRevision.current) return
        setKeepAlive(next)
        // 用户已在系统设置里补齐权限/后台策略后返回时，关闭滞留的指引弹窗。
        setPermissionGuide(previous => (keepAliveGuideResolved(previous, next) ? null : previous))
      })
      .catch(() => {
        // 后台保持状态读取失败不阻塞界面：保持上一次的已知状态。
      })

    void readOverlayBall()
      .then(next => {
        if (cancelled) return
        setPermissionGuide(previous => (overlayGuideResolved(previous, next) ? null : previous))
      })
      .catch(() => {
        // 悬浮球属于可选能力，错误由设置页单独显示。
      })

    void readCurrentFilesDirectory(() => !cancelled)
      .catch(() => {
        // 投递区属于可选能力（无存储权限时是预期降级），错误由设置页单独显示。
      })

    readDiagnostic()

    return () => {
      cancelled = true
      diagnosticReadRevision.current += 1
      if (removeProgress !== undefined) void removeProgress()
      if (removeSettingsRestart !== undefined) void removeSettingsRestart()
      void progressHandlePromise
    }
  }, [finishSettingsRestart, noteLivePhase, notify, readAccessibility, readCurrentFilesDirectory, readDiagnostic, readOverlayBall])

  /*
   * 预启动本机服务（用户显式开启「打开应用时预启动服务」时才做）。
   *
   * 与那次被删掉的自动启动不同：这里**只拉起服务，不打开对话页面**，界面照旧停在启动器首页，
   * 用户仍要自己点「打开对话」。区别在于点下去时服务已经在跑，几乎立刻进入。
   *
   * 刻意不占用 `busy` 锁、不弹任何提示：预启动是后台准备，失败也不该在用户还没操作时弹错。
   * 失败时静默（原生已写诊断），用户点开时会走正常启动路径并看到真实错误。
   * 一个进程生命周期只尝试一次：依赖变化导致的反复重试会变成后台风暴。
   */
  useEffect(() => {
    if (booting || appDisclaimerOpen || onboardingOpen || firstRunPermissionsOpen || settings === null) return
    /*
     * 触发口径是「这项设置由关变开」，且**必须区分相位**（AGENTS.md §5）：
     *
     * 为什么按设置值而不是按相位：若只看「空闲 ready 就预启动」，用户手动点「停止」后相位
     * 回到 ready，效果会立刻把服务重新拉起来——用户刚关掉的东西自己又开了，比慢启动更糟。
     * 反过来，用户在本次会话里把开关打开时应该立刻生效，不必等下次冷启动，因此记下上一次
     * 的取值来区分「设置刚变」与「相位在变」。
     *
     * 「已触发」的记账时机在下面的资格判断**之后**：开关是在条件尚不成熟时被打开的（运行时还在
     * 下载解压、有待更新的运行时、还没配模型凭据）时，若先消费掉这次变更，等条件成熟也补不回来，
     * 用户开了开关却要等到下次冷启动才生效，而且全程没有任何提示。
     *
     * 例外是「服务已经在跑」：这时本来就没有要预启动的东西，而它恰恰是用户手动点「停止」之前的
     * 那次判定 —— 在此当场消费，之后相位回到 ready 时才不会把用户刚停的服务重新拉起。
     */
    const previous = prewarmSettingSeen.current
    // 关掉开关要当场复位：否则「关掉再打开」会被当成已经触发过，静默跳过。
    if (settings.prewarmHarness !== true) {
      prewarmSettingSeen.current = false
      return
    }
    if (previous === true) return
    /*
     * 服务已在运行：本次变更到此为止，当场记账。
     *
     * 这是「用户手动停止后不被重新拉起」的守卫：开机那次判定看到的相位是 running，若这里不消费，
     * 用户点「停止」把相位带回 ready 时，这次由关变开会被当成「条件尚未成熟、留着待触发」，
     * 于是刚被用户关掉的服务立刻又被预启动拉起。
     */
    if (runtime.phase === 'running') {
      prewarmSettingSeen.current = true
      return
    }
    /*
     * 其余未就绪条件（运行时下载解压、停止中、有待更新、还没配置模型凭据）都保留这次由关变开，
     * 等条件成熟的那次渲染再补做，用户不必等下次冷启动。
     *
     * 只在「已安装且空闲 ready」时预启动。用相位而不是 `installed` 判断：installed 还包含
     * running / stopping / 下载解压这些正在进行的状态，在那些状态下再发一次启动会与安装或停止
     * 竞态（原生会以 RUNTIME_BUSY 之类的错误收场），而预启动本该是静默的后台准备，不该制造失败。
     */
    if (runtime.phase !== 'ready') return
    // Harness 版本安装/切换期间原生生命周期锁被占着：预启动只会在启动入口被拒绝，
    // 这次由关变开留到操作结束后的渲染再触发（不消费 seen）。
    if (versionOperationBusy || settingsRestarting) return
    // 没有可投递的模型凭据时启动没有意义（含用户只在 Harness 内配过密钥的情况）。
    if (!hasConfiguredModelCredential(settings)) return
    // 资格齐了才记「已触发」：条件不满足的那几次渲染不消费这次变更。
    prewarmSettingSeen.current = true
    const attempt = runtimeBridge.startHarness()
      .then(next => {
        setRuntime(next)
        return next
      })
      .catch(() => null)
    prewarmInFlight.current = attempt
    /*
     * 落定后必须清空：它只是「还在飞的这次预启动」。留着已完成的 promise 会让之后
     * 「先停止、再打开」拿到**过期的 running 快照**，于是跳过 startHarness 直接打开，
     * 用户看到一条 NOT_RUNNING 错误——一次成功过的预启动反而把后来的打开搞坏了。
     */
    void attempt.finally(() => {
      if (prewarmInFlight.current === attempt) prewarmInFlight.current = null
    })
  }, [booting, appDisclaimerOpen, firstRunPermissionsOpen, versionOperationBusy, onboardingOpen, runtime, settings, settingsRestarting])

  useEffect(() => {
    let cancelled = false

    /**
     * Harness 的 Models 页面会直接更新访客内的凭据文件。MainActivity 恢复前台时重读设置，
     * 让原生侧识别到的「已配置」状态及时进入管理界面；用户正在编辑的草稿仍优先保留。
     */
    const refreshSettings = (): void => {
      if (document.visibilityState !== 'hidden') readSettings()
    }

    const refreshShizuku = (reportError = true): Promise<void> => {
      if (document.visibilityState === 'hidden') return Promise.resolve()
      return runtimeBridge.getShizukuState()
        .then(next => {
          // 值没变就返回上一个引用：React 据此跳过本次更新（连同整棵视图的渲染）。
          if (!cancelled) setShizuku(previous => (sameSnapshot(previous, next) ? previous : next))
        })
        .catch(error => { if (!cancelled && reportError) notify(errorMessage(error), 'error') })
    }
    const refreshAccessibility = (): Promise<void> => {
      if (document.visibilityState === 'hidden') return Promise.resolve()
      return readAccessibility(() => !cancelled)
    }
    /**
     * 一轮对话结束时把外壳切回对话界面（需求 5.6-F 里的「任务完成回到对话」）。
     *
     * 判定只用原生侧受理成功的累计序号：它由原生侧在真正受理一次「一轮结束」时才自增，
     * 被节流丢弃的通知**不**自增，因此这里不会因为重复上报而反复跳视图。
     *
     * 刻意只做视图切换，不额外弹提示：锁屏/通知栏那条通知由原生侧负责，
     * 而用户已经回到前台时，界面自己就是最直接的反馈。
     */
    const handleTurnCompletion = (sequence: number | undefined): void => {
      const value = typeof sequence === 'number' && Number.isFinite(sequence) && sequence > 0 ? Math.floor(sequence) : 0
      const previous = lastTurnCompletionSequence.current
      if (previous !== null && value <= previous) return
      lastTurnCompletionSequence.current = value
      if (previous === null || activeViewRef.current === 'conversation') return
      setActiveView('conversation')
    }
    // 后台保持状态同时轮询：前台服务可能被系统结束，需要通过原生端才能得知。
    const refreshKeepAlive = (): Promise<void> => {
      if (document.visibilityState === 'hidden') return Promise.resolve()
      const revision = ++keepAliveReadRevision.current
      return runtimeBridge.getKeepAliveState()
        .then(next => {
          if (cancelled || revision !== keepAliveReadRevision.current) return
          setKeepAlive(previous => (sameSnapshot(previous, next) ? previous : next))
          handleTurnCompletion(next.turnCompletionSequence)
          setPermissionGuide(previous => (keepAliveGuideResolved(previous, next) ? null : previous))
        })
        .catch(() => {
          // 轮询失败时保留上一次状态，不重复提示同一条错误。
        })
    }
    /**
     * 悬浮球状态同样在页面重新可见时重读：用户可能刚在系统设置里授予或撤销了
     * 「显示在其他应用上层」权限，也可能用悬浮球菜单在原生侧关掉了球。
     * 读取失败时保留上一次的已知值，不清零：清零会把「未知」显示成「已关闭」。
     */
    const refreshOverlayBall = (): Promise<void> => {
      if (document.visibilityState === 'hidden') return Promise.resolve()
      return readOverlayBall()
        .then(next => {
          setPermissionGuide(previous => (overlayGuideResolved(previous, next) ? null : previous))
        })
        .catch(() => {
          // 设置页保留查询失败提示，不在轮询中重复弹通知。
        })
    }
    /**
     * 投递区与目录白名单状态在页面重新可见时重读：用户很可能刚去系统设置里开启了
     * 「所有文件访问」、或者刚在系统文件管理器里删掉了一个已选目录，回到应用时必须
     * 立刻看到新状态而不是旧状态。
     * 刻意**不放进 5 秒轮询**：投递区读取会做一次真实写探测（FUSE 上 canWrite 不可信），
     * 白名单读取要对每条目录做一次真实 stat，两者都没必要每 5 秒跑一遍。
     */
    const refreshFiles = (): void => {
      if (document.visibilityState === 'hidden') return
      const isCurrent = () => !cancelled
      const read = activeViewRef.current === 'files' ? readCurrentFilesDirectory(isCurrent) : readMailbox(isCurrent)
      void read.catch(() => {
        // 文件页保留查询失败提示。
      })
    }
    /**
     * 后台状态轮询：**真正停表 + 单飞**（登记册 5.6-C）。
     *
     * 修复前的形态有两个问题，都不显眼但都是真的：
     *  1. `setInterval` 无条件每 5 秒触发一次，只有各个刷新器内部自查
     *     `visibilityState === 'hidden'` 才不至于发出桥调用。结果是**后台仍在每 5 秒唤醒一次 JS**，
     *     白白耗电；而且「后台不该轮询」这件事散落在四个刷新器里各写一遍，改一个漏一个。
     *  2. 没有单飞保护：某个请求慢于 5 秒（真机上安装/更新期间很常见）时，下一轮 tick 会再发一遍，
     *     请求会一层层堆积。
     *
     * 现在的做法：可见时才启动定时器、进入后台立刻 `clearInterval`；每轮把三路读取**合并**成一次
     * `Promise.allSettled`，上一轮没结束就跳过这一轮。单飞与定时器句柄都放在 ref 里，
     * 因此 effect 重跑不会把它们重置（这是第一版实现的缺陷，由单飞用例暴露出来）。
     *
     * 陈旧逃逸：真机上桥调用卡死时，`allSettled` 永远不会结束，单飞会把轮询**永久**停住。
     * 因此超过 [BACKGROUND_REFRESH_STALE_MS] 仍未结束时视为陈旧，允许下一轮重试。
     *
     * 仍未做（需要新增原生方法，等 Kotlin 侧空闲再做）：把三路桥调用合并成**一次**原生调用，
     * 减少 WebView ↔ 原生 的往返次数。当前只是把它们并发发出并统一收口。
     */
    const refreshBackgroundState = (): void => {
      if (document.visibilityState === 'hidden') return
      const now = Date.now()
      const stale = now - backgroundRefreshStartedAt.current > BACKGROUND_REFRESH_STALE_MS
      if (backgroundRefreshInFlight.current && !stale) return
      // 陈旧逃逸会让**两轮同时在飞**：给每轮编号，只有编号仍是最新的那一轮才有权清在途标志。
      // 否则先发的那轮晚到，会把新一轮的在途状态抹掉，单飞在原地失效——而这正是它唯一的作用。
      const round = ++backgroundRefreshRound.current
      backgroundRefreshInFlight.current = true
      backgroundRefreshStartedAt.current = now
      void Promise.allSettled([refreshShizuku(false), refreshAccessibility(), refreshKeepAlive(), refreshOverlayBall()])
        .then(() => {
          if (round === backgroundRefreshRound.current) backgroundRefreshInFlight.current = false
        })
    }
    const startPolling = (): void => {
      // 只有可见时才装表。首帧就处于后台（后台唤起、切前台的一瞬）时不必留下一个
      // 每 5 秒唤醒一次 JS 却每轮都早退的空转定时器；可见性变化或 focus 会把它重新武装。
      if (document.visibilityState === 'hidden') return
      if (backgroundPollTimer.current !== null) return
      backgroundPollTimer.current = window.setInterval(refreshBackgroundState, BACKGROUND_POLL_INTERVAL_MS)
    }
    const stopPolling = (): void => {
      if (backgroundPollTimer.current === null) return
      window.clearInterval(backgroundPollTimer.current)
      backgroundPollTimer.current = null
      // 停表同时清掉单飞标志并推进轮次：否则「后台停表期间发起的那一轮」会把回到前台后的
      // 第一轮吃掉；而那一轮晚到的结算也不该再去动新一轮的在途标志。
      backgroundRefreshRound.current += 1
      backgroundRefreshInFlight.current = false
    }
    const handleVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') {
        refreshSettings()
        void refreshShizuku()
        void refreshAccessibility()
        void refreshKeepAlive()
        void refreshOverlayBall()
        refreshFiles()
        startPolling()
      } else {
        // 停表：后台不轮询。回到前台时上面那一支会重新启动并立刻刷新一次。
        stopPolling()
      }
    }
    const handleFocus = (): void => {
      refreshSettings()
      void refreshShizuku()
      void refreshAccessibility()
      void refreshKeepAlive()
      void refreshOverlayBall()
      // focus 与 visibilitychange 不是同一条路径：部分 ROM 从系统设置返回时只发 focus。
      // 这里补一次武装，避免「没收到 visibilitychange」导致轮询永久停在停表状态。
      if (activeViewRef.current === 'files') refreshFiles()
      startPolling()
    }

    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    startPolling()
    return () => {
      cancelled = true
      stopPolling()
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [notify, readAccessibility, readCurrentFilesDirectory, readMailbox, readOverlayBall, readSettings, setActiveView])

  /**
   * 执行一个用户动作：互斥、提示、以及**卡死自救**。
   *
   * 互斥的意义是防止用户连点造成重复的原生操作；但它同时是一条单点故障链：
   * 只要有一次桥调用永不返回，`finally` 就永远不会执行，界面从此停在「处理中」，
   * 连退出都要靠杀进程。真机上这类卡死不是假设（`RUNTIME_CLOSED` 那组错误码就是
   * 为它准备的），所以这里加一道看门狗：
   *
   * - 到点后释放互斥并提示超时，**不**去取消底层请求（Capacitor 没有取消语义）；
   * - 超时使令牌失效；调用方在每次等待后检查令牌，迟到结果不再更新状态、提示或导航；
   * - 看门狗时长按操作性质给：普通动作 45 秒，安装/更新单独给 15 分钟（真实下载）。
   *
   * @param watchdogMs 看门狗时长；`null` 表示不设看门狗（仅限确实无上界的操作）。
   */
  /**
   * 跑一次带锁的操作。
   *
   * 返回值是「这次操作有没有真的跑完」：`false` 表示被别的操作挡下、或操作自己失败/超时。
   * 调用方（例如插件页的停止）要据此决定是宣布成功还是让用户重试——把提前退出说成成功，
   * 用户就会看到一个「已经停好了」的界面和一个其实还在跑的环境。
   */
  const run = useCallback(async (
    id: string,
    operation: (isCurrent: () => boolean) => Promise<void>,
    success?: string,
    guide?: PermissionGuide,
    watchdogMs: number | null = ACTION_WATCHDOG_MS,
  ): Promise<boolean> => {
    if (busyRef.current !== null) return false
    const token = ++busyToken.current
    const isCurrent = (): boolean => busyToken.current === token
    busyRef.current = id
    setBusy(id)
    /** 只有令牌仍是自己时才释放：晚到的旧轮次不许动新一轮的锁。 */
    const release = (): void => {
      if (busyToken.current !== token) return
      busyRef.current = null
      setBusy(null)
    }
    let watchdog: number | undefined
    const timeout = watchdogMs === null ? undefined : new Promise<void>(resolve => {
      watchdog = window.setTimeout(() => {
        if (busyToken.current !== token) return
        // 先释放再提示：提示本身会触发一次渲染，若此时 busy 还在，用户会看到
        // 「已提示超时、按钮却仍然是禁用的」这种自相矛盾的瞬间。
        release()
        busyToken.current += 1
        notify(runtimeErrorMessage('BRIDGE_TIMEOUT'), 'error')
        resolve()
      }, watchdogMs)
    })
    try {
      const pending = operation(isCurrent)
      if (timeout === undefined) {
        await pending
      } else {
        pending.catch(() => {})
        await Promise.race([pending, timeout])
      }
      // 超时之后 `busyToken` 已被推进，`isCurrent()` 为假：这种情况按「没跑完」回报。
      if (!isCurrent()) return false
      if (success !== undefined) notify(success, 'success')
      return true
    } catch (error) {
      // 超时之后才失败的错误不再重复提示：用户已经看到过那条超时说明。
      if (isCurrent()) {
        notify(errorMessage(error), 'error')
        // 权限类操作失败只弹一条会消失的 toast 不足以让用户自助修好：
        // 由调用方给出对应指引时，同时打开可跳转系统设置/Shizuku 的指引弹窗。
        if (guide !== undefined) setPermissionGuide(guide)
      }
      return false
    } finally {
      if (watchdog !== undefined) window.clearTimeout(watchdog)
      release()
    }
  }, [notify])

  /**
   * 安装/更新运行时：真正干活的那一步，只在用户确认过之后调用。
   *
   * `autoSnapshot` 是这次安装前自动备份会话的结论，必须如实报出来：
   * 安装本身成功不代表备份成功，反过来备份失败也不该把安装说成失败。
   */
  const performRuntimeInstall = useCallback((source: RuntimeSource | undefined, successMessage: string) => {
    void run('install', async isCurrent => {
      let result: RuntimeInstallResult
      try {
        result = await runtimeBridge.install(source)
      } catch (error) {
        if (!isCurrent()) return
        try {
          const next = await runtimeBridge.getState()
          if (isCurrent()) setRuntime(next)
        } catch {
          // 安装失败要保留；刷新运行时状态只是尽力而为，不要再覆盖这个错误。
        }
        throw error
      }
      if (!isCurrent()) return
      const next = await runtimeBridge.getState()
      if (!isCurrent()) return
      setRuntime(next)
      setPendingInstall(null)
      setActiveView('conversation')
      const outcome = result.autoSnapshot
      if (outcome === undefined) {
        notify(successMessage, 'success')
      } else if (outcome.status === 'created') {
        const evicted = outcome.evictedIds?.length ?? 0
        const backupMessage = evicted > 0
          ? t("安装前已自动备份数据（{0}）；为满足保留限制，已删除 {1} 份旧备份。", outcome.snapshotId ?? '', String(evicted))
          : t("安装前已自动备份数据（{0}）", outcome.snapshotId ?? '')
        notify(`${successMessage} · ${backupMessage}`, 'success')
      } else if (outcome.status === 'skipped') {
        notify(`${successMessage} · ${outcome.message ?? t("没有需要备份的数据，这次没有生成备份。")}`, 'info')
      } else {
        notify(`${successMessage} · ${t("自动数据备份失败：{0}", outcome.message ?? t("原因未提供"))}`, 'error')
      }
    }, undefined, undefined, INSTALL_WATCHDOG_MS)
  }, [notify, run, setActiveView])

  /**
   * 带提醒的安装入口：已经装过运行时先弹一次确认（讲清会丢什么、并说明会先备份会话），
   * 没装过就直接装——首次安装没有会话可丢，弹窗只会多一步。
   */
  const requestRuntimeInstall = useCallback((source: RuntimeSource | undefined, version: string | null) => {
    if (busyRef.current !== null) return
    if (runtime.phase === 'running' || runtime.phase === 'stopping') {
      notify(t("请先停止运行环境"), 'error')
      return
    }
    // 安装/修复与 Harness 版本操作共用原生生命周期锁：不在这里排队，直接说明原因。
    if (versionOperationBusy) {
      notify(t("版本操作正在进行，请等待完成后再安装或更新运行环境。"), 'error')
      return
    }
    // 运行组件不可用时原生第一件事就是拒绝（`RuntimeInstaller` 的前置检查会抛 RUNNER_UNAVAILABLE），
    // 所以不必发起一次注定失败的安装。这里当场按原因说明：设备架构不符，还是安装包缺运行器。
    if (!runtime.runnerAvailable) {
      notify(runnerIssueMessage(runtime), 'error')
      return
    }
    if (runtimeInstalled(runtime)) {
      setPendingInstall({ source, version })
      return
    }
    performRuntimeInstall(source, t("运行环境已安装"))
  }, [versionOperationBusy, notify, performRuntimeInstall, runtime])

  const installRuntime = useCallback(() => {
    requestRuntimeInstall(settings === null ? undefined : {
      manifestUrl: settings.manifestUrl,
      manifestSha256: settings.manifestSha256,
    }, null)
  }, [requestRuntimeInstall, settings])

  const installOnlineRuntime = useCallback((source: RuntimeSource, version: string) => {
    requestRuntimeInstall(source, version)
  }, [requestRuntimeInstall])

  /** 「更新运行环境」按钮：用 APK 内置的、带摘要校验的镜像。 */
  const requestRuntimeUpdate = useCallback(() => {
    requestRuntimeInstall({ manifestUrl: '', manifestSha256: '' }, null)
  }, [requestRuntimeInstall])

  const runtimeUpdateCheckVersion = !booting && language !== null && !appDisclaimerOpen && !onboardingOpen &&
    !firstRunPermissionsOpen && runtime.runnerAvailable && !runtime.updateAvailable
    ? runtime.installedVersion
    : undefined
  const [checkedRuntimeUpdate, setCheckedRuntimeUpdate] = useState<RuntimeUpdateSuggestion | null>(null)
  const [suggestedRuntimeUpdate, setSuggestedRuntimeUpdate] = useState<RuntimeUpdateSuggestion | null>(null)
  const onlineRuntimeUpdate = checkedRuntimeUpdate?.installedVersion === runtimeUpdateCheckVersion ? checkedRuntimeUpdate : null
  useEffect(() => {
    if (suggestedRuntimeUpdate && (activeView !== 'environment' || suggestedRuntimeUpdate.installedVersion !== runtime.installedVersion)) {
      setSuggestedRuntimeUpdate(null)
    }
  }, [activeView, runtime.installedVersion, suggestedRuntimeUpdate])
  useEffect(() => {
    if (runtimeUpdateCheckVersion === undefined) return
    const installedVersion = runtimeUpdateCheckVersion
    let active = true
    let checking = false
    let nextCheckAt = 0
    const check = async (): Promise<void> => {
      if (!active || checking || document.visibilityState === 'hidden' || Date.now() < nextCheckAt) return
      checking = true
      try {
        const { entries } = await runtimeBridge.checkRuntimeUpdate()
        const candidate = entries[0]
        nextCheckAt = Date.now() + RUNTIME_UPDATE_RECHECK_MS
        if (active) {
          setCheckedRuntimeUpdate(candidate?.manifestUrl && candidate.manifestSha256 && candidate.version !== installedVersion
            ? { installedVersion, release: { ...candidate, manifestUrl: candidate.manifestUrl, manifestSha256: candidate.manifestSha256 } }
            : null)
        }
      } catch {
        // 失败后恢复联网或再次回到前台即可重试。
      } finally {
        checking = false
      }
    }
    const recheck = () => { void check() }
    // 延后到微任务，让 StrictMode 首次挂载的清理先取消重复检查。
    void Promise.resolve().then(check)
    document.addEventListener('visibilitychange', recheck)
    window.addEventListener('focus', recheck)
    window.addEventListener('online', recheck)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', recheck)
      window.removeEventListener('focus', recheck)
      window.removeEventListener('online', recheck)
    }
  }, [runtimeUpdateCheckVersion])

  const repairRuntime = useCallback(() => {
    if (versionOperationBusy) {
      notify(t("版本操作正在进行，请等待完成后再修复运行环境。"), 'error')
      return
    }
    // 与安装同一条规则：缺运行器时原生必然拒绝，先按原因说清，别让按钮沉默。
    if (!runtime.runnerAvailable) {
      notify(runnerIssueMessage(runtime), 'error')
      return
    }
    void run('repair', async isCurrent => {
      let result: RuntimeInstallResult
      try {
        result = await runtimeBridge.repairRuntime()
      } catch (error) {
        if (!isCurrent()) return
        // 安装器在失败时会把运行时置为 error；刷新一次状态，避免设置页仍显示可启动的旧快照。
        try {
          const next = await runtimeBridge.getState()
          if (isCurrent()) setRuntime(next)
        } catch {
          // 保留原始修复错误，状态刷新只是尽力而为。
        }
        throw error
      }
      if (!isCurrent()) return
      const next = await runtimeBridge.getState()
      if (!isCurrent()) return
      setRuntime(next)
      const outcome = result.autoSnapshot
      const success = t("运行环境修复完成")
      if (outcome?.status === 'failed') {
        notify(`${success} · ${t("修复前自动备份失败：{0}", outcome.message ?? t("原因未提供"))}`, 'error')
      } else if (outcome?.status === 'created') {
        notify(`${success} · ${t("修复前已自动备份数据")}`, 'success')
      } else {
        notify(success, 'success')
      }
    }, undefined, undefined, INSTALL_WATCHDOG_MS)
  }, [versionOperationBusy, notify, run, runtime])

  const confirmPendingInstall = useCallback(() => {
    if (pendingInstall === null) return
    // 对话框打开后外部仍可能进入版本/运行时操作。这里不能静默 return：
    // 按钮看起来没反应，用户只会重复点击。
    if (busyRef.current !== null || versionOperationBusy) {
      notify(t("版本操作正在进行，请等待完成后再安装或更新运行环境。"), "error")
      return
    }
    if (runtime.phase === 'running' || runtime.phase === 'stopping') {
      notify(t("请先停止运行环境"), 'error')
      return
    }
    performRuntimeInstall(pendingInstall.source, t("运行环境已更新"))
  }, [pendingInstall, performRuntimeInstall, versionOperationBusy, notify, runtime.phase])

  /** 版本管理页读的三块数据：都只是读，失败由各自的区块自己显示。 */
  const loadSessionSnapshots = useCallback(() => runtimeBridge.getRuntimeSessionSnapshotState(), [])
  const createSessionSnapshot = useCallback(() => runtimeBridge.createRuntimeSessionSnapshot(), [])
  const restoreSessionSnapshot = useCallback((id: string) => runtimeBridge.restoreRuntimeSessionSnapshot(id), [])
  const deleteSessionSnapshot = useCallback((id: string) => runtimeBridge.deleteRuntimeSessionSnapshot(id), [])
  // 应用更新入口默认直连发布目录；原生仍保留缓存参数，供明确的缓存读取场景使用。
  const loadAppUpdate = useCallback((forceRefresh = true) => runtimeBridge.getAppUpdateState(forceRefresh), [])
  const loadAppUpdateLocal = useCallback(() => runtimeBridge.getAppUpdateLocalState(), [])
  const appUpdateReminder = useAppUpdateReminder(language !== null && !booting && !appDisclaimerOpen && !onboardingOpen && !firstRunPermissionsOpen, loadAppUpdate)
  const { changeChannel, dismiss: dismissAppUpdateReminder } = appUpdateReminder
  const setAppUpdateChannel = useCallback((channel: AppUpdateChannel) => changeChannel(() => runtimeBridge.setAppUpdateChannel(channel)), [changeChannel])
  const openAppUpdateInstallSettings = useCallback(() => runtimeBridge.openAppUpdateInstallSettings(), [])
  const openAppUpdate = useCallback(() => {
    dismissAppUpdateReminder()
    if (activeViewRef.current === 'versions-update') return
    if (activeViewRef.current === 'conversation') setActiveView('settings')
    // 保留父页，让系统返回键先回版本管理。
    setActiveView('versions')
    setActiveView('versions-update')
  }, [dismissAppUpdateReminder, setActiveView])

  const requestLauncherRuntimeUpdate = useCallback(() => {
    if (runtime.updateAvailable) {
      requestRuntimeUpdate()
      return
    }
    if (!onlineRuntimeUpdate) return
    void run('runtime-update-check', async isCurrent => {
      // 用户主动点更新时也检查启动器。每日提醒开关只影响提醒弹窗。
      const appUpdate = await withBridgeTimeout(loadAppUpdate(), BOOT_STATE_TIMEOUT_MS)
        .catch(() => withBridgeTimeout(loadAppUpdateLocal(), BOOT_STATE_TIMEOUT_MS).catch(() => null))
      if (!isCurrent() || activeViewRef.current !== 'conversation') return
      if (appUpdate?.available) {
        openAppUpdate()
      } else {
        setSuggestedRuntimeUpdate(onlineRuntimeUpdate)
        setActiveView('settings')
        setActiveView('environment')
      }
    })
  }, [loadAppUpdate, loadAppUpdateLocal, onlineRuntimeUpdate, openAppUpdate, requestRuntimeUpdate, run, runtime.updateAvailable, setActiveView])

  /**
   * 真正的打开流程。
   *
   * 用户跳过填写模型 API 与 API Key 时不再拦截，允许直接进入 Harness 后再登录账号或配置模型供应商。
   */
  const openHarness = useCallback((sessionId?: string) => {
    if (busyRef.current !== null || settingsRestartTimer.current !== null) return
    /*
     * Harness 版本安装/切换期间不要放启动请求过桥：
     * 原生虽然已经会快速失败，但界面这一层先挡住能避免一次「操作正在进行」的报错，
     * 也覆盖按钮状态尚未刷新（或从别的入口）就点下来的情况。
     */
    if (versionOperationBusy) {
      notify(t("版本操作正在进行，请等待完成后再打开对话。"), 'error')
      return
    }
    /*
     * 只认字符串会话标识。`onClick={onLaunch}` 这种裸传写法会把 React 合成事件当成
     * `sessionId` 递进来，而事件对象持有指向 Fiber 的循环引用：过桥序列化时抛出
     * `TypeError: Converting circular structure to JSON`，打开请求就此断在半路，
     * 界面停在「正在进入对话」直到看门狗超时。类型声明写的是 `() => void`，
     * 编译器看不见这条缝，只能在这里兜住。
     */
    const targetSessionId = typeof sessionId === 'string' && sessionId.trim() !== '' ? sessionId.trim() : undefined
    const token = ++busyToken.current
    busyRef.current = 'launch'
    setBusy('launch')
    void (async () => {
      let launchRuntime = runtime
      /*
       * 打开序列。抽成函数是为了让「失败后重连一次」走的是**同一条**路径：
       * 抄一遍重试分支，迟早出现「重试时漏掉了 getKeepAliveState，或在重试成功时仍然弹了错误提示」
       * 这类只在罕见路径上才暴露的漂移。
       */
      const launchSequence = async (): Promise<void> => {
        let nextRuntime = launchRuntime
        /*
         * 预启动还在路上时**等它**，而不是再发一次 startHarness：原生对重复启动会立刻返回
         * 「还没运行」的快照，紧接着的打开就会报 HARNESS_NOT_RUNNING——用户明明点了打开，
         * 却收到一条错误，正是预启动最该避免的体验。等到了就用它的结果，等不到（失败/取消）
         * 就照常自己启动一次。
         */
        const warming = prewarmInFlight.current
        if (warming !== null) {
          prewarmInFlight.current = null
          try {
            // 必须有上限：预启动卡死时不能让「点了打开」跟着无限挂起。
            const warmed = await withBridgeTimeout(warming, HARNESS_START_TIMEOUT_MS)
            if (warmed !== null && warmed.phase === 'running') {
              launchRuntime = warmed
              nextRuntime = warmed
            }
          } catch {
            // 预启动超时/失败：照常自己启动一次，失败原因由这次启动来交代。
          }
        }
        if (nextRuntime.phase !== 'running') {
          nextRuntime = await withBridgeTimeout(runtimeBridge.startHarness(), HARNESS_START_TIMEOUT_MS)
          launchRuntime = nextRuntime
          setRuntime(nextRuntime)
        }
        // HarnessActivity 覆盖在 MainActivity 之上；把设置留在底页，原生"管理"按钮
        // 就能回到正确的管理界面，而不是覆盖 HarnessActivity。
        setActiveView('settings')
        await withBridgeTimeout(runtimeBridge.openHarness(targetSessionId), ACTION_WATCHDOG_MS)
        // 先打开页面，再刷新可选状态，避免它抢占原生运行时锁。
        const openedKeepAliveRevision = ++keepAliveReadRevision.current
        void runtimeBridge.getKeepAliveState()
          .then(next => { if (openedKeepAliveRevision === keepAliveReadRevision.current) setKeepAlive(next) })
          .catch(() => { /* 保留上一次已知状态。 */ })
      }

      /** 陈旧句柄的恢复代价：刷新一次状态，成功才让用户看得见。失败保持原样，不打断启动失败的主线。 */
      const recoverFromClosedRuntime = async (): Promise<void> => {
        try {
          launchRuntime = await withBridgeTimeout(runtimeBridge.getState(), BOOT_STATE_TIMEOUT_MS)
          setRuntime(launchRuntime)
        } catch {
          // 刷新只是重连前的准备；刷不动就按原样重试，失败原因仍由原来的错误来交代。
        }
      }

      try {
        try {
          await launchSequence()
        } catch (error) {
          /*
           * `RUNTIME_CLOSED` 是**唯一**值得自动重试的码，而且只重试一次。
           *
           * 为什么单独放行它：这个码的含义是「句柄所指向的插件实例已经不在了」，而
           * WebView 插件实例销毁与进程级运行时控制器释放是**两件事**——前者刚发生时后者
           * 往往还活着。也就是说此刻的失败多半是「拿着刚失效的句柄问了一次」，
           * 重连一次就能拿到新实例，用户不必自己再点一次「重新连接」。
           *
           * 为什么其他码一次都不重试：它们描述的失败重试一次只会得到同样的结果
           * （下载失败、架构不兼容、没有安装运行时……），多试一次只是让用户多等一轮，
           * 还会把真正的失败原因往后拖。这里刻意**不**做「任何错误都重试」的通用退避。
           *
           * 为什么必须有上限：真机上 `RUNTIME_CLOSED` 曾经三连出现。启动失败时若不加约束地
           * 重试，界面会陷进「一直连不上、一直重连」，连带 busy 永远不释放——比直接报错更糟。
           */
          if (bridgedRuntimeCode(error) !== 'RUNTIME_CLOSED') throw error
          await recoverFromClosedRuntime()
          await launchSequence()
        }
      } catch (error) {
        setActiveView('conversation')
        // 错误后的状态刷新不能阻止释放打开按钮，尤其是桥本身无响应时。
        const revision = runtimeStateRevision.current
        void withBridgeTimeout(runtimeBridge.getState(), BOOT_STATE_TIMEOUT_MS)
          .then(next => {
            // 新操作或实时进度一旦到达，旧失败请求的快照就不再具有覆盖权。
            if (busyToken.current === token && runtimeStateRevision.current === revision) setRuntime(next)
          })
          .catch(() => { /* 保留上一次已知状态。 */ })
        notify(errorMessage(error), 'error')
      } finally {
        if (busyToken.current === token) {
          busyRef.current = null
          setBusy(null)
        }
      }
    })()
  }, [versionOperationBusy, notify, runtime, setActiveView])

  /** 打开 Harness 入口：不再因为未在启动器中填写模型 API 与 API Key 而拦截。 */
  const launchHarness = useCallback((sessionId?: string) => openHarness(sessionId), [openHarness])

  /** 「模型与密钥」页的直接进入入口，与常规入口共用同一套打开流程。 */
  const launchHarnessConfirmed = useCallback((sessionId?: string) => openHarness(sessionId), [openHarness])

  /*
   * 这里原本有一条「打开应用就自动进 Harness」的 effect，靠设置里的 `autoLaunch`
   * 判断，而原生存储把它写死成 true——于是没有开关也会直接跳进 Harness，冷启动
   * 还会占住忙锁，用户从 Harness 返回后点不回来。
   * 入口只留用户显式点击：开机停在对话门禁页，`打开 Harness` 才是唯一开门动作。
   */

  const openSettings = useCallback((page: SettingsPage) => {
    if (isSupportPage(page) || page === 'versions' || SETTINGS_PAGE_META[page].parent === 'versions') {
      setActiveView(SETTINGS_PAGE_META[page].view)
      return
    }
    // 最新设置读完之前不展示可编辑的旧草稿，避免迟到响应清空刚输入的内容。
    settingsPageReadPending.current = true
    setSettingsReadStatus('loading')
    readSettings()
    void readOverlayBall()
      .catch(() => {
        // 悬浮球查询失败不阻塞其他设置。
      })
    setActiveView(SETTINGS_PAGE_META[page].view)
  }, [readOverlayBall, readSettings, setActiveView])

  /** 更新诊断日志采集开关与保留天数；原生侧会再次夹取保留范围。 */
  const saveDiagnosticSettings = useCallback((enabled: boolean, retentionDays: number, includeHarnessLog: boolean) => {
    return run('diagnostic-settings', async isCurrent => {
      const next = await runtimeBridge.setDiagnosticLogSettings(enabled, retentionDays, includeHarnessLog)
      if (isCurrent()) setDiagnostic(next)
    })
  }, [run])

  /**
   * 导出诊断日志：导出后交给系统分享面板。
   * 用户取消分享不算失败，因此这里吞掉分享相关的拒绝，只在真正导出失败时提示。
   */
  const shareDiagnostic = useCallback(() => {
    void run('diagnostic-share', async isCurrent => {
      try {
        const result = await runtimeBridge.shareDiagnosticLog()
        if (!isCurrent()) return
        setDiagnostic(result)
        notify(t("诊断日志已导出：{0}", result.fileName), 'success')
      } catch (error) {
        if (!isCurrent()) return
        const next = await runtimeBridge.getDiagnosticLogState()
        if (isCurrent()) setDiagnostic(next)
        throw error
      }
    })
  }, [notify, run])

  const openExternalHarness = useCallback(() => {
    if (settingsRestartTimer.current !== null) return
    void run('harness-external-browser', async () => {
      await runtimeBridge.openHarnessExternal()
    }, t("已在系统浏览器中打开"))
  }, [run])

  /**
   * 系统浏览器清单只在进入该页面时读取。
   *
   * 这是一次包管理查询，管理首页不需要它；读失败时隐藏选择器即可，
   * 「用系统浏览器打开」仍会按系统选择器工作，不阻断入口。
   */
  useEffect(() => {
    if (settingsPageOf(activeView) !== 'runtime-network') return
    let current = true
    runtimeBridge.getExternalBrowsers().then(next => {
      if (current) setExternalBrowsers(next)
    }).catch(() => {
      if (current) setExternalBrowsers(null)
    })
    return () => { current = false }
  }, [activeView])

  const selectExternalBrowser = useCallback((packageName: string | null) => {
    void run('external-browser-select', async () => {
      await runtimeBridge.setExternalBrowser(packageName)
      setExternalBrowsers(previous => previous === null ? previous : { ...previous, selected: packageName })
    }, t("默认浏览器已更新"))
  }, [run])

  const clearDiagnostic = useCallback(() => {
    void run('diagnostic-clear', async isCurrent => {
      const next = await runtimeBridge.clearDiagnosticLog()
      if (isCurrent()) setDiagnostic(next)
    }, t("诊断日志已清空"))
  }, [run])

  /**
   * 读取访客进程输出尾部。
   *
   * 只由诊断页的折叠区块在展开时调用：进入设置页不读取，避免把可能含会话内容的
   * 文本无谓地带进界面。引用保持稳定，折叠区块的副作用不会因此重复触发。
   */
  const loadHarnessLog = useCallback(
    (maxBytes?: number) => runtimeBridge.getHarnessLog({ maxBytes }),
    [],
  )

  /**
   * 读取诊断日志正文窗口。
   *
   * 与状态读取不同，这里会带回日志正文（受控字段），因此同样只在折叠区块展开时才调用；
   * 正文不含 URL、凭据、终端内容或用户数据，读进界面不构成新的泄露面。
   */
  const loadDiagnosticLog = useCallback(
    (maxBytes?: number) => runtimeBridge.readDiagnosticLog({ maxBytes }),
    [],
  )

  /**
   * 运行运行时自检。
   *
   * 与日志面板同样的按需原则：只在用户点「运行自检」或「修复运行时权限」时调用，
   * 进入设置页不自动跑（自检要进访客逐环探测，代价不低）。引用保持稳定，区块的点击不会因此重建。
   */
  const runSelfCheck = useCallback(
    (operation: SelfCheckOperation) => runtimeBridge.runRuntimeSelfCheck(operation),
    [],
  )

  /**
   * 运行时版本列表：只读的轻量查询（原生侧读清单与包描述），进页面即读。
   *
   * 与自检不同，这里不启动访客进程，所以不需要「按需触发」那条纪律；
   * 引用保持稳定，版本区块不会因为父组件重渲染而反复拉取。
   */
  const loadRuntimeVersions = useCallback(() => runtimeBridge.getRuntimeVersions(), [])

  /** 切换运行时版本（支持 previous、bundled 或版本库条目 ID）。 */
  const switchRuntimeVersion = useCallback(
    (target: string) => runtimeBridge.switchRuntimeVersion(target),
    [],
  )

  /** 删除上一版本或版本库中的历史版本。 */
  const deleteRuntimeVersion = useCallback(
    (target: string) => runtimeBridge.deleteRuntimeVersion(target),
    [],
  )

  /** 切换成功后重新读运行时状态：已安装版本与阶段都变了，不能沿用旧值。 */
  const refreshRuntimeState = useCallback(async () => {
    const revision = ++runtimeStateRevision.current
    const next = await withBridgeTimeout(runtimeBridge.getState(), BOOT_STATE_TIMEOUT_MS)
    if (runtimeStateRevision.current === revision) setRuntime(next)
  }, [])

  /**
   * 停止运行环境。`returnToSettings` 决定停完回不回设置首页：
   * 版本管理页停机后留在原处。插件页依赖这里回写的运行阶段解锁管理操作。
   *
   * 停止的**最终阶段只存在于这次调用的返回值里**：原生只在开始停时推一次 `stopping`
   * 事件，收尾（`refreshIdle`）不再推事件。所以任何调用方都必须走这里、由外壳写回快照；
   * 直接调 `bridge.stopRuntime()` 再把返回值丢掉，顶部阶段徽章会永远停在「正在停止」。
   */
  const stopRuntimeAction = useCallback(async (returnToSettings: boolean): Promise<boolean> => {
    // 先记下「这次停止由本应用发起」：阶段变化可能早于桥接返回，晚记会把显式停止误报成自行停止。
    stopRequested.current = true
    // 等 `run` 收口再返回：插件页要等「真的停完」才解锁管理，不能自己先宣布已停止。
    return run('stop', async isCurrent => {
      const next = await runtimeBridge.stopRuntime()
      if (!isCurrent()) return
      setRuntime(next)
      // 即使原生侧没有推送阶段变化，用户主动停止也要在「上次停止」里留下记录。
      setLastStop('user')
      // 显式停止已撤销前台服务，辅助状态后台回填，不占用操作按钮。
      const stoppedKeepAliveRevision = ++keepAliveReadRevision.current
      void runtimeBridge.getKeepAliveState()
        .then(latest => { if (isCurrent() && stoppedKeepAliveRevision === keepAliveReadRevision.current) setKeepAlive(latest) })
        .catch(() => { /* 保留上一次已知状态。 */ })
      if (returnToSettings) setActiveView('settings')
    }, t("运行环境已停止"))
  }, [run, setActiveView])

  const stopRuntime = useCallback(() => { void stopRuntimeAction(true) }, [stopRuntimeAction])
  const stopRuntimeForVersions = useCallback(() => { void stopRuntimeAction(false) }, [stopRuntimeAction])

  const confirmReset = useCallback(() => {
    // 重置同样会停掉正在运行的运行时：这也是用户在本应用里主动发起的停止。
    stopRequested.current = true
    triggerHaptic('warning')
    void run('reset', async isCurrent => {
      const { autoSnapshot, snapshotReceiptInvalid, ...next } = await runtimeBridge.reset('RESET_RUNTIME')
      if (!isCurrent()) return
      setRuntime(next)
      setResetOpen(false)
      setActiveView('conversation')
      const message = t('运行环境已重置')
      if (snapshotReceiptInvalid) {
        notify(`${message} · ${t('无法确认重置前的备份结果，请在数据备份中核对')}`, 'info')
      } else if (autoSnapshot?.status === 'failed') {
        notify(`${message} · ${t('自动数据备份失败：{0}', autoSnapshot.message ?? t('原因未提供'))}`, 'error')
      } else if (autoSnapshot?.status === 'skipped') {
        notify(`${message} · ${t('重置前已跳过备份：{0}', autoSnapshot.message ?? t('原因未提供'))}`, 'info')
      } else {
        notify(autoSnapshot?.status === 'created' ? `${message} · ${t('重置前已自动备份数据')}` : message, 'success')
      }
      // 重置确认框立即关闭，不等待可选的保活状态回读。
      const resetKeepAliveRevision = ++keepAliveReadRevision.current
      void runtimeBridge.getKeepAliveState()
        .then(latest => { if (isCurrent() && resetKeepAliveRevision === keepAliveReadRevision.current) setKeepAlive(latest) })
        .catch(() => { /* keep the last known auxiliary state */ })
    })
  }, [notify, run, setActiveView])

  /**
   * 已经落盘的凭据值。
   *
   * 保存不再清空输入框（清空会让用户以为刚打的字被吞掉），代价是这份原文还留在草稿里。
   * 值没再变过就不必重传：下一次保存（手动保存也算）把已落盘的条目剔掉，既不丢输入、
   * 也不重复提交同一份密钥。用户点「清除密钥」时把对应条目删掉，否则清完再填回同一个值
   * 会被误判成「已经落盘」而永远提交不上去。
   */
  const settledCredentials = useRef<SettledCredentialsSnapshot>({
    providers: {}, custom: {},
  })

  const saveSettings = useCallback(async (
    nextSettings: RuntimeSettingsUpdate,
    options?: { background?: boolean },
  ): Promise<boolean> => {
    const background = options?.background === true
    const draftRevisionAtStart = settingsDraftRevision.current
    const settled = settledCredentials.current
    const { providerApiKeys, customProviderApiKeys, ...restSettings } = nextSettings
    // 剔掉「已落盘且没再改动」的凭据：输入框里留着那份原文只是为了不让用户以为字丢了。
    // 手动保存也走这条路 —— 草稿里的密钥活到进程结束，不剔掉就会每点一次「保存」重传一遍。
    const pendingProviders = providerApiKeys === undefined ? undefined : omitSettled(providerApiKeys, settled.providers)
    const pendingCustom = customProviderApiKeys === undefined ? undefined : omitSettled(customProviderApiKeys, settled.custom)
    const payload: RuntimeSettingsUpdate = {
      ...restSettings,
      ...(pendingProviders === undefined || Object.keys(pendingProviders).length === 0
        ? {} : { providerApiKeys: pendingProviders }),
      ...(pendingCustom === undefined || Object.keys(pendingCustom).length === 0
        ? {} : { customProviderApiKeys: pendingCustom }),
    }
    let savedSuccessfully = false
    await run(background ? AUTOSAVE_BUSY_ID : 'save-settings', async isCurrent => {
      const restartRevision = lastSettingsRestart.current.revision
      const { restartPending, restartErrorCode, ...saved } = await runtimeBridge.saveSettings(payload)
      if (!isCurrent()) return
      savedSuccessfully = true
      setSettings(saved)
      // 仅在清除成功后忘记原快照。失败或被拒时，原凭据仍然有效。
      for (const id of nextSettings.clearProviderApiKeys ?? []) delete settled.providers[id]
      for (const id of nextSettings.clearCustomProviderApiKeys ?? []) delete settled.custom[id]
      if (pendingProviders !== undefined && Object.keys(pendingProviders).length > 0) {
        settled.providers = { ...settled.providers, ...pendingProviders }
      }
      if (pendingCustom !== undefined && Object.keys(pendingCustom).length > 0) {
        settled.custom = { ...settled.custom, ...pendingCustom }
      }
      const configuredCustom = saved.configuredCustomModelProviders ?? saved.customModelProviders?.map(provider => provider.id)
      if (configuredCustom !== undefined) {
        for (const id of Object.keys(settled.custom)) {
          if (!configuredCustom.includes(id)) delete settled.custom[id]
        }
      }
      if (settingsDraftRevision.current !== draftRevisionAtStart) {
        // The user edited the form while this request was in flight. Keep those
        // edits and only refresh the read-only Harness credential status.
        applyRefreshedSettings(saved)
      } else if (background) {
        // 后台保存是「离开页面 / 切后台」触发的：只解除「未保存」，不重建草稿。
        settingsDraftDirty.current = false
        settingsDraftRevision.current += 1
        applyRefreshedSettings(saved)
        setSettingsDraft(current => current === null ? current : {
          ...current,
          clearedProviders: [],
          clearedCustomProviders: [],
        })
      } else {
        // 用户主动保存：以落盘值为准重建草稿（含清空 API Key 输入框），否则旧草稿会在
        // 下一次后台刷新时把刚保存的值反向覆盖回去。
        resyncSettingsDraft(saved)
      }
      triggerHaptic('success')
      if (restartPending === true) {
        const restart = lastSettingsRestart.current
        // 极快的重启可能在保存回包之前已经发出完成事件。
        if (restart.revision === restartRevision) {
          setSettingsRestarting(true)
          // 监听回调丢失时，启动上限过后按原生快照复核，并恢复排队的保存。
          const timer = window.setTimeout(() => {
            const stillWaiting = () => settingsRestartTimer.current === timer
            const stateRevision = runtimeStateRevision.current
            void withBridgeTimeout(runtimeBridge.getState(), BOOT_STATE_TIMEOUT_MS)
              .then(state => {
                if (stillWaiting() && runtimeStateRevision.current === stateRevision) setRuntime(state)
              })
              .catch(() => {})
              .finally(() => {
                if (stillWaiting()) finishSettingsRestart()
              })
          }, HARNESS_START_TIMEOUT_MS)
          settingsRestartTimer.current = timer
        }
        if (restart.revision === restartRevision || restart.errorCode === undefined) notify(t("设置已保存"), 'success')
        return
      }
      if (restartErrorCode !== undefined) {
        notify(t("设置已保存，但 Harness 重启失败（{0}）", restartErrorCode), 'error')
      }
      // 落盘成功后，状态查询失败不能被当成保存失败；三项查询互不阻塞。
      const savedKeepAliveRevision = ++keepAliveReadRevision.current
      const [runtimeResult, keepAliveResult, overlayResult] = await Promise.allSettled([
        withBridgeTimeout(runtimeBridge.getState(), BOOT_STATE_TIMEOUT_MS),
        withBridgeTimeout(runtimeBridge.getKeepAliveState(), BOOT_STATE_TIMEOUT_MS),
        withBridgeTimeout(readOverlayBall(isCurrent), BOOT_STATE_TIMEOUT_MS),
      ])
      if (!isCurrent()) return
      if (runtimeResult.status === 'fulfilled') setRuntime(runtimeResult.value)
      const keepAliveIsCurrent = savedKeepAliveRevision === keepAliveReadRevision.current
      if (keepAliveIsCurrent && keepAliveResult.status === 'fulfilled') setKeepAlive(keepAliveResult.value)
      if (restartErrorCode !== undefined) return
      if ([runtimeResult, keepAliveResult, overlayResult].some(result => result.status === 'rejected')) {
        notify(t("设置已保存，但部分状态暂时无法确认，请稍后重试"), 'info')
      } else {
        notify(t("设置已保存"), 'success')
      }
      if (keepAliveIsCurrent && saved.keepRuntimeInBackground === true && keepAliveResult.status === 'fulfilled' && !keepAliveResult.value.foregroundServiceActive) {
        // 服务可能只是还在启动中，等宽限期过后用原生状态复核：
        // 仍为「未运行」时，按通知权限 / 厂商后台限制分流，弹窗给出可操作的跳转，
        // 而不是只弹一条没有入口的 toast（缺通知权限、自启动被禁、省电策略都会停在这里）。
        recheckForegroundServiceAfterSettle(
          async () => {
            if (!isCurrent()) return
            const revision = ++keepAliveReadRevision.current
            return { revision, latest: await runtimeBridge.getKeepAliveState() }
          },
          result => {
            if (!isCurrent() || result === undefined || result.revision !== keepAliveReadRevision.current) return
            const { latest } = result
            setKeepAlive(latest)
            if (latest.keepRuntimeInBackground === true && !latest.foregroundServiceActive) {
              // 原生侧只在真正失败时下发受控令牌（foreground_declined / start_disallowed），
              // 它们都属于厂商后台策略拦截：令牌在，就必须走后台拦截指引，不能因为
              // 「还没申请过通知权限」（prompt）把用户误导去通知设置页 —— 缺通知权限
              // 已不再阻止前台服务启动，此时「prompt + 服务没起来」几乎必然是系统拒绝。
              const rejected = latest.foregroundStartError !== undefined && latest.foregroundStartError !== null
              setPermissionGuide(
                !rejected && latest.notificationPermission === 'prompt'
                  ? { kind: 'notification-permission' }
                  : { kind: 'background-blocked', feature: 'keepAlive' },
              )
            }
          },
        )
      }
    })
    return savedSuccessfully
  }, [applyRefreshedSettings, finishSettingsRestart, notify, readOverlayBall, resyncSettingsDraft, run])

  const setOverlayBallEnabled = useCallback((enabled: boolean): void => {
    if (overlayBallWriteInFlight.current) return
    overlayBallWriteInFlight.current = true
    const generation = ++overlayBallWriteGeneration.current
    overlayBallReadRevision.current += 1
    setOverlayBallUpdating(true)
    triggerHaptic('medium')
    void (async () => {
      try {
        const next = await withBridgeTimeout(runtimeBridge.setOverlayBallEnabled(enabled), ACTION_WATCHDOG_MS)
        overlayBallReadRevision.current += 1
        setOverlayBall(next)
        setOverlayBallReadFailed(false)
        setSettings(current => current === null ? current : { ...current, overlayBallEnabled: next.enabled })
        setSettingsDraft(current => current === null ? current : {
          ...current,
          settings: { ...current.settings, overlayBallEnabled: next.enabled },
        })
        notify(t("设置已保存"), 'success')
        if (next.enabled) {
          recheckForegroundServiceAfterSettle(
            () => readOverlayBall(),
            latest => {
              if (generation === overlayBallWriteGeneration.current && latest.enabled && !latest.serviceActive) {
                setPermissionGuide(latest.canDrawOverlays
                  ? overlayFailureGuide(latest.startError)
                  : { kind: 'overlay-permission' })
              }
            },
          )
        }
      } catch (error) {
        notify(errorMessage(error), 'error')
      } finally {
        overlayBallWriteInFlight.current = false
        setOverlayBallUpdating(false)
      }
    })()
  }, [notify, readOverlayBall])

  /**
   * 把当前草稿写盘（手动保存与「离开这一页」共用）。
   *
   * 读 [settingsDraftRef] 而不是闭包里的草稿：离开页面的保存发生在组件卸载之后，
   * 那时拿到的状态可能已经是被丢弃的旧值。没有草稿（不在设置区）时直接返回 false，
   * 不产生任何写盘。
   */
  const saveSettingsDraft = useCallback((options?: { background?: boolean }): Promise<boolean> => {
    if (archiveTransferInFlight.current) {
      if (options?.background === true) setSettingsSavePending(true)
      else notify(runtimeErrorMessage('RUNTIME_OPERATION_BUSY'), 'error')
      return Promise.resolve(false)
    }
    if (busyRef.current !== null || versionOperationBusy || settingsRestartTimer.current !== null) {
      if (options?.background === true || settingsRestartTimer.current !== null) setSettingsSavePending(true)
      return Promise.resolve(false)
    }
    const draft = settingsDraftRef.current
    if (draft === null) return Promise.resolve(false)
    return saveSettings(settingsUpdateFromDraft(draft), options)
  }, [notify, saveSettings, versionOperationBusy])
  flushSettingsDraftRef.current = saveSettingsDraft
  /**
   * 申请前台服务通知权限。
   *
   * 这个权限只决定常驻通知是否可见：Android 13+ 上缺它不会让前台服务起不来
   * （`HarnessKeepAliveService.kt` 的 `startForegroundCompat()` 不再因缺权限提前返回，
   * 那正是小米真机上的进程级闪退根因）。所以这里的弹窗是**建议**开启，便于用户
   * 确认后台保持在跑；服务是否真的起来以原生状态为准。
   */
  const requestNotificationPermission = useCallback(() => {
    void run('notification-permission', async isCurrent => {
      const result = await withTimeout(
        runtimeBridge.requestNotificationPermission(),
        NOTIFICATION_PERMISSION_TIMEOUT_MS,
      )
      if (!isCurrent()) return
      const revision = ++keepAliveReadRevision.current
      const next = await runtimeBridge.getKeepAliveState()
      if (!isCurrent() || revision !== keepAliveReadRevision.current) return
      setKeepAlive(next)
      if (result === null || (!result.granted && result.supported)) {
        setPermissionGuide({ kind: 'notification-permission' })
      }
    })
  }, [run])

  const requestShizukuPermission = useCallback(() => {
    void run('shizuku-permission', async isCurrent => {
      const next = await runtimeBridge.requestShizukuPermission()
      if (isCurrent()) setShizuku(next)
    }, t("Shizuku 已授权"), { kind: 'shizuku-permission' })
  }, [run])

  const connectShizuku = useCallback(() => {
    void run('shizuku-connect', async isCurrent => {
      const next = await runtimeBridge.connectShizuku()
      if (isCurrent()) setShizuku(next)
    }, t("Shizuku 已连接"))
  }, [run])

  const openShizuku = useCallback(() => {
    void run('open-shizuku', () => runtimeBridge.openShizuku())
  }, [run])

  const openAccessibilitySettings = useCallback(() => {
    void run('open-accessibility-settings', () => runtimeBridge.openAccessibilitySettings())
  }, [run])

  /**
   * 启用 / 停用一条自动化规则。
   *
   * 只改「启不启用」：规则内容、白名单、总开关都不动。白名单校验在原生侧（写规则必须过白名单），
   * 这里只把参数原样递过去，成功提示与失败提示都交给统一的 [run]。
   * 界面**不做乐观更新**：失败时不会留下一个「看起来已经关掉」的开关。
   */
  const setAccessibilityRuleEnabled = useCallback(async (options: {
    packageName: string
    ruleId: string
    enabled: boolean
  }): Promise<void> => {
    // 调用方（SettingsScreen）只关心「发出去并等它收口」，不需要 run() 的成功与否。
    await run('set-accessibility-rule', async () => {
      await runtimeBridge.setAccessibilityAutomationRuleEnabled(options)
    }, options.enabled ? t("规则已启用") : t("规则已停用"))
  }, [run])

  // 白名单、验证密码与总开关共用原生快照。写入前作废旧查询，成功时再作废写入期间发起的查询。
  const runAccessibilityUpdate = useCallback((id: string, update: () => Promise<AccessibilityAutomationState>, success: string) => (
    run(id, async isCurrent => {
      accessibilityReadRevision.current += 1
      const next = await update()
      if (!isCurrent()) return
      accessibilityReadRevision.current += 1
      setAccessibility(next)
    }, success)
  ), [run])

  const saveAccessibilityPackages = useCallback((packages: string[], password?: string, whitelistEnabled?: boolean) => {
    // 已设置验证密码却没交密码：在本地就挡下来，不白发一次必然失败的桥调用。
    // 错误文案里不出现用户输入的任何内容。
    if (accessibility.passwordConfigured && (password === undefined || password === '')) {
      notify(t("修改无障碍白名单需要先输入验证密码"), 'error')
      return Promise.resolve(false)
    }
    return runAccessibilityUpdate('save-accessibility-packages',
      () => runtimeBridge.setAccessibilityAutomationPackages(packages, password, whitelistEnabled), t("无障碍应用白名单已保存"))
  }, [accessibility.passwordConfigured, notify, runAccessibilityUpdate])

  /**
   * 改自动化总开关：开始 / 暂停 / 继续 / 紧急停止。
   *
   * 这是**应用内独有的开启路径**——设备桥（AI 侧）没有开启自动化的能力，总开关不是「运行中」时
   * 写规则的命令会被原生侧拒绝。动作名在前端就是受控枚举，原生侧还会再拒收一次未知取值。
   * 失败提示由 [run] 统一负责；这里把 Promise 交回界面，让按钮能显示在途状态。
   */
  const setAccessibilityRuntime = useCallback(async (action: AccessibilityAutomationAction) => {
    await runAccessibilityUpdate('set-accessibility-runtime', () => runtimeBridge.setAccessibilityAutomationRuntime(action),
      action === 'emergency_stop' ? t("已紧急停止自动化") : t("自动化总开关已更新"))
  }, [runAccessibilityUpdate])

  /** 设置（首次）或修改（已设置时）白名单验证密码；成功后原生返回最新状态。 */
  const saveAccessibilityPassword = useCallback((password: string, currentPassword?: string) => {
    void runAccessibilityUpdate('save-accessibility-password',
      () => runtimeBridge.setAccessibilityPassword(password, currentPassword), t("验证密码已更新"))
  }, [runAccessibilityUpdate])

  /** 清除验证密码：必须带当前密码，白名单保持不变。 */
  const clearAccessibilityPassword = useCallback((currentPassword: string) => {
    void runAccessibilityUpdate('clear-accessibility-password',
      () => runtimeBridge.clearAccessibilityPassword(currentPassword), t("验证密码已清除"))
  }, [runAccessibilityUpdate])

  /**
   * 忘记密码时的退路：交给系统生物识别/锁屏密码确认。
   *
   * 只清密码、保留白名单——这条路是「用户本人证明了身份」，不是绕过保护。
   */
  const resetAccessibilityPassword = useCallback(() => {
    void runAccessibilityUpdate('reset-accessibility-password',
      () => runtimeBridge.resetAccessibilityPasswordWithBiometric(), t("验证密码已重置"))
  }, [runAccessibilityUpdate])

  /**
   * 跳转到系统「显示在其他应用上层」设置页。
   *
   * 该权限只能由用户在系统界面手动开启，这里只负责把用户送到那个页面；
   * 返回应用时由可见性刷新重读状态，开关随之从禁用变为可用。
   */
  const openOverlaySettings = useCallback(() => {
    void run('open-overlay-settings', () => runtimeBridge.openOverlaySettings())
  }, [run])

  /** 跳到本应用的系统通知设置页：通知权限被拒后只能由用户手动开启。 */
  const openNotificationSettings = useCallback(() => {
    void run('open-notification-settings', () => runtimeBridge.openNotificationSettings())
  }, [run])

  /** 跳到本应用的实况动态通知设置页（Android 16+）：侧载包在部分系统默认关闭此开关。 */
  const openPromotedNotificationSettings = useCallback(() => {
    void run('open-promoted-notification-settings', () => runtimeBridge.openPromotedNotificationSettings())
  }, [run])

  /**
   * 跳到应用详情页。
   *
   * 厂商 ROM 的「自启动 / 耗电管理 / 省电策略」都挂在应用详情页下面，没有可稳定直达的
   * 公开 Intent（HyperOS 与 ColorOS 各家菜名还不同），先把用户送到应用详情页，
   * 弹窗文案里写清两家各自点哪一项；用户返回应用后由可见性刷新重新复核服务状态。
   */
  const openApplicationSettings = useCallback(() => {
    void run('open-application-settings', () => runtimeBridge.openApplicationSettings())
  }, [run])

  /**
   * 跳转到系统「所有文件访问」设置页。
   *
   * 这是投递区与目录白名单**共用**的解锁入口：该权限不会弹运行时对话框，只能由用户手动开启。
   * 本回调只负责跳转与重读，不承诺一定授权成功——用户可能直接返回而不开启，
   * 那时界面仍显示原来的档位。
   */
  const openAllFilesAccessSettings = useCallback(() => {
    void run('open-all-files-access', async isCurrent => {
      await runtimeBridge.openAllFilesAccessSettings()
      if (!isCurrent()) return
      await readCurrentFilesDirectory(isCurrent).catch(() => {
        // 刚跳出去还没授权时会读到「需要授权」，属正常结果，不当作错误提示。
      })
    })
  }, [readCurrentFilesDirectory, run])

  /** 原生归档搬运可能超过通用看门狗，只在原生调用结算后开放下一次搬运。 */
  const runArchiveTransfer = useCallback(async (transfer: 'import' | 'export', operation: () => Promise<void>, success: string) => {
    if (busyRef.current !== null || archiveTransferInFlight.current) return
    archiveTransferInFlight.current = true
    setArchiveTransfer(transfer)
    try {
      await operation()
      notify(success, 'success')
    } catch (error) {
      notify(errorMessage(error), 'error')
    } finally {
      archiveTransferInFlight.current = false
      setArchiveTransfer(null)
    }
  }, [notify])

  /**
   * 一键导入：当前目录（投递区 inbox/outbox 或已授权共享目录）的 tar → 工作区 `mailbox-import/`。
   *
   * 必须由用户点击触发（没有任何自动搬运路径）：导入会替换工作区里的落点目录，
   * 静默执行会让用户在自己的工作区里看到来历不明的目录。
   */
  const importMailbox = useCallback((archiveName?: string, fromInbox = false) => {
    if (fromInbox) {
      void runArchiveTransfer('import', async () => {
        const result = await runtimeBridge.importMailbox(archiveName === undefined ? undefined : { archiveName })
        setLastMailboxImport(result)
        void readMailbox().catch(() => {})
      }, t('归档已导入工作区'))
      return
    }
    if (filesRoot.kind === 'storage') {
      const entry = storageDirs?.entries.find(item => item.guestPath === filesRoot.guestPath && item.path === filesRoot.path)
      if (!entry?.available || storageDirectoryReadFailed || storageDirectory?.guestPath !== entry.guestPath) return
      const guestPath = filesRoot.guestPath
      const sourceDirectory = storageDirectory.path
      void runArchiveTransfer('import', async () => {
        const result = await runtimeBridge.importMailbox({
          guestPath,
          ...(archiveName === undefined ? {} : { archiveName }),
          ...(sourceDirectory === undefined ? {} : { sourceDirectory }),
        })
        setLastMailboxImport(result)
        void readMailbox().catch(() => {
          // 搬运已成功；状态重读失败不影响结果展示。
        })
      }, t("归档已导入工作区"))
      return
    }
    const root = filesRoot.root
    if (mailbox?.available !== true || mailboxDirectoryReadFailed || mailboxDirectory?.root !== root) return
    const sourceDirectory = mailboxDirectory.path
    void runArchiveTransfer('import', async () => {
      const result = root === 'inbox' && sourceDirectory === undefined && archiveName === undefined
        ? await runtimeBridge.importMailbox()
        : await runtimeBridge.importMailbox({
          root,
          ...(archiveName === undefined ? {} : { archiveName }),
          ...(sourceDirectory === undefined ? {} : { sourceDirectory }),
        })
      setLastMailboxImport(result)
      void readMailbox().catch(() => {
        // 搬运已成功；状态重读失败不影响结果展示。
      })
    }, t("投递区已导入工作区"))
  }, [filesRoot, mailbox, mailboxDirectory, mailboxDirectoryReadFailed, readMailbox, runArchiveTransfer, storageDirectory, storageDirectoryReadFailed, storageDirs])

  /**
   * 一键导出：工作区 → 当前投递区或共享目录，生成 tar、清单及校验值。
   * 同样必须由用户点击触发。
   */
  const exportMailbox = useCallback(() => {
    if (filesRoot.kind === 'storage') {
      const entry = storageDirs?.entries.find(item => item.guestPath === filesRoot.guestPath && item.path === filesRoot.path)
      if (!entry?.available || storageDirectoryReadFailed || storageDirectory?.guestPath !== entry.guestPath) return
      const guestPath = filesRoot.guestPath
      const destinationDirectory = storageDirectory.path
      void runArchiveTransfer('export', async () => {
        const result = await runtimeBridge.exportMailbox(undefined, destinationDirectory, { guestPath })
        setLastMailboxExport(result)
        void readCurrentFilesDirectory().catch(() => {})
      }, t("工作区已导出到当前目录"))
      return
    }
    const root = filesRoot.root
    if (mailbox?.available !== true || mailboxDirectoryReadFailed || mailboxDirectory?.root !== root) return
    const destinationDirectory = mailboxDirectory.path
    void runArchiveTransfer('export', async () => {
      const result = await runtimeBridge.exportMailbox(undefined, destinationDirectory, { root })
      setLastMailboxExport(result)
      void readCurrentFilesDirectory().catch(() => {})
    }, t("工作区已导出到当前目录"))
  }, [filesRoot, mailbox, mailboxDirectory, mailboxDirectoryReadFailed, readCurrentFilesDirectory, runArchiveTransfer, storageDirectory, storageDirectoryReadFailed, storageDirs])

  /** 重新检查文件与挂载目录可用性：用户在系统设置里授权后手动触发，避免反复进出页面。 */
  const refreshMailbox = useCallback(() => {
    void run('mailbox-refresh', readCurrentFilesDirectory)
  }, [readCurrentFilesDirectory, run])

  /**
   * 切换「文件管理」页浏览的根。
   *
   * 换根只换光标，不动任何文件：「看」永远不写。投递区走既有的受控目录读取，
   * 共享目录走白名单条目的挂载点（`guestPath` 由白名单提供，界面从不自己拼路径）。
   */
  const selectFilesRoot = useCallback((next: FilesRoot) => {
    void run('files-root', async isCurrent => {
      filesRootRef.current = next
      filesDirectoryPath.current = undefined
      setFilesRoot(next)
      mailboxDirectoryReadRevision.current += 1
      storageDirectoryReadRevision.current += 1
      setMailboxDirectory(null)
      setStorageDirectory(null)
      setMailboxDirectoryReadFailed(false)
      setStorageDirectoryReadFailed(false)
      if (next.kind === 'mailbox') await readMailboxDirectory(next.root, undefined, isCurrent)
      else await readStorageDirectory(next.guestPath, undefined, isCurrent)
    })
  }, [readMailboxDirectory, readStorageDirectory, run])

  /** 进入当前根下的子目录（不传表示回到该根目录）；路径由桥接层与原生策略再次校验。 */
  const openFilesDirectory = useCallback((path?: string) => {
    void run(filesRoot.kind === 'mailbox' ? 'mailbox-directory' : FILES_STORAGE_DIRECTORY_BUSY_ID, async isCurrent => {
      filesDirectoryPath.current = path
      if (filesRoot.kind === 'mailbox') await readMailboxDirectory(filesRoot.root, path, isCurrent)
      else await readStorageDirectory(filesRoot.guestPath, path, isCurrent)
    })
  }, [filesRoot, readMailboxDirectory, readStorageDirectory, run])

  /**
   * 将文件管理页当前条目交给系统：路径只在当前受控根下传递，原生侧再次做 NoFollow
   * 校验并复制到 FileProvider 缓存，不把宿主绝对路径暴露给 WebView 或其它应用。
   */
  const externalFileAction = useCallback((action: 'share' | 'open', path: string) => {
    const root = filesRootRef.current
    void run(`external-file-${action}`, async isCurrent => {
      try {
        await runtimeBridge.managedFileAction(
          root.kind === 'mailbox' ? { place: root.root } : { place: 'shared', guestPath: root.guestPath },
          action,
          path,
        )
      } catch (error) {
        /*
         * 「列表里点得到、复制时却打不开」是**目录快照过期**的典型形态：文件被别的应用移走，
         * 或者工作区导出那一步没真正落到 outbox。此时先把当前目录重读一遍（过期条目随之消失），
         * 再给一句能自助的说明——原生侧的「文件不存在或不可用」只说了一半，用户没有下一步可做。
         * 其余失败（没有可处理的应用、分享缓存不可用）原样抛出，不冒充成「文件没了」。
         */
        if (!DIRECTORY_MISSING_CODES.has(errorCodeOf(error))) throw error
        if (isCurrent()) {
          if (root.kind === 'mailbox') {
            await readMailboxDirectory(root.root, mailboxDirectory?.root === root.root ? mailboxDirectory.path : undefined, isCurrent).catch(() => {})
          } else {
            await readStorageDirectory(root.guestPath, storageDirectory?.guestPath === root.guestPath ? storageDirectory.path : undefined, isCurrent).catch(() => {})
          }
        }
        throw new Error(t("文件已不在当前目录（可能被移走，或从工作区导出没完成），列表已刷新；请重试或重新导出。"))
      }
    }, action === 'share' ? t("已打开分享面板") : t("已打开文件"))
  }, [mailboxDirectory, readMailboxDirectory, readStorageDirectory, run, storageDirectory])

  /**
   * 在当前目录新建文件夹：名称必须由用户明确输入（避免静默写入公共存储）。
   *
   * 校验复用投递区那一个 `assertMailboxSubdirectory`（平台层只有这一份实现），并要求名称是
   * **单层**的：目标是「当前目录下的一个名字」，写成 `a/b` 会把子目录悄悄建到别处。
   * 两条链路真正的差别只有最后那次桥调用；原生侧同样是同一份实现（CREATE_NEW 语义，不覆盖）。
   */

  /**
   * 目录白名单操作（添加/移除）的统一收口。
   *
   * 与 [run] 的差别只有一处，但很关键：**用户取消不是故障**。在 SAF 选择器里点返回会以
   * `STORAGE_DIR_CANCELLED` 拒绝，那什么都没发生过，弹一条错误提示会让用户以为坏了。
   * 其余错误码一律换成可操作的中文（见 [STORAGE_DIR_ERROR_MESSAGES]），不把码甩给用户。
   *
   * 成功与失败都用**桥返回的最新状态**覆盖本地快照，不做本地增量合并：条目的序号来自
   * 原生侧的持久化槽位，界面不再按数组位置生成挂载点。
   */
  const runStorageDirAction = useCallback(async (id: string, operation: () => Promise<StorageDirsState>): Promise<void> => {
    if (busyRef.current !== null) return
    if (filesRootRef.current.kind === 'storage') {
      storageDirectoryReadRevision.current += 1
      setStorageDirectory(null)
    }
    busyRef.current = id
    setBusy(id)
    try {
      const next = await operation()
      storageDirsRef.current = next
      setStorageDirs(next)
      const root = filesRootRef.current
      if (root.kind === 'storage' && !next.entries.some(entry => entry.guestPath === root.guestPath && entry.path === root.path && entry.available)) {
        storageDirectoryReadRevision.current += 1
        setStorageDirectory(null)
      }
      // 这一次是真的拿到了原生快照：顺手清掉读取失败标记，界面不必再让用户手动重试。
      setStorageDirsReadFailed(false)
    } catch (error) {
      const code = storageDirErrorCode(error)
      if (code !== STORAGE_DIR_CANCELLED) notify(storageDirMessage(code, error), 'error')
    } finally {
      busyRef.current = null
      setBusy(null)
    }
  }, [notify])

  /**
   * 添加一条目录：原生侧弹系统 SAF 目录选择器（`ACTION_OPEN_DOCUMENT_TREE`）。
   *
   * 选择与校验全在原生侧（映射、规范化、准入规则都只有那一份实现），这里只负责发起与
   * 用返回值刷新界面；用户在系统界面里取消时静默返回，什么都不改也不提示。
   */
  const addStorageDirectory = useCallback(() => {
    void runStorageDirAction(STORAGE_DIR_ADD_BUSY_ID, () => runtimeBridge.addStorageDirectory())
  }, [runStorageDirAction])

  /** 移除一条目录：用宿主路径定位，不能把已经复用的槽位当作原目录。 */
  const removeStorageDirectory = useCallback((path: string) => {
    void runStorageDirAction(storageDirRemoveBusyId(path), () => runtimeBridge.removeStorageDirectory(path))
  }, [runStorageDirAction])

  const screen = (() => {
    switch (activeView) {
      case 'conversation':
        return <ConversationScreen busy={busy} harnessVersionBusy={versionOperationBusy} keepAlive={keepAlive} runtime={runtime} settingsRestarting={settingsRestarting} onInstall={installRuntime} onLaunch={() => launchHarness()} onOpenSession={launchHarness} onStop={stopRuntime} onOpenTerminal={() => setActiveView('terminal')} onlineUpdateAvailable={onlineRuntimeUpdate !== null} onUpdate={requestLauncherRuntimeUpdate} />
      case 'sessions':
        return <SessionManager disabled={settingsRestarting} onBack={() => backToView('conversation')} onOpenHarness={launchHarness} />
      case 'companion':
        return <CompanionPanel onBack={() => backToView('settings')} />
      case 'terminal':
        return <TerminalScreen initialKind={previousViewRef.current === 'settings-device-shizuku' ? 'device' : 'ubuntu'} bridge={runtimeBridge} fontSize={settings?.terminalFontSize ?? 14} operationBusy={versionOperationBusy} onAuthorize={requestShizukuPermission} onBack={() => backToView(previousViewRef.current ?? 'settings-device-shizuku')} onConnect={connectShizuku} onError={terminalError} onOpenEnvironment={() => setActiveView('environment')} onOpenShizuku={openShizuku} runtime={runtime} shizuku={shizuku} />
      case 'plugins':
      case 'plugins-import':
        return <PluginSettings
          bridge={runtimeBridge}
          runtime={runtime}
          operationBusy={busy !== null || versionOperationBusy}
          importing={activeView === 'plugins-import'}
          onOpenImport={() => setActiveView('plugins-import')}
          onCloseImport={() => backToView('plugins')}
          onGoHome={() => setActiveView('conversation')}
        />
      case 'environment':
        return <EnvironmentScreen busy={busy} bundledSource={settings === null || settings.manifestUrl.trim() === ''} harnessVersionBusy={versionOperationBusy} runtime={runtime} suggestedRelease={suggestedRuntimeUpdate?.installedVersion === runtime.installedVersion ? suggestedRuntimeUpdate?.release : undefined} settingsRestarting={settingsRestarting} onBack={() => backToView('settings')} onInstall={installRuntime} onInstallOnline={installOnlineRuntime} onReset={() => setResetOpen(true)} onRepair={() => setRepairOpen(true)} onStart={() => launchHarness()} onStop={stopRuntime} onUpdate={requestRuntimeUpdate} pageNetworkAccess={settings?.pageNetworkAccess} />
      case 'versions':
        return (
          <VersionsPage title={SETTINGS_PAGE_META.versions.title} overview onBack={() => backToView('settings')}>
            <div className="version-entry-list">
              {VERSION_DETAIL_PAGES.map(page => {
                const Icon = VERSION_PAGE_ICONS[page]
                return <SettingsPageRow key={page} icon={<Icon size={20} aria-hidden="true" />} page={page} onOpen={() => setActiveView(page)} />
              })}
            </div>
          </VersionsPage>
        )
      case 'versions-runtime':
      case 'versions-harness':
      case 'versions-snapshots':
      case 'versions-update':
      case 'versions-preservation':
      case 'versions-residue':
        return (
        <RuntimeVersionsScreen
          page={activeView}
          title={SETTINGS_PAGE_META[activeView].title}
          runtime={runtime}
          harnessActivity={harnessActivity}
          onHarnessActivityChange={onHarnessActivityChange}
          onHarnessListBusyChange={reportHarnessListBusy}
          runtimeBusy={busy !== null || runtimeVersionBusy}
          onStopHarness={stopRuntimeForVersions}
          externalBusy={harnessVersionBusy || harnessListBusy > 0 || busy !== null}
          onBusyChange={setRuntimeVersionBusy}
          loadVersions={loadRuntimeVersions}
          switchVersion={switchRuntimeVersion}
          deleteVersion={deleteRuntimeVersion}

          refreshRuntime={refreshRuntimeState}
          notify={notify}
          onBack={() => backToView('versions')}
          loadSnapshots={loadSessionSnapshots}
          createSnapshot={createSessionSnapshot}
          restoreSnapshot={restoreSessionSnapshot}
          deleteSnapshot={deleteSessionSnapshot}
          loadUpdate={loadAppUpdate}
          loadLocalUpdate={loadAppUpdateLocal}
          setUpdateChannel={setAppUpdateChannel}
          downloadUpdate={runtimeBridge.downloadAppUpdate}
          installUpdate={runtimeBridge.installAppUpdate}
          subscribeUpdateProgress={runtimeBridge.addAppUpdateProgressListener}
          openInstallSettings={openAppUpdateInstallSettings}
          reminderEnabled={appUpdateReminder.enabled}
          onReminderEnabledChange={appUpdateReminder.setEnabled}
          reminderStorageAvailable={appUpdateReminder.storageAvailable}
        />
      )
      case 'files':
        return <FilesScreen archiveTransfer={archiveTransfer} busy={busy} failedDirectoryPath={failedFilesDirectoryPath} filesRoot={filesRoot} lastMailboxExport={lastMailboxExport} lastMailboxImport={lastMailboxImport} mailbox={mailbox} mailboxDirectory={mailboxDirectory} mailboxDirectoryReadFailed={mailboxDirectoryReadFailed} mailboxReadFailed={mailboxReadFailed} storageAccess={storageAccess} storageDirectory={storageDirectory} storageDirectoryReadFailed={storageDirectoryReadFailed} storageDirs={storageDirs} storageDirsReadFailed={storageDirsReadFailed} onAddStorageDirectory={addStorageDirectory} onBack={() => backToView('settings')} onExternalFileAction={externalFileAction} onExportMailbox={exportMailbox} onImportMailbox={importMailbox} onOpenAllFilesAccess={openAllFilesAccessSettings} onOpenFilesDirectory={openFilesDirectory} onRefreshMailbox={refreshMailbox} onRemoveStorageDirectory={removeStorageDirectory} onSelectFilesRoot={selectFilesRoot} />
      case 'settings':
        return <SettingsHomeScreen busy={busy} launchBlocked={versionOperationBusy || settingsRestarting} diagnostic={diagnostic} keepAlive={keepAlive} runtime={runtime} shizuku={shizuku} onLaunch={() => launchHarness()} onOpenPage={openSettings} onOpenView={setActiveView} onOpenPermissions={() => setFirstRunPermissionsOpen(true)} onOpenDisclaimer={openDisclaimerViewer} />
      default: {
        const page = settingsPageOf(activeView)
        if (page === null) return null
        /** 三级页的返回键回它的二级页；二级页照旧回设置首页。 */
        const parentPage = SETTINGS_PAGE_META[page].parent
        const backTarget: AppView = parentPage === undefined ? 'settings' : SETTINGS_PAGE_META[parentPage].view
        return (
          <SettingsScreen
            key={isSupportPage(page) ? page : `${page}-${settingsReadStatus}`}
            accessibility={accessibility}
            busy={busy}
            harnessVersionBusy={versionOperationBusy}
            settingsRestarting={settingsRestarting}
            diagnostic={diagnostic}
            onReloadDiagnostic={readDiagnostic}
            draft={settingsDraft}
            keepAlive={keepAlive}
            lastStop={lastStop}
            loadDiagnosticLog={loadDiagnosticLog}
            loadHarnessLog={loadHarnessLog}
            overlayBall={overlayBall}
            overlayBallUpdating={overlayBallUpdating}
            overlayBallReadFailed={overlayBallReadFailed}
            onDraftChange={updateSettingsDraft}
            onSetOverlayBallEnabled={setOverlayBallEnabled}
            page={page}
            runSelfCheck={runSelfCheck}
            runtime={runtime}
            settingsReadStatus={settingsReadStatus}
            shizuku={shizuku}
            onAuthorize={requestShizukuPermission}
            onBack={() => backToView(backTarget)}
            onClearDiagnostic={clearDiagnostic}
            onConnect={connectShizuku}
            onDiagnosticSettings={saveDiagnosticSettings}
            onLaunch={() => launchHarness()}
            onLaunchConfirmed={() => launchHarnessConfirmed()}
            onOpenAccessibilitySettings={openAccessibilitySettings}
            onOpenDisclaimer={openDisclaimerViewer}
            onOpenExternalHarness={openExternalHarness}
            externalBrowsers={externalBrowsers}
            onSelectExternalBrowser={selectExternalBrowser}
            onOpenOverlaySettings={openOverlaySettings}
            onOpenPermissions={() => setFirstRunPermissionsOpen(true)}
            onOpenPromotedNotificationSettings={openPromotedNotificationSettings}
            onOpenRootEngine={() => openSettings('device-root')}
            onOpenShizuku={openShizuku}
            onOpenDeviceShell={() => openSettings('device-shizuku')}
            onOpenSubpage={target => setActiveView(SETTINGS_PAGE_META[target].view)}
            onOpenShellView={() => setActiveView('terminal')}
            onReloadSettings={() => openSettings(page)}
            onRequestNotificationPermission={requestNotificationPermission}
            onSaveCredentials={() => saveSettingsDraft()}
            settledCredentials={settledCredentials.current}
            onSaveAccessibilityPackages={saveAccessibilityPackages}
            onSaveAccessibilityPassword={saveAccessibilityPassword}
            onSetAccessibilityRuntime={setAccessibilityRuntime}
            onSetAutomationRuleEnabled={setAccessibilityRuleEnabled}
            onClearAccessibilityPassword={clearAccessibilityPassword}
            onResetAccessibilityPassword={resetAccessibilityPassword}
            onShareDiagnostic={shareDiagnostic}
          />
        )
      }
    }
  })()

  if (language === null) {
    // 探测原生语言期间不弹门禁：先给启动页，避免每次冷启动都闪一下选择框。
    if (readLanguage() !== null) {
      // 缓存选中的语言正在加载，避免首帧以简体显示已选外语的界面。
      return <div className="boot-screen" aria-busy="true"><DeepSeaAtmosphere /><WhaleBootStage /><Brand /><Loader2 className="spin" size={21} /></div>
    }
    if (languageProbe) {
      return <div className="boot-screen"><DeepSeaAtmosphere /><WhaleBootStage /><Brand /><span className="boot-subtitle"><Loader2 className="spin" size={16} />{t("正在连接本机环境")}</span></div>
    }
    return <main className="language-screen"><DeepSeaAtmosphere /><LanguageSettings initial /></main>
  }

  if (appDisclaimerOpen) {
    return (
      <main className="disclaimer-gate-screen">
        <DeepSeaAtmosphere />
        <AppBackground />
        <AppDisclaimer
          mode="gate"
          declinedFallback={disclaimerDeclined}
          onAccept={acceptAppDisclaimer}
          onDecline={declineAppDisclaimer}
        />
      </main>
    )
  }

  if (booting) {
    return (
      <div className="boot-screen">
        <DeepSeaAtmosphere />
        <WhaleBootStage />
        <Brand />
        <span className="boot-subtitle">
          <Loader2 className="spin" size={16} />
          {t("正在连接本机环境")}
        </span>
      </div>
    )
  }

  return (
    <div className="app-shell management-shell">
      <DeepSeaAtmosphere />
      <AppBackground />
      <AppSidebar activeView={activeView} onNavigate={setActiveView} />
      <div className="app-frame">
        <header className="mobile-header" ref={headerRef}>
          <div className="header-brand-group"><Brand /></div>
          <div className="header-actions">
            <PhaseBadge phase={runtime.phase} />
            {activeView === 'conversation' && (
              <button className="icon-button header-settings" type="button" aria-label={t("打开应用设置")} title={t("应用设置")} onClick={() => setActiveView('settings')}>
                <Settings2 size={19} />
              </button>
            )}
          </div>
        </header>

        {/* 插件列表与导入页共享目录和筛选状态，由插件页自行管理视图切换。 */}
        <main
          className="app-main"
          key={isPluginView(activeView) ? 'plugins' : activeView}
          data-nav-dir={navDir}
          onScroll={event => {
            headerRef.current?.classList.toggle('is-scrolled', event.currentTarget.scrollTop > 4)
          }}
        >
          {screen}
        </main>
      </div>
      <BottomNavigation activeView={activeView} onNavigate={setActiveView} />

      {resetOpen && <ResetDialog busy={busy === 'reset'} onCancel={() => setResetOpen(false)} onConfirm={confirmReset} />}
      {repairOpen && <RepairDialog busy={busy === 'repair'} onCancel={() => setRepairOpen(false)} onConfirm={() => { setRepairOpen(false); repairRuntime() }} />}
      {permissionGuide !== null && (
        <PermissionGuideDialog
          guide={permissionGuide}
          busy={busy !== null}
          onClose={() => setPermissionGuide(null)}
          onOpenOverlaySettings={() => { setPermissionGuide(null); openOverlaySettings() }}
          onOpenNotificationSettings={() => { setPermissionGuide(null); openNotificationSettings() }}
          onOpenApplicationSettings={() => { setPermissionGuide(null); openApplicationSettings() }}
          onOpenShizuku={() => { setPermissionGuide(null); openShizuku() }}
        />
      )}
      {pendingInstall !== null && <UpdateDialog busy={busy === 'install'} version={pendingInstall.version} onCancel={() => setPendingInstall(null)} onConfirm={confirmPendingInstall} />}
      {appUpdateReminder.available !== null && (
        <AppUpdateReminderDialog
          version={appUpdateReminder.available.version}
          onDismiss={dismissAppUpdateReminder}
          onUpdate={openAppUpdate}
        />
      )}

      {disclaimerViewerOpen && (
        <AppDisclaimer
          mode="read"
          onClose={() => setDisclaimerViewerOpen(false)}
        />
      )}

      {firstRunPermissionsOpen && (
        <FirstRunPermissions
          bridge={runtimeBridge}
          onDone={() => {
            try {
              window.localStorage.setItem(FIRST_RUN_PERMISSIONS_STORAGE_KEY, '1')
            } catch {
              // 受限 WebView 无法落盘时仍结束本次流程；下次启动会再次说明权限。
            }
            setFirstRunPermissionsOpen(false)
          }}
        />
      )}
      {onboardingOpen && !firstRunPermissionsOpen && (
        <Onboarding
          busy={busy}
          runtime={runtime}
          settings={settings}
          onInstall={installRuntime}
          onInstallOnline={installOnlineRuntime}
          onDone={() => {
            try {
              window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1')
            } catch {
              // 受限 WebView 里 localStorage 可能不可用；首次引导关闭的状态仍在内存中即可。
            }
            setOnboardingOpen(false)
          }}
          onSaveSettings={saveSettings}
        />
      )}

      {notice !== null && (
        <div className={`toast toast-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          {notice.tone === 'success' ? <CheckCircle2 size={18} /> : notice.tone === 'error' ? <AlertTriangle size={18} /> : <Wifi size={18} />}
          <span>{notice.message}</span>
          <button type="button" aria-label={t("关闭提示")} onClick={() => setNotice(null)}><X size={16} /></button>
          <span key={notice.id} className="toast-countdown" aria-hidden="true" />
        </div>
      )}
    </div>
  )
}
