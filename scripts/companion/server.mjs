import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { pathToFileURL } from 'node:url'

const PROTOCOL_VERSION = 1
const STATE_VERSION = 1
const DEFAULT_PORT = 8787
const MAX_JSON_BYTES = 1_048_576
const MAX_FILE_BYTES = 64 * 1024 * 1024
const MAX_INLINE_TEXT_BYTES = 64 * 1024
const MAX_EVENTS_PER_SESSION = 500
const MAX_SESSION_MEMBERS = 32
const DEFAULT_SESSION_TASK_LIMIT = 50
const MAX_SESSION_TASK_LIMIT = 100
const DEVICE_LEASE_MS = 45_000
const TASK_TIMEOUT_MS = 120_000
const DEVICE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/u
const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u
const INBOX_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,95}\.(csv|json|md|txt)$/iu
const CREDENTIAL = /^[\x21-\x7e]{16,256}$/u
const DEVICE_TOKEN = /^[A-Za-z0-9_-]{43}$/u
const SHA256 = /^[a-f0-9]{64}$/iu
const PLATFORMS = new Set(['android', 'windows', 'browser'])
const HANDOFF_OPERATIONS = new Set(['dsh.snapshot', 'dsh.prompt'])
const OPERATIONS = new Set(['device.info', 'files.list', 'files.read', 'files.write', 'files.replace', ...HANDOFF_OPERATIONS])
const WEB_ASSET = /^\/assets\/[A-Za-z0-9_-]+\.(?:js|css|png)$/u
const WEB_TYPES = new Map([
  ['html', 'text/html; charset=utf-8'], ['js', 'text/javascript; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'], ['png', 'image/png'], ['json', 'application/manifest+json'],
])
const INBOX_PLATFORMS = new Map([['android-private', 'android'], ['windows-inbox', 'windows']])
const ENCRYPTED_HEADER = Buffer.from('DSHC1')
const STATE_CONTEXT = 'companion:state:v1'

class ApiError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

function now() {
  return new Date().toISOString()
}

function newId(prefix) {
  return prefix + '_' + randomUUID().replaceAll('-', '')
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cleanText(value, field, maxBytes = 256) {
  if (typeof value !== 'string' || value.trim() === '' || /[\x00-\x1f\x7f]/u.test(value)) {
    throw new ApiError('INVALID_INPUT', field + ' 必须是有效文本')
  }
  const text = value.trim()
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new ApiError('INVALID_INPUT', field + ' 超出长度限制')
  return text
}

function assertId(value, field, pattern = DEVICE_ID) {
  if (typeof value !== 'string' || !pattern.test(value)) throw new ApiError('INVALID_INPUT', field + ' 格式无效')
  return value
}

function boundedInteger(value, field, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new ApiError('INVALID_INPUT', field + ' 数值无效')
  return value
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function seal(key, context, value) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(context))
  const encrypted = Buffer.concat([cipher.update(value), cipher.final()])
  return Buffer.concat([ENCRYPTED_HEADER, nonce, cipher.getAuthTag(), encrypted])
}

function unseal(key, context, value) {
  const start = ENCRYPTED_HEADER.length
  if (!value.subarray(0, start).equals(ENCRYPTED_HEADER) || value.length < start + 28) {
    throw new Error('协同存储密文格式无效')
  }
  const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(start, start + 12))
  decipher.setAAD(Buffer.from(context))
  decipher.setAuthTag(value.subarray(start + 12, start + 28))
  return Buffer.concat([decipher.update(value.subarray(start + 28)), decipher.final()])
}

function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  if (!record(value)) return JSON.stringify(value)
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}'
}

function normalizeDigest(value) {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !SHA256.test(value)) throw new ApiError('INVALID_INPUT', 'sha256 格式无效')
  return value.toLowerCase()
}

function validateInlineText(value) {
  if (typeof value !== 'string' || /[\u0000\uD800-\uDFFF]/u.test(value)) {
    throw new ApiError('INVALID_INPUT', 'content 必须是 UTF-8 文本')
  }
  if (Buffer.byteLength(value, 'utf8') > MAX_INLINE_TEXT_BYTES) {
    throw new ApiError('PAYLOAD_TOO_LARGE', '协同文本超过 64 KiB', 413)
  }
  return value
}

function verifyTextDigest(content, digest) {
  const bytes = Buffer.from(validateInlineText(content), 'utf8')
  const expected = normalizeDigest(digest)
  if (expected !== sha256(bytes)) throw new ApiError('FILE_DIGEST_MISMATCH', '协同文本摘要不匹配', 409)
  return { bytes: bytes.length, sha256: expected }
}

function validateRelativePath(value, allowRoot = false) {
  if (allowRoot && (value === undefined || value === '')) return ''
  // 路径按 Android 与 Windows 共同支持的形式校验，设备端仍要校验实际文件归属。
  if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf8') > 240 ||
      /[\\:<>"|?*\x00-\x1f\x7f\uD800-\uDFFF]/u.test(value) || value.startsWith('~') ||
      value.split('/').some(part => !part || part === '.' || part === '..' || part.trim() !== part || part.endsWith('.') ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part))) {
    throw new ApiError('INVALID_INPUT', 'relativePath 必须是工作区内的相对路径')
  }
  return value
}

function validateCapabilities(value) {
  if (!Array.isArray(value) || value.length > 16 || value.some(item => !OPERATIONS.has(item))) {
    throw new ApiError('INVALID_INPUT', 'capabilities 包含未登记的操作')
  }
  return [...new Set(value)].sort()
}

function validateWorkspaces(value) {
  if (!Array.isArray(value) || value.length > 32) throw new ApiError('INVALID_INPUT', 'workspaceIds 必须是有限数组')
  return [...new Set(value.map(id => assertId(id, 'workspaceId', WORKSPACE_ID)))].sort()
}

function table(value) {
  return Object.assign(Object.create(null), record(value) ? value : {})
}

class CompanionStore {
  constructor(stateDir, key) {
    this.key = key
    this.statePath = join(resolve(stateDir), 'state.json')
    this.fileDir = join(resolve(stateDir), 'files')
    mkdirSync(this.fileDir, { recursive: true, mode: 0o700 })
    this.listeners = new Map()
    this.uploading = new Set()
    this.writeFailed = false
    this.state = this.load()
  }

