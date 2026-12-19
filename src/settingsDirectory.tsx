import type { ReactNode } from 'react'
import {
  Accessibility, BellRing, Bot, Database, FileText, FolderArchive, FolderInput, Gauge, HardDrive,
  Image, KeyRound, MessageSquare, Package, Palette, Plus, Power, RefreshCw, RotateCcw, ScrollText,
  Settings2, ShieldAlert, ShieldCheck, SlidersHorizontal, Smartphone, SquareTerminal, Wifi, Cable,
} from 'lucide-react'
import { t } from './i18n'
import type { VersionDetailPage } from './screens/RuntimeVersionsScreen'

export type AppView =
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
  | 'settings-runtime-assistant'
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
  | 'settings-automation-create'
  | 'settings-automation-recorder'
  | 'settings-automation-rules'
  | 'settings-automation-library'
  | 'settings-automation-app'
  | 'settings-automation-editor'
  | 'settings-automation-logs'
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
export type SettingsPage =
  | 'models'
  | 'models-providers'
  | 'appearance'
  | 'appearance-display'
  | 'appearance-background'
  | 'appearance-dsh'
  | 'runtime'
  | 'runtime-keepalive'
  | 'runtime-assistant'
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
  | 'automation-create'
  | 'automation-recorder'
  | 'automation-rules'
  | 'automation-library'
  | 'automation-app'
  | 'automation-editor'
  | 'automation-logs'
  | 'diagnostics'
  | 'diagnostics-log'
  | 'diagnostics-capability'
  | 'about'
  | 'versions'
  | VersionDetailPage

export const SETTINGS_PAGE_META: Record<SettingsPage, { title: string; hint: string; view: AppView; parent?: SettingsPage }> = {
  models: { title: '模型与密钥', hint: '账号登录、供应商与 API Key', view: 'settings-models' },
  // 模型页的三级页：已配置的供应商留在二级页，未配置的模板集中在这里，避免二级页被一长串「未配置」占满。
  'models-providers': { title: '添加内置供应商', hint: '选择常用内置供应商并填写密钥', view: 'settings-models-providers', parent: 'models' },
  appearance: { title: '外观与显示', hint: '语言、主题配色、背景与对话页同步', view: 'settings-appearance' },
  'appearance-display': { title: '显示与配色', hint: '字号、屏幕常亮、方向与主题配色', view: 'settings-appearance-display', parent: 'appearance' },
  'appearance-background': { title: '背景与卡片', hint: '背景图片或视频、卡片透明度与取色', view: 'settings-appearance-background', parent: 'appearance' },
  'appearance-dsh': { title: '对话页外观同步', hint: '将主题、透明度与背景同步到 Harness', view: 'settings-appearance-dsh', parent: 'appearance' },
  runtime: { title: '运行与网络', hint: '后台保活、预启动、悬浮球与网络', view: 'settings-runtime' },
  'runtime-keepalive': { title: '后台保活与悬浮球', hint: '后台保活、预启动、悬浮球与通知状态', view: 'settings-runtime-keepalive', parent: 'runtime' },
  'runtime-assistant': { title: '系统智能助理', hint: '设置默认助理，用系统手势唤醒对话', view: 'settings-runtime-assistant', parent: 'runtime' },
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
  'automation-create': { title: '新建 / 录制工作流', hint: '选择应用，手动框选或交给 AI 录制', view: 'settings-automation-create', parent: 'automation-params' },
  'automation-recorder': { title: '副屏画布', hint: '定格画面、框选图块与逐步录制', view: 'settings-automation-recorder', parent: 'automation-create' },
  'automation-rules': { title: '单步规则与应用参数', hint: '选择应用，配置规则与暂停状态', view: 'settings-automation-rules', parent: 'automation-create' },
  'automation-library': { title: '已保存的应用自动化', hint: '按应用查看工作流、队列与规则', view: 'settings-automation-library', parent: 'automation-params' },
  'automation-app': { title: '应用自动化详情', hint: '顺序队列、公共归位与弹窗守护', view: 'settings-automation-app', parent: 'automation-library' },
  'automation-editor': { title: '节点图编排', hint: '编辑识别、动作与分支', view: 'settings-automation-editor', parent: 'automation-app' },
  'automation-logs': { title: '会话运行记录与任务台账', hint: '查看执行结果、拦截原因与 AI 任务', view: 'settings-automation-logs', parent: 'automation-params' },
  diagnostics: { title: '诊断与自检', hint: '日志记录、环境自检与设备能力', view: 'settings-diagnostics' },
  'diagnostics-log': { title: '日志记录与导出', hint: '诊断记录开关、保留天数、查看与分享', view: 'settings-diagnostics-log', parent: 'diagnostics' },
  'diagnostics-capability': { title: '环境自检与设备能力', hint: '运行时自检、修复与设备能力检测', view: 'settings-diagnostics-capability', parent: 'diagnostics' },
  about: { title: '关于与反馈', hint: '问题反馈、交流群与免责说明', view: 'settings-about' },
  versions: { title: '版本管理', hint: 'Ubuntu 运行时、版本切换、备份与应用更新', view: 'versions' },
  'versions-runtime': { title: '运行时版本', hint: '切换上一版或恢复内置环境', view: 'versions-runtime', parent: 'versions' },
  'versions-harness': { title: 'Harness 上游版本', hint: '安装官方 dsh，管理默认版本', view: 'versions-harness', parent: 'versions' },
  'versions-snapshots': { title: '数据备份', hint: '创建、恢复与管理本机备份', view: 'versions-snapshots', parent: 'versions' },
  'versions-update': { title: '应用更新', hint: '检查更新与设置更新频道', view: 'versions-update', parent: 'versions' },
  'versions-preservation': { title: '数据保留', hint: '查看并取回更新保留的数据', view: 'versions-preservation', parent: 'versions' },
  'versions-residue': { title: '运行时占用与残留', hint: '统计占用并清理可回收残留', view: 'versions-residue', parent: 'versions' },
}

