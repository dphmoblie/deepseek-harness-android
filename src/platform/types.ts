import type { Language } from '../i18n'
import type { SelfCheckOperation, SelfCheckReport } from '../runtimeSelfCheck'
import type { HarnessProgress, HarnessReleaseList, HarnessVersionOperation, HarnessVersionsState } from './harnessVersions'
import type {
  WorkflowDraftRequest, validateWorkflowDraft,
  AutomationAppQueueConfig,
  AutomationWorkflowRevision,
  CropVirtualScreenTemplateOptions,
  WorkflowCanvasSize,
  VirtualScreenStaticFrame,
  VirtualScreenTemplateResult,
  AccessibilityAutomationPackages,
  AutomationWorkflow,
  AutomationWorkflowDeleteResult,
  AutomationWorkflowDetail,
  AutomationWorkflowList,
  AutomationWorkflowRunState,
  AutomationWorkflowSaveResult,
  AutomationWorkflowWriteMode,
  WorkflowStep,
  RunAutomationWorkflowOptions,
  StartVirtualScreenRecordingOptions,
  StopVirtualScreenRecordingOptions,
  VirtualScreenRecordingState,
  VirtualScreenRecordingStopResult,
} from './workflows'
import type {
  MaaFallbackPolicy,
  MaaFailureFrame,
  MaaLaunchResult,
  MaaPackageDetail,
  MaaPackageState,
  MaaPackageSummary,
  MaaRunHistory,
  MaaRunHistoryList,
  MaaRunState,
  MaaSurfaceHost,
  MultiAppBatchItemInput,
  MultiAppPreflightReport,
  VirtualScreenConflict,
} from './maa'

export type {
  AutomationAppQueueConfig,
  AutomationWorkflowRevision,
  CropVirtualScreenTemplateOptions,
  VirtualScreenStaticFrame,
  VirtualScreenTemplateResult,
  AccessibilityAutomationPackages,
  AutomationWorkflow,
  AutomationWorkflowDeleteResult,
  AutomationWorkflowDetail,
  AutomationWorkflowList,
  AutomationWorkflowRunState,
  AutomationWorkflowSaveResult,
  AutomationWorkflowStepRunOutcome,
  AutomationWorkflowSummary,
  AutomationWorkflowWriteMode,
  RunAutomationWorkflowOptions,
  StartVirtualScreenRecordingOptions,
  StopVirtualScreenRecordingOptions,
  VirtualScreenRecordingState,
  VirtualScreenRecordingStopResult,
  WorkflowNextEdge,
  WorkflowNodePatch,
  WorkflowRect,
  WorkflowTemplateImage,
  WorkflowTemplateTarget,
  WorkflowCoordinates,
  WorkflowLastRunStatus,
  WorkflowLiveRunStatus,
  WorkflowLocateMode,
  WorkflowNodeSelector,
  WorkflowOcrMatchMode,
  WorkflowOcrTarget,
  WorkflowRecognizedSource,
  WorkflowStep,
  WorkflowStepAction,
  WorkflowStepFailurePolicy,
  WorkflowStepRecordedMeta,
  WorkflowStepRunStatus,
  WorkflowSurface,
  WorkflowSwipeDirection,
} from './workflows'

export type RuntimePhase =
  | 'not-installed'
  | 'preparing'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'ready'
  | 'running'
  | 'stopping'
  | 'error'

export type TerminalKind = 'ubuntu' | 'device'

/** Shizuku 设备命令：只读诊断与受控交互均由原生白名单兜底。 */
export type DeviceCommand =
  | 'screenshot'
  | 'uiDump'
  | 'tap'
  | 'inputText'
  | 'deviceInfo'
  | 'listPackages'
  | 'getSetting'
  | 'battery'
  | 'launchApp'
  | 'foregroundPackage'
  | 'wait'
  | 'fileList'
  | 'fileRead'
  | 'fileWrite'
  | 'fileMkdir'
  | 'fileDownload'
  | 'fileUpload'
  | 'shell'
  | 'backgroundTasks'

export const MODEL_PROVIDER_IDS = [
  'deepseek',
  'openai',
  'anthropic',
  'google',
  'openrouter',
  'groq',
  'xai',
  'mistral',
] as const

export type ModelProviderId = typeof MODEL_PROVIDER_IDS[number]

export type ProviderApiKeys = Partial<Record<ModelProviderId, string>>

export const CUSTOM_PROVIDER_APIS = ['openai-completions', 'openai-responses', 'anthropic-messages'] as const
export type CustomProviderApi = typeof CUSTOM_PROVIDER_APIS[number]

export const CUSTOM_MODEL_INPUT_MODALITIES = ['text', 'image'] as const
export type CustomModelInputModality = typeof CUSTOM_MODEL_INPUT_MODALITIES[number]

export interface CustomProviderModel {
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  input?: CustomModelInputModality[]
}

export interface CustomModelProvider {
  id: string
  name: string
  api: CustomProviderApi
  baseUrl: string
  models: CustomProviderModel[]
}

export interface RuntimeState {
  phase: RuntimePhase
  architecture: string
  installedVersion?: string
  updateAvailable: boolean
  downloadedBytes: number
  totalBytes: number
  runnerAvailable: boolean
  harnessUrl?: string
  errorCode?: string
}

/** 「用系统浏览器打开 Harness」可选的浏览器；只含包名与显示名，不含浏览记录。 */
export interface ExternalBrowser {
  packageName: string
  label: string
}

/**
 * 浏览器清单与当前选择。
 *
 * `selected` 为 `null` 表示每次询问系统选择器；已保存的浏览器被卸载后，
 * 原生侧也会把它当 `null` 返回，界面不需要自己推断。
 */
export interface ExternalBrowserState {
  browsers: ExternalBrowser[]
  selected: string | null
}

/**
 * 应用更新包（APK）的下载进度：原生侧按节流推送，`totalBytes` 是发布页声明的包体大小。
 *
 * 与 [RuntimeProgress] 分开：两者描述的是不同的下载（应用自身 vs 运行时镜像），
 * 混用一个类型会让界面在两条进度之间串台。
 */
export interface AppUpdateProgress {
  downloadedBytes: number
  totalBytes: number
}

/** 运行时版本槽：当前使用的版本、保留下来的上一版本、APK 内置版本。 */
export type RuntimeVersionSlot = 'current' | 'previous' | 'bundled'

export interface RuntimeVersionInfo {
  slot: RuntimeVersionSlot
  version: string
  /** 归档内的 dsh 版本；清单里没有且读不到包描述时缺省。 */
  dshVersion?: string
  runtimeId: string
  /** 解压后的字节数；内置版本取自清单声明，不是本机实测。 */
  extractedBytes: number
  /** 当前正在使用的槽位。 */
  active: boolean
}

export interface RuntimeLibraryEntry {
  id: string
  version: string
  dshVersion?: string
  bytes: number
  active: boolean
  /**
   * 用户是否锁定这个版本。
   *
   * 锁定的版本不会被「版本库满额时自动淘汰」挑走：满额且全部锁定时，下载以
   * `RUNTIME_LIBRARY_FULL` 明确失败，界面据此提示「先删除或解锁一个版本」，
   * 而不是让用户某天发现锁好的版本不见了。
   */
  pinned: boolean
  /**
   * 归档落地时间（ISO-8601，UTC）。
   *
   * 只有本地归档才有：老版本库没有这条记录，或时间读不到时键缺失——界面此时不显示时间，
   * 而不是显示一个 1970 年的时间戳冒充事实。
   */
  downloadedAt?: string
}

/**
 * 运行时版本列表与可执行操作。
 *
 * [canSwitch] / [canDelete] 只说明「磁盘上有没有可用的上一版本」这个事实；
 * 运行中不允许切换由界面按 [RuntimeState.phase] 决定按钮是否可用，
 * 请求本身仍由原生侧以 `RUNTIME_BUSY` 兜底。
 */
export interface RuntimeVersionsState {
  versions: RuntimeVersionInfo[]
  library?: RuntimeLibraryEntry[]
  libraryCapacity?: number
  canSwitch: boolean
  canDelete: boolean
}

/**
 * 运行时占用：运行时目录里可回收的 `stale-*` 残留（删除失败后被改名挪到一边的整份运行时目录）。
 *
 * 只回传份数、字节数与截断标记，**不含路径、目录名或文件名**；[truncated] 为真表示盘点因条目
 * 预算提前停止，[bytes] 只是下界。只读：不需要停止运行时。
 */
export interface RuntimeResidueState {
  count: number
  bytes: number
  truncated: boolean
}

/**
 * 一次「清理残留」的结果。
 *
 * [cleaned] / [failed] / [reclaimedBytes] 是**这一次尝试**的结果，不是清理之后的当前状态：
 * 界面想知道还剩几份，必须重新调 [RuntimeBridge.getRuntimeResidue]，不许自己相减。
 * [message] 是给人看的一句如实说明（中文），同样不含任何路径。
 */
export interface RuntimeResidueCleanupState {
  cleaned: number
  failed: number
  reclaimedBytes: number
  message: string
}

/**
 * 缓存档里的一条可清理条目。
 *
 * 只回传名字、是否存在、文件数与字节数，**不含路径**；名字来自原生侧的白名单
 * （`RuntimeCacheEntries.CLEARABLE`），界面不自己拼名字，也不据此推导目录位置。
 */
interface RuntimeCleanupEntry {
  name: string
  present: boolean
  files: number
  bytes: number
}

/** 缓存档盘点：白名单条目的现状与合计。只读，不需要停止运行时。 */
interface RuntimeCacheCleanupState {
  entries: RuntimeCleanupEntry[]
  files: number
  bytes: number
}

/**
 * 插件数据档的账本状态（`RuntimePluginManager.verifyInstallLock` 的结论）。
 *
 * 只有 `ok` 能清理：`missing`（还没有账本）、`invalid`（账本损坏）、`unwritable`（写不进去）
 * 都意味着「我们核不准哪些目录是插件数据」，这时清理一律拒绝，而不是猜着删。
 */
export type PluginCleanupLedger = 'ok' | 'missing' | 'invalid' | 'unwritable'

/**
 * 插件数据档里的一个可清理插件（按包粒度）。
 *
 * [id] 是包名，只用来显示与「清这一个」的请求；[present] 为假表示四个数据目录一个都不存在
 * （占用为 0）。**仍然列出来**：不列的话用户会以为这个插件没装上，而它只是还没有数据。
 */
interface RuntimeCleanupPackage {
  id: string
  present: boolean
  files: number
  bytes: number
}

/**
 * 插件数据档盘点：账本状态、账本条目数、逐包现状。
 *
 * [packages] 是**唯一**把包名回给界面的地方：它不落诊断、不落审计（诊断日志可以导出分享，
 * 里面不该出现「用户装了什么」）。账本读不出来时它是空数组，而不是缺字段。
 */
interface PluginCleanupState {
  ledger: PluginCleanupLedger
  checked: number
  packages: RuntimeCleanupPackage[]
}

/**
 * 数据清理面板的只读状态。
 *
 * [runtimeRunning] 为真时两档清理都会被原生侧以 `RUNTIME_BUSY` 拒绝：`proot-tmp` 是运行中沙箱的
 * `TMPDIR`、插件进程也在写自己的数据目录。界面据此**先禁用按钮并说明原因**，而不是让用户点下去
 * 再收一句失败。
 */
export interface RuntimeCleanupState {
  runtimeRunning: boolean
  cache: RuntimeCacheCleanupState
  plugin: PluginCleanupState
}

/**
 * 一项设备能力的四种状态（与原生 `DeviceCapabilityPolicy` 同一套取值）。
 *
 * `ready` 现在就能做；`needs_action` 用户点一步（装 / 开 / 授权 / 连接）就能做；
 * `blocked` 缺的是**别的**能力（例如 Shizuku 没就绪时的副屏与截图）——补那一环才会好，
 * 重复点这一项没用；`unsupported` 是这台设备或这个版本做不到（Android 9 上的副屏、
 * 没装 Shizuku 时的设备 Shell）。
 *
 * `degraded` 是「能用，但少了一层保护」：目前只有根通道会进这一档——设备 ROM 缺挂载命名空间时
 * 命令仍会执行（降级口径），但 `/dev` 下的设备节点遮蔽没有生效、静态护栏按严格档收紧。
 * 它既不是 `ready`（说 ready 是瞒着用户），也不是 `needs_action`（用户没有可点的一步）。
 */
export type DeviceCapabilityState = 'ready' | 'needs_action' | 'blocked' | 'unsupported' | 'degraded'

/**
 * 能力标识：与原生 `DeviceCapabilityPolicy` 的六项一一对应，**顺序也一致**。
 *
 * 顺序是有意义的（清单按固定顺序过桥、前端按同一顺序校验），但它不表示优先级。
 */
export type DeviceCapabilityId =
  | 'shizuku'
  | 'kernelsu_root'
  | 'accessibility'
  | 'virtual_screen'
  | 'screenshot'
  | 'chinese_input'

/**
 * 一项能力的现状：能不能做、不能做是因为什么、下一步点哪里、还有什么替代方式。
 *
 * [reason] / [action] / [alternative] 都是原生侧发过来的**码**（不是句子）：界面按码翻词条，
 * AI 按码决定下一步，两边看到的是同一份判断。没有动作或替代时是 `null`（键一定在，
 * 不是缺字段）。
 */
export interface DeviceCapabilityEntry {
  id: DeviceCapabilityId
  state: DeviceCapabilityState
  reason: string
  action: string | null
  alternative: string | null
}

/**
 * 能力清单快照：一次读回五项能力的现状。
 *
 * [atMs] 是取样时刻。能力会随连接状态变（Shizuku 被系统回收、无障碍服务掉线、旋转屏幕），
 * 拿旧清单下判断就是按错误前提做事，所以时间戳跟数据一起走 —— 调用方要能说出「这份是什么
 * 时候的」。[sdkInt] 是设备 API 级别，用于解释 `unsupported`。
 *
 * 这份清单只读，不含包名、路径、设备标识或任何用户数据。
 */
export interface DeviceCapabilityReport {
  atMs: number
  sdkInt: number
  capabilities: DeviceCapabilityEntry[]
}

/**
 * 一次分级清理的结果。
 *
 * 与残留清理同口径：这些数字只描述**这一次尝试**，不是清理之后的当前状态 —— 界面要知道现在还剩
 * 多少，必须重新调 [RuntimeBridge.getRuntimeCleanupState]。[ok] 是「一条都没失败」；[fallback]
 * 是 [removed] 里走过兜底删除器的子集（真机上仍算清掉了，但值得如实说出来）。
 */
export interface RuntimeCleanupOutcome {
  scope: number
  targets: number
  removed: number
  fallback: number
  failed: number
  files: number
  bytes: number
  skipped: number
  ok: boolean
}

/**
 * 一份运行时会话快照。
 *
 * 快照只装访客里的**可变数据**（会话、设置、凭据、工作区），存在应用私有目录
 * （Android 的 `filesDir`）下：不进云备份、不进 rootfs，卸载应用即随应用一起消失。
 * [runtimeVersion] / [dshVersion] 缺失表示当时没读到（与 [RuntimeVersionInfo.dshVersion]
 * 同一约定），界面显示「未知」即可，不影响恢复。
 */
export interface RuntimeSessionSnapshot {
  id: string
  /** 旧版元数据未记录备份范围时省略，不能据此断言是否包含附件。 */
  kind?: 'full' | 'light'
  /** ISO8601 时刻，例如 `2023-11-14T22:13:21Z`。 */
  createdAt: string
  bytes: number
  fileCount: number
  runtimeVersion?: string
  dshVersion?: string
}

/**
 * 会话快照总览（四条快照桥方法里三条的返回体）。
 *
 * 上限是 [maxSnapshots] 份 / [maxBytes] 字节（当前原生默认 10 份 / 16 GiB）。
 * 自动轻备份轮换时保留最近的完整备份。[snapshots] 新的在前，顺序由原生侧决定，前端不重排。
 */
export interface RuntimeSessionSnapshotState {
  maxSnapshots: number
  maxBytes: number
  totalBytes: number
  snapshots: RuntimeSessionSnapshot[]
}

/**
 * 「数据保留」页的一条待处理副本。
 *
 * 一次运行时更新会把会话、插件、工作区文件搬进暂存目录再合并回新根目录；与新镜像同名而搬不动的
 * 项留在那里，等用户决定「取回」还是「删除」。旧版本留下的目录没有回填清单，[report] 就是 `null`
 * ——界面据此说「没有这次的记录」，而不是编一个 0。
 */
export type PreserveCategory = 'conversations' | 'plugins' | 'files' | 'settings'

export interface PreserveItem {
  /** 暂存目录里的槽位名（`sessions`、`workspace`、`workspace-2`…），只用于展示与定位。 */
  slot: string
  category: PreserveCategory
  /** 访客相对路径（`root/.dsh/sessions`、`root/1`…）；未知槽位为空串。 */
  path: string
  bytes: number
  files: number
}

export interface PreserveReport {
  /** 上次回填整体放回的项数。 */
  restored: number
  /** 上次回填逐项合并进去的条目数。 */
  merged: number
  /** 仍留在暂存目录里的相对路径。 */
  conflicts: string[]
}

export interface PreservePending {
  /** `preserve-<uuid>` 目录名，取回/删除都用它。 */
  id: string
  updatedAt: number
  bytes: number
  items: PreserveItem[]
  report: PreserveReport | null
}