  load() {
    const saved = existsSync(this.statePath) ? readFileSync(this.statePath) : null
    let state = { version: STATE_VERSION }
    if (saved) {
      try {
        state = JSON.parse(unseal(this.key, STATE_CONTEXT, saved).toString('utf8'))
      } catch {
        throw new Error('协同状态无法解密，请核对 COMPANION_STATE_KEY；旧明文状态请使用新的状态目录')
      }
    }
    if (state.version !== STATE_VERSION) throw new Error('协同服务的状态版本不兼容')
    const devices = table(state.devices)
    for (const device of Object.values(devices)) device.leaseExpiresAt = 0
    return {
      version: STATE_VERSION,
      instanceId: state.instanceId ?? randomUUID(),
      devices,
      sessions: table(state.sessions),
      tasks: table(state.tasks),
      requests: table(state.requests),
      files: table(state.files),
    }
  }

  persist() {
    const temporary = this.statePath + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temporary, seal(this.key, STATE_CONTEXT, Buffer.from(JSON.stringify(this.state))), { mode: 0o600, flag: 'wx' })
      renameSync(temporary, this.statePath)
    } catch (error) {
      // 停止接受新请求，保留上一份完整状态，避免从未落盘的状态继续执行任务。
      this.writeFailed = true
      try {
        unlinkSync(temporary)
      } catch {
        // 临时文件可能尚未建立，保留原始写盘错误。
      }
      throw error
    }
  }

  get(tableName, id, code, message) {
    assertId(id, 'id')
    const value = this.state[tableName][id]
    if (!value) throw new ApiError(code, message, 404)
    return value
  }

  device(id) {
    return this.get('devices', id, 'DEVICE_NOT_FOUND', '设备不存在')
  }

  session(id) {
    return this.get('sessions', id, 'SESSION_NOT_FOUND', '会话不存在')
  }

  task(id) {
    return this.get('tasks', id, 'TASK_NOT_FOUND', '任务不存在')
  }

  file(id) {
    return this.get('files', id, 'FILE_NOT_FOUND', '文件不存在')
  }

  recordEvent(sessionId, type, deviceId, data) {
    const session = this.session(sessionId)
    session.eventSeq += 1
    session.updatedAt = now()
    const event = { id: session.eventSeq, type, at: session.updatedAt, deviceId, data }
    session.events.push(event)
    if (session.events.length > MAX_EVENTS_PER_SESSION) session.events.shift()
    this.persist()
    for (const response of this.listeners.get(sessionId) ?? []) writeEvent(response, event)
  }

  addListener(sessionId, response) {
    const listeners = this.listeners.get(sessionId) ?? new Set()
    this.listeners.set(sessionId, listeners)
    listeners.add(response)
    response.once('close', () => {
      listeners.delete(response)
      if (listeners.size === 0) this.listeners.delete(sessionId)
    })
  }
}

function online(device) {
  return device.leaseExpiresAt > Date.now()
}

function publicDevice(device) {
  return {
    id: device.id,
    name: device.name,
    platform: device.platform,
    capabilities: device.capabilities,
    workspaceIds: device.workspaceIds ?? [],
    online: online(device),
    lastSeenAt: device.lastSeenAt,
  }
}

function publicSession(session) {
  return {
    id: session.id,
    title: session.title,
    creatorId: session.creatorId,
    ...(session.handoff && { handoff: true }),
    memberDeviceIds: session.memberDeviceIds,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    eventSeq: session.eventSeq,
    lastEventId: session.eventSeq,
  }
}

function publicTaskSummary(task) {
  const visible = publicTask(task)
  return { id: visible.id, requestId: visible.requestId, sourceDeviceId: visible.sourceDeviceId, targetDeviceId: visible.targetDeviceId, operation: visible.operation, status: visible.status, progress: visible.progress, createdAt: visible.createdAt, updatedAt: visible.updatedAt, waitingReason: visible.waitingReason, error: visible.error }
}

function publicTask(task) {
  const { constraints, completionDigest, ...visible } = task
  return visible
}

function publicFile(file) {
  const { status, ...metadata } = file
  return { ...metadata, status }
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}

async function readBody(request, maxBytes) {
  if (Number(request.headers['content-length'] ?? 0) > maxBytes) {
    request.resume()
    throw new ApiError('PAYLOAD_TOO_LARGE', '请求体超过大小限制', 413)
  }
  const chunks = []
  let size = 0
  // 继续消费超限请求，使长连接客户端也能收到明确的 HTTP 错误。
  for await (const chunk of request) {
    size += chunk.length
    if (size <= maxBytes) chunks.push(chunk)
  }
  if (size > maxBytes) throw new ApiError('PAYLOAD_TOO_LARGE', '请求体超过大小限制', 413)
  return Buffer.concat(chunks, size)
}

function checkJsonDepth(value, depth = 0) {
  if (depth > 32) throw new ApiError('INVALID_JSON', 'JSON 嵌套过深')
  if (Array.isArray(value) || record(value)) {
    for (const child of Object.values(value)) checkJsonDepth(child, depth + 1)
  }
}

async function readJson(request) {
  const body = await readBody(request, MAX_JSON_BYTES)
  if (body.length === 0) return {}
  let value
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    throw new ApiError('INVALID_JSON', '请求体必须是有效的 UTF-8 JSON')
  }
  if (!record(value)) throw new ApiError('INVALID_JSON', '请求体必须是 JSON 对象')
  checkJsonDepth(value)
  return value
}

function readBearer(request) {
  const [scheme, token, extra] = (request.headers.authorization ?? '').split(' ')
  if (scheme !== 'Bearer' || extra !== undefined || !CREDENTIAL.test(token ?? '')) {
    throw new ApiError('UNAUTHENTICATED', '协同连接凭据无效', 401)
  }
  return token
}

function authenticateDevice(store, token) {
  if (!DEVICE_TOKEN.test(token)) throw new ApiError('UNAUTHENTICATED', '设备凭据无效', 401)
  const digest = sha256(token)
  const device = Object.values(store.state.devices).find(candidate => candidate.tokenHash === digest)
  if (!device) throw new ApiError('UNAUTHENTICATED', '设备凭据无效', 401)
  return device
}

function actorFor(device, assertedId = device.id) {
  if (assertId(assertedId, 'deviceId') !== device.id) {
    throw new ApiError('DEVICE_IDENTITY_MISMATCH', '设备凭据与请求设备不一致', 403)
  }
  return device.id
}

async function serveFrontend(response, frontend, path) {
  const entry = path === '/' ? '/index.html' : path
  if (!frontend || (entry !== '/index.html' && entry !== '/manifest.json' && !WEB_ASSET.test(entry))) return false
  let body
  try {
    body = await readFile(join(frontend, entry.slice(1)))
  } catch (error) {
    if (error.code === 'ENOENT') throw new ApiError('FRONTEND_UNAVAILABLE', '页面构建产物不可用，请先运行 npm run build', 404)
    throw error
  }
  response.writeHead(200, {
    'content-type': WEB_TYPES.get(entry.split('.').at(-1)),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
  })
  response.end(body)
  return true
}

