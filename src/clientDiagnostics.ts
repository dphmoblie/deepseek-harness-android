import { readLogInsights } from './logInsights'
import type { ClientDiagnosticInput, DiagnosticLogState, RuntimeSettings, RuntimeState } from './platform/types'

export const CLIENT_INCIDENTS_STORAGE_KEY = 'dsh-mobile-client-incidents-v1'
const MAX_STORED_INCIDENTS = 240
const MAX_BREADCRUMBS = 80
const MAX_DETAIL_CHARS = 800
const DEDUP_WINDOW_MS = 1000
const DEAD_CLICK_WINDOW_MS = 2500
const DEAD_CLICK_COOLDOWN_MS = 10_000
const DEAD_CLICK_DISABLED_THRESHOLD = 3
const DEAD_CLICK_STUCK_THRESHOLD = 4

export interface ClientIncidentEntry {
  at: string
  level: 'INFO' | 'WARN' | 'ERROR'
  source: 'shell' | 'bridge' | 'webview' | 'session' | 'native'
  code: string
  component?: string
  action?: string
  status?: number
  elapsedMs?: number
  detail?: string
}

export interface ClientBreadcrumb {
  at: string
  kind: 'nav' | 'click' | 'action' | 'error'
  label: string
}

export type ClientDiagnosticSink = (input: ClientDiagnosticInput) => Promise<void>

