const PACKAGE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*){1,12}$/u
const WORKFLOW_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/u
const COMPONENT_CLASS_PATTERN = /^\.?[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$/u

export const WORKFLOW_SURFACES = ['virtual_screen', 'main_screen'] as const
export type WorkflowSurface = (typeof WORKFLOW_SURFACES)[number]

export const WORKFLOW_STEP_ACTIONS = [
  'tap',
  'long_press',
  'swipe',
  'set_text',
  'back',
  'wait',
  'launch',
  'ocr_assert',
  'do_nothing',
  'stop_task',
] as const
export type WorkflowStepAction = (typeof WORKFLOW_STEP_ACTIONS)[number]

export const WORKFLOW_LOCATE_MODES = [
  'ocr_first',
  'a11y_first',
  'ocr_only',
  'a11y_only',
  'coordinate',
  'template_only',
  'template_first',
  'template_and_ocr',
] as const
export type WorkflowLocateMode = (typeof WORKFLOW_LOCATE_MODES)[number]

export const WORKFLOW_OCR_MATCH_MODES = ['exact', 'contains', 'regex'] as const
export type WorkflowOcrMatchMode = (typeof WORKFLOW_OCR_MATCH_MODES)[number]

export const WORKFLOW_FAILURE_POLICIES = ['stop', 'skip', 'pause'] as const
export type WorkflowStepFailurePolicy = (typeof WORKFLOW_FAILURE_POLICIES)[number]

export const WORKFLOW_SWIPE_DIRECTIONS = ['up', 'down', 'left', 'right'] as const
export type WorkflowSwipeDirection = (typeof WORKFLOW_SWIPE_DIRECTIONS)[number]

export const WORKFLOW_RECOGNIZED_SOURCES = ['ocr', 'a11y', 'both', 'coordinate', 'manual'] as const
export type WorkflowRecognizedSource = (typeof WORKFLOW_RECOGNIZED_SOURCES)[number]

export const WORKFLOW_LAST_RUN_STATUSES = ['completed', 'failed', 'cancelled'] as const
export type WorkflowLastRunStatus = (typeof WORKFLOW_LAST_RUN_STATUSES)[number]

export const WORKFLOW_LIVE_RUN_STATUSES = [
  'idle',
  'running',
  'waiting_ai',
  'paused',
  'stopping',
  'completed',
  'failed',
  'cancelled',
] as const
export type WorkflowLiveRunStatus = (typeof WORKFLOW_LIVE_RUN_STATUSES)[number]

export const WORKFLOW_STEP_RUN_STATUSES = [
  'running',
  'completed',
  'skipped',
  'paused',
  'failed',
] as const
export type WorkflowStepRunStatus = (typeof WORKFLOW_STEP_RUN_STATUSES)[number]

export type AutomationWorkflowWriteMode = 'create' | 'update'

export const AUTOMATION_WORKFLOW_LIMITS = {
  schema: 1,
  maxWorkflows: 100,
  maxStepsPerWorkflow: 60,
  maxNameChars: 80,
  maxTitleChars: 100,
  maxDescriptionChars: 500,
  maxTextInputChars: 512,
  maxOcrTextChars: 200,
  maxOcrAlternatives: 15,
  maxContextAnchors: 4,
  waitBeforeMs: { min: 0, max: 30_000 },
  timeoutMs: { min: 500, max: 60_000 },
  settleAfterMs: { min: 0, max: 10_000 },
  retries: { min: 0, max: 5 },
  durationMs: { min: 50, max: 10_000 },
} as const

export interface AccessibilityAutomationPackages {
  packages: string[]
  rulePackages: string[]
  workflowPackages: string[]
  activeVirtualScreenPackage: string | null
}

export interface WorkflowOcrTarget {
  text: string
  alternatives?: string[]
  strictRegion?: boolean
  matchMode: WorkflowOcrMatchMode
  occurrence: number
  preferNearest: boolean
  regionHint: [number, number, number, number] | null
  offsetXRatio: number
  offsetYRatio: number
  contextAnchors: string[]
}

export interface WorkflowNodeSelector {
  viewId: string | null
  text: string | null
  textContains: string | null
  desc: string | null
  className: string | null
}

export interface WorkflowCoordinates {
  x: number | null
  y: number | null
  endX: number | null
  endY: number | null
  normX: number | null
  normY: number | null
  normEndX: number | null
  normEndY: number | null
  direction: WorkflowSwipeDirection | null
  durationMs: number | null
}

export interface WorkflowStepRecordedMeta {
  capturedAtMs: number
  ocrSnippet: string | null
  recognizedBy: WorkflowRecognizedSource
}

export type WorkflowRect = [number, number, number, number]

export interface WorkflowTemplateTarget {
  templates: string[]
  roi?: WorkflowRect | null
  threshold?: number
  greenMask?: boolean
}

export interface WorkflowTemplateImage {
  templateName: string
  width: number
  height: number
  greenMask: boolean
}

export interface WorkflowNextEdge {
  stepId: string
  jumpBack: boolean
}

export interface WorkflowNodePatch {
  patchId: string
  stepId: string
  createdAtMs: number
  summary: string
  candidateTemplate?: WorkflowTemplateImage
  candidateOcrText?: string
  candidateRoi?: WorkflowRect
}

export interface AutomationWorkflowRevision {
  revision: string
  parentRevision: string | null
  createdAtMs: number
  author: 'user' | 'ai_patch' | 'ai_record'
  summary: string
  changedStepIds: string[]
}

export interface AutomationAppQueueConfig {
  packageName: string
  orderedWorkflowIds: string[]
  selectedWorkflowIds: string[]
  homingWorkflowId: string | null
  onFailure: 'homing_and_continue' | 'pause_queue' | 'stop_queue'
  harnessCallable: boolean
  preferredWidth?: number
  preferredHeight?: number
}

export interface VirtualScreenStaticFrame {
  sessionId: string
  packageName: string
  width: number
  height: number
  imageDataUrl: string
  timestampMs: number
}

export interface CropVirtualScreenTemplateOptions {
  packageName?: string
  imageDataUrl?: string
  cropRect: WorkflowRect
  /** 遮罩区域相对于裁剪后的小图。 */
  greenMaskRects?: WorkflowRect[]
  verifyMatch?: boolean
}

export interface VirtualScreenTemplateResult extends WorkflowTemplateImage {
  previewDataUrl: string
  verified: boolean
}

export interface WorkflowStep {
  templateTarget?: WorkflowTemplateTarget | null
  targetOffset?: { x: number; y: number } | null
  nextSteps?: WorkflowNextEdge[]
  maxHits?: number
  onErrorStepId?: string | null
  waitFreezesMs?: number
  separateTarget?: boolean
  aiRecoveryMode?: 'off' | 'manual' | 'auto' | null
  aiMaxSteps?: number | null
  id: string
  title: string
  description: string
  enabled: boolean
  action: WorkflowStepAction
  locateMode: WorkflowLocateMode
  ocrTarget: WorkflowOcrTarget | null
  selector: WorkflowNodeSelector | null
  coordinates: WorkflowCoordinates | null
  textInput: string | null
  submitInput: boolean
  waitBeforeMs: number
  timeoutMs: number
  settleAfterMs: number
  retries: number
  optional: boolean
  onFailure: WorkflowStepFailurePolicy
  expectOcrText: string | null
  expectOcrMatchMode: WorkflowOcrMatchMode
  recordedMeta: WorkflowStepRecordedMeta | null
}

interface WorkflowFlags {
  harnessCallable?: boolean
  isWatchdog?: boolean
  isHoming?: boolean
  revision?: string
}

export interface AutomationWorkflow extends WorkflowFlags {
  aiRecoveryMode?: 'off' | 'manual' | 'auto'
  aiMaxSteps?: number
  aiSavePatch?: boolean
  pendingPatches?: WorkflowNodePatch[]
  schema: 1
  id: string
  name: string
  description: string
  packageName: string
  componentName: string | null
  enabled: boolean
  surface: WorkflowSurface
  autoLoadOnStart: boolean
  screenWidth: number
  screenHeight: number
  createdAtMs: number
  updatedAtMs: number
  lastRunStatus: WorkflowLastRunStatus | null
  lastRunAtMs: number | null
  steps: WorkflowStep[]
}

export interface AutomationWorkflowSummary extends WorkflowFlags {
  aiRecoveryMode?: AutomationWorkflow['aiRecoveryMode']
  hasAiRecovery?: boolean
  id: string
  name: string
  description: string
  packageName: string
  componentName: string | null
  enabled: boolean
  surface: WorkflowSurface
  autoLoadOnStart: boolean
  stepCount: number
  ocrStepCount: number
  createdAtMs: number
  updatedAtMs: number
  lastRunStatus: WorkflowLastRunStatus | null
  lastRunAtMs: number | null
}

export interface AutomationWorkflowList {
  workflows: AutomationWorkflowSummary[]
  corruptCount: number
}

export interface AutomationWorkflowDetail {
  workflow: AutomationWorkflow | null
}

export interface AutomationWorkflowSaveResult {
  workflow: AutomationWorkflow
}

export interface AutomationWorkflowDeleteResult {
  deleted: boolean
}

export interface StartVirtualScreenRecordingOptions extends WorkflowCanvasSize {
  packageName?: string
  workflowName?: string
  startVirtualScreenIfNeeded?: boolean
  showOverlay?: boolean
  openPreview?: boolean
}

export interface StopVirtualScreenRecordingOptions {
  save?: boolean
  workflowName?: string
  description?: string
  discard?: boolean
}

export interface VirtualScreenRecordingState {
  active: boolean
  recordingId: string | null
  sessionId: string | null
  packageName: string | null
  componentName: string | null
  workflowName: string | null
  startedAtMs: number | null
  stepCount: number
  pendingOcrCount: number
  ocrAvailable: boolean
  ocrEngine: string
  lastStepSummary: string | null
  lastFinishedWorkflowId: string | null
  steps: WorkflowStep[]
}

export interface VirtualScreenRecordingStopResult extends VirtualScreenRecordingState {
  workflow: AutomationWorkflow | null
  saved: boolean
}

export interface RunAutomationWorkflowOptions {
  recoverySessionId?: string
  workflowId: string
  showOverlay?: boolean
  startFromStepIndex?: number
}

export interface AutomationWorkflowStepRunOutcome {
  stepIndex: number
  stepId: string
  status: WorkflowStepRunStatus
  matchedBy: string | null
  matchedText: string | null
  resolvedX: number | null
  resolvedY: number | null
  errorCode: string | null
}

export interface AutomationWorkflowRunState {
  revision?: string | null
  queueActive?: boolean
  queuePackageName?: string | null
  queueTotal?: number
  queueCurrentIndex?: number
  queueHomingActive?: boolean
  waitingAi?: boolean
  waitingAiStepId?: string | null
  waitingAiAnchorIds?: string[]
  aiStepsRemaining?: number
  active: boolean
  workflowId: string | null
  status: WorkflowLiveRunStatus
  startedAtMs: number | null
  finishedAtMs: number | null
  startFromStepIndex: number | null
  currentStepIndex: number | null
  lastErrorCode: string | null
  lastErrorMessage: string | null
  steps: AutomationWorkflowStepRunOutcome[]
}

function containsControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true
  }
  return false
}