/** 「数据保留」页的只读状态。空列表 = 真的没有待处理副本。 */
export interface PreserveState {
  pending: PreservePending[]
}

/** 取回结果：副本落到工作区 `recovered/<id>/`，同名文件顺延改名。 */
export interface PreserveRecoverResult {
  id: string
  target: string
  files: number
  bytes: number
  skippedSymlinks: number
}

/** 删除结果。`discarded=false` 表示原生侧没有真的删掉（界面如实显示）。 */
export interface PreserveDiscardResult {
  id: string
  discarded: boolean
}

/**
 * 恢复一份快照的结果。
 *
 * 恢复是**合并回填**而不是覆盖：目标位置已有同名文件时跳过并计入 [skippedFileCount]。
 * 两个计数都要如实展示——只报「恢复成功」会把被跳过的文件藏起来。
 */
export interface RuntimeSessionSnapshotRestoreResult {
  restoredFileCount: number
  skippedFileCount: number
  state: RuntimeSessionSnapshotState
}

/**
 * 会话工作区里的一条会话：**只有元数据**。
 *
 * 标题取自会话日志里最后一条 `session/title` 事件（宿主自己也这么做），没有标题事件时是原生侧
 * 按同一套规则从首条用户消息折叠出的回退标题。[title] 为空串表示这条会话读不到标题，
 * 界面显示「未命名会话」即可，**不要**拿 id 或时间冒充标题。
 * 正文、消息片段与搜索 snippet 从不经过这条通道（见 [RuntimeBridge.listSessions]）。
 */
export interface RuntimeSessionSummary {
  id: string
  title: string
  /** 最近更新时间的毫秒时间戳（会话日志文件的修改时间）。 */
  updatedAt: number
  /**
   * 委派深度：`0`（缺省）= 主会话，`>0` = 子代理会话（实际只出现 1）。
   *
   * 来自会话日志第一行的 `delegationDepth`。旧版原生桥没有这个字段，校验层一律补 0，
   * 界面也不会因此把旧载荷当成子代理。
   */
  depth?: number
  /** 父会话标识：仅子代理有；缺失表示「未关联子代理」（父会话被截断或数据不合法）。 */
  parentId?: string
  /** 子代理的预设名（`agentPreset`，例如 `standard` / `cordis`）；只用于显示与搜索。 */
  agentName?: string
  /**
   * dsh 的 workspace 注册表把这条会话列入了归档集合（`~/.dsh/storages/workspace.json` 的
   * `global.archivedSessionIds`）。
   *
   * 缺省 = 未归档：旧版原生桥不返回这个字段，界面一律按「未归档」处理，绝不会把读不到的
   * 归档状态显示成「已归档」。归档状态由 dsh 自己维护，外壳只读，不改写。
   */
  archived?: boolean
}

/**
 * 删除一条已归档会话的结果。
 *
 * 用三态结果而不是 reject：删除被拒绝的每一种原因都要能对用户说清楚（会话还在跑、
 * 会话没归档、会话已经不在了），把它们折叠成一句「删除失败」等于不解释。
 */
export type RuntimeSessionDeleteResult =
  | { deleted: true }
  | { deleted: false; reason: RuntimeSessionDeleteReason }

/**
 * 删除被拒绝的受控原因：
 * - `RUNTIME_RUNNING`：Harness 还在跑，会话日志可能正被写，删除只会留下半个会话；
 * - `SESSION_NOT_ARCHIVED`：只允许删已归档会话（未归档的会话仍可能在用）；
 * - `SESSION_NOT_FOUND`：磁盘上已经没有这条会话（可能刚被别处删掉）；
 * - `SESSION_DELETE_FAILED`：其余文件系统失败。
 */
export type RuntimeSessionDeleteReason =
  | 'RUNTIME_RUNNING'
  | 'SESSION_NOT_ARCHIVED'
  | 'SESSION_NOT_FOUND'
  | 'SESSION_DELETE_FAILED'

/**
 * 会话列表读不到的原因（受控枚举；对用户可见的文案由界面决定，桥不返回句子）。
 *
 * 三者都**不是**「没有会话」：界面显示空态时必须同时说明这一点。
 */
export type RuntimeSessionListReason = 'RUNTIME_NOT_INSTALLED' | 'SESSION_CATALOG_TIMEOUT' | 'SESSION_CATALOG_FAILED'

/**
 * 会话列表的读取结果。
 *
 * 只有两态，**没有**「静默的空列表」这种形态：读不到就明确回 `unavailable`，
 * 否则界面会把一次失败显示成「暂无会话」——那是编造出来的事实。
 * `truncated` 为真表示**没读全**（会话条数超过上限，或本次读取的时间预算用尽）：
 * 列表本身仍然可用，但要如实说明「还有没列出来的」。
 */
export type RuntimeSessionListResult =
  | { status: 'ready'; sessions: RuntimeSessionSummary[]; truncated: boolean }
  | { status: 'unavailable'; reason: RuntimeSessionListReason }

/**
 * 安装/更新前自动快照的结论；不阻断安装，只如实报告。
 *
 * 三态而不是布尔：`skipped` 表示**没有可备份的会话数据**（首次安装、会话目录为空），
 * 与 `failed`（真的出错）不是同一件事——把首次安装报成「快照失败」只会制造噪音，
 * 把真正的失败混进 `skipped` 又会让用户以为已经有了备份。
 * [evictedIds] 是契约之外的附加字段（这次淘汰了哪些旧快照）：允许存在，界面可以忽略。
 */
interface RuntimeAutoSnapshotOutcome {
  status: 'created' | 'skipped' | 'failed'
  /** 仅 `created`：新建快照的标识。 */
  snapshotId?: string
  /** 仅 `skipped` / `failed`：受控错误码，取值见 [RuntimeBridge.install]。 */
  code?: string
  /** 仅 `skipped` / `failed`：给用户看的中文说明。 */
  message?: string
  evictedIds?: string[]
}

/** 运行时安装的结果；[autoSnapshot] 缺失表示这次没有自动快照这回事（旧版原生桥接也会缺失）。 */
export interface RuntimeInstallResult {
  autoSnapshot?: RuntimeAutoSnapshotOutcome
}

/** 重置完成后，备份回执异常不能导致界面建议用户再次重置。 */
export interface RuntimeResetResult extends RuntimeState, RuntimeInstallResult {
  snapshotReceiptInvalid?: true
}

/**
 * 运行时镜像的一个可用版本。
 *
 * [dshVersion] 是从清单里读到的内置 dsh 版本，读不到就缺失（界面显示成「未知」即可，不影响安装）。
 * [manifestUrl] 与 [manifestSha256] **缺失**表示「这个版本出现过，但没有通过验证的清单」：
 * 界面只能把它列出来、不能安装。两者要么都有、要么都没有——只有一个说明原生侧
 * 回了一份半截载荷，校验侧按错误处理，不替它猜另一半。
 */
export interface RuntimeReleaseEntry {
  version: string
  /** GitHub 公告纯文本，与应用公告相同的长度上限。 */
  notes?: string
  dshVersion?: string
  manifestUrl?: string
  manifestSha256?: string
}

/** 原生侧已知的运行时可用版本；新的在前，顺序由原生侧决定，前端不重排。 */
export interface RuntimeReleaseList {
  entries: RuntimeReleaseEntry[]
  /** 部分清单请求失败，仅展示已通过校验的版本。 */
  partial?: boolean
}

/** 一个可安装的应用自身更新（APK）。[notes] 是给用户看的更新说明。 */
export interface AppUpdateRelease {
  version: string
  bytes: number
  sha256: string
  notes: string
}

export type AppUpdateCandidate = Pick<AppUpdateRelease, 'version' | 'sha256'>

/**
 * 应用自身（APK）的更新频道。
 *
 * `stable` 只接收正式版更新（默认）；`beta` 额外把 `-mobile-N` 测试构建纳入候选并自动取最新。
 * 频道持久化在原生 SharedPreferences，前端不存、不传参——这里只是原生事实的回显。
 */
export type AppUpdateChannel = 'stable' | 'beta'

/**
 * 应用自身的更新状态。
 *
 * `installedVersionCode` 是 Android 的 versionCode（单调递增，用来判断新旧），
 * 与给人看的 `installedVersion` 是两件事，界面不要拿版本字符串比大小。
 * [available] 缺失表示没有可用更新。
 */
export interface AppUpdateState {
  installedVersion: string
  installedVersionCode: number
  /** 发布信息是否来自缓存；权限和已安装版本始终为实时值。 */
  cached?: boolean
  checkedAt?: number
  /** 当前生效的更新频道；available 已按它过滤。 */
  channel: AppUpdateChannel
  /** 最近一次远端刷新是否失败（此时本地频道与已装版本仍有效，但暂未拿到最新远端候选）。 */
  refreshFailed?: boolean
  /**
   * 本应用是否已被授予「安装未知应用」权限（原生 `canRequestPackageInstalls()`）。
   *
   * 为 false 时下载仍可能成功，但安装会被系统拦下：界面应引导用户去
   * [RuntimeBridge.openAppUpdateInstallSettings] 授权，而不是假装下一步一定能装上。
   */
  installAllowed: boolean
  available?: AppUpdateRelease
}

export interface RuntimeSource {
  manifestUrl: string
  manifestSha256: string
}

/**
 * Harness 对话页面能发起的网络请求档位。
 *
 * 页面只从本机回环地址加载。固定来源以外的请求按协议放行，`http` 与 `https` 两档互不包含：
 *
 * - `app`：只允许本机 Harness 源与插件市场资源站（默认，等同旧行为）；
 * - `http`：仅额外允许明文 HTTP；
 * - `https`：仅额外允许加密的 HTTPS；
 * - `all`：额外允许 HTTP 和 HTTPS，不开放其他协议。
 *
 * 它只管页面自己发起的请求，不改变「点外部链接跳走」的拦截。
 */
export type PageNetworkAccess = 'app' | 'http' | 'https' | 'all'
export interface RuntimeSettings extends RuntimeSource {
  keepScreenAwake: boolean
  terminalFontSize: number
  /** 已配置凭据的供应商；只返回状态，不向 WebView 回传凭据明文。 */
  configuredModelProviders: ModelProviderId[]
  /** Harness 网页凭据文件中已配置的供应商；只读状态，不可由管理端清除。 */
  harnessConfiguredModelProviders?: ModelProviderId[]
  /** Official DeepSeek account grant presence; the grant itself never crosses the bridge. */
  deepSeekAccountConfigured?: boolean
  /** 自定义供应商元数据；旧版桥接可缺省，保存的密钥绝不回传。 */
  customModelProviders?: CustomModelProvider[]
  configuredCustomModelProviders?: string[]
  /** Harness 网页凭据文件中已配置的自定义供应商；只读状态。 */
  harnessConfiguredCustomModelProviders?: string[]
  /**
   * 内置供应商的「默认模型」id，每家有值时才出现。
   *
   * 这是**本机记录**，不写进 Harness：应用投递给 Harness 的只有凭据文件，
   * 没有「默认模型」这条通道。它记录用户从上游模型列表里自动选中（或自己改过）的那一个，
   * Harness 内实际使用的模型仍以它自己的模型页为准。
   */
  defaultModels?: Partial<Record<ModelProviderId, string>>
  /** 旧版原生桥接兼容字段；校验后只迁移为 DeepSeek 的已配置状态。 */
  apiKey?: string
  /**
   * 后台保持 Harness（默认 false，旧存储/旧桥接缺省时按 false 处理）。
   * 开启后运行时会使用前台服务，提升进程存活优先级；
   * 但不能阻止 Android 或厂商系统在内存、电量或后台策略下结束进程。
   */
  keepRuntimeInBackground?: boolean
  /**
   * 设置中的「悬浮球」开关。默认关闭。
   *
   * 与 keepRuntimeInBackground 是两件独立的事，界面不要合并成一个开关。
   */
  overlayBallEnabled?: boolean
  /**
   * 打开应用时后台预启动 Harness 服务（默认 false）。
   *
   * 预启动只把本机服务拉起来，**不打开对话页面**：开机后停在启动器首页这一点不变，
   * 用户仍然要自己点「打开对话」。收益是点了之后几乎立刻进入，代价是服务在后台常驻
   * （与「后台保持」是两件事，后者只提高进程存活优先级）。因此默认关闭，由用户显式选择。
   */
  prewarmHarness?: boolean
  /**
   * Harness 对话页面的网络访问档位（默认 `app`：仅允许固定来源）。
   *
   * 与模型供应商的 Base URL 是两件事：那个决定 dsh 进程能连哪里，这个决定**页面**里的
   * 图片、媒体与 fetch 能连哪里。缺省/旧存储按 `app` 处理，升级后行为不变。
   */
  pageNetworkAccess?: PageNetworkAccess
}

export interface RuntimeSettingsSaveResult extends RuntimeSettings {
  restartPending?: boolean
  restartErrorCode?: string
}

export interface SettingsHarnessRestart {
  state: RuntimeState
  errorCode?: string
}

export interface RuntimeSettingsUpdate extends RuntimeSettings {
  /** 省略时保留原生侧当前偏好；显式布尔值才修改悬浮球开关。 */
  overlayBallEnabled?: boolean
  /** 本次写入的凭据增量；原生端只接受固定供应商白名单。 */
  providerApiKeys?: ProviderApiKeys
  /** 本次明确清除的供应商凭据。 */
  clearProviderApiKeys?: ModelProviderId[]
  customProviderApiKeys?: Record<string, string>
  clearCustomProviderApiKeys?: string[]
}
export interface RuntimeProgress {
  phase: RuntimePhase
  downloadedBytes: number
  totalBytes: number
  errorCode?: string
}

export interface ShizukuState {
  installed: boolean
  running: boolean
  permission: 'granted' | 'denied' | 'undetermined'
  connected: boolean
  /** Shizuku 服务端 API 版本（诊断用；未安装或未运行时为空串）。13.x 的应用上报的都是 13。 */
  version?: string
  /** 已安装 Shizuku **应用**的版本名（如 13.6.0；读不到为空串）。与上面的服务端 API 版本是两件事。 */
  appVersion?: string
}

/** Android 13+ 前台服务通知权限；unsupported 表示系统版本低于 Android 13。 */
export type NotificationPermission = 'granted' | 'prompt' | 'unsupported'

export type RootEngineMode = 'off' | 'read_write'

/** 根通道静态审查档位；`maximum` 只拦不可逆动作，`strict` 额外拦 mount/dd/insmod/setprop。 */
export type RootGuardProfile = 'strict' | 'maximum'

/**
 * 根通道（KernelSU + 命名空间沙箱）状态。
 *
 * 三件事必须分开表达，否则界面只能猜：
 * - [enabled]：用户在设置里打开的总开关（**默认关闭**）。关着时原生不去拉 `su`，
 *   因此不会在用户没开的时候弹出 KernelSU 的授权窗；
 * - [usable]：由 [enabled]、[mode] 与 [kernelSuStatus] **合成**的结论——现在真能执行根 Shell 吗；
 * - [degraded]：能用，但沙箱只拿到部分隔离（设备 ROM 缺挂载命名空间等）。[degradations]
 *   是降级原因码，词表见原生 `RootSecurityWrapper.DEGRADATION_CODES`。
 *
 * 不含任何设备标识或命令内容。
 */
export interface RootEngineStatus {
  enabled: boolean
  mode: RootEngineMode
  /** 只在读写档有意义；关闭时保留上次选择，便于下次打开。 */
  guardProfile: RootGuardProfile
  usable: boolean
  /** 与 [ShizukuState] 无关的独立探测结论：`ready` / `needs_action` / `unsupported`。 */
  kernelSuStatus: 'ready' | 'needs_action' | 'unsupported'
  /** 原生侧的原因码（`ROOT_ENGINE_DISABLED`、`KERNELSU_PERMISSION_REQUIRED` 等）。 */
  reason: string
  degraded: boolean
  degradations: string[]
  /** `su -v` 的原始输出（诊断用）；读不到时为 null。 */
  suVersion: string | null
}

/** 设置页手动电源动作的结果；设备可能在返回前就开始重启。 */
export interface DevicePowerActionResult {
  ok: boolean
  action: 'reboot' | 'powerOff'
}

/**
 * AI 高危操作控制细分项（23 项，与原生 `HighRiskCategory` 一一对应）。
 *
 * 前 17 项适用于 Shizuku 与副屏 Shell，后 6 项适用于无障碍、设备文件、副屏与访客存储挂载。
 * 默认全部为 `false`，且受总开关 `HighRiskPermissions.enabled`（默认 `false`）统管。
 */
export const HIGH_RISK_PERMISSION_CATEGORIES = [
  'core_partition_write',
  'system_data_destruction',
  'shared_storage_delete',
  'app_private_data_modify',
  'system_permissions_owner',
  'dev_node_write',
  'dynamic_shell_eval',
  'filesystem_mount',
  'raw_device_image_tool',
  'kernel_module_control',
  'kernel_sysfs_proc_write',
  'system_properties_write',
  'package_install_remove',
  'system_service_privilege',
  'selinux_security_policy',
  'device_power_control',
  'block_flash_memory_raw',
  'accessibility_system_apps',
  'accessibility_sensitive_windows',
  'accessibility_lockscreen_and_burst',
  'device_file_unrestricted',
  'virtual_screen_unrestricted',
  'storage_full_sdcard_mount',
] as const