const ALLOWED_SOURCES = new Set<ClientIncidentEntry['source']>(['shell', 'bridge', 'webview', 'session', 'native'])
const API_KEY_PREFIX = /\b(?:sk|rk|pk|gsk|xai|ghp|gho|ghu|ghs|ghr|glpat|xox[baprs])-[A-Za-z0-9._-]{8,}/g
const GOOGLE_API_KEY = /\bAIza[0-9A-Za-z_-]{16,}/g
const JWT_TOKEN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{4,})?/g
const CREDENTIAL_HEADER = /\b(authorization|proxy-authorization)\b\s*[:=]\s*(?:(?:bearer|basic|token|digest)\s+)?[^\s,;|]+/gi
const CREDENTIAL_ASSIGNMENT = /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret)\b\s*[:=]\s*([^\s|]+)/gi
const CREDENTIAL_SCHEME = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{4,}/gi
const CREDENTIAL_IN_URL = /\b(https?:\/\/)[^\s/@]+@/gi
const QUERY_SECRET = /([?&](?:token|key|api_key|apikey|code|secret|auth|password|sig)=)[^&\s]+/gi
const DEVICE_PATH = /(?:\/data\/(?:user\/\d+|data)\/[^\s'")\]]+|\/storage\/emulated\/\d+\/[^\s'")\]]+|\/sdcard\/[^\s'")\]]+|\/root\/\.dsh\/[^\s'")\]]+)/g

let incidentsCache: ClientIncidentEntry[] | null = null
const breadcrumbs: ClientBreadcrumb[] = []
const recentSignatures = new Map<string, number>()
const listeners = new Set<() => void>()
let bridgeSink: ClientDiagnosticSink | null = null
let globalCaptureInstalled = false

interface ClickTracker {
  times: number[]
  lastSnapshot: string
  lastReportedAt: number
}

const clickTrackers = new Map<string, ClickTracker>()

/** 去除控制字符与 Bidi 隐形字符；按码点遍历以保持 eslint no-control-regex 洁净。 */
function stripControlAndBidi(value: string): string {
  let out = ''
  for (const ch of value) {
    const code = ch.charCodeAt(0)
    const isControl = code <= 0x1f || (code >= 0x7f && code <= 0x9f)
    const isBidi =
      (code >= 0x200b && code <= 0x200f)
      || (code >= 0x202a && code <= 0x202e)
      || (code >= 0x2060 && code <= 0x2069)
      || code === 0xfeff
    out += isControl || isBidi ? ' ' : ch
  }
  return out
}

/** 对齐原生 ClientIncidentLog.sanitizeDetail：去控制符/Bidi、脱敏凭据与敏感路径、单行有界。 */
export function scrubDiagnosticText(raw: string | undefined | null, maxChars = MAX_DETAIL_CHARS): string {
  if (typeof raw !== 'string' || raw.trim() === '') return ''
  const singleLine = stripControlAndBidi(raw)
    .replace(/\|/g, '/')
    .replace(/\s+/g, ' ')
    .trim()
  if (singleLine === '') return ''
  const scrubbed = singleLine
    .replace(CREDENTIAL_HEADER, 'auth_header=<redacted>')
    .replace(CREDENTIAL_ASSIGNMENT, '$1=<redacted>')
    .replace(CREDENTIAL_SCHEME, '$1 <redacted>')
    .replace(CREDENTIAL_IN_URL, '$1<redacted>@')
    .replace(API_KEY_PREFIX, '<redacted-key>')
    .replace(GOOGLE_API_KEY, '<redacted-key>')
    .replace(JWT_TOKEN, '<redacted-jwt>')
    .replace(QUERY_SECRET, '$1<redacted>')
    .replace(DEVICE_PATH, '<path>')
  if (scrubbed.length <= maxChars) return scrubbed
  return `${scrubbed.slice(0, Math.max(1, maxChars - 1))}…`
}

function normalizeCode(raw: string | undefined, fallback = 'UI_ERROR'): string {
  const cleaned = (raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
  return /^[A-Z][A-Z0-9_]{0,47}$/.test(cleaned) ? cleaned : fallback
}

function normalizeToken(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 48)
  return /^[a-z0-9][a-z0-9._-]{0,47}$/.test(cleaned) ? cleaned : undefined
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

function loadStoredIncidents(): ClientIncidentEntry[] {
  if (incidentsCache !== null) return incidentsCache
  const storage = safeLocalStorage()
  if (storage === null) {
    incidentsCache = []
    return incidentsCache
  }
  try {
    const raw = storage.getItem(CLIENT_INCIDENTS_STORAGE_KEY)
    if (!raw) {
      incidentsCache = []
      return incidentsCache
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      incidentsCache = []
      return incidentsCache
    }
    const valid: ClientIncidentEntry[] = []
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null) continue
      const record = item as Record<string, unknown>
      if (typeof record.at !== 'string' || typeof record.code !== 'string') continue
      const level = record.level === 'INFO' || record.level === 'WARN' || record.level === 'ERROR' ? record.level : 'ERROR'
      const source = typeof record.source === 'string' && ALLOWED_SOURCES.has(record.source as ClientIncidentEntry['source'])
        ? record.source as ClientIncidentEntry['source']
        : 'shell'
      valid.push({
        at: record.at,
        level,
        source,
        code: normalizeCode(record.code),
        ...(typeof record.component === 'string' ? { component: normalizeToken(record.component) } : {}),
        ...(typeof record.action === 'string' ? { action: normalizeToken(record.action) } : {}),
        ...(typeof record.status === 'number' && Number.isInteger(record.status) ? { status: record.status } : {}),
        ...(typeof record.elapsedMs === 'number' && Number.isInteger(record.elapsedMs) ? { elapsedMs: record.elapsedMs } : {}),
        ...(typeof record.detail === 'string' && record.detail !== '' ? { detail: scrubDiagnosticText(record.detail) } : {}),
      })
    }
    incidentsCache = valid.slice(-MAX_STORED_INCIDENTS)
  } catch {
    incidentsCache = []
  }
  return incidentsCache
}

function persistIncidents(entries: ClientIncidentEntry[]): void {
  const storage = safeLocalStorage()
  if (storage === null) return
  try {
    storage.setItem(CLIENT_INCIDENTS_STORAGE_KEY, JSON.stringify(entries.slice(-MAX_STORED_INCIDENTS)))
  } catch {
    // 隐私模式或配额满时保留内存副本即可，绝不影响主流程。
  }
}

function notifyListeners(): void {
  listeners.forEach(listener => {
    try {
      listener()
    } catch {
      // 观测回调不允许向外抛错。
    }
  })
}

export function registerClientDiagnosticSink(sink: ClientDiagnosticSink | null): void {
  bridgeSink = sink
}