/** 原生侧要求所有文本字段不含 ISO 控制字符；把用户输入里的换行折叠成单空格。 */
export function sanitizeWorkflowInlineText(value: string, maxChars: number): string {
  let cleaned = ''
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    const code = value.charCodeAt(index)
    if (char === '\r' || char === '\n' || char === '\t') {
      cleaned += ' '
    } else if (code > 0x1f && (code < 0x7f || code > 0x9f)) {
      cleaned += char
    }
  }
  const collapsed = cleaned.replace(/ {2,}/gu, ' ').trim()
  return collapsed.length > maxChars ? collapsed.slice(0, maxChars) : collapsed
}

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label}格式无效`)
  }
  return value as Record<string, unknown>
}

function requireBool(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${label}格式无效`)
  return value
}

function requireInt(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label}取值无效`)
  }
  return value
}

function nullableInt(value: unknown, label: string, min: number, max: number): number | null {
  if (value === null || value === undefined) return null
  return requireInt(value, label, min, max)
}

function requireFinite(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label}取值无效`)
  }
  return value
}

function nullableFinite(value: unknown, label: string, min: number, max: number): number | null {
  if (value === null || value === undefined) return null
  return requireFinite(value, label, min, max)
}

function requireText(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string' || value.length < min || value.length > max || containsControlChar(value)) {
    throw new Error(`${label}无效`)
  }
  return value
}

function nullableText(value: unknown, label: string, min: number, max: number): string | null {
  if (value === null || value === undefined) return null
  return requireText(value, label, min, max)
}

function requireChoice<T extends string>(value: unknown, label: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new Error(`${label}取值无效`)
  }
  return value as T
}

function nullableChoice<T extends string>(value: unknown, label: string, allowed: readonly T[]): T | null {
  if (value === null || value === undefined) return null
  return requireChoice(value, label, allowed)
}

export function assertPackageName(value: unknown, label = '应用包名'): string {
  if (typeof value !== 'string' || value.length < 3 || value.length > 160 || !PACKAGE_NAME_PATTERN.test(value)) {
    throw new Error(`${label}无效`)
  }
  return value
}

