import appMark from './assets/app-mark.png'
import { readLanguage, saveLanguage, t, useLanguage } from './i18n'
import { colorMixSupported } from './legacyWebView'
import { formatByteCount as formatBytes, formatDuration, useDownloadTelemetry } from './downloadTelemetry'
import { useHarnessVersionActivity } from './harnessVersionActivity'
import { PluginSettings } from './components/PluginSettings'
import { ApplicationPicker } from './components/ApplicationPicker'
import { VirtualScreenSettings } from './components/VirtualScreenSettings'
import { AutomationRuleForm } from './components/AutomationRuleForm'
import type { AutomationRuleDefaults } from './components/AutomationRuleForm'
import { AutomationAppConfigForm } from './components/AutomationAppConfigForm'
import { AutomationDisclaimer } from './components/AutomationDisclaimer'
import { AppDisclaimer } from './components/AppDisclaimer'
import { HighRiskPermissionsCard } from './components/HighRiskPermissionsCard'
import { AutomationTaskCard } from './components/AutomationTaskCard'
import { AppBackground } from './components/AppBackground'
import { LanguageSettings } from './components/LanguageSettings'
import { AppearanceSettings } from './components/AppearanceSettings'
import { AppOrientationSettings } from './components/AppOrientationSettings'
import { NavigationBarSetting } from './components/NavigationBarSetting'
import { SessionManager } from './components/SessionManager'
import { DiagnosticLogPanel, HarnessLogPanel } from './ui/logs'
import { FilesScreen, type FilesRoot } from './screens/FilesScreen'
import { historyIndex } from './viewHistory'
import { RuntimeSelfCheckPanel } from './screens/RuntimeSelfCheckPanel'
import { PermissionGuideDialog, RepairDialog, ResetDialog, UpdateDialog } from './screens/Dialogs'
import { keepAliveGuideResolved, overlayFailureGuide, overlayGuideResolved, type PermissionGuide } from './ui/permissionGuide'
import { RuntimeVersionsScreen, VersionsPage, type VersionDetailPage } from './screens/RuntimeVersionsScreen'
import { lazy, Suspense, type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DeepSeaAtmosphere, WhaleBootStage, WhaleHeroBadge, WhaleProgressTrack, type WhaleMood } from './components/WhaleMascot'
import { triggerHaptic } from './platform/haptics'
import { errorMessage, runtimeErrorMessage, type NoticeTone } from './ui/messages'
import { formatRecordedAt } from './ui/formatTime'
import {
  FILES_STORAGE_DIRECTORY_BUSY_ID,
  STORAGE_DIR_ADD_BUSY_ID,
  STORAGE_DIR_CANCELLED,
  storageDirErrorCode,
  storageDirMessage,
  storageDirRemoveBusyId,
} from './ui/storageDir'
import { PhaseBadge } from './ui/phase'
import { PHASE_META } from './ui/phaseMeta'
import {
  Accessibility,
  AlertTriangle,
  ArrowLeft,
  BellRing,
  Bot,
  CheckCircle2,
  ChevronRight,
  CloudDownload,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileText,
  FolderArchive,
  FolderInput,
  Gauge,
  HardDrive,
  Image,
  KeyRound,
  LogIn,
  Loader2,
  LockKeyhole,
  Package,
  Palette,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Rocket,
  Save,
  Search,
  ScrollText,
  Settings2,
  Share2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  ListFilter,
  Smartphone,
  Square,
  SquareTerminal,
  Trash2,
  Wifi,
  Wrench,
  X,
  Blocks,
  Cable,
  ListChecks,
  MessageSquare,
} from 'lucide-react'
import { Onboarding, ONBOARDING_STORAGE_KEY } from './components/Onboarding'
import { OnlineRuntimeInstall, type InstallableRelease } from './components/OnlineRuntimeInstall'
import { FirstRunPermissions, FIRST_RUN_PERMISSIONS_STORAGE_KEY } from './components/FirstRunPermissions'
import { hasConfiguredModelCredential, MODEL_PROVIDERS } from './modelProviders'
import { firstCatalogModelId, isValidModelId } from './platform/modelCatalog'
import { CustomProviders } from './components/CustomProviders'
import { ApiKeyInput } from './components/ApiKeyInput'
import { DeviceCapabilityCard } from './components/DeviceCapabilityCard'
import { CompanionPanel } from './components/CompanionPanel'
import { RootEngineCard } from './components/RootEngineCard'
import { AppUpdateReminderDialog } from './components/AppUpdateReminderDialog'
import { useAppUpdateReminder } from './appUpdateReminder'
import { runtimeBridge } from './platform/native'
import { Capacitor } from '@capacitor/core'
import { observeKeyboardInset } from './keyboardInset'
import { applyShellFontScale, SHELL_FONT_BASELINE_PX } from './shellFont'
import { acknowledgeAutomationDisclaimer, isAutomationDisclaimerAcknowledged } from './accessibilityDisclaimer'
import { acknowledgeAppDisclaimer, isAppDisclaimerAcknowledged } from './appDisclaimer'
import { validateAccessibilityPasswordInput } from './platform/validation'
import {
  type SelfCheckOperation,
  type SelfCheckReport,
} from './runtimeSelfCheck'
import type {
  DiagnosticLogState,
  DiagnosticLogText,
  AccessibilityAutomationAction,
  AccessibilityAutomationAppConfig,
  AccessibilityAutomationAppConfigDetail,
  AccessibilityAutomationRuleInput,
  AccessibilityAutomationRuleWriteMode,
  AccessibilityAutomationRun,
  AccessibilityAutomationRules,
  AccessibilityAutomationRuns,
  AccessibilityAutomationRuntime,
  AccessibilityAutomationState,
  AccessibilityServiceStatus,
  AppUpdateChannel,
  CustomModelProvider,
  ExternalBrowserState,
  HarnessLog,
  KeepAliveState,
  MailboxDirectoryState,
  MailboxExportResult,
  MailboxImportResult,
  MailboxRoot,
  MailboxState,
  ModelCatalogResult,
  ModelConnectivityResult,
  ModelProviderId,
  OverlayBallState,
  PageNetworkAccess,
  ProviderApiKeys,
  RuntimeInstallResult,
  RuntimePhase,
  RuntimeProgress,
  RuntimeSource,
  RuntimeSettings,
  RuntimeSettingsUpdate,
  RuntimeState,
  ShizukuState,
  StorageAccessState,
  StorageDirectoryState,
  StorageDirsState,
  TerminalKind,
} from './platform/types'

import {
  DIAGNOSTIC_RETENTION_MAX,
  DIAGNOSTIC_RETENTION_DEFAULT,
  DIAGNOSTIC_RETENTION_MIN,
} from './platform/types'

const TerminalPanel = lazy(() => import('./components/TerminalPanel').then(module => ({ default: module.TerminalPanel })))

type AppView =
  | 'conversation'
  | 'sessions'
  | 'companion'
  | 'settings'
  | 'settings-models'
  | 'settings-models-providers'
  | 'settings-appearance'
  | 'settings-appearance-display'
  | 'settings-appearance-background'
  | 'settings-appearance-dsh'
  | 'settings-runtime'
  | 'settings-runtime-keepalive'
  | 'settings-runtime-network'
  | 'settings-device-shell'
  | 'settings-device-shizuku'
  | 'settings-device-root'
  | 'settings-security'
  | 'settings-security-high-risk'
  | 'settings-automation'
  | 'settings-automation-accessibility'
  | 'settings-automation-subscreen'
  | 'settings-automation-params'
  | 'settings-diagnostics'
  | 'settings-diagnostics-log'
  | 'settings-diagnostics-capability'
  | 'settings-about'
  | 'terminal'
  | 'environment'
  | 'plugins'
  | 'plugins-import'
  | 'versions'
  | VersionDetailPage
  | 'files'

/** 设置二级与三级页：按用途分层组织，避免不同类型或超长选项堆在同一屏。 */
type SettingsPage =
  | 'models'
  | 'models-providers'
  | 'appearance'
  | 'appearance-display'
  | 'appearance-background'
  | 'appearance-dsh'
  | 'runtime'
  | 'runtime-keepalive'
  | 'runtime-network'
  | 'device-shell'
  | 'device-shizuku'
  | 'device-root'
  | 'security'
  | 'security-high-risk'
  | 'automation'
  | 'automation-accessibility'
  | 'automation-subscreen'
  | 'automation-params'
  | 'diagnostics'
  | 'diagnostics-log'
  | 'diagnostics-capability'
  | 'about'
  | 'versions'
  | VersionDetailPage

const SETTINGS_PAGE_META: Record<SettingsPage, { title: string; hint: string; view: AppView; parent?: SettingsPage }> = {
  models: { title: '模型与密钥', hint: '账号登录、供应商与 API Key', view: 'settings-models' },
  // 模型页的三级页：已配置的供应商留在二级页，未配置的模板集中在这里，避免二级页被一长串「未配置」占满。
  'models-providers': { title: '添加内置供应商', hint: '选择常用内置供应商并填写密钥', view: 'settings-models-providers', parent: 'models' },
  appearance: { title: '外观与显示', hint: '语言、主题配色、方向与对话页同步', view: 'settings-appearance' },
  'appearance-display': { title: '显示与配色', hint: '字号、屏幕常亮、方向与主题配色', view: 'settings-appearance-display', parent: 'appearance' },
  'appearance-background': { title: '背景与卡片', hint: '背景图片或视频、卡片透明度与取色', view: 'settings-appearance-background', parent: 'appearance' },
  'appearance-dsh': { title: '对话页外观同步', hint: '将主题、透明度与背景同步到 Harness', view: 'settings-appearance-dsh', parent: 'appearance' },
  runtime: { title: '运行与网络', hint: '后台保活、预启动、悬浮球与网络', view: 'settings-runtime' },
  'runtime-keepalive': { title: '后台保活与悬浮球', hint: '后台保活、预启动、悬浮球与通知状态', view: 'settings-runtime-keepalive', parent: 'runtime' },
  'runtime-network': { title: '网络与浏览方式', hint: '对话页联网范围与系统浏览器', view: 'settings-runtime-network', parent: 'runtime' },
  'device-shell': { title: '设备控制', hint: 'Shizuku、设备 Shell 与 Root 通道', view: 'settings-device-shell' },
  'device-shizuku': { title: 'Shizuku 与设备 Shell', hint: 'Shizuku 授权连接与设备终端', view: 'settings-device-shizuku', parent: 'device-shell' },
  'device-root': { title: 'Root 通道与电源', hint: 'KernelSU 权限模式、安全护栏与重启/关机', view: 'settings-device-root', parent: 'device-shell' },
  security: { title: '安全与权限', hint: '系统权限引导与 AI 高危操作控制', view: 'settings-security' },
  'security-high-risk': { title: 'AI 高危操作控制', hint: 'Shizuku 命令与设备能力的权限', view: 'settings-security-high-risk', parent: 'security' },
  automation: { title: '自动化', hint: '无障碍服务、副屏与自动化规则', view: 'settings-automation' },
  'automation-accessibility': { title: '无障碍与白名单', hint: '服务状态、允许的应用名单与验证密码', view: 'settings-automation-accessibility', parent: 'automation' },
  'automation-subscreen': { title: '目标应用副屏', hint: '启停控制、分辨率、帧率与悬浮窗', view: 'settings-automation-subscreen', parent: 'automation' },
  'automation-params': { title: '运行控制与规则', hint: '总开关、当前任务、运行记录与规则配置', view: 'settings-automation-params', parent: 'automation' },
  diagnostics: { title: '诊断与自检', hint: '日志记录、环境自检与设备能力', view: 'settings-diagnostics' },
  'diagnostics-log': { title: '日志记录与导出', hint: '诊断记录开关、保留天数、查看与分享', view: 'settings-diagnostics-log', parent: 'diagnostics' },
  'diagnostics-capability': { title: '环境自检与设备能力', hint: '运行时自检、修复与设备能力检测', view: 'settings-diagnostics-capability', parent: 'diagnostics' },
  about: { title: '关于与反馈', hint: '问题反馈、交流群与免责说明', view: 'settings-about' },
  versions: { title: '版本管理', hint: '运行时版本、Harness 版本、快照与应用更新', view: 'versions' },
  'versions-runtime': { title: '运行时版本', hint: '切换上一版或恢复内置环境', view: 'versions-runtime', parent: 'versions' },
  'versions-harness': { title: 'Harness 上游版本', hint: '安装官方 dsh，管理默认版本', view: 'versions-harness', parent: 'versions' },
  'versions-snapshots': { title: '数据备份', hint: '创建、恢复与管理本机备份', view: 'versions-snapshots', parent: 'versions' },
  'versions-update': { title: '应用更新', hint: '检查更新与设置更新频道', view: 'versions-update', parent: 'versions' },
  'versions-preservation': { title: '数据保留', hint: '查看并取回更新保留的数据', view: 'versions-preservation', parent: 'versions' },
  'versions-residue': { title: '运行时占用与残留', hint: '统计占用并清理可回收残留', view: 'versions-residue', parent: 'versions' },
}

const SETTINGS_PAGES: SettingsPage[] = Object.keys(SETTINGS_PAGE_META) as SettingsPage[]
const VERSION_PAGE_ICONS = {
  'versions-runtime': HardDrive,
  'versions-harness': Package,
  'versions-snapshots': FolderArchive,
  'versions-update': Smartphone,
  'versions-preservation': ShieldCheck,
  'versions-residue': Database,
} satisfies Record<VersionDetailPage, typeof HardDrive>
const VERSION_DETAIL_PAGES = Object.keys(VERSION_PAGE_ICONS) as VersionDetailPage[]

function isSupportPage(page: SettingsPage): boolean {
  return page === 'diagnostics' || page === 'about' || SETTINGS_PAGE_META[page].parent === 'diagnostics'
}

function settingsPageOf(view: AppView): SettingsPage | null {
  const entry = SETTINGS_PAGES.find(page => SETTINGS_PAGE_META[page].view === view)
  return entry ?? null
}

/**
 * 是否属于「设置区」（设置首页与全部二级/三级设置页）。
 *
 * 设置草稿的作用范围覆盖整个设置区，区内切页共享同一份未保存内容。
 */
function isSettingsView(view: AppView): boolean {
  return view === 'settings' || settingsPageOf(view) !== null
}

/** 设置首页四大分类：互斥且覆盖所有功能，避免单条目孤立分组。 */
type SettingsHomeGroup = 'general' | 'runtime' | 'device' | 'diagnostics'

const SETTINGS_HOME_GROUPS: { id: SettingsHomeGroup; label: string }[] = [
  { id: 'general', label: '基础设置' },
  { id: 'runtime', label: '运行与数据' },
  { id: 'device', label: '设备与安全' },
  { id: 'diagnostics', label: '诊断与关于' },
]

/** 入口点下去要去哪：设置二级/三级页、外壳一级页，或全局弹窗。 */
type SettingsHomeTarget = { kind: 'page'; page: SettingsPage } | { kind: 'view'; view: AppView } | { kind: 'permissions' } | { kind: 'disclaimer' }

interface SettingsHomeEntry {
  /** 稳定标识：只用于 React key、图标与状态派生；改标题不影响它。 */
  id: string
  group: SettingsHomeGroup
  /** 标题与说明就是入口按钮上显示的文字（匹配搜索时也会检索）。 */
  title: string
  hint: string
  /** 仅用于搜索直达的子项：浏览首页时不重复展开，搜索命中时附带上级路径直接跳转。 */
  subEntry?: boolean
  breadcrumb?: string
  keywords: readonly string[]
  target: SettingsHomeTarget
  icon: ReactNode
}

/**
 * 设置首页的全部入口与可搜索子项。
 *
 * 裸字符串在渲染时统一经 `t()` 翻译，词典同步由 `src/App.settingsHome.test.tsx` 与 `src/i18n.keys.test.ts` 兜底。
 */
const SETTINGS_HOME_LINKS: SettingsHomeEntry[] = [
  // —— 基础设置：模型连接、语言与外观显示
  {
    id: 'models',
    group: 'general',
    title: '模型与密钥',
    hint: '账号登录、供应商与 API Key',
    keywords: ['模型', '密钥', 'key', 'api', 'apikey', 'api key', '供应商', 'provider', 'token', '凭据', '自定义模型', '账号', '登录', 'deepseek', 'openai', 'anthropic'],
    target: { kind: 'page', page: 'models' },
    icon: <KeyRound size={20} />,
  },
  {
    id: 'appearance',
    group: 'general',
    title: '外观与显示',
    hint: '语言、主题配色、方向与对话页同步',
    keywords: ['语言', '中文', '英文', '日语', '韩语', 'language', 'english', '主题', '外观', '字号', '字体', '深色', '浅色', '常亮', '背景', '壁纸', '视频', '图片', '透明度', '卡片', '颜色', '强调色', '方向', '横屏', '竖屏', '旋转', 'dsh', '同步', 'theme', 'font', 'appearance', 'background', 'color', 'orientation', 'landscape', 'portrait'],
    target: { kind: 'page', page: 'appearance' },
    icon: <Palette size={20} />,
  },
  {
    id: 'appearance-display',
    group: 'general',
    subEntry: true,
    breadcrumb: '外观与显示',
    title: '显示与配色',
    hint: '字号、屏幕常亮、方向与主题配色',
    keywords: ['字号', '字体', '屏幕常亮', '常亮', '方向', '横屏', '竖屏', '深色', '浅色', '强调色', '配色', 'theme', 'font', 'orientation', 'dark', 'light', 'accent'],
    target: { kind: 'page', page: 'appearance-display' },
    icon: <Settings2 size={20} />,
  },
  {
    id: 'appearance-background',
    group: 'general',
    subEntry: true,
    breadcrumb: '外观与显示',
    title: '背景与卡片',
    hint: '背景图片或视频、卡片透明度与取色',
    keywords: ['背景', '壁纸', '视频', '图片', '模糊', '卡片', '透明度', '自适应', '取色', '文字颜色', 'background', 'wallpaper', 'blur', 'card'],
    target: { kind: 'page', page: 'appearance-background' },
    icon: <Image size={20} />,
  },
  {
    id: 'appearance-dsh',
    group: 'general',
    subEntry: true,
    breadcrumb: '外观与显示',
    title: '对话页外观同步',
    hint: '将主题、透明度与背景同步到 Harness',
    keywords: ['dsh', '对话页', '同步主题', '同步背景', '侧边栏', '右侧面板', '透明度', 'sync', 'harness theme'],
    target: { kind: 'page', page: 'appearance-dsh' },
    icon: <RefreshCw size={20} />,
  },

  // —— 运行与数据：后台、联网、运行时环境、版本与文件
  {
    id: 'runtime-page',
    group: 'runtime',
    title: '运行与网络',
    hint: '后台保活、预启动、悬浮球与网络',
    keywords: ['后台', '保活', '保持', '预启动', '预热', '悬浮球', '前台服务', '通知', '实况通知', '电池', '网络', '网络访问', '联网', 'http', '浏览器', '系统浏览器', '外置浏览器', 'keepalive', 'prewarm', 'background', 'overlay', 'foreground', 'network', 'browser', 'chrome'],
    target: { kind: 'page', page: 'runtime' },
    icon: <Power size={20} />,
  },
  {
    id: 'companion',
    group: 'runtime',
    title: '设备协同',
    hint: '连接手机和电脑，按步骤协同完成任务',
    keywords: ['协同', '互联', '手机', '电脑', '远程', '任务', '设备', '文件', 'companion', 'remote', 'device'],
    target: { kind: 'view', view: 'companion' },
    icon: <Cable size={20} />,
  },
  {
    id: 'runtime-keepalive',
    group: 'runtime',
    subEntry: true,
    breadcrumb: '运行与网络',
    title: '后台保活与悬浮球',
    hint: '后台保活、预启动、悬浮球与通知状态',
    keywords: ['后台', '保活', '保持', '预启动', '预热', '悬浮球', '悬浮窗', '前台服务', '通知', '实况通知', '实时动态', '重连', 'keepalive', 'prewarm', 'overlay', 'notification'],
    target: { kind: 'page', page: 'runtime-keepalive' },
    icon: <BellRing size={20} />,
  },
  {
    id: 'runtime-network',
    group: 'runtime',
    subEntry: true,
    breadcrumb: '运行与网络',
    title: '网络与浏览方式',
    hint: '对话页联网范围与系统浏览器',
    keywords: ['网络', '联网', '网络访问', 'http', 'https', '系统浏览器', '外置浏览器', '默认浏览器', 'chrome', 'webview', 'network', 'browser'],
    target: { kind: 'page', page: 'runtime-network' },
    icon: <Wifi size={20} />,
  },
  {
    id: 'environment',
    group: 'runtime',
    title: 'Ubuntu 运行时',
    hint: '安装、更新、修复与重置运行环境',
    keywords: ['ubuntu', '运行时', '环境', '安装', '重置', '修复', '保留数据', '更新', '来源', '旧版', '历史版本', '下载', '降级', 'proot', 'linux', 'runtime', 'reset', 'repair', 'install', 'downgrade'],
    target: { kind: 'view', view: 'environment' },
    icon: <HardDrive size={20} />,
  },
  {
    id: 'versions',
    group: 'runtime',
    title: SETTINGS_PAGE_META.versions.title,
    hint: SETTINGS_PAGE_META.versions.hint,
    keywords: ['版本', 'version', '运行时版本', '上一版本', '回退', '切回', '切换', '回滚', '降级', '升级', '更新', '测试版', 'beta', '快照', '备份', '残留', '清理', 'dsh', 'apk', 'previous', 'rollback', 'switch', 'snapshot', 'update'],
    target: { kind: 'page', page: 'versions' },
    icon: <RotateCcw size={20} />,
  },
  {
    id: 'files',
    group: 'runtime',
    title: '文件管理',
    hint: '工作区、投递区与共享目录',
    keywords: ['文件', '文件夹', '目录', '工作区', '外部工作区', '投递区', '共享目录', '挂载', '导入', '导出', '分享', '浏览', '新建文件夹', 'mailbox', 'storage', 'file', 'files', 'folder', 'directory'],
    target: { kind: 'view', view: 'files' },
    icon: <FolderInput size={20} />,
  },

  // —— 设备与安全：Shizuku / Root、权限与高危控制、无障碍与副屏自动化
  {
    id: 'device-shell',
    group: 'device',
    title: '设备控制',
    hint: 'Shizuku、设备 Shell 与 Root 通道',
    keywords: ['shizuku', '设备shell', 'device shell', '终端', '设备命令', 'root', '根通道', 'kernelsu', 'su', '护栏', '电源', '重启', '关机', 'reboot', 'power'],
    target: { kind: 'page', page: 'device-shell' },
    icon: <Smartphone size={20} />,
  },
  {
    id: 'device-shizuku',
    group: 'device',
    subEntry: true,
    breadcrumb: '设备控制',
    title: 'Shizuku 与设备 Shell',
    hint: 'Shizuku 授权连接与设备终端',
    keywords: ['shizuku', '授权', '连接', '设备shell', '设备终端', 'shell', 'device shell'],
    target: { kind: 'page', page: 'device-shizuku' },
    icon: <SquareTerminal size={20} />,
  },
  {
    id: 'device-root',
    group: 'device',
    subEntry: true,
    breadcrumb: '设备控制',
    title: 'Root 通道与电源',
    hint: 'KernelSU 权限模式、安全护栏与重启/关机',
    keywords: ['root', '根通道', 'kernelsu', 'su', 'uid 0', '护栏', '严格', '最大', '重启', '关机', '电源', 'reboot', 'poweroff'],
    target: { kind: 'page', page: 'device-root' },
    icon: <KeyRound size={20} />,
  },
  {
    id: 'security',
    group: 'device',
    title: '安全与权限',
    hint: '系统权限引导与 AI 高危操作控制',
    keywords: ['安全', '权限', '授权', '系统权限', '通知权限', '存储权限', '悬浮窗', '高危', '拦截', '文件权限', '命令权限', '沙箱', 'sdcard', 'security', 'permission', 'high risk', 'guard'],
    target: { kind: 'page', page: 'security' },
    icon: <ShieldCheck size={20} />,
  },
  {
    id: 'security-permissions',
    group: 'device',
    subEntry: true,
    breadcrumb: '安全与权限',
    title: '权限说明与授权',
    hint: '查看系统权限用途并集中申请',
    keywords: ['权限', '授权', '通知', '存储', '悬浮窗', '应用列表', '安装未知应用', 'permission', 'grant'],
    target: { kind: 'permissions' },
    icon: <ShieldCheck size={20} />,
  },
  {
    id: 'security-high-risk',
    group: 'device',
    subEntry: true,
    breadcrumb: '安全与权限',
    title: 'AI 高危操作控制',
    hint: 'Shizuku 命令与设备能力的权限',
    keywords: ['高危', '拦截', '总开关', '文件修改', '系统命令', 'shizuku', 'selinux', 'mount', 'dd', 'sdcard', '密码框', 'high risk', 'permissions'],
    target: { kind: 'page', page: 'security-high-risk' },
    icon: <ShieldAlert size={20} />,
  },
  {
    id: 'automation',
    group: 'device',
    title: '自动化',
    hint: '无障碍服务、副屏与自动化规则',
    keywords: ['无障碍', '自动化', '白名单', '验证密码', '应用列表', '副屏', '虚拟屏幕', '小窗', '截图', '点击', '规则', '任务', '运行记录', 'accessibility', 'automation', 'virtual screen', 'display', 'rules'],
    target: { kind: 'page', page: 'automation' },
    icon: <Bot size={20} />,
  },
  {
    id: 'automation-accessibility',
    group: 'device',
    subEntry: true,
    breadcrumb: '自动化',
    title: '无障碍与白名单',
    hint: '服务状态、允许的应用名单与验证密码',
    keywords: ['无障碍', '白名单', '应用包名', '验证密码', '生物识别', 'accessibility', 'whitelist', 'password'],
    target: { kind: 'page', page: 'automation-accessibility' },
    icon: <Accessibility size={20} />,
  },
  {
    id: 'automation-subscreen',
    group: 'device',
    subEntry: true,
    breadcrumb: '自动化',
    title: '目标应用副屏',
    hint: '启停控制、分辨率、帧率与悬浮窗',
    keywords: ['副屏', '虚拟屏幕', '分辨率', '帧率', 'dpi', '悬浮窗', '预览', '自动跟随', 'virtual screen', 'display', 'fps'],
    target: { kind: 'page', page: 'automation-subscreen' },
    icon: <Smartphone size={20} />,
  },
  {
    id: 'automation-params',
    group: 'device',
    subEntry: true,
    breadcrumb: '自动化',
    title: '运行控制与规则',
    hint: '总开关、当前任务、运行记录与规则配置',
    keywords: ['自动化总开关', '急停', '任务', '运行记录', '规则', '新建规则', '按应用配置', '自动参数', 'rules', 'runs'],
    target: { kind: 'page', page: 'automation-params' },
    icon: <SlidersHorizontal size={20} />,
  },

  // —— 诊断与关于：日志排查、环境自检、反馈与免责声明
  {
    id: 'diagnostics',
    group: 'diagnostics',
    title: '诊断与自检',
    hint: '日志记录、环境自检与设备能力',
    keywords: ['诊断', '日志', 'log', 'logs', '记录', '保留', '导出', '分享', '排查', '报错', '错误', '崩溃', '自检', '设备能力', 'self check', 'diagnostics'],
    target: { kind: 'page', page: 'diagnostics' },
    icon: <ScrollText size={20} />,
  },
  {
    id: 'diagnostics-log',
    group: 'diagnostics',
    subEntry: true,
    breadcrumb: '诊断与自检',
    title: '日志记录与导出',
    hint: '诊断记录开关、保留天数、查看与分享',
    keywords: ['诊断日志', '运行日志', '导出', '清空日志', '保留天数', '脱敏', 'log', 'export'],
    target: { kind: 'page', page: 'diagnostics-log' },
    icon: <ScrollText size={20} />,
  },
  {
    id: 'diagnostics-capability',
    group: 'diagnostics',
    subEntry: true,
    breadcrumb: '诊断与自检',
    title: '环境自检与设备能力',
    hint: '运行时自检、修复与设备能力检测',
    keywords: ['自检', '体检', '设备能力', '能力清单', '中文输入', '截图', 'self check', 'capability'],
    target: { kind: 'page', page: 'diagnostics-capability' },
    icon: <Gauge size={20} />,
  },
  {
    id: 'about',
    group: 'diagnostics',
    title: '关于与反馈',
    hint: '问题反馈、交流群与免责说明',
    keywords: ['关于', '反馈', 'qq', '交流群', 'github', 'issue', '免责', '条款', '声明', '风险', '协议', '开源', 'license', 'about', 'feedback', 'disclaimer', 'terms'],
    target: { kind: 'page', page: 'about' },
    icon: <MessageSquare size={20} />,
  },
  {
    id: 'about-disclaimer',
    group: 'diagnostics',
    subEntry: true,
    breadcrumb: '关于与反馈',
    title: '免责条款',
    hint: '查看软件使用声明、风险提示与开源许可',
    keywords: ['免责', '条款', '声明', '风险', '法律', '协议', '开源', 'disclaimer', 'terms', 'legal', 'license'],
    target: { kind: 'disclaimer' },
    icon: <FileText size={20} />,
  },
]