export type HighRiskPermissionCategory = (typeof HIGH_RISK_PERMISSION_CATEGORIES)[number]

/** 启动器「AI 高危操作控制」状态。 */
export interface HighRiskPermissions {
  enabled: boolean
  categories: Record<HighRiskPermissionCategory, boolean>
}

/** 更新「AI 高危操作控制」的增量入参。 */
export interface HighRiskPermissionsUpdate {
  enabled?: boolean
  categories?: Partial<Record<HighRiskPermissionCategory, boolean>>
}
/** 持久化的运行意图；unknown 表示从未记录。 */
export type RuntimeIntent = 'running' | 'stopped' | 'unknown'

/**
 * 后台保持与恢复状态。
 *
 * 只包含布尔值、枚举与时间戳：不含 Harness 地址、临时 Basic Auth 密码、
 * 模型 API Key、终端内容或其他用户数据，可安全用于界面显示。
 */
export interface KeepAliveState {
  /** 设置中的「后台保持 Harness」开关当前值。 */
  keepRuntimeInBackground: boolean
  /** 前台服务当前是否正在负责本机运行时。 */
  foregroundServiceActive: boolean
  /** 通知权限状态；仅影响 Android 13+ 是否显示前台服务通知。 */
  notificationPermission: NotificationPermission
  /** Android 16+ 实况动态 / 超级岛相关系统提升权限状态；低于 API 36 时为 unsupported。 */
  promotedNotificationPermission?: NotificationPermission
  /** Shizuku 设备 Shell 是否已授权可用；仅用于辅助连接恢复，未授权时降级为 false。 */
  deviceShellReady: boolean
  /**
   * 前台服务最近一次被系统拒绝启动的受控原因令牌（如 foreground_declined / start_disallowed）。
   * 仅在前台服务未运行时可能出现；服务运行中或缺省时为 null/undefined。不含任何用户数据。
   */
  foregroundStartError?: string | null
  /** 进程被系统回收后存在无法复用的旧会话，需要重新连接。 */
  reconnectRequired: boolean
  /** 持久化的最后一次运行意图。 */
  lastIntent: RuntimeIntent
  /** 持久化的最近运行阶段；从未记录时缺省。 */
  lastPhase?: RuntimePhase
  /** 最近一次状态写入时间（毫秒时间戳）；从未记录时为 0。 */
  lastUpdatedAtMillis?: number
  /**
   * 最近一次「一轮对话结束」被原生受理的毫秒时间戳；与 `lastUpdatedAtMillis` 同源时钟，从未收到时为 0。
   *
   * 与 `lastUpdatedAtMillis` 的区别：后者任何一次状态写入都会刷新，前者只在受理到「本轮对话完成」时刷新，
   * 因此可用它判断"这一轮的收尾是否真的被原生侧接住"，而不会被无关的状态变更顶掉。
   */
  lastTurnCompletedAtMillis?: number
  /**
   * 「一轮对话结束」被受理的累计序号；进程重启后从 0 重新计数。
   *
   * 时间戳可能因同毫秒内多次受理而无法区分先后，序号专门用来消除这种歧义。
   */
  turnCompletionSequence?: number
}

/** 系统角色查询仅返回本应用的状态。无法读取与明确未设置分开处理。 */
export type SystemAssistantStatus = 'default' | 'other' | 'unknown' | 'unavailable' | 'browser'

/** 悬浮球贴边收起时的侧边表现形式（与原生 `OverlayBallPolicy.OverlayEdgeStyle` 一致）。 */
export type OverlayEdgeStyle = 'whale-peek' | 'edge-line' | 'mini-tab' | 'full-orb'

/** 悬浮球贴边图标三档精巧尺寸（默认标准 38dp，与原生 `OverlayBallPolicy.OverlayBallSize` 一致）。 */
export type OverlayBallSize = 'compact' | 'standard' | 'large'

/** 任务完成时球旁浮层提示模式（与原生 `OverlayBallPolicy.OverlayCompletionMode` 一致）。 */
export type OverlayCompletionMode = 'whale-line' | 'ai-reply' | 'simple' | 'off'

export interface OverlayBallAppearanceUpdate {
  edgeStyle?: OverlayEdgeStyle
  ballSize?: OverlayBallSize
  completionMode?: OverlayCompletionMode
}

/**
 * 悬浮球状态。
 *
 * 不含任何用户数据：只有开关值、系统权限状态、服务存活状态与受控外观枚举。
 */
export interface OverlayBallState {
  /** 设置中的「悬浮球」开关当前值。 */
  enabled: boolean
  /** 系统是否已授予「显示在其他应用上层」权限。 */
  canDrawOverlays: boolean
  /** 悬浮球服务当前是否在运行。 */
  serviceActive: boolean
  /**
   * 最近一次启动失败的受控原因令牌（foreground_declined / overlay_denied /
   * inflate_failed / attach_failed / start_disallowed）。服务运行中或从未失败时为 null/缺省。
   */
  startError?: string | null
  /** 侧边收起样式；旧版原生缺省时界面按 `whale-peek` 展示。 */
  edgeStyle?: OverlayEdgeStyle
  /** 图标尺寸档位；旧版原生缺省时界面按 `standard` 展示。 */
  ballSize?: OverlayBallSize
  /** 任务完成提示模式；旧版原生缺省时界面按 `whale-line` 展示。 */
  completionMode?: OverlayCompletionMode
}

/** 通知权限申请结果；supported 为 false 表示系统版本低于 Android 13。 */
export interface NotificationPermissionResult {
  granted: boolean
  supported: boolean
}

/**
 * 投递区可用性档位。
 *
 * 与 `docs/measurements/真机缺陷与改进清单.md` §5.1 的 T0–T3 口径一致：
 * `available` 对应 T2（已授予「所有文件访问」且目录真实可读写）；
 * `needsPermission` 表示系统支持该权限但尚未授予，界面必须给出授权入口；
 * `unsupported` 表示系统不存在这一档（Android 11 以下），界面不提供授权入口；
 * `unwritable` 表示已授权但目录仍不可写 —— 如实报告，不猜测原因。
 * 后三档都落回 T0（控制台上传）：投递区不可用是**预期降级**，不是故障，
 * 任何一档都**不得**静默改用别的目录冒充投递区。
 */
export type MailboxAvailability = 'available' | 'needsPermission' | 'unsupported' | 'unwritable'

/** inbox 里的一个 tar 候选（界面用来显示「将导入哪一个」）。 */
interface MailboxTarCandidate {
  name: string
  bytes: number
}

/**
 * 投递区状态。
 *
 * 只含**用户可见路径**、访客固定挂载点、可用性档位与计数：
 * 不含任何私有路径、宿主真实路径或文件内容。
 */
export interface MailboxState {
  availability: MailboxAvailability
  /** 与 [availability] 对应的权限档位（T2 / T0），供界面展示口径使用。 */
  level: 'T2' | 'T0'
  /** 是否可用；等价于 `availability === 'available'`，供按钮禁用条件直接使用。 */
  available: boolean
  /** 系统是否存在「所有文件访问」这一档。 */
  supported: boolean
  /** 是否已授予「所有文件访问」。 */
  granted: boolean
  /** 用户可见的 inbox 路径（`/storage/emulated/0/Documents/DSH/inbox`）。 */
  inboxPath: string
  outboxPath: string
  /** 访客内固定挂载点（`/mnt/inbox` / `/mnt/outbox`）。 */
  guestInboxPath: string
  guestOutboxPath: string
  /** inbox 内的常规文件数；未授予权限时恒为 0，**不代表目录是空的**。 */
  inboxFileCount: number
  /** inbox 内的 tar 候选，最多 5 个。 */
  inboxTars: MailboxTarCandidate[]
  /** 导出产物的固定文件名。 */
  exportTarName: string
  exportManifestName: string
  /** 导入落点（相对工作区的固定子目录）。 */
  importDirectory: string
}

export interface InstalledApplication {
  packageName: string
  label: string
  system: boolean
  selectable: boolean
}
export interface InstalledApplicationsPage {
  apps: InstalledApplication[]
  total: number
  nextOffset: number | null
}
/**
 * 「读取应用列表」权限状态。
 *
 * 国产 ROM（HyperOS / MagicOS / ColorOS / OriginOS 等，T/TAF 108-2022）在
 * `QUERY_ALL_PACKAGES` 之外额外管控一道运行时权限；没有它时 `getInstalledApplications`
 * 只返回本应用，选择器里就只剩自己。
 *
 * `supported=false` 表示系统没有这条权限（AOSP / Pixel / 三星），此时 `granted` 恒为 true，
 * 界面**不得**显示授权入口——不能把「不存在」画成「未授予」。
 */
export interface InstalledApplicationsPermission {
  supported: boolean
  granted: boolean
}
interface DeviceShellAccessState { enabled: boolean }

/**
 * 无障碍自动化永远自动包含、界面上不可移除的包名。
 *
 * 本应用自己必须在白名单里：用户若把它删掉，AI 就再也无法通过无障碍看到本应用的界面，
 * 连回来重新勾上的入口都会消失。因此原生侧把它写成自动项，前端**只从这一处取**，
 * 界面据此把对应条目渲染成不可移除（而不是在别处再硬编码一遍包名）。
 */
export const ALWAYS_ALLOWED_ACCESSIBILITY_PACKAGES: string[] = ['io.deepseekharness.mobile']

/**
 * 无障碍自动化状态；只返回是否已由用户开启、用户维护的目标包白名单与密码是否已设置。
 *
 * **密码本身永远不过这条线**：`passwordConfigured` 只是个布尔，界面上要展示的信息仅此而已。
 * 校验密码（含生物识别重置）是原生侧的事，前端既不保存密码、也不写日志。
 */
export interface AccessibilityAutomationState {
  enabled: boolean
  /** 是否限制为白名单内应用；默认开启，与无障碍服务是否开启独立。 */
  whitelistEnabled: boolean
  /** 有效白名单：已包含自动项（本应用）。 */
  allowedPackages: string[]
  /** 自动包含、界面上不可移除的包名（当前恒为 [ALWAYS_ALLOWED_ACCESSIBILITY_PACKAGES]）。 */
  alwaysAllowedPackages: string[]
  /** 是否已设置「白名单验证密码」；不返回任何密码信息。 */
  passwordConfigured: boolean
  /** 自动化总开关：关闭 / 运行中 / 已暂停。缺省按 `off`。 */
  automationRuntime: AccessibilityAutomationRuntime
  /** 系统侧无障碍服务状态：已连上 / 系统开着但服务实例不在 / 未开启。 */
  serviceStatus: AccessibilityServiceStatus
}

/**
 * 自动化总开关的三态；与原生 `AutomationControlPolicy` 的名字逐字一致。
 *
 * 它和 `enabled`（白名单生效与否）、`serviceStatus`（系统开关）是**三件不同的事**，界面必须分开显示。
 */
export type AccessibilityAutomationRuntime = 'off' | 'running' | 'paused'

/** 总开关的受控动作名；与原生 `AutomationControlPolicy.ACTION_*` 逐字一致，未知取值必须被原生拒收。 */
export type AccessibilityAutomationAction = 'start' | 'pause' | 'resume' | 'emergency_stop'

/** `AutomationControlPolicy.NAME_*` 的取值全集，供校验器与界面标签使用。 */
export const ACCESSIBILITY_AUTOMATION_RUNTIMES: AccessibilityAutomationRuntime[] = ['off', 'running', 'paused']

/** 总开关可下发的动作全集；界面上的按钮必须落在这里面。 */
export const ACCESSIBILITY_AUTOMATION_ACTIONS: AccessibilityAutomationAction[] = [
  'start', 'pause', 'resume', 'emergency_stop',
]

/** 系统侧无障碍服务的三态；与原生 `AccessibilityAutomationStore.serviceStatus` 逐字一致。 */
export type AccessibilityServiceStatus = 'connected' | 'enabled_disconnected' | 'off'

/** `serviceStatus` 的取值全集。 */
export const ACCESSIBILITY_SERVICE_STATUSES: AccessibilityServiceStatus[] = ['connected', 'enabled_disconnected', 'off']

/**
 * 一条自动化运行记录（**只在本次服务会话内**，服务被回收后从空开始）。
 *
 * `code` 是原生受控码（`AutomationGateCodes`），`message` 是它的中文说明；未登记的码 `message` 为 null，
 * 界面显示原始码——**不能**把说不清的码渲染成「已跳过」，那里既有成功也有失败。
 */
export interface AccessibilityAutomationRun {
  /** 相对开机时刻的毫秒数（`SystemClock.elapsedRealtime()`），只用于排序与「多久以前」。 */
  atMs: number
  ruleId: string
  action: string
  code: string
  /** 受控码的中文说明；未登记为 null。 */
  message: string | null
  ok: boolean
  /** 是否真的对界面做了动作；被闸门拦下时为 false。 */
  performed: boolean
  /** 是否走了降级路径（例如点击落到祖先节点）。 */
  degraded: boolean
}

/** 一条拦截原因：受控码 + 本会话内累计次数。 */
export interface AccessibilityAutomationBlocked {
  code: string
  count: number
  /** 受控码的中文说明；未登记为 null。 */
  message: string | null
}

/**
 * 运行记录的读取结果。
 *
 * `connected=false` 表示读的时候无障碍服务没连上（此刻列表必然为空，**不代表什么都没发生**）；
 * `dropped` 是本会话内因超出容量被丢弃的记录数。
 */
export interface AccessibilityAutomationRuns {
  /** 与每条记录的 atMs 使用同一开机时钟，旧宿主可省略。 */
  nowElapsedMs?: number
  connected: boolean
  limit: number
  dropped: number
  runs: AccessibilityAutomationRun[]
  blocked: AccessibilityAutomationBlocked[]
}

/**
 * 任务台账里一步的状态（与原生 `AutomationTaskStepStatus` 逐字一致）。
 *
 * `unknown` 是**结论**，不是「还不知道」：动作发出去了但没观察到预期变化、或者超时，
 * 都记 `unknown`，并且**永不自动重试**——对发送、提交这类动作，重发就是重复下单。
 */
export type AutomationTaskStepStatus = 'pending' | 'ok' | 'failed' | 'unknown' | 'skipped'

/**
 * 整个任务的状态。
 *
 * `blocked` 是「目标变了」：换了前台应用、或者界面在计划之后变了——必须重新读页面，
 * 再用 `resume` 带新指纹继续；直接重发这一步会打到别的界面上。
 */
export type AutomationTaskStatus = 'planned' | 'running' | 'done' | 'failed' | 'blocked' | 'cancelled'

/** 台账里的一步：只有标识、动作、状态、已试次数与受控码，**没有界面文字**。 */
export interface AutomationTaskStep {
  id: string
  action: string
  status: AutomationTaskStepStatus
  attempts: number
  code: string | null
}

/** 当前任务的只读快照。收口与未收口的步数由原生算好回传，界面不自己数。 */
export interface AutomationTask {
  taskId: string
  status: AutomationTaskStatus
  packageName: string
  nextStep: string | null
  settledSteps: number
  pendingSteps: number
  lastCode: string | null
  lastMessage: string | null
  steps: AutomationTaskStep[]
}

/**
 * 任务台账读数。
 *
 * [connected] 为假时 [task] 一定是 `null`；但反过来不成立——**连着却 `task === null`
 * 表示现在没有任务**。界面必须把这两种情况分开说：把「读不到」显示成「没有任务」，
 * 用户会以为刚才那串动作已经收口了。
 */
export interface AutomationTaskState {
  connected: boolean
  task: AutomationTask | null
}

/**
 * 一条自动化规则的界面读数。
 *
 * 只带界面需要判断的字段：**不带选择器正文**（文本、viewId 能反推界面内容，界面不需要就不搬），
 * `actionKind` 是动作类型（`click` / `swipe` / `key` / `launch` / `wait` 这些受控取值）。
 */
export interface AccessibilityAutomationRule {
  id: string
  enabled: boolean
  actionKind: string
  selectorCount: number
  maxActions: number
  actionCoolDownMs: number
}

/** 规则读取失败时的受控说明：数据不可用**且已被原生清掉**（不是「没有规则」）。 */
export interface AccessibilityAutomationRulesCorrupt {
  code: string
  message: string
}

/**
 * 某个包的规则读数。
 *
 * `allowed=false` 表示这个包不在白名单里：规则还在（能看到、能改），但**不会被执行**——
 * 界面必须把这件事说出来，不能显示成正常工作。
 */
export interface AccessibilityAutomationRules {
  packageName: string
  allowed: boolean
  corrupt: AccessibilityAutomationRulesCorrupt | null
  rules: AccessibilityAutomationRule[]
}

/** 自动化动作类型；与原生 `AutomationAction.TYPES` 逐字一致。 */
export type AccessibilityAutomationActionKind =
  | 'click' | 'clickCenter' | 'longClick' | 'back'
  | 'swipe' | 'key' | 'wait' | 'launch'

/** 动作类型全集；顺序即界面下拉的顺序。 */
export const ACCESSIBILITY_AUTOMATION_ACTION_KINDS: AccessibilityAutomationActionKind[] = [
  'click', 'clickCenter', 'longClick', 'back', 'swipe', 'key', 'wait', 'launch',
]

