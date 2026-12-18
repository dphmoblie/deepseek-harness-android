import { nativeCompanion } from '../platform/native'
import type { CompanionConnection, CompanionDevice, CompanionHandoffSnapshot, CompanionSession, CompanionSessionSnapshot, CompanionTask, CompanionTaskInput, CompanionTaskStatus } from './types'

const DEFAULT_ENDPOINT = 'http://127.0.0.1:8787'
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/
const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/
const DEVICE_TOKEN = /^[A-Za-z0-9_-]{43}$/
const STATUS = new Set<CompanionTaskStatus>(['waiting', 'queued', 'running', 'succeeded', 'failed', 'canceled'])
const SHA256 = /^[a-f0-9]{64}$/i
const utf8 = new TextEncoder()
export const COMPANION_PROMPT_BYTES = 16_384
type Method = 'GET' | 'POST'

let browserConnection: (CompanionConnection & { token: string }) | null = null

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('COMPANION_INVALID_RESPONSE')
  return value as Record<string, unknown>
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) throw new Error('COMPANION_INVALID_RESPONSE')
  return value
}

function id(value: unknown): string {
  const result = text(value, 96)
  if (!ID.test(result)) throw new Error('COMPANION_INVALID_RESPONSE')
  return result
}

function list<T>(value: unknown, parse: (entry: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new Error('COMPANION_INVALID_RESPONSE')
  return value.map(parse)
}

function endpointOf(input: string): string {
  let url: URL
  try {
    if (input.length > 240) throw new Error()
    url = new URL(input.trim())
  } catch {
    throw new Error('COMPANION_URL_INVALID')
  }
  const local = url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === 'localhost'
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('COMPANION_URL_INVALID')
  }
  return url.origin
}

async function browserRequest(endpoint: string, token: string, method: Method, path: string, body?: object): Promise<unknown> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch(endpoint + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    })
    const value: unknown = await response.json()
    if (!response.ok) throw new Error(text(record(record(value).error).code, 80))
    return value
  } finally {
    window.clearTimeout(timeout)
  }
}

async function request(method: Method, path: string, body?: object): Promise<Record<string, unknown>> {
  if (nativeCompanion) return record(await nativeCompanion.request(method, path, body))
  if (!browserConnection) throw new Error('COMPANION_NOT_CONNECTED')
  return record(await browserRequest(browserConnection.endpoint, browserConnection.token, method, path, body))
}

function nativeConnection(value: unknown): CompanionConnection | null {
  const state = record(value)
  if (!state.deviceId) return null
  return {
    endpoint: endpointOf(text(state.endpoint ?? state.baseUrl, 240)),
    deviceId: id(state.deviceId),
    harnessWorkspaceEnabled: state.harnessWorkspaceEnabled === true,
    harnessWorkspaceWriteEnabled: state.harnessWorkspaceWriteEnabled === true,
  }
}

function parseSession(value: unknown): CompanionSession {
  const session = record(value)
  return {
    id: id(session.id),
    title: text(session.title, 160),
    ...(session.creatorId == null ? {} : { creatorId: id(session.creatorId) }),
    memberDeviceIds: list(session.memberDeviceIds ?? [], id),
    ...(typeof session.updatedAt === 'string' ? { updatedAt: text(session.updatedAt, 64) } : {}),
    ...(Number.isInteger(session.eventSeq) && (session.eventSeq as number) >= 0 ? { eventSeq: session.eventSeq as number } : {}),
    ...(session.handoff === true ? { handoff: true } : {}),
  }
}

function parseTask(value: unknown): CompanionTask {
  const task = record(value)
  const status = text(task.status, 20) as CompanionTaskStatus
  if (!STATUS.has(status)) throw new Error('COMPANION_INVALID_RESPONSE')
  const error = task.error ? record(task.error) : null
  return {
    id: id(task.id),
    ...(task.requestId === undefined ? {} : { requestId: text(task.requestId, 96) }),
    ...(task.sourceDeviceId === undefined ? {} : { sourceDeviceId: id(task.sourceDeviceId) }),
    targetDeviceId: task.targetDeviceId == null ? null : id(task.targetDeviceId),
    operation: text(task.operation, 80),
    status,
    ...(Number.isInteger(task.progress) && (task.progress as number) >= 0 && (task.progress as number) <= 100 ? { progress: task.progress as number } : {}),
    ...(typeof task.createdAt === 'string' ? { createdAt: text(task.createdAt, 64) } : {}),
    ...(typeof task.updatedAt === 'string' ? { updatedAt: text(task.updatedAt, 64) } : {}),
    ...(task.waitingReason == null ? {} : { waitingReason: text(task.waitingReason, 80) }),
    result: task.result ? record(task.result) : null,
    error: error ? { code: text(error.code, 80), message: text(error.message, 500) } : null,
  }
}