// 未单独配置过关键词的子页面也按登记表进入搜索，避免新增页面只有逐级点击才能找到。
const SETTINGS_HOME_ENTRIES = [...SETTINGS_HOME_LINKS]
for (const page of SETTINGS_PAGES) {
  const { parent, title, hint } = SETTINGS_PAGE_META[page]
  if (!parent || SETTINGS_HOME_LINKS.some(link => link.target.kind === 'page' && link.target.page === page)) continue
  const group = SETTINGS_HOME_LINKS.find(link => link.target.kind === 'page' && link.target.page === parent)?.group
  if (!group) continue
  const versionPage = VERSION_DETAIL_PAGES.find(candidate => candidate === page)
  const Icon = versionPage ? VERSION_PAGE_ICONS[versionPage] : Plus
  SETTINGS_HOME_ENTRIES.push({
    id: page, group, title, hint, breadcrumb: SETTINGS_PAGE_META[parent].title,
    subEntry: true, icon: <Icon size={20} />, target: { kind: 'page', page },
    keywords: page === 'versions-snapshots' ? ['快照', 'backup', 'snapshot'] : [],
  })
}

/** 按功能词本地匹配入口，不发请求、不改运行状态。 */
function matchesSettingsHomeQuery(entry: SettingsHomeEntry, query: string): boolean {
  const tokens = query.toLowerCase().split(/\s+/).filter(token => token !== '')
  if (tokens.length === 0) return true
  const group = SETTINGS_HOME_GROUPS.find(item => item.id === entry.group)
  const breadcrumbText = entry.breadcrumb === undefined ? '' : `${entry.breadcrumb} ${t(entry.breadcrumb)}`
  const haystack = `${entry.title} ${t(entry.title)} ${entry.hint} ${t(entry.hint)} ${breadcrumbText} ${group?.label ?? ''} ${t(group?.label ?? '')} ${entry.keywords.join(' ')}`.toLowerCase()
  return tokens.every(token => haystack.includes(token))
}

/** 外壳视图的全部取值：由 SETTINGS_PAGE_META 自动派生全部二级/三级页，避免新增子页漏写导致历史回退失效。 */
const APP_VIEWS: AppView[] = [
  'conversation',
  'sessions',
  'companion',
  'settings',
  ...SETTINGS_PAGES.map(page => SETTINGS_PAGE_META[page].view),
  'terminal',
  'environment',
  'plugins',
  'plugins-import',
  'files',
]

/**
 * 主视图：外壳历史栈的栈底，应用启动时也总是落在这里。
 *
 * 回到主视图之后再按返回键，WebView 已经没有可回退的历史（canGoBack() 为 false），
 * 原生侧据此把任务退到后台，而不是结束应用；从设置二级页到主视图的每一级都能原路退回。
 */
const ROOT_VIEW: AppView = 'conversation'

/** 写进 history.state 的视图字段名。 */
const VIEW_STATE_KEY = 'dshView'
/** 写进 history.state 的前序视图字段名，用于前进/后退后仍能识别上一条历史记录。 */
const PREV_VIEW_STATE_KEY = 'dshPrevView'

function isAppView(value: unknown): value is AppView {
  return typeof value === 'string' && (APP_VIEWS as string[]).includes(value)
}

/** 只认本应用写入的历史状态：其它来源（含 null）一律视为未知，不把外部状态当成视图。 */
function viewFromHistoryState(state: unknown): AppView | null {
  if (typeof state !== 'object' || state === null) return null
  const value = (state as Record<string, unknown>)[VIEW_STATE_KEY]
  return isAppView(value) ? value : null
}

