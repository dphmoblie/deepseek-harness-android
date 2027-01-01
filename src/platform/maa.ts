export type MaaScaleMode = 'fit' | 'normalized' | 'strict'
export type MaaExecutionMode = 'single_task' | 'single_app' | 'multi_app'
export type MaaSurfaceHost = 'inline' | 'overlay' | 'pip' | 'fullscreen'
export type MaaExternalStrategy = 'skip' | 'pause' | 'ai'
export type MaaFailureStrategy = 'pause' | 'ai' | 'skip_with_homing' | 'restart' | 'stop'
export type MaaMultiAppPolicy = 'isolate_continue' | 'pause_all' | 'stop_all'

export interface MaaFallbackPolicy {
  retries: number
  watchdogEnabled: boolean
  external: MaaExternalStrategy
  failure: MaaFailureStrategy
  homingOnSkip: boolean
  restartOnce: boolean
  multiAppPolicy: MaaMultiAppPolicy
  aiMaxSteps: number
  harnessCallable: boolean
}

export const DEFAULT_MAA_FALLBACK: MaaFallbackPolicy = {
  retries: 2,
  watchdogEnabled: true,
  external: 'skip',
  failure: 'pause',
  homingOnSkip: true,
  restartOnce: true,
  multiAppPolicy: 'isolate_continue',
  aiMaxSteps: 3,
  harnessCallable: false,
}

export interface MaaPackageState {
  packageName: string
  order: string[]
  selected: string[]
  values: Record<string, Record<string, unknown>>
  group: string
  preset: string
  width: number
  height: number
  scaleMode: MaaScaleMode
  fallback: MaaFallbackPolicy
}

export interface MaaPackageSummary {
  id: string
  name?: string
  title: string
  version: string
  description: string
  packageName: string
  state: MaaPackageState
  taskCount?: number
  groupCount?: number
  presetCount?: number
  nodeCount?: number
  builtinNodeCount?: number
  externalNodeCount?: number
}

export interface MaaTaskEntry {
  name: string
  entry: string
  description?: string
  option?: string[]
  group?: string[] | string
  enabled?: boolean
}

export interface MaaGroupEntry {
  name: string
  label?: string
  description?: string
}

export interface MaaPresetEntry {
  name: string
  label?: string
  description?: string
  task?: Array<{ name: string; enabled?: boolean; option?: Record<string, unknown> }>
}

export interface MaaOptionCase {
  name: string
  label?: string
  description?: string
  option?: string[]
  pipeline_override?: Record<string, unknown>
}

export interface MaaOptionInput {
  name: string
  label?: string
  default?: string
  pipeline_type?: string
  verify?: string
  pattern_msg?: string
}

export interface MaaOptionSpec {
  type?: 'select' | 'switch' | 'input' | 'checkbox'
  label?: string
  description?: string
  default_case?: string | string[] | null
  cases?: MaaOptionCase[]
  inputs?: MaaOptionInput[]
  pipeline_override?: Record<string, unknown>
}

export interface MaaGraphNode {
  id: string
  recognition: string
  action: string
  focus: string
  next: string[]
  interrupt: string[]
  on_error: string[]
  custom: string | null
  externalCustom: boolean
  support: 'builtin' | 'external_unsupported'
  sources: string[]
  original?: Record<string, unknown> | null
  node: Record<string, unknown>
}

export interface MaaPackageDetail extends MaaPackageSummary {
  tasks: MaaTaskEntry[]
  groups: MaaGroupEntry[]
  presets: MaaPresetEntry[]
  options: Record<string, MaaOptionSpec>
  active: string[]
  graph: MaaGraphNode[]
  task: string
  inferred: string
  externalCustomNodes?: string[]
}

export interface VirtualScreenConflict {
  occupyingPackage: string
  width: number
  height: number
  requestedPackage: string
}

export interface MultiAppBatchItemInput {
  packageName: string
  kind: 'maa' | 'native'
  packageId?: string | null
  surface?: 'virtual_screen' | 'main_screen'
  width?: number
  height?: number
}

export interface MultiAppBatchItemState extends MultiAppBatchItemInput {
  taskCount: number
  status: string
  errorCode?: string | null
}

export interface PreflightIssue {
  packageName: string
  code: string
  message: string
  severity: 'error' | 'warning'
}

export interface MultiAppPreflightReport {
  ok: boolean
  issues: PreflightIssue[]
  mainScreenPackages: string[]
}

