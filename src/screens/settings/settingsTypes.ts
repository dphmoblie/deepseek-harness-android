import type { NoviceHelpTab } from '../../components/NoviceGuide'
import type { DiagnosticRead } from '../../ui/logs'
import type { SettingsPage } from '../../settingsDirectory'
import type { SelfCheckOperation, SelfCheckReport } from '../../runtimeSelfCheck'
import type {
  DiagnosticLogText, AccessibilityAutomationAction, AccessibilityAutomationState, ExternalBrowserState,
  HarnessLog, KeepAliveState, OverlayBallAppearanceUpdate, OverlayBallState, RuntimeSettings, RuntimeState, ShizukuState,
} from '../../platform/types'
import type { SettingsDraft, SettledCredentialsSnapshot } from '../../settingsDraft'

/** 最近一次停止的判定方式：只区分「用户主动停止」与「运行时自己停了」。 */
export type LastStopReason = 'none' | 'user' | 'self'

/** 外观和运行时只读写普通设置，无需接触供应商的凭据草稿。 */
export interface SettingsEditor {
  settings: RuntimeSettings
  setDraft: (next: RuntimeSettings) => void
}

export interface SettingsScreenProps {
  busy: string | null
  /** Harness 版本长操作进行中：所有打开 Harness 的入口都要先禁用。 */
  harnessVersionBusy: boolean
  settingsRestarting: boolean
  settingsReadStatus: 'idle' | 'loading' | 'failed'
  /** 诊断日志状态：与设置草稿独立，由原生侧直接管理。 */
  diagnostic: DiagnosticRead
  onReloadDiagnostic: () => void
  /** 未保存的设置草稿；null 表示设置还没读到，页面显示读取中。 */
  draft: SettingsDraft | null
  keepAlive: KeepAliveState
  /** 读取访客进程输出尾部（窗口可选）；由折叠区块在展开或切换窗口时按需调用。 */
  loadHarnessLog: (maxBytes?: number) => Promise<HarnessLog>
  /** 读取诊断日志正文窗口；同样只在展开或切换窗口时调用。 */
  loadDiagnosticLog: (maxBytes?: number) => Promise<DiagnosticLogText>
  /** 读取前端、WebView 与会话脱敏异常记录。 */
  loadIncidentLog: (maxBytes?: number) => Promise<DiagnosticLogText>
  /** 仅在点击生成反馈包时按需读取本机应用版本号。 */
  loadAppVersion: () => Promise<string | undefined>
  appLanguage: string
  currentSettings: RuntimeSettings | null
  onOpenNoviceHelp: (tab?: NoviceHelpTab) => void
  onOpenDiagnosticsLog: () => void
  overlayBall: OverlayBallState | null
  overlayBallUpdating: boolean
  overlayBallReadFailed: boolean
  page: SettingsPage
  runtime: RuntimeState
  /** 本次会话记录到的最近一次停止方式；`none` 表示本次会话还没观察到停止。 */
  lastStop: LastStopReason
  /** 运行自检（check / repair）；只在用户点击按钮时调用。 */
  runSelfCheck: (operation: SelfCheckOperation) => Promise<SelfCheckReport>
  shizuku: ShizukuState
  accessibility: AccessibilityAutomationState
  onAuthorize: () => void
  onBack: () => void
  onClearDiagnostic: () => void
  onConnect: () => void
  onDiagnosticSettings: (enabled: boolean, retentionDays: number, includeHarnessLog: boolean) => Promise<boolean>
  /**
   * 改写草稿。[dirty] 为假表示这次只改「正在看什么」（例如点击供应商卡片），
   * 草稿里的值没有变化，不应妨碍后台刷新同步。
   */
  onDraftChange: (update: (current: SettingsDraft) => SettingsDraft, dirty?: boolean) => void
  onSetOverlayBallEnabled: (enabled: boolean) => void
  onSetOverlayBallAppearance: (update: OverlayBallAppearanceUpdate) => void
  onLaunch: () => void
  /** 用户确认「密钥已在 Harness 内配置过」时的放行入口。 */
  onLaunchConfirmed: () => void
  /** 仅用于兼容旧 WebView：把当前 Harness 交给系统浏览器。 */
  onOpenExternalHarness: () => void
  /** 可用浏览器清单与当前选择；浏览器预览环境为 null 或空清单，界面不显示选择器。 */
  externalBrowsers: ExternalBrowserState | null
  /** 保存系统浏览器选择；传 null 表示每次询问系统选择器。 */
  onSelectExternalBrowser: (packageName: string | null) => void
  /** 跳转到系统「显示在其他应用上层」设置页；权限只能由用户手动开启。 */
  onOpenOverlaySettings: () => void
  /** 跳到「后台保活与悬浮球」页（供系统智能助理页一键跳转并刷新设置）。 */
  onOpenOverlayKeepAlive: () => void
  onOpenShizuku: () => void
  /** 跳到「Shizuku 与设备 Shell」页（供设备能力清单一键跳转）。 */
  onOpenDeviceShell: () => void
  /** 跳到「Root 通道与电源」页（供设备能力清单一键跳转）。 */
  onOpenRootEngine: () => void
  /** 打开系统权限说明与集中授权弹窗（原生 Android 可用）。 */
  onOpenPermissions: () => void
  /** 打开应用免责条款只读弹窗。 */
  onOpenDisclaimer: () => void
  /** 跳到二级页下属的三级页。 */
  onOpenSubpage: (page: SettingsPage) => void
  /** 打开「设备 Shell」整屏终端（原先是设置首页的一个独立入口，现在挂在设备 Shell 设置页里）。 */
  onOpenShellView: () => void
  onOpenAccessibilitySettings: () => void
  /**
   * 保存白名单。已设置验证密码时**必须**带上 `password`：
   * 原生侧会拒绝不带密码的修改，这里也先在前端拦一道，省掉一次必然失败的桥调用。
   */
  onSaveAccessibilityPackages: (packages: string[], password?: string, whitelistEnabled?: boolean) => Promise<boolean>
  /**
   * 改「自动化总开关」：开始 / 暂停 / 继续 / 紧急停止。
   *
   * 这是**应用内独有**的开启路径：设备桥（AI 侧）没有开启自动化的能力。
   * 返回的 Promise 用于让界面保持在途标记，直到桥真的给了结果。
   */
  onSetAccessibilityRuntime: (action: AccessibilityAutomationAction) => Promise<void>
  /** 启用 / 停用一条规则；成功后重新读取整包读数（不做乐观更新，失败时开关保持原位）。 */
  onSetAutomationRuleEnabled: (options: {
    packageName: string
    ruleId: string
    enabled: boolean
  }) => Promise<void>
  /** 设置（省略 currentPassword）或修改（必须带 currentPassword）白名单验证密码。 */
  onSaveAccessibilityPassword: (password: string, currentPassword?: string) => void
  /** 清除验证密码；必须带上当前密码。 */
  onClearAccessibilityPassword: (currentPassword: string) => void
  /** 忘记密码时的退路：走系统生物识别/锁屏密码重置，只清密码、保留白名单。 */
  onResetAccessibilityPassword: () => void
  onRequestNotificationPermission: () => void
  onOpenPromotedNotificationSettings: () => void
  onReloadSettings: () => void
  /** 模型与密钥页的「保存密钥」：与离开页面自动保存走同一条写盘路径。 */
  onSaveCredentials: () => Promise<boolean>
  /** 本次会话中已经成功写入的凭据，用于准确判断「保存密钥」是否仍有待保存改动。 */
  settledCredentials: SettledCredentialsSnapshot
  onShareDiagnostic: () => void
}