/** 滑动方向；与原生 `AutomationAction.DIRECTIONS` 一致。 */
export type AccessibilityAutomationSwipeDirection = 'up' | 'down' | 'left' | 'right'

/** 滑动方向全集；顺序即界面下拉的顺序。 */
export const ACCESSIBILITY_AUTOMATION_SWIPE_DIRECTIONS: AccessibilityAutomationSwipeDirection[] = [
  'up', 'down', 'left', 'right',
]

/** 计数器重置时机；与原生 `AutomationRule` 的 `activity` / `screen` 一致（默认 `activity`）。 */
export type AccessibilityAutomationResetOn = 'activity' | 'screen'

/** 重置时机全集；顺序即界面下拉的顺序。 */
export const ACCESSIBILITY_AUTOMATION_RESET_ON_VALUES: AccessibilityAutomationResetOn[] = ['activity', 'screen']

/**
 * `key` 动作允许的按键：键名 → 键值。
 *
 * 与原生 `AutomationKeyCodes.BY_NAME` 是**同一张表、同一顺序**：原生刻意不放开整段 `KeyEvent`
 * （里面含电源、恢复出厂这类按键），所以界面只能从这张表里选。界面用键名做下拉、发送数值 `keyCode`。
 * 顺序由 `scripts/native-bridge-parity.test.mjs` 与 Kotlin 那张表逐项比对守着，改一处就得改两处。
 */
export const AUTOMATION_KEY_CODES: ReadonlyArray<readonly [string, number]> = [
  ['BACK', 4],
  ['DPAD_UP', 19],
  ['DPAD_DOWN', 20],
  ['DPAD_LEFT', 21],
  ['DPAD_RIGHT', 22],
  ['DPAD_CENTER', 23],
  ['TAB', 61],
  ['SPACE', 62],
  ['ENTER', 66],
  ['DEL', 67],
  ['ESC', 111],
]

/**
 * 规则与存储的上限；**数值与原生 `AutomationRuleLimits` 同源**。
 *
 * 前端只用它做一次本地预检（输入框的 min/max、选择器条数），判定权始终在原生：
 * 这里另立一套阈值，只会让「界面允许、写盘被拒」这种事发生在用户眼皮底下。
 */
export const AUTOMATION_RULE_LIMITS = {
  maxRulesPerPackage: 40,
  maxPackageJsonBytes: 64 * 1024,
  maxTotalJsonBytes: 256 * 1024,
  maxSelectors: 16,
  maxStringChars: 200,
  matchDelayMs: { min: 0, max: 5000 },
  maxActions: { min: 1, max: 99 },
  actionCoolDownMs: { min: 0, max: 600000 },
  swipeDurationMs: { min: 100, max: 2000 },
  waitDelayMs: { min: 1, max: 10000 },
} as const

/**
 * 一个选择器；多个选择器之间是 AND。
 *
 * 字段都可选，但**整项至少要有一个非空条件**，否则原生拒收。三个布尔字段表达的是
 * 「不填即不限制」，而不是 `false`：`clickable: false` 是「只匹配不可点击的节点」这个
 * 真实约束，与「不关心是否可点击」不是一回事，因此界面给的是「不限 / 是 / 否」三态。
 */
export interface AccessibilityAutomationSelectorInput {
  text?: string
  textContains?: string
  textStartsWith?: string
  textEndsWith?: string
  /** `包名:id/名称` 或短写 `:id/名称`。 */
  id?: string
  desc?: string
  descContains?: string
  className?: string
  clickable?: boolean
  enabled?: boolean
  editable?: boolean
  minWidth?: number
  minHeight?: number
}

/**
 * 动作；字段随 [type] 收窄。
 *
 * `swipe` 认 `durationMs` + `direction`，`key` 认 `keyCode`，`wait` 认 `delayMs`，
 * `launch` 认 `component` / `uri`（至少一个），其余类型只认 `type`。原生对「这个类型里出现了
 * 不该有的字段」是**整体拒绝**，所以这里也不留多余字段。
 */
export interface AccessibilityAutomationActionInput {
  type: AccessibilityAutomationActionKind
  durationMs?: number
  direction?: AccessibilityAutomationSwipeDirection
  keyCode?: number
  delayMs?: number
  /** `包名/类名`。 */
  component?: string
  /** 只允许 `http://`、`https://`、`market://` 开头。 */
  uri?: string
}

/**
 * 一条规则的完整内容（写盘用）。
 *
 * 与界面读数分开：读数是给界面判断用的（不带选择器正文），这里是**整条替换**的内容。
 * 字段名与原生 `AutomationRule.fromJson` 一一对应——它遇到未知字段是整体拒绝，
 * 所以多写一个它不认识的名字不是「被忽略」，而是「整条写不进去」。
 *
 * 注意 `update` 也是整条替换：没给全的字段**不会**保持原样，而是按原生默认值写下去。
 * 界面因此必须先把整条填完整，再提交。
 */
export interface AccessibilityAutomationRuleInput {
  /** `^[A-Za-z0-9._-]{1,64}$`；编辑时界面里只读（改 id 等于换一条规则）。 */
  id: string
  /** 必须与请求里的 `packageName` 一致，否则原生拒收。 */
  packageName: string
  enabled: boolean
  /** Activity 白名单正则；空数组表示不限制。 */
  allowActivities: string[]
  /** Activity 黑名单正则；空数组表示不限制。 */
  denyActivities: string[]
  matchDelayMs: number
  maxActions: number
  actionCoolDownMs: number
  resetOn: AccessibilityAutomationResetOn
  /** 1..[AUTOMATION_RULE_LIMITS.maxSelectors] 项，每项至少一个条件。 */
  selectors: AccessibilityAutomationSelectorInput[]
  action: AccessibilityAutomationActionInput
}

/** 规则的写入方式：`create` 要求 id 不存在，`update` 要求 id 已存在；不做隐式搬迁。 */
export type AccessibilityAutomationRuleWriteMode = 'create' | 'update'

/** 试运行只接受手填的单个节点；所属包固定，不能指定设备、窗口或执行选项。 */
export interface AutomationMatchSample {
  activityName?: string
  text?: string
  viewId?: string
  desc?: string
  className?: string
  clickable: boolean
  enabled: boolean
  editable: boolean
  width: number
  height: number
}

export interface AutomationMatchRequest {
  packageName: string
  rule: AccessibilityAutomationRuleInput
  sample: AutomationMatchSample
}

export const AUTOMATION_MATCH_LIMITS = {
  maxPatternsPerList: 16,
  size: { min: 0, max: 16384 },
} as const

/** 只允许展示这组判定码，不接收匹配器的原因原文、动作参数、坐标或异常。 */
export const AUTOMATION_MATCH_CODES = [
  'MATCHED', 'CLICK_CENTER_FALLBACK', 'RULE_DISABLED', 'ACTIVITY_UNKNOWN',
  'ACTIVITY_NOT_ALLOWED', 'ACTIVITY_EXCLUDED', 'MATCH_DELAY_PENDING', 'NODE_NOT_FOUND',
  'UNSUPPORTED_PATTERN', 'INVALID_INPUT', 'UNAVAILABLE',
] as const

export interface AutomationMatchResult {
  code: typeof AUTOMATION_MATCH_CODES[number]
}

/**
 * 一条规则的**全文**（选择器与动作参数），给编辑表单预填。
 *
 * 为什么不能拿列表摘要凑：写入侧的 `update` 是**整条替换**，而列表刻意只带摘要
 * （选择器里的文本、viewId 能反推界面内容）。表单预填不出原来的选择器，用户点一次
 * 「保存」就等于把它们整片抹掉——所以编辑必须先读全文，读不到就不许预填。
 */
export interface AccessibilityAutomationRuleDetail {
  packageName: string
  ruleId: string
  /** 该应用当前是否在无障碍自动化白名单内：`false` 时能看能改，但规则不会被任何事件用到。 */
  allowed: boolean
  rule: AccessibilityAutomationRuleInput
}

/**
 * 一个应用的自动化参数（按应用暂停开关 + 新建规则的默认值）。
 *
 * 与规则正文分开存：这些是「这个应用的行为边界」，改它们不该动任何一条规则的字节。
 * 三个 `default*` **只用于新建规则表单的预填**，落地后每条规则仍自带自己的数字；
 * `paused` 才是运行时开关，且只挡规则求值——设备桥的单次动作不受它影响。
 */
export interface AccessibilityAutomationAppConfig {
  /** 为真时这个应用的事件不再进入规则求值（界面仍可读可改）。 */
  paused: boolean
  /** 新建规则表单的预填值；范围同 [AUTOMATION_RULE_LIMITS.maxActions]。 */
  defaultMaxActions: number
  /** 新建规则表单的预填值；范围同 [AUTOMATION_RULE_LIMITS.actionCoolDownMs]。 */
  defaultActionCoolDownMs: number
  /** 新建规则表单的预填值；范围同 [AUTOMATION_RULE_LIMITS.matchDelayMs]。 */
  defaultMatchDelayMs: number
}

/**
 * 某个应用的参数读数。
 *
 * `corrupt` 非空表示盘上这份参数已经读不出来：此时原生把 `config.paused` 按 `true` 返回
 * （fail closed，读不出来就当已暂停），并且**不会**自动删掉坏数据。界面必须把这件事说出来，
 * 而不是安静地显示一份默认值——用户点一次保存就是用默认值覆盖掉坏数据，那是他要知道的决定。
 */
export interface AccessibilityAutomationAppConfigDetail {
  packageName: string
  /** `false` 表示该应用不在白名单内：能看能改，但规则本来就不会被任何事件用到。 */
  allowed: boolean
  corrupt: AccessibilityAutomationConfigCorrupt | null
  config: AccessibilityAutomationAppConfig
}

/** 参数读数损坏时带的受控码与文案（不做成 `Error`：这是一份读数，界面要连读数一起显示）。 */
export interface AccessibilityAutomationConfigCorrupt {
  code: string
  message: string
}

/**
 * 目标应用副屏的取帧档位。
 *
 * 这 10 个值**不是显示器刷新率档位**：它们决定预览多久从虚拟屏取一帧
 * （档位越高取帧越密、越耗电）。原生侧实测本机虚拟屏只有 60.0 一档，
 * 请求更高的值很可能被系统忽略，所以界面把「虚拟屏实际刷新率」单独读数展示，
 * **不拿这里的档位冒充刷新率**。
 */
export type VirtualScreenPreviewMode =
  | 'limited' | '15fps' | '30fps' | '60fps' | '90fps'
  | '120fps' | '144fps' | '165fps' | '185fps' | '240fps'

/** 允许的取帧档位全集；顺序即界面顺序，取值与原生 `VirtualScreenPolicy` 的档位表逐字一致。 */
export const VIRTUAL_SCREEN_PREVIEW_MODES: VirtualScreenPreviewMode[] = [
  'limited', '15fps', '30fps', '60fps', '90fps', '120fps', '144fps', '165fps', '185fps', '240fps',
]

/** 自动跟随：不跟随 / 拉回目标应用 / 提升副屏前台应用。 */
export type VirtualScreenAutoFollow = 'off' | 'pull_back' | 'promote'
export const VIRTUAL_SCREEN_AUTO_FOLLOW_VALUES: VirtualScreenAutoFollow[] = ['off', 'pull_back', 'promote']

/** 副屏方向。 */
export type VirtualScreenOrientation = 'auto' | 'portrait' | 'landscape'
export const VIRTUAL_SCREEN_ORIENTATION_VALUES: VirtualScreenOrientation[] = ['auto', 'portrait', 'landscape']

/**
 * 手填规格的边界，与原生 `VirtualScreenSizing` 的 MIN_EDGE / MAX_EDGE / MIN_DPI / MAX_DPI 一致。
 *
 * 两边都夹取（原生用 `coerceIn` 不抛异常）：界面先夹一次让用户看见结果，原生再夹一次兜底，
 * 谁都不会把一个越界的数字送进虚拟屏。
 */
export const VIRTUAL_SCREEN_MIN_EDGE = 200
export const VIRTUAL_SCREEN_MAX_EDGE = 4096
export const VIRTUAL_SCREEN_MIN_DPI = 120
export const VIRTUAL_SCREEN_MAX_DPI = 640

/** 副屏设置的全量快照；`adaptive` 为真时宽高与 DPI 由原生按屏幕与方向计算。 */
export interface VirtualScreenSettings {
  previewMode: VirtualScreenPreviewMode
  autoFollow: VirtualScreenAutoFollow
  orientation: VirtualScreenOrientation
  adaptive: boolean
  widthPx: number
  heightPx: number
  densityDpi: number
  /**
   * 悬浮小窗的宽度（整数像素）。**0 表示没有自定义过**，跟随屏幕默认最大
   * （94% 宽、84% 高，等比）。
   *
   * 按可选处理：旧版原生桥不发这个字段，缺失与 0 同义，界面读它时一律写成
   * `overlayWidthPx ?? 0`——这样既有夹具与旧壳都不用跟着改。
   * 只给宽度一个维度：高度由原生按副屏画面比例等比算出，界面不提供独立的高度输入。
   */
  overlayWidthPx?: number
}

/** 设置更新的局部载荷：只带要改的字段，其余保持原生侧现值。 */
export interface VirtualScreenSettingsUpdate {
  previewMode?: VirtualScreenPreviewMode
  autoFollow?: VirtualScreenAutoFollow
  orientation?: VirtualScreenOrientation
  adaptive?: boolean
  widthPx?: number
  heightPx?: number
  densityDpi?: number
  /**
   * 悬浮小窗宽度（整数像素）：**0 与负数表示清掉自定义宽度**（回到跟随屏幕最大），
   * 正数由原生夹到 120..4096 再按屏幕夹取，前端不设上限。
   */
  overlayWidthPx?: number
}

/** 启动副屏的入参；`packageName` 是唯一必填项，其余缺省时由原生按已存设置补齐。 */
export interface VirtualScreenStartRequest {
  packageName: string
  adaptive?: boolean
  orientation?: VirtualScreenOrientation
  widthPx?: number
  heightPx?: number
  densityDpi?: number
  /** 启动时一并写回偏好：用户改完档位直接点启动，重进页面不该回到旧值。 */
  previewMode?: VirtualScreenPreviewMode
  autoFollow?: VirtualScreenAutoFollow
}

/**
 * 副屏运行状态。
 *
 * 「读不到」在这个结构里有明确的表示法，界面必须照它显示而不是显示 0：
 * `sessionId` / `targetPackage` 取不到时是空串，`displayId` 未就绪时是 -1，
 * `frameFps` / `displayRefreshRate` 未采样时是 0。
 * `virtualForegroundPackage` / `virtualForegroundActivity` 取不到时同样是空串——
 * 原生侧明确**不用主屏前台顶替**，界面也不许拿别的字段补位。
 */
export interface VirtualScreenState {
  active: boolean
  sessionId: string
  displayId: number
  previewMode: VirtualScreenPreviewMode
  autoFollow: VirtualScreenAutoFollow
  orientation: VirtualScreenOrientation
  adaptive: boolean
  widthPx: number
  heightPx: number
  densityDpi: number
  targetPackage: string
  frameFps: number
  displayRefreshRate: number
  /** 最近一帧采集时刻（elapsedRealtime 毫秒）；0 表示本次会话尚未采到画面。 */
  frameAtElapsedMs: number
  /**
   * 目标帧率：预览档位的采集间隔与面板刷新率里较小的那个。
   * 两个都读不到时是 0——那是「读不到」，不是「目标是 0 帧」。
   */
  targetFps: number
  /**
   * 画面年龄（毫秒）：读状态的这一刻距最近一帧多久。
   * 还没有帧或时钟回退时是 0；副屏静止时它会一直变大，那是正常的（静止页面本来就不再出新帧）。
   */
  frameAgeMs: number
  /** 输入后首帧间隔估计（毫秒）：最近一次「注入有落地事件 → 收到下一帧」；不证明应用已处理输入。 */
  inputFrameDelayLastMs: number
  /** 同一批样本的平均；没有样本时是 0。 */
  inputFrameDelayAverageMs: number
  /** 已记录的输入后首帧间隔样本数；0 表示本次会话还没测到过，界面必须说「尚未测到」而不是「0 毫秒」。 */
  inputFrameDelaySamples: number
  virtualForegroundPackage: string
  virtualForegroundActivity: string
}

/** 档位的中文标签：`limited` 是「省电」，其余照写 FPS 值（`15fps` → `15 FPS`）。 */
export function virtualScreenPreviewModeLabel(mode: VirtualScreenPreviewMode): string {
  return mode === 'limited' ? '省电' : `${Number.parseInt(mode, 10)} FPS`
}

/**
 * 把原生侧的档位写法归一化成档位值。
 *
 * 原生**写**状态时用的是标签形式（`limited-fps` / `realtime-60fps`），而设置接口收发的是
 * 裸档位（`limited` / `60fps`）：两种都认，认不出返回 null，由调用方决定是拒绝还是回落。
 */
export function normalizeVirtualScreenPreviewMode(value: string): VirtualScreenPreviewMode | null {
  const bare = value === 'limited-fps'
    ? 'limited'
    : value.startsWith('realtime-') ? value.slice('realtime-'.length) : value
  return VIRTUAL_SCREEN_PREVIEW_MODES.includes(bare as VirtualScreenPreviewMode)
    ? bare as VirtualScreenPreviewMode
    : null
}