export function createCompanionServer(options = {}) {
  const host = options.host ?? '127.0.0.1'
  const port = boundedInteger(options.port ?? 0, 'port', 0, 65535)
  const useTls = Boolean(options.tlsCert && options.tlsKey)
  if (Boolean(options.tlsCert) !== Boolean(options.tlsKey)) throw new Error('证书与私钥必须同时提供')
  if (!useTls && host !== '127.0.0.1') throw new Error('明文 HTTP 只能监听 127.0.0.1')
  const token = options.token ?? process.env.COMPANION_TOKEN
  if (!CREDENTIAL.test(token ?? '')) throw new Error('请通过 COMPANION_TOKEN 设置长度为 16 至 256 的本地登记凭据')
  const registrationDigest = Buffer.from(sha256(token), 'hex')
  const encodedKey = options.stateKey ?? process.env.COMPANION_STATE_KEY
  if (typeof encodedKey !== 'string' || !DEVICE_TOKEN.test(encodedKey)) {
    throw new Error('请通过 COMPANION_STATE_KEY 设置 32 字节 base64url 编码的本地存储密钥')
  }
  const key = Buffer.from(encodedKey, 'base64url')
  if (key.toString('base64url') !== encodedKey || encodedKey === token) throw new Error('协同存储密钥格式无效，且须与登记凭据独立')
  const store = new CompanionStore(options.stateDir ?? join(process.cwd(), '.companion'), key)
  const frontend = options.webDir ? resolve(options.webDir) : null

  async function handle(request, response) {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost')
      if (request.method === 'GET' && await serveFrontend(response, frontend, url.pathname)) return
      if (store.writeFailed) throw new ApiError('STORAGE_UNAVAILABLE', '协同服务存储不可用', 503)
      if (request.method === 'GET' && url.pathname === '/healthz') {
        sendJson(response, 200, { ok: true, protocolVersion: PROTOCOL_VERSION, instanceId: store.state.instanceId })
        return
      }

      const supplied = readBearer(request)
      if (request.method === 'POST' && url.pathname === '/v1/devices/register') {
        if (!timingSafeEqual(registrationDigest, Buffer.from(sha256(supplied), 'hex'))) {
          throw new ApiError('UNAUTHENTICATED', '设备登记凭据无效', 401)
        }
        await registerDevice(request, response, store)
        return
      }
      await route(request, response, url, store, authenticateDevice(store, supplied))
    } catch (error) {
      if (response.headersSent) {
        response.destroy()
        return
      }
      const apiError = error instanceof ApiError ? error : new ApiError('INTERNAL_ERROR', '协同服务内部错误', 500)
      sendJson(response, apiError.status, { error: { code: apiError.code, message: apiError.message } })
    }
  }

  // TLS 握手完成后才进入认证和业务处理。
  const server = useTls
    ? createHttpsServer({ cert: readFileSync(options.tlsCert), key: readFileSync(options.tlsKey), minVersion: 'TLSv1.2' }, handle)
    : createServer(handle)

  return {
    server,
    start() {
      return new Promise((resolveStart, reject) => {
        const onError = error => {
          server.off('listening', onListening)
          reject(error)
        }
        const onListening = () => {
          server.off('error', onError)
          const address = server.address()
          const actualPort = typeof address === 'object' && address ? address.port : port
          const authority = host.includes(':') ? '[' + host + ']' : host
          resolveStart({ port: actualPort, url: (useTls ? 'https://' : 'http://') + authority + ':' + actualPort })
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(port, host)
      })
    },
    close() {
      return new Promise((resolveClose, reject) => {
        server.close(error => error ? reject(error) : resolveClose())
        server.closeAllConnections()
      })
    },
  }
}

function pathParts(pathname) {
  try {
    return pathname.slice(1).split('/').map(decodeURIComponent)
  } catch {
    throw new ApiError('INVALID_INPUT', 'URL 路径编码无效')
  }
}

async function route(request, response, url, store, actor) {
  const [version, resource, id, action, ...rest] = pathParts(url.pathname)
  if (version !== 'v1') throw new ApiError('NOT_FOUND', '接口不存在', 404)
  const method = request.method
  // GET 查询时收束已过期任务，避免轮询端把断线前领取的任务永久显示为运行中。
  if (method === 'GET' && (resource === 'tasks' || resource === 'sessions')) routeWaitingTasks(store)

  if (resource === 'devices') {
    if (id === undefined && method === 'GET') return sendJson(response, 200, { devices: Object.values(store.state.devices).map(publicDevice) })
    if (action === 'heartbeat' && rest.length === 0 && method === 'POST') return heartbeat(request, response, store, actorFor(actor, id), actor)
    if (action === 'tasks' && rest.length === 1 && rest[0] === 'next' && method === 'GET') return nextTasks(response, store, actorFor(actor, id), url)
    if (action === 'tasks' && rest.length === 1 && rest[0] === 'handoff' && method === 'GET') return nextTasks(response, store, actorFor(actor, id), url, true)
  }

  if (resource === 'sessions' && rest.length === 0) {
    if (id === undefined && method === 'POST') return createSession(request, response, store, actor)
    if (id === undefined && method === 'GET') {
      const sessions = Object.values(store.state.sessions)
        .filter(session => !session.revokedAt && session.memberDeviceIds.includes(actor.id))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(publicSession)
      return sendJson(response, 200, { sessions })
    }
    if (id && action === undefined && method === 'GET') return getSession(response, store, id, url, actor)
    if (id && action === 'events' && method === 'GET') return sessionEvents(request, response, store, id, url, actor)
    if (id && action === 'members' && method === 'POST') return addSessionMembers(request, response, store, id, actor)
    if (id && action === 'revoke' && method === 'POST') return revokeHandoff(response, store, id, actor)
  }

  if (resource === 'tasks' && rest.length === 0) {
    if (id === undefined && method === 'POST') return createTask(request, response, store, actor)
    if (id && action === undefined && method === 'GET') {
      const task = store.task(id)
      assertTaskAccess(task, actor)
      if (HANDOFF_OPERATIONS.has(task.operation)) assertSessionAccess(store.session(task.sessionId), actor.id)
      return sendJson(response, 200, { task: publicTask(task) })
    }
    const handler = new Map([['claim', claimTask], ['progress', progressTask], ['complete', completeTask], ['cancel', cancelTask]]).get(action)
    if (id && handler && method === 'POST') return handler(request, response, store, store.task(id), actor)
  }

  if (resource === 'files' && rest.length === 0) {
    if (id === undefined && method === 'POST') return createFile(request, response, store, actor)
    if (id && action === 'upload' && method === 'PUT') return uploadFile(request, response, store, store.file(id), actor)
    if (id && action === 'download' && method === 'GET') return downloadFile(response, store, store.file(id), actor)
    if (id && action === undefined && method === 'GET') {
      const file = store.file(id)
      assertFileAccess(file, actor)
      return sendJson(response, 200, { file: publicFile(file), downloadUrl: '/v1/files/' + file.id + '/download' })
    }
  }

  throw new ApiError('NOT_FOUND', '接口不存在', 404)
}

