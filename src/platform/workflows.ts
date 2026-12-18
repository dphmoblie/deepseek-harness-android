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
] as const
export type WorkflowStepAction = (typeof WORKFLOW_STEP_ACTIONS)[number]

export const WORKFLOW_LOCATE_MODES = [
  'ocr_first',
  'a11y_first',
  'ocr_only',
  'a11y_only',
  'coordinate',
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

export interface WorkflowStep {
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

export interface AutomationWorkflow {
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

export interface AutomationWorkflowSummary {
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

export interface StartVirtualScreenRecordingOptions {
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

function assertPackageName(value: unknown, label = '应用包名'): string {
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

function validateWorkflowStep(value: unknown, index: number): WorkflowStep {
  const label = `工作流第 ${index + 1} 步`
  const record = asObject(value, label)
  const id = assertWorkflowId(record.id)
  const title = requireText(record.title, `${label}标题`, 1, AUTOMATION_WORKFLOW_LIMITS.maxTitleChars)
  const description = requireText(record.description ?? '', `${label}描述`, 0, AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars)
  const enabled = requireBool(record.enabled ?? true, `${label}启用状态`)
  const action = requireChoice(record.action, `${label}动作`, WORKFLOW_STEP_ACTIONS)
  const locateMode = requireChoice(record.locateMode ?? 'coordinate', `${label}定位方式`, WORKFLOW_LOCATE_MODES)
  const ocrTarget = record.ocrTarget === null || record.ocrTarget === undefined
    ? null
    : validateOcrTarget(record.ocrTarget, `${label} OCR 目标`)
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
  if ((action === 'ocr_assert' || (locateMode === 'ocr_only' && (action === 'tap' || action === 'long_press'))) && ocrTarget === null) {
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
  return {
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
  const payload: StartVirtualScreenRecordingOptions = {}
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