function assertPackageList(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${label}格式无效`)
  const result = value.map((item, index) => assertPackageName(item, `${label}第 ${index + 1} 项`))
  if (new Set(result).size !== result.length) throw new Error(`${label}包含重复项`)
  return result
}

export function assertWorkflowId(value: unknown): string {
  if (typeof value !== 'string' || !WORKFLOW_ID_PATTERN.test(value)) {
    throw new Error('工作流标识无效')
  }
  return value
}

export function assertWorkflowWriteMode(value: unknown): AutomationWorkflowWriteMode {
  if (value !== 'create' && value !== 'update') throw new Error('工作流写入方式必须是 create 或 update')
  return value
}

function validateOcrTarget(value: unknown, label: string): WorkflowOcrTarget {
  const record = asObject(value, label)
  const text = requireText(record.text, `${label}识别文本`, 1, AUTOMATION_WORKFLOW_LIMITS.maxOcrTextChars)
  if (text.trim() === '') throw new Error(`${label}识别文本不能为空`)
  const matchMode = requireChoice(record.matchMode ?? 'contains', `${label}匹配模式`, WORKFLOW_OCR_MATCH_MODES)
  const occurrence = requireInt(record.occurrence ?? 0, `${label}序号`, -1, Number.MAX_SAFE_INTEGER)
  const preferNearest = requireBool(record.preferNearest ?? true, `${label}就近匹配`)
  let regionHint: [number, number, number, number] | null = null
  if (record.regionHint !== null && record.regionHint !== undefined) {
    if (!Array.isArray(record.regionHint) || record.regionHint.length !== 4) {
      throw new Error(`${label}区域提示格式无效`)
    }
    const coords = record.regionHint.map(item => requireFinite(item, `${label}区域提示`, 0, 1))
    if (coords[0] > coords[2] || coords[1] > coords[3]) throw new Error(`${label}区域提示范围无效`)
    regionHint = [coords[0], coords[1], coords[2], coords[3]]
  }
  const strictRegion = requireBool(record.strictRegion ?? false, `${label}仅限选区`)
  if (strictRegion && (!regionHint || regionHint[0] >= regionHint[2] || regionHint[1] >= regionHint[3])) {
    throw new Error(`${label}需要非空识别区域`)
  }
  const alternatives = boundedArray(record.alternatives ?? [], AUTOMATION_WORKFLOW_LIMITS.maxOcrAlternatives, `${label}候选文字`)
    .map(item => requireText(item, `${label}候选文字`, 1, AUTOMATION_WORKFLOW_LIMITS.maxOcrTextChars))
  if ([text, ...alternatives].some(item => !item.replace(/[\u200b-\u200d\u2060\ufeff]/gu, '').trim())) {
    throw new Error(`${label}识别文字不能为空`)
  }
  const offsetXRatio = requireFinite(record.offsetXRatio ?? 0, `${label}横向偏移`, -0.5, 0.5)
  const offsetYRatio = requireFinite(record.offsetYRatio ?? 0, `${label}纵向偏移`, -0.5, 0.5)
  const rawAnchors = record.contextAnchors ?? []
  if (!Array.isArray(rawAnchors) || rawAnchors.length > AUTOMATION_WORKFLOW_LIMITS.maxContextAnchors) {
    throw new Error(`${label}上下文锚点数量无效`)
  }
  const contextAnchors = rawAnchors.map((item, index) => {
    const anchor = requireText(item, `${label}第 ${index + 1} 个上下文锚点`, 1, 24)
    if (anchor.trim() === '') throw new Error(`${label}第 ${index + 1} 个上下文锚点不能为空`)
    return anchor
  })
  return {
    text,
    ...(alternatives.length > 0 ? { alternatives } : {}),
    ...(strictRegion ? { strictRegion } : {}),
    matchMode,
    occurrence,
    preferNearest,
    regionHint,
    offsetXRatio,
    offsetYRatio,
    contextAnchors,
  }
}

function validateNodeSelector(value: unknown, label: string): WorkflowNodeSelector {
  const record = asObject(value, label)
  const selector: WorkflowNodeSelector = {
    viewId: nullableText(record.viewId, `${label}视图标识`, 1, 256),
    text: nullableText(record.text, `${label}节点文本`, 1, 200),
    textContains: nullableText(record.textContains, `${label}节点包含文本`, 1, 200),
    desc: nullableText(record.desc, `${label}节点描述`, 1, 200),
    className: nullableText(record.className, `${label}节点类名`, 1, 256),
  }
  if (
    selector.viewId === null &&
    selector.text === null &&
    selector.textContains === null &&
    selector.desc === null &&
    selector.className === null
  ) {
    throw new Error(`${label}至少需要一个条件`)
  }
  return selector
}

function validateCoordinates(value: unknown, label: string): WorkflowCoordinates {
  const record = asObject(value, label)
  const coordinates: WorkflowCoordinates = {
    x: nullableInt(record.x, `${label} X`, 0, Number.MAX_SAFE_INTEGER),
    y: nullableInt(record.y, `${label} Y`, 0, Number.MAX_SAFE_INTEGER),
    endX: nullableInt(record.endX, `${label}终点 X`, 0, Number.MAX_SAFE_INTEGER),
    endY: nullableInt(record.endY, `${label}终点 Y`, 0, Number.MAX_SAFE_INTEGER),
    normX: nullableFinite(record.normX, `${label}相对 X`, 0, 1),
    normY: nullableFinite(record.normY, `${label}相对 Y`, 0, 1),
    normEndX: nullableFinite(record.normEndX, `${label}终点相对 X`, 0, 1),
    normEndY: nullableFinite(record.normEndY, `${label}终点相对 Y`, 0, 1),
    direction: nullableChoice(record.direction, `${label}滑动方向`, WORKFLOW_SWIPE_DIRECTIONS),
    durationMs: nullableInt(
      record.durationMs,
      `${label}持续时长`,
      AUTOMATION_WORKFLOW_LIMITS.durationMs.min,
      AUTOMATION_WORKFLOW_LIMITS.durationMs.max,
    ),
  }
  if (
    (coordinates.x === null) !== (coordinates.y === null) ||
    (coordinates.endX === null) !== (coordinates.endY === null) ||
    (coordinates.normX === null) !== (coordinates.normY === null) ||
    (coordinates.normEndX === null) !== (coordinates.normEndY === null)
  ) {
    throw new Error(`${label}坐标必须成对提供`)
  }
  return coordinates
}

function validateRecordedMeta(value: unknown, label: string): WorkflowStepRecordedMeta {
  const record = asObject(value, label)
  return {
    capturedAtMs: requireInt(record.capturedAtMs, `${label}采集时间`, 0, Number.MAX_SAFE_INTEGER),
    ocrSnippet: nullableText(record.ocrSnippet, `${label}识别摘要`, 0, AUTOMATION_WORKFLOW_LIMITS.maxOcrTextChars),
    recognizedBy: requireChoice(record.recognizedBy, `${label}识别来源`, WORKFLOW_RECOGNIZED_SOURCES),
  }
}

export function assertWorkflowRevision(value: unknown): string {
  if (typeof value !== 'string' || !/^r[1-9][0-9]{0,8}$/u.test(value)) throw new Error('工作流修订号无效')
  return value
}

function flags(record: Record<string, unknown>): WorkflowFlags {
  return {
    harnessCallable: requireBool(record.harnessCallable ?? false, '外部调用授权'),
    isWatchdog: requireBool(record.isWatchdog ?? false, '弹窗守护标记'),
    isHoming: requireBool(record.isHoming ?? false, '归位标记'),
    revision: assertWorkflowRevision(record.revision ?? 'r1'),
  }
}

function boundedArray(value: unknown, max: number, label: string): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`${label}数量无效`)
  return value
}

function uniqueIds(value: unknown, max: number, label: string): string[] {
  const ids = boundedArray(value, max, label).map(assertWorkflowId)
  if (new Set(ids).size !== ids.length) throw new Error(`${label}包含重复项`)
  return ids
}

function rectangle(value: unknown, max = 1): WorkflowRect {
  const rect = boundedArray(value, 4, '区域').map(v => requireFinite(v, '区域边界', 0, max))
  if (rect.length !== 4 || rect[0] >= rect[2] || rect[1] >= rect[3]) throw new Error('区域范围无效')
  return [rect[0], rect[1], rect[2], rect[3]]
}

export function templateName(value: unknown) {
  if (typeof value !== 'string' || !/^tpl_[0-9a-f]{12}\.png$/u.test(value)) throw new Error('模板名称无效')
  return value
}

function templateImage(value: unknown): WorkflowTemplateImage {
  const image = asObject(value, '模板图')
  return {
    templateName: templateName(image.templateName),
    width: requireInt(image.width, '模板宽度', 1, 2048),
    height: requireInt(image.height, '模板高度', 1, 2048),
    greenMask: requireBool(image.greenMask ?? false, '绿幕遮罩'),
  }
}

function templateTarget(value: unknown): WorkflowTemplateTarget | null {
  if (value == null) return null
  const target = asObject(value, '模板目标')
  const templates = boundedArray(target.templates, 8, '模板').map(templateName)
  if (!templates.length || templates.length !== new Set(templates).size) throw new Error('模板不能为空或重复')
  return {
    templates,
    roi: target.roi == null ? null : rectangle(target.roi),
    threshold: requireFinite(target.threshold ?? 0.82, '模板阈值', 0.5, 0.99),
    greenMask: requireBool(target.greenMask ?? false, '绿幕遮罩'),
  }
}

function nodePatch(value: unknown): WorkflowNodePatch {
  const record = asObject(value, '候选补丁')
  const patch: WorkflowNodePatch = {
    patchId: assertWorkflowId(record.patchId), stepId: assertWorkflowId(record.stepId),
    createdAtMs: requireInt(record.createdAtMs, '补丁时间', 0, Number.MAX_SAFE_INTEGER),
    summary: requireText(record.summary, '补丁摘要', 1, 500),
  }
  if (record.candidateTemplate != null) patch.candidateTemplate = templateImage(record.candidateTemplate)
  if (record.candidateRoi != null) patch.candidateRoi = rectangle(record.candidateRoi)
  if (record.candidateOcrText != null) {
    patch.candidateOcrText = requireText(record.candidateOcrText, '候选识别文字', 1, 200)
    if (!patch.candidateOcrText.trim()) throw new Error('候选识别文字不能为空')
  }
  if (!patch.candidateTemplate && !patch.candidateOcrText && !patch.candidateRoi) throw new Error('候选补丁内容为空')
  return patch
}

export function validateWorkflowStep(value: unknown, index = 0): WorkflowStep {
  const label = `工作流第 ${index + 1} 步`
  const record = asObject(value, label)
  const id = assertWorkflowId(record.id)
  const title = requireText(record.title, `${label}标题`, 1, AUTOMATION_WORKFLOW_LIMITS.maxTitleChars)
  const description = requireText(record.description ?? '', `${label}描述`, 0, AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars)
  const enabled = requireBool(record.enabled ?? true, `${label}启用状态`)
  const action = requireChoice(record.action, `${label}动作`, WORKFLOW_STEP_ACTIONS)
  const locateMode = requireChoice(record.locateMode ?? 'coordinate', `${label}定位方式`, WORKFLOW_LOCATE_MODES)
  const template = templateTarget(record.templateTarget)
  if (locateMode.startsWith('template_') && !template) throw new Error(`${label}缺少模板目标`)
  const offset = record.targetOffset == null ? null : asObject(record.targetOffset, '目标偏移')
  const nextSteps = boundedArray(record.nextSteps ?? [], 60, '后续节点').map(item => {
    const edge = asObject(item, '后续节点')
    return { stepId: assertWorkflowId(edge.stepId), jumpBack: requireBool(edge.jumpBack ?? false, '返回父节点') }
  })
  if (new Set(nextSteps.map(edge => edge.stepId)).size !== nextSteps.length) throw new Error('后续节点不能重复')
  const ocrTarget = record.ocrTarget === null || record.ocrTarget === undefined
    ? null
    : validateOcrTarget(record.ocrTarget, `${label} OCR 目标`)
  if (locateMode === 'template_and_ocr' && !ocrTarget?.strictRegion) throw new Error(`${label}模板与文字复核需要框选识别区域`)
  const selector = record.selector === null || record.selector === undefined
    ? null
    : validateNodeSelector(record.selector, `${label}无障碍选择器`)
  const coordinates = record.coordinates === null || record.coordinates === undefined
    ? null
    : validateCoordinates(record.coordinates, `${label}坐标`)
  const textInput = nullableText(record.textInput, `${label}输入文本`, 0, AUTOMATION_WORKFLOW_LIMITS.maxTextInputChars)
  const submitInput = requireBool(record.submitInput ?? false, `${label}提交回车`)
  const waitBeforeMs = requireInt(
    record.waitBeforeMs ?? 0,
    `${label}前置等待`,
    AUTOMATION_WORKFLOW_LIMITS.waitBeforeMs.min,
    AUTOMATION_WORKFLOW_LIMITS.waitBeforeMs.max,
  )
  const timeoutMs = requireInt(
    record.timeoutMs ?? 8000,
    `${label}等待超时`,
    AUTOMATION_WORKFLOW_LIMITS.timeoutMs.min,
    AUTOMATION_WORKFLOW_LIMITS.timeoutMs.max,
  )
  const settleAfterMs = requireInt(
    record.settleAfterMs ?? 500,
    `${label}后置稳定`,
    AUTOMATION_WORKFLOW_LIMITS.settleAfterMs.min,
    AUTOMATION_WORKFLOW_LIMITS.settleAfterMs.max,
  )
  const retries = requireInt(
    record.retries ?? 1,
    `${label}重试次数`,
    AUTOMATION_WORKFLOW_LIMITS.retries.min,
    AUTOMATION_WORKFLOW_LIMITS.retries.max,
  )
  const optional = requireBool(record.optional ?? false, `${label}可选标记`)
  const onFailure = requireChoice(record.onFailure ?? 'stop', `${label}失败策略`, WORKFLOW_FAILURE_POLICIES)
  const expectOcrText = nullableText(record.expectOcrText, `${label}完成校验文字`, 0, AUTOMATION_WORKFLOW_LIMITS.maxOcrTextChars)
  const expectOcrMatchMode = requireChoice(record.expectOcrMatchMode ?? 'contains', `${label}校验匹配模式`, WORKFLOW_OCR_MATCH_MODES)
  const recordedMeta = record.recordedMeta === null || record.recordedMeta === undefined
    ? null
    : validateRecordedMeta(record.recordedMeta, `${label}录制元数据`)

  if (action === 'set_text' && (textInput === null || textInput === '')) {
    throw new Error(`${label}输入文字步骤必须填写要输入的文本`)
  }
  if ((action === 'ocr_assert' || locateMode === 'ocr_only') && ocrTarget === null) {
    throw new Error(`${label}需要填写 OCR 识别目标`)
  }
  if (locateMode === 'a11y_only' && (action === 'tap' || action === 'long_press') && selector === null) {
    throw new Error(`${label}仅无障碍定位时需要填写无障碍选择器`)
  }
  if (
    action === 'swipe' &&
    (coordinates === null ||
      (coordinates.direction === null &&
        ((coordinates.x === null && coordinates.normX === null) ||
          (coordinates.endX === null && coordinates.normEndX === null))))
  ) {
    throw new Error(`${label}滑动步骤需要方向或起止坐标`)
  }

  return {
    id,
    title,
    description,
    enabled,
    action,
    locateMode,
    ocrTarget,
    selector,
    coordinates,
    textInput,
    submitInput,
    waitBeforeMs,
    timeoutMs,
    settleAfterMs,
    retries,
    optional,
    onFailure,
    expectOcrText,
    expectOcrMatchMode,
    recordedMeta,
    templateTarget: template,
    targetOffset: offset && { x: requireInt(offset.x, '横向偏移', -16384, 16384), y: requireInt(offset.y, '纵向偏移', -16384, 16384) },
    nextSteps,
    maxHits: requireInt(record.maxHits ?? 1, '执行上限', 1, 99),
    onErrorStepId: record.onErrorStepId == null ? null : assertWorkflowId(record.onErrorStepId),
    separateTarget: requireBool(record.separateTarget ?? false, '独立点击位置'),
    aiRecoveryMode: record.aiRecoveryMode == null ? null : requireChoice(record.aiRecoveryMode, '节点接手方式', ['off', 'manual', 'auto'] as const),
    aiMaxSteps: record.aiMaxSteps == null ? null : requireInt(record.aiMaxSteps, '节点接手步数上限', 1, 10),
    waitFreezesMs: requireInt(record.waitFreezesMs ?? 0, '画面稳定等待', 0, 5000),
  }
}

export function assertAutomationWorkflowInput(value: unknown): AutomationWorkflow {
  const record = asObject(value, '自动化工作流')
  const schema = requireInt(record.schema ?? 1, '工作流版本', 1, 1) as 1
  const id = assertWorkflowId(record.id)
  const name = requireText(record.name, '工作流名称', 1, AUTOMATION_WORKFLOW_LIMITS.maxNameChars)
  const description = requireText(record.description ?? '', '工作流描述', 0, AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars)
  const packageName = assertPackageName(record.packageName, '工作流目标应用')
  const componentName = nullableText(record.componentName, '工作流目标组件', 1, 512)
  if (componentName !== null) {
    const slash = componentName.indexOf('/')
    if (!componentName.startsWith(`${packageName}/`) || !COMPONENT_CLASS_PATTERN.test(componentName.slice(slash + 1))) {
      throw new Error('工作流目标组件格式无效')
    }
  }
  const enabled = requireBool(record.enabled ?? true, '工作流启用状态')
  const surface = requireChoice(record.surface ?? 'virtual_screen', '工作流执行面', WORKFLOW_SURFACES)
  const autoLoadOnStart = requireBool(record.autoLoadOnStart ?? true, '自动加载目标应用')
  const screenWidth = requireInt(record.screenWidth ?? 0, '录制屏幕宽度', 0, Number.MAX_SAFE_INTEGER)
  const screenHeight = requireInt(record.screenHeight ?? 0, '录制屏幕高度', 0, Number.MAX_SAFE_INTEGER)
  const createdAtMs = requireInt(record.createdAtMs ?? 0, '创建时间', 0, Number.MAX_SAFE_INTEGER)
  const updatedAtMs = requireInt(record.updatedAtMs ?? 0, '更新时间', 0, Number.MAX_SAFE_INTEGER)
  const lastRunStatus = nullableChoice(record.lastRunStatus, '上次运行状态', WORKFLOW_LAST_RUN_STATUSES)
  const lastRunAtMs = nullableInt(record.lastRunAtMs, '上次运行时间', 0, Number.MAX_SAFE_INTEGER)
  if (!Array.isArray(record.steps) || record.steps.length === 0 || record.steps.length > AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow) {
    throw new Error(`工作流步骤数量必须在 1 到 ${AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow} 之间`)
  }
  const steps = record.steps.map((item, index) => validateWorkflowStep(item, index))
  if (new Set(steps.map(step => step.id)).size !== steps.length) {
    throw new Error('工作流步骤标识不能重复')
  }
  const ids = new Set(steps.map(step => step.id))
  for (const step of steps) {
    if (step.nextSteps?.some(edge => !ids.has(edge.stepId)) || (step.onErrorStepId && !ids.has(step.onErrorStepId))) {
      throw new Error('工作流引用了不存在的节点')
    }
  }
  const pendingPatches = boundedArray(record.pendingPatches ?? [], 60, '候选补丁').map(nodePatch)
  if (pendingPatches.some(patch => !ids.has(patch.stepId)) ||
      new Set(pendingPatches.map(patch => patch.patchId)).size !== pendingPatches.length) throw new Error('候选补丁标识或节点无效')
  return {
    ...flags(record),
    aiRecoveryMode: requireChoice(record.aiRecoveryMode ?? 'off', '接手方式', ['off', 'manual', 'auto'] as const),
    aiMaxSteps: requireInt(record.aiMaxSteps ?? 3, '接手步数上限', 1, 10),
    aiSavePatch: requireBool(record.aiSavePatch ?? false, '保存候选补丁'),
    pendingPatches,
    schema,
    id,
    name,
    description,
    packageName,
    componentName,
    enabled,
    surface,
    autoLoadOnStart,
    screenWidth,
    screenHeight,
    createdAtMs,
    updatedAtMs,
    lastRunStatus,
    lastRunAtMs,
    steps,
  }
}

export function validateAccessibilityAutomationPackages(value: unknown): AccessibilityAutomationPackages {
  const record = asObject(value, '自动化应用清单')
  const activeRaw = record.activeVirtualScreenPackage
  const activeVirtualScreenPackage = activeRaw === null || activeRaw === undefined
    ? null
    : assertPackageName(activeRaw, '当前副屏应用包名')
  return {
    packages: assertPackageList(record.packages, '自动化候选应用'),
    rulePackages: assertPackageList(record.rulePackages, '已保存规则应用'),
    workflowPackages: assertPackageList(record.workflowPackages, '已保存工作流应用'),
    activeVirtualScreenPackage,
  }
}

function validateWorkflowSummary(value: unknown, index: number): AutomationWorkflowSummary {
  const label = `工作流摘要第 ${index + 1} 项`
  const record = asObject(value, label)
  return {
    ...flags(record),
    aiRecoveryMode: requireChoice(record.aiRecoveryMode ?? 'off', '接手方式', ['off', 'manual', 'auto'] as const),
    hasAiRecovery: requireBool(record.hasAiRecovery ?? (record.aiRecoveryMode != null && record.aiRecoveryMode !== 'off'), '节点接手状态'),
    id: assertWorkflowId(record.id),
    name: requireText(record.name, `${label}名称`, 1, AUTOMATION_WORKFLOW_LIMITS.maxNameChars),
    description: requireText(record.description ?? '', `${label}描述`, 0, AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars),
    packageName: assertPackageName(record.packageName, `${label}包名`),
    componentName: nullableText(record.componentName, `${label}组件`, 1, 512),
    enabled: requireBool(record.enabled, `${label}启用状态`),
    surface: requireChoice(record.surface, `${label}执行面`, WORKFLOW_SURFACES),
    autoLoadOnStart: requireBool(record.autoLoadOnStart, `${label}自动加载`),
    stepCount: requireInt(record.stepCount, `${label}步骤数`, 0, AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow),
    ocrStepCount: requireInt(record.ocrStepCount, `${label} OCR 步骤数`, 0, AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow),
    createdAtMs: requireInt(record.createdAtMs, `${label}创建时间`, 0, Number.MAX_SAFE_INTEGER),
    updatedAtMs: requireInt(record.updatedAtMs, `${label}更新时间`, 0, Number.MAX_SAFE_INTEGER),
    lastRunStatus: nullableChoice(record.lastRunStatus, `${label}上次状态`, WORKFLOW_LAST_RUN_STATUSES),
    lastRunAtMs: nullableInt(record.lastRunAtMs, `${label}上次时间`, 0, Number.MAX_SAFE_INTEGER),
  }
}

export function validateAutomationWorkflowList(value: unknown): AutomationWorkflowList {
  const record = asObject(value, '工作流列表')
  if (!Array.isArray(record.workflows)) throw new Error('工作流列表格式无效')
  return {
    workflows: record.workflows.map((item, index) => validateWorkflowSummary(item, index)),
    corruptCount: requireInt(record.corruptCount, '损坏工作流计数', 0, Number.MAX_SAFE_INTEGER),
  }
}

export function validateAutomationWorkflowDetail(value: unknown): AutomationWorkflowDetail {
  const record = asObject(value, '工作流详情')
  return {
    workflow: record.workflow === null || record.workflow === undefined
      ? null
      : assertAutomationWorkflowInput(record.workflow),
  }
}

export function validateAutomationWorkflowSaveResult(value: unknown): AutomationWorkflowSaveResult {
  const record = asObject(value, '工作流保存结果')
  return { workflow: assertAutomationWorkflowInput(record.workflow) }
}

export function validateAutomationWorkflowDeleteResult(value: unknown): AutomationWorkflowDeleteResult {
  const record = asObject(value, '工作流删除结果')
  return { deleted: requireBool(record.deleted, '工作流删除状态') }
}

export function validateVirtualScreenRecordingState(value: unknown): VirtualScreenRecordingState {
  const record = asObject(value, '副屏录制状态')
  if (!Array.isArray(record.steps)) throw new Error('副屏录制步骤格式无效')
  return {
    active: requireBool(record.active, '副屏录制运行状态'),
    recordingId: nullableText(record.recordingId, '录制标识', 1, 64),
    sessionId: nullableText(record.sessionId, '录制副屏会话', 1, 128),
    packageName: record.packageName === null || record.packageName === undefined
      ? null
      : assertPackageName(record.packageName, '录制应用包名'),
    componentName: nullableText(record.componentName, '录制组件', 1, 512),
    workflowName: nullableText(record.workflowName, '录制工作流名称', 1, AUTOMATION_WORKFLOW_LIMITS.maxNameChars),
    startedAtMs: nullableInt(record.startedAtMs, '录制开始时间', 0, Number.MAX_SAFE_INTEGER),
    stepCount: requireInt(record.stepCount, '录制步骤数', 0, AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow),
    pendingOcrCount: requireInt(record.pendingOcrCount, '待完成识别数', 0, Number.MAX_SAFE_INTEGER),
    ocrAvailable: requireBool(record.ocrAvailable, 'OCR 可用状态'),
    ocrEngine: requireText(record.ocrEngine, 'OCR 引擎名', 1, 64),
    lastStepSummary: nullableText(record.lastStepSummary, '最近录制步骤', 0, 200),
    lastFinishedWorkflowId: record.lastFinishedWorkflowId === null || record.lastFinishedWorkflowId === undefined
      ? null
      : assertWorkflowId(record.lastFinishedWorkflowId),
    steps: record.steps.map((item, index) => validateWorkflowStep(item, index)),
  }
}

export function validateVirtualScreenRecordingStopResult(value: unknown): VirtualScreenRecordingStopResult {
  const record = asObject(value, '停止副屏录制结果')
  return {
    ...validateVirtualScreenRecordingState(record),
    workflow: record.workflow === null || record.workflow === undefined
      ? null
      : assertAutomationWorkflowInput(record.workflow),
    saved: requireBool(record.saved, '录制保存状态'),
  }
}

export function validateAutomationWorkflowRunState(value: unknown): AutomationWorkflowRunState {
  const record = asObject(value, '工作流运行状态')
  if (!Array.isArray(record.steps)) throw new Error('工作流运行步骤格式无效')
  return {
    revision: record.revision == null ? null : assertWorkflowRevision(record.revision),
    queueActive: requireBool(record.queueActive ?? false, '队列运行状态'),
    queuePackageName: record.queuePackageName == null ? null : assertPackageName(record.queuePackageName),
    queueTotal: requireInt(record.queueTotal ?? 0, '队列任务数', 0, 100),
    queueCurrentIndex: requireInt(record.queueCurrentIndex ?? 0, '当前队列序号', 0, 99),
    queueHomingActive: requireBool(record.queueHomingActive ?? false, '队列归位状态'),
    waitingAi: requireBool(record.waitingAi ?? false, '等待接手状态'),
    waitingAiStepId: record.waitingAiStepId == null ? null : assertWorkflowId(record.waitingAiStepId),
    waitingAiAnchorIds: uniqueIds(record.waitingAiAnchorIds ?? [], 60, '下游锚点'),
    aiStepsRemaining: requireInt(record.aiStepsRemaining ?? 0, '剩余接手步数', 0, 10),
    active: requireBool(record.active, '工作流运行中状态'),
    workflowId: record.workflowId === null || record.workflowId === undefined
      ? null
      : assertWorkflowId(record.workflowId),
    status: requireChoice(record.status, '工作流运行状态', WORKFLOW_LIVE_RUN_STATUSES),
    startedAtMs: nullableInt(record.startedAtMs, '运行开始时间', 0, Number.MAX_SAFE_INTEGER),
    finishedAtMs: nullableInt(record.finishedAtMs, '运行结束时间', 0, Number.MAX_SAFE_INTEGER),
    startFromStepIndex: nullableInt(record.startFromStepIndex, '运行起点步骤', 0, AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow),
    currentStepIndex: nullableInt(record.currentStepIndex, '当前步骤序号', 0, AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow),
    lastErrorCode: nullableText(record.lastErrorCode, '错误码', 1, 128),
    lastErrorMessage: nullableText(record.lastErrorMessage, '错误说明', 1, 500),
    steps: record.steps.map((item, index) => {
      const label = `工作流运行结果第 ${index + 1} 项`
      const entry = asObject(item, label)
      return {
        stepIndex: requireInt(entry.stepIndex, `${label}序号`, 0, AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow),
        stepId: assertWorkflowId(entry.stepId),
        status: requireChoice(entry.status, `${label}状态`, WORKFLOW_STEP_RUN_STATUSES),
        matchedBy: nullableText(entry.matchedBy, `${label}匹配方式`, 1, 32),
        matchedText: nullableText(entry.matchedText, `${label}命中文字`, 0, 200),
        resolvedX: nullableInt(entry.resolvedX, `${label}命中 X`, 0, Number.MAX_SAFE_INTEGER),
        resolvedY: nullableInt(entry.resolvedY, `${label}命中 Y`, 0, Number.MAX_SAFE_INTEGER),
        errorCode: nullableText(entry.errorCode, `${label}错误码`, 1, 128),
      }
    }),
  }
}

export function assertStartVirtualScreenRecordingOptions(
  options?: StartVirtualScreenRecordingOptions,
): StartVirtualScreenRecordingOptions {
  if (options === undefined) return {}
  const record = asObject(options, '开始副屏录制参数')
  const payload: StartVirtualScreenRecordingOptions = workflowCanvasSize(options)
  if (record.packageName !== undefined) payload.packageName = assertPackageName(record.packageName, '录制目标应用')
  if (record.workflowName !== undefined) {
    payload.workflowName = requireText(record.workflowName, '工作流名称', 1, AUTOMATION_WORKFLOW_LIMITS.maxNameChars)
  }
  if (record.startVirtualScreenIfNeeded !== undefined) {
    payload.startVirtualScreenIfNeeded = requireBool(record.startVirtualScreenIfNeeded, '自动启动副屏开关')
  }
  if (record.showOverlay !== undefined) payload.showOverlay = requireBool(record.showOverlay, '显示悬浮副屏开关')
  if (record.openPreview !== undefined) payload.openPreview = requireBool(record.openPreview, '打开副屏预览开关')
  return payload
}

export function assertStopVirtualScreenRecordingOptions(
  options?: StopVirtualScreenRecordingOptions,
): StopVirtualScreenRecordingOptions {
  if (options === undefined) return {}
  const record = asObject(options, '停止副屏录制参数')
  const payload: StopVirtualScreenRecordingOptions = {}
  if (record.save !== undefined) payload.save = requireBool(record.save, '保存录制开关')
  if (record.workflowName !== undefined) {
    payload.workflowName = requireText(record.workflowName, '工作流名称', 1, AUTOMATION_WORKFLOW_LIMITS.maxNameChars)
  }
  if (record.description !== undefined) {
    payload.description = requireText(record.description, '工作流描述', 0, AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars)
  }
  if (record.discard !== undefined) payload.discard = requireBool(record.discard, '放弃录制开关')
  return payload
}

export function assertRunAutomationWorkflowOptions(
  options: RunAutomationWorkflowOptions,
): RunAutomationWorkflowOptions {
  const record = asObject(options, '执行工作流参数')
  const payload: RunAutomationWorkflowOptions = {
    workflowId: assertWorkflowId(record.workflowId),
  }
  if (record.showOverlay !== undefined) payload.showOverlay = requireBool(record.showOverlay, '执行时显示副屏悬浮窗')
  if (record.recoverySessionId !== undefined) payload.recoverySessionId = workflowSessionId(record.recoverySessionId)
  if (record.startFromStepIndex !== undefined) {
    payload.startFromStepIndex = requireInt(
      record.startFromStepIndex,
      '起始步骤序号',
      0,
      AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow - 1,
    )
  }
  return payload
}

export function createWorkflowId(prefix = 'wf'): string {
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10)
  return `${prefix}-${Date.now().toString(36)}-${random}`
}

export function createBlankWorkflowStep(index: number): WorkflowStep {
  return {
    templateTarget: null, targetOffset: null, nextSteps: [], maxHits: 1, onErrorStepId: null, waitFreezesMs: 0,
    id: createWorkflowId('step'),
    title: `步骤 ${index + 1}`,
    description: '',
    enabled: true,
    action: 'tap',
    locateMode: 'ocr_first',
    ocrTarget: {
      text: '',
      matchMode: 'contains',
      occurrence: 0,
      preferNearest: true,
      regionHint: null,
      offsetXRatio: 0,
      offsetYRatio: 0,
      contextAnchors: [],
    },
    selector: null,
    coordinates: null,
    textInput: null,
    submitInput: false,
    waitBeforeMs: 300,
    timeoutMs: 8000,
    settleAfterMs: 500,
    retries: 1,
    optional: false,
    onFailure: 'stop',
    expectOcrText: null,
    expectOcrMatchMode: 'contains',
    recordedMeta: {
      capturedAtMs: Date.now(),
      ocrSnippet: null,
      recognizedBy: 'manual',
    },
  }
}

export function createBlankWorkflow(packageName: string): AutomationWorkflow {
  const now = Date.now()
  return {
    schema: 1,
    harnessCallable: false, isWatchdog: false, isHoming: false, revision: 'r1',
    aiRecoveryMode: 'off', aiMaxSteps: 3, aiSavePatch: false, pendingPatches: [],
    id: createWorkflowId('wf'),
    name: '新建工作流',
    description: '',
    packageName,
    componentName: null,
    enabled: true,
    surface: 'virtual_screen',
    autoLoadOnStart: true,
    screenWidth: 0,
    screenHeight: 0,
    createdAtMs: now,
    updatedAtMs: now,
    lastRunStatus: null,
    lastRunAtMs: null,
    steps: [createBlankWorkflowStep(0)],
  }
}

export function validateWorkflowRevisions(value: unknown): { revisions: AutomationWorkflowRevision[] } {
  const record = asObject(value, '工作流修订列表')
  return { revisions: boundedArray(record.revisions, 20, '工作流修订').map(item => {
    const row = asObject(item, '工作流修订')
    return {
      revision: assertWorkflowRevision(row.revision),
      parentRevision: row.parentRevision == null ? null : assertWorkflowRevision(row.parentRevision),
      createdAtMs: requireInt(row.createdAtMs, '修订时间', 0, Number.MAX_SAFE_INTEGER),
      author: requireChoice(row.author, '修订来源', ['user', 'ai_patch', 'ai_record'] as const),
      summary: requireText(row.summary, '修订摘要', 1, 500),
      changedStepIds: uniqueIds(row.changedStepIds, 120, '变化节点'),
    }
  }) }
}

export function assertAppQueue(value: unknown): AutomationAppQueueConfig {
  const record = asObject(value, '应用队列')
  const orderedWorkflowIds = uniqueIds(record.orderedWorkflowIds, 100, '队列顺序')
  const selectedWorkflowIds = uniqueIds(record.selectedWorkflowIds, 100, '已选工作流')
  if (selectedWorkflowIds.some(id => !orderedWorkflowIds.includes(id))) throw new Error('选中项不在队列中')
  const preferredWidth = requireInt(record.preferredWidth ?? 0, '应用副屏默认宽度', 0, 2560)
  const preferredHeight = requireInt(record.preferredHeight ?? 0, '应用副屏默认高度', 0, 2560)
  if ((preferredWidth === 0) !== (preferredHeight === 0)) throw new Error('应用副屏默认尺寸必须成对设置')
  if (preferredWidth > 0 && (preferredWidth < 320 || preferredHeight < 320 || preferredWidth * preferredHeight > 2_073_600)) {
    throw new Error('应用副屏默认尺寸无效')
  }
  return {
    packageName: assertPackageName(record.packageName), orderedWorkflowIds, selectedWorkflowIds,
    homingWorkflowId: record.homingWorkflowId == null ? null : assertWorkflowId(record.homingWorkflowId),
    onFailure: requireChoice(record.onFailure ?? 'homing_and_continue', '队列失败策略', ['homing_and_continue', 'pause_queue', 'stop_queue'] as const),
    harnessCallable: requireBool(record.harnessCallable ?? false, '队列外部调用授权'),
    ...(preferredWidth > 0 ? { preferredWidth, preferredHeight } : {}),
  }
}

export function validateAppQueue(value: unknown) {
  return { config: assertAppQueue(asObject(value, '应用队列结果').config) }
}

export function assertPatchAction(value: unknown) {
  return requireChoice(value, '补丁操作', ['merge', 'discard'] as const)
}

export interface WorkflowCanvasSize {
  screenWidth?: number
  screenHeight?: number
}

/** 未录制尺寸的旧草稿仍跟随副屏设置；禁止部分覆盖或把大画布悄悄裁扁。 */
export function workflowCanvasSize({ screenWidth, screenHeight }: WorkflowCanvasSize): WorkflowCanvasSize {
  const w = requireInt(screenWidth ?? 0, '副屏画布宽度', 0, 1440)
  const h = requireInt(screenHeight ?? 0, '副屏画布高度', 0, 2560)
  if (w === 0 && h === 0) return {}
  if (w < 320 || h < 320 || w * h > 2_073_600) throw new Error('副屏画布尺寸无效')
  return { screenWidth: w, screenHeight: h }
}

export function optionalWorkflowFlag(value: unknown) {
  return value === undefined ? undefined : requireBool(value, '工作流操作选项')
}

function pngUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 24 * 1024 * 1024 || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/u.test(value)) {
    throw new Error('静态帧图片格式无效')
  }
  return value
}

export function validateStaticFrame(value: unknown): VirtualScreenStaticFrame {
  const record = asObject(value, '副屏静态帧')
  return {
    sessionId: assertWorkflowId(record.sessionId), packageName: assertPackageName(record.packageName),
    width: requireInt(record.width, '画面宽度', 1, 8192), height: requireInt(record.height, '画面高度', 1, 8192),
    imageDataUrl: pngUrl(record.imageDataUrl), timestampMs: requireInt(record.timestampMs, '采样时间', 0, Number.MAX_SAFE_INTEGER),
  }
}

export function assertCropOptions(value: unknown): CropVirtualScreenTemplateOptions {
  const record = asObject(value, '模板裁剪')
  const result: CropVirtualScreenTemplateOptions = { cropRect: rectangle(record.cropRect, 8192) }
  if (record.packageName !== undefined) result.packageName = assertPackageName(record.packageName)
  if (record.imageDataUrl !== undefined) result.imageDataUrl = pngUrl(record.imageDataUrl)
  if (!result.packageName && !result.imageDataUrl) throw new Error('需要指定应用或静态帧')
  if (record.greenMaskRects !== undefined) {
    result.greenMaskRects = boundedArray(record.greenMaskRects, 64, '遮罩区域').map(item => rectangle(item, 8192))
  }
  if (record.verifyMatch !== undefined) result.verifyMatch = requireBool(record.verifyMatch, '验证匹配')
  return result
}

export function validateTemplateResult(value: unknown): VirtualScreenTemplateResult {
  const record = asObject(value, '模板裁剪结果')
  return { ...templateImage(record), previewDataUrl: pngUrl(record.previewDataUrl), verified: requireBool(record.verified, '匹配验证') }
}

export function validateCanvasStep(value: unknown, capture: boolean): VirtualScreenStaticFrame | { performed: true } {
  if (capture) return validateStaticFrame(value)
  if (asObject(value, '画布单步').performed !== true) throw new Error('画布动作未执行')
  return { performed: true }
}

export type WorkflowDraftRequest =
  | { op: 'start'; packageName: string; sessionId: string; screenId: string; goal: string; limit: number }
  | { op: 'read' | 'finish' | 'cancel'; id: string }

export function validateWorkflowDraft(value: unknown) {
  const data = asObject(value, '代录草稿')
  return {
    id: assertWorkflowId(data.id),
    status: requireChoice(data.status, '代录状态', ['pending', 'sending', 'accepted', 'failed'] as const),
    steps: boundedArray(data.steps, AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow, '代录步骤').map(validateWorkflowStep),
  }
}

export function assertWorkflowDraftRequest(value: WorkflowDraftRequest): WorkflowDraftRequest {
  if (value.op !== 'start') return { op: requireChoice(value.op, '代录操作', ['read', 'finish', 'cancel'] as const), id: assertWorkflowId(value.id) }
  return { op: 'start', packageName: assertPackageName(value.packageName), sessionId: workflowSessionId(value.sessionId), screenId: assertWorkflowId(value.screenId),
    goal: requireText(value.goal, '代录目标', 1, 500), limit: requireInt(value.limit, '代录步数', 1, 60) }
}

export function workflowSessionId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/u.test(value)) throw new Error('自动化会话无效')
  return value
}

export function validateWorkflowPreview(value: unknown): string {
  return pngUrl(asObject(value, '模板预览').imageDataUrl)
}