const SETTINGS_PAGES: SettingsPage[] = Object.keys(SETTINGS_PAGE_META) as SettingsPage[]
/** 搜索直达、页面分发及返回均使用同一棵目录树，深度不限定为两级。 */
export function settingsPath(page: SettingsPage): SettingsPage[] {
  const path: SettingsPage[] = []
  let cursor: SettingsPage | undefined = page
  while (cursor) {
    if (path.includes(cursor)) throw new Error('设置目录存在循环引用')
    path.unshift(cursor)
    cursor = SETTINGS_PAGE_META[cursor].parent
  }
  return path
}

export function isWorkflowPage(page: SettingsPage | null): boolean {
  return page !== null && settingsPath(page).includes('automation-params')
}

export const VERSION_PAGE_ICONS = {
  'versions-runtime': HardDrive,
  'versions-harness': Package,
  'versions-snapshots': FolderArchive,
  'versions-update': Smartphone,
  'versions-preservation': ShieldCheck,
  'versions-residue': Database,
} satisfies Record<VersionDetailPage, typeof HardDrive>
export const VERSION_DETAIL_PAGES = Object.keys(VERSION_PAGE_ICONS) as VersionDetailPage[]

export function isSupportPage(page: SettingsPage): boolean {
  return page === 'diagnostics' || page === 'about' || SETTINGS_PAGE_META[page].parent === 'diagnostics'
}

export function settingsPageOf(view: AppView): SettingsPage | null {
  const entry = SETTINGS_PAGES.find(page => SETTINGS_PAGE_META[page].view === view)
  return entry ?? null
}

export function isPluginView(view: AppView): boolean {
  return view === 'plugins' || view === 'plugins-import'
}

/**
 * 是否属于「设置区」（设置首页与全部二级/三级设置页）。
 *
 * 设置草稿的作用范围覆盖整个设置区，区内切页共享同一份未保存内容。
 */
export function isSettingsView(view: AppView): boolean {
  return view === 'settings' || settingsPageOf(view) !== null
}

/** 设置首页四大分类：互斥且覆盖所有功能，避免单条目孤立分组。 */
export type SettingsHomeGroup = 'general' | 'runtime' | 'device' | 'diagnostics'

export const SETTINGS_HOME_GROUPS: { id: SettingsHomeGroup; label: string }[] = [
  { id: 'general', label: '基础设置' },
  { id: 'runtime', label: '运行与数据' },
  { id: 'device', label: '设备与安全' },
  { id: 'diagnostics', label: '诊断与关于' },
]

/** 入口点下去要去哪：设置二级/三级页、外壳一级页，或全局弹窗。 */
type SettingsHomeTarget = { kind: 'page'; page: SettingsPage } | { kind: 'view'; view: AppView } | { kind: 'permissions' } | { kind: 'disclaimer' }

