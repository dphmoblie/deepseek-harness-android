import { sessionDigest } from './turn-signal.js'

/**
 * 访客侧会话错误与工具异常采集器。
 *
 * 解决的问题：dsh 在对话期间遇到的模型接口报错（401/402/429/5xx、余额不足、限流、上下文超长、
 * 模型不存在、网络断开）、工具调用失败、以及回合异常收口，经常只写入压缩会话日志或在页面一闪而过，
 * 不一定打印到 Node stdout/stderr，导致原生诊断日志与运行日志都完全无记录。
 *
 * 隐私与安全边界：
 * - 只提取受控分类、错误码、HTTP 状态码、工具名与严格脱敏后的短摘要（≤ 180 字符）；
 * - 绝不读取或上报用户提问、AI 回复正文、工具输出正文、文件路径、URL 查询参数或任何凭据；
 * - best-effort：同步订阅、不 await、不重试、不抛错、自带时间窗限流与去重，绝不阻塞会话事件派发。
 */

export const SESSION_ERROR_COMMAND = 'report-session-error'
export const SESSION_ERROR_TIMEOUT_MS = 2_000
export const SESSION_ERROR_MAX_PARAM_CHARS = 1_536

const RETROSPECTIVE_TURN_REASONS = new Set(['interrupted', 'forked'])
const TOOL_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/u
const CONTROL_OR_BIDI = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu
const AUTH_HEADER = /\b(authorization|proxy-authorization)\b\s*[:=]\s*(?:(?:bearer|basic|token|digest)\s+)?[^\s,;|]+/giu
const CREDENTIAL_ASSIGN = /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret)\b\s*[:=]\s*([^\s|]+)/giu
const CREDENTIAL_SCHEME = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{4,}/giu
const API_KEY_PREFIX = /\b(?:sk|rk|pk|gsk|xai|ghp|gho|ghu|ghs|ghr|glpat|xox[baprs])-[A-Za-z0-9._-]{8,}/gu
const GOOGLE_API_KEY = /\bAIza[0-9A-Za-z_-]{16,}/gu
const JWT_TOKEN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{4,})?/gu
const QUERY_SECRET = /([?&](?:token|key|api_key|apikey|code|secret|auth|password|sig)=)[^&\s]+/giu
const DEVICE_PATH = /(?:\/data\/(?:user\/\d+|data)\/[^\s'")\]]+|\/storage\/emulated\/\d+\/[^\s'")\]]+|\/sdcard\/[^\s'")\]]+|\/root\/\.dsh\/[^\s'")\]]+)/gu

/** 对报错摘要做纵深脱敏，保证不带入密钥、令牌与本机路径。 */
export function scrubSessionErrorSummary(raw, maxChars = 560) {
  if (typeof raw !== 'string') return ''
  const compact = raw
    .replace(CONTROL_OR_BIDI, ' ')
    .replace(/\|/gu, '/')
    .replace(/\s+/gu, ' ')
    .trim()
  if (compact === '') return ''
  const scrubbed = compact
    .replace(AUTH_HEADER, 'auth_header=<redacted>')
    .replace(CREDENTIAL_ASSIGN, '$1=<redacted>')
    .replace(CREDENTIAL_SCHEME, '$1 <redacted>')
    .replace(API_KEY_PREFIX, '<redacted-key>')
    .replace(GOOGLE_API_KEY, '<redacted-key>')
    .replace(JWT_TOKEN, '<redacted-jwt>')
    .replace(QUERY_SECRET, '$1<redacted>')
    .replace(DEVICE_PATH, '<path>')
  return scrubbed.length <= maxChars ? scrubbed : `${scrubbed.slice(0, maxChars - 1)}…`
}

function extractStatus(obj) {
  if (!obj || typeof obj !== 'object') return undefined
  for (const key of ['status', 'statusCode', 'httpStatus']) {
    const value = obj[key]
    if (Number.isInteger(value) && value >= 100 && value <= 599) return value
  }
  if (obj.error && typeof obj.error === 'object') return extractStatus(obj.error)
  if (obj.cause && typeof obj.cause === 'object') return extractStatus(obj.cause)
  return undefined
}

function extractErrorText(obj) {
  if (typeof obj === 'string') return obj
  if (!obj || typeof obj !== 'object') return ''
  const parts = []
  if (typeof obj.code === 'string' && obj.code.trim() !== '') parts.push(obj.code.trim())
  if (typeof obj.name === 'string' && obj.name.trim() !== '' && obj.name !== 'Error') parts.push(obj.name.trim())
  if (typeof obj.message === 'string' && obj.message.trim() !== '') parts.push(obj.message.trim())
  if (parts.length === 0 && typeof obj.detail === 'string' && obj.detail.trim() !== '') parts.push(obj.detail.trim())
  if (parts.length === 0 && obj.error !== undefined) return extractErrorText(obj.error)
  if (parts.length === 0 && obj.reason !== undefined) return extractErrorText(obj.reason)
  return parts.join(': ')
}

function normalizeToolName(raw) {
  if (typeof raw !== 'string') return undefined
  const lower = raw.trim().toLowerCase().replace(/[^a-z0-9._-]/gu, '_').slice(0, 40)
  return TOOL_NAME_PATTERN.test(lower) ? lower : undefined
}

/** 将会话报错归类为受控错误码，便于前端判读提示直接给出通俗中文指引。 */
export function classifySessionError({ category, status, text, kind }) {
  const lower = (text ?? '').toLowerCase()
  if (lower.includes('no sandbox backend is usable')) return 'SANDBOX_UNAVAILABLE'
  if (lower.includes("reading 'prepare'")) return 'MODULE_IDENTITY_SPLIT'
  if (lower.includes('binding arguments must be lossless json')) return 'TOOL_ARG_UNDEFINED'
  if (lower.includes('missing_credential') || lower.includes('no api key') || lower.includes('api key missing') || lower.includes('api key is not')) {
    return 'MISSING_CREDENTIAL'
  }
  if (status === 402 || lower.includes('insufficient balance') || lower.includes('insufficient_quota') || lower.includes('payment required') || lower.includes('余额不足')) {
    return 'LLM_PAYMENT_REQUIRED'
  }
  if (status === 401 || status === 403 || lower.includes('invalid api key') || lower.includes('incorrect api key') || lower.includes('unauthorized') || lower.includes('authentication')) {
    return 'LLM_AUTH_FAILED'
  }
  if (status === 429 || lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'LLM_RATE_LIMITED'
  }
  if (kind === 'max-tokens' || lower.includes('context_length') || lower.includes('maximum context') || lower.includes('context window') || lower.includes('too many tokens')) {
    return 'LLM_CONTEXT_OVERFLOW'
  }
  if (status === 404 || lower.includes('model_not_found') || (lower.includes('model') && lower.includes('not found'))) {
    return 'LLM_MODEL_NOT_FOUND'
  }
  if ((status !== undefined && status >= 500 && status <= 599) || lower.includes('overloaded') || lower.includes('internal server error') || lower.includes('bad gateway') || lower.includes('service unavailable')) {
    return 'LLM_SERVER_ERROR'
  }
  if (lower.includes('eai_again') || lower.includes('enotfound') || lower.includes('etimedout') || lower.includes('econnreset') || lower.includes('econnrefused') || lower.includes('fetch failed') || lower.includes('network')) {
    return 'LLM_NETWORK_ERROR'
  }
  if (category === 'tool_error') return 'TOOL_CALL_FAILED'
  if (category === 'turn_blocked') return 'SESSION_TURN_BLOCKED'
  if (category === 'turn_aborted') return 'SESSION_TURN_ABORTED'
  if (category === 'llm_error') return 'LLM_REQUEST_FAILED'
  if (category === 'stream_error') return 'SESSION_STREAM_ERROR'
  return 'SESSION_TURN_ERROR'
}

/** 从 dsh `session/event` 中提取结构化错误报告；非错误事件返回 null。 */
export function extractSessionError(session, event) {
  if (!event || typeof event !== 'object' || typeof event.type !== 'string') return null
  const type = event.type
  const data = event.data && typeof event.data === 'object' ? event.data : {}
  const digest = sessionDigest(session?.id)

  if (type === 'turn/end') {
    const kind = data.reason && typeof data.reason === 'object' ? data.reason.kind : undefined
    if (kind === 'completed' || kind === undefined || RETROSPECTIVE_TURN_REASONS.has(kind)) return null
    const category = kind === 'error'
      ? 'turn_error'
      : kind === 'aborted'
        ? 'turn_aborted'
        : kind === 'blocked' || kind === 'max-tokens'
          ? 'turn_blocked'
          : 'turn_other'
    const status = extractStatus(data.reason) ?? extractStatus(data)
    const rawText = extractErrorText(data.reason) || extractErrorText(data.error) || `turn ended: ${String(kind)}`
    const code = classifySessionError({ category, status, text: rawText, kind })
    return {
      ...(digest !== '' ? { session: digest } : {}),
      category,
      code,
      ...(status !== undefined ? { status } : {}),
      summary: scrubSessionErrorSummary(rawText),
    }
  }

  if (type === 'tool/result' || type === 'tool/end' || type === 'tool/error') {
    const isErr = type === 'tool/error' || data.isError === true || data.ok === false || data.error != null
    if (!isErr) return null
    const tool = normalizeToolName(data.toolName ?? data.name ?? data.tool)
    const status = extractStatus(data)
    const rawText = extractErrorText(data.error) || extractErrorText(data) || 'tool execution failed'
    const code = classifySessionError({ category: 'tool_error', status, text: rawText })
    return {
      ...(digest !== '' ? { session: digest } : {}),
      category: 'tool_error',
      code,
      ...(status !== undefined ? { status } : {}),
      ...(tool !== undefined ? { tool } : {}),
      summary: scrubSessionErrorSummary(rawText),
    }
  }

  if (type === 'llm/retry') {
    const status = extractStatus(data)
    const rawText = extractErrorText(data.error) || extractErrorText(data)
    if (status === undefined && rawText === '') return null
    const code = classifySessionError({ category: 'llm_error', status, text: rawText })
    return {
      ...(digest !== '' ? { session: digest } : {}),
      category: 'llm_error',
      code,
      ...(status !== undefined ? { status } : {}),
      summary: scrubSessionErrorSummary(rawText || `llm retry status=${status ?? 0}`),
    }
  }

  if (type === 'error' || type.endsWith('/error')) {
    const category = type.startsWith('llm') || type.startsWith('provider')
      ? 'llm_error'
      : type.startsWith('stream')
        ? 'stream_error'
        : 'session_error'
    const status = extractStatus(data)
    const rawText = extractErrorText(data.error) || extractErrorText(data) || type
    const code = classifySessionError({ category, status, text: rawText })
    return {
      ...(digest !== '' ? { session: digest } : {}),
      category,
      code,
      ...(status !== undefined ? { status } : {}),
      summary: scrubSessionErrorSummary(rawText),
    }
  }

  return null
}

function buildBoundedParam(report) {
  const payload = { ...report }
  let serialized = JSON.stringify(payload)
  if (serialized.length <= SESSION_ERROR_MAX_PARAM_CHARS) return serialized
  const overflow = serialized.length - SESSION_ERROR_MAX_PARAM_CHARS
  if (typeof payload.summary === 'string' && payload.summary.length > overflow + 8) {
    payload.summary = `${payload.summary.slice(0, payload.summary.length - overflow - 4)}…`
    serialized = JSON.stringify(payload)
  }
  if (serialized.length > SESSION_ERROR_MAX_PARAM_CHARS) {
    delete payload.summary
    serialized = JSON.stringify(payload)
  }
  return serialized.length <= SESSION_ERROR_MAX_PARAM_CHARS ? serialized : ''
}

/**
 * 订阅 dsh 会话事件并上报会话/模型/工具报错。
 * 同步写入脱敏单行日志到 stderr（供运行日志查看），同时 best-effort 发给原生设备桥落入诊断与异常记录本。
 */
export function installSessionErrorReporter(ctx, options = {}) {
  const { bridgeConfig } = options
  if (typeof bridgeConfig !== 'function' || typeof ctx?.on !== 'function') return () => {}
  const fetchImpl = options.fetch ?? ((...args) => globalThis.fetch(...args))
  const writeStderr = options.writeStderr ?? (line => {
    try { process.stderr.write(`${line}\n`) } catch { /* ignore */ }
  })
  const nowFn = options.now ?? (() => Date.now())

  let windowStart = 0
  let windowCount = 0
  let lastSig = ''
  let lastSigAt = 0

  return ctx.on('session/event', (session, event) => {
    try {
      const report = extractSessionError(session, event)
      if (!report) return
      const now = nowFn()
      const sig = `${report.category}|${report.code}|${report.tool ?? ''}|${report.status ?? ''}`
      if (sig === lastSig && now - lastSigAt < 1_500) return
      if (now - windowStart >= 10_000) {
        windowStart = now
        windowCount = 0
      }
      if (windowCount >= 16) return
      windowCount += 1
      lastSig = sig
      lastSigAt = now

      // 1) 同步打印脱敏一行到 stderr，确保「运行日志」也能看到会话层错误。
      const stderrParts = [
        '[dsh-session-diag]',
        `category=${report.category}`,
        `code=${report.code}`,
        ...(report.status !== undefined ? [`status=${report.status}`] : []),
        ...(report.tool !== undefined ? [`tool=${report.tool}`] : []),
        ...(report.summary ? [`summary=${report.summary}`] : []),
      ]
      writeStderr(stderrParts.join(' '))

      // 2) 尽力而为经设备桥上报给原生诊断与异常记录本。
      const param = buildBoundedParam(report)
      if (!param) return
      const { numericPort, token } = bridgeConfig()
      const req = fetchImpl(`http://127.0.0.1:${numericPort}/device-command`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ command: SESSION_ERROR_COMMAND, param }),
        signal: AbortSignal.timeout(SESSION_ERROR_TIMEOUT_MS),
        redirect: 'error',
      })
      Promise.resolve(req).catch(() => {})
    } catch {
      // 绝不向外抛错或阻塞 dsh 会话派发。
    }
  })
}