export interface MaaTelemetryHit {
  event?: string
  node?: string
  focus?: string
  algorithm?: string
  score?: number
  ocrHit?: boolean
  roi?: [number, number, number, number]
  box?: [number, number, number, number]
  click?: [number, number]
  referenceWidth?: number
  referenceHeight?: number
  actualWidth?: number
  actualHeight?: number
  scaleMode?: MaaScaleMode
  scaleX?: number
  scaleY?: number
}

export interface AutomationTaskLogEntry {
  atMs: number
  task: string
  node: string
  event: string
  tier: string
  detail: string
  score?: number | null
}

/** 运行历史里的状态取值；旧记录或未来扩展可能带来其他字符串，界面按未知处理。 */
export type MaaRunHistoryStatus = 'completed' | 'failed' | 'cancelled' | 'skipped' | 'unverified' | 'running' | 'interrupted'

/** 一次 MAA 运行的落盘摘要（`listMaaRunHistory` 的条目）。 */
export interface MaaRunHistorySummary {
  runId: string
  mode: string
  status: string
  startedAtMs: number
  finishedAtMs?: number | null
  packageName?: string
  packageId?: string | null
  taskName?: string
  taskIndex?: number
  taskTotal?: number
  eventCount: number
  errorCode?: string | null
  errorMessage?: string | null
  interrupted: boolean
  items?: MultiAppBatchItemState[]
  batchTotal?: number
  source?: string
  external?: boolean
}

/** 失败现场元数据：除已知字段外还保留原生写入的脱敏 JSON 字段（不含截图内容）。 */
export interface MaaFailureArtifact {
  index: number
  event?: string | null
  node?: string | null
  task?: string | null
  focus?: string | null
  score?: number | null
  reason?: string | null
  atMs?: number | null
  frameEncrypted: boolean
  [key: string]: unknown
}

/** 单次运行的完整历史：摘要 + 事件流 + 最多 4 份失败现场。 */
export interface MaaRunHistory extends MaaRunHistorySummary {
  events: AutomationTaskLogEntry[]
  failures: MaaFailureArtifact[]
  eventsTruncated?: boolean
}

export interface MaaRunHistoryList {
  runs: MaaRunHistorySummary[]
}

/** 失败现场截图（JPEG Base64），只交给 `<img>`。 */
export interface MaaFailureFrame {
  runId: string
  index: number
  mime: string
  base64: string
}

/** 历史回放时节点被命中的次数与失败/循环标记。 */
export interface MaaHistoryNodeMark {
  count: number
  failed: number
  looped: number
}

export interface MaaRunState {
  active: boolean
  mode: MaaExecutionMode
  status: string
  touchLocked: boolean
  packageName?: string
  packageId?: string | null
  taskName?: string
  taskIndex?: number
  taskTotal?: number
  batchIndex?: number
  batchTotal?: number
  batch: MultiAppBatchItemState[]
  activeNode?: string
  focus?: string
  candidates?: string[]
  lastHit?: MaaTelemetryHit | null
  jumpBackDepth?: number
  fallbackTier?: string
  waitingAi?: boolean
  waitElapsedMs?: number | null
  waitRemainingMs?: number | null
  waitAttempt?: number
  waitAttempts?: number
  waitTimeoutMs?: number | null
  failureCount?: number
  startedAtMs?: number | null
  finishedAtMs?: number | null
  lastErrorCode?: string | null
  lastErrorMessage?: string | null
  logs: AutomationTaskLogEntry[]
}

export interface MaaLaunchResult {
  started: boolean
  conflict?: VirtualScreenConflict | null
  preflight?: MultiAppPreflightReport | null
  state: MaaRunState
}

/** 安全地把 `ArrayBuffer` 编成 Base64（分块处理避免大 ZIP 调用栈溢出）。 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunk = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/** 安全判断 node.original 与 node 相比是否有被覆写的顶层/参数键。 */
export function hasNodeOverride(node: MaaGraphNode): boolean {
  return node.sources.length > 0
}

/** 归一化 MAA 边名，去掉 `[JumpBack]` / `[Anchor]` 前缀供节点图跳转。 */
export function edgeTargetName(edge: string): string {
  return edge.replace(/^\[JumpBack\]/u, '').replace(/^\[Anchor\]/u, '')
}

/** 校验 input 类选项正则（与原生 RE2/J 保持保守一致）。 */
export function checkInputOptionValue(input: MaaOptionInput, value: string): string | null {
  const pattern = input.verify?.trim() ?? ''
  if (pattern === '') return null
  try {
    const regex = new RegExp(`^(?:${pattern})$`, 'u')
    if (!regex.test(value)) return input.pattern_msg || '输入格式不符合要求'
    return null
  } catch {
    return null
  }
}

const MAA_RUN_ID_PATTERN = /^[A-Za-z0-9_-]{6,64}$/u