function clampVirtualScreenNumber(value: number, minimum: number, maximum: number): number {
  // 非有限值（NaN / Infinity）取最小值：宁可显示边界值，也不要放一个「看起来能过」的 NaN 过桥。
  if (!Number.isFinite(value)) return minimum
  return Math.min(maximum, Math.max(minimum, Math.round(value)))
}

/**
 * 把一份手填规格夹取到允许区间内，越界就地取边界值。
 *
 * 与原生 `VirtualScreenSizing.normalize` 同一口径（夹取、不抛异常）：界面据此让用户
 * **立刻看见**被夹到哪个值，而不是等他点了启动才在原生侧失败。
 */
export function clampVirtualScreenSpec(widthPx: number, heightPx: number, densityDpi: number): {
  widthPx: number; heightPx: number; densityDpi: number
} {
  return {
    widthPx: clampVirtualScreenNumber(widthPx, VIRTUAL_SCREEN_MIN_EDGE, VIRTUAL_SCREEN_MAX_EDGE),
    heightPx: clampVirtualScreenNumber(heightPx, VIRTUAL_SCREEN_MIN_EDGE, VIRTUAL_SCREEN_MAX_EDGE),
    densityDpi: clampVirtualScreenNumber(densityDpi, VIRTUAL_SCREEN_MIN_DPI, VIRTUAL_SCREEN_MAX_DPI),
  }
}

/** 投递区固定根目录。只允许 inbox / outbox，不能把任意宿主路径交给文件浏览器。 */
export type MailboxRoot = 'inbox' | 'outbox'

/** 投递区当前目录中的一项；符号链接和特殊文件不会出现在此列表中。 */
interface MailboxDirectoryEntry {
  name: string
  kind: 'file' | 'directory'
  bytes: number
}

/** 投递区目录浏览快照；[path] 为空表示当前位于所选根目录。 */
export interface MailboxDirectoryState {
  root: MailboxRoot
  path?: string
  entries: MailboxDirectoryEntry[]
  /** 条目超过上限时只返回排序后的前一部分，界面应提示用户继续缩小目录范围。 */
  truncated: boolean
}

/**
 * 共享目录（`/mnt/user/<序号>`）当前目录中的一项。
 *
 * 与投递区条目**共用同一个线形状**（原生侧两处用的是同一个 `MailboxDirectoryEntry.toJs`）：
 * 字段逐字为 `name` / `kind` / `bytes`，没有 `type`。共享目录里的符号链接、硬链接与特殊文件
 * 不会被列出。
 */
type StorageDirectoryEntry = MailboxDirectoryEntry

/**
 * 共享目录浏览快照；与 [MailboxDirectoryState] 只差根字段（`root` → `guestPath`）。
 *
 * - `guestPath` 严格形如 `/mnt/user/<序号>`，序号从 1 起，取自 [StorageDirsState] 条目里的
 *   同名字段。序号是**持久化槽位**（删除别的条目不会重排），因此界面可以把它当稳定标识用。
 * - `path` 为 `undefined` 表示当前就位于该目录根；否则是规范化后的相对子目录
 *   （语义与 [MailboxDirectoryState] 的 `path` 完全一致，原生回传根目录时给的是 `null`）。
 * - `entries` 单次最多 256 条（与投递区同一个上限）。超出上限时只返回一部分且
 *   `truncated` 为 true，界面应提示用户继续缩小目录范围，而不是把它当成目录的全部内容。
 */
export interface StorageDirectoryState {
  guestPath: string
  path?: string
  entries: StorageDirectoryEntry[]
  /** 条目超过上限时只返回一部分，界面应提示用户继续缩小目录范围。 */
  truncated: boolean
}

/**
 * 存储访问状态（原生 `getStorageAccessState` 的载荷）。
 *
 * 对应 `docs/measurements/真机缺陷与改进清单.md` §5.1 的权限分级：
 * `mediaGranted` 是 T1（媒体只读），`allFilesGranted` 是 T2（所有文件访问，投递区的前提）。
 * `allFilesSupported` 为 false 表示系统版本低于 Android 11，界面应隐藏该入口。
 */
export interface StorageAccessState {
  mediaGranted: boolean
  allFilesGranted: boolean
  allFilesSupported: boolean
  sdkInt: number
}

/**
 * 目录白名单的固定上限。
 *
 * 与原生侧 `RuntimeStorageDirsLimits.MAX_DIRECTORIES` 必须是同一个数：界面用它做禁用条件，
 * 不一致会出现「按钮还能点、原生直接拒绝」的矛盾状态。
 */
export const MAX_STORAGE_DIRECTORIES = 8

/**
 * 单条白名单目录的可用性（与原生 `StorageDirAvailability` 一一对应）。
 *
 * - `available`：T2，目录存在且可读，会出现在访客内的 `/mnt/user/<序号>`；
 * - `unavailable`：已被删除/改名/不可读，或不再满足规则 —— **只影响这一条**，其余条目照常；
 * - `needsPermission`：尚未授予「所有文件访问」（此时不判断目录是否存在，避免误导）；
 * - `unsupported`：系统不存在这一档（Android 11 以下），条目只保留不生效。
 */
export type StorageDirAvailability = 'available' | 'unavailable' | 'needsPermission' | 'unsupported'

/**
 * 白名单里的一条目录。
 *
 * `path` 是**用户自己通过 SAF 点选过的**宿主路径（`/storage/emulated/0/...`），与投递区的
 * `inboxPath` 同类，属于用户可见信息；原生侧不会回传应用私有路径或 rootfs 路径。
 */
export interface StorageDirEntry {
  /**
   * 序号（1 起）。访客内挂载点为 `/mnt/user/<index>`。
   *
   * 序号来自**持久化槽位**：某条目录失效或被删除时只留下空洞，不会让别的条目换挂载点。
   */
  index: number
  /** 宿主侧的真实路径（已解析符号链接，不是 `/sdcard`）。 */
  path: string
  /** 展示名（目录的最后一级名字）。 */
  displayName: string
  /** 访客内固定挂载点：`/mnt/user/<index>`。 */
  guestPath: string
  availability: StorageDirAvailability
  /** 与 [availability] 对应的权限档（T2 / T0）。 */
  level: 'T2' | 'T0'
  /** 是否可用；等价于 `availability === 'available'`，供按钮/文案直接使用。 */
  available: boolean
  /** 不可用时的受控错误码（如 `STORAGE_DIR_NOT_A_DIRECTORY`）；可用时不存在。 */
  reasonCode?: string
}

/**
 * ≤8 目录白名单状态。
 *
 * 这是访客内可见目录的**唯一来源**：旧的 `/sdcard` 整体绑定已被它取代
 * （`docs/design/存储权限与导入落点.md` §3.1），因此 `entries` 为空时访客里就没有任何用户目录。
 */
export interface StorageDirsState {
  entries: StorageDirEntry[]
  /** 上限（固定 8）；与 [MAX_STORAGE_DIRECTORIES] 一致。 */
  maxDirectories: number
  /** 条数；等价于 `entries.length`。 */
  count: number
  /** 系统是否存在「所有文件访问」这一档。 */
  supported: boolean
  /** 是否已授予「所有文件访问」（T2）。 */
  granted: boolean
  /** 整档口径：`supported && granted` 为 T2，否则 T0。 */
  level: 'T2' | 'T0'
  /** 是否至少有一条目录会真的出现在访客里。 */
  active: boolean
}

/** 权限申请结果；被拒绝时如实返回 false，不承诺一定能授权成功。 */
export interface MediaPermissionResult {
  granted: boolean
}

/** 「所有文件访问」设置路径的跳转结果；supported 为 false 表示系统不存在这一档。 */
export interface AllFilesAccessResult {
  supported: boolean
  granted: boolean
}

/** 「安装未知应用」权限的本地状态；读取不联网，也不会打开系统设置。 */
export interface AppUpdateInstallPermission {
  granted: boolean
}

/** 一次导入的结果；只有计数、字节数、文件名与落点，不含内容。 */
export interface MailboxImportResult {
  entryCount: number
  fileCount: number
  directoryCount: number
  symlinkCount: number
  hardlinkCount: number
  bytes: number
  tarName: string
  tarBytes: number
  /** 是否用 manifest 逐条校验过；没有 manifest 时为 false。 */
  verified: boolean
  /** 用的 manifest 文件名；没有时为 undefined。 */
  manifestName?: string
  /** inbox 里被忽略的散文件数（它们不会被写进工作区）。 */
  ignoredFiles: number
  target: string
}

/** 一次导出的结果。 */
export interface MailboxExportResult {
  entryCount: number
  bytes: number
  tarName: string
  tarBytes: number
  tarSha256: string
  manifestName: string
  /** 导出起点相对工作区的路径；整个工作区时为 undefined。 */
  subdirectory?: string
  /** 用户选择的相对父目录；省略表示所选根目录。 */
  destinationDirectory?: string
  /** 新桥返回的导出子目录名。旧桥直接把产物写到父目录。 */
  exportDirectoryName?: string
  /** 因目标越出导出起点而被跳过的符号链接数。 */
  skippedLinks: number
  /** 因类型无法表达（FIFO / 设备节点）而被跳过的条目数。 */
  skippedSpecial: number
}

/**
 * 诊断日志状态。
 *
 * 只包含开关、保留天数、计数与时间戳：**不含任何日志内容**，
 * 日志正文由 [readDiagnosticLog] 单独读取（应用内查看），或经系统分享面板导出。
 */
export interface DiagnosticLogState {
  enabled: boolean
  retentionDays: number
  /** 导出时是否附带经过凭据脱敏处理的 Harness 运行日志尾部；默认开启。 */
  includeHarnessLog: boolean
  /** 当前是否有非空的 Harness 运行日志尾部可参与导出。 */
  harnessLogAvailable?: boolean
  /** 当前是否有非空的前端/WebView/会话异常记录可查看或导出。 */
  incidentLogAvailable?: boolean
  fileCount: number
  totalBytes: number
  /** 最近一条记录的时间；从未记录时为 0。 */
  lastEntryAtMillis: number
}

/** 前端壳层向原生上报的结构化脱敏异常载荷。 */
export interface ClientDiagnosticInput {
  event: 'UI_ERROR' | 'WEBVIEW_ERROR' | 'SESSION_ERROR'
  level: 'INFO' | 'WARN' | 'ERROR'
  source: 'shell' | 'bridge' | 'webview' | 'session' | 'native'
  code: string
  component?: string
  action?: string
  reason?: string
  status?: number
  elapsedMs?: number
  detail?: string
}

/** 导出结果：在状态之外附带导出文件名与字节数。 */
export interface DiagnosticLogExport extends DiagnosticLogState {
  fileName: string
  exportedBytes: number
}

/**
 * Harness 访客进程输出的尾部快照（stdout 与 stderr 已合并）。
 *
 * 与诊断日志相反，这段文本**可能包含会话内容**（工具参数、报错栈、代码片段等）：
 * 它只在设备上的界面里展示；开启诊断导出附加项后，会先经过原生脱敏再随诊断日志导出。
 */
export interface HarnessLog {
  /** 当前是否有可读的进程输出；false 时 text 恒为空串。 */
  available: boolean
  /** 输出尾部；原生侧按字节上限截断，且落在 UTF-8 字符边界上。 */
  text: string
  /** 原生侧实际应用的窗口字节数（受控档位，见 [HARNESS_LOG_WINDOW_OPTIONS]）。 */
  maxBytes: number
}

/**
 * 应用内查看诊断日志的结果。
 *
 * [text] 是受控字段组成的尾部窗口（见 `docs/design/诊断日志.md`：只有事件名、级别、
 * 状态码与计数，不含 URL、凭据、终端内容或用户数据），因此它读进 WebView
 * 不构成新的泄露面；[truncated] 表示前面还有被裁掉的内容。
 */
export interface DiagnosticLogText {
  text: string
  /** 原生侧实际应用的窗口字节数。 */
  maxBytes: number
  /** 整个诊断目录的字节数，用于说明「显示的是最近一部分」。 */
  totalBytes: number
  truncated: boolean
}

/** 保留天数范围；原生侧同样会夹取，前端只做先期校验。 */
export const DIAGNOSTIC_RETENTION_MIN = 1
export const DIAGNOSTIC_RETENTION_MAX = 30
export const DIAGNOSTIC_RETENTION_DEFAULT = 3

/**
 * 界面接受的运行日志字符数上限。
 *
 * 原生侧已按窗口字节数（UTF-8 边界）截断后回传；这里是前端校验的兜底：
 * 留出多字节字符与换行差异的余量，异常载荷不允许把界面撑爆。
 */
export const HARNESS_LOG_MAX_CHARS = 32 * 1024

/**
 * 运行日志可选窗口（字节）。
 *
 * 8 KB 只够一段异常栈；插件安装失败、反复重试的场景需要往上翻，因此提供三档。
 * 原生侧的缓冲区按最大档分配，请求更小的档位只是截取尾部。
 */
export const HARNESS_LOG_WINDOW_OPTIONS = [8 * 1024, 64 * 1024, 256 * 1024] as const

/** 界面接受的诊断日志字符数上限；与 [HARNESS_LOG_MAX_CHARS] 同理，按最大窗口留余量。 */
export const DIAGNOSTIC_LOG_MAX_CHARS = 512 * 1024

/** 诊断日志应用内查看的可选窗口（字节）。 */
export const DIAGNOSTIC_LOG_WINDOW_OPTIONS = [64 * 1024, 256 * 1024] as const

export interface TerminalChunk {
  sessionId: string
  dataBase64: string
}

export interface TerminalExit {
  sessionId: string
  exitCode: number
}

export interface DeviceCommandResult {
  ok: boolean
  exitCode: number
  text: string
  truncated: boolean
  errorCode?: string
}

export interface ListenerHandle {
  remove: () => Promise<void>
}

/**
 * 应用主题模式。刻意在平台层**自带一份**而不是从 `src/theme.ts` 导入：
 * 平台层是桥的契约，不该依赖界面模块（否则主题模块一改就可能连带改动桥的契约）。
 * 两边的取值必须保持一致，`src/theme.ts` 的 `ThemeMode` 与它是同一组字符串。
 */
export type AppThemeMode = 'system' | 'light' | 'dark'

/** 同步给 DSH 页面（访客 WebView）的受控主题：只有固定字段，没有 CSS / JS / URL。 */
export type { SyncedTheme } from '../adaptiveAccent'
export type { HarnessBackgroundRef, HarnessBackgroundState } from '../backgroundRef'
import type { SyncedTheme } from '../adaptiveAccent'
import type { HarnessBackgroundRef, HarnessBackgroundState } from '../backgroundRef'

export interface RuntimeWorkspaceFileList {
  files: string[]
  truncated: boolean
}

/**
 * 原生侧记录的应用语言。
 *
 * `configured` 是**用户是否真的选过**：没有它就无法区分「用户选了简体中文」与
 * 「用户还没选、原生回落成简体中文」，首次启动的语言引导会因此永久消失。
 */
export interface AppLanguageState {
  language: Language
  configured: boolean
  /** 仅在用户明确同意且完成原生引导后，由内部兼容管理页返回。 */
  nativeTermsVersion?: number
}

export type AppOrientationMode = 'system' | 'portrait' | 'landscape'

export type ManagedFileRoot =
  | { place: 'workspace' | 'dsh' | 'usr' | 'etc' | 'inbox' | 'outbox' | 'sdcard' }
  | { place: 'shared'; guestPath: string }

export interface ManagedDirectory {
  path?: string
  entries: Array<{ name: string; kind: 'file' | 'directory' | 'symlink'; bytes: number }>
  truncated: boolean
  nextCursor?: string
}

export interface ManagedTextFile {
  text: string
  revision: string
}

export interface MailboxSessionFiles {
  references: Array<{ root: MailboxRoot; path: string }>
  truncated: boolean
}
export type ManagedFileMutation = 'file' | 'folder' | 'delete' | 'move' | 'copy'