function prevViewFromHistoryState(state: unknown): AppView | null {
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

function viewFromHash(hash: string): AppView | null {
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
function pushViewEntry(view: AppView, prev: AppView | null = null): void {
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
function replaceViewEntry(view: AppView, prev: AppView | null = null): void {
  const index = historyIndex(window.history.state) ?? 0
  window.history.replaceState(viewEntry(view, prev, index), '', viewAddress(view))
}


interface Notice {
  id: number
  message: string
  tone: NoticeTone
}


/**
 * 内置 PRoot 运行器唯一支持的 ABI。
 *
 * 与原生 `RuntimeStore.RUNNER_ABI`（`android/.../runtime/RuntimeStore.kt`）以及
 * `android/app/build.gradle` 的 `abiFilters 'arm64-v8a'` 是同一个值：三处改一处就得同时改。
 */
const RUNNER_ABI = 'arm64-v8a'

/** 首次状态还没回来时的架构占位值（即 `EMPTY_RUNTIME.architecture`），不是真实读数。 */
const PENDING_ARCHITECTURE = '检测中'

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
function runnerIssue(runtime: RuntimeState): 'abi' | 'library' | null {
  if (runtime.runnerAvailable) return null
  if (runtime.architecture === RUNNER_ABI) return 'library'
  if (runtime.architecture === PENDING_ARCHITECTURE) return null
  return 'abi'
}

/** 运行组件不可用时的说明：按原因给出真正能做的下一步。 */
function runnerIssueMessage(runtime: RuntimeState): string {
  return runnerIssue(runtime) === 'abi'
    ? t("这台设备的首选 CPU 架构是 {0}，内置 PRoot 运行器只有 arm64-v8a 版本；换装新版应用不会改变这一点。", runtime.architecture)
    : t("这个安装包里没有可用的 PRoot 运行器（libdsh_proot.so / libdsh_proot_loader.so 缺失或不可读）。请安装官方发布的 arm64 安装包。")
}

/** 环境详情里「运行组件」那一行的值：不可用时带上原因，别只留一个「不可用」。 */
function runnerStatusLabel(runtime: RuntimeState): string {
  if (runtime.runnerAvailable) return t("可用")
  switch (runnerIssue(runtime)) {
    case 'abi': return t("不可用（设备架构不是 arm64-v8a）")
    case 'library': return t("不可用（安装包缺少运行器）")
    default: return t("不可用")
  }
}

/**
 * 错误文案后面的原始错误码。
 *
 * 前端只登记了原生全部受控码的一部分，命中不了就落到「运行环境操作失败，请重试；若仍然失败，
 * 请查看「诊断与日志」。」这句通用文案上，用户照着截图反馈时也说不清是哪一条。把码原样附在
 * 后面，下一次报障就能直接定位（诊断日志里的 `RUNTIME_PHASE|phase=error|code=…` 同一口径）。
 */
function RuntimeErrorCode({ code }: { code: string | undefined }) {
  if (code === undefined) return null
  return <> <code className="error-code">{code}</code></>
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

/** 读取中为 undefined，失败为 null；占位值只用于初始化输入，不能显示或提交。 */
type DiagnosticRead = DiagnosticLogState | null | undefined
const EMPTY_DIAGNOSTIC: DiagnosticLogState = {
  enabled: false,
  retentionDays: DIAGNOSTIC_RETENTION_DEFAULT,
  includeHarnessLog: true,
  harnessLogAvailable: false,
  fileCount: 0,
  totalBytes: 0,
  lastEntryAtMillis: 0,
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
 * 后台自动保存的互斥 ID，用来把它和「用户主动保存」区分开。
 *
 * 为什么要区分：两者都会写盘，但**只有后者是用户动作**。自动保存由防抖触发，用户可能正在
 * 敲下一个字符，因此它不能有任何可见副作用 —— 不许禁用输入控件（WebView 里被禁用的
 * `<input>` 一定失焦，Android 随即收起输入法框），也不许清空用户刚输入的凭据。
 * 界面上「保存中...」的徽标也只认用户主动保存那份，不要打着字闪一下。
 */
const AUTOSAVE_BUSY_ID = 'autosave-settings'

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
 * 剔除「已经落盘且没再改过」的凭据条目。
 *
 * 用途：保存不再清空密钥输入框（清屏会让用户以为刚打的字被吞掉），用户看到的那份原文
 * 于是还留在草稿里。不在这里剔掉，每次自动保存、每次点「保存」都会把同一份密钥再传一遍。
 * 值一旦变了（用户接着补字符、或整段换掉）就照常提交：判据是「值与上次落盘的一致」。
 */
function omitSettled(current: Record<string, string>, settled: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(current)) {
    if (settled[key] !== value) next[key] = value
  }
  return next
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

function Brand() {
  return (
    <div className="brand" aria-label="DeepSeek Harness">
      <span className="brand-symbol" aria-hidden="true"><img src={appMark} alt="" width={26} height={26} /></span>
      <span className="brand-name">deepseek</span>
      <span className="brand-badge">HARNESS</span>
    </div>
  )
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

/** 总开关三态 → 界面标签。未知取值不猜，按「关闭」显示（与原生 fail-closed 口径一致）。 */
function automationRuntimeLabel(runtime: AccessibilityAutomationRuntime): string {
  if (runtime === 'running') return t("自动化运行中")
  if (runtime === 'paused') return t("自动化已暂停")
  return t("自动化已关闭")
}

/** 系统侧无障碍服务三态 → 界面标签。 */
function accessibilityServiceLabel(status: AccessibilityServiceStatus): string {
  if (status === 'connected') return t("无障碍服务已连接")
  if (status === 'enabled_disconnected') return t("系统已开启，但服务未连接")
  return t("系统未开启")
}

/**
 * 把「相对开机时刻的毫秒数」显示成人能读的时长。
 *
 * 运行记录里的时间是原生侧的 `SystemClock.elapsedRealtime()`，**不是**墙上时钟，
 * 所以这里绝不把它渲染成一个日期时间——那会显示成一个 1970 年附近的假时间点。
 */
function formatElapsedSinceBoot(atMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(atMs / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return t("{0} 小时 {1} 分前", hours, minutes)
  if (minutes > 0) return t("{0} 分 {1} 秒前", minutes, seconds)
  return t("{0} 秒前", seconds)
}

/** 一条运行记录的结果标签：受控码的中文说明优先，读不懂就显示原始码（绝不改写成「已跳过」）。 */
function automationRunLabel(run: AccessibilityAutomationRun): string {
  return run.message ?? run.code
}

interface AppSidebarProps {
  activeView: AppView
  onNavigate: (view: AppView) => void
}

function isPluginView(view: AppView): boolean {
  return view === 'plugins' || view === 'plugins-import'
}

type NavDirection = 'none' | 'tab' | 'forward' | 'back'

function viewDepth(view: AppView): number {
  if (view === 'conversation' || view === 'plugins' || view === 'settings') return 0
  const page = settingsPageOf(view)
  if (page !== null) return SETTINGS_PAGE_META[page].parent === undefined ? 1 : 2
  return 1
}

function navDirectionOf(from: AppView, to: AppView): NavDirection {
  if (from === to) return 'none'
  const fromDepth = viewDepth(from)
  const toDepth = viewDepth(to)
  if (fromDepth === 0 && toDepth === 0) return 'tab'
  if (toDepth > fromDepth) return 'forward'
  if (toDepth < fromDepth) return 'back'
  return 'forward'
}

/**
 * 外壳导航轨道：窄屏保留图标，宽屏显示文字。
 *
 * 入口只负责切换外壳视图，真正的 Harness 会话仍由运行时页面管理；
 * 因此侧栏不会把会话正文、凭据或终端输出放进 DOM。
 */
function AppSidebar({ activeView, onNavigate }: AppSidebarProps) {
  // 「版本管理」也归在设置轨道高亮里：它是从设置首页进入的一级页，底部导航不该看起来像「没进设置」。
  // 「文件管理」与「版本管理」是从设置首页进入的一级页：底部导航/侧栏仍算在设置里，
  // 否则用户进到这两页会觉得「我没在设置里」。
  const settingsActive = isSettingsView(activeView) || activeView === 'environment' || activeView === 'terminal' || activeView === 'files' || activeView === 'companion'
  const item = (view: AppView, label: string, icon: ReactNode, active: boolean, className = '') => (
    <button
      className={`sidebar-item ${active ? 'is-active' : ''} ${className}`}
      type="button"
      aria-label={t(label)}
      aria-current={active ? 'page' : undefined}
      title={t(label)}
      onClick={() => {
        if (!active) triggerHaptic('light')
        onNavigate(view)
      }}
    >
      {icon}<span>{t(label)}</span>
    </button>
  )

  return (
    <aside className="app-sidebar" aria-label={t('应用导航')}>
      <button
        className={`sidebar-mark ${activeView === 'sessions' ? 'is-active' : ''}`}
        type="button"
        aria-label={t('会话管理')}
        aria-current={activeView === 'sessions' ? 'page' : undefined}
        title={t('会话管理')}
        onClick={() => {
          if (activeView !== 'sessions') triggerHaptic('light')
          onNavigate('sessions')
        }}
      >
        <img className="app-mark" src={appMark} alt="" width={26} height={26} />
        <span>{t('会话')}</span>
      </button>
      <nav className="sidebar-nav">
        {item('conversation', '对话', <MessageSquare size={20} />, activeView === 'conversation')}
        {item('plugins', '插件管理', <Blocks size={20} />, isPluginView(activeView))}
      </nav>
      <div className="sidebar-bottom">
        {item('settings', '应用设置', <Settings2 size={20} />, settingsActive)}
      </div>
    </aside>
  )
}

/** 手机横竖屏使用底部导航；会话管理由页头鲸鱼入口打开。 */
function BottomNavigation({ activeView, onNavigate }: AppSidebarProps) {
  const items: { view: AppView; label: string; icon: ReactNode; active: boolean }[] = [
    { view: 'conversation', label: '首页', icon: <MessageSquare size={20} />, active: activeView === 'conversation' || activeView === 'sessions' },
    { view: 'plugins', label: '插件', icon: <Blocks size={20} />, active: isPluginView(activeView) },
    { view: 'settings', label: '设置', icon: <Settings2 size={20} />, active: isSettingsView(activeView) || activeView === 'environment' || activeView === 'terminal' || activeView === 'files' || activeView === 'companion' },
  ]
  return (
    <nav className="bottom-navigation" aria-label={t('底部导航')}>
      {items.map(item => (
        <button key={item.view} type="button" className={`bottom-navigation-item ${item.active ? 'is-active' : ''}`}
          aria-label={t(item.label)} title={t(item.label)} aria-current={item.active ? 'page' : undefined}
          onClick={() => {
            if (!item.active) triggerHaptic('light')
            onNavigate(item.view)
          }}>
          {item.icon}
          <span>{t(item.label)}</span>
        </button>
      ))}
    </nav>
  )
}


function runtimeInstalled(runtime: RuntimeState): boolean {
  return runtime.installedVersion !== undefined || ['ready', 'running', 'stopping'].includes(runtime.phase)
}

function runtimeTransitioning(runtime: RuntimeState): boolean {
  return ['preparing', 'downloading', 'verifying', 'extracting'].includes(runtime.phase)
}

/** 通知权限显示文案；三种状态都由原生端给出，前端不猜测系统行为。 */
const NOTIFICATION_PERMISSION_LABELS = {
  granted: '已授予',
  prompt: '未授予',
  unsupported: '系统不支持',
} as const

/** 最近一次停止的判定方式：只区分「用户主动停止」与「运行时自己停了」。 */
type LastStopReason = 'none' | 'user' | 'self'

/**
 * 「上次停止」的显示文案。
 *
 * `none` 表示**本次会话没有观察到停止**，不是「从未停止」：应用看不到原生侧更早的记录，
 * 这里不替它编一个结论。
 */
const LAST_STOP_LABELS: Record<LastStopReason, string> = {
  none: '本次会话未记录',
  user: '用户停止',
  self: '自行停止（可能空闲自动停止）',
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

interface ConversationScreenProps {
  busy: string | null
  /** Harness 版本安装/切换还在跑：原生侧会一直持有生命周期锁，此时不能放启动请求进去排队。 */
  harnessVersionBusy: boolean
  settingsRestarting: boolean
  keepAlive: KeepAliveState
  runtime: RuntimeState
  onInstall: () => void
  onLaunch: () => void
  onOpenSession: (sessionId?: string) => void
  /** 启动卡片上那一格按需求从「应用设置」换成「停止」：只管停 Harness 服务。 */
  onStop: () => void
  onOpenTerminal: () => void
  onlineUpdateAvailable: boolean
  onUpdate: () => void
}

function ConversationScreen({ busy, harnessVersionBusy, keepAlive, runtime, settingsRestarting, onInstall, onLaunch, onOpenSession, onStop, onOpenTerminal, onlineUpdateAvailable, onUpdate }: ConversationScreenProps) {
  const installed = runtimeInstalled(runtime)
  const transitioning = runtimeTransitioning(runtime)
  const updateAvailable = installed && (runtime.updateAvailable || onlineUpdateAvailable) && !transitioning
  const progress = runtime.totalBytes > 0
    ? Math.min(100, Math.round((runtime.downloadedBytes / runtime.totalBytes) * 100))
    : 0
  // 门屏是「用户最容易怀疑卡死」的地方：阶段切换会重置字节口径，以 phase 作为分段键。
  const downloadTelemetry = useDownloadTelemetry(runtime.downloadedBytes, runtime.totalBytes, transitioning, runtime.phase)
  // 自动启动已移除，开机后空闲停在门屏才是常态。若空闲也沿用「正在打开」，
  // 用户会以为界面卡在启动流程里；只有用户真的点了「打开对话」才该说「正在…」。
  const launchingHarness = busy === 'launch'
  // 「已就绪」与「已在运行」要分开说：服务已经跑起来时再讲「打开时才启动」是错的，
  // 而这句话恰恰是用户判断「点了以后要不要等」的依据。
  const serviceRunning = runtime.phase === 'running'
  // 停止要几秒，期间打开按钮是禁用的：此时还写「点击「打开对话」开始」，用户点了没反应。
  const stoppingHarness = busy === 'stop'
  // Harness 版本安装/切换与启动共用原生生命周期锁：期间启动请求不再排队（原生会直接拒绝），
  // 界面也必须提前禁用，否则用户只会看到一条「操作正在进行」的错误。
  const versionBusy = harnessVersionBusy
  const whaleMood: WhaleMood = busy === 'launch' || transitioning || versionBusy || settingsRestarting
    ? 'busy'
    : runtime.phase === 'error'
      ? 'error'
      : serviceRunning
        ? 'running'
        : installed
          ? 'ready'
          : 'idle'

  return (
    <div className="screen conversation-gate">
      {/* 运行阶段徽章只保留页头那一处：同一屏里重复两个相同状态纯属噪声。 */}
      <div className="screen-heading">
        <div>
          <p className="eyebrow">{t("Harness 对话")}</p>
          <h1>{versionBusy ? t("正在处理版本") : runtime.phase === 'error' ? t("运行环境出现问题") : installed ? (launchingHarness ? t("正在进入对话") : stoppingHarness ? t("正在停止运行环境") : t("对话已就绪")) : t("准备运行环境")}</h1>
        </div>
      </div>

      <section className="launch-panel" data-phase={whaleMood}>
        <span className="launch-panel-sheen" aria-hidden="true" />
        <WhaleHeroBadge mood={whaleMood} />
        <div className="launch-copy">
          <h2>
            {settingsRestarting
              ? t("正在重启 Harness")
              : versionBusy
              ? t("版本操作进行中")
              : runtime.phase === 'error'
              ? installed
                ? t("运行环境启动失败")
                : t("安装未完成")
              : transitioning
              ? t(PHASE_META[runtime.phase].label)
              : installed
                ? launchingHarness
                  ? t("正在打开 Harness 对话")
                  : stoppingHarness
                    ? t("正在停止本机服务")
                    : serviceRunning
                      ? t("点击「打开对话」进入对话")
                      : t("点击「打开对话」开始")
                : t("首次使用需要准备运行环境")}
          </h2>
          {!settingsRestarting && <p>
            {versionBusy
              ? t("版本操作完成后才能打开对话，请等待当前操作结束。")
              : runtime.phase === 'error'
              ? <>{runtimeErrorMessage(runtime.errorCode)}<RuntimeErrorCode code={runtime.errorCode} /></>
              : transitioning
              ? `${formatBytes(runtime.downloadedBytes)} / ${formatBytes(runtime.totalBytes)}`
              : installed
                ? launchingHarness
                  ? t("正在启动本机服务并进入对话…")
                  : stoppingHarness
                    ? t("停止完成后即可重新打开对话。")
                    : serviceRunning
                      ? t("本机服务正在运行，打开后即可继续对话。")
                      : t("打开对话时才会启动本机服务。")
                : t("安装时会校验运行时完整性；从网络下载的，中断后可以继续。")}
          </p>}
        </div>

        {transitioning && (
          <div className="download-progress gate-progress" aria-live="polite">
            <div className="progress-copy"><span>{t(PHASE_META[runtime.phase].label)}</span><strong>{runtime.totalBytes > 0 ? `${progress}%` : t("处理中")}</strong></div>
            <WhaleProgressTrack progress={progress} indeterminate={runtime.totalBytes <= 0} />
            <div className="progress-detail progress-telemetry">
              <span>{t("已用 {0}", formatDuration(downloadTelemetry.elapsedMs))}</span>
              {downloadTelemetry.speedBytesPerSec > 0 && (
                <span>{t("速度 {0}/秒", formatBytes(downloadTelemetry.speedBytesPerSec))}</span>
              )}
              {downloadTelemetry.etaMs !== null && (
                <span>{t("剩余约 {0}", formatDuration(downloadTelemetry.etaMs))}</span>
              )}
            </div>
            {runtime.phase === 'downloading' && downloadTelemetry.stalled && (
              <div className="progress-note">{t("网络较慢，正在等待数据…")}</div>
            )}
          </div>
        )}

        <div className="launch-actions">
          {/*
            运行组件不可用时**不禁用**这几个按钮：禁用后界面只剩一句提示，用户点不动任何东西，
            也拿不到原因（真机反馈：卡片说「请重试」，按钮却是灰的）。改成可点，由
            requestRuntimeInstall()/repairRuntime() 的守卫当场按原因说明为什么装不了。
          */}
          {!installed && !transitioning && (
            <button className="button button-primary button-cta-glow" type="button" onClick={onInstall} disabled={busy !== null || versionBusy}>
              {busy === 'install' ? <Loader2 className="spin" size={18} /> : <Download size={18} />}
              {runtime.phase === 'error' ? t("重试安装") : t("安装运行环境")}
            </button>
          )}
          {updateAvailable && (
            <button className="button button-primary button-cta-glow" type="button" onClick={onUpdate} disabled={busy !== null || versionBusy || settingsRestarting || runtime.phase === 'running' || runtime.phase === 'stopping'}>
              {busy === 'runtime-update-check'
                ? <><Loader2 className="spin" size={18} />{t("正在检查可用版本…")}</>
                : <><RefreshCw size={18} />{t("更新运行环境")}</>}</button>
          )}
          {installed && !transitioning && busy !== 'launch' && (
            <button className="button button-primary button-cta-glow" type="button" onClick={() => onLaunch()} disabled={busy !== null || versionBusy || settingsRestarting}>
              <Play size={18} fill="currentColor" />{t("打开对话")}</button>
          )}
          {runtime.phase === 'error' && installed && (
            <button className="button button-secondary" type="button" onClick={onOpenTerminal} disabled={busy !== null || versionBusy}>
              <SquareTerminal size={18} />{t("打开终端排查")}</button>
          )}
          {/* 这一格是「停止 Harness 服务」：应用设置入口在顶部图标与底部导航里都有，
              不必占着启动卡片的重心；没在跑的时候不摆一个按不动的停止键。 */}
          {runtime.phase === 'running' && (
            <button className="button button-secondary" type="button" onClick={onStop} disabled={busy !== null || versionBusy}>
              <Square size={18} />{t("停止")}</button>
          )}
        </div>
      </section>

      {keepAlive.reconnectRequired && !transitioning && (
        <div className="inline-alert warning" role="alert">
          <AlertTriangle size={19} />
          <div>
            <strong>{t("需要重新连接")}</strong>
            <span>{t("应用进程已被系统结束，当前连接已失效。请重新连接以启动 Harness。")}</span>
          </div>
          <button className="button button-primary compact-button" type="button" onClick={() => onLaunch()} disabled={busy !== null || versionBusy || settingsRestarting || !installed}>
            {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("重新连接")}
          </button>
        </div>
      )}

      {/* 两种原因的下一步不同，所以这里不能再用一条合并文案；详见 runnerIssue()。 */}
      {runnerIssue(runtime) !== null && (
        <div className="inline-alert warning" role="alert">
          <AlertTriangle size={19} />
          <div><strong>{t("缺少本机运行组件")}</strong><span>{runnerIssueMessage(runtime)}</span></div>
        </div>
      )}
      {installed && !transitioning && <SessionManager embedded disabled={busy !== null || versionBusy || settingsRestarting} onBack={() => undefined} onOpenHarness={onOpenSession} />}
    </div>
  )
}

/**
 * 页面网络访问的四档；HTTP 与 HTTPS 各自独立。
 *
 * 文案与 `HarnessPageNetworkPolicy` 的行为一一对应；改动档位时两边要一起改，
 * 否则用户在设置里看到的描述会与真实放行范围不符。
 */
const PAGE_NETWORK_ACCESS_OPTIONS: Array<{ value: PageNetworkAccess; label: string; hint: string }> = [
  { value: 'app', label: '仅本应用内', hint: '仅访问本机 Harness 与插件市场' },
  { value: 'https', label: '允许 HTTPS 连接', hint: '额外允许 HTTPS 资源，不开放明文 HTTP' },
  // 这一档只放开明文：公网 https 仍然拒绝，想放得全得选下一档。
  { value: 'http', label: '允许 HTTP 连接', hint: '额外允许明文 HTTP，不含公网 HTTPS' },
  { value: 'all', label: '全部网络连接', hint: '额外允许 HTTP 和 HTTPS 资源，不允许页面跳转到外部网站' },
]

function pageNetworkAccessLabel(value: PageNetworkAccess | undefined): string {
  const fallback = PAGE_NETWORK_ACCESS_OPTIONS[0]
  return (PAGE_NETWORK_ACCESS_OPTIONS.find(option => option.value === (value ?? 'app')) ?? fallback).label
}

interface EnvironmentScreenProps {
  busy: string | null
  bundledSource: boolean
  /** Harness 版本长操作进行中：启动/修复都会排在它的生命周期锁后面，必须先挡住。 */
  harnessVersionBusy: boolean
  settingsRestarting: boolean
  runtime: RuntimeState
  suggestedRelease?: InstallableRelease
  onBack: () => void
  onInstall: () => void
  onInstallOnline: (source: RuntimeSource, version: string) => void
  onReset: () => void
  onRepair: () => void
  onStart: () => void
  onStop: () => void
  onUpdate: () => void
  pageNetworkAccess?: PageNetworkAccess
}

interface RuntimeUpdateSuggestion {
  installedVersion: string
  release: InstallableRelease
}

function EnvironmentScreen({ busy, bundledSource, harnessVersionBusy, runtime, suggestedRelease, settingsRestarting, onBack, onInstall, onInstallOnline, onReset, onRepair, onStart, onStop, onUpdate, pageNetworkAccess }: EnvironmentScreenProps) {
  const inProgress = ['preparing', 'downloading', 'verifying', 'extracting'].includes(runtime.phase)
  const installed = runtimeInstalled(runtime)
  const repairUnavailable = ['RUNTIME_VERSION_MISSING', 'RUNTIME_SOURCE_NEEDED', 'RUNTIME_REPAIR_UNAVAILABLE', 'RUNTIME_LIBRARY_VERSION_MISSING', 'ARCHIVE_DIGEST_MISMATCH', 'MANIFEST_INVALID', 'MANIFEST_DIGEST_MISMATCH'].includes(runtime.errorCode ?? '')
  /**
   * 修复只在「运行环境已停下、且没有长操作」时出现。
   *
   * npm 安装 Harness 期间 `runtime.phase` 仍是 `ready`，但它并不是可操作的空闲态：
   * 修复与启动都会排在原生生命周期锁后面。按钮若还在，用户点下去只会等到安装结束。
   */
  const canRepair = installed && !inProgress && runtime.phase !== 'running' && runtime.phase !== 'stopping' && !harnessVersionBusy
  const progress = runtime.totalBytes > 0
    ? Math.min(100, Math.round((runtime.downloadedBytes / runtime.totalBytes) * 100))
    : 0

  const measurableProgress = ['preparing', 'downloading', 'extracting'].includes(runtime.phase) && runtime.totalBytes > 0
  // 阶段切换（下载→校验→安装）会更换字节口径，按 phase 分段计时计速。
  const downloadTelemetry = useDownloadTelemetry(runtime.downloadedBytes, runtime.totalBytes, inProgress, runtime.phase)
  // 速度/ETA 只在真有字节流的两段展示；preparing 读本地、verifying 算哈希，给速度反而误导。
  const showTransferRate = runtime.phase === 'downloading' || runtime.phase === 'extracting'
  const steps: Array<{ id: string; label: string }> = [
    { id: 'acquire', label: bundledSource ? t("读取") : t("下载") },
    { id: 'verify', label: t("校验") },
    { id: 'install', label: t("安装") },
    { id: 'ready', label: t("就绪") },
  ]
  const currentStep = installed
    ? 3
    : runtime.phase === 'preparing' || runtime.phase === 'downloading'
      ? 0
      : runtime.phase === 'verifying'
        ? 1
        : runtime.phase === 'extracting'
          ? 2
          : -1

  return (
    <div className="screen environment-screen">
      <div className="screen-heading management-heading">
        <div>
          <p className="eyebrow">{t("应用管理")}</p>
          <h1>{t("Ubuntu 运行时")}</h1>
        </div>
        <div className="heading-actions">
          <PhaseBadge phase={runtime.phase} />
          <button className="icon-button" type="button" aria-label={t("返回设置")} title={t("返回设置")} onClick={onBack}><ArrowLeft size={19} /></button>
        </div>
      </div>

      <section className="runtime-overview">
        <div className="runtime-title-row">
          <span className="runtime-logo" aria-hidden="true"><img src={appMark} alt="" width={34} height={34} /></span>
          <div>
            <h2>Ubuntu 24.04</h2>
            <p>{runtime.installedVersion === undefined ? t("等待安装") : t("运行时 {0}", runtime.installedVersion)}</p>
          </div>
        </div>

        {inProgress && (
          <div className="download-progress" aria-live="polite">
            <div className="progress-copy">
              <span>{t(PHASE_META[runtime.phase].label)}</span>
              <strong>{measurableProgress ? `${progress}%` : t("处理中")}</strong>
            </div>
            <WhaleProgressTrack progress={progress} indeterminate={!measurableProgress} />
            <div className="progress-detail">
              <span>{formatBytes(runtime.downloadedBytes)}</span>
              <span>{formatBytes(runtime.totalBytes)}</span>
            </div>
            <div className="progress-detail progress-telemetry">
              <span>{t("已用 {0}", formatDuration(downloadTelemetry.elapsedMs))}</span>
              {showTransferRate && downloadTelemetry.speedBytesPerSec > 0 && (
                <span>{t("速度 {0}/秒", formatBytes(downloadTelemetry.speedBytesPerSec))}</span>
              )}
              {showTransferRate && downloadTelemetry.etaMs !== null && (
                <span>{t("剩余约 {0}", formatDuration(downloadTelemetry.etaMs))}</span>
              )}
            </div>
            {runtime.phase === 'downloading' && downloadTelemetry.stalled && (
              <div className="progress-note">{t("网络较慢，正在等待数据…")}</div>
            )}
          </div>
        )}

        <div className="install-steps" aria-label={t("安装阶段")}>
          {steps.map((step, index) => {
            const complete = installed || currentStep > index
            const active = currentStep === index && !installed
            return (
              <div className={`install-step ${complete ? 'complete' : ''} ${active ? 'active' : ''}`} key={step.id}>
                <span>{complete ? <CheckCircle2 size={17} /> : index + 1}</span>
                <small>{t(step.label)}</small>
              </div>
            )
          })}
        </div>

        <div className="runtime-actions">
          {!installed && !inProgress && (
            <button className="button button-primary" type="button" onClick={onInstall} disabled={busy !== null || harnessVersionBusy}>
              {busy === 'install' ? <Loader2 className="spin" size={18} /> : <CloudDownload size={18} />}
              {bundledSource ? t("安装内置环境") : t("下载并安装")}
            </button>
          )}
          {runtime.updateAvailable && installed && !inProgress && (
            <button className="button button-primary" type="button" onClick={onUpdate} disabled={busy !== null || harnessVersionBusy || runtime.phase === 'running'}>
              <RefreshCw size={18} />{runtime.phase === 'running' ? t("停止后更新") : t("更新运行环境")}
            </button>
          )}
          {runtime.phase === 'ready' && (
            <button className="button button-primary" type="button" onClick={onStart} disabled={busy !== null || harnessVersionBusy || settingsRestarting}>
              {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <Play size={18} fill="currentColor" />}
              {t("启动")}</button>
          )}
          {runtime.phase === 'running' && (
            <button className="button button-secondary" type="button" onClick={onStop} disabled={busy !== null || harnessVersionBusy}>
              {busy === 'stop' ? <Loader2 className="spin" size={18} /> : <Power size={18} />}
              {t("停止")}</button>
          )}
          {canRepair && (
            <button className="button button-secondary" type="button" onClick={onRepair} disabled={busy !== null || repairUnavailable}>
              <Wrench size={18} />
              {t("保留数据修复")}</button>
          )}
          {(installed || runtime.phase === 'error') && (
            <button className="button button-danger-quiet" type="button" onClick={onReset} disabled={busy !== null || harnessVersionBusy}>
              <RotateCcw size={18} />
              {t("重置环境")}</button>
          )}
        </div>
        <OnlineRuntimeInstall key={suggestedRelease?.version} mode={installed ? 'update' : 'install'} initialRelease={suggestedRelease} disabled={busy !== null || inProgress || harnessVersionBusy || settingsRestarting || runtime.phase === 'running' || runtime.phase === 'stopping' || !runtime.runnerAvailable} onInstall={onInstallOnline} />
        {harnessVersionBusy && (
          <p className="settings-note" role="status">
            <Loader2 className="spin" size={16} /> {t("版本操作正在进行，完成前不能启动、修复或重置运行环境。")}
          </p>
        )}
      </section>

      {runtime.updateAvailable && installed && (
        <div className="inline-alert warning" role="alert">
          <AlertTriangle size={19} />
          <div><strong>{t("安装包内置的运行环境有更新")}</strong><span>{t("更新会替换 Ubuntu 运行时的系统目录。你的整个用户空间 /root（会话、模型密钥、Harness 设置、附件、技能、插件、工作区文件，以及你自己在 /root 下建的目录）都会保留；旧令牌与旧脚本不会搬回，撞名没搬回的项会留在「数据保留」里可取回。")}</span></div>
        </div>
      )}

      {runtime.phase === 'error' && (
        <div className="inline-alert danger" role="alert">
          <AlertTriangle size={19} />
          <div><strong>{installed ? t("运行环境启动失败") : t("安装未完成")}</strong><span>{runtimeErrorMessage(runtime.errorCode)}<RuntimeErrorCode code={runtime.errorCode} /></span></div>
        </div>
      )}

      <section className="detail-section" aria-labelledby="environment-details">
        <h2 id="environment-details">{t("环境详情")}</h2>
        <div className="detail-list">
          <div className="detail-row"><span><Cpu size={18} />{t("架构")}</span><strong>{t(runtime.architecture)}</strong></div>
          <div className="detail-row"><span><Database size={18} />{t("运行时大小")}</span><strong>{formatBytes(runtime.totalBytes)}</strong></div>
          <div className="detail-row"><span><Gauge size={18} />{t("运行组件")}</span><strong>{runnerStatusLabel(runtime)}</strong></div>
          <div className="detail-row"><span><LockKeyhole size={18} />{t("网络访问")}</span><strong>{t(pageNetworkAccessLabel(pageNetworkAccess))}</strong></div>
        </div>
      </section>
    </div>
  )
}

interface TerminalScreenProps {
  initialKind: TerminalKind
  bridge: typeof runtimeBridge
  fontSize: number
  /** 版本/运行时长操作期间不创建新的终端会话，避免原生请求排队。 */
  operationBusy: boolean
  onAuthorize: () => void
  onBack: () => void
  onConnect: () => void
  onError: (message: string) => void
  onOpenEnvironment: () => void
  onOpenShizuku: () => void
  runtime: RuntimeState
  shizuku: ShizukuState
}

function TerminalScreen({ bridge, fontSize, initialKind, operationBusy, onAuthorize, onBack, onConnect, onError, onOpenEnvironment, onOpenShizuku, runtime, shizuku }: TerminalScreenProps) {
  const [kind, setKind] = useState<TerminalKind>(initialKind)
  const [epoch, setEpoch] = useState(0)
  // Ubuntu 终端只依赖 rootfs 已安装（bash 由 PRoot 直接启动，不经过 dsh web）：
  // dsh web 启动失败（phase=error）时也必须能进终端手动排查，而不是被闸在门外。
  const ubuntuReady = runtimeInstalled(runtime) && !runtimeTransitioning(runtime)
  const deviceReady = shizuku.installed && shizuku.running && shizuku.permission === 'granted' && shizuku.connected
  const ready = !operationBusy && (kind === 'ubuntu' ? ubuntuReady : deviceReady)

  return (
    <div className="screen terminal-screen">
      <div className="screen-heading terminal-heading">
        <div>
          <p className="eyebrow">{t("应用管理")}</p>
          <h1>{t("终端")}</h1>
        </div>
        <div className="heading-actions">
          <button className="icon-button" type="button" title={t("重新连接")} aria-label={t("重新连接终端")} onClick={() => setEpoch(value => value + 1)} disabled={!ready}>
            <RefreshCw size={19} />
          </button>
          <button className="icon-button" type="button" title={t("返回设置")} aria-label={t("返回设置")} onClick={onBack}>
            <ArrowLeft size={19} />
          </button>
        </div>
      </div>

      <div
        className="segmented has-pill"
        role="tablist"
        aria-label={t("终端类型")}
        style={{ '--seg-index': kind === 'ubuntu' ? 0 : 1, '--seg-count': 2 } as CSSProperties}
      >
        <button type="button" role="tab" aria-selected={kind === 'ubuntu'} className={kind === 'ubuntu' ? 'active' : ''} onClick={() => { triggerHaptic('light'); setKind('ubuntu') }}>
          <SquareTerminal size={17} />Ubuntu
        </button>
        <button type="button" role="tab" aria-selected={kind === 'device'} className={kind === 'device' ? 'active' : ''} onClick={() => { triggerHaptic('light'); setKind('device') }}>
          <Smartphone size={17} />{t("设备 Shell")}</button>
      </div>

      {operationBusy ? (
        <div className="empty-terminal">
          <span><Loader2 className="spin" size={27} /></span>
          <h2>{t("版本操作进行中")}</h2>
          <p className="settings-note">{t("版本操作完成后才能打开终端，请等待当前操作结束。")}</p>
        </div>
      ) : ready ? (
        <Suspense fallback={<div className="terminal-loading"><Loader2 className="spin" size={22} /></div>}>
          <TerminalPanel key={`${kind}-${epoch}`} bridge={bridge} fontSize={fontSize} kind={kind} onError={onError} />
        </Suspense>
      ) : kind === 'ubuntu' ? (
        <div className="empty-terminal">
          <span><HardDrive size={27} /></span>
          <h2>{t("Ubuntu 尚未就绪")}</h2>
          <button className="button button-primary" type="button" onClick={onOpenEnvironment}>
            {t("前往运行环境")}</button>
        </div>
      ) : (
        <div className="empty-terminal">
          <span><KeyRound size={27} /></span>
          <h2>{!shizuku.installed ? t("未安装 Shizuku") : !shizuku.running ? t("Shizuku 未运行{0}", shizuku.appVersion ? '（' + shizuku.appVersion + '）' : '') : shizuku.permission !== 'granted' ? t("需要 Shizuku 授权") : t("Shizuku 连接未就绪")}</h2>
          {shizuku.installed && !shizuku.running && (
            <p className="shizuku-hint">{t("Shizuku 服务不会自动启动：请在 Shizuku App 内通过无线调试或 adb 启动服务（设备重启后需重新启动）。")}</p>
          )}
          {shizuku.installed ? (
            <button className="button button-primary" type="button" onClick={!shizuku.running ? onOpenShizuku : shizuku.permission === 'granted' ? onConnect : onAuthorize}>
              {shizuku.permission === 'granted' && shizuku.running ? <RefreshCw size={18} /> : <ShieldCheck size={18} />}
              {!shizuku.running ? t("打开 Shizuku") : shizuku.permission === 'granted' ? t("连接 Shizuku") : t("请求授权")}
            </button>
          ) : (
            <button className="button button-secondary" type="button" onClick={onOpenShizuku}>
              <ExternalLink size={18} />{t("打开 Shizuku")}</button>
          )}
        </div>
      )}
    </div>
  )
}

interface SettingsHomeScreenProps {
  busy: string | null
  /** Harness 版本长操作进行中：首页的「打开 Harness」先禁用。 */
  launchBlocked: boolean
  keepAlive: KeepAliveState
  runtime: RuntimeState
  diagnostic: DiagnosticRead
  shizuku: ShizukuState
  onLaunch: () => void
  onOpenPage: (page: SettingsPage) => void
  onOpenView: (view: AppView) => void
  onOpenPermissions: () => void
  onOpenDisclaimer: () => void
}

/**
 * 设置首页：按分组列出全部入口，分组可以筛选。
 *
 * 筛选只决定这一屏显示哪些入口，不改变任何行为：点下去走的是同一条路。
 */
function SettingsHomeScreen({ busy, launchBlocked, diagnostic, keepAlive, runtime, shizuku, onLaunch, onOpenPage, onOpenView, onOpenPermissions, onOpenDisclaimer }: SettingsHomeScreenProps) {
  /** 过滤词只活在组件里：离开设置首页即清空，下次进来不该被上次的搜索框卡住。 */
  const [query, setQuery] = useState('')
  /** 已确认的查找词：只有点搜索图标或按回车才落地。输入过程本身不筛选——
      移动端输入法组合中途触发筛选，列表刷新会把候选词条顶掉，搜索看起来就是「不能用」。 */
  const [appliedQuery, setAppliedQuery] = useState('')
  /** 输入法是否正在组合（中文/日文等）。组合中途的 Enter 是「确认候选词」，不是「提交搜索」——
      照抄 `ApplicationPicker` 的既有范式：不放行会被吞掉候选词，正好破坏本组件想保护的输入。 */
  const [isComposing, setIsComposing] = useState(false)
  const [category, setCategory] = useState<SettingsHomeGroup | 'all'>('all')
  const searchInputRef = useRef<HTMLInputElement>(null)
  /** 分类芯片默认收起：由搜索框旁的筛选钮展开。 */
  const [filterOpen, setFilterOpen] = useState(false)
  const searching = appliedQuery.trim() !== ''
  /** 浏览首页时只显示四大分类的一级入口；搜索时同步检索全部三级子功能，命中后一步直达。 */
  const groups = SETTINGS_HOME_GROUPS
    .filter(group => category === 'all' || category === group.id)
    .map(group => ({
      group,
      entries: SETTINGS_HOME_ENTRIES.filter(entry =>
        entry.group === group.id
        && (searching || entry.subEntry !== true)
        && (entry.target.kind !== 'permissions' || Capacitor.isNativePlatform())
        && matchesSettingsHomeQuery(entry, appliedQuery),
      ),
    }))
    .filter(item => item.entries.length > 0)
  const matched = groups.reduce((total, item) => total + item.entries.length, 0)
  const quickSettings: { page: SettingsPage; icon: ReactNode }[] = [
    { page: 'models', icon: <KeyRound size={18} /> },
    { page: 'appearance', icon: <Palette size={18} /> },
    { page: 'runtime', icon: <Power size={18} /> },
    { page: 'security', icon: <ShieldCheck size={18} /> },
  ]

  /** 兼容原生直接写入 DOM 的输入；限制长度并同步草稿，分类同时复位。 */
  const applySearch = (value: string): void => {
    const nextValue = value.slice(0, 120)
    setQuery(nextValue)
    setAppliedQuery(nextValue.trim())
    setCategory('all')
    setFilterOpen(false)
  }

  /** 运行环境更新提示跟随当前状态；子项搜索结果补充上级路径，方便一眼识别归属。 */
  const hintOf = (entry: SettingsHomeEntry): string => {
    const base = entry.id === 'environment' && runtime.updateAvailable
      ? t("发现内置运行环境更新")
      : t(entry.hint)
    return entry.breadcrumb === undefined ? base : `${t(entry.breadcrumb)} › ${base}`
  }

  /** 右侧状态徽标：与二级页里显示的是同一个事实，不在两处各写一遍。 */
  const badgeOf = (entry: SettingsHomeEntry): string => entry.id === 'runtime-page'
    ? (keepAlive.foregroundServiceActive ? t("后台保活中") : keepAlive.keepRuntimeInBackground ? t("已开启") : t("未开启"))
    : entry.id === 'device-shell'
      ? (!shizuku.installed ? t("未安装") : shizuku.connected ? t("已连接") : shizuku.permission === 'granted' ? t("已授权") : t("待授权"))
      : entry.id === 'diagnostics'
        ? (diagnostic == null ? t('未知') : diagnostic.enabled ? t("记录中") : t("已关闭"))
        : ''

  const openEntry = (entry: SettingsHomeEntry): void => {
    if (entry.target.kind === 'page') onOpenPage(entry.target.page)
    else if (entry.target.kind === 'view') onOpenView(entry.target.view)
    else if (entry.target.kind === 'disclaimer') onOpenDisclaimer()
    else onOpenPermissions()
  }

  return (
    <div className="screen settings-screen">
      <div className="screen-heading management-heading">
        <div>
          <p className="eyebrow">{t("应用设置")}</p>
          <h1>{t("设置")}</h1>
        </div>
        <button className="button button-primary conversation-button" type="button" onClick={onLaunch} disabled={busy !== null || launchBlocked || !runtimeInstalled(runtime)}>
          {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <Bot size={18} />}
          {t("打开 Harness")}
        </button>
      </div>

      {/*
        旧 WebView：样式表已经给每条 color-mix 留了纯色兜底，这里只解释「为什么有些
        半透明效果看起来没生效」，并指向真正能修它的地方（系统组件，应用侧装不了）。
      */}
      {!colorMixSupported() && (
        <p className="settings-note" data-testid="legacy-webview-note">
          {t("当前系统 WebView 版本较旧：按钮与卡片的半透明效果会简化显示，不影响功能。到系统应用商店更新 Android System WebView 或 Chrome 可获得完整外观。")}
        </p>
      )}

      {/* 搜索框固定在入口列表上方：入口一多，用户第一反应是找框，而不是往下翻。
          刻意不做边输边筛：输入法组合中途触发筛选会把候选词顶掉，改为点搜索图标或回车确认。 */}
      <div className="settings-search" role="search" aria-label={t("搜索入口")}>
        <input
          type="search"
          ref={searchInputRef}
          value={query}
          onChange={event => setQuery(event.target.value)}
          onCompositionStart={() => setIsComposing(true)}
          onCompositionEnd={event => {
            setIsComposing(false)
            const val = event.currentTarget?.value ?? (event.target as HTMLInputElement)?.value ?? ''
            setQuery(val)
          }}
          /* 失焦兜底：移动端软键盘选词或直接收起键盘时偶尔丢失 compositionend，
             不补这一条会让 `isComposing` 卡在 true，回车再也提交不了。 */
          onBlur={event => {
            setIsComposing(false)
            // captureInput 可能只改 DOM；先把失焦时仍可见的文字同步回受控状态，
            // 避免结束输入法组合时 React 重绘把它清掉。
            setQuery(event.currentTarget.value.slice(0, 120))
          }}
          onKeyDown={event => {
            // 组合中的 Enter 交给输入法确认候选词，不当作提交。
            if (event.key === 'Enter' && !isComposing) {
              event.preventDefault()
              applySearch(event.currentTarget.value)
            }
          }}
          maxLength={120}
          placeholder={t("搜索设置项或功能")}
          aria-label={t("搜索设置项或功能")}
          autoComplete="off"
        />
        {query !== '' && (
          <button className="settings-search-clear" type="button" onClick={() => { setQuery(''); setAppliedQuery('') }} aria-label={t("清空查找词")}>
            <X size={16} />
          </button>
        )}
        {/* 已选了具体分类时筛选钮高亮，收起芯片后用户仍能看出列表正被筛选。 */}
        <button className={`settings-search-filter ${category !== 'all' ? 'is-filtered' : ''}`} type="button"
          onClick={() => setFilterOpen(open => !open)} aria-label={t("按分类筛选")}
          aria-expanded={filterOpen} aria-controls="settings-categories">
          <ListFilter size={18} />
        </button>
        <button className="settings-search-go" type="button" onClick={() => applySearch(searchInputRef.current?.value ?? query)} aria-label={t("搜索入口")}>
          <Search size={18} />
        </button>
      </div>

      {/* 收起时保留隐藏容器：aria-controls 指向的元素始终存在（与 harness-log-body 同一约定）。 */}
      <div id="settings-categories" className="settings-categories" role="listbox" aria-label={t("筛选功能分类")} hidden={!filterOpen}>
        <button type="button" role="option" aria-label={t("筛选分类：全部分类")} aria-selected={category === 'all'} onClick={() => { setCategory('all'); setFilterOpen(false) }}>{t("全部分类")}</button>
        {SETTINGS_HOME_GROUPS.map(group => (
          <button key={group.id} type="button" role="option" aria-label={`${t("筛选分类：")} ${t(group.label)}`} aria-selected={category === group.id}
            onClick={() => { setCategory(group.id); setQuery(''); setAppliedQuery(''); setFilterOpen(false) }}>{t(group.label)}</button>
        ))}
      </div>

      {/* 结果条用 role="status"：输入时读屏能听到「找到几个」，而不是列表安静地变了一下。 */}
      {searching && (
        <p className="settings-note" role="status">
          {matched === 0
            ? t("未找到匹配项，试试「密钥」「保活」「高危」「Root」等关键词")
            : t("找到 {0} 项匹配结果", matched)}
        </p>
      )}

      {!searching && category === 'all' && (
        <section className="settings-quick" aria-label={t("常用设置")}>
          <p className="management-group-title">{t("常用设置")}</p>
          <div className="settings-quick-grid">
            {quickSettings.map(({ page, icon }) => (
              <a className="settings-quick-button" key={page} href={`#${SETTINGS_PAGE_META[page].view}`} onClick={event => { event.preventDefault(); onOpenPage(page) }}>
                <span className="settings-quick-icon">{icon}</span>
                <span>{t(SETTINGS_PAGE_META[page].title)}</span>
                <ChevronRight size={15} aria-hidden="true" />
              </a>
            ))}
          </div>
        </section>
      )}

      <div className="settings-directory">
      {groups.map(({ group, entries }) => (
        <section className="management-list" key={group.id} aria-label={t(group.label)}>
          {/* 分组标题刻意不用 h1/h2：页头已经有一个「设置」，再加一个同名标题会让
              「按标题名找元素」一次命中两个（测试与读屏都受影响），分组名走 section 的 aria-label。 */}
          <p className="management-group-title">{t(group.label)}</p>
          {entries.map(entry => (
            <button className="management-row" key={entry.id} type="button" onClick={() => openEntry(entry)}>
              <span className="management-icon">{entry.icon}</span>
              <span className="management-copy">
                <strong>{t(entry.title)}</strong>
                <small>{badgeOf(entry) === '' ? hintOf(entry) : `${hintOf(entry)} · ${badgeOf(entry)}`}</small>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </section>
      ))}
      </div>
    </div>
  )
}


/**
 * 二级页里的三级页入口行。
 *
 * 与设置首页共用 `management-row` 这一套行样式与文案：标题、说明直接取
 * `SETTINGS_PAGE_META`，所以入口上写的字和点进去那页的标题永远是同一句。
 * 点下去走 `setActiveView`（同一路由、同一历史栈），草稿与最近一次读数都不重读。
 */
function SettingsPageRow({ icon, page, onOpen }: { icon: ReactNode; page: SettingsPage; onOpen: (page: SettingsPage) => void }) {
  const meta = SETTINGS_PAGE_META[page]
  return (
    <button className="management-row" type="button" onClick={() => onOpen(page)}>
      <span className="management-icon">{icon}</span>
      <span className="management-copy">
        <strong>{t(meta.title)}</strong>
        <small>{t(meta.hint)}</small>
      </span>
      <ChevronRight size={18} />
    </button>
  )
}


/**
 * 设置页草稿：用户尚未保存的编辑内容。
 *
 * 为什么由 App 持有：设置首页与五个二级页是**不同的组件**，页内状态在切页时随组件卸载丢掉
 * —— 用户刚输入的 API Key 只要切一次页就再也找不回来（即「输入的数据没有直接保存」）。
 * 草稿因此放在设置区之上，由设置区内的所有页面共享。
 *
 * 生命周期 = **本次应用会话**：离开设置区（去对话、终端、文件）都不再丢弃草稿，
 * 只有进程结束才没。用户的原话是「离开设置区即丢弃能不能改成退出应用丢弃」——
 * 他要的是「填了一半去做别的，回来还能接着填」，而不是每次重开设置都从头再来。
 *
 * 隐私边界：整份草稿只存在于内存（React 状态），不写 localStorage/sessionStorage、
 * 不进诊断日志，也不随任何导出离开设备。其中 [credentials] 与 [customCredentials]
 * 是密钥输入：原生侧落盘后不回显，草稿保留的是**用户本次会话输入过的原文**，
 * 界面只把它显示成掩码（sk-5e****7777），进程结束后一起消失。
 */
interface SettingsDraft {
  /** 各字段的当前编辑值，初值由落盘设置复制而来。 */
  settings: RuntimeSettings
  /** 正在编辑的供应商；纯界面选择，切走再回来时停在原处。 */
  selectedProvider: ModelProviderId
  /**
   * 用户是否从「添加内置供应商」里**主动挑过**一家。
   *
   * 模型页只列已配置的供应商，而刚挑中的那家此刻还没配置；没有这个标记，点完就
   * 找不到自己的密钥输入框（列表与编辑器同时消失）。
   */
  providerChosen: boolean
  /** 仅内存的 API Key 输入；活到进程结束，界面按掩码显示。 */
  credentials: ProviderApiKeys
  /** 用户点过「清除密钥」的供应商，保存时才提交。 */
  clearedProviders: ModelProviderId[]
  /** 自定义供应商的 API Key 输入（同上，仅内存）。 */
  customCredentials: Record<string, string>
  clearedCustomProviders: string[]
}

interface SettledCredentialsSnapshot {
  providers: Record<string, string>
  custom: Record<string, string>
}

/**
 * 由落盘设置建立草稿。
 *
 * 落盘值只提供 [settings]：密钥落盘后不回显，所以凭据永远从 [previous] 继承 ——
 * 那是**本次会话里用户自己输入的原文**。继承而不是清空的理由：重建草稿的时机全是
 * 「用户回到设置页」，此刻把他的密钥框清掉，等于告诉他「刚才那串白填了」。
 * [selectedProvider] 同理，避免后台刷新把界面跳回默认项。
 */
function draftFromSettings(settings: RuntimeSettings, previous: SettingsDraft | null = null): SettingsDraft {
  return {
    settings,
    selectedProvider: previous?.selectedProvider ?? 'deepseek',
    providerChosen: previous?.providerChosen ?? false,
    credentials: previous?.credentials ?? {},
    clearedProviders: previous?.clearedProviders ?? [],
    customCredentials: previous?.customCredentials ?? {},
    clearedCustomProviders: previous?.clearedCustomProviders ?? [],
  }
}

/**
 * 把设置草稿组装成一次写盘的载荷。
 *
 * 只有一处组装：手动点「保存」与离开页面时的自动保存写下去的必须是同一份内容 ——
 * 两条路径各自拼一份载荷，迟早会在某个字段上分叉。
 * 悬浮球独立立即保存，整页写盘不能重放快照里的旧开关。
 */
function settingsUpdateFromDraft(draft: SettingsDraft): RuntimeSettingsUpdate {
  const currentSettings = { ...draft.settings }
  delete currentSettings.overlayBallEnabled
  return {
    ...currentSettings,
    ...(Object.keys(draft.credentials).length === 0 ? {} : { providerApiKeys: draft.credentials }),
    ...(draft.clearedProviders.length === 0 ? {} : { clearProviderApiKeys: draft.clearedProviders }),
    ...(Object.keys(draft.customCredentials).length === 0 ? {} : { customProviderApiKeys: draft.customCredentials }),
    ...(draft.clearedCustomProviders.length === 0 ? {} : { clearCustomProviderApiKeys: draft.clearedCustomProviders }),
  }
}

/**
 * 打开中的自动化规则表单。
 *
 * `rule` 为 `null` 只允许出现在 `create`：编辑必须先读回整条规则，
 * 因为原生侧的 `update` 是整条替换，缺字段不会保持原样。
 */
interface AutomationRuleDraftState {
  mode: AccessibilityAutomationRuleWriteMode
  rule: AccessibilityAutomationRuleInput | null
  /**
   * 新建时的三个数字初值，取自「每应用参数」读数。
   *
   * 只对 `create` 有意义：`update` 一律用读回的整条规则。没读到参数时留空，
   * 由表单回落到原生默认值——那是**表单初值**的回落，与「把一份没读到的读数当真相显示」
   * 是两回事：这里没有向用户展示任何数字，用户填表时也会看到自己填的是什么。
   */
  defaults?: AutomationRuleDefaults
}

interface SettingsScreenProps {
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

function SettingsPageFrame({ page, busy, onBack, children }: Pick<SettingsScreenProps, 'page' | 'busy' | 'onBack'> & { children: ReactNode }) {
  const parentPage = SETTINGS_PAGE_META[page].parent
  const headingEyebrow = parentPage === undefined
    ? t("设置")
    : `${t("设置")} / ${t(SETTINGS_PAGE_META[parentPage].title)}`
  const backButtonLabel = parentPage === undefined ? t("返回设置") : t("返回上一级")

  return (
    <div className="screen settings-screen">
      <div className="screen-heading management-heading">
        <div>
          <p className="eyebrow">{headingEyebrow}</p>
          <div className="heading-title-row">
            <h1>{t(SETTINGS_PAGE_META[page].title)}</h1>
            {busy === 'save-settings' && (
              <span className="auto-save-pill saving" role="status">
                <Loader2 size={13} className="spin" /> {t("保存中...")}
              </span>
            )}
          </div>
        </div>
        <button className="icon-button" type="button" aria-label={backButtonLabel} title={backButtonLabel} onClick={onBack}>
          <ArrowLeft size={19} />
        </button>
      </div>

      {/*
        * 单行输入里的回车一律不当「保存整页」：Android 输入法的完成键就是回车，
        * 而整页表单一次提交会先跑浏览器自带的字段校验（WebView 里那条气泡贴着输入框不散，
        * 看起来就像一直在报错）。回车留给输入法收候选；页面上也没有保存按钮，
        * 写盘只发生在离开这一页或切到后台时。
        */}
      <form className="settings-form" onKeyDown={event => {
        if (event.key !== 'Enter') return
        const target = event.target as HTMLElement
        if (target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return
        event.preventDefault()
      }} onSubmit={event => { event.preventDefault() }}>
        {children}
      </form>
    </div>
  )
}

function SettingsScreen({ accessibility, busy, harnessVersionBusy, settingsRestarting, diagnostic: diagnosticState, onReloadDiagnostic, draft, keepAlive, loadDiagnosticLog, loadHarnessLog, lastStop, overlayBall, overlayBallUpdating, overlayBallReadFailed, onDraftChange, onSetOverlayBallEnabled, page, runSelfCheck, runtime, settingsReadStatus, shizuku, onAuthorize, onBack, onClearAccessibilityPassword, onClearDiagnostic, onConnect, onDiagnosticSettings, onLaunch, onLaunchConfirmed, onOpenAccessibilitySettings, onOpenDisclaimer, onOpenExternalHarness, externalBrowsers, onSelectExternalBrowser, onOpenOverlaySettings, onOpenPermissions, onOpenPromotedNotificationSettings, onOpenRootEngine, onOpenShizuku, onOpenDeviceShell, onOpenSubpage, onOpenShellView, onReloadSettings, onRequestNotificationPermission, onResetAccessibilityPassword, onSaveAccessibilityPackages, onSaveAccessibilityPassword, onSaveCredentials, settledCredentials, onSetAccessibilityRuntime, onSetAutomationRuleEnabled, onShareDiagnostic }: SettingsScreenProps) {
  const diagnostic = diagnosticState ?? EMPTY_DIAGNOSTIC
  const [confirmDiagnosticExport, setConfirmDiagnosticExport] = useState(false)
  // 只覆盖用户改过的字段。空名单和关闭开关也是有效输入，只有 undefined 才跟随原生快照。
  const [editedPackages, setEditedPackages] = useState<string>()
  const [editedWhitelistEnabled, setEditedWhitelistEnabled] = useState<boolean>()
  const savedPackages = accessibility.allowedPackages.join('\n')
  const savedWhitelistEnabled = accessibility.whitelistEnabled ?? true
  const accessibilityDraft = editedPackages ?? savedPackages
  const whitelistEnabledDraft = editedWhitelistEnabled ?? savedWhitelistEnabled
  const editPackages = (value: string) => {
    // 在途时改回旧值也是新输入，不能被这次保存的回包带走。
    setEditedPackages(value === savedPackages && busy !== 'save-accessibility-packages' ? undefined : value)
  }
  const [testingProvider, setTestingProvider] = useState<string | null>(null)
  const [connectivityResults, setConnectivityResults] = useState<Record<string, ModelConnectivityResult>>({})
  /** 诊断日志保留天数的输入草稿；允许编辑中暂时为空，失焦/回车时再提交。 */
  const [diagnosticRetentionDraft, setDiagnosticRetentionDraft] = useState(String(diagnostic.retentionDays))
  /** 正在拉取上游模型列表的供应商；同一时刻只允许一个请求在飞。 */
  const [loadingCatalog, setLoadingCatalog] = useState<string | null>(null)
  const [catalogResults, setCatalogResults] = useState<Record<string, ModelCatalogResult>>({})
  /**
   * 上游模型列表是否展开。
   *
   * 默认只显示最靠前的一个（原生侧已把对话模型排在前面）：一次「获取模型」回来的往往是
   * 几十上百条，全展开会把密钥、默认模型这些真正要编辑的字段挤出屏幕。
   */
  const [catalogExpanded, setCatalogExpanded] = useState(false)
  /** 供应商请求代次：输入发生变化后，迟到的旧响应不能回写当前草稿。 */
  const connectivityRequestGeneration = useRef<Record<string, number>>({})
  const catalogRequestGeneration = useRef<Record<string, number>>({})
  const credentialDraftsRef = useRef<Record<string, string>>({})
  const modelPageActive = useRef(false)
  useLayoutEffect(() => {
    modelPageActive.current = true
    return () => { modelPageActive.current = false }
  }, [])
  /** 默认模型输入框里的原始文本（可能还没成为合法 id，因此不一定已写进草稿）。 */
  const [modelInputs, setModelInputs] = useState<Record<string, string>>({})
  /** 密钥「立即保存」的反馈：只影响模型与密钥页那颗按钮旁边的状态。 */
  const [credentialSaveState, setCredentialSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  /*
   * 整页写盘仍只发生在「离开这一页 / 切到后台」时，由 App 统一执行（见 App 里的
   * `saveSettingsDraft`）。模型与密钥页额外有一颗「保存密钥」按钮：它调的也是同一个入口，
   * 只是让用户不必先离开页面就能确认密钥已经落盘。
   */
  /** 总开关的一次操作还在路上：按钮在这期间全部禁用，避免连点出两次动作。 */
  const [automationPending, setAutomationPending] = useState(false)
  /**
   * 免责说明的展示状态。
   *
   * `confirm` 带着触发它的那个动作：从「继续」进来的确认要把 `resume` 发回去，
   * 不能一律当成 `start`（总开关在「已暂停」时重新开与从未开过不是同一个动作）。
   * `read` 只是回看，不写任何状态、也不改总开关。
   */
  const [automationDisclaimer, setAutomationDisclaimer] = useState<
    { mode: 'confirm'; action: AccessibilityAutomationAction } | { mode: 'read' } | null
  >(null)
  /**
   * 本次会话的运行记录。
   *
   * `null` 表示**还没读到**（与「读到了但是空的」必须分开显示）；`failed` 表示这次读取失败。
   * 记录来自无障碍服务进程，服务被回收后从空开始，所以这里同时保留 `connected` 给界面说明。
   */
  const [automationRuns, setAutomationRuns] = useState<AccessibilityAutomationRuns | null>(null)
  const [automationRunsStatus, setAutomationRunsStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  /** 当前正在查看规则的应用；空串表示还没选。 */
  const [rulesPackage, setRulesPackage] = useState('')
  /** 规则读数；`null` 同样是「还没读到」，与「读到了但一条规则都没有」分开显示。 */
  const [automationRules, setAutomationRules] = useState<AccessibilityAutomationRules | null>(null)
  const [automationRulesStatus, setAutomationRulesStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  /** 正在对哪条规则做单条操作（开关 / 读回全文）；在途时只禁用这一条。 */
  const [automationRulePending, setAutomationRulePending] = useState<string | null>(null)
  /** 正在写入（保存 / 删除）；非空时表单与其它写入口一律禁用。 */
  const [automationRuleWriting, setAutomationRuleWriting] = useState<'save' | 'delete' | null>(null)
  /** 待确认删除的规则 id：删除是整条删除、删掉就没了，所以先问一次再动手。 */
  const [automationRuleConfirmDelete, setAutomationRuleConfirmDelete] = useState<string | null>(null)
  /** 规则写入 / 读回失败的原因；桥回来的文案原样展示，不吞也不改写。 */
  const [automationRuleError, setAutomationRuleError] = useState<string | null>(null)
  /**
   * 打开中的规则表单草稿。
   *
   * `create` 时 [rule] 为 `null`：新建的合法默认值由表单自己给。
   * `update` 时**必须**带着读回的整条规则——没有它就绝不打开表单（见 startEditRule）。
   */
  const [automationRuleDraft, setAutomationRuleDraft] = useState<AutomationRuleDraftState | null>(null)
  /**
   * 当前应用的自动化参数读数（按应用暂停开关 + 新建规则的默认值）。
   *
   * `null` 同样是「还没读到」，与「读到了」分开显示：读不到就一个输入框都不给，
   * 否则用户点一次保存就是用界面里的假数字覆盖盘上的真数据（写入是整条替换）。
   */
  const [automationAppConfig, setAutomationAppConfig] = useState<AccessibilityAutomationAppConfigDetail | null>(null)
  const [automationAppConfigStatus, setAutomationAppConfigStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  /** 参数写入是否在途；在途时表单禁用，避免两次整条写入叠在一起。 */
  const [automationAppConfigWriting, setAutomationAppConfigWriting] = useState(false)
  /** 参数读取 / 写入失败的原因；桥回来的文案原样展示，不吞也不改写。 */
  const [automationAppConfigError, setAutomationAppConfigError] = useState<string | null>(null)
  /**
   * 规则与每应用参数的读取属于同一次「选包」操作。代次和包名都放进 ref，
   * 这样换包后旧请求即使晚回来，也不能把旧应用的载荷写进当前表单。
   */
  const automationReadGeneration = useRef(0)
  const automationReadPackage = useRef('')
  // 按次验证：只在提交时读取输入框，不把密码放进设置草稿或保存结果。
  const whitelistPassword = useRef<HTMLInputElement>(null)
  const clearWhitelistPassword = () => {
    if (whitelistPassword.current !== null) whitelistPassword.current.value = ''
  }
  /** 「设置/修改验证密码」表单的临时内容；语义同 whitelistPassword，用完即清。 */
  const [passwordDraft, setPasswordDraft] = useState({ current: '', next: '', confirm: '' })
  /** 「设置/修改验证密码」表单的本地校验提示；原生侧的错误照旧走顶部提示。 */
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null)
  /**
   * 提交「设置/修改验证密码」表单。
   *
   * 两次输入不一致、或长度与字符不合规时在前端就挡下来，省掉一次必然失败的桥调用；
   * 提交后立刻清空三个输入框：密码只是本次过桥用的临时输入，界面不留存
   * （原生侧也只保存盐与哈希，明文不落盘）。
   */
  const submitAccessibilityPassword = () => {
    if (passwordDraft.next !== passwordDraft.confirm) {
      setPasswordMessage(t("两次输入的新密码不一致"))
      return
    }
    try {
      // 复用平台层同一套规则，避免界面和桥各写一份长度与空白判定。
      validateAccessibilityPasswordInput(passwordDraft.next, t("新验证密码"))
    } catch (error) {
      setPasswordMessage(errorMessage(error))
      return
    }
    setPasswordMessage(null)
    clearWhitelistPassword()
    onSaveAccessibilityPassword(passwordDraft.next, accessibility.passwordConfigured ? passwordDraft.current : undefined)
    setPasswordDraft({ current: '', next: '', confirm: '' })
  }
  /** 提交即清空密码；只撤销成功写入且此后没再改过的字段，重新显示原生补齐自动项后的值。 */
  const saveAccessibilityDraft = () => {
    const packages = accessibilityDraft.split(/[\n,]/u).map(value => value.trim()).filter(Boolean)
    const password = accessibility.passwordConfigured ? whitelistPassword.current?.value || undefined : undefined
    clearWhitelistPassword()
    void onSaveAccessibilityPackages([...new Set(packages)], password, whitelistEnabledDraft).then(saved => {
      if (!saved) return
      setEditedPackages(current => current === editedPackages ? undefined : current)
      setEditedWhitelistEnabled(current => current === editedWhitelistEnabled ? undefined : current)
    })
  }
  useEffect(() => {
    if (page !== 'automation-accessibility') return
    // 密码保护状态切换时，旧的密码输入不再适用；普通服务刷新不干扰正在填写的表单。
    setPasswordDraft({ current: '', next: '', confirm: '' })
    setPasswordMessage(null)
  }, [accessibility.passwordConfigured, page])

  useEffect(() => {
    setDiagnosticRetentionDraft(String(diagnostic.retentionDays))
  }, [diagnostic.retentionDays])

  const commitDiagnosticRetention = (): void => {
    const raw = diagnosticRetentionDraft.trim()
    const retentionDays = Number(raw)
    if (!/^\d+$/u.test(raw) || !Number.isInteger(retentionDays)
      || retentionDays < DIAGNOSTIC_RETENTION_MIN || retentionDays > DIAGNOSTIC_RETENTION_MAX) {
      setDiagnosticRetentionDraft(String(diagnostic.retentionDays))
      return
    }
    if (retentionDays !== diagnostic.retentionDays) {
      void onDiagnosticSettings(diagnostic.enabled, retentionDays, diagnostic.includeHarnessLog).then(saved => {
        if (!saved) setDiagnosticRetentionDraft(String(diagnostic.retentionDays))
      })
    }
  }

  /**
   * 读取运行记录。
   *
   * 只在「自动参数」这一页读，并且**读取失败要如实显示**：返回 `connected=false` 时列表必然为空，
   * 那个空列表不能当「什么都没发生」渲染（服务被回收后记录会从空开始，这是刻意的设计）。
   */
  const loadAutomationRuns = useCallback((packageName?: string) => {
    setAutomationRunsStatus('loading')
    void runtimeBridge.getAccessibilityAutomationRuns(packageName)
      .then(result => {
        setAutomationRuns(result)
        setAutomationRunsStatus('idle')
      })
      .catch(() => setAutomationRunsStatus('failed'))
  }, [])
  useEffect(() => {
    // 运行记录跟着总开关渲染在「自动参数」页，所以只在这一页读。
    if (page !== 'automation-params') return
    // 总开关一变就重读：刚按下「开始」时最该看到的就是它是否真的连上了服务。
    loadAutomationRuns()
  }, [accessibility.automationRuntime, accessibility.serviceStatus, loadAutomationRuns, page])

  /** 真的把动作交给桥：在途期间按钮禁用，失败提示由 App 的统一 notify 负责。 */
  const applyAutomationRuntime = (action: AccessibilityAutomationAction): void => {
    setAutomationPending(true)
    void onSetAccessibilityRuntime(action).finally(() => setAutomationPending(false))
  }

  /**
   * 按一次总开关按钮。
   *
   * 「开始」与「继续」都是**让自动化重新跑起来**的动作，所以第一次按要先把免责说明摆出来，
   * 看过并勾选之后才真的去开（见 [confirmAutomationDisclaimer]）。暂停与紧急停止不拦：
   * 它们是收敛动作，不能让一段说明挡住急停——尤其是紧急停止，它要能一键生效。
   */
  const changeAutomationRuntime = (action: AccessibilityAutomationAction): void => {
    if ((action === 'start' || action === 'resume') && !isAutomationDisclaimerAcknowledged()) {
      setAutomationDisclaimer({ mode: 'confirm', action })
      return
    }
    applyAutomationRuntime(action)
  }

  /**
   * 确认免责说明后接着把刚才那个动作发出去。
   *
   * 确认本身先落盘；写不进去（无痕模式等）也照常往下走——只是下次点「开始」还会再弹一遍，
   * 这里不假装用户已确认。**不再过一遍 [changeAutomationRuntime]**：用户刚刚就在眼前确认过，
   * 而且写盘失败时再过闸门会把弹窗反复弹出来。
   */
  const confirmAutomationDisclaimer = (): void => {
    const action = automationDisclaimer?.mode === 'confirm' ? automationDisclaimer.action : 'start'
    acknowledgeAutomationDisclaimer()
    setAutomationDisclaimer(null)
    applyAutomationRuntime(action)
  }

  /**
   * 读取某个包的规则。
   *
   * 与运行记录分开：规则是落盘的、跨进程重启还在，所以这里读不到的原因只有三种——
   * 没选包、桥调用失败、数据损坏（`corrupt` 非空，原生已把它清掉）。三种都要如实显示。
   */
  const loadAutomationRules = useCallback((packageName: string, generation: number) => {
    if (packageName === '') return
    setAutomationRulesStatus('loading')
    void runtimeBridge.getAccessibilityAutomationRules(packageName)
      .then(result => {
        if (automationReadGeneration.current !== generation
          || automationReadPackage.current !== packageName) return
        if (result.packageName !== packageName) throw new Error('规则返回的应用与请求不一致')
        setAutomationRules(result)
        setAutomationRulesStatus('idle')
      })
      .catch(() => {
        if (automationReadGeneration.current !== generation || automationReadPackage.current !== packageName) return
        setAutomationRules(null)
        setAutomationRulesStatus('failed')
      })
  }, [])
  /**
   * 读取某个应用的自动化参数。
   *
   * 与 [loadAutomationRules] 同构，但**不设 rulesPackage**（由调用方设）：这份读数是「当前查看的
   * 应用」的附属读数，换包必须跟着规则一起换。开读前先清掉上一份读数——参数表单在换包时会按 `key`
   * 重建，留着上一份读数就等于拿上一个应用的数字给新表单当初始值，那正是这里最不能犯的错。
   */
  const loadAutomationAppConfig = useCallback((packageName: string, generation: number) => {
    if (packageName === '') return
    setAutomationAppConfigStatus('loading')
    void runtimeBridge.getAccessibilityAutomationAppConfig({ packageName })
      .then(result => {
        if (automationReadGeneration.current !== generation
          || automationReadPackage.current !== packageName) return
        if (result.packageName !== packageName) throw new Error('参数返回的应用与请求不一致')
        setAutomationAppConfig(result)
        setAutomationAppConfigStatus('idle')
      })
      .catch(error => {
        if (automationReadGeneration.current !== generation || automationReadPackage.current !== packageName) return
        setAutomationAppConfig(null)
        setAutomationAppConfigStatus('failed')
        setAutomationAppConfigError(errorMessage(error))
      })
  }, [])
  /**
   * 选一个应用：规则与参数两份读数一起换。
   *
   * 合成一个入口是刻意的：两份读数都属于「当前查看的应用」，分开调就会出现「规则已经是新包、
   * 参数还写着旧包」的一瞬间，而那一瞬间刚好是用户会照着填默认值的时候。
   */
  const selectRulesPackage = useCallback((packageName: string): void => {
    if (packageName === '') return
    const generation = automationReadGeneration.current + 1
    automationReadGeneration.current = generation
    automationReadPackage.current = packageName
    setRulesPackage(packageName)
    setAutomationRules(null)
    setAutomationRulesStatus('loading')
    setAutomationAppConfig(null)
    setAutomationAppConfigStatus('loading')
    setAutomationAppConfigError(null)
    loadAutomationRules(packageName, generation)
    loadAutomationAppConfig(packageName, generation)
  }, [loadAutomationAppConfig, loadAutomationRules])
  useEffect(() => {
    // 刚进「自动参数」且白名单里已有目标应用时，先把第一个包的两份读数读出来，省掉一次点击。
    if (page !== 'automation-params' || rulesPackage !== '' || automationReadPackage.current !== '') return
    const first = accessibility.allowedPackages.find(name => !accessibility.alwaysAllowedPackages.includes(name))
    if (first !== undefined) selectRulesPackage(first)
  }, [accessibility.alwaysAllowedPackages, accessibility.allowedPackages, page, rulesPackage, selectRulesPackage])

  /** 开/关一条规则：在途只禁用这一条，其余仍可操作；写完重读整包读数（不做乐观更新）。 */
  const toggleAutomationRule = (ruleId: string, enabled: boolean): void => {
    if (rulesPackage === '') return
    setAutomationRulePending(ruleId)
    void onSetAutomationRuleEnabled({ packageName: rulesPackage, ruleId, enabled })
      .finally(() => {
        setAutomationRulePending(null)
        selectRulesPackage(rulesPackage)
      })
  }

  /**
   * 「规则」这一块的其它写入口是否要禁用。
   *
   * 表单开着、一次写入还在路上、有规则正在读回或开关、有待确认的删除——任一成立就锁住，
   * 免得两个写操作同时在途：它们返回的都是整包读数，后回来的那份说了算，先回来的写入看起来就像没发生。
   */
  const automationRuleLocked = busy !== null || automationRuleWriting !== null || automationRuleDraft !== null
    || automationRulePending !== null || automationRuleConfirmDelete !== null || automationAppConfigWriting

  /**
   * 打开「新建规则」表单。
   *
   * 三个数字初值用当前读到的「每应用参数」；没读到就不传，由表单回落到原生默认值（1 / 3000 / 0）。
   * 那是**表单初值**的回落，与「把一份没读到的读数当真相显示给用户看」不是一回事：
   * 这里没有展示任何读数，用户看到的始终是自己填进输入框的数字。
   */
  const startCreateRule = (): void => {
    if (rulesPackage === '') return
    setAutomationRuleError(null)
    setAutomationRuleDraft({
      mode: 'create',
      rule: null,
      defaults: automationAppConfig === null ? undefined : {
        maxActions: automationAppConfig.config.defaultMaxActions,
        actionCoolDownMs: automationAppConfig.config.defaultActionCoolDownMs,
        matchDelayMs: automationAppConfig.config.defaultMatchDelayMs,
      },
    })
  }

  /**
   * 打开「编辑规则」表单。
   *
   * **必须先把整条规则读回来**：原生侧的 `update` 是整条替换，没提交的字段不会保持原样，
   * 所以读不回来就绝不打开表单——尤其不能打开一张空的，那等于用户点一次保存就把原来的选择器整片抹掉。
   * 失败时只把桥回来的原因写在卡片里（`role="alert"`），没有任何输入框出现。
   */
  const startEditRule = (ruleId: string): void => {
    if (rulesPackage === '') return
    setAutomationRuleError(null)
    setAutomationRulePending(ruleId)
    void runtimeBridge.getAccessibilityAutomationRule({ packageName: rulesPackage, ruleId })
      .then(detail => setAutomationRuleDraft({ mode: 'update', rule: detail.rule }))
      .catch(error => setAutomationRuleError(errorMessage(error)))
      .finally(() => setAutomationRulePending(null))
  }

  /** 关闭表单：连失败提示一起清掉，免得下次打开还挂着上一次的原因。 */
  const closeAutomationRuleForm = (): void => {
    setAutomationRuleDraft(null)
    setAutomationRuleError(null)
  }

  /**
   * 保存规则（新建或编辑）。
   *
   * 用桥回来的**整包读数**直接刷新列表，不再补一次读取：那一次读可能读到的又是旧的，
   * 界面就会短暂显示一份和刚写进去的内容不一致的列表。
   */
  const saveAutomationRule = (rule: AccessibilityAutomationRuleInput): void => {
    if (automationRuleDraft === null || rulesPackage === '') return
    setAutomationRuleWriting('save')
    setAutomationRuleError(null)
    void runtimeBridge.saveAccessibilityAutomationRule({
      packageName: rulesPackage,
      mode: automationRuleDraft.mode,
      rule,
    })
      .then(result => {
        if (automationReadPackage.current !== rulesPackage) return
        if (result.packageName !== rulesPackage) throw new Error('规则返回的应用与请求不一致')
        setAutomationRules(result)
        setAutomationRuleDraft(null)
      })
      .catch(error => setAutomationRuleError(errorMessage(error)))
      .finally(() => setAutomationRuleWriting(null))
  }

  /**
   * 删除一条规则；调用方保证已经二次确认过。
   *
   * 失败只留下原因，列表保持原样：本地先删掉再回滚会让「到底删没删」变得看不清，
   * 而这里唯一可信的答案就是桥回来的那份读数。
   */
  const deleteAutomationRule = (ruleId: string): void => {
    if (rulesPackage === '') return
    setAutomationRuleWriting('delete')
    setAutomationRuleError(null)
    void runtimeBridge.deleteAccessibilityAutomationRule({ packageName: rulesPackage, ruleId })
      .then(result => {
        if (automationReadPackage.current !== rulesPackage) return
        if (result.packageName !== rulesPackage) throw new Error('规则返回的应用与请求不一致')
        setAutomationRules(result)
        setAutomationRuleConfirmDelete(null)
      })
      .catch(error => setAutomationRuleError(errorMessage(error)))
      .finally(() => setAutomationRuleWriting(null))
  }

  /**
   * 保存这个应用的自动化参数。
   *
   * 整条四个字段一起交给原生（写入是整条替换，缺字段会被拒收），且**不做乐观更新**：
   * 界面显示的是「写完之后」返回的那份读数。界面自己拼一份「应该是什么」，只会在写入被拒时
   * 留下一屏假数字；失败时只留下原因，表单里的草稿一个字都不动。
   */
  const saveAutomationAppConfig = (config: AccessibilityAutomationAppConfig): void => {
    if (rulesPackage === '') return
    setAutomationAppConfigWriting(true)
    setAutomationAppConfigError(null)
    void runtimeBridge.setAccessibilityAutomationAppConfig({ packageName: rulesPackage, ...config })
      .then(result => {
        if (automationReadPackage.current !== rulesPackage) return
        if (result.packageName !== rulesPackage) throw new Error('参数返回的应用与请求不一致')
        setAutomationAppConfig(result)
        setAutomationAppConfigStatus('idle')
      })
      .catch(error => setAutomationAppConfigError(errorMessage(error)))
      .finally(() => setAutomationAppConfigWriting(false))
  }

  // 诊断使用独立的原生状态，反馈只需要应用信息。两者都不应被通用设置的读取失败锁住。
  if (isSupportPage(page)) {
    return (
      <SettingsPageFrame page={page} busy={busy} onBack={onBack}>
        {automationDisclaimer !== null && (
          <AutomationDisclaimer
            mode={automationDisclaimer.mode}
            onConfirm={confirmAutomationDisclaimer}
            onCancel={() => setAutomationDisclaimer(null)}
          />
        )}
        {page === 'diagnostics' && (
        <div className="settings-subsection" aria-labelledby="diagnostics-subpages">
          <div className="section-title">
            <span className="section-icon"><ScrollText size={19} /></span>
            <div><h3 id="diagnostics-subpages">{t("诊断与自检")}</h3><p>{t("排查运行问题、导出日志与检测设备能力")}</p></div>
          </div>
          <SettingsPageRow icon={<ScrollText size={20} />} page="diagnostics-log" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<Gauge size={20} />} page="diagnostics-capability" onOpen={onOpenSubpage} />
        </div>
        )}
        {page === 'diagnostics-log' && (
        <>
        {diagnosticState == null ? (
          <section className="settings-section" aria-label={t('诊断日志')}>
            {diagnosticState === null ? <>
              <p role="alert">{t('读取失败')}</p>
              <button type="button" className="button button-secondary" onClick={onReloadDiagnostic}><RefreshCw size={16} />{t('重试')}</button>
            </> : <p role="status">{t('正在读取诊断日志…')}</p>}
          </section>
        ) : <section className="settings-section" aria-labelledby="diagnostic-settings">
          <div className="section-title section-title-action">
            <span className="section-icon"><ScrollText size={19} /></span>
            <div><h2 id="diagnostic-settings">{t("诊断日志")}</h2><p>{t("记录内部状态码与计数，仅保存在本机")}</p></div>
            <span className={`status-chip ${diagnostic.enabled ? 'success' : ''}`}>
              {diagnostic.enabled ? t("记录中") : t("已关闭")}
            </span>
          </div>
          <label className="toggle-row">
            <span>
              <strong>{t("记录诊断日志")}</strong>
              <small>{t("仅保存在本机，用于排查启动、网络与服务异常")}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={diagnostic.enabled}
              disabled={busy !== null}
              onChange={event => void onDiagnosticSettings(event.target.checked, diagnostic.retentionDays, diagnostic.includeHarnessLog)}
            />
          </label>
          <label className="toggle-row">
            <span>
              <strong>{t("导出时附带 Harness 运行日志")}</strong>
              <small>{t("会自动隐藏密钥与令牌，但仍可能包含文件路径、网址或对话内容")}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={diagnostic.includeHarnessLog}
              disabled={busy !== null}
              onChange={event => void onDiagnosticSettings(diagnostic.enabled, diagnostic.retentionDays, event.target.checked)}
            />
          </label>
          <label className="field">
            <span>{t("保留天数")}</span>
            <input
              type="number"
              inputMode="numeric"
              min={DIAGNOSTIC_RETENTION_MIN}
              max={DIAGNOSTIC_RETENTION_MAX}
              step={1}
              value={diagnosticRetentionDraft}
              aria-label={t("保留天数")}
              disabled={busy !== null}
              onChange={event => setDiagnosticRetentionDraft(event.target.value)}
              onBlur={commitDiagnosticRetention}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  event.currentTarget.blur()
                }
              }}
            />
            <small className="field-help">{t("范围 {0} 到 {1} 天", DIAGNOSTIC_RETENTION_MIN, DIAGNOSTIC_RETENTION_MAX)}</small>
            <small className="field-help">{t('仅保留 UTC 当天和此前指定天数的诊断日志。保存后立即尝试清理过期记录，不影响 Harness 运行日志和导出的副本。')}</small>
          </label>
          <div className="settings-status-list">
            <div className="settings-status-row">
              <span>{t("日志文件")}</span>
              <strong>{t("{0} 个文件 · {1}", diagnostic.fileCount, formatBytes(diagnostic.totalBytes))}</strong>
            </div>
            <div className="settings-status-row">
              <span>{t("最近记录")}</span>
              <strong>{formatRecordedAt(diagnostic.lastEntryAtMillis) || t("从未记录")}</strong>
            </div>
          </div>
          <p className="settings-note">
            {diagnostic.includeHarnessLog
              ? t("仅自动脱敏模型密钥、授权头等凭据，仍可能包含文件路径、URL 与会话内容；本地存放到期自动清理。")
              : t("仅含内部状态码与计数，不含路径、URL 或凭据，到期自动清理。")}
          </p>
          <div className="settings-inline-actions">
            <button className="button button-secondary" type="button" onClick={() => diagnostic.includeHarnessLog ? setConfirmDiagnosticExport(true) : onShareDiagnostic()} disabled={busy !== null || (diagnostic.fileCount === 0 && !(diagnostic.includeHarnessLog && diagnostic.harnessLogAvailable === true))}>
              {busy === 'diagnostic-share' ? <Loader2 className="spin" size={18} /> : <Share2 size={18} />}{t("导出并分享")}</button>
            <button className="button button-danger-quiet" type="button" onClick={onClearDiagnostic} disabled={busy !== null || diagnostic.fileCount === 0}>
              {busy === 'diagnostic-clear' ? <Loader2 className="spin" size={18} /> : <Trash2 size={18} />}{t("清空日志")}</button>
          </div>
          {confirmDiagnosticExport && <div role="alertdialog" aria-labelledby="diagnostic-export-confirm">
            <p className="settings-note" id="diagnostic-export-confirm"><strong>{t("确认导出包含运行日志的诊断文件？")}</strong> {t("运行日志仅自动脱敏凭据，仍可能包含文件路径、URL、会话内容、工具参数或代码片段。")}</p>
            <button className="button button-primary" type="button" onClick={() => { setConfirmDiagnosticExport(false); onShareDiagnostic() }} disabled={busy !== null}>{t("继续导出")}</button>
            <button className="button button-secondary" type="button" onClick={() => setConfirmDiagnosticExport(false)} disabled={busy !== null}>{t("取消导出")}</button>
          </div>}
        </section>}
        {/* 诊断日志正文可直接在应用内查看；运行日志是否随导出附带由上方开关控制。 */}
        <DiagnosticLogPanel loadDiagnosticLog={loadDiagnosticLog} />
        <HarnessLogPanel loadHarnessLog={loadHarnessLog} />
        </>
        )}
        {page === 'diagnostics-capability' && (
        <>
        <RuntimeSelfCheckPanel runSelfCheck={runSelfCheck} runtime={runtime} />
        {/* 设备能力清单：纯只读检测与指路；Shizuku 与 Root 的写操作统一放在「设备控制」。 */}
        <DeviceCapabilityCard onOpenDeviceShell={onOpenDeviceShell} onOpenRootEngine={onOpenRootEngine} />
        </>
        )}
        {page === 'about' && (
        <>
        <section className="settings-section" aria-labelledby="feedback-title">
          <div className="section-title">
            <span className="section-icon"><MessageSquare size={19} /></span>
            <div>
              <h2 id="feedback-title">{t('问题反馈')}</h2>
              <p>{t('提交问题时建议附上版本号与复现步骤，分享日志前请确认不含敏感信息')}</p>
            </div>
          </div>
          <p>QQ {t('交流群')}：1108895375</p>
          <div className="settings-inline-actions">
            <a className="button button-secondary" href="https://github.com/dphmoblie/deepseek-harness-android/issues" target="_blank" rel="noopener noreferrer">
              <ExternalLink size={18} />{t('前往 GitHub 提交反馈')}
            </a>
          </div>
        </section>
        <section className="settings-section" aria-labelledby="legal-notices-title">
          <div className="section-title">
            <span className="section-icon"><FileText size={19} /></span>
            <div>
              <h2 id="legal-notices-title">{t('条款与使用说明')}</h2>
              <p>{t('集中查看应用免责条款与无障碍自动化说明')}</p>
            </div>
          </div>
          <div className="settings-inline-actions">
            <button className="button button-secondary" type="button" onClick={onOpenDisclaimer}>
              <FileText size={18} />{t('查看免责条款')}
            </button>
            <button className="button button-secondary" type="button" onClick={() => setAutomationDisclaimer({ mode: 'read' })}>
              <ShieldCheck size={18} />{t('查看自动化使用说明')}
            </button>
          </div>
        </section>
        </>
        )}
      </SettingsPageFrame>
    )
  }

  if (settingsReadStatus === 'failed') {
    return <div className="screen loading-screen">
      <p role="alert">{t("无法读取最新设置，请重试")}</p>
      <button className="button button-primary" type="button" onClick={onReloadSettings}>{t("重试")}</button>
      <button className="button button-secondary" type="button" onClick={onBack}>{t("返回设置")}</button>
    </div>
  }
  if (settingsReadStatus === 'loading' || draft === null) {
    return <div className="screen loading-screen"><Loader2 className="spin" size={24} /><span>{t("正在读取设置")}</span></div>
  }

  // 草稿由 App 持有（设置区内所有页面共享），这里只读写它，不再自己保存一份页内状态。
  const settings = draft.settings
  const selectedProvider = draft.selectedProvider
  const credentialDrafts = draft.credentials
  credentialDraftsRef.current = credentialDrafts
  const clearedProviders = draft.clearedProviders
  const customCredentials = draft.customCredentials
  const clearedCustomProviders = draft.clearedCustomProviders

  /**
   * 草稿的写入入口：所有字段改动都经过 [onDraftChange]，由 App 统一标记「未保存」。
   * 离开页面时保存，并在移动端触发触觉反馈。
   */
  const setDraft = (next: RuntimeSettings): void => {
    onDraftChange(current => ({ ...current, settings: next }))
  }
  const setSelectedProvider = (next: ModelProviderId, chosen = false): void => {
    // 换了供应商，上一家的模型列表展开状态不该跟过来。
    setCatalogExpanded(false)
    // 只是切换正在查看的供应商，没有改动任何字段值：不算「未保存的输入」。
    onDraftChange(current => ({ ...current, selectedProvider: next, providerChosen: current.providerChosen || chosen }), false)
  }
  const setCredentialDrafts = (update: (current: ProviderApiKeys) => ProviderApiKeys): void => {
    onDraftChange(current => ({ ...current, credentials: update(current.credentials) }))
  }
  const setClearedProviders = (update: (current: ModelProviderId[]) => ModelProviderId[]): void => {
    triggerHaptic('medium')
    onDraftChange(current => ({ ...current, clearedProviders: update(current.clearedProviders) }))
  }
  const setCustomCredentials = (next: Record<string, string>): void => {
    onDraftChange(current => ({ ...current, customCredentials: next }))
  }
  const setClearedCustomProviders = (next: string[]): void => {
    triggerHaptic('medium')
    onDraftChange(current => ({ ...current, clearedCustomProviders: next }))
  }

  // 悬浮球立即独立保存，不参与其它设置的草稿。
  const overlayBallEnabled = (overlayBallReadFailed ? settings.overlayBallEnabled : overlayBall?.enabled)
    ?? settings.overlayBallEnabled
    ?? false
  const overlayPermissionKnown = overlayBall !== null && !overlayBallReadFailed

  const shizukuLabel = !shizuku.installed
    ? t("未安装")
    : !shizuku.running
      ? t("未运行")
      : shizuku.permission === 'granted'
        ? shizuku.connected ? t("已连接") : t("已授权")
        : shizuku.permission === 'denied'
          ? t("已拒绝")
          : t("待授权")
  // 两种版本必须分开显示：`version` 是服务端 API 版本（13.x 的 Shizuku 应用上报的都是 13），
  // `appVersion` 才是已安装应用的版本名（13.6.0 这种）。以前只显示前者，
  // 用户更新 Shizuku 后会以为「版本识别错了」（真机反馈）。
  const shizukuVersions = [
    shizuku.appVersion ? t("Shizuku 应用 {0}", shizuku.appVersion) : '',
    shizuku.version ? t("服务端 API {0}", shizuku.version) : '',
  ].filter(value => value !== '').join(' · ')
  const selectedProviderOption = MODEL_PROVIDERS.find(provider => provider.id === selectedProvider) ?? MODEL_PROVIDERS[0]
  /**
   * 输入控件是否该锁定。
   *
   * 只有**用户主动发起**的保存才锁。后台自动保存用的是另一个互斥 ID：它由防抖触发，
   * 触发时用户往往正在敲下一个字符。WebView 里被禁用的 `<input>` 一定失焦，Android 随即
   * 收起输入法框 —— 用户看到的就是「打着字，输入法自己没了」，而他没有做过任何动作。
   */
  const inputLocked = busy !== null && busy !== AUTOSAVE_BUSY_ID
  const canOpenHarness = (runtime.phase === 'ready' || runtime.phase === 'running')
    && !harnessVersionBusy
    && !settingsRestarting
    && !inputLocked
  const keepAliveRecordedAt = formatRecordedAt(keepAlive.lastUpdatedAtMillis)
  const lastStopLabel = t(LAST_STOP_LABELS[lastStop])
  const lastRunLabel = keepAlive.lastPhase === undefined
    ? t("从未记录")
    : keepAliveRecordedAt === ''
      ? t(PHASE_META[keepAlive.lastPhase].label)
      : `${t(PHASE_META[keepAlive.lastPhase].label)} · ${keepAliveRecordedAt}`
  const selectedProviderConfigured = (
    settings.harnessConfiguredModelProviders?.includes(selectedProvider) === true
    || (
      (settings.configuredModelProviders.includes(selectedProvider) || credentialDrafts[selectedProvider] !== undefined)
      && !clearedProviders.includes(selectedProvider)
    )
  )
  /**
   * 草稿里是不是已经有一份待保存的凭据。
   *
   * `hasConfiguredModelCredential` 只看已落盘的设置。正在填第三方供应商时它还是空的，
   * 于是「还没有可用的模型凭据」这条警告会一直红在正在输入的内容上方，像是输入本身报错。
   */
  const credentialPendingInDraft = Object.keys(credentialDrafts).length > 0
    || Object.keys(customCredentials).length > 0

  /**
   * 「已配置过」的判据：本机存了密钥、Harness 里配过，或本次会话已经输入了密钥。
   *
   * 模型页只列这一组——用户的原话是「这个二级页面只有我已经配置过的模型」；
   * 其余模板收进「添加内置供应商」三级页。
   */
  const providerConfigured = (id: ModelProviderId): boolean =>
    settings.harnessConfiguredModelProviders?.includes(id) === true
    || ((settings.configuredModelProviders.includes(id) || credentialDrafts[id] !== undefined)
      && !clearedProviders.includes(id))
  const configuredProviders = MODEL_PROVIDERS.filter(provider => providerConfigured(provider.id))
  const availableProviders = MODEL_PROVIDERS.filter(provider => !providerConfigured(provider.id))
  /** 编辑器是否展开：已配置的供应商，或用户刚在三级页里挑中的那家。 */
  const providerEditorOpen = providerConfigured(selectedProvider) || draft.providerChosen

  /**
   * 有没有「值得马上保存」的密钥改动。
   *
   * 只看密钥相关字段（含清除标记），不把字号、开关之类算进来：这个按钮的语义是
   * 「把刚填的密钥存下来」，不是替代离开页面时的整页保存。
   */
  const providerKeyPending = (id: ModelProviderId) => credentialDrafts[id] !== undefined && settledCredentials.providers[id] !== credentialDrafts[id]
  const credentialDirty = MODEL_PROVIDERS.some(provider => providerKeyPending(provider.id))
    || Object.entries(customCredentials).some(([providerId, value]) => settledCredentials.custom[providerId] !== value)
    || clearedProviders.length > 0
    || clearedCustomProviders.length > 0

  /** 立即写盘：与离开页面自动保存走同一个入口（App.saveSettingsDraft）。 */
  const saveCredentials = (): void => {
    setCredentialSaveState('saving')
    void onSaveCredentials().then(ok => setCredentialSaveState(ok ? 'saved' : 'failed'))
  }


  /**
   * 丢掉某个供应商的连通性测试结果。
   *
   * 结果只对测试那一刻的密钥与 Base URL 成立。用户改完接着输入时，上一次的 401 还停在
   * 下面，看起来就像新填的内容也报错了 —— 输一个字清一次。
   */
  const forgetConnectivity = (providerId: string): void => {
    // 使该输入变化前发出的连接请求失效；它们的响应可能仍会迟到。
    connectivityRequestGeneration.current[providerId] = (connectivityRequestGeneration.current[providerId] ?? 0) + 1
    // 输入变化后允许用户立即重试；旧请求的 finally 不会清掉新请求的在途标记。
    setTestingProvider(current => current === providerId ? null : current)
    setConnectivityResults(current => {
      if (current[providerId] === undefined) return current
      const next = { ...current }
      delete next[providerId]
      return next
    })
  }

  const invalidateCatalog = (providerId: string): void => {
    catalogRequestGeneration.current[providerId] = (catalogRequestGeneration.current[providerId] ?? 0) + 1
    setLoadingCatalog(current => current === providerId ? null : current)
  }

  const handleTestConnectivity = async (providerId: string) => {
    triggerHaptic('light')
    const requestGeneration = (connectivityRequestGeneration.current[providerId] ?? 0) + 1
    connectivityRequestGeneration.current[providerId] = requestGeneration
    const apiKey = credentialDrafts[providerId as ModelProviderId]
    setTestingProvider(providerId)
    try {
      const result = await runtimeBridge.testModelConnectivity({
        providerId,
        apiKey,
      })
      if (!modelPageActive.current || requestGeneration !== connectivityRequestGeneration.current[providerId]
        || credentialDraftsRef.current[providerId] !== apiKey) return
      setConnectivityResults(current => ({ ...current, [providerId]: result }))
      if (result.ok) triggerHaptic('success')
      else triggerHaptic('warning')
    } catch (error) {
      if (!modelPageActive.current || requestGeneration !== connectivityRequestGeneration.current[providerId]
        || credentialDraftsRef.current[providerId] !== apiKey) return
      setConnectivityResults(current => ({
        ...current,
        [providerId]: { ok: false, status: 0, latencyMs: 0, message: errorMessage(error) },
      }))
      triggerHaptic('error')
    } finally {
      if (modelPageActive.current && requestGeneration === connectivityRequestGeneration.current[providerId]) setTestingProvider(null)
    }
  }

  const handleTestCustomConnectivity = async (provider: CustomModelProvider, draftKey?: string): Promise<ModelConnectivityResult> => {
    triggerHaptic('light')
    try {
      const result = await runtimeBridge.testModelConnectivity({
        providerId: provider.id,
        baseUrl: provider.baseUrl,
        apiKey: draftKey,
        api: provider.api,
      })
      if (result.ok) triggerHaptic('success')
      else triggerHaptic('warning')
      return result
    } catch (error) {
      triggerHaptic('error')
      return { ok: false, status: 0, latencyMs: 0, message: errorMessage(error) }
    }
  }

  /**
   * 拉取自定义供应商的上游模型列表。
   *
   * 与连通性测试共用同一套参数：草稿里的 key 与草稿里的 Base URL 优先，没有草稿 key 时
   * 原生侧才会回落到已保存的端点与凭据。合并策略（首项置顶、其余按 id 追加）在
   * [mergeCatalogModels] 里，组件只负责把结果交回去。
   */
  const handleFetchCustomModels = async (provider: CustomModelProvider, draftKey?: string): Promise<ModelCatalogResult> => {
    triggerHaptic('light')
    try {
      const result = await runtimeBridge.listModelCatalog({
        providerId: provider.id,
        baseUrl: provider.baseUrl,
        apiKey: draftKey,
        api: provider.api,
      })
      if (result.ok) triggerHaptic('success')
      else triggerHaptic('warning')
      return result
    } catch (error) {
      triggerHaptic('error')
      return { ok: false, status: 0, latencyMs: 0, message: errorMessage(error), models: [] }
    }
  }

  /**
   * 把「默认模型」写进草稿。
   *
   * 只有合法 id 才落进草稿：输入框里允许出现半成品（用户正打到一半），但草稿里只放能通过
   * 原生校验的值 —— 否则用户点保存时会被整份拒绝，而错误提示离那个输入框很远。
   * 空串表示「这家不记默认模型」，会把该条从表里删掉。
   */
  const commitDefaultModel = (providerId: ModelProviderId, value: string): void => {
    const trimmed = value.trim()
    if (trimmed !== '' && !isValidModelId(trimmed)) return
    onDraftChange(current => {
      const nextDefaults = { ...(current.settings.defaultModels ?? {}) }
      if (trimmed === '') delete nextDefaults[providerId]
      else nextDefaults[providerId] = trimmed
      return { ...current, settings: { ...current.settings, defaultModels: nextDefaults } }
    })
  }

  const handleDefaultModelInput = (providerId: ModelProviderId, value: string): void => {
    setModelInputs(current => ({ ...current, [providerId]: value }))
    commitDefaultModel(providerId, value)
    // 模型换了，上一份「可用模型」列表仍然有效（它描述的是上游，不是这个输入框），
    // 因此这里只清测试结果，不清列表。
    forgetConnectivity(providerId)
    // 用户正在改默认模型时，迟到的目录响应不能把它自动改回第一项。
    invalidateCatalog(providerId)
  }

  /**
   * 拉取上游模型列表，并把**最靠前的一个**自动填成默认模型。
   *
   * 用户仍然可以改：下面的列表点任意一项就会替换输入框。取不到时保留原值不动，
   * 只显示失败原因 —— 不能因为一次网络失败把用户已经填好的模型清掉。
   */
  const handleFetchModels = async (providerId: ModelProviderId): Promise<void> => {
    triggerHaptic('light')
    const requestGeneration = (catalogRequestGeneration.current[providerId] ?? 0) + 1
    catalogRequestGeneration.current[providerId] = requestGeneration
    const apiKey = credentialDrafts[providerId]
    setLoadingCatalog(providerId)
    try {
      const result = await runtimeBridge.listModelCatalog({
        providerId,
        apiKey,
      })
      if (!modelPageActive.current || requestGeneration !== catalogRequestGeneration.current[providerId]
        || credentialDraftsRef.current[providerId] !== apiKey) return
      setCatalogResults(current => ({ ...current, [providerId]: result }))
      // 新一轮结果默认只展开第一条：上一轮点开的「显示全部」不该沿用到新列表上。
      setCatalogExpanded(false)
      if (result.ok && result.models.length > 0) {
        const first = firstCatalogModelId(result.models)
        setModelInputs(current => ({ ...current, [providerId]: first }))
        commitDefaultModel(providerId, first)
        triggerHaptic('success')
      } else {
        triggerHaptic('warning')
      }
    } catch (error) {
      if (!modelPageActive.current || requestGeneration !== catalogRequestGeneration.current[providerId]
        || credentialDraftsRef.current[providerId] !== apiKey) return
      setCatalogResults(current => ({
        ...current,
        [providerId]: { ok: false, status: 0, latencyMs: 0, message: errorMessage(error), models: [] },
      }))
      triggerHaptic('error')
    } finally {
      if (modelPageActive.current && requestGeneration === catalogRequestGeneration.current[providerId]) setLoadingCatalog(null)
    }
  }

  return (
    <SettingsPageFrame page={page} busy={busy} onBack={onBack}>
        {page === 'models' && (
        <fieldset className="settings-model-fieldset" disabled={inputLocked}>
        <section className="settings-section" aria-labelledby="model-settings">
          <div className="section-title">
            <span className="section-icon"><Bot size={19} /></span>
            <div><h2 id="model-settings">{t("模型供应商")}</h2><p>{t("密钥仅本机加密保存，保存后不再回显")}</p></div>
          </div>
          <div className="provider-account-card">
            <div>
              <strong>{t("DeepSeek 账号")}</strong>
              <span>{settings.deepSeekAccountConfigured === true ? t("已登录，可使用账号模型") : t("登录后使用账号模型，无需 API Key")}</span>
            </div>
            <button className="button button-secondary compact-button" type="button" disabled={!canOpenHarness} onClick={onLaunchConfirmed}>
              {settings.deepSeekAccountConfigured === true ? <Rocket size={16} /> : <LogIn size={16} />}
              {settings.deepSeekAccountConfigured === true ? t("打开 Harness 管理账号") : t("登录 DeepSeek 账号")}
            </button>
          </div>
          <p className="field-help">{t("在 Harness 侧栏「更多」中登录，返回刷新状态")}</p>
          {!hasConfiguredModelCredential(settings) && !credentialPendingInDraft && (
            /*
             * 应用只读取 Harness 凭据文件中的白名单配置状态，不读取密钥内容，也无法识别
             * 用户自行维护的其它来源。因此保留显式放行入口，避免这类用户被永久挡在门外。
             */
            <div className="inline-alert warning" role="alert">
              <AlertTriangle size={19} />
              <div>
                <strong>{t("还没有可用的模型凭据")}</strong>
                <span>{t("请先登录账号、配置 API Key 或自定义供应商；已在 Harness 配过可直接打开。")}</span>
              </div>
              <button className="button button-secondary" type="button" disabled={!canOpenHarness} onClick={onLaunchConfirmed}>
                {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <Rocket size={18} />}{t("已在 Harness 内配置，直接进入")}</button>
            </div>
          )}
          {/*
            * 这里只列**已经配置过**的供应商。以前把七家全列出来（六家「未配置」），
            * 二级页被一长串同质行占满，真正在用的那家反而要自己找。
            * 未配置的模板统一收在下面的「添加内置供应商」三级页里。
            */}
          <div className="provider-status" role="list" aria-label={t("已配置的供应商")}>
            {configuredProviders.map(provider => {
              const inHarness = settings.harnessConfiguredModelProviders?.includes(provider.id) === true
              const draft = credentialDrafts[provider.id] !== undefined
              const inApp = (settings.configuredModelProviders.includes(provider.id) || draft)
                && !clearedProviders.includes(provider.id)
              const clearing = clearedProviders.includes(provider.id)
              const status = inApp
                ? (providerKeyPending(provider.id) ? t("待保存") : t("已配置"))
                : clearing ? t("保存后清除")
                  : inHarness ? t("已在 Harness 中配置") : t("未配置")
              return (
                <div role="listitem" key={provider.id}>
                  <button
                    className={`provider-status-row${selectedProvider === provider.id ? ' is-selected' : ''}`}
                    type="button"
                    aria-pressed={selectedProvider === provider.id}
                    onClick={() => setSelectedProvider(provider.id)}
                  >
                    <span className="provider-status-name">{provider.label}</span>
                    <span className={`provider-status-badge${inApp || inHarness ? ' is-configured' : ''}`}>{status}</span>
                    {selectedProvider === provider.id && <span className="provider-status-current">{t("正在编辑")}</span>}
                  </button>
                </div>
              )
            })}
          </div>
          {configuredProviders.length === 0 && (
            <p className="settings-note" role="status" data-testid="model-providers-empty">
              {t("暂未配置模型供应商，可在下方添加内置或自定义供应商")}
            </p>
          )}
          <div className="settings-subsection" aria-labelledby="model-provider-more">
            <SettingsPageRow icon={<Plus size={20} />} page="models-providers" onOpen={onOpenSubpage} />
          </div>
          {providerEditorOpen && (
          <>
          <label className="field">
            <span>{selectedProviderOption.label} API Key · {selectedProviderOption.environmentVariable}</span>
            <ApiKeyInput
              placeholder={settings.harnessConfiguredModelProviders?.includes(selectedProvider) === true
                && (!settings.configuredModelProviders.includes(selectedProvider) || clearedProviders.includes(selectedProvider))
                ? t("已在 Harness 中配置，留空保持不变")
                : selectedProviderConfigured ? t("已配置，留空保持不变") : t("输入 API Key")}
              value={credentialDrafts[selectedProvider] ?? ''}
              onValueChange={value => {
                // 改了输入，上一次「已保存 / 保存失败」就不再对应当前内容。
                setCredentialSaveState('idle')
                setCredentialDrafts(current => {
                  const next = { ...current }
                  if (value === '') delete next[selectedProvider]
                  else next[selectedProvider] = value
                  return next
                })
                if (value !== '') setClearedProviders(current => current.filter(provider => provider !== selectedProvider))
                // 改了密钥，上一次的测试结果就不再对应当前这份输入。
                forgetConnectivity(selectedProvider)
                invalidateCatalog(selectedProvider)
              }}
            />
          </label>
          <div className="credential-actions">
            <button
              className="button button-primary compact-button"
              type="button"
              disabled={!credentialDirty || busy !== null || harnessVersionBusy || settingsRestarting}
              onClick={saveCredentials}
            >
              {busy === 'save-settings' ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
              {busy === 'save-settings' ? t('保存中…') : t('保存密钥')}
            </button>
            {credentialSaveState === 'saved' && !credentialDirty && (
              <span className="credential-save-status success" role="status">
                <CheckCircle2 size={15} />{t('已保存')}
              </span>
            )}
            {credentialSaveState === 'failed' && (
              <span className="credential-save-status error" role="alert">{t('保存失败，请重试')}</span>
            )}
            <button
              className="button button-secondary compact-button"
              type="button"
              disabled={testingProvider === selectedProvider}
              onClick={() => void handleTestConnectivity(selectedProvider)}
            >
              {testingProvider === selectedProvider ? <Loader2 className="spin" size={16} /> : <Wifi size={16} />}
              {testingProvider === selectedProvider ? t("正在测试…") : t("测试连接")}
            </button>
            {(settings.configuredModelProviders.includes(selectedProvider) || clearedProviders.includes(selectedProvider)) && (
              <button
                className="button button-danger-quiet compact-button"
                type="button"
                onClick={() => {
                  setCredentialDrafts(current => {
                    const next = { ...current }
                    delete next[selectedProvider]
                    return next
                  })
                  setClearedProviders(current => current.includes(selectedProvider)
                    ? current.filter(provider => provider !== selectedProvider)
                    : [...current, selectedProvider])
                  forgetConnectivity(selectedProvider)
                  invalidateCatalog(selectedProvider)
                }}
              >
                {clearedProviders.includes(selectedProvider) ? <RotateCcw size={16} /> : <Trash2 size={16} />}
                {clearedProviders.includes(selectedProvider) ? t("撤销清除") : t("清除密钥")}
              </button>
            )}
          </div>
          {connectivityResults[selectedProvider] && (
            <div className={`connectivity-result ${connectivityResults[selectedProvider].ok ? 'success' : 'error'}`}>
              {connectivityResults[selectedProvider].message}
            </div>
          )}
          {/*
            * 「默认模型」是**本机记录**：应用投递给 Harness 的只有凭据，没有默认模型这条通道。
            * 保留这一栏是因为用户确实需要记住「这家我用的是哪个模型」，而每次打开 Harness
            * 再选一遍并不现实；帮助文案里把边界说清楚，避免以为这里能替 Harness 选模型。
            */}
          <div className="provider-model-field">
            <label className="field">
              <span>{t("默认模型")}</span>
              <input
                value={modelInputs[selectedProvider] ?? settings.defaultModels?.[selectedProvider] ?? ''}
                placeholder={t("点「获取模型」填入或手动输入")}
                maxLength={200}
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="off"
                inputMode="text"
                disabled={inputLocked}
                onChange={event => handleDefaultModelInput(selectedProvider, event.target.value)}
              />
            </label>
            <button
              className="button button-secondary compact-button"
              type="button"
              disabled={inputLocked || loadingCatalog === selectedProvider}
              onClick={() => void handleFetchModels(selectedProvider)}
            >
              {loadingCatalog === selectedProvider ? <Loader2 className="spin" size={16} /> : <RefreshCw size={16} />}
              {loadingCatalog === selectedProvider ? t("正在获取…") : t("获取模型")}
            </button>
          </div>
          {catalogResults[selectedProvider] && (
            <div className={`connectivity-result ${catalogResults[selectedProvider].ok ? 'success' : 'error'}`}>
              {catalogResults[selectedProvider].message}
            </div>
          )}
          {catalogResults[selectedProvider]?.models.length > 0 && (
            <>
              <div className="model-catalog-list" role="list" aria-label={t("上游模型")}>
                {(catalogExpanded
                  ? catalogResults[selectedProvider].models
                  : catalogResults[selectedProvider].models.slice(0, 1)
                ).map(model => {
                  const active = (modelInputs[selectedProvider] ?? settings.defaultModels?.[selectedProvider] ?? '') === model.id
                  return <button
                    key={model.id}
                    type="button"
                    role="listitem"
                    className={`model-catalog-item${active ? ' is-selected' : ''}`}
                    aria-pressed={active}
                    disabled={inputLocked}
                    onClick={() => {
                      setModelInputs(current => ({ ...current, [selectedProvider]: model.id }))
                      commitDefaultModel(selectedProvider, model.id)
                    }}
                  >
                    <span className="model-catalog-name">{model.name}</span>
                    {model.name !== model.id && <span className="model-catalog-id">{model.id}</span>}
                  </button>
                })}
              </div>
              {/* 一次「获取模型」可能回来上百条：默认只留最靠前的一条，其余按需展开。 */}
              {catalogResults[selectedProvider].models.length > 1 && (
                <div className="settings-inline-actions">
                  <button className="button button-secondary compact-button" type="button" onClick={() => setCatalogExpanded(value => !value)}>
                    {catalogExpanded
                      ? t("收起")
                      : t("显示全部 {0} 个", String(catalogResults[selectedProvider].models.length))}
                  </button>
                </div>
              )}
            </>
          )}
          <p className="field-help">{t("仅作本地记录，实际对话模型请在 Harness 内切换")}</p>
          </>
          )}
          <CustomProviders
            providers={settings.customModelProviders ?? []}
            configured={settings.configuredCustomModelProviders ?? []}
            harnessConfigured={settings.harnessConfiguredCustomModelProviders ?? []}
            credentials={customCredentials}
            cleared={clearedCustomProviders}
            onChange={providers => setDraft({ ...settings, customModelProviders: providers })}
            onUpdate={update => onDraftChange(current => ({
              ...current,
              settings: {
                ...current.settings,
                customModelProviders: update(current.settings.customModelProviders ?? []),
              },
            }))}
            onCredentials={setCustomCredentials}
            onClear={setClearedCustomProviders}
            onTestConnectivity={handleTestCustomConnectivity}
            onFetchModels={handleFetchCustomModels}
          />
        </section>
        </fieldset>
        )}

        {/*
          未配置供应商的模板页：二级页只留已配置的那几家，其余集中在这里。
          点一家 = 选中它并回到模型页，密钥输入框随即展开（`providerChosen` 记住这次选择）。
        */}
        {page === 'models-providers' && (
        <section className="settings-section" aria-labelledby="model-provider-templates">
          <div className="section-title">
            <span className="section-icon"><Plus size={19} /></span>
            <div>
              <h2 id="model-provider-templates">{t("添加内置供应商")}</h2>
              <p>{t("选择后返回上一页填写 API Key")}</p>
            </div>
          </div>
          {availableProviders.length === 0 ? (
            <p className="settings-note" role="status">
              {t("常用内置供应商已全部配置，其他接口请使用自定义供应商")}
            </p>
          ) : (
            <div className="provider-status" role="list" aria-label={t("可添加的供应商")}>
              {availableProviders.map(provider => (
                <div role="listitem" key={provider.id}>
                  <button
                    className="provider-status-row"
                    type="button"
                    onClick={() => {
                      setSelectedProvider(provider.id, true)
                      // 选完直接回模型页：否则用户点了没反应，还得自己按返回。
                      onBack()
                    }}
                  >
                    <span className="provider-status-name">{provider.label}</span>
                    <span className="provider-status-badge">{t("未配置")}</span>
                    <ChevronRight size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <p className="settings-note">
            {t("密钥仅保存在本机，已在 Harness 内配置过的无需重复添加")}
          </p>
        </section>
        )}

        {page === 'appearance' && (
        <>
        <LanguageSettings />
        <div className="settings-subsection" aria-labelledby="appearance-subpages">
          <div className="section-title">
            <span className="section-icon"><Palette size={19} /></span>
            <div><h3 id="appearance-subpages">{t("主题与显示")}</h3><p>{t("字号配色、背景外观与对话页主题同步")}</p></div>
          </div>
          <SettingsPageRow icon={<Settings2 size={20} />} page="appearance-display" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<Image size={20} />} page="appearance-background" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<RefreshCw size={20} />} page="appearance-dsh" onOpen={onOpenSubpage} />
        </div>
        </>
        )}
        {page === 'appearance-display' && (
        <>
        <section className="settings-section" aria-labelledby="terminal-settings">
          <div className="section-title">
            <span className="section-icon"><SquareTerminal size={19} /></span>
            <div><h2 id="terminal-settings">{t("基础显示")}</h2><p>{t("界面字号与屏幕常亮")}</p></div>
          </div>
          <label className="range-field">
            <span><strong>{t("字号")}</strong><small>{settings.terminalFontSize}px</small></span>
            <input
              type="range"
              min={11}
              max={24}
              step={1}
              value={settings.terminalFontSize}
              onChange={event => {
                const next = Number(event.target.value)
                // 立即预览：落盘要等到离开这一页，滑块不该看起来没反应。
                applyShellFontScale(next)
                setDraft({ ...settings, terminalFontSize: next })
              }}
            />
          </label>
          <label className="toggle-row">
            <span><strong>{t("保持屏幕常亮")}</strong><small>{t("在启动器与对话页保持屏幕常亮")}</small></span>
            <input
              type="checkbox"
              role="switch"
              checked={settings.keepScreenAwake}
              onChange={event => setDraft({ ...settings, keepScreenAwake: event.target.checked })}
            />
          </label>
          {Capacitor.isNativePlatform() && <NavigationBarSetting />}
        </section>
        {/* 明暗模式与强调色：存储与 DOM 落地全在 src/theme.ts，这里只负责挂载。 */}
        <AppOrientationSettings />
        <AppearanceSettings scope="appearance" />
        </>
        )}
        {page === 'appearance-background' && <AppearanceSettings scope="background" />}
        {page === 'appearance-dsh' && <AppearanceSettings scope="dsh" />}

        {page === 'runtime' && (
        <div className="settings-subsection" aria-labelledby="runtime-subpages">
          <div className="section-title">
            <span className="section-icon"><Power size={19} /></span>
            <div><h3 id="runtime-subpages">{t("运行与网络")}</h3><p>{t("后台保活、预启动、悬浮球与浏览方式")}</p></div>
          </div>
          <SettingsPageRow icon={<BellRing size={20} />} page="runtime-keepalive" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<Wifi size={20} />} page="runtime-network" onOpen={onOpenSubpage} />
        </div>
        )}

        {page === 'runtime-keepalive' && (
        <section className="settings-section" aria-labelledby="keep-alive-settings">
          <div className="section-title section-title-action">
            <span className="section-icon"><BellRing size={19} /></span>
            <div><h2 id="keep-alive-settings">{t("后台保活")}</h2><p>{t("通过前台服务降低应用在后台被系统结束的概率")}</p></div>
            <span className={`status-chip ${keepAlive.foregroundServiceActive ? 'success' : ''}`}>
              {keepAlive.foregroundServiceActive ? t("前台服务运行中") : t("前台服务未运行")}
            </span>
          </div>
          <label className="toggle-row">
            <span>
              <strong>{t("后台保活 Harness")}</strong>
              <small>{t("开启后会显示常驻通知，切到后台时尽量保持运行")}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={settings.keepRuntimeInBackground ?? false}
              onChange={event => {
                setDraft({ ...settings, keepRuntimeInBackground: event.target.checked })
                // 开启时立即申请通知权限：前台服务在 Android 13+ 需要它才能显示常驻通知。
                if (event.target.checked) onRequestNotificationPermission()
              }}
            />
          </label>
          {/* 预启动与「后台保活」是两件事：前者在打开应用时拉起服务，后者只是提高进程存活优先级。 */}
          <label className="toggle-row">
            <span>
              <strong>{t("打开应用时预启动服务")}</strong>
              <small>{t("打开应用时预先启动本机服务，但不自动进入对话页")}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={settings.prewarmHarness ?? false}
              onChange={event => setDraft({ ...settings, prewarmHarness: event.target.checked })}
            />
          </label>
          {/* 悬浮球与「后台保活」是两个互相独立的开关，各自维护独立的前台服务。 */}
          <label className="toggle-row">
            <span>
              <strong>{t("悬浮球")}</strong>
              <small>
                {!overlayPermissionKnown
                  ? t("暂时无法确认悬浮窗权限")
                  : overlayBall.canDrawOverlays
                  ? t("点按打开快捷菜单，长按呼出对话小窗")
                  : t("需要「显示在其他应用上层」权限才能使用")}
              </small>
              {overlayBallEnabled && overlayPermissionKnown && !overlayBall.canDrawOverlays ? (
                <small className="status-text-error">{t("系统权限已关闭")}</small>
              ) : null}
            </span>
            {/* 只禁用「开启」方向：没有权限且当前是关的就禁用，防止误开后无声失败；
                已经开着时仍允许关闭，否则权限被系统撤销后用户无法在应用内关掉这个功能。 */}
            <input
              type="checkbox"
              role="switch"
              checked={overlayBallEnabled}
              disabled={overlayBallUpdating || ((!overlayPermissionKnown || !overlayBall.canDrawOverlays) && !overlayBallEnabled)}
              onChange={event => onSetOverlayBallEnabled(event.target.checked)}
            />
          </label>
          {overlayBallReadFailed && <p className="status-text-error" role="alert">{t("无法读取悬浮球状态，正在重试")}</p>}
          {overlayPermissionKnown && !overlayBall.canDrawOverlays && (
            <button className="button button-secondary" type="button" onClick={onOpenOverlaySettings} disabled={busy !== null}>
              <ExternalLink size={18} />{t("前往系统设置开启")}</button>
          )}
          <div className="settings-status-list">
            <div className="settings-status-row">
              <span>{t("前台服务")}</span>
              <strong>{keepAlive.foregroundServiceActive ? t("运行中") : t("未运行")}</strong>
            </div>
            <div className="settings-status-row">
              <span>{t("通知权限")}</span>
              <strong>{t(NOTIFICATION_PERMISSION_LABELS[keepAlive.notificationPermission])}</strong>
            </div>
            {keepAlive.promotedNotificationPermission && keepAlive.promotedNotificationPermission !== 'unsupported' && (
              <div className="settings-status-row">
                <span>{t("实时动态通知")}</span>
                <strong>{t(NOTIFICATION_PERMISSION_LABELS[keepAlive.promotedNotificationPermission])}</strong>
              </div>
            )}
            <div className="settings-status-row">
              <span>{t("最近状态")}</span>
              <strong>{lastRunLabel}</strong>
            </div>
            {/* 运行环境会被 dsh 自己在空闲后停掉：事后也要能看出这次停止是谁发起的。 */}
            <div className="settings-status-row">
              <span>{t("上次停止")}</span>
              <strong>{lastStopLabel}</strong>
            </div>
            <div className="settings-status-row">
              <span>{t("设备 Shell 恢复能力")}</span>
              <strong>{keepAlive.deviceShellReady ? t("可用") : t("不可用")}</strong>
            </div>
          </div>
          <p className="settings-note">
            {t("仅降低被系统回收的概率；若进程被系统结束，再次使用时需重新连接")}
          </p>
          {keepAlive.promotedNotificationPermission === 'prompt' && (
            <p className="settings-note">
              {t("未开启实况通知权限，请先在系统设置中允许受限设置并开启「实时更新」")}
            </p>
          )}
          <div className="settings-inline-actions">
            {keepAlive.notificationPermission === 'prompt' && (
              <button className="button button-secondary" type="button" onClick={onRequestNotificationPermission} disabled={busy !== null}>
                <BellRing size={18} />{t("申请通知权限")}</button>
            )}
            {keepAlive.promotedNotificationPermission === 'prompt' && (
              <button className="button button-secondary" type="button" onClick={onOpenPromotedNotificationSettings} disabled={busy !== null}>
                <ExternalLink size={18} />{t("开启实时动态")}</button>
            )}
            {keepAlive.reconnectRequired && (
              <button className="button button-secondary" type="button" onClick={onLaunch} disabled={busy !== null || harnessVersionBusy || settingsRestarting || !runtimeInstalled(runtime)}>
                {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("重新连接")}</button>
            )}
          </div>
          {keepAlive.reconnectRequired && (
            <div className="inline-alert warning" role="alert">
              <AlertTriangle size={19} />
              <div>
                <strong>{t("需要重新连接")}</strong>
                <span>{t("应用进程已被系统结束，当前连接已失效。请重新连接以启动 Harness。")}</span>
              </div>
            </div>
          )}
        </section>
        )}

        {page === 'runtime-network' && (
        <>
        <section className="settings-section" aria-labelledby="page-network-settings">
          <div className="section-title">
            <span className="section-icon"><Wifi size={19} /></span>
            <div><h2 id="page-network-settings">{t("网络访问")}</h2><p>{t("限制 Harness 对话页面的联网范围")}</p></div>
          </div>
          {/* 默认只允许固定来源，额外放行的两种协议互不包含。 */}
          <div className="network-access-options" role="radiogroup" aria-label={t("网络访问")}>
            {PAGE_NETWORK_ACCESS_OPTIONS.map(option => {
              const active = (settings.pageNetworkAccess ?? 'app') === option.value
              return (
                <label key={option.value} className={active ? 'network-access-option active' : 'network-access-option'}>
                  <input
                    type="radio"
                    name="page-network-access"
                    value={option.value}
                    checked={active}
                    onChange={() => setDraft({ ...settings, pageNetworkAccess: option.value })}
                  />
                  <span>
                    <strong>{t(option.label)}</strong>
                    <small>{t(option.hint)}</small>
                  </span>
                </label>
              )
            })}
          </div>
          <p className="settings-note">
            {t("放开联网后页面可向外部发送数据（HTTP 传输为明文），跨域请求仍受浏览器同源策略限制")}
          </p>
        </section>

        <section className="settings-section" aria-labelledby="diagnostics-external">
          <div className="section-title">
            <span className="section-icon"><ExternalLink size={19} /></span>
            <div><h2 id="diagnostics-external">{t("系统浏览器")}</h2><p>{t("若应用内 WebView 显示异常，可改用系统浏览器打开 Harness")}</p></div>
          </div>
          <p className="field-help">
            {t("链接附带本次运行的临时访问令牌，停止运行环境后自动失效")}
          </p>
          <div className="settings-inline-actions">
            <button className="button button-secondary" type="button" onClick={onOpenExternalHarness} disabled={busy !== null || settingsRestarting || runtime.phase !== 'running'}>
              <ExternalLink size={18} />{t("用系统浏览器打开 Harness")}
            </button>
          </div>
          {externalBrowsers !== null && externalBrowsers.browsers.length > 0 && (
            <>
              <label className="field">
                <span>{t("默认打开方式")}</span>
                <select
                  value={externalBrowsers.selected ?? ''}
                  disabled={busy !== null}
                  onChange={event => onSelectExternalBrowser(event.target.value === '' ? null : event.target.value)}
                >
                  <option value="">{t("每次询问（系统选择器）")}</option>
                  {externalBrowsers.browsers.map(browser => (
                    <option key={browser.packageName} value={browser.packageName}>{browser.label}</option>
                  ))}
                </select>
              </label>
              <p className="field-help">
                {t("指定后将直接拉起该浏览器；若对应浏览器已卸载，将自动恢复为「每次询问」")}
              </p>
            </>
          )}
        </section>
        </>
        )}

        {page === 'device-shell' && (
        <div className="settings-subsection" aria-labelledby="device-subpages">
          <div className="section-title">
            <span className="section-icon"><Smartphone size={19} /></span>
            <div><h3 id="device-subpages">{t("设备控制")}</h3><p>{t("管理 Shizuku 通道、设备 Shell 与 Root 权限")}</p></div>
          </div>
          <SettingsPageRow icon={<SquareTerminal size={20} />} page="device-shizuku" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<KeyRound size={20} />} page="device-root" onOpen={onOpenSubpage} />
        </div>
        )}

        {page === 'device-shizuku' && (
        <>
        <section className="settings-section" aria-labelledby="device-shell-entry">
          <div className="section-title section-title-action">
            <span className="section-icon"><SquareTerminal size={19} /></span>
            <div><h2 id="device-shell-entry">{t("设备 Shell")}</h2><p>{t("以 shell 身份执行设备命令，需先授权 Shizuku")}</p></div>
            <button className="button button-secondary" type="button" onClick={onOpenShellView} disabled={busy !== null || harnessVersionBusy}>
              <ExternalLink size={18} />{t("打开设备 Shell")}</button>
          </div>
          <p className="settings-note">
            {t("命令直接运行在手机系统层，未授权不影响 Ubuntu 与 Harness 正常使用")}
          </p>
        </section>
        <section className="settings-section" aria-labelledby="shizuku-settings">
          <div className="section-title section-title-action">
            <span className="section-icon"><Smartphone size={19} /></span>
            <div><h2 id="shizuku-settings">Shizuku</h2><p>{t("状态：{0}", shizukuLabel)}{shizukuVersions === '' ? '' : ` · ${shizukuVersions}`}</p></div>
            <span className={`status-chip ${shizuku.permission === 'granted' ? 'success' : ''}`}>{shizukuLabel}</span>
          </div>
          <div className="settings-inline-actions">
            {shizuku.installed && shizuku.running && shizuku.permission !== 'granted' && (
              <button className="button button-secondary" type="button" onClick={onAuthorize} disabled={busy !== null}>
                <ShieldCheck size={18} />{t("请求授权")}</button>
            )}
            {(!shizuku.installed || !shizuku.running) && (
              <button className="button button-secondary" type="button" onClick={onOpenShizuku} disabled={busy !== null}>
                <ExternalLink size={18} />{t("打开 Shizuku")}</button>
            )}
            {shizuku.permission === 'granted' && !shizuku.connected && (
              <button className="button button-secondary" type="button" onClick={onConnect} disabled={busy !== null}>
                {busy === 'shizuku-connect' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("连接 Shizuku")}</button>
            )}
            {shizuku.permission === 'granted' && shizuku.connected && (
              <div className="permission-granted"><CheckCircle2 size={18} />{t("连接可用")}</div>
            )}
          </div>
          <p className="settings-note">
            {t("用于执行设备命令与副屏控制；未连接不影响 Harness 对话")}
          </p>
        </section>
        </>
        )}

        {page === 'device-root' && (
        <RootEngineCard />
        )}

        {page === 'security' && (
        <div className="settings-subsection" aria-labelledby="security-subpages">
          <div className="section-title">
            <span className="section-icon"><ShieldCheck size={19} /></span>
            <div><h3 id="security-subpages">{t("安全与权限")}</h3><p>{t("集中管理 Android 系统权限与 AI 高危操作防护")}</p></div>
          </div>
          {Capacitor.isNativePlatform() && (
            <button className="management-row" type="button" onClick={onOpenPermissions}>
              <span className="management-icon"><ShieldCheck size={20} /></span>
              <span className="management-copy">
                <strong>{t("权限说明与授权")}</strong>
                <small>{t("查看通知、悬浮窗、存储等权限用途并集中申请")}</small>
              </span>
              <ChevronRight size={18} />
            </button>
          )}
          <SettingsPageRow icon={<ShieldAlert size={20} />} page="security-high-risk" onOpen={onOpenSubpage} />
        </div>
        )}

        {page === 'security-high-risk' && (
        <HighRiskPermissionsCard bridge={runtimeBridge} />
        )}

        {/*
          自动化设置：无障碍与副屏共同提供自动化能力（一个读取界面，一个提供画面），
          所以合并进同一页，不再各占一个入口。
        */}
        {
          /*
            自动化设置分为三个三级页：界面读取（无障碍）、副屏画面、
            什么时候动与怎么动（自动参数）。二级页只留入口与免责说明。
          */
        }
        {/*
          免责说明弹窗：确认模式由「开始 / 继续」触发，「回看」由入口页上那条说明的按钮触发。
          放在自动化几张页共同的层级，入口页与「自动参数」页都能把它弹出来。
        */}
        {automationDisclaimer !== null && (
          <AutomationDisclaimer
            mode={automationDisclaimer.mode}
            onConfirm={confirmAutomationDisclaimer}
            onCancel={() => setAutomationDisclaimer(null)}
          />
        )}
        {page === 'automation' && (
          <div className="settings-subsection" aria-labelledby="automation-subpages">
            <div className="section-title">
              <span className="section-icon"><Bot size={19} /></span>
              <div><h3 id="automation-subpages">{t("自动化能力")}</h3><p>{t("无障碍服务、目标应用副屏与规则控制")}</p></div>
            </div>
            <SettingsPageRow icon={<Accessibility size={20} />} page="automation-accessibility" onOpen={onOpenSubpage} />
            <SettingsPageRow icon={<Smartphone size={20} />} page="automation-subscreen" onOpen={onOpenSubpage} />
            <SettingsPageRow icon={<SlidersHorizontal size={20} />} page="automation-params" onOpen={onOpenSubpage} />
          </div>
        )}

        {page === 'automation-accessibility' && (
        <>
          <div className="settings-subsection" aria-labelledby="accessibility-automation-settings">
            <div className="section-title section-title-action">
              <span className="section-icon"><Bot size={19} /></span>
              <div><h3 id="accessibility-automation-settings">{t("无障碍应用自动化")}</h3><p>{t("读取允许的应用界面并执行受控动作")}</p></div>
              <span className={`status-chip ${accessibility.enabled ? 'success' : ''}`}>{accessibility.enabled ? t("服务已开启") : t("需要手动开启")}</span>
            </div>
            <p className="settings-note">
              {t("需在系统设置中手动开启服务；默认跳过锁屏、支付、密码和权限弹窗页面")}
            </p>
          </div>
          <div className="settings-subsection" aria-labelledby="accessibility-whitelist">
            <div className="section-title">
              <span className="section-icon"><LockKeyhole size={19} /></span>
              <div><h3 id="accessibility-whitelist">{t("无障碍白名单")}</h3><p>{t("开启后仅允许名单内应用，修改后需保存")}</p></div>
            </div>
            <label className="toggle-row">
              <span><strong>{t("启用无障碍白名单限制")}</strong><small>{t("关闭不会清空已有列表，保存后生效；若已设置密码需先验证")}</small></span>
              <input type="checkbox" role="switch" aria-label={t("启用无障碍白名单限制")}
                checked={whitelistEnabledDraft} disabled={busy !== null}
                onChange={event => setEditedWhitelistEnabled(event.target.checked === savedWhitelistEnabled ? undefined : event.target.checked)} />
            </label>
            <p className="settings-note" role="status">
              {accessibility.whitelistEnabled === false ? t("当前生效：白名单限制已关闭") : t("当前生效：白名单限制已开启")}
            </p>
            <p className="settings-note">
              {t("本应用（{0}）始终在白名单中，无需重复添加", accessibility.alwaysAllowedPackages.length ? accessibility.alwaysAllowedPackages.join("、") : t("未配置"))}
            </p>
            <ApplicationPicker bridge={runtimeBridge} disabled={busy !== null}
              selected={[...new Set(accessibilityDraft.split(/[\n,]/u).map(value => value.trim()).filter(Boolean))]}
              onChange={packages => editPackages(packages.join('\n'))} />
            <label className="field">
              <span>{t("目标应用包名（每行一个，数量不限）")}</span>
              <textarea
                value={accessibilityDraft}
                onChange={event => editPackages(event.target.value)}
                rows={Math.min(8, Math.max(3, accessibility.allowedPackages.length + 2))}
                spellCheck={false}
                placeholder="com.example.reader\ncom.example.notes"
                aria-label={t("目标应用包名")}
              />
            </label>
            {accessibility.passwordConfigured && (
              <label className="field">
                <span>{t("验证密码（修改白名单需要）")}</span>
                <input
                  ref={whitelistPassword}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={64}
                  aria-label={t("修改白名单的验证密码")}
                />
              </label>
            )}
            <div className="settings-inline-actions">
              <button className="button button-secondary" type="button" onClick={saveAccessibilityDraft} disabled={busy !== null}>
                <Save size={18} />{t("保存白名单")}
              </button>
              <button className="button button-secondary" type="button" onClick={onOpenAccessibilitySettings} disabled={busy !== null}>
                <ExternalLink size={18} />{t("打开系统无障碍设置")}
              </button>
            </div>
            <p className="settings-note">{t("当前白名单：{0}", accessibility.allowedPackages.length ? accessibility.allowedPackages.join("、") : t("未配置"))}</p>
          </div>
          <div className="settings-subsection" aria-labelledby="accessibility-password-settings">
            <div className="section-title section-title-action">
              <span className="section-icon"><KeyRound size={19} /></span>
              <div>
                <h3 id="accessibility-password-settings">{t("白名单验证密码")}</h3>
                <p>{t("开启后，每次修改白名单均需输入密码验证")}</p>
              </div>
              <span className={`status-chip ${accessibility.passwordConfigured ? 'success' : ''}`}>
                {accessibility.passwordConfigured ? t("已设置") : t("未设置")}
              </span>
            </div>
            <p className="settings-note">
              {t("仅以哈希形式保存在本机；忘记密码可通过系统锁屏验证重置，不会清空名单")}
            </p>
            {accessibility.passwordConfigured && (
              <label className="field">
                <span>{t("当前密码")}</span>
                <ApiKeyInput
                  value={passwordDraft.current}
                  onValueChange={value => setPasswordDraft(draft => ({ ...draft, current: value }))}
                  maxLength={64}
                  ariaLabel={t("当前验证密码")}
                />
              </label>
            )}
            <label className="field">
              <span>{t("新密码（6 到 64 个字符）")}</span>
              <ApiKeyInput
                value={passwordDraft.next}
                onValueChange={value => setPasswordDraft(draft => ({ ...draft, next: value }))}
                maxLength={64}
                ariaLabel={t("新验证密码")}
              />
            </label>
            <label className="field">
              <span>{t("再次输入新密码")}</span>
              <ApiKeyInput
                value={passwordDraft.confirm}
                onValueChange={value => setPasswordDraft(draft => ({ ...draft, confirm: value }))}
                maxLength={64}
                ariaLabel={t("确认新验证密码")}
              />
            </label>
            <div className="settings-inline-actions">
              <button className="button button-secondary" type="button" onClick={submitAccessibilityPassword} disabled={busy !== null}>
                <Save size={18} />{accessibility.passwordConfigured ? t("修改密码") : t("设置密码")}
              </button>
              {accessibility.passwordConfigured && (
                <>
                  <button
                    className="button button-secondary"
                    type="button"
                    disabled={busy !== null || passwordDraft.current === ''}
                    onClick={() => {
                      clearWhitelistPassword()
                      onClearAccessibilityPassword(passwordDraft.current)
                      setPasswordDraft({ current: '', next: '', confirm: '' })
                    }}
                  >
                    <Trash2 size={18} />{t("清除密码")}
                  </button>
                  <button
                    className="button button-secondary"
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      clearWhitelistPassword()
                      onResetAccessibilityPassword()
                      setPasswordDraft({ current: '', next: '', confirm: '' })
                    }}
                  >
                    <ShieldCheck size={18} />{t("用生物识别重置")}
                  </button>
                </>
              )}
            </div>
            {passwordMessage !== null && <p className="settings-note" role="alert">{passwordMessage}</p>}
          </div>
        </>
        )}

        {page === 'automation-params' && (
        <>
          <div className="settings-subsection" aria-labelledby="accessibility-automation-console">
            <div className="section-title section-title-action">
              <span className="section-icon"><Play size={19} /></span>
              <div><h3 id="accessibility-automation-console">{t("自动化总开关")}</h3><p>{t("暂停后需手动重新开启")}</p></div>
              <span className={`status-chip ${accessibility.automationRuntime === 'running' ? 'success' : ''}`} data-testid="automation-runtime-chip">
                {automationRuntimeLabel(accessibility.automationRuntime)}
              </span>
            </div>
            <p className="settings-note">
                {t("仅「运行中」状态允许执行规则；暂停不会关闭无障碍服务，也不会清空规则")}
            </p>
            <div className="button-row">
              <button className="button button-primary" type="button" disabled={busy !== null || automationPending || accessibility.automationRuntime === 'running'}
                onClick={() => changeAutomationRuntime('start')}>
                {automationPending ? <Loader2 className="spin" size={18} /> : <Play size={18} />}{t("开始")}</button>
              <button className="button button-secondary" type="button" disabled={busy !== null || automationPending || accessibility.automationRuntime !== 'running'}
                onClick={() => changeAutomationRuntime('pause')}>
                <Square size={18} />{t("暂停")}</button>
              <button className="button button-secondary" type="button" disabled={busy !== null || automationPending || accessibility.automationRuntime !== 'paused'}
                onClick={() => changeAutomationRuntime('resume')}>
                <Play size={18} />{t("继续")}</button>
              <button className="button button-secondary" type="button" disabled={busy !== null || automationPending || accessibility.automationRuntime === 'off'}
                onClick={() => changeAutomationRuntime('emergency_stop')}>
                <AlertTriangle size={18} />{t("紧急停止")}</button>
            </div>
            {/*
              服务状态与总开关是两件事，必须分开说：`enabled_disconnected` 是「系统已开启、
              服务实例不在」，这时候只能请用户去系统设置里重新开关一次，界面不能假装已连接。
            */}
            <p className="settings-note" role="status" data-testid="automation-service-status">
              {accessibilityServiceLabel(accessibility.serviceStatus)}
              {accessibility.serviceStatus === 'connected'
                ? t("：已连接，仅总开关运行中执行规则")
                : t("：请在系统无障碍设置中手动开启或重开")}
            </p>
            {accessibility.serviceStatus !== 'connected' && (
              <button className="button button-secondary" type="button" onClick={onOpenAccessibilitySettings} disabled={busy !== null}>
                <ExternalLink size={18} />{t("打开系统无障碍设置")}
              </button>
            )}
            {/*
              回看入口不在这里：免责说明在这一页末尾只占一条（见页面底部），
              免得同一条说明有两个入口。
            */}
          </div>
          {/*
            任务台账：显示 AI 当前执行的任务，也可以随时停止任务。
            位置就是阅读顺序：现在能不能动（总开关）→ 正在动什么（本卡）→ 刚才动过什么（运行记录）。
          */}
          <AutomationTaskCard />
          <div className="settings-subsection" aria-labelledby="accessibility-automation-runs">
            <div className="section-title section-title-action">
              <span className="section-icon"><ScrollText size={19} /></span>
              <div><h3 id="accessibility-automation-runs">{t("本次会话的运行记录")}</h3><p>{t("仅记录本次无障碍服务运行期间的执行情况")}</p></div>
              <button className="button button-secondary" type="button" onClick={() => loadAutomationRuns()} disabled={automationRunsStatus === 'loading'}>
                {automationRunsStatus === 'loading' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("刷新")}</button>
            </div>
            <p className="settings-note">
              {t("仅保存本次运行记录（不含屏幕文字与截图），服务重启后自动清空")}
            </p>
            {automationRunsStatus === 'failed' && <p className="settings-note" role="alert">{t("运行记录读取失败，请稍后重试")}</p>}
            {automationRunsStatus === 'loading' && automationRuns === null && <p className="settings-note" role="status">{t("正在读取运行记录")}</p>}
            {automationRuns !== null && !automationRuns.connected && (
              <p className="settings-note" role="status" data-testid="automation-runs-disconnected">
                {t("无障碍服务当前未连接，无法读取运行记录。")}
              </p>
            )}
            {automationRuns !== null && automationRuns.connected && automationRuns.runs.length === 0 && (
              <p className="settings-note" role="status">{t("服务已连接，还没有运行记录。")}</p>
            )}
            {automationRuns !== null && automationRuns.dropped > 0 && (
              <p className="settings-note">{t("更早的 {0} 条记录已超出容量被丢弃。", automationRuns.dropped)}</p>
            )}
            {automationRuns !== null && automationRuns.blocked.length > 0 && (
              <div className="settings-note" data-testid="automation-blocked-reasons">
                <strong>{t("拦截原因（本次会话累计）")}</strong>
                <ul>
                  {automationRuns.blocked.map(reason => (
                    <li key={reason.code}>
                      {reason.message ?? reason.code}
                      <span>{t("（{0}）", reason.code)}</span>
                      <span>{t("× {0} 次", reason.count)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {automationRuns !== null && automationRuns.runs.length > 0 && (
              <ul className="settings-note" data-testid="automation-run-list">
                {automationRuns.runs.slice(0, 20).map((run, index) => (
                  <li key={`${run.atMs}-${run.ruleId}-${run.code}-${index}`}>
                    <span>{formatElapsedSinceBoot(run.atMs)}</span>
                    <span>{run.ruleId}</span>
                    <span>{automationRunLabel(run)}</span>
                    <span>{run.performed ? t("已执行") : t("未执行")}</span>
                    {run.degraded && <span>{t("备用路径")}</span>}
                    {!run.ok && <span>{t("失败")}</span>}
                  </li>
                ))}
              </ul>
            )}
            {automationRuns !== null && automationRuns.runs.length > 20 && (
              <p className="settings-note">{t("只显示最近 20 条，共 {0} 条。", automationRuns.runs.length)}</p>
            )}
          </div>
          <div className="settings-subsection" aria-labelledby="accessibility-automation-rules">
            <div className="section-title section-title-action">
              <span className="section-icon"><ListChecks size={19} /></span>
              <div><h3 id="accessibility-automation-rules">{t("自动化规则")}</h3><p>{t("按应用查看，逐条启用或停用")}</p></div>
              {rulesPackage !== '' && (
                <button className="button button-secondary" type="button"
                  onClick={() => selectRulesPackage(rulesPackage)} disabled={automationRuleLocked || automationRulesStatus === 'loading'}>
                  {automationRulesStatus === 'loading' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("刷新")}
                </button>
              )}
              {/* 新建入口不依赖「已经有没有规则」：一条规则都没有时它才是最该看到的按钮。 */}
              {rulesPackage !== '' && (
                <button className="button button-secondary" type="button" data-testid="automation-rule-create"
                  onClick={startCreateRule} disabled={automationRuleLocked || automationRulesStatus === 'loading'}>
                  <Plus size={18} />{t("新建规则")}
                </button>
              )}
            </div>
            <p className="settings-note">
              {t("保存前需确认，停用不删除规则")}
            </p>
            {accessibility.allowedPackages.filter(name => !accessibility.alwaysAllowedPackages.includes(name)).length === 0 ? (
              <p className="settings-note" role="status" data-testid="automation-rules-no-packages">
                {t("白名单中暂无其他应用，请先前往「无障碍与白名单」添加目标应用。")}
              </p>
            ) : (
              <div className="settings-note" data-testid="automation-rule-packages">
                {accessibility.allowedPackages
                  .filter(name => !accessibility.alwaysAllowedPackages.includes(name))
                  .map(name => (
                    <button key={name} className="button button-secondary" type="button"
                      onClick={() => selectRulesPackage(name)} disabled={automationRuleLocked}
                      aria-pressed={rulesPackage === name}>
                      {name}
                    </button>
                  ))}
              </div>
            )}
            {automationRulesStatus === 'failed' && <p className="settings-note" role="alert">{t("规则读取失败，请稍后重试")}</p>}
            {automationRulesStatus === 'loading' && automationRules === null && (
              <p className="settings-note" role="status">{t("正在读取规则")}</p>
            )}
            {automationRules !== null && automationRules.corrupt !== null && (
              <p className="settings-note" role="alert" data-testid="automation-rules-corrupt">
                {t("这个应用的规则数据不可用，已被清除：{0}（{1}）。需要重新生成规则。",
                  automationRules.corrupt.message, automationRules.corrupt.code)}
              </p>
            )}
            {automationRules !== null && automationRules.corrupt === null && !automationRules.allowed && (
              <p className="settings-note" role="status" data-testid="automation-rules-not-allowed">
                {t("{0} 不在白名单里：这些规则不会被任何事件用到。", automationRules.packageName)}
              </p>
            )}
            {automationRules !== null && automationRules.corrupt === null && automationRules.allowed
              && automationRules.rules.length === 0 && (
              <p className="settings-note" role="status">{t("这个应用还没有规则。")}</p>
            )}
            {automationRules !== null && automationRules.rules.length > 0 && (
              <ul className="settings-note" data-testid="automation-rule-list">
                {automationRules.rules.map(rule => (
                  <li key={rule.id}>
                    <span>{rule.id}</span>
                    <span>{rule.actionKind}</span>
                    <span>{t("{0} 个选择器", rule.selectorCount)}</span>
                    <span>{t("最多 {0} 次", rule.maxActions)}</span>
                    <span>{rule.enabled ? t("已启用") : t("已停用")}</span>
                    <button className="button button-secondary" type="button"
                      onClick={() => toggleAutomationRule(rule.id, !rule.enabled)}
                      disabled={automationRuleLocked || !automationRules.allowed}>
                      {automationRulePending === rule.id
                        ? <Loader2 className="spin" size={18} />
                        : rule.enabled ? t("停用") : t("启用")}
                    </button>
                    {/*
                      「编辑」只发起一次读回（startEditRule）：原生 update 是整条替换，
                      读不回全文就打不开表单——打开一张空的，用户一保存就把选择器整片抹掉了。
                    */}
                    <button className="button button-secondary" type="button"
                      aria-label={t("编辑规则 {0}", rule.id)}
                      onClick={() => startEditRule(rule.id)}
                      disabled={automationRuleLocked}>
                      {automationRulePending === rule.id
                        ? <Loader2 className="spin" size={18} />
                        : <Pencil size={18} />}{t("编辑")}
                    </button>
                    <button className="button button-secondary" type="button"
                      aria-label={t("删除规则 {0}", rule.id)}
                      onClick={() => setAutomationRuleConfirmDelete(rule.id)}
                      disabled={automationRuleLocked}>
                      <Trash2 size={18} />{t("删除")}
                    </button>
                    {automationRuleConfirmDelete === rule.id && (
                      <div className="automation-rule-delete-confirm" data-testid="automation-rule-delete-confirm">
                        <p role="alert">
                          {t("确认删除规则「{0}」？该规则及其所有选择器和动作将被永久清除，无法恢复。", rule.id)}
                        </p>
                        <button className="button button-secondary compact-button" type="button"
                          onClick={() => deleteAutomationRule(rule.id)} disabled={automationRuleWriting !== null}>
                          {automationRuleWriting === 'delete'
                            ? <Loader2 className="spin" size={18} />
                            : <Trash2 size={18} />}{t("确认删除")}
                        </button>
                        <button className="button button-secondary compact-button" type="button"
                          onClick={() => setAutomationRuleConfirmDelete(null)} disabled={automationRuleWriting !== null}>
                          {t("取消")}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {/*
              读回 / 写入失败的原因：原样展示桥回来的文案，不改写也不吞掉。
              表单没打开时提示显示在卡片里——「编辑」读回失败正是这种情况：
              这里**只会出现这段原因，不会出现任何输入框**。
            */}
            {automationRuleError !== null && automationRuleDraft === null && (
              <p className="settings-note" role="alert" data-testid="automation-rule-write-error">
                {automationRuleError}
              </p>
            )}
            {automationRuleDraft !== null && (
              // key 带上方式与标识：换一条规则编辑时表单重建，草稿不会带着上一条的内容。
              <AutomationRuleForm
                key={`automation-rule-${automationRuleDraft.mode}-${automationRuleDraft.rule?.id ?? 'new'}`}
                packageName={rulesPackage}
                rule={automationRuleDraft.rule}
                mode={automationRuleDraft.mode}
                defaults={automationRuleDraft.defaults}
                busy={automationRuleWriting !== null}
                error={automationRuleError}
                onSubmit={saveAutomationRule}
                onCancel={closeAutomationRuleForm}
              />
            )}
          </div>
          {/*
            「每应用参数」：按应用的暂停开关 + 新建规则的三个默认值。
            单独一块是刻意的——它改的是「这个应用的行为边界」，与规则正文无关，
            放同一张卡里会让人以为保存参数会连规则一起动。
          */}
          <div className="settings-subsection" aria-labelledby="accessibility-automation-app-config">
            <div className="section-title">
              <span className="section-icon"><SlidersHorizontal size={19} /></span>
              <div>
                <h3 id="accessibility-automation-app-config">{t("按应用配置")}</h3>
                <p>{t("单应用暂停与新建规则默认值")}</p>
              </div>
            </div>
            {rulesPackage === '' ? (
              <p className="settings-note" role="status" data-testid="automation-app-config-no-package">
                {t("请先在上方选择目标应用")}
              </p>
            ) : (
              // key 带上包名：换应用即重建表单，草稿不会带着上一个应用的数字。
              <AutomationAppConfigForm
                key={`automation-app-config-${rulesPackage}`}
                packageName={rulesPackage}
                detail={automationAppConfig}
                status={automationAppConfigStatus}
                busy={automationAppConfigWriting}
                locked={automationRuleLocked}
                error={automationAppConfigError}
                onSave={saveAutomationAppConfig}
                onReload={() => selectRulesPackage(rulesPackage)}
              />
            )}
          </div>
        </>
        )}

        {
          /*
            副屏是自动化的第二条腿：取帧档位、方向、分辨率与跟随策略都在这一页里。
            拆成三级页之后仍然只有这一处实现。
          */
        }
        {page === 'automation-subscreen' && (
          <VirtualScreenSettings bridge={runtimeBridge} embedded />
        )}

    </SettingsPageFrame>
  )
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
  const settledCredentials = useRef<{ providers: Record<string, string>; custom: Record<string, string> }>({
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
        return <SettingsScreen key={isSupportPage(page) ? page : `${page}-${settingsReadStatus}`} accessibility={accessibility} busy={busy} harnessVersionBusy={versionOperationBusy} settingsRestarting={settingsRestarting} diagnostic={diagnostic} onReloadDiagnostic={readDiagnostic} draft={settingsDraft} keepAlive={keepAlive} lastStop={lastStop} loadDiagnosticLog={loadDiagnosticLog} loadHarnessLog={loadHarnessLog} overlayBall={overlayBall} overlayBallUpdating={overlayBallUpdating} overlayBallReadFailed={overlayBallReadFailed} onDraftChange={updateSettingsDraft} onSetOverlayBallEnabled={setOverlayBallEnabled} page={page} runSelfCheck={runSelfCheck} runtime={runtime} settingsReadStatus={settingsReadStatus} shizuku={shizuku} onAuthorize={requestShizukuPermission} onBack={() => backToView(backTarget)} onClearDiagnostic={clearDiagnostic} onConnect={connectShizuku} onDiagnosticSettings={saveDiagnosticSettings} onLaunch={() => launchHarness()} onLaunchConfirmed={() => launchHarnessConfirmed()} onOpenAccessibilitySettings={openAccessibilitySettings} onOpenDisclaimer={openDisclaimerViewer} onOpenExternalHarness={openExternalHarness} externalBrowsers={externalBrowsers} onSelectExternalBrowser={selectExternalBrowser} onOpenOverlaySettings={openOverlaySettings} onOpenPermissions={() => setFirstRunPermissionsOpen(true)} onOpenPromotedNotificationSettings={openPromotedNotificationSettings} onOpenRootEngine={() => openSettings('device-root')} onOpenShizuku={openShizuku} onOpenDeviceShell={() => openSettings('device-shizuku')} onOpenSubpage={target => setActiveView(SETTINGS_PAGE_META[target].view)} onOpenShellView={() => setActiveView('terminal')} onReloadSettings={() => openSettings(page)} onRequestNotificationPermission={requestNotificationPermission} onSaveCredentials={() => saveSettingsDraft()} settledCredentials={settledCredentials.current} onSaveAccessibilityPackages={saveAccessibilityPackages} onSaveAccessibilityPassword={saveAccessibilityPassword} onSetAccessibilityRuntime={setAccessibilityRuntime} onSetAutomationRuleEnabled={setAccessibilityRuleEnabled} onClearAccessibilityPassword={clearAccessibilityPassword} onResetAccessibilityPassword={resetAccessibilityPassword} onShareDiagnostic={shareDiagnostic} />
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
