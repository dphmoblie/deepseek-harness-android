import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u
const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u
const INBOXES = { android: 'android-private', windows: 'windows-inbox' }
const OPERATIONS = new Set(['device.info', 'files.list', 'files.read', 'files.write', 'files.replace'])
const FINISHED = new Set(['succeeded', 'failed', 'canceled'])
const IN_PROGRESS = new Set(['waiting', 'queued', 'running'])
const MAX_TEXT_BYTES = 64 * 1024
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024

function fail(code, message) {
  throw new Error(`${code}：${message}`)
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

function endpointOf(input) {
  let url
  try { url = new URL(input) } catch { fail('COMPANION_CONFIG', '请配置协同服务地址') }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (input.length > 240 || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    fail('COMPANION_CONFIG', '协同服务地址须为 HTTPS 或本机回环 HTTP，且只包含主机和端口')
  }
  return url.origin
}

function relativePath(value, allowRoot) {
  if (allowRoot && (value === undefined || value === '')) return ''
  if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf8') > 240 ||
      /[\\:<>"|?*\x00-\x1f\x7f\uD800-\uDFFF]/u.test(value) || value.startsWith('~') ||
      value.split('/').some(part => !part || part === '.' || part === '..' || part.trim() !== part || part.endsWith('.') ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part))) {
    fail('COMPANION_INVALID_PATH', '请输入工作区内的相对路径')
  }
  return value
}

function operationPayload(operation, args) {
  if (operation === 'device.info') return {}
  const path = relativePath(args.relativePath, operation === 'files.list')
  if (operation === 'files.write') {
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,95}\.(csv|json|md|txt)$/iu.test(path) || path.includes('..')) {
      fail('COMPANION_INVALID_PATH', '收件区只接收单个 .txt、.md、.csv 或 .json 文件名')
    }
    return { relativePath: path, ...textPayload(args.content) }
  }
  if (typeof args.workspaceId !== 'string' || !WORKSPACE_ID.test(args.workspaceId)) {
    fail('COMPANION_INVALID_WORKSPACE', '请输入设备清单中的工作区标识')
  }
  return { workspaceId: args.workspaceId, relativePath: path }
}

function textPayload(content) {
  if (typeof content !== 'string' || /[\u0000\uD800-\uDFFF]/u.test(content) || Buffer.byteLength(content, 'utf8') > MAX_TEXT_BYTES) {
    fail('COMPANION_INVALID_TEXT', '内容必须是 64 KiB 以内的 UTF-8 文本')
  }
  return { content, sha256: digest(content) }
}