export interface SettingsHomeEntry {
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
    keywords: ['模型', '密钥', 'key', 'api', 'apikey', 'api key', '供应商', 'provider', 'token', '凭据', '自定义模型', '账号', '登录', 'deepseek', 'openai', 'anthropic', '批量检测', 'check providers'],
    target: { kind: 'page', page: 'models' },
    icon: <KeyRound size={20} />,
  },
  {
    id: 'appearance',
    group: 'general',
    title: '外观与显示',
    hint: '语言、主题配色、背景与对话页同步',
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
    keywords: ['字号', '字体', '屏幕常亮', '常亮', '方向', '横屏', '竖屏', '深色', '浅色', '强调色', '配色', '外观预览', 'theme', 'font', 'orientation', 'dark', 'light', 'accent', 'preview'],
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
    keywords: ['背景', '壁纸', '视频', '图片', '模糊', '卡片', '透明度', '自适应', '取色', '文字颜色', '卡片预览', 'background', 'wallpaper', 'blur', 'card', 'preview'],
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
    keywords: ['dsh', '对话页', '同步主题', '同步背景', '侧边栏', '右侧面板', '透明度', '同步预览', 'sync', 'harness theme', 'preview'],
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
    id: 'runtime-assistant',
    group: 'runtime',
    subEntry: true,
    breadcrumb: '运行与网络',
    title: SETTINGS_PAGE_META['runtime-assistant'].title,
    hint: SETTINGS_PAGE_META['runtime-assistant'].hint,
    keywords: ['默认应用', '数字助理', '系统助手', '智能助手', '辅助应用', '电源键', '对话小窗', 'assistant', 'assist'],
    target: { kind: 'page', page: 'runtime-assistant' },
    icon: <Bot size={20} />,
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
    subEntry: true,
    breadcrumb: '版本管理',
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
    keywords: ['版本', 'version', 'ubuntu', '运行时', '运行时版本', '修复', '重置', '上一版本', '回退', '切回', '切换', '回滚', '降级', '升级', '更新', '测试版', 'beta', '快照', '备份', '残留', '清理', 'dsh', 'apk', 'previous', 'rollback', 'switch', 'snapshot', 'update'],
    target: { kind: 'page', page: 'versions' },
    icon: <RotateCcw size={20} />,
  },
  {
    id: 'files',
    group: 'runtime',
    title: '文件管理',
    hint: '工作区、投递区与共享目录',
    keywords: ['文件', '文件夹', '目录', '工作区', '外部工作区', '投递区', '共享目录', '挂载', '导入', '导出', '分享', '浏览', '新建文件夹', '批量复制', '批量移动', '批量删除', '仅重试失败项', 'mailbox', 'storage', 'file', 'files', 'folder', 'directory', 'retry failed items'],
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
    keywords: ['自动化总开关', '急停', '任务', '运行记录', '规则', '新建规则', '按应用配置', '自动参数', '匹配试运行', '测试匹配', '模拟节点', 'rules', 'runs', 'test rule matching'],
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
    keywords: ['关于', '反馈', '环境摘要', '复制环境摘要', '应用版本', 'qq', '交流群', 'github', 'issue', '免责', '条款', '声明', '风险', '协议', '开源', 'license', 'about', 'feedback', 'disclaimer', 'terms', 'environment summary'],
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
export const SETTINGS_HOME_ENTRIES = [...SETTINGS_HOME_LINKS]
for (const page of SETTINGS_PAGES) {
  const { parent, title, hint } = SETTINGS_PAGE_META[page]
  if (!parent || SETTINGS_HOME_LINKS.some(link => link.target.kind === 'page' && link.target.page === page)) continue
  const group = SETTINGS_HOME_LINKS.find(link => link.target.kind === 'page' && link.target.page === settingsPath(page)[0])?.group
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
export function matchesSettingsHomeQuery(entry: SettingsHomeEntry, query: string): boolean {
  const tokens = query.toLowerCase().split(/\s+/).filter(token => token !== '')
  if (tokens.length === 0) return true
  const group = SETTINGS_HOME_GROUPS.find(item => item.id === entry.group)
  const breadcrumbText = entry.breadcrumb === undefined ? '' : `${entry.breadcrumb} ${t(entry.breadcrumb)}`
  const haystack = `${entry.title} ${t(entry.title)} ${entry.hint} ${t(entry.hint)} ${breadcrumbText} ${group?.label ?? ''} ${t(group?.label ?? '')} ${entry.keywords.join(' ')}`.toLowerCase()
  return tokens.every(token => haystack.includes(token))
}

/** 外壳视图的全部取值：由 SETTINGS_PAGE_META 自动派生全部二级/三级页，避免新增子页漏写导致历史回退失效。 */
export const APP_VIEWS: AppView[] = [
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