function parseSessionSnapshot(value: unknown): CompanionSessionSnapshot {
  const snapshot = record(value)
  return {
    session: parseSession(snapshot.session),
    tasks: list(snapshot.tasks ?? [], parseTask),
    ...(snapshot.nextBefore == null ? {} : { nextBefore: id(snapshot.nextBefore) }),
  }
}

async function renewBrowserConnection(current: CompanionConnection & { token: string }): Promise<void> {
  const reply = record(await browserRequest(current.endpoint, current.token, 'POST', `/v1/devices/${current.deviceId}/heartbeat`, { deviceId: current.deviceId }))
  if (id(record(reply.device).id) !== current.deviceId) throw new Error('COMPANION_INVALID_RESPONSE')
}

export const companion = {
  defaultEndpoint: DEFAULT_ENDPOINT,
  get isAndroid(): boolean { return Boolean(nativeCompanion) },
  async setHarnessWorkspace(enabled: boolean): Promise<boolean> {
    if (!nativeCompanion) throw new Error('COMPANION_NOT_CONNECTED')
    return record(await nativeCompanion.setHarnessWorkspace(enabled)).harnessWorkspaceEnabled === true
  },
  async setHarnessWorkspaceWrite(enabled: boolean): Promise<boolean> {
    if (!nativeCompanion) throw new Error('COMPANION_NOT_CONNECTED')
    return record(await nativeCompanion.setHarnessWorkspaceWrite(enabled)).harnessWorkspaceWriteEnabled === true
  },
  async shareInboxFile(relativePath: string): Promise<void> {
    if (!nativeCompanion) throw new Error('COMPANION_NOT_CONNECTED')
    await nativeCompanion.shareInboxFile(relativePath)
  },
  async status(): Promise<CompanionConnection | null> {
    if (nativeCompanion) return nativeConnection(await nativeCompanion.status())
    return browserConnection && { endpoint: browserConnection.endpoint, deviceId: browserConnection.deviceId }
  },
  async connect(input: string, secret: string): Promise<CompanionConnection> {
    const endpoint = endpointOf(input)
    const token = secret.trim()
    if (nativeCompanion) {
      if (token && !/^[\x21-\x7e]{16,256}$/.test(token)) throw new Error('COMPANION_TOKEN_INVALID')
      const state = nativeConnection(await nativeCompanion.connect(endpoint, token))
      if (!state) throw new Error('COMPANION_INVALID_RESPONSE')
      return state
    }

    // 浏览器刷新连接按钮时优先续租已有设备。这样不会为同一个浏览器页面反复登记新设备，
    // 服务重启或令牌失效时再使用登记凭据重新创建设备。
    const current = browserConnection
    if (current?.endpoint === endpoint) {
      try {
        await renewBrowserConnection(current)
        return { endpoint, deviceId: current.deviceId }
      } catch (cause) {
        if (!(cause instanceof Error) || cause.message !== 'UNAUTHENTICATED') throw cause
        browserConnection = null
      }
    }

    if (!/^[\x21-\x7e]{16,256}$/.test(token)) throw new Error('COMPANION_TOKEN_INVALID')
    const reply = record(await browserRequest(endpoint, token, 'POST', '/v1/devices/register', {
      name: '浏览器', platform: 'browser', protocolVersion: 1, capabilities: [], workspaceIds: [],
    }))
    const deviceId = id(record(reply.device).id)
    const deviceToken = text(reply.deviceToken, 256)
    if (!DEVICE_TOKEN.test(deviceToken)) throw new Error('COMPANION_INVALID_RESPONSE')
    browserConnection = { endpoint, deviceId, token: deviceToken }
    return { endpoint, deviceId }
  },
  async disconnect(): Promise<void> {
    if (nativeCompanion) await nativeCompanion.disconnect()
    browserConnection = null
  },
  async keepAlive(): Promise<void> {
    if (browserConnection) await renewBrowserConnection(browserConnection)
  },
  async devices(): Promise<CompanionDevice[]> {
    return list((await request('GET', '/v1/devices')).devices, value => {
      const device = record(value)
      return {
        id: id(device.id),
        name: text(device.name, 120),
        platform: text(device.platform, 40),
        capabilities: list(device.capabilities, capability => text(capability, 80)),
        workspaceIds: list(device.workspaceIds ?? [], value => {
          const workspaceId = text(value, 128)
          if (!WORKSPACE_ID.test(workspaceId)) throw new Error('COMPANION_INVALID_RESPONSE')
          return workspaceId
        }),
        online: device.online === true,
      }
    })
  },
  async sessions(): Promise<CompanionSession[]> {
    return list((await request('GET', '/v1/sessions')).sessions, parseSession)
  },
  async createSession(title: string, deviceId: string, memberDeviceIds: string[] = []): Promise<CompanionSession> {
    return parseSession((await request('POST', '/v1/sessions', { title, deviceId, memberDeviceIds })).session)
  },
  async addSessionMembers(sessionId: string, memberDeviceIds: string[]): Promise<CompanionSession> {
    return parseSession((await request('POST', `/v1/sessions/${id(sessionId)}/members`, { memberDeviceIds })).session)
  },
  async sessionSnapshot(idValue: string, page?: { limit: number; before?: string }): Promise<CompanionSessionSnapshot> {
    if (page && (!Number.isInteger(page.limit) || page.limit < 1 || page.limit > 100)) throw new Error('COMPANION_REQUEST_INVALID')
    const query = page ? `?limit=${page.limit}${page.before === undefined ? '' : `&before=${id(page.before)}`}` : ''
    return parseSessionSnapshot(await request('GET', `/v1/sessions/${id(idValue)}${query}`))
  },
  async task(idValue: string): Promise<CompanionTask> {
    return parseTask((await request('GET', `/v1/tasks/${id(idValue)}`)).task)
  },
  async createTask(input: CompanionTaskInput): Promise<CompanionTask> {
    return parseTask((await request('POST', '/v1/tasks', input)).task)
  },
}