export interface RuntimeBridge {
  listManagedFiles: (root: ManagedFileRoot, path?: string, cursor?: string) => Promise<ManagedDirectory>
  readManagedTextFile: (root: ManagedFileRoot, path: string) => Promise<ManagedTextFile>
  writeManagedTextFile: (root: ManagedFileRoot, path: string, text: string, revision: string) => Promise<void>
  replaceManagedFile: (root: ManagedFileRoot, path: string) => Promise<void>
  listMailboxSessionFiles: (sessionId: string) => Promise<MailboxSessionFiles>
  mutateManagedFiles: (root: ManagedFileRoot, action: ManagedFileMutation, path: string, target?: string) => Promise<void>
  uploadManagedFile: (root: ManagedFileRoot, path?: string) => Promise<void>
  managedFileAction: (root: ManagedFileRoot, action: 'open' | 'share', path: string | string[]) => Promise<void>
  /** 应用窗口方向，独立于目标应用副屏的方向与尺寸。 */
  getAppOrientation: () => Promise<AppOrientationMode>
  setAppOrientation: (mode: AppOrientationMode) => Promise<AppOrientationMode>
  getNavigationBarHidden: () => Promise<boolean>
  setNavigationBarHidden: (hidden: boolean) => Promise<boolean>
  listHarnessReleases: () => Promise<HarnessReleaseList>
  manageHarnessVersions: (operation: HarnessVersionOperation, version?: string) => Promise<HarnessVersionsState>
  /** Harness 包安装的阶段进度；只有安装会上报，其它操作没有事件。 */
  addHarnessProgressListener: (listener: (event: HarnessProgress) => void) => Promise<ListenerHandle>
  managePlugins: (request: PluginRequest) => Promise<PluginCatalog>
  /** 保存应用语言，仅接受 [LANGUAGES] 里的取值。 */
  setAppLanguage: (language: Language) => Promise<void>
  /**
   * 读回原生保存的应用语言。
   *
   * 语言的**真值是原生偏好**，Web 侧 localStorage 只是缓存：清数据、换 WebView 进程、
   * 存储被限制时 localStorage 会读不到，而原生那边其实已经选过。
   */
  getAppLanguage: () => Promise<AppLanguageState>
  /**
   * 把应用主题模式同步给原生（登记册 5.4）。
   *
   * **为什么需要这条**：主题选择是 Web 侧的偏好，但**状态栏属于窗口，Web 改不了**——
   * `meta[name=theme-color]` 只有 Chrome for Android 认，Android WebView 不认。
   * 只传模式、不传「深/浅」：原生在 `system` 模式下要自己按 `uiMode` 现算，
   * 传结论会把某一刻的取值固化成用户的显式选择，之后系统再切就不跟随了。
   */
  setAppTheme: (mode: AppThemeMode) => Promise<void>
  /**
   * 把外壳主题同步给 DSH 页面（登记册 5.5）。
   *
   * **为什么是显式按钮**：外壳与 DSH 是两个独立 WebView，localStorage 不共享。用户可能
   * 只想调外壳外观，所以同步必须由用户主动触发，并且只传固定字段的颜色与明暗模式。
   */
  applyHarnessTheme: (theme: SyncedTheme) => Promise<void>
  /** 清除已同步的主题，DSH 页面回到它自己的默认外观。 */
  clearHarnessTheme: () => Promise<void>
  /**
   * 第二阶段：让用户挑一个背景文件，原生只记地址（`content://` + 持久读授权）。
   *
   * 不复制文件，所以视频没有大小上限；访客页面从 `/__shell/background` 同源取，
   * 由原生按需从同一个地址流式转发。
   */
  pickHarnessBackground: () => Promise<HarnessBackgroundRef>
  clearHarnessBackground: () => Promise<void>
  /**
   * 落盘「连背景一起同步」开关。
   *
   * 这个开关必须活在原生侧：外壳刷新、进程重启之后还要能读回上次的选择；
   * 只写页面的内存状态，重启就会自己弹回未勾，看起来像背景被丢了。
   */
  setHarnessSyncBackground: (enabled: boolean) => Promise<void>
  /**
   * 读回同步状态（开关、上次同步时间、已选背景）。
   *
   * 外壳启动时用它恢复界面：勾选框、已选文件提示都从这一个返回值来。
   */
  harnessThemeState: () => Promise<HarnessBackgroundState>
  getState: () => Promise<RuntimeState>
  getSettings: () => Promise<RuntimeSettings>
  saveSettings: (settings: RuntimeSettingsUpdate) => Promise<RuntimeSettingsSaveResult>
  /**
   * 安装（或更新到）[source] 指定的运行时镜像；省略 `source` 表示用内置/已下载的镜像。
   *
   * 原生侧在动手之前会先做一次**更新前自动快照**，结论放在返回值的 `autoSnapshot` 里：
   * `skipped`（没有可备份的会话数据，例如首次安装）与 `failed` 都要让用户看见，但不必阻断安装。
   * 相关错误码：`RUNTIME_SNAPSHOT_EMPTY`（没有可备份数据）、`RUNTIME_SNAPSHOT_ID_INVALID`、
   * `RUNTIME_SNAPSHOT_NOT_FOUND`、`RUNTIME_SNAPSHOT_TOO_LARGE`、`RUNTIME_SNAPSHOT_FAILED`。
   * 快照本身的成败不影响安装结果，界面按 `phase`/`errorCode` 判断安装是否失败。
   */
  install: (source?: RuntimeSource) => Promise<RuntimeInstallResult>
  /** 用当前已下载的运行时重铺系统目录，保留用户数据。 */
  repairRuntime: () => Promise<RuntimeInstallResult>
  startHarness: () => Promise<RuntimeState>
  openHarness: (sessionId?: string) => Promise<void>
  /**
   * 仅用于兼容性诊断：把当前 Harness 交给系统浏览器。
   *
   * 用户在设置里固定过浏览器时直接用它；否则交给系统选择器。
   */
  openHarnessExternal: () => Promise<void>
  /** 读取可用浏览器清单与已保存的选择（只含包名与显示名）。 */
  getExternalBrowsers: () => Promise<ExternalBrowserState>
  /** 保存系统浏览器选择；传 `null` 表示每次询问系统选择器。 */
  setExternalBrowser: (packageName: string | null) => Promise<void>
  stopRuntime: () => Promise<RuntimeState>
  reset: (confirmation: 'RESET_RUNTIME') => Promise<RuntimeResetResult>
  createTerminal: (kind: TerminalKind, columns: number, rows: number) => Promise<{ sessionId: string }>
  writeTerminal: (sessionId: string, dataBase64: string) => Promise<void>
  resizeTerminal: (sessionId: string, columns: number, rows: number) => Promise<void>
  closeTerminal: (sessionId: string) => Promise<void>
  execDeviceCommand: (sessionId: string, command: DeviceCommand, param?: string) => Promise<DeviceCommandResult>
  getShizukuState: () => Promise<ShizukuState>
  /**
   * 统一能力清单：五项能力（Shizuku / 无障碍 / 副屏 / 截图 / 中文输入）的现状一次读回。
   *
   * 与逐项状态查询（[getShizukuState] 等）不同，这里给的是**判断结论**：能不能做、
   * 不能做是因为什么、下一步点哪里、还有什么替代方式。判定在原生 `DeviceCapabilityPolicy`
   * 里做一次，界面与 AI 都读这一份 —— 两处各判一次迟早会说出不一样的话。
   *
   * 读不到时**必须**如实拒绝（浏览器预览就是这样），不要回一份「全部就绪」的空清单：
   * 那会让调用方以为这台机器什么都能做，然后照着这个前提去做。
   */
  getDeviceCapabilities: () => Promise<DeviceCapabilityReport>
  /**
   * 读取根通道状态（KernelSU + 命名空间沙箱）。
   *
   * 开关关着时这是**纯读设置**：原生不会去拉 `su`，所以 5 秒轮询不会弹出 KernelSU 授权窗。
   * [refresh] 为真时丢弃两个探测器的 60 秒缓存重测一次——用在「用户刚在管理器里改过授权」
   * 或界面上的「重新检测」按钮。
   */
  getRootEngineStatus: (refresh?: boolean) => Promise<RootEngineStatus>
  /**
   * 设置根通道模式与护栏档位。
   *
   * 打开只是**允许**：真正的授权仍在 KernelSU 管理器里由用户点，应用不会也无法代点；
   * 返回值是切换之后的状态（原生切换时会清掉探测器缓存，所以拿得到的是重测结果）。
   */
  setRootEngineMode: (mode: RootEngineMode, guardProfile: RootGuardProfile) => Promise<RootEngineStatus>
  /**
   * 打开/关闭根通道（兼容旧入口）。
   *
   * 新界面用 [setRootEngineMode]；这里保留给旧调用方，`true` 使用当前护栏档位。
   */
  setRootEngineEnabled: (enabled: boolean) => Promise<RootEngineStatus>
  /**
   * 设置页手动重启/关机。**不在 AI 工具或设备桥里**；原生会先做系统身份确认。
   */
  requestDevicePowerAction: (action: 'reboot' | 'powerOff') => Promise<DevicePowerActionResult>
  /**
   * 读取启动器「AI 高危操作控制」。
   */
  getHighRiskPermissions: () => Promise<HighRiskPermissions>
  /**
   * 更新启动器「AI 高危操作控制」并返回最新状态。
   */
  setHighRiskPermissions: (update: HighRiskPermissionsUpdate) => Promise<HighRiskPermissions>
  requestShizukuPermission: () => Promise<ShizukuState>
  connectShizuku: () => Promise<ShizukuState>
  openShizuku: () => Promise<void>
  /** 打开目标应用副屏选择和预览页；仅安卓可用。 */
  openVirtualScreen: () => Promise<void>
  /**
   * 读取副屏的持久化设置（取帧档位、自动跟随、方向、自适应与手填规格）。
   *
   * 设置是**跨会话**的：页面重新打开、应用重启后都要能读回同一份值，
   * 所以界面不以本地默认值起手，而是先读原生、读到什么显示什么。
   */
  getVirtualScreenSettings: () => Promise<VirtualScreenSettings>
  /**
   * 保存副屏设置；只传要改的字段，未传的字段保持原生侧现值。
   *
   * 返回值刻意是 `void`：界面保存后**重新读一次** `getVirtualScreenSettings()` 作为显示依据——
   * 原生可能夹取越界规格或回落未知档位，拿本地那份入参当结果会把「实际生效的值」显示错。
   */
  setVirtualScreenSettings: (update: VirtualScreenSettingsUpdate) => Promise<void>
  /** 用指定目标应用启动副屏；成功不代表画面已就绪，帧率与前台应用以 `getVirtualScreenState()` 为准。 */
  startVirtualScreen: (request: VirtualScreenStartRequest) => Promise<void>
  /** 停止副屏并释放虚拟显示器；没有在运行时调用它不算错误。 */
  stopVirtualScreen: () => Promise<void>
  /**
   * 读取副屏运行状态；读不到时**必须抛错**，界面据此显示「读不到状态」而不是空态。
   *
   * 这里返回的是运行期真实读数（含原生侧实测的 `frameFps` 与 `displayRefreshRate`），
   * 与设置里的取帧档位是两码事：后者只是请求值，前者才是实际生效值。
   */
  getVirtualScreenState: () => Promise<VirtualScreenState>
  /** 读取无障碍服务状态和目标应用白名单；不会返回当前窗口内容，也不返回任何密码信息。 */
  getAccessibilityAutomationState: () => Promise<AccessibilityAutomationState>
  /** 本机应用选择器的分页查询，数量不限；不向 AI 自动发送清单。 */
  listInstalledApplications: (query: string, offset: number) => Promise<InstalledApplicationsPage>
  /**
   * 查询「读取应用列表」权限是否存在、是否已授予；只读，不申请。
   *
   * 只有系统真的定义了这条权限（国产 ROM）时 `supported` 才为 true；AOSP 上不要显示授权入口。
   */
  getInstalledApplicationsPermission: () => Promise<InstalledApplicationsPermission>
  /**
   * 申请「读取应用列表」权限。返回的是申请后的**真实**授权状态：
   * 用户拒绝、系统不弹框或没有前台 Activity 时都如实返回 false，不猜、不重试。
   */
  requestInstalledApplicationsPermission: () => Promise<InstalledApplicationsPermission>
  getDeviceShellAccess: () => Promise<DeviceShellAccessState>
  setDeviceShellAccess: (enabled: boolean) => Promise<DeviceShellAccessState>
  /**
   * 保存目标应用包名白名单及限制开关；省略开关时保留现值，只能由用户在设置页修改。
   *
   * **每次修改都要带验证密码**（`password`），由原生侧比对后才会落盘；
   * 密码只在这一次调用里出现过桥，**不落到前端存储、也不进日志**。
   * 返回值里的 `allowedPackages` 是原生合并自动项之后的**有效白名单**，界面必须用它刷新，
   * 不能拿本地那份入参当结果。[alwaysAllowedPackages] 里的条目由原生自动保证，界面不可移除。
   */
  setAccessibilityAutomationPackages: (packages: string[], password?: string, whitelistEnabled?: boolean) => Promise<AccessibilityAutomationState>
  /**
   * 设置或修改「白名单验证密码」。
   *
   * 首次设置不需要 `currentPassword`；已设置过密码时**必须**带上当前密码，由原生侧校验。
   * 密码只作为本次调用的入参，前端不留存、不缓存、也不写日志。
   */
  setAccessibilityPassword: (password: string, currentPassword?: string) => Promise<AccessibilityAutomationState>
  /** 清除「白名单验证密码」，必须带当前密码；**白名单本身不受影响**。 */
  clearAccessibilityPassword: (currentPassword: string) => Promise<AccessibilityAutomationState>
  /**
   * 改「自动化总开关」：开始 / 暂停 / 继续 / 紧急停止。
   *
   * **只接受 [ACCESSIBILITY_AUTOMATION_ACTIONS] 里的四个动作名**，其余取值原生侧一律拒收
   * （认不出来就必须拒绝，不能猜成 `start`）。这条路径**只存在于应用内界面**：设备桥（AI 侧）
   * 没有开启自动化的能力，总开关不是 `running` 时 `automationRules` 命令会回 `AUTOMATION_ENABLE_FORBIDDEN`。
   * 暂停与紧急停止都不关系统里的无障碍服务，也不动白名单与规则。
   */
  setAccessibilityAutomationRuntime: (action: AccessibilityAutomationAction) => Promise<AccessibilityAutomationState>
  /**
   * 读自动化运行记录与拦截原因（**仅本次服务会话**）。
   *
   * 记录不落盘：无障碍服务被系统回收后这里会从空开始，[AccessibilityAutomationRuns.connected]
   * 就是给界面如实说明这一点的，**不能**把「读不到」显示成「什么都没发生」。
   */
  getAccessibilityAutomationRuns: (packageName?: string) => Promise<AccessibilityAutomationRuns>
  /**
   * 读当前任务台账（只读）。
   *
   * 台账只活在无障碍服务进程里、刻意不落盘：`connected` 为假时 `task` 是 `null`——界面要说成
   * 「读不到」，而不是「现在没有任务」。
   */
  getAutomationTaskState: () => Promise<AutomationTaskState>
  /**
   * 取消当前任务：未收口的步骤记 `skipped`，**已经发出去的那一次动作不会被假装没发生**。
   *
   * 这是**人**的刹车（设置页按钮），AI 侧没有这条路；没有任务时按受控码拒收，不做空操作。
   */
  cancelAutomationTask: () => Promise<AutomationTaskState>
  /** 读取无障碍自动化可用的候选应用包名（合并白名单、已保存规则、已保存工作流与当前副屏应用）。 */
  listAccessibilityAutomationPackages: () => Promise<AccessibilityAutomationPackages>
  /** 列出已保存的自动化工作流摘要；省略 packageName 时返回全部。 */
  listAutomationWorkflows: (options?: { packageName?: string }) => Promise<AutomationWorkflowList>
  /** 读取单个自动化工作流全文。 */
  getAutomationWorkflow: (options: { workflowId: string }) => Promise<AutomationWorkflowDetail>
  /** 新建或更新自动化工作流。 */
  saveAutomationWorkflow: (options: {
    mode: AutomationWorkflowWriteMode
    workflow: AutomationWorkflow
  }) => Promise<AutomationWorkflowSaveResult>
  /** 删除单个自动化工作流。 */
  deleteAutomationWorkflow: (options: { workflowId: string }) => Promise<AutomationWorkflowDeleteResult>
  /** 仅限应用内操作；校验工作流标识、修订号和候选补丁，列表只返回摘要。 */
  listAutomationWorkflowRevisions: (options: { workflowId: string }) => Promise<{ revisions: AutomationWorkflowRevision[] }>
  rollbackAutomationWorkflowRevision: (options: { workflowId: string; targetRevision: string }) => Promise<AutomationWorkflowSaveResult>
  resolveAutomationWorkflowPatch: (options: { workflowId: string; patchId: string; action: 'merge' | 'discard' }) => Promise<AutomationWorkflowSaveResult>
  revertAutomationWorkflowPatch: (options: { workflowId: string; revision: string }) => Promise<AutomationWorkflowSaveResult>
  getAutomationAppQueue: (options: { packageName: string }) => Promise<{ config: AutomationAppQueueConfig }>
  saveAutomationAppQueue: (options: { config: AutomationAppQueueConfig }) => Promise<{ config: AutomationAppQueueConfig }>
  runAutomationAppQueue: (options: { packageName: string; showOverlay?: boolean; recoverySessionId?: string }) => Promise<AutomationWorkflowRunState>
  skipAutomationQueueCurrent: () => Promise<AutomationWorkflowRunState>
  previewWorkflowTemplate: (options: { workflowId: string; templateName: string }) => Promise<string>
  automationWorkflowDraft: (options: WorkflowDraftRequest) => Promise<ReturnType<typeof validateWorkflowDraft>>
  captureVirtualScreenStaticFrame: (options: WorkflowCanvasSize & { packageName: string; startIfNeeded?: boolean }) => Promise<VirtualScreenStaticFrame>
  cropVirtualScreenTemplate: (options: CropVirtualScreenTemplateOptions) => Promise<VirtualScreenTemplateResult>
  stepVirtualScreenCanvasAction: (options: WorkflowCanvasSize & { packageName: string; sessionId: string; step: WorkflowStep; captureNextFrame?: boolean }) => Promise<VirtualScreenStaticFrame | { performed: true }>
  /** 启动副屏操作录制（可选自动启动副屏、展示悬浮窗或打开原生预览页）。 */
  startVirtualScreenRecording: (options?: StartVirtualScreenRecordingOptions) => Promise<VirtualScreenRecordingState>
  /** 停止副屏录制，可选自动保存为工作流或放弃。 */
  stopVirtualScreenRecording: (options?: StopVirtualScreenRecordingOptions) => Promise<VirtualScreenRecordingStopResult>
  /** 读取当前副屏录制状态与已采集步骤。 */
  getVirtualScreenRecordingState: () => Promise<VirtualScreenRecordingState>
  /** 按步骤自动加载并执行指定工作流（支持 OCR、无障碍与坐标回退）。 */
  runAutomationWorkflow: (options: RunAutomationWorkflowOptions) => Promise<AutomationWorkflowRunState>
  /** 暂停当前工作流执行。 */
  pauseAutomationWorkflow: () => Promise<AutomationWorkflowRunState>
  /** 继续当前已暂停的工作流执行。 */
  resumeAutomationWorkflow: () => Promise<AutomationWorkflowRunState>
  /** 停止当前工作流执行。 */
  stopAutomationWorkflow: () => Promise<AutomationWorkflowRunState>
  /** 读取当前或最近一次工作流执行进度与每步识别详情。 */
  getAutomationWorkflowRunState: () => Promise<AutomationWorkflowRunState>
  listMaaPackages: () => Promise<{ packages: MaaPackageSummary[] }>
  getMaaPackageDetail: (options: { packageId: string; task?: string; state?: MaaPackageState }) => Promise<MaaPackageDetail>
  saveMaaPackageState: (options: { packageId: string; state?: MaaPackageState; reset?: boolean }) => Promise<MaaPackageSummary>
  deleteMaaPackage: (options: { packageId: string }) => Promise<{ deleted: boolean }>
  importMaaPackageZip: (options: { zipBase64: string }) => Promise<MaaPackageSummary>
  importMaaPackageInbox: () => Promise<MaaPackageSummary>
  runMaaTask: (options: { packageId: string; task?: string; mode: 'single_task' | 'single_app'; showOverlay?: boolean; forceSwitch?: boolean; recoverySessionId?: string }) => Promise<MaaLaunchResult>
  preflightMultiAppBatch: (options: { items: MultiAppBatchItemInput[] }) => Promise<MultiAppPreflightReport>
  runMultiAppBatch: (options: { items: MultiAppBatchItemInput[]; policy?: MaaFallbackPolicy; showOverlay?: boolean; recoverySessionId?: string }) => Promise<MaaLaunchResult>
  pauseMaaAutomation: () => Promise<MaaRunState>
  resumeMaaAutomation: () => Promise<MaaRunState>
  stopMaaAutomation: () => Promise<MaaRunState>
  skipMaaAutomation: () => Promise<MaaRunState>
  getMaaRunState: () => Promise<MaaRunState>
  /** 列出已落盘的运行历史摘要（新的在前；可按配置包过滤）。 */
  listMaaRunHistory: (options?: { packageId?: string; limit?: number }) => Promise<MaaRunHistoryList>
  /** 读取单次运行的完整历史：事件流与失败现场元数据（不含截图内容）。 */
  getMaaRunHistory: (options: { runId: string; limit?: number }) => Promise<MaaRunHistory>
  /** 读取一份失败现场截图；返回的 Base64 只用于 `<img>`，不写日志。 */
  getMaaFailureFrame: (options: { runId: string; index: number }) => Promise<MaaFailureFrame>
  setVirtualScreenSurfaceHost: (options: { host: MaaSurfaceHost }) => Promise<{ host: MaaSurfaceHost; pauseInlinePreview: boolean; overlayVisible: boolean }>
  checkVirtualScreenConflict: (options: { packageName: string }) => Promise<{ conflict: VirtualScreenConflict | null }>
  /**
   * 读某个包已保存的自动化规则（**只读**）。
   *
   * 与设备桥的 `automationRules` 命令分开：那条命令还会点亮会话开关，这一条只读、不打开任何东西。
   * 包名必填，且必须是合法包名——写规则的路径上「你以为写的是 A，其实写到 B」是最不该发生的错，
   * 因此这里不提供「省略即前台包」的兜底。
   */
  getAccessibilityAutomationRules: (packageName: string) => Promise<AccessibilityAutomationRules>
  /** 应用内手填样本试运行。校验完整草稿与有限节点，只返回判定码，不读取页面、保存或执行。 */
  testAccessibilityAutomationRule: (options: AutomationMatchRequest) => Promise<AutomationMatchResult>
  /**
   * 单条规则的启用 / 停用（只改 `enabled` 一个字段，其余内容原样写回）。
   *
   * 白名单外的包一律拒写（拍板结论第 5 条：白名单校验放在桥接层），且**不需要验证密码**——
   * 白名单本身才是授权门槛，改白名单才需要密码。
   */
  setAccessibilityAutomationRuleEnabled: (options: {
    packageName: string
    ruleId: string
    enabled: boolean
  }) => Promise<AccessibilityAutomationRules>
  /**
   * 新建或整条改写一条规则，返回**写完之后**该包的整包读数。
   *
   * 返回整包读数（而不是被写的那一条、也不是 void）是为了让界面直接拿它刷新列表：
   * 写完再读一次会多一次往返，两次调用之间还可能出现「读回来的比写进去的旧」。
   * 同理，`mode` 不做隐式推断——`create` 撞 id 与 `update` 找不到 id 都必须报出来，
   * 而不是悄悄改掉或新建一条（改 id 等于换一条规则，迁移是用户的决定）。
   */
  saveAccessibilityAutomationRule: (options: {
    packageName: string
    mode: AccessibilityAutomationRuleWriteMode
    rule: AccessibilityAutomationRuleInput
  }) => Promise<AccessibilityAutomationRules>
  /**
   * 删除一条规则，返回**删完之后**该包的整包读数。
   *
   * 只按 id 删，找不到就报错：静默成功会让用户以为删掉了，而列表刷新后又出现（或更糟，
   * 以为删干净了其实索引错位删掉了别人）。
   */
  deleteAccessibilityAutomationRule: (options: {
    packageName: string
    ruleId: string
  }) => Promise<AccessibilityAutomationRules>
  /**
   * 读**一条**规则的全文（选择器与动作参数），给编辑表单预填。
   *
   * 与列表读取分开是刻意的：列表只带摘要，而写入侧的 `update` 是整条替换——预填不出来的编辑
   * 等于把用户原有的选择器整片抹掉。这条同样是只读：不写盘、不打开任何开关；白名单外的包
   * 照样读得出来（规则是用户/AI 写下的数据），要不要禁用保存由返回里的 `allowed` 决定。
   */
  getAccessibilityAutomationRule: (options: {
    packageName: string
    ruleId: string
  }) => Promise<AccessibilityAutomationRuleDetail>
  /**
   * 读某个应用的自动化参数（**只读**，不写盘、不打开任何开关、不需要验证密码）。
   *
   * 与规则读取的一处不同：盘上的参数读不出来时这条**不抛错**，而是返回带 `corrupt` 的读数
   * （`config.paused` 被原生按 `true` 返回）。抛错会让用户既看不到也覆盖不掉坏数据，
   * 只能去清应用数据；参数是「按应用开关」，看得见才改得动。
   */
  getAccessibilityAutomationAppConfig: (options: {
    packageName: string
  }) => Promise<AccessibilityAutomationAppConfigDetail>
  /**
   * 整条覆盖某个应用的自动化参数（不合并），返回**写完之后**的读数。
   *
   * 四个字段全给：缺一个原生就拒收，不拿默认值补。只想改暂停的调用方应该先读一次再整条写回——
   * 静默补默认值会把用户配好的数字顺手冲掉。
   */
  setAccessibilityAutomationAppConfig: (options: {
    packageName: string
    paused: boolean
    defaultMaxActions: number
    defaultActionCoolDownMs: number
    defaultMatchDelayMs: number
  }) => Promise<AccessibilityAutomationAppConfigDetail>
  /**
   * 用系统生物识别 / 锁屏密码重置验证密码——「忘记密码」的唯一出路。
   *
   * 重置**只清掉密码、保留白名单**：用户丢的是那串数字，不是自己配好的目标应用清单。
   * 这条不需要（也不能）带旧密码：能过系统生物识别/锁屏就说明是机主本人。
   * 浏览器预览里没有系统生物识别，不得谎报成功。
   */
  resetAccessibilityPasswordWithBiometric: () => Promise<AccessibilityAutomationState>
  /** 跳转系统无障碍设置，由用户手动开启服务。 */
  openAccessibilitySettings: () => Promise<void>
  /** 后台保持与恢复状态；不含任何凭据或用户数据。 */
  getKeepAliveState: () => Promise<KeepAliveState>
  /** 申请前台服务通知权限；Android 13 以下直接返回已授予。 */
  requestNotificationPermission: () => Promise<NotificationPermissionResult>
  /** 跳转到本应用的系统通知设置页；通知权限被拒后由用户手动开启。 */
  openNotificationSettings: () => Promise<void>
  /** 跳转到本应用的实况动态通知设置页（API 36+）；不存在时自动回落到应用通知设置。 */
  openPromotedNotificationSettings: () => Promise<void>
  /** 跳转到本应用的系统详情页；厂商 ROM 的省电策略 / 自启动指引从这里进入。 */
  openApplicationSettings: () => Promise<void>
  /** 只读当前应用的助理状态，无输入，不枚举其他应用。 */
  getSystemAssistantState: () => Promise<SystemAssistantStatus>
  /** 打开固定的系统选择页，无输入。成功仅表示页面已打开。 */
  openSystemAssistantSettings: () => Promise<void>
  /** 悬浮球状态；不含任何用户数据。 */
  getOverlayBallState: () => Promise<OverlayBallState>
  /** 立即持久化悬浮球开关并同步服务，不依赖整页设置保存。 */
  setOverlayBallEnabled: (enabled: boolean) => Promise<OverlayBallState>
  /** 立即落盘悬浮球侧边样式、精巧尺寸或完成气泡模式，并热刷新运行中的悬浮球。 */
  setOverlayBallAppearance: (update: OverlayBallAppearanceUpdate) => Promise<OverlayBallState>
  /** 跳转到系统「显示在其他应用上层」设置页。该权限只能由用户手动开启。 */
  openOverlaySettings: () => Promise<void>
  /**
   * 外置投递区状态：用户可见路径、访客挂载点、可用性与 inbox 计数。
   *
   * 投递区目录固定为 `/storage/emulated/0/Documents/DSH/{inbox,outbox}`，访客内固定挂在
   * `/mnt/inbox` 与 `/mnt/outbox`（仅在目录确实可访问时才绑定）。不可用时界面必须如实说明
   * 并给出授权入口，**不得**改用别的目录。
   */
  getMailboxState: () => Promise<MailboxState>
  /** 浏览固定 inbox/outbox 根目录下的相对目录，返回受限且经过 NoFollow 检查的条目。 */
  getMailboxDirectory: (root: MailboxRoot, subdirectory?: string) => Promise<MailboxDirectoryState>
  /** 在固定 inbox/outbox 根目录下创建相对目录；不会覆盖已有条目。 */
  createMailboxFolder: (root: MailboxRoot, subdirectory: string) => Promise<MailboxDirectoryState>
  /**
   * 浏览共享目录白名单里某一条目录下的相对目录。
   *
   * `guestPath` **只能取自运行时状态**（[StorageDirsState] 条目里的同名字段，形如 `/mnt/user/1`）：
   * 它标识的是白名单里的第几条，不接受任意宿主路径，界面也不能直接接用户输入。
   * `subdirectory` 省略表示该目录本身。
   */
  getStorageDirectory: (guestPath: string, subdirectory?: string) => Promise<StorageDirectoryState>
  /**
   * 在共享目录的某条目录下创建相对目录，返回建完后的新快照（界面不必再发一次浏览请求）。
   *
   * 语义是 CREATE_NEW：父目录可按需创建，目标已存在时报错，**绝不覆盖**用户已有的条目。
   */
  createStorageFolder: (guestPath: string, subdirectory: string) => Promise<StorageDirectoryState>
  /** 存储访问状态（T1 媒体只读 / T2 所有文件访问）；只有布尔与枚举，不含路径。 */
  getStorageAccessState: () => Promise<StorageAccessState>
  /** 申请媒体读取权限（T1）。它**不解锁投递区**，投递区需要 T2。 */
  requestMediaPermission: () => Promise<MediaPermissionResult>
  /**
   * 跳转到系统「所有文件访问」设置页（T2，投递区的前提）。
   *
   * 该权限是特殊权限，不会弹运行时对话框，只能由用户手动开启；本调用只负责跳转，
   * 授权结果由界面在回到前台后重新查询 [getStorageAccessState] 获得。
   */
  openAllFilesAccessSettings: () => Promise<AllFilesAccessResult>
  /**
   * 一键导入：从当前投递区目录或已授权共享目录的 tar → 工作区 `mailbox-import/`。
   *
   * 越界条目、绝对符号链接、超限与摘要不符一律在写第一个字节之前拒绝；
   * 失败不留半截产物，重复执行幂等。**不会自动执行**，必须由用户点击触发。
   */
  importMailbox: (options?: {
    root?: MailboxRoot
    guestPath?: string
    sourceDirectory?: string
    archiveName?: string
  }) => Promise<MailboxImportResult>
  /**
   * 一键导出：工作区（或 [subdirectory] 指定的子目录）→ 投递区或已授权共享目录（及可选子目录）的
   * `dsh-workspace.tar` + `dsh-workspace.manifest.json` + `dsh-workspace.tar.sha256`。
   */
  exportMailbox: (
    subdirectory?: string,
    destinationDirectory?: string,
    target?: { root?: MailboxRoot; guestPath?: string },
  ) => Promise<MailboxExportResult>
  /**
   * ≤8 目录白名单状态：访客内 `/mnt/user/<序号>` 的**唯一来源**。
   *
   * 取代了旧的 `/sdcard` 整体绑定：用户没点过的目录不会出现在访客里，「App 有什么权限」
   * 不再等价于「访客能看到什么」。每条都带可用性与受控错误码，界面据此逐条显示状态。
   */
  getStorageDirs: () => Promise<StorageDirsState>
  /**
   * 新增一条：Android 侧弹 SAF 目录选择器（`ACTION_OPEN_DOCUMENT_TREE`），
   * 回调里做映射与校验，**全部通过才落盘**。
   *
   * 非 `primary:` 卷（SD 卡/OTG）、共享存储根、`Android/` 及其子目录、应用私有目录、
   * 符号链接逃逸、重复选择、超过 8 条、路径含运行时不支持的字符，一律以受控错误码拒绝
   * （错误码见 `StorageDirEntry.reasonCode` 的同一套取值）。用户取消是 `STORAGE_DIR_CANCELLED`，
   * 界面不应把它当故障。成功与失败都不返回增量，只返回**最新状态**。
   */
  addStorageDirectory: () => Promise<StorageDirsState>
  /**
   * 按 [path]（取自 [getStorageDirs] 的条目）移除一条。
   *
   * 用路径而不是序号作为标识：序号会随增删变化，用序号删除可能删掉另一条目录。
   */
  removeStorageDirectory: (path: string) => Promise<StorageDirsState>
  /** 诊断日志状态；不含日志内容。 */
  getDiagnosticLogState: () => Promise<DiagnosticLogState>
  /** 更新采集开关与保留天数（1–30）。 */
  setDiagnosticLogSettings: (enabled: boolean, retentionDays: number, includeHarnessLog: boolean) => Promise<DiagnosticLogState>
  /** 导出全部诊断日志并打开系统分享面板。 */
  shareDiagnosticLog: () => Promise<DiagnosticLogExport>
  shareRuntimeWorkspace: () => Promise<void>
  listRuntimeWorkspaceFiles: () => Promise<RuntimeWorkspaceFileList>
  shareRuntimeWorkspaceFile: (path: string) => Promise<void>
  openRuntimeWorkspaceFile: (path: string) => Promise<void>
  deleteRuntimeWorkspaceFile: (path: string) => Promise<void>
  /** 在系统分享面板分享或用其它应用打开文件管理页当前文件。 */
  externalFileAction: (options: {
    source: 'mailbox' | 'storage'
    root?: MailboxRoot
    guestPath?: string
    path: string
    action: 'share' | 'open'
  }) => Promise<void>
  /** 清空全部诊断日志。 */
  clearDiagnosticLog: () => Promise<DiagnosticLogState>
  /**
   * 读取诊断日志的尾部窗口，供应用内查看。
   *
   * 内容只有受控字段（事件、级别、状态码、计数），不含 URL、凭据、终端内容或用户数据；
   * [maxBytes] 缺省时由原生侧取 64 KB，并夹到 1 KB..256 KB。
   */
  readDiagnosticLog: (options?: { maxBytes?: number }) => Promise<DiagnosticLogText>
  /** 读取前端、WebView 与会话脱敏异常记录（`incidents.log`）的尾部窗口。 */
  readIncidentLog: (options?: { maxBytes?: number }) => Promise<DiagnosticLogText>
  /** 由前端壳层上报已经脱敏的界面/桥接异常（写 `incidents.log` + 受控诊断时间线）。 */
  recordClientDiagnostic: (input: ClientDiagnosticInput) => Promise<void>
  /**
   * 读取访客进程输出的尾部（只读、不落盘）。
   *
   * 可能包含会话内容：只在设备上的界面里展示，不写入诊断日志；是否随诊断日志导出由用户开关控制。
   * [maxBytes] 由原生侧收敛到受控档位（8 / 64 / 256 KB），缺省 8 KB。
   */
  getHarnessLog: (options?: { maxBytes?: number }) => Promise<HarnessLog>
  /**
   * 运行时自检：`check` 逐项检查运行时链路，`repair` 修复权限位与缺失目录。
   *
   * 不需要 bash 即可判断运行时断在哪一环。载荷只含受控枚举（检查项 id、状态、
   * 结论码）、字节数与 dsh 版本号：不含路径、命令输出、日志正文或凭据。
   */
  runRuntimeSelfCheck: (operation: SelfCheckOperation) => Promise<SelfCheckReport>
  /**
   * 运行时版本列表：当前版本、保留下来的上一版本与 APK 内置版本。
   *
   * 只读：不需要停止运行时；载荷只有槽位、版本号、dsh 版本、字节数与可用操作，
   * 不含路径、下载地址或凭据。
   */
  getRuntimeVersions: () => Promise<RuntimeVersionsState>
  /**
   * 切换运行时版本（支持 'previous'、'bundled' 或版本库条目 ID）。
   *
   * 会改名运行时根目录并搬迁访客数据（会话、设置、凭据、工作区），
   * 所以运行中会被拒绝：界面应在运行时按 phase 禁用按钮，原生侧另有兜底。
   */
  switchRuntimeVersion: (target: string) => Promise<RuntimeVersionsState>
  /** 删除保留下来的上一版本或版本库中的历史版本以释放磁盘空间；不影响当前运行环境。 */
  deleteRuntimeVersion: (target: string) => Promise<RuntimeVersionsState>
  /**
   * 锁定/解锁版本库里的一个已下载版本（`target` 必须是版本库条目 ID）。
   *
   * 锁定只改变「满额时谁可以被自动淘汰」，不需要停止运行时；
   * `previous` / `bundled` 槽位不是淘汰对象，传它们会被原生侧拒绝。
   */
  setRuntimeVersionPinned: (target: string, pinned: boolean) => Promise<RuntimeVersionsState>
  /** 下载远端运行时发布到本地版本库（不立即激活）。 */
  downloadRuntimeRelease: (manifestUrl: string, manifestSha256: string) => Promise<void>
  /**
   * 运行时占用的可回收残留（份数与字节数，只读）。
   *
   * 载荷只有数字与一个截断标记，不含路径；读不到时回 0 份且 `truncated: true`，
   * 而不是假装「确认没有残留」。
   */
  getRuntimeResidue: () => Promise<RuntimeResidueState>
  /**
   * 清理运行时残留，返回**这一次尝试**回收的份数、字节数与一句如实说明。
   *
   * 只删除运行时目录下由本应用生成的 `stale-*` 残留，不影响会话、设置与当前运行时；
   * 幂等：没有残留时回全 0 且不报错。清理后界面应重新调 [RuntimeBridge.getRuntimeResidue]。
   */
  cleanRuntimeResidue: () => Promise<RuntimeResidueCleanupState>
  /**
   * 数据清理面板的只读状态：缓存档（白名单条目的现状）与插件数据档（账本状态、条目数、逐包现状）。
   *
   * 只读，不需要停止运行时；载荷里没有路径、没有目录内容。插件档的逐包列表带包名（界面要按包
   * 选择清哪一个），它不进诊断也不进审计。
   */
  getRuntimeCleanupState: () => Promise<RuntimeCleanupState>
  /**
   * 清掉缓存档白名单里的目录（诊断导出、工作区分享暂存、PRoot 临时目录），
   * 返回**这一次尝试**的结果。
   *
   * 不删待安装的更新包（那是产物，不是缓存），也不碰运行时数据（那是「重置运行环境」那一档）；
   * 运行时在跑时原生侧抛 `RUNTIME_BUSY`。幂等：没有可清的回全 0 且不报错。
   * 清理后界面应重新调 [RuntimeBridge.getRuntimeCleanupState]。
   */
  clearRuntimeCache: () => Promise<RuntimeCleanupOutcome>
  /**
   * 清掉已登记插件包内部的四个数据目录（`data`/`config`/`storage`/`.config`），
   * 返回**这一次尝试**的结果。
   *
   * **不动包本体**：插件仍然装着，只是自己的数据被清空。由版本账本驱动，账本不可用时原生侧抛
   * `CLEANUP_LEDGER_UNAVAILABLE` 且一个字节都不动；运行时在跑时抛 `RUNTIME_BUSY`。
   *
   * [options.packageName] 非空时**只清这一个包**（`packageName` 必须是
   * [RuntimeCleanupPackage.id] 原样读回来的值）。形状不合法的串被原生侧以
   * `CLEANUP_SCOPE_INVALID` 拒绝，账本里核对不到的包以 `CLEANUP_PLUGIN_UNKNOWN` 拒绝且零改动 ——
   * 两个码分开，界面才能说清「输入不对」还是「这个插件不在账本里」。
   */
  purgePluginData: (options?: { packageName?: string }) => Promise<RuntimeCleanupOutcome>
  /**
   * 会话工作区的会话元数据（无参数，只读）。
   *
   * 只回传会话标识、标题与最近更新时间，**只取元数据**：会话正文、消息片段与搜索 snippet
   * 永远不经过这条通道，也**不写入任何浏览器存储**（localStorage/sessionStorage/IndexedDB）。
   * 读不到时回 `status: 'unavailable'` 而不是空列表，见 [RuntimeSessionListResult]。
   *
   * 注意与下面的「会话快照」区分：那是**整目录备份/恢复**，这里只是列表元数据。
   */
  listSessions: () => Promise<RuntimeSessionListResult>
  /**
   * 删除一条**已归档**会话（会话日志目录 + 投影缓存 + 注册表里的记账）。
   *
   * 只接受已归档会话：未归档的会话可能正被使用或仍有在跑的工作，删除它没有任何补救余地。
   * 原生侧在 Harness 运行期间一律拒绝（`RUNTIME_RUNNING`），因为会话日志此时正在追加。
   * 会话在工作区里是否归档由 dsh 自己维护；外壳删除前会从最近的列表快照核对一次。
   */
  deleteSession: (sessionId: string) => Promise<RuntimeSessionDeleteResult>
  /**
   * 会话快照总览（无参数，只读）。
   *
   * 快照存在应用私有目录里：不进云备份、不进 rootfs；上限由原生状态返回（当前默认 10 份 / 16 GiB），
   * 超限时原生侧从最旧的一份开始淘汰，返回的只是**当前实际还在**的那些。
   */
  getRuntimeSessionSnapshotState: () => Promise<RuntimeSessionSnapshotState>
  /**
   * 立即创建一份会话快照，返回**创建之后的最新总览**。
   *
   * 没有可备份的会话数据时原生侧以 `RUNTIME_SNAPSHOT_EMPTY` 拒绝，**不产出空快照**：
   * 界面如实提示即可，不要自己往列表里插一条来「表示成功」。
   */
  createRuntimeSessionSnapshot: () => Promise<RuntimeSessionSnapshotState>
  /**
   * 把一份快照**合并回填**到运行时数据目录。
   *
   * 同名文件已存在时跳过并计入 `skippedFileCount`——不是覆盖，也不会删掉现有数据。
   * `id` 形态非法是 `RUNTIME_SNAPSHOT_ID_INVALID`，找不到是 `RUNTIME_SNAPSHOT_NOT_FOUND`。
   */
  restoreRuntimeSessionSnapshot: (id: string) => Promise<RuntimeSessionSnapshotRestoreResult>
  /**
   * 删除一份快照并返回最新总览。
   *
   * `id` 不存在是 `RUNTIME_SNAPSHOT_NOT_FOUND`：如实提示即可，不用重试。
   */
  deleteRuntimeSessionSnapshot: (id: string) => Promise<RuntimeSessionSnapshotState>
  /** 「数据保留」：上次更新留在暂存目录里的条目（只读）。 */
  getPreserveState: () => Promise<PreserveState>
  /** 把一份待处理副本复制到工作区 `recovered/<id>/`（同名不覆盖）。 */
  recoverPreserveItems: (id: string) => Promise<PreserveRecoverResult>
  /** 丢弃一份待处理副本（用户显式删除）。 */
  discardPreserveItems: (id: string) => Promise<PreserveDiscardResult>
  /**
   * 退出应用：用于首次免责条款门禁「不同意并退出」等明确要求关闭应用的场景。
   *
   * 原生侧结束并移除当前任务；浏览器预览环境尝试关闭窗口，无法关闭时由调用方保持门禁锁定。
   */
  exitApp: () => Promise<void>
  /**
   * 列出原生侧已知的运行时可用版本（无参数，只读）。
   *
   * 条目缺 `manifestUrl`/`manifestSha256` 的版本只可展示、不可安装（见 [RuntimeReleaseEntry]）：
   * 界面要按「能不能装」分开渲染，而不是把列表里的每一项都当成可安装。
   */
  listRuntimeReleases: () => Promise<RuntimeReleaseList>
  /** 检查已安装运行时的在线更新，最多返回一个可安装的候选。 */
  checkRuntimeUpdate: () => Promise<RuntimeReleaseList>
  /** 应用自身的纯本地更新状态（绝不触网）：立即返回已安装版本、安装权限、已持久化频道与有效缓存。 */
  getAppUpdateLocalState: () => Promise<AppUpdateState>
  /** 应用自身的更新状态：已安装版本、当前频道，以及按频道过滤后是否有可用更新。 */
  getAppUpdateState: (forceRefresh?: boolean) => Promise<AppUpdateState>
  /** 只读取「安装未知应用」权限，不触发更新检查；首次权限说明可离线使用。 */
  getAppUpdateInstallPermission: () => Promise<AppUpdateInstallPermission>
  /**
   * 切换应用更新频道并返回最新状态（先同步落盘频道，再尝试联网检查目标频道）。
   *
   * 联网检查失败时保留已保存的新频道并返回新频道的本地态（`refreshFailed: true`，不含旧频道候选），
   * 仅当落盘本身或桥接异常失败时拒绝。
   */
  setAppUpdateChannel: (channel: AppUpdateChannel) => Promise<AppUpdateState>
  /**
   * 下载界面显示的更新包，原生核对版本与摘要后决定下载地址。
   *
   * **不接受 URL**：下载地址由原生侧自己决定，前端不能指定任意地址——
   * 否则等于给 WebView 开了一个「下载并安装任意 APK」的口子。
   */
  downloadAppUpdate: (candidate: AppUpdateCandidate) => Promise<void>
  /**
   * 安装当前频道的更新包，版本、长度与摘要必须匹配当前发布信息，再交给系统安装器。
   *
   * 未授予「安装未知应用」权限时原生侧会拒绝（错误码 `APP_UPDATE_INSTALL_PERMISSION`）：
   * 界面如实显示中文错误并引导授权即可，不要重试或绕过。
   */
  installAppUpdate: (candidate: AppUpdateCandidate) => Promise<void>
  /**
   * 跳转系统「安装未知应用」授权页。
   *
   * 是否授权由用户在系统界面决定，返回成功只代表页面打开了，不代表已授权：
   * 回来后须通过 [RuntimeBridge.getAppUpdateInstallPermission] 或更新状态重新查询，不能自行记为已授权。
   */
  openAppUpdateInstallSettings: () => Promise<void>
  addRuntimeProgressListener: (listener: (event: RuntimeProgress) => void) => Promise<ListenerHandle>
  addSettingsHarnessRestartListener: (listener: (event: SettingsHarnessRestart) => void) => Promise<ListenerHandle>
  /**
   * 应用更新包下载进度：只在 [RuntimeBridge.downloadAppUpdate] 进行中推送。
   *
   * 下载结束（成功或失败）不再补发事件：界面以那次调用的结果为准，
   * 不能靠最后一条进度把「下载完了」当成事实（失败时也会停在最后一个字节数上）。
   */
  addAppUpdateProgressListener: (listener: (event: AppUpdateProgress) => void) => Promise<ListenerHandle>
  addTerminalOutputListener: (listener: (event: TerminalChunk) => void) => Promise<ListenerHandle>
  addTerminalExitListener: (listener: (event: TerminalExit) => void) => Promise<ListenerHandle>
  /**
   * 测试指定模型供应商的端点连通性与鉴权有效性。
   *
   * 若提供 apiKey（草稿密钥），使用该草稿测试；若未提供，优先使用本机已安全保存的凭据测试。
   * 结果仅返回 HTTP 状态码、往返延迟与中文提示，绝不回显密钥内容。
   */
  testModelConnectivity: (options: {
    providerId: string
    baseUrl?: string
    apiKey?: string
    api?: CustomProviderApi
  }) => Promise<ModelConnectivityResult>
  /**
   * 读取上游供应商的模型列表（GET {base}/models）。
   *
   * 与 [testModelConnectivity] 共用同一套端点与鉴权解析：草稿密钥优先，未提供时回落到
   * 本机已保存的凭据。返回的只是模型 id 与显示名，不含任何凭据，也不代表用户已经选定。
   */
  listModelCatalog: (options: {
    providerId: string
    baseUrl?: string
    apiKey?: string
    api?: CustomProviderApi
  }) => Promise<ModelCatalogResult>
}

