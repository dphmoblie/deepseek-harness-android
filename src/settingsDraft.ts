import type { ModelProviderId, ProviderApiKeys, RuntimeSettings, RuntimeSettingsUpdate } from './platform/types'

/**
 * 后台自动保存的互斥 ID，用来把它和「用户主动保存」区分开。
 *
 * 为什么要区分：两者都会写盘，但**只有后者是用户动作**。自动保存由防抖触发，用户可能正在
 * 敲下一个字符，因此它不能有任何可见副作用 —— 不许禁用输入控件（WebView 里被禁用的
 * `<input>` 一定失焦，Android 随即收起输入法框），也不许清空用户刚输入的凭据。
 * 界面上「保存中...」的徽标也只认用户主动保存那份，不要打着字闪一下。
 */
export const AUTOSAVE_BUSY_ID = 'autosave-settings'

/**
 * 设置页草稿：用户尚未保存的编辑内容。
 *
 * 为什么由 App 持有：设置首页与二、三级页是**不同的组件**，页内状态在切页时随组件卸载丢掉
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
export interface SettingsDraft {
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

export interface SettledCredentialsSnapshot {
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
export function draftFromSettings(settings: RuntimeSettings, previous: SettingsDraft | null = null): SettingsDraft {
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
export function settingsUpdateFromDraft(draft: SettingsDraft): RuntimeSettingsUpdate {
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
 * 剔除「已经落盘且没再改过」的凭据条目。
 *
 * 用途：保存不再清空密钥输入框（清屏会让用户以为刚打的字被吞掉），用户看到的那份原文
 * 于是还留在草稿里。不在这里剔掉，每次自动保存、每次点「保存」都会把同一份密钥再传一遍。
 * 值一旦变了（用户接着补字符、或整段换掉）就照常提交：判据是「值与上次落盘的一致」。
 */
export function omitSettled(current: Record<string, string>, settled: Record<string, string>): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(current)) {
    if (settled[key] !== value) next[key] = value
  }
  return next
}