/** 校验运行标识：与原生 `runIdPattern` 同一口径。 */
export function assertMaaRunId(value: unknown): string {
  if (typeof value !== 'string' || !MAA_RUN_ID_PATTERN.test(value)) throw new Error('运行标识无效')
  return value
}

/** 每个运行最多 4 份失败现场，序号 0..3。 */
export function assertMaaFailureIndex(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 3) throw new Error('失败现场序号无效')
  return value
}

/** 运行历史条数：省略即用原生默认值；给了必须是 1..max 的整数。 */
export function maaRunHistoryLimit(value: unknown, max: number): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) throw new Error('运行历史条数无效')
  return value
}

/** 历史过滤用的配置包标识：空白视作不过滤；其余最多 64 字符且不含控制字符。 */
export function maaRunHistoryPackageId(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new Error('配置包标识无效')
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  if (trimmed.length > 64 || [...trimmed].some(char => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)) {
    throw new Error('配置包标识无效')
  }
  return trimmed
}

function maaRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label}格式无效`)
  return value as Record<string, unknown>
}

function maaExpectText(value: unknown, label: string, optional = true): void {
  if (value === undefined || value === null) {
    if (optional) return
    throw new Error(`${label}格式无效`)
  }
  if (typeof value !== 'string') throw new Error(`${label}格式无效`)
}

function maaExpectNumber(value: unknown, label: string, optional = true): void {
  if (value === undefined || value === null) {
    if (optional) return
    throw new Error(`${label}格式无效`)
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label}格式无效`)
}