export function subscribeClientIncidents(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function recordBreadcrumb(kind: ClientBreadcrumb['kind'], label: string): void {
  const clean = scrubDiagnosticText(label, 80)
  if (clean === '') return
  breadcrumbs.push({ at: new Date().toISOString(), kind, label: clean })
  if (breadcrumbs.length > MAX_BREADCRUMBS) {
    breadcrumbs.splice(0, breadcrumbs.length - MAX_BREADCRUMBS)
  }
}

export function getRecentBreadcrumbs(limit = 10): ClientBreadcrumb[] {
  if (limit <= 0) return []
  return breadcrumbs.slice(-limit)
}

export function recordNavigation(from: string, to: string): void {
  if (from === to) return
  recordBreadcrumb('nav', `${from} -> ${to}`)
}

export function recordBusyBlocked(action: string, activeBusy: string): void {
  const cleanAction = normalizeToken(action) ?? 'action'
  const cleanBusy = scrubDiagnosticText(activeBusy, 48)
  recordBreadcrumb('action', `blocked:${cleanAction}`)
  reportClientIncident({
    event: 'UI_ERROR',
    level: 'WARN',
    source: 'shell',
    code: 'UI_INTERACTION_BLOCKED',
    component: 'shell_action',
    action: cleanAction,
    detail: `action=${cleanAction} blocked while busy=${cleanBusy}`,
  })
}

export interface ReportClientIncidentOptions {
  event?: ClientDiagnosticInput['event']
  level?: 'INFO' | 'WARN' | 'ERROR'
  source?: ClientIncidentEntry['source']
  code: string
  component?: string
  action?: string
  reason?: string
  status?: number
  elapsedMs?: number
  detail?: string
  forwardToNative?: boolean
}

export function reportClientIncident(options: ReportClientIncidentOptions): void {
  const now = Date.now()
  const source: ClientIncidentEntry['source'] = options.source && ALLOWED_SOURCES.has(options.source) ? options.source : 'shell'
  const level = options.level ?? 'ERROR'
  const code = normalizeCode(options.code)
  const component = normalizeToken(options.component)
  const action = normalizeToken(options.action)
  const status = typeof options.status === 'number' && Number.isFinite(options.status) && options.status >= 0 && options.status <= 999_999
    ? Math.trunc(options.status)
    : undefined
  const elapsedMs = typeof options.elapsedMs === 'number' && Number.isFinite(options.elapsedMs) && options.elapsedMs >= 0
    ? Math.min(999_999_999, Math.trunc(options.elapsedMs))
    : undefined

  const sig = `${source}|${code}|${component ?? ''}|${action ?? ''}|${status ?? ''}`
  const lastSeen = recentSignatures.get(sig)
  if (lastSeen !== undefined && now - lastSeen < DEDUP_WINDOW_MS) return
  recentSignatures.set(sig, now)
  if (recentSignatures.size > 120) {
    for (const [key, ts] of recentSignatures) {
      if (now - ts > DEDUP_WINDOW_MS * 5) recentSignatures.delete(key)
    }
  }

  let detail = scrubDiagnosticText(options.detail, MAX_DETAIL_CHARS)
  if (level === 'ERROR' && !detail.includes('trail=') && breadcrumbs.length > 0) {
    const trail = breadcrumbs.slice(-4).map(item => `${item.kind}:${item.label}`).join(' > ')
    detail = scrubDiagnosticText(detail ? `${detail} | trail=${trail}` : `trail=${trail}`, MAX_DETAIL_CHARS)
  }

  const entry: ClientIncidentEntry = {
    at: new Date(now).toISOString(),
    level,
    source,
    code,
    ...(component === undefined ? {} : { component }),
    ...(action === undefined ? {} : { action }),
    ...(status === undefined ? {} : { status }),
    ...(elapsedMs === undefined ? {} : { elapsedMs }),
    ...(detail === '' ? {} : { detail }),
  }

  const list = loadStoredIncidents()
  list.push(entry)
  if (list.length > MAX_STORED_INCIDENTS) {
    list.splice(0, list.length - MAX_STORED_INCIDENTS)
  }
  persistIncidents(list)
  notifyListeners()

  if (options.forwardToNative !== false && bridgeSink !== null) {
    const payload: ClientDiagnosticInput = {
      event: options.event ?? (source === 'session' ? 'SESSION_ERROR' : source === 'webview' ? 'WEBVIEW_ERROR' : 'UI_ERROR'),
      level,
      source,
      code,
      ...(component === undefined ? {} : { component }),
      ...(action === undefined ? {} : { action }),
      ...(options.reason === undefined ? {} : { reason: normalizeToken(options.reason) }),
      ...(status === undefined ? {} : { status }),
      ...(elapsedMs === undefined ? {} : { elapsedMs }),
      ...(detail === '' ? {} : { detail }),
    }
    try {
      void bridgeSink(payload).catch(() => undefined)
    } catch {
      // 上报异常绝不能反向影响前端交互。
    }
  }
}

export function formatIncidentEntry(entry: ClientIncidentEntry): string {
  const parts = [entry.at, entry.level, entry.source, `code=${entry.code}`]
  if (entry.component) parts.push(`component=${entry.component}`)
  if (entry.action) parts.push(`action=${entry.action}`)
  if (entry.status !== undefined) parts.push(`status=${entry.status}`)
  if (entry.elapsedMs !== undefined) parts.push(`elapsed_ms=${entry.elapsedMs}`)
  if (entry.detail) parts.push(`detail=${entry.detail}`)
  return parts.join('|')
}

export function getClientIncidentCount(): number {
  return loadStoredIncidents().length
}

export function formatClientIncidentsText(maxBytes = 64 * 1024): string {
  const entries = loadStoredIncidents()
  if (entries.length === 0) return ''
  const joined = `${entries.map(formatIncidentEntry).join('\n')}\n`
  if (joined.length <= maxBytes) return joined
  const tail = joined.slice(joined.length - maxBytes)
  const nl = tail.indexOf('\n')
  return nl >= 0 && nl + 1 < tail.length ? tail.slice(nl + 1) : tail
}

export function clearClientIncidents(): void {
  incidentsCache = []
  recentSignatures.clear()
  clickTrackers.clear()
  const storage = safeLocalStorage()
  if (storage !== null) {
    try {
      storage.removeItem(CLIENT_INCIDENTS_STORAGE_KEY)
    } catch {
      // 忽略存储清理异常。
    }
  }
  notifyListeners()
}

/** 仅用于单测重置进程内缓存与防抖表。 */
export function resetClientDiagnosticsForTest(): void {
  incidentsCache = null
  breadcrumbs.length = 0
  recentSignatures.clear()
  clickTrackers.clear()
  bridgeSink = null
}

/** 合并原生 `incidents.log` 与前端本地缓存记录，按近似时间（≤ 3 秒，含跨秒边界）+ 事件签名去重。 */
export function mergeIncidentLogs(nativeText: string, localText: string): string {
  const nativeLines = nativeText.split('\n').map(line => line.trim()).filter(Boolean)
  const localLines = localText.split('\n').map(line => line.trim()).filter(Boolean)
  if (nativeLines.length === 0) return localLines.join('\n')
  if (localLines.length === 0) return nativeLines.join('\n')

  const parseLineMeta = (line: string): { key: string; tsMs: number } => {
    const parts = line.split('|')
    const tsMs = Date.parse(parts[0] ?? '')
    const codePart = parts.find(part => part.startsWith('code=')) ?? ''
    const compPart = parts.find(part => part.startsWith('component=')) ?? ''
    const actPart = parts.find(part => part.startsWith('action=')) ?? ''
    return {
      key: `${parts[2] ?? ''}|${codePart}|${compPart}|${actPart}`,
      tsMs: Number.isFinite(tsMs) ? tsMs : NaN,
    }
  }

  const seenTimestamps = new Map<string, number[]>()
  const isDuplicateWithinWindow = (key: string, tsMs: number): boolean => {
    const existing = seenTimestamps.get(key)
    if (!existing) return false
    if (!Number.isFinite(tsMs)) return existing.some(prev => !Number.isFinite(prev))
    return existing.some(prev => Number.isFinite(prev) && Math.abs(prev - tsMs) <= 3_000)
  }
  const recordSeen = (key: string, tsMs: number): void => {
    const list = seenTimestamps.get(key)
    if (list) list.push(tsMs)
    else seenTimestamps.set(key, [tsMs])
  }

  const merged: string[] = []
  for (const line of nativeLines) {
    const { key, tsMs } = parseLineMeta(line)
    recordSeen(key, tsMs)
    merged.push(line)
  }
  for (const line of localLines) {
    const { key, tsMs } = parseLineMeta(line)
    if (!isDuplicateWithinWindow(key, tsMs)) {
      recordSeen(key, tsMs)
      merged.push(line)
    }
  }
  merged.sort((a, b) => a.slice(0, 24).localeCompare(b.slice(0, 24)))
  return merged.join('\n')
}

function classifyJsErrorCode(message: string, fallback: string): string {
  const lower = message.toLowerCase()
  if (lower.includes('chunkloaderror') || lower.includes('loading chunk') || lower.includes('dynamically imported module')) {
    return 'CHUNK_LOAD_FAILED'
  }
  if (lower.includes('is not a function') || lower.includes('cannot read properties')) {
    return 'UI_TYPE_ERROR'
  }
  if (lower.includes('quotaexceeded')) return 'STORAGE_QUOTA_EXCEEDED'
  return fallback
}

function describeInteractiveTarget(target: EventTarget | null): {
  element: HTMLElement
  label: string
  disabledLike: boolean
  isTextInput: boolean
} | null {
  if (!(target instanceof HTMLElement)) return null
  const el = target.closest('button, [role="button"], a, summary, [role="switch"], [role="tab"]')
  if (!(el instanceof HTMLElement)) return null
  const tag = el.tagName.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return { element: el, label: tag, disabledLike: false, isTextInput: true }
  }
  const testId = el.getAttribute('data-testid')
  const ariaLabel = el.getAttribute('aria-label')
  const rawText = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
  const label = scrubDiagnosticText(testId || ariaLabel || rawText || tag, 36)
  const isStepper = label === '+' || label === '-' || label === '−'
  if (isStepper) return null
  const disabledLike =
    (el instanceof HTMLButtonElement && el.disabled)
    || el.getAttribute('aria-disabled') === 'true'
    || el.getAttribute('aria-busy') === 'true'
  return { element: el, label: label || tag, disabledLike, isTextInput: false }
}