export interface ModelConnectivityResult {
  ok: boolean
  status: number
  latencyMs: number
  message: string
}

export interface ModelCatalogEntry {
  /** 上游模型 id（原样，不裁剪也不改名）。 */
  id: string
  /** 上游给的显示名；没有时与 id 相同。 */
  name: string
}

export interface ModelCatalogResult {
  ok: boolean
  status: number
  latencyMs: number
  message: string
  models: ModelCatalogEntry[]
}

export interface PluginPreservedInfo {
  exists: boolean
  version: string | null
  transaction?: string | null
  isLinked?: boolean
}

/** 插件管理只传递受控元数据，不返回配置值、绝对路径或凭据。 */
interface PluginChild {
  id: string
  name: string
  enabled: boolean
  effectiveEnabled: boolean
  protected: boolean
}
export interface PluginGroup {
  id: string
  file: string
  version: string | null
  /**
   * 可以回滚到的上一版版本号；没有上一版、上一版目录已被清理或该包受保护时为 `null`。
   *
   * 桥接返回值里**总是**带有这个键；类型上可选只是为了兼容手工构造的目录对象（界面按
   * `group.rollback ?? null` 读取即可）。
   */
  rollback?: string | null
  /** 手机保留区（versions/ 目录）中的副本与链接状态。 */
  preserved?: PluginPreservedInfo | null
  enabled: boolean
  protected: boolean
  official: boolean
  installed: boolean
  readable: boolean
  children: PluginChild[]
}
/**
 * 运行时更新后插件迁移的结果。
 *
 * 只回传受控状态与计数，不包含路径、错误原文或插件数据；旧版运行时没有该字段时，
 * 前端按「没有迁移结果」处理，保持向后兼容。
 */