function assertTaskAccess(task, actor) {
  if (task.sourceDeviceId !== actor.id && task.targetDeviceId !== actor.id && task.claimedBy !== actor.id) {
    throw new ApiError('TASK_ACCESS_DENIED', '设备未关联该任务', 403)
  }
}

async function registerDevice(request, response, store) {
  const body = await readJson(request)
  if (body.id !== undefined || body.deviceId !== undefined) throw new ApiError('INVALID_INPUT', '设备标识由服务分配')
  if (body.protocolVersion !== undefined && body.protocolVersion !== PROTOCOL_VERSION) {
    throw new ApiError('INCOMPATIBLE_PROTOCOL', '设备协议版本不兼容', 409)
  }
  if (!PLATFORMS.has(body.platform)) throw new ApiError('INVALID_INPUT', 'platform 未登记')
  const deviceToken = randomBytes(32).toString('base64url')
  const device = {
    id: newId('dev'),
    name: cleanText(body.name, 'name', 120),
    platform: body.platform,
    capabilities: validateCapabilities(body.capabilities ?? []),
    workspaceIds: validateWorkspaces(body.workspaceIds ?? []),
    tokenHash: sha256(deviceToken),
    createdAt: now(),
    lastSeenAt: now(),
    leaseExpiresAt: Date.now() + DEVICE_LEASE_MS,
  }
  store.state.devices[device.id] = device
  store.persist()
  routeWaitingTasks(store)
  sendJson(response, 200, { device: publicDevice(device), deviceToken, leaseMs: DEVICE_LEASE_MS, protocolVersion: PROTOCOL_VERSION })
}

async function heartbeat(request, response, store, deviceId, device) {
  const body = await readJson(request)
  actorFor(device, body.deviceId)
  const capabilities = body.capabilities === undefined ? device.capabilities : validateCapabilities(body.capabilities)
  const workspaceIds = body.workspaceIds === undefined ? device.workspaceIds ?? [] : validateWorkspaces(body.workspaceIds)
  const name = body.name === undefined ? device.name : cleanText(body.name, 'name', 120)
  Object.assign(device, { name, capabilities, workspaceIds, lastSeenAt: now(), leaseExpiresAt: Date.now() + DEVICE_LEASE_MS })
  store.state.devices[deviceId] = device
  store.persist()
  routeWaitingTasks(store)
  sendJson(response, 200, { device: publicDevice(device), leaseMs: DEVICE_LEASE_MS })
}

async function createSession(request, response, store, actor) {
  const body = await readJson(request)
  const creatorId = actorFor(actor, body.deviceId)
  const memberDeviceIds = sessionMembers(store, [creatorId], body.memberDeviceIds ?? [])
  if (body.handoff !== undefined && typeof body.handoff !== 'boolean') throw new ApiError('INVALID_INPUT', '接力标志必须是布尔值')
  if (body.handoff && (memberDeviceIds.length !== 2 || ![...HANDOFF_OPERATIONS].every(op => actor.capabilities.includes(op)))) {
    throw new ApiError('INVALID_INPUT', '请由运行 DSH 的设备指定一个接力设备')
  }
  const session = {
    id: newId('ses'),
    title: cleanText(body.title ?? '新会话', 'title', 160),
    creatorId,
    memberDeviceIds,
    ...(body.handoff && { handoff: true }),
    createdAt: now(),
    updatedAt: now(),
    eventSeq: 0,
    events: [],
  }
  store.state.sessions[session.id] = session
  store.recordEvent(session.id, 'session.created', creatorId, { title: session.title })
  sendJson(response, 201, { session: publicSession(session) })
}

function sessionMembers(store, current, requested) {
  if (!Array.isArray(requested) || requested.length > MAX_SESSION_MEMBERS) {
    throw new ApiError('INVALID_INPUT', 'memberDeviceIds 必须是有限设备列表')
  }
  const members = [...new Set([...current, ...requested.map(id => store.device(id).id)])]
  if (members.length > MAX_SESSION_MEMBERS) throw new ApiError('INVALID_INPUT', '会话成员数量超限')
  return members
}

async function addSessionMembers(request, response, store, id, actor) {
  const session = store.session(id)
  const body = await readJson(request)
  if (session.creatorId !== actor.id) throw new ApiError('SESSION_ACCESS_DENIED', '只有创建者可以添加会话设备', 403)
  if (session.handoff) throw new ApiError('SESSION_ACCESS_DENIED', '接力会话只允许最初指定的设备加入', 403)
  const members = sessionMembers(store, session.memberDeviceIds, body.memberDeviceIds)
  if (members.length !== session.memberDeviceIds.length) {
    session.memberDeviceIds = members
    store.recordEvent(id, 'session.members_added', actor.id, { memberDeviceIds: members })
    routeWaitingTasks(store)
  }
  sendJson(response, 200, { session: publicSession(session) })
}

function revokeHandoff(response, store, id, actor) {
  const session = store.session(id)
  if (!session.handoff || session.creatorId !== actor.id) {
    throw new ApiError('SESSION_ACCESS_DENIED', '只有原会话设备可以撤销接力', 403)
  }
  if (!session.revokedAt) {
    session.revokedAt = now()
    for (const task of Object.values(store.state.tasks)) {
      if (task.sessionId === id && ['waiting', 'queued'].includes(task.status)) {
        Object.assign(task, { status: 'canceled', waitingReason: null, updatedAt: now(),
          error: { code: 'HANDOFF_REVOKED', message: '原会话设备已撤销接力' } })
      }
    }
    store.recordEvent(id, 'session.revoked', actor.id, {})
    for (const stream of store.listeners.get(id) ?? []) stream.end()
  }
  sendJson(response, 200, { revoked: true })
}