function domInteractionSnapshot(el: HTMLElement): string {
  const heading = document.querySelector('h1')?.textContent?.trim().slice(0, 30) ?? ''
  const dialogs = document.querySelectorAll('.dialog-backdrop').length
  const toasts = document.querySelectorAll('.toast').length
  const expanded = el.getAttribute('aria-expanded') ?? ''
  const checked = el.getAttribute('aria-checked') ?? ''
  const pressed = el.getAttribute('aria-pressed') ?? ''
  const selected = el.getAttribute('aria-selected') ?? ''
  return `${heading}|d=${dialogs}|t=${toasts}|e=${expanded}|c=${checked}|p=${pressed}|s=${selected}`
}

/**
 * 安装全局前端异常、未处理 Promise 拒绝、资源加载失败与「连续点击无响应」监测。
 * 幂等：重复调用不会重复绑定监听。
 */
export function installGlobalErrorCapture(): void {
  if (globalCaptureInstalled || typeof window === 'undefined') return
  globalCaptureInstalled = true

  window.addEventListener('error', event => {
    const target = event.target
    if (target instanceof HTMLElement && target !== window.document.documentElement) {
      const tag = target.tagName.toLowerCase()
      if (tag === 'script' || tag === 'img' || tag === 'video' || tag === 'link') {
        const src = target.getAttribute('src') ?? target.getAttribute('href') ?? ''
        const safePath = src.startsWith('data:') ? 'data-uri' : src.split('?')[0]?.slice(-64) ?? ''
        reportClientIncident({
          event: 'UI_ERROR',
          level: tag === 'script' ? 'ERROR' : 'WARN',
          source: 'shell',
          code: tag === 'script' ? 'CHUNK_LOAD_FAILED' : 'UI_RESOURCE_FAILED',
          component: `tag_${tag}`,
          action: 'resource_load',
          detail: `resource <${tag}> failed path=${safePath}`,
        })
      }
      return
    }
    const err = event.error instanceof Error ? event.error : null
    const rawMsg = err ? `${err.name}: ${err.message}` : (event.message || 'uncaught error')
    const loc = event.filename ? `${event.filename.split('/').pop() ?? ''}:${event.lineno}:${event.colno}` : ''
    reportClientIncident({
      event: 'UI_ERROR',
      level: 'ERROR',
      source: 'shell',
      code: classifyJsErrorCode(rawMsg, 'UI_UNCAUGHT_ERROR'),
      component: 'window',
      action: 'onerror',
      detail: loc ? `${rawMsg} @ ${loc}` : rawMsg,
    })
  }, true)

  window.addEventListener('unhandledrejection', event => {
    const reason: unknown = event.reason
    const rawMsg = reason instanceof Error
      ? `${reason.name}: ${reason.message}`
      : typeof reason === 'string'
        ? reason
        : 'unhandled promise rejection'
    reportClientIncident({
      event: 'UI_ERROR',
      level: 'ERROR',
      source: 'shell',
      code: classifyJsErrorCode(rawMsg, 'UI_UNHANDLED_REJECTION'),
      component: 'promise',
      action: 'unhandledrejection',
      detail: rawMsg,
    })
  })

  if (typeof document !== 'undefined') {
    document.addEventListener('click', event => {
      const info = describeInteractiveTarget(event.target)
      if (info === null || info.isTextInput) return
      recordBreadcrumb('click', info.label)
      const now = Date.now()
      const snapshot = domInteractionSnapshot(info.element)
      const tracker = clickTrackers.get(info.label) ?? { times: [], lastSnapshot: snapshot, lastReportedAt: 0 }
      const recent = tracker.times.filter(ts => now - ts <= DEAD_CLICK_WINDOW_MS)
      if (tracker.lastSnapshot !== snapshot) {
        tracker.times = [now]
        tracker.lastSnapshot = snapshot
      } else {
        recent.push(now)
        tracker.times = recent
      }
      clickTrackers.set(info.label, tracker)
      if (clickTrackers.size > 60) {
        const oldestKey = clickTrackers.keys().next().value
        if (oldestKey !== undefined) clickTrackers.delete(oldestKey)
      }

      const threshold = info.disabledLike ? DEAD_CLICK_DISABLED_THRESHOLD : DEAD_CLICK_STUCK_THRESHOLD
      if (tracker.times.length >= threshold && now - tracker.lastReportedAt >= DEAD_CLICK_COOLDOWN_MS) {
        tracker.lastReportedAt = now
        reportClientIncident({
          event: 'UI_ERROR',
          level: 'WARN',
          source: 'shell',
          code: 'UI_DEAD_CLICK',
          component: 'ui_control',
          action: 'dead_click',
          detail: `control="${info.label}" clicked ${tracker.times.length}x without UI change (disabled=${info.disabledLike})`,
        })
      }
    }, true)
  }
}