type PluginRecoveryStatus = 'none' | 'restored' | 'partial' | 'failed'
/**
 * 应用（APK）升级后的插件迁移结果。
 *
 * `none`：本次进程还没跑（首次安装、或版本号与上次迁移一致）；
 * `done`：跑完且没有缺口；`partial`：跑完但版本记录不可用、或仍有插件缺失/失败；
 * `failed`：这一步没做成（下次启动会自动重试）—— 迁移本身失败时启动会照旧中断并报错，
 * 界面能看到这个状态的是「跑完了但记账没写成」这一种。
 */
type PluginMigrationStatus = 'none' | 'done' | 'partial' | 'failed'
/**
 * 已装插件的「版本事实」记录（由访客侧维护、原生侧只读）在设备上的可用性：
 * `ok` 可用、`missing` 还没有（新设备或从未装过插件）、`invalid` 已损坏、`unwritable` 写不进去。
 */
type PluginLockStatus = 'ok' | 'missing' | 'invalid' | 'unwritable'
export interface PluginRecoveryState {
  status: PluginRecoveryStatus
  restored: number
  relinked: number
  missing: number
  failed: number
  refused: number
  /**
   * 下面三项是后加的：旧版原生侧不带这些键，此时保持 `undefined`，界面按「没有迁移信息」处理。
   * 只要带了就必须落在受控取值里，否则整份目录数据视为无效。
   */
  migration?: PluginMigrationStatus
  lock?: PluginLockStatus
  /** 迁移时按版本记录逐条核对过的已装插件数；没有版本记录时为 0。 */
  checked?: number
}
export interface PluginCatalog {
  plugins: PluginGroup[]
  recovery?: PluginRecoveryState
}
export interface PluginRequest {
  /**
   * `import`：受控导入（npm 包名 / `https://` 直链 / `git+https://` 地址），需要 `source`；
   * `rollback`：回滚到该插件的上一版，需要 `id`；
   * `repair`：不带参数，由用户主动触发一次插件链接接回（绕过原生侧「同一代次只修一次」的自愈闸门），
   * 返回形状与 `list` 相同，并附带本次修复后的受控计数；
   * `prune`：清理保留区中未被当前清单、回滚及锁文件引用的孤立 versions 历史副本；
   * `disable`：禁用全部第三方插件，保留官方与安全组件启用，用于插件冲突时安全启动 Harness。
   */
  operation: 'list' | 'enable' | 'child' | 'update' | 'import' | 'rollback' | 'repair' | 'prune' | 'disable'
  id?: string
  enabled?: boolean
  childId?: string
  /** 仅 `import` 使用：来源地址或包名；地址形态可用 `id` 提示期望的包名（可选）。 */
  source?: string
}