function getSession(response, store, id, url, actor) {
  const session = store.session(id)
  assertSessionAccess(session, actor.id)
  const limit = boundedInteger(Number(url.searchParams.get('limit') ?? DEFAULT_SESSION_TASK_LIMIT), 'limit', 1, MAX_SESSION_TASK_LIMIT)
  const before = url.searchParams.get('before')
  const taskIds = Object.keys(store.state.tasks)
  let index = taskIds.length - 1
  if (before !== null) {
    assertId(before, 'before')
    if (store.state.tasks[before]?.sessionId !== session.id) {
      throw new ApiError('INVALID_INPUT', '会话任务游标无效')
    }
    index = taskIds.indexOf(before) - 1
  }
  // 任务以创建顺序写入。按任务标识翻页，新增任务不会移动已经读取的页边界。
  const tasks = []
  let nextBefore = null
  for (; index >= 0; index--) {
    const task = store.state.tasks[taskIds[index]]
    if (task.sessionId !== session.id || (task.sourceDeviceId !== actor.id && task.targetDeviceId !== actor.id)) continue
    if (tasks.length === limit) {
      nextBefore = tasks.at(-1).id
      break
    }
    tasks.push(publicTaskSummary(task))
  }
  sendJson(response, 200, { session: publicSession(session), events: session.events, tasks, nextBefore })
}

function writeEvent(response, event) {
  if (response.destroyed) return
  const frame = 'id: ' + event.id + '\nevent: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n'
  // 断开读得过慢的客户端，用其历史游标补齐。
  if (!response.write(frame) && response.writableLength > MAX_JSON_BYTES) response.destroy()
}

function sessionEvents(request, response, store, id, url, actor) {
  const session = store.session(id)
  assertSessionAccess(session, actor.id)
  const after = boundedInteger(Number(url.searchParams.get('after') ?? request.headers['last-event-id'] ?? 0), 'after', 0, Number.MAX_SAFE_INTEGER)
  const first = session.events[0]?.id ?? 1
  if (after > session.eventSeq || (after > 0 && after < first - 1)) {
    throw new ApiError('EVENT_CURSOR_EXPIRED', '事件游标不可用，请重新读取会话快照', 409)
  }
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  })
  response.flushHeaders()
  for (const event of session.events) if (event.id > after) writeEvent(response, event)
  if (response.destroyed) return
  store.addListener(id, response)
  const keepAlive = setInterval(() => {
    if (!response.write(': keep-alive\n\n') && response.writableLength > MAX_JSON_BYTES) response.destroy()
  }, 15_000)
  response.once('close', () => clearInterval(keepAlive))
}

function assertSessionAccess(session, deviceId) {
  if (session.revokedAt) throw new ApiError('HANDOFF_REVOKED', '原会话设备已撤销接力', 403)
  if (!session.memberDeviceIds.includes(deviceId)) throw new ApiError('SESSION_ACCESS_DENIED', '设备未关联该会话', 403)
}

const TASK_KEYS = {
  'device.info': [], 'dsh.snapshot': [], 'dsh.prompt': ['text'],
  'files.list': ['workspaceId', 'relativePath'], 'files.read': ['workspaceId', 'relativePath'],
  'files.write': ['workspaceId', 'relativePath', 'content', 'sha256'],
  'files.replace': ['workspaceId', 'relativePath', 'content', 'sha256', 'expectedSha256'],
}

function handoffText(value, maxBytes) {
  const text = validateInlineText(value)
  if (!text.trim() || Buffer.byteLength(text, 'utf8') > maxBytes) throw new ApiError('INVALID_INPUT', '接力消息正文为空或超出长度限制')
  return text
}

function normalizeTaskPayload(operation, value = {}) {
  if (!record(value)) throw new ApiError('INVALID_INPUT', 'payload 必须是对象')
  const allowed = TASK_KEYS[operation]
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new ApiError('INVALID_INPUT', 'payload 包含未登记的参数')
  if (allowed.length === 0) return {}
  if (operation === 'dsh.prompt') {
    const text = handoffText(value.text, 16 * 1024)
    if (text.trimStart().startsWith('/')) throw new ApiError('INVALID_INPUT', '接力仅接收对话消息')
    return { text }
  }
  const payload = {
    workspaceId: assertId(value.workspaceId, 'workspaceId', WORKSPACE_ID),
    relativePath: validateRelativePath(value.relativePath, operation === 'files.list'),
  }
  if (operation === 'files.write') {
    if (!INBOX_PLATFORMS.has(payload.workspaceId)) throw new ApiError('INVALID_INPUT', '文件只能写入协同收件目录')
    if (!INBOX_NAME.test(payload.relativePath) || payload.relativePath.includes('..')) {
      throw new ApiError('INVALID_INPUT', '收件只接受单个 .txt、.md、.csv 或 .json 文件名')
    }
    const { sha256: digest } = verifyTextDigest(value.content, value.sha256)
    return { ...payload, content: value.content, sha256: digest }
  }
  if (operation === 'files.replace') {
    if (INBOX_PLATFORMS.has(payload.workspaceId)) throw new ApiError('INVALID_INPUT', '文件修改须使用支持写入的共享工作区')
    const { sha256: digest } = verifyTextDigest(value.content, value.sha256)
    return { ...payload, content: value.content, sha256: digest, expectedSha256: normalizeDigest(value.expectedSha256) }
  }
  return payload
}

function normalizeFileRefs(value = []) {
  if (!Array.isArray(value) || value.length > 16) throw new ApiError('INVALID_INPUT', 'fileRefs 无效')
  return value.map(ref => {
    if (!record(ref) || Object.keys(ref).some(key => !['deviceId', 'workspaceId', 'relativePath', 'sha256'].includes(key))) {
      throw new ApiError('INVALID_INPUT', '文件引用无效')
    }
    const digest = normalizeDigest(ref.sha256)
    return {
      deviceId: assertId(ref.deviceId, '文件设备 ID'),
      workspaceId: assertId(ref.workspaceId, '文件 workspaceId', WORKSPACE_ID),
      relativePath: validateRelativePath(ref.relativePath),
      ...(digest === undefined ? {} : { sha256: digest }),
    }
  })
}