export function newCompanionRequestId(): string {
  // 旧 WebView 已提供 getRandomValues，无需依赖 randomUUID。
  return 'ui-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function companionTextSize(content: string): number {
  return utf8.encode(content).byteLength
}

export async function companionFileDigest(content: string, expectedSha256: string): Promise<string> {
  // 保持原文件身份，并防止 UTF-8 编码器替换无效的单个 UTF-16 代理码元。
  if (!SHA256.test(expectedSha256)) throw new Error('FILE_DIGEST_MISMATCH')
  if (content.includes('\0') || /[\uD800-\uDFFF]/u.test(content)) throw new Error('FILE_TYPE_UNSUPPORTED')
  const bytes = utf8.encode(content)
  if (bytes.byteLength > 64 * 1024) throw new Error('FILE_TOO_LARGE')
  if (!crypto.subtle) throw new Error('COMPANION_DIGEST_UNAVAILABLE')
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function parseCompanionHandoffSnapshot(value: unknown): CompanionHandoffSnapshot {
  const snapshot = record(value)
  if (snapshot.turnState !== 'idle' && snapshot.turnState !== 'running') throw new Error('COMPANION_INVALID_RESPONSE')
  if (!Array.isArray(snapshot.messages) || snapshot.messages.length > 20) throw new Error('COMPANION_INVALID_RESPONSE')
  let totalBytes = 0
  const messages = list<CompanionHandoffSnapshot['messages'][number]>(snapshot.messages, entry => {
    const message = record(entry)
    if (message.role !== 'user' && message.role !== 'assistant') throw new Error('COMPANION_INVALID_RESPONSE')
    const content = text(message.text, 4096)
    const bytes = companionTextSize(content)
    totalBytes += bytes
    if (!content.trim() || bytes > 4096 || totalBytes > 64 * 1024) throw new Error('COMPANION_INVALID_RESPONSE')
    return { role: message.role, text: content }
  })
  return { turnState: snapshot.turnState, messages }
}