export interface FeedbackBundleParams {
  appVersion?: string
  language: string
  theme: string
  runtime: RuntimeState
  settings: RuntimeSettings
  diagnostic: DiagnosticLogState
  incidentText: string
  diagnosticText?: string
  harnessTailText?: string
}

/**
 * 生成面向新手的一键问题反馈摘要（纯文本，已自动脱敏凭据与路径）。
 *
 * 新手提交问题时往往只发一句「用不了/没反应」：这份摘要自动打包环境版本、最近操作轨迹、
 * 命中的自动排障结论、前端/WebView/会话异常以及脱敏后的错误行，方便直接粘贴到交流群或 Issue。
 */
export function buildFeedbackBundle(params: FeedbackBundleParams): string {
  const {
    appVersion,
    language,
    theme,
    runtime,
    settings,
    diagnostic,
    incidentText,
    diagnosticText = '',
    harnessTailText = '',
  } = params

  const combinedForInsights = [incidentText, diagnosticText, harnessTailText].filter(Boolean).join('\n')
  const insights = readLogInsights(combinedForInsights)
  const recentTrail = getRecentBreadcrumbs(25)
  const providerConfigured = settings.configuredModelProviders.length > 0
    || (settings.configuredCustomModelProviders?.length ?? 0) > 0
    || (settings.harnessConfiguredModelProviders?.length ?? 0) > 0
    || (settings.harnessConfiguredCustomModelProviders?.length ?? 0) > 0
    || settings.deepSeekAccountConfigured === true

  const lines: string[] = [
    '=== DeepSeek Harness Android 问题反馈包 ===',
    `生成时间: ${new Date().toISOString()}`,
    `应用版本: ${appVersion ?? 'unknown'} | 语言: ${language} | 主题: ${theme}`,
    `运行环境: phase=${runtime.phase} | installed=${runtime.installedVersion ?? 'none'} | arch=${runtime.architecture}${runtime.errorCode ? ` | errorCode=${runtime.errorCode}` : ''}`,
    `模型接入: ${providerConfigured ? '已配置' : '未配置'} | 网络档位=${settings.pageNetworkAccess ?? 'app'} | 诊断采集=${diagnostic.enabled ? '开' : '关'}`,
    '隐私说明: 已自动脱敏密钥、令牌与本机私密路径，不含对话正文。',
  ]

  if (insights.length > 0) {
    lines.push('', '--- 自动初判（按日志特征匹配） ---')
    for (const item of insights.slice(0, 5)) {
      lines.push(`• ${item.title}`)
      lines.push(`  建议: ${item.nextStep}`)
    }
  }

  if (recentTrail.length > 0) {
    lines.push('', '--- 最近界面操作轨迹 ---')
    for (const crumb of recentTrail) {
      lines.push(`${crumb.at.slice(11, 19)} [${crumb.kind}] ${crumb.label}`)
    }
  }

  const incidentLines = incidentText.split('\n').map(l => l.trim()).filter(Boolean).slice(-100)
  if (incidentLines.length > 0) {
    lines.push('', '--- 最近前端/WebView/会话异常（最多 100 条） ---')
    for (const line of incidentLines) {
      lines.push(scrubDiagnosticText(line, 800))
    }
  }

  const errorDiagLines = diagnosticText
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.includes('|ERROR|') || l.includes('|WARN|') || l.includes('result=failed'))
    .slice(-60)
  if (errorDiagLines.length > 0) {
    lines.push('', '--- 最近原生诊断告警/失败（最多 60 条） ---')
    for (const line of errorDiagLines) {
      lines.push(scrubDiagnosticText(line, 512))
    }
  }

  if (harnessTailText.trim() !== '') {
    const allHarnessLines = harnessTailText
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
    const harnessErrors = allHarnessLines
      .filter(l => /(error|exception|failed|fatal|401|402|429|502|503|dsh-session-diag|sandbox|module)/i.test(l))
      .slice(-80)
    if (harnessErrors.length > 0) {
      lines.push('', '--- Harness 进程关键报错行（已脱敏，最多 80 行） ---')
      for (const line of harnessErrors) {
        lines.push(scrubDiagnosticText(line, 512))
      }
    }
    const recentHarnessTail = allHarnessLines.slice(-40)
    if (recentHarnessTail.length > 0) {
      lines.push('', '--- Harness 进程尾部上下文（已脱敏，最近 40 行） ---')
      for (const line of recentHarnessTail) {
        lines.push(scrubDiagnosticText(line, 512))
      }
    }
  }

  if (incidentLines.length === 0 && errorDiagLines.length === 0) {
    lines.push('', '--- 异常记录 ---', '当前暂无记录到的异常；如问题刚发生，建议同时附带复现步骤与截图。')
  }

  return `${lines.join('\n')}\n`
}