function taskConstraints(body, operation, payload, fileRefs) {
  const targetPlatform = body.targetPlatform ?? null
  if (targetPlatform !== null && targetPlatform !== 'android' && targetPlatform !== 'windows') {
    throw new ApiError('INVALID_INPUT', '目标设备平台无效')
  }
  const explicitTarget = body.targetDeviceId === undefined ? null : assertId(body.targetDeviceId, 'targetDeviceId')
  if (operation === 'device.info' && (payload.workspaceId !== undefined || fileRefs.length > 0)) throw new ApiError('INVALID_INPUT', 'device.info 不接受工作区或文件引用')
  if (operation === 'files.write') {
    if (fileRefs.length > 0) throw new ApiError('INVALID_INPUT', 'files.write 不接受文件引用')
    if (targetPlatform && targetPlatform !== INBOX_PLATFORMS.get(payload.workspaceId)) {
      throw new ApiError('WORKSPACE_MISMATCH', '收件目录与目标平台不一致', 409)
    }
  }
  if (fileRefs.length === 0) return { explicitTarget, targetPlatform, fileDeviceId: null }
  // 文件读取的引用固定原件来源，任务只能交给持有对应文件的设备。
  if (operation !== 'files.read' || fileRefs.length !== 1) {
    throw new ApiError('INVALID_INPUT', '读取文件任务可以使用一条文件引用')
  }
  const [ref] = fileRefs
  if (ref.workspaceId !== payload.workspaceId || ref.relativePath !== payload.relativePath || (explicitTarget && explicitTarget !== ref.deviceId)) {
    throw new ApiError('FILE_SOURCE_MISMATCH', '文件引用与任务目标不一致', 409)
  }
  return { explicitTarget, targetPlatform, fileDeviceId: ref.deviceId }
}

function capable(device, task) {
  if (!device.capabilities.includes(task.operation)) return false
  if (task.constraints.targetPlatform && device.platform !== task.constraints.targetPlatform) return false
  if (task.operation === 'files.write' && INBOX_PLATFORMS.get(task.payload.workspaceId) !== device.platform) return false
  return !task.payload.workspaceId || (device.workspaceIds ?? []).includes(task.payload.workspaceId)
}

function selectTarget(store, task) {
  const session = store.session(task.sessionId)
  // 文件任务一旦选定原件所在设备或收件设备，暂时离线时保留这条归属。
  const assignedFileDevice = task.operation.startsWith('files.') ? task.targetDeviceId : null
  const fixedDeviceId = task.constraints.explicitTarget ?? task.constraints.fileDeviceId ?? assignedFileDevice
  if (fixedDeviceId) {
    const fixedDevice = store.device(fixedDeviceId)
    if (!capable(fixedDevice, task)) return { deviceId: fixedDeviceId, waitingReason: 'CAPABILITY_UNAVAILABLE' }
    return { deviceId: fixedDeviceId, waitingReason: online(fixedDevice) ? null : 'DEVICE_OFFLINE' }
  }
  const matching = session.memberDeviceIds.map(id => store.device(id)).filter(device => capable(device, task))
  // 文件工作区归属可能重复。保留待处理状态，直到目标由用户或文件引用明确给出。
  const candidates = task.operation === 'device.info' ? matching.filter(device => device.id !== task.sourceDeviceId) : matching
  if (candidates.length === 0) return { deviceId: null, waitingReason: 'CAPABILITY_UNAVAILABLE' }
  const available = candidates.filter(online)
  if (task.operation.startsWith('files.') && candidates.length > 1 || available.length > 1) {
    return { deviceId: null, waitingReason: 'AMBIGUOUS_TARGET' }
  }
  if (available.length === 1) return { deviceId: available[0].id, waitingReason: null }
  return { deviceId: candidates.length === 1 ? candidates[0].id : null, waitingReason: 'DEVICE_OFFLINE' }
}

function routeWaitingTasks(store) {
  for (const task of Object.values(store.state.tasks)) {
    if (expireRunningTask(store, task)) continue
    if ((task.status !== 'waiting' && task.status !== 'queued') || !task.constraints) continue
    const selected = selectTarget(store, task)
    if (task.targetDeviceId === selected.deviceId && task.waitingReason === selected.waitingReason) continue
    task.targetDeviceId = selected.deviceId
    task.waitingReason = selected.waitingReason
    task.status = selected.waitingReason === null ? 'queued' : 'waiting'
    task.updatedAt = now()
    store.recordEvent(task.sessionId, 'task.routed', task.targetDeviceId, {
      taskId: task.id, status: task.status, targetDeviceId: task.targetDeviceId, waitingReason: task.waitingReason,
    })
  }
}

function expireRunningTask(store, task) {
  if (task.status !== 'running' || task.runExpiresAt > Date.now()) return false
  // 领取后的本地操作可能已经完成。超时只收束状态，避免把未知结果的操作再次派发。
  const error = { code: 'TASK_RESULT_UNKNOWN', message: '执行端未在有效时间内回执，实际执行结果未知' }
  Object.assign(task, { status: 'failed', error, updatedAt: now() })
  store.recordEvent(task.sessionId, 'task.completed', task.claimedBy, { taskId: task.id, status: task.status, errorCode: error.code })
  return true
}

async function createTask(request, response, store, actor) {
  const body = await readJson(request)
  const requestId = assertId(body.requestId, 'requestId', REQUEST_ID)
  const sourceDeviceId = actorFor(actor, body.sourceDeviceId)
  const sessionId = assertId(body.sessionId, 'sessionId')
  const session = store.session(sessionId)
  assertSessionAccess(session, actor.id)
  const operation = body.operation
  if (!OPERATIONS.has(operation)) throw new ApiError('UNSUPPORTED_OPERATION', '操作类型未登记')
  const payload = normalizeTaskPayload(operation, body.payload)
  const fileRefs = normalizeFileRefs(body.fileRefs)
  const constraints = taskConstraints(body, operation, payload, fileRefs)
  const fixedDeviceId = constraints.explicitTarget ?? constraints.fileDeviceId
  // 接力命令只接受分享时指定的设备，且始终由原会话所在设备执行。
  if (HANDOFF_OPERATIONS.has(operation) && (!session.handoff || actor.id === session.creatorId || fixedDeviceId !== session.creatorId || fileRefs.length)) {
    throw new ApiError('SESSION_ACCESS_DENIED', '接力任务必须由获准设备发送给原会话设备', 403)
  }
  if (session.handoff && !HANDOFF_OPERATIONS.has(operation)) throw new ApiError('INVALID_INPUT', '文件任务使用普通协同会话')
  if (operation === 'files.replace' && !constraints.explicitTarget) {
    throw new ApiError('INVALID_INPUT', '修改文件必须指定原文件所在设备')
  }
  if (fixedDeviceId) assertSessionAccess(session, fixedDeviceId)
  const key = sourceDeviceId + ':' + requestId
  const requestDigest = sha256(canonicalJson({ sessionId, operation, constraints, payload, fileRefs }))
  const previous = store.state.requests[key]
  if (previous) {
    if (previous.digest !== requestDigest) throw new ApiError('REQUEST_ID_REUSED', 'requestId 已用于另一条请求', 409)
    sendJson(response, 200, { task: publicTask(store.task(previous.taskId)), duplicate: true })
    return
  }
  const task = {
    id: newId('tsk'), requestId, sessionId, sourceDeviceId, operation, constraints, payload, fileRefs,
    targetDeviceId: null, waitingReason: null, status: 'waiting', progress: 0, createdAt: now(), updatedAt: now(),
    claimedBy: null, result: null, error: null,
  }
  const selected = selectTarget(store, task)
  task.targetDeviceId = selected.deviceId
  task.waitingReason = selected.waitingReason
  task.status = selected.waitingReason === null ? 'queued' : 'waiting'
  store.state.tasks[task.id] = task
  store.state.requests[key] = { taskId: task.id, digest: requestDigest }
  store.recordEvent(sessionId, 'task.created', sourceDeviceId, {
    taskId: task.id, operation, targetDeviceId: task.targetDeviceId, status: task.status, waitingReason: task.waitingReason,
  })
  sendJson(response, 202, { task: publicTask(task), duplicate: false })
}