function maaExpectCount(value: unknown, label: string, optional = true): void {
  if (value === undefined || value === null) {
    if (optional) return
    throw new Error(`${label}格式无效`)
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new Error(`${label}格式无效`)
}

function maaValidateBatchItem(value: unknown, label: string): void {
  const item = maaRecord(value, label)
  maaExpectText(item.packageName, `${label}的包名`, false)
  if (item.kind !== 'maa' && item.kind !== 'native') throw new Error(`${label}的类型无效`)
  maaExpectText(item.packageId, `${label}的配置包标识`)
  if (item.surface !== undefined && item.surface !== null && item.surface !== 'virtual_screen' && item.surface !== 'main_screen') {
    throw new Error(`${label}的显示面无效`)
  }
  maaExpectNumber(item.width, `${label}的宽度`)
  maaExpectNumber(item.height, `${label}的高度`)
  maaExpectCount(item.taskCount, `${label}的任务数`, false)
  maaExpectText(item.status, `${label}的状态`, false)
  maaExpectText(item.errorCode, `${label}的错误码`)
}

/** 校验一条运行历史摘要（列表与详情共用），返回原对象以保留未知附加字段。 */
export function validateMaaRunHistorySummary(value: unknown, label = '运行历史摘要'): MaaRunHistorySummary {
  const record = maaRecord(value, label)
  assertMaaRunId(record.runId)
  maaExpectText(record.mode, `${label}的运行模式`, false)
  maaExpectText(record.status, `${label}的运行状态`, false)
  maaExpectNumber(record.startedAtMs, `${label}的开始时间`, false)
  maaExpectNumber(record.finishedAtMs, `${label}的结束时间`)
  maaExpectText(record.packageName, `${label}的包名`)
  maaExpectText(record.packageId, `${label}的配置包标识`)
  maaExpectText(record.taskName, `${label}的任务名`)
  maaExpectCount(record.taskIndex, `${label}的任务序号`)
  maaExpectCount(record.taskTotal, `${label}的任务总数`)
  maaExpectCount(record.eventCount, `${label}的事件数`, false)
  maaExpectText(record.errorCode, `${label}的错误码`)
  maaExpectText(record.errorMessage, `${label}的错误信息`)
  if (typeof record.interrupted !== 'boolean') throw new Error(`${label}的中断标记格式无效`)
  maaExpectCount(record.batchTotal, `${label}的批跑总数`)
  maaExpectText(record.source, `${label}的来源`)
  if (record.external !== undefined && record.external !== null && typeof record.external !== 'boolean') {
    throw new Error(`${label}的外部来源标记格式无效`)
  }
  if (record.items !== undefined && record.items !== null) {
    if (!Array.isArray(record.items)) throw new Error(`${label}的批跑条目格式无效`)
    record.items.forEach((item, index) => maaValidateBatchItem(item, `${label}第 ${index + 1} 个批跑条目`))
  }
  return record as unknown as MaaRunHistorySummary
}

/** 校验一份失败现场元数据；未列出的附加字段原样保留。 */
export function validateMaaFailureArtifact(value: unknown, label = '失败现场'): MaaFailureArtifact {
  const record = maaRecord(value, label)
  if (typeof record.index !== 'number' || !Number.isInteger(record.index) || record.index < 0 || record.index > 3) {
    throw new Error(`${label}的序号无效`)
  }
  if (typeof record.frameEncrypted !== 'boolean') throw new Error(`${label}的截图标记格式无效`)
  maaExpectText(record.event, `${label}的事件名`)
  maaExpectText(record.node, `${label}的节点`)
  maaExpectText(record.task, `${label}的任务`)
  maaExpectText(record.reason, `${label}的原因`)
  maaExpectNumber(record.score, `${label}的得分`)
  maaExpectNumber(record.atMs, `${label}的时间`)
  return record as unknown as MaaFailureArtifact
}

/** 校验运行历史列表载荷。 */
export function validateMaaRunHistoryList(value: unknown): MaaRunHistoryList {
  const record = maaRecord(value, '运行历史列表')
  if (!Array.isArray(record.runs)) throw new Error('运行历史列表格式无效')
  const runs = record.runs.map((run, index) => validateMaaRunHistorySummary(run, `第 ${index + 1} 条运行历史`))
  return { runs }
}

/** 校验单次运行的完整历史载荷。 */
export function validateMaaRunHistory(value: unknown): MaaRunHistory {
  const record = maaRecord(value, '运行历史详情')
  validateMaaRunHistorySummary(record, '运行历史详情')
  if (!Array.isArray(record.events)) throw new Error('运行历史事件列表格式无效')
  const events = record.events.map((entry, index) => {
    const label = `运行历史第 ${index + 1} 条事件`
    const item = maaRecord(entry, label)
    maaExpectNumber(item.atMs, `${label}的时间`, false)
    maaExpectText(item.task, `${label}的任务`, false)
    maaExpectText(item.node, `${label}的节点`, false)
    maaExpectText(item.event, `${label}的事件名`, false)
    maaExpectText(item.tier, `${label}的层级`)
    maaExpectText(item.detail, `${label}的详情`)
    maaExpectNumber(item.score, `${label}的得分`)
    return item as unknown as AutomationTaskLogEntry
  })
  if (!Array.isArray(record.failures)) throw new Error('失败现场列表格式无效')
  const failures = record.failures.map((entry, index) => validateMaaFailureArtifact(entry, `第 ${index + 1} 个失败现场`))
  if (record.eventsTruncated !== undefined && record.eventsTruncated !== null && typeof record.eventsTruncated !== 'boolean') {
    throw new Error('事件截断标记格式无效')
  }
  return {
    ...(record as unknown as MaaRunHistorySummary),
    events,
    failures,
    ...(typeof record.eventsTruncated === 'boolean' ? { eventsTruncated: record.eventsTruncated } : {}),
  }
}

/** 校验失败现场截图：必须与请求的 runId/index 对应，且是受限图片类型的合法 Base64。 */
export function validateMaaFailureFrame(value: unknown, runId: string, index: number): MaaFailureFrame {
  const record = maaRecord(value, '失败现场截图')
  if (record.runId !== runId || record.index !== index) throw new Error('失败现场截图与请求不匹配')
  const mime = record.mime
  if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') throw new Error('失败现场截图格式无效')
  const base64 = record.base64
  if (typeof base64 !== 'string' || base64.length === 0 || base64.length > 3_000_000 || base64.length % 4 !== 0
    || !/^[A-Za-z0-9+/]+={0,2}$/u.test(base64)) {
    throw new Error('失败现场截图内容无效')
  }
  return { runId, index, mime, base64 }
}

const MAA_FAILURE_EVENTS = new Set(['ACTION_FAILED', 'NODE_FAILED', 'TASK_ERROR', 'EXTERNAL_UNSUPPORTED'])

/** 从历史事件统计 node → 次数/失败/循环，用于节点图回放与历史 ×N chip。 */
export function collectMaaHistoryNodes(events: readonly AutomationTaskLogEntry[]): Map<string, MaaHistoryNodeMark> {
  const marks = new Map<string, MaaHistoryNodeMark>()
  for (const entry of events) {
    const node = typeof entry.node === 'string' ? entry.node.trim() : ''
    if (node === '') continue
    const mark = marks.get(node) ?? { count: 0, failed: 0, looped: 0 }
    mark.count += 1
    if (MAA_FAILURE_EVENTS.has(entry.event)) mark.failed += 1
    if (entry.event === 'LOOP_DETECTED') mark.looped += 1
    marks.set(node, mark)
  }
  return marks
}