async function readJson(response) {
  if (!response.body || !response.headers.get('content-type')?.startsWith('application/json')) {
    await response.body?.cancel()
    fail('COMPANION_BAD_RESPONSE', '协同服务返回的响应格式无效')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.byteLength
    if (bytes > MAX_RESPONSE_BYTES) fail('COMPANION_BAD_RESPONSE', '协同服务响应过大')
    chunks.push(chunk)
  }
  let value
  try { value = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')) } catch {
    fail('COMPANION_BAD_RESPONSE', '协同服务返回的响应格式无效')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('COMPANION_BAD_RESPONSE', '协同服务返回的响应格式无效')
  return value
}

function requireId(value) {
  if (typeof value !== 'string' || !ID.test(value)) fail('COMPANION_BAD_RESPONSE', '协同服务返回的标识无效')
  return value
}

function deviceFrom(value) {
  if (!value || !Object.hasOwn(INBOXES, value.platform) ||
      !Array.isArray(value.capabilities) || !Array.isArray(value.workspaceIds)) return null
  const name = typeof value.name === 'string' ? value.name.slice(0, 120).replace(/[\p{Cc}\p{Cf}]/gu, '') : ''
  return {
    id: requireId(value.id), name, platform: value.platform, online: value.online === true,
    capabilities: value.capabilities.filter(item => OPERATIONS.has(item)),
    workspaceIds: value.workspaceIds.filter(item => typeof item === 'string' && WORKSPACE_ID.test(item)),
  }
}

function targetOf(devices, operation, args, payload) {
  if (args.deviceId !== undefined && (typeof args.deviceId !== 'string' || !ID.test(args.deviceId))) {
    fail('COMPANION_INVALID_DEVICE', '请输入设备清单中的设备标识')
  }
  const candidates = devices.filter(device => device.online && device.capabilities.includes(operation) &&
    (!args.deviceId || device.id === args.deviceId) && (!args.platform || device.platform === args.platform) &&
    (operation === 'device.info' || device.workspaceIds.includes(payload.workspaceId ?? INBOXES[device.platform])))
  if (candidates.length === 0) fail('COMPANION_NO_TARGET', '没有在线设备提供所需能力和工作区，请查看协同设备清单')
  if (candidates.length > 1) fail('COMPANION_AMBIGUOUS_TARGET', '有多台匹配设备，请根据协同设备清单指定设备标识')
  return candidates[0]
}

function taskFrom(value, expected) {
  if (!value || value.requestId !== expected.requestId || value.sessionId !== expected.sessionId ||
      value.sourceDeviceId !== expected.sourceDeviceId || value.targetDeviceId !== expected.targetDeviceId ||
      value.operation !== expected.operation || (!IN_PROGRESS.has(value.status) && !FINISHED.has(value.status))) {
    fail('COMPANION_BAD_RESPONSE', '协同任务回执与请求不匹配')
  }
  return { taskId: requireId(value.id), status: value.status, targetDeviceId: value.targetDeviceId,
    ...(value.result && { result: value.result }),
    ...(ID.test(value.error?.code ?? '') && { errorCode: value.error.code }),
    ...(ID.test(value.waitingReason ?? '') && { waitingReason: value.waitingReason }) }
}

function conversationId(exec) {
  const id = exec.agent?.session?.id
  if (typeof id !== 'string' || !id || id.length > 512) fail('COMPANION_NO_CONVERSATION', '请在 DSH 对话中使用协同工具')
  return id
}

function isConnectionFailure(error) {
  return error instanceof Error && error.message.startsWith('COMPANION_CONNECTION_FAILED')
}

export function createCompanionClient(endpointInput, enrollmentToken) {
  let endpoint
  let credentials
  let registering
  const conversations = new Map()

  async function request(path, token, signal, body) {
    const deadline = AbortSignal.timeout(7000)
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
    let response
    let value
    try {
      response = await fetch(`${endpoint}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error', credentials: 'omit', cache: 'no-store', signal: requestSignal,
      })
      value = await readJson(response)
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof Error && error.message.startsWith('COMPANION_BAD_RESPONSE')) throw error
      fail('COMPANION_CONNECTION_FAILED', '协同服务连接失败或请求超时')
    }
    if (!response.ok) {
      const code = value.error?.code
      fail(typeof code === 'string' && ID.test(code) ? code : 'COMPANION_REQUEST_FAILED', '协同服务拒绝了请求')
    }
    return value
  }

  async function register() {
    const reply = await request('/v1/devices/register', enrollmentToken, undefined, {
      name: '电脑 DSH', platform: 'windows', protocolVersion: 1, capabilities: [], workspaceIds: [],
    })
    if (reply.protocolVersion !== 1 || typeof reply.deviceToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/u.test(reply.deviceToken)) {
      fail('COMPANION_BAD_RESPONSE', '协同服务协议版本或登记响应无效')
    }
    credentials = { id: requireId(reply.device?.id), token: reply.deviceToken }
    enrollmentToken = undefined
    return credentials
  }

  async function connection(signal) {
    signal?.throwIfAborted()
    if (credentials) return credentials
    endpoint ??= endpointOf(endpointInput)
    if (typeof enrollmentToken !== 'string' || !/^[\x21-\x7e]{16,256}$/u.test(enrollmentToken)) {
      fail('COMPANION_CONFIG', '请为电脑 DSH 配置协同登记凭据')
    }
    registering ??= register().finally(() => { registering = undefined })
    const device = await registering
    signal?.throwIfAborted()
    return device
  }

  async function devices(actor, signal) {
    const reply = await request('/v1/devices', actor.token, signal)
    if (!Array.isArray(reply.devices)) fail('COMPANION_BAD_RESPONSE', '协同服务未返回设备清单')
    return reply.devices.map(deviceFrom).filter(device => device && device.id !== actor.id && device.capabilities.length)
  }

  async function sessionFor(conversation, actor, target, signal) {
    // 同一对话串行创建会话和添加成员，避免并发工具调用分裂会话。
    const update = conversation.pending.then(async () => {
      signal?.throwIfAborted()
      const current = conversation.session
      if (current?.memberDeviceIds.includes(target.id)) return current
      const reply = current
        ? await request(`/v1/sessions/${current.id}/members`, actor.token, signal, { memberDeviceIds: [target.id] })
        : await request('/v1/sessions', actor.token, signal, { title: '电脑 DSH 协同', deviceId: actor.id, memberDeviceIds: [target.id] })
      const session = reply.session
      if (!session || session.creatorId !== actor.id || !Array.isArray(session.memberDeviceIds) ||
          !session.memberDeviceIds.includes(actor.id) || !session.memberDeviceIds.includes(target.id)) {
        fail('COMPANION_BAD_RESPONSE', '协同会话成员与请求不匹配')
      }
      conversation.session = { id: requireId(session.id), memberDeviceIds: session.memberDeviceIds.map(requireId) }
      return conversation.session
    })
    conversation.pending = update.catch(() => {})
    return update
  }

  async function readTask(id, expected, actor, signal) {
    const reply = await request(`/v1/tasks/${id}`, actor.token, signal)
    const task = taskFrom(reply.task, expected)
    if (task.taskId !== id) fail('COMPANION_BAD_RESPONSE', '协同服务返回了不同的任务标识')
    return task
  }

  return {
    async devices(exec) {
      return { devices: await devices(await connection(exec.signal), exec.signal) }
    },

    async submit(operation, args, exec) {
      const localId = conversationId(exec)
      if (typeof exec.callId !== 'string' || !exec.callId || exec.callId.length > 512) {
        fail('COMPANION_INVALID_CALL', 'DSH 未提供有效的工具调用标识')
      }
      const { signal } = exec
      const actor = await connection(signal)
      let conversation = conversations.get(localId)
      let payload
      if (operation === 'files.replace') {
        // 用当前对话已完成的读取回执绑定设备、相对路径和原摘要。
        const expectedRead = conversation?.tasks.get(args.readTaskId)
        if (expectedRead?.operation !== 'files.read') fail('COMPANION_TASK_NOT_FOUND', '请先在当前对话读取要修改的文件')
        const read = await readTask(args.readTaskId, expectedRead, actor, signal)
        const original = read.result
        if (read.status !== 'succeeded' || typeof original?.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(original.sha256)) {
          fail('COMPANION_READ_REQUIRED', '修改前需要成功读取原文件')
        }
        payload = { ...operationPayload('files.read', original), expectedSha256: original.sha256, ...textPayload(args.content) }
        args = { deviceId: read.targetDeviceId }
      } else {
        payload = operationPayload(operation, args)
      }
      const target = targetOf(await devices(actor, signal), operation, args, payload)
      if (operation === 'files.write') payload.workspaceId = INBOXES[target.platform]
      if (!conversation) {
        conversation = { pending: Promise.resolve(), tasks: new Map() }
        conversations.set(localId, conversation)
      }
      const session = await sessionFor(conversation, actor, target, signal)
      const expected = {
        requestId: 'dsh-' + digest(JSON.stringify([localId, exec.callId])), sessionId: session.id,
        sourceDeviceId: actor.id, targetDeviceId: target.id, operation,
      }
      // 提交响应中途断开时重试同一请求标识，由服务端返回同一任务。
      const body = { ...expected, payload }
      const response = await request('/v1/tasks', actor.token, signal, body).catch(async error => {
        signal?.throwIfAborted()
        if (!isConnectionFailure(error)) throw error
        try { return await request('/v1/tasks', actor.token, signal, body) } catch (retryError) {
          signal?.throwIfAborted()
          if (!isConnectionFailure(retryError)) throw retryError
          fail('COMPANION_SUBMISSION_UNKNOWN', '提交状态未知，请先检查执行设备或协同会话中的任务')
        }
      })
      let task = taskFrom(response.task, expected)
      conversation.tasks.set(task.taskId, expected)
      const deadline = AbortSignal.timeout(12_000)
      const waitSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
      try {
        while (!FINISHED.has(task.status)) {
          await delay(350, undefined, { signal: waitSignal })
          task = await readTask(task.taskId, expected, actor, waitSignal)
        }
      } catch (error) {
        signal?.throwIfAborted()
        if (!deadline.aborted && !isConnectionFailure(error)) throw error
      }
      return FINISHED.has(task.status) ? task : { ...task, checkReceipt: true }
    },

    async receipt(taskId, exec) {
      const expected = conversations.get(conversationId(exec))?.tasks.get(taskId)
      if (!expected) fail('COMPANION_TASK_NOT_FOUND', '请使用当前 DSH 对话返回的任务标识')
      return readTask(taskId, expected, await connection(exec.signal), exec.signal)
    },
  }
}