function nextTasks(response, store, id, url, handoff = false) {
  const device = store.device(id)
  const limit = boundedInteger(Number(url.searchParams.get('limit') ?? (handoff ? 3 : 20)), 'limit', 1, 50)
  device.lastSeenAt = now()
  device.leaseExpiresAt = Date.now() + DEVICE_LEASE_MS
  routeWaitingTasks(store)
  const tasks = []
  let bytes = 32
  for (const task of Object.values(store.state.tasks)) {
    if (HANDOFF_OPERATIONS.has(task.operation) !== handoff) continue
    if (task.status !== 'queued' || task.targetDeviceId !== id || !task.constraints || !capable(device, task)) continue
    const visible = publicTask(task)
    bytes += Buffer.byteLength(JSON.stringify(visible)) + 1
    if (bytes > MAX_JSON_BYTES || tasks.length >= limit) break
    tasks.push(visible)
  }
  sendJson(response, 200, { tasks })
}

async function claimTask(request, response, store, task, actor) {
  const body = await readJson(request)
  const id = actorFor(actor, body.deviceId)
  routeWaitingTasks(store)
  if (task.targetDeviceId !== id) throw new ApiError('TASK_TARGET_MISMATCH', '任务不属于该设备', 403)
  if (task.status !== 'queued' || !task.constraints || !online(actor) || !capable(actor, task)) {
    throw new ApiError('TASK_NOT_CLAIMABLE', '任务当前不能领取', 409)
  }
  Object.assign(task, { status: 'running', claimedBy: id, runExpiresAt: Date.now() + TASK_TIMEOUT_MS, updatedAt: now() })
  store.recordEvent(task.sessionId, 'task.started', id, { taskId: task.id, operation: task.operation })
  sendJson(response, 200, { task: publicTask(task) })
}

function assertTaskExecutor(task, id) {
  if (task.claimedBy === id) return
  if (task.targetDeviceId === id) throw new ApiError('TASK_NOT_RUNNING', '请先领取任务', 409)
  throw new ApiError('TASK_OWNER_MISMATCH', '设备不能操作该任务', 403)
}

async function progressTask(request, response, store, task, actor) {
  const body = await readJson(request)
  const id = actorFor(actor, body.deviceId)
  assertTaskExecutor(task, id)
  expireRunningTask(store, task)
  if (task.status !== 'running') throw new ApiError('TASK_NOT_RUNNING', '任务当前不在运行', 409)
  const progress = boundedInteger(body.progress, 'progress', task.progress, 100)
  const message = body.message === undefined ? undefined : cleanText(body.message, 'message', 500)
  Object.assign(task, { progress, updatedAt: now() })
  store.recordEvent(task.sessionId, 'task.progress', id, { taskId: task.id, progress, message })
  sendJson(response, 200, { task: publicTask(task) })
}

function completionResult(task, result) {
  if (!record(result)) throw new ApiError('INVALID_INPUT', 'result 必须是对象')
  if (task.operation === 'dsh.prompt') {
    if (result.accepted !== true) throw new ApiError('INVALID_INPUT', '接力提交回执无效')
    return { accepted: true }
  }
  if (task.operation === 'dsh.snapshot') {
    if (!['idle', 'running'].includes(result.turnState) || !Array.isArray(result.messages) || result.messages.length > 20) {
      throw new ApiError('INVALID_INPUT', '接力会话回执无效')
    }
    let bytes = 0
    const messages = result.messages.map(message => {
      if (!record(message) || !['user', 'assistant'].includes(message.role)) throw new ApiError('INVALID_INPUT', '接力会话消息角色无效')
      const text = handoffText(message.text, 4096)
      bytes += Buffer.byteLength(text, 'utf8')
      return { role: message.role, text }
    })
    if (bytes > MAX_INLINE_TEXT_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE', '接力会话回执超过大小限制', 413)
    return { turnState: result.turnState, messages }
  }
  if (!['files.read', 'files.write', 'files.replace'].includes(task.operation)) return result
  const { workspaceId, relativePath } = task.payload
  if (result.workspaceId !== workspaceId || result.relativePath !== relativePath) {
    throw new ApiError('FILE_SOURCE_MISMATCH', '回执文件与任务路径不一致', 409)
  }
  if (task.operation === 'files.write' || task.operation === 'files.replace') {
    const { bytes, sha256: digest } = verifyTextDigest(task.payload.content, task.payload.sha256)
    if (result.bytes !== bytes || normalizeDigest(result.sha256) !== digest) {
      throw new ApiError('FILE_DIGEST_MISMATCH', '文件回执与请求内容不一致', 409)
    }
    return { workspaceId, relativePath, bytes, sha256: digest }
  }
  const { bytes, sha256: digest } = verifyTextDigest(result.content, result.sha256)
  const referenceDigest = task.fileRefs[0]?.sha256
  if (result.encoding !== 'utf8' || result.bytes !== bytes || (referenceDigest && referenceDigest !== digest)) {
    throw new ApiError('FILE_DIGEST_MISMATCH', '读取回执与文本或文件引用不一致', 409)
  }
  return { workspaceId, relativePath, encoding: 'utf8', bytes, sha256: digest, content: result.content }
}

async function completeTask(request, response, store, task, actor) {
  const body = await readJson(request)
  const id = actorFor(actor, body.deviceId)
  assertTaskExecutor(task, id)
  expireRunningTask(store, task)
  if (typeof body.ok !== 'boolean') throw new ApiError('INVALID_INPUT', 'ok 必须为布尔值')
  const status = body.ok ? 'succeeded' : 'failed'
  const result = body.ok ? completionResult(task, body.result ?? {}) : null
  const error = body.ok ? null : {
    code: assertId(body.error?.code ?? 'TASK_FAILED', 'error.code'),
    message: cleanText(body.error?.message ?? '任务失败', 'error.message', 500),
  }
  const completionDigest = sha256(canonicalJson({ status, result, error }))
  if (task.completionDigest) {
    if (completionDigest !== task.completionDigest) throw new ApiError('TASK_RESULT_CONFLICT', '任务已有不同的完成结果', 409)
    sendJson(response, 200, { task: publicTask(task) })
    return
  }
  if (task.status !== 'running') throw new ApiError('TASK_NOT_RUNNING', '任务当前不能完成', 409)
  Object.assign(task, { status, result, error, completionDigest, updatedAt: now() })
  if (body.ok) task.progress = 100
  store.recordEvent(task.sessionId, 'task.completed', id, { taskId: task.id, status, errorCode: error?.code })
  sendJson(response, 200, { task: publicTask(task) })
}

async function cancelTask(request, response, store, task, actor) {
  const body = await readJson(request)
  const id = actorFor(actor, body.deviceId)
  if (id !== task.sourceDeviceId && id !== task.targetDeviceId) {
    throw new ApiError('TASK_OWNER_MISMATCH', '设备不能取消该任务', 403)
  }
  if (task.status === 'running') throw new ApiError('TASK_ALREADY_RUNNING', '已领取的任务由执行设备结束', 409)
  if (task.status === 'queued' || task.status === 'waiting') {
    Object.assign(task, { status: 'canceled', updatedAt: now(), error: { code: 'CANCELED', message: '任务已取消' } })
    store.recordEvent(task.sessionId, 'task.canceled', id, { taskId: task.id })
  }
  sendJson(response, 200, { task: publicTask(task) })
}

function assertFileAccess(file, actor) {
  if (actor.id !== file.deviceId && actor.id !== file.targetDeviceId) {
    throw new ApiError('FILE_ACCESS_DENIED', '设备没有此文件的访问权限', 403)
  }
}

async function createFile(request, response, store, actor) {
  const body = await readJson(request)
  const session = store.session(body.sessionId)
  const deviceId = actorFor(actor, body.deviceId)
  assertSessionAccess(session, deviceId)
  const targetDeviceId = body.targetDeviceId ?? session.creatorId ?? deviceId
  assertId(targetDeviceId, 'targetDeviceId')
  assertSessionAccess(session, targetDeviceId)
  const file = {
    id: newId('fil'),
    sessionId: session.id,
    deviceId,
    targetDeviceId,
    name: cleanText(body.name, 'name', 160),
    workspaceId: body.workspaceId === undefined ? undefined : assertId(body.workspaceId, 'workspaceId', WORKSPACE_ID),
    relativePath: validateRelativePath(body.relativePath),
    mime: body.mime === undefined ? 'application/octet-stream' : cleanText(body.mime, 'mime', 120),
    size: boundedInteger(body.size, 'size', 0, MAX_FILE_BYTES),
    sha256: normalizeDigest(body.sha256),
    status: 'pending',
    createdAt: now(),
  }
  store.state.files[file.id] = file
  store.persist()
  sendJson(response, 201, { file: publicFile(file), uploadUrl: '/v1/files/' + file.id + '/upload' })
}

async function uploadFile(request, response, store, file, actor) {
  if (file.deviceId !== actor.id) throw new ApiError('FILE_ACCESS_DENIED', '只有登记文件的设备可以上传', 403)
  if (store.uploading.has(file.id)) throw new ApiError('FILE_UPLOAD_BUSY', '已经在上传该文件', 409)
  store.uploading.add(file.id)
  const target = join(store.fileDir, file.id + '.bin')
  const temporary = target + '.' + randomUUID() + '.tmp'
  try {
    const body = await readBody(request, file.size)
    if (body.length !== file.size) throw new ApiError('FILE_SIZE_MISMATCH', '文件大小与登记值不一致')
    const actualSha = sha256(body)
    if (file.sha256 && file.sha256 !== actualSha) {
      throw new ApiError('FILE_DIGEST_MISMATCH', '文件校验摘要不一致')
    }
    if (file.status !== 'ready') {
      await writeFile(temporary, seal(store.key, 'companion:file:' + file.id, body), { mode: 0o600, flag: 'wx' })
      await rename(temporary, target)
      Object.assign(file, { sha256: actualSha, status: 'ready' })
      store.persist()
    }
    sendJson(response, 200, { file: publicFile(file) })
  } finally {
    store.uploading.delete(file.id)
    await unlink(temporary).catch(() => {})
  }
}

async function downloadFile(response, store, file, actor) {
  assertFileAccess(file, actor)
  if (file.status !== 'ready') throw new ApiError('FILE_NOT_READY', '文件尚未上传完成', 409)
  const path = join(store.fileDir, file.id + '.bin')
  if (!existsSync(path)) throw new ApiError('FILE_NOT_FOUND', '文件内容不存在', 404)
  const body = unseal(store.key, 'companion:file:' + file.id, await readFile(path))
  if (body.length !== file.size || sha256(body) !== file.sha256) throw new ApiError('FILE_DIGEST_MISMATCH', '下载文件校验失败', 409)
  // 固定下载头，原始 MIME 只作为元数据保存。
  response.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-disposition': 'attachment',
    'content-length': file.size,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-file-sha256': file.sha256,
  })
  response.end(body)
}

function parseCli(argv) {
  const options = { port: DEFAULT_PORT }
  const valueOptions = new Map([['--host', 'host'], ['--port', 'port'], ['--state-dir', 'stateDir'], ['--tls-cert', 'tlsCert'], ['--tls-key', 'tlsKey'], ['--web-dir', 'webDir']])
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }
    const key = valueOptions.get(arg)
    if (!key || !argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error('参数无效或缺失 ' + arg)
    const value = argv[++index]
    options[key] = key === 'port' ? Number(value) : value
  }
  return options
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const options = parseCli(process.argv.slice(2))
    if (options.help) {
      console.log('用法：node scripts/companion/server.mjs [--port 8787] [--state-dir .companion] [--web-dir dist] [--host 地址 --tls-cert 证书 --tls-key 私钥]')
    } else {
      const app = createCompanionServer(options)
      const address = await app.start()
      console.log(JSON.stringify({ ok: true, url: address.url, protocolVersion: PROTOCOL_VERSION }))
      const stop = () => void app.close().catch(() => { process.exitCode = 1 })
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
