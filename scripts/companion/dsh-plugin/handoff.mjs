import { setTimeout as delay } from 'node:timers/promises'
import { installPromptGuard } from './sessions.mjs'

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u
const TOKEN = /^[A-Za-z0-9_-]{43}$/u
const ENROLLMENT = /^[\x21-\x7e]{16,256}$/u
const OPERATIONS = ['dsh.snapshot', 'dsh.prompt']
const MAX_MESSAGE_BYTES = 4096
const MAX_SNAPSHOT_BYTES = 65536
const MAX_HTTP_BYTES = 256 * 1024

function endpointOf(value) {
  if (typeof value !== 'string' || value.length > 240) throw new Error('协同服务地址无效')
  const url = new URL(value)
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('协同服务地址无效')
  }
  return url.origin
}

function clipText(text, limit) {
  let bytes = 0
  let end = 0
  for (const char of text) {
    bytes += Buffer.byteLength(char)
    if (bytes > limit) break
    end += char.length
  }
  return text.slice(0, end)
}

function sessionSnapshot(events, agent) {
  const messages = []
  let turnState = agent?.status
  let bytes = Buffer.byteLength(JSON.stringify({ turnState: 'running', messages: [] }))
  for (let index = events.length - 1; index >= 0 && (messages.length < 20 || !turnState); index -= 1) {
    const event = events[index]
    if (!turnState && (event.type === 'turn/start' || event.type === 'turn/end')) {
      turnState = event.type === 'turn/start' ? 'running' : 'idle'
    }
    if (messages.length === 20 || event.surfaceOp !== 'append' ||
        (event.type !== 'user/message' && event.type !== 'assistant/message')) continue
    // 只投影对话正文，不转发工具、凭据、系统提示、推理和二进制附件。
    const message = typeof agent?.session?.deriveEventMessage === 'function'
      ? agent.session.deriveEventMessage(event)
      : event.type === 'user/message' ? event.data : event.data?.message
    const role = event.type === 'user/message' ? 'user' : 'assistant'
    if (role === 'user' && message?.source?.kind !== 'user') continue
    if (!Array.isArray(message?.content)) continue
    const raw = message.content.filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
    const text = clipText(raw.toWellFormed().replace(/\u0000/gu, ''), MAX_MESSAGE_BYTES)
    if (!text) continue
    const row = { role, text }
    bytes += Buffer.byteLength(JSON.stringify(row)) + 1
    if (bytes > MAX_SNAPSHOT_BYTES) break
    messages.push(row)
  }
  return { turnState: turnState ?? 'idle', messages: messages.reverse() }
}

export function installCompanionHandoff(ctx, { endpoint, enrollmentToken, platform = process.platform === 'win32' ? 'windows' : 'android', transport } = {}) {
  if (typeof ctx.inject !== 'function' || (!transport && (!endpoint || !enrollmentToken))) return
  const origin = transport ? undefined : endpointOf(endpoint)
  if (!transport && (!ENROLLMENT.test(enrollmentToken) || !['windows', 'android'].includes(platform))) throw new Error('协同接力登记配置无效')
  ctx.inject(['commands', 'sessionController', 'tools'], child => {
    const controller = new AbortController()
    const { signal } = controller
    const guard = installPromptGuard(child, signal)
    const grants = new Map()
    const sharing = new Set()
    let registration
    let worker
    let pending

    async function request(path, token, body, operationSignal = signal) {
      const response = await fetch(origin + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error', cache: 'no-store', credentials: 'omit',
        signal: AbortSignal.any([operationSignal, AbortSignal.timeout(7000)]),
      })
      if (!response.body || !response.headers.get('content-type')?.startsWith('application/json')) {
        await response.body?.cancel()
        throw new Error('协同服务返回未知格式')
      }
      const chunks = []
      let bytes = 0
      for await (const chunk of response.body) {
        bytes += chunk.byteLength
        if (bytes > MAX_HTTP_BYTES) throw new Error('协同服务响应过大')
        chunks.push(chunk)
      }
      const result = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'))
      if (!response.ok) {
        const error = new Error('协同服务拒绝接力请求')
        error.code = ID.test(result?.error?.code ?? '') ? result.error.code : 'COMPANION_REQUEST_FAILED'
        throw error
      }
      return result
    }

    function register() {
      registration ??= (transport ? transport({ action: 'identity' }, signal) : request('/v1/devices/register', enrollmentToken, {
        name: platform === 'windows' ? '电脑 DSH 会话' : '手机 DSH 会话', platform,
        protocolVersion: 1, capabilities: OPERATIONS, workspaceIds: [],
      })).then(reply => {
        if (!ID.test(reply.device?.id ?? '') || (!transport && (reply.protocolVersion !== 1 || !TOKEN.test(reply.deviceToken ?? '')))) {
          throw new Error('协同服务返回无效的接力身份')
        }
        return { id: reply.device.id, token: reply.deviceToken }
      }).catch(error => {
        registration = undefined
        throw error
      })
      return registration
    }

    function call(owner, action, path, body) {
      return transport ? transport(action, signal) : request(path, owner.token, body)
    }

    function grantFor(task, owner) {
      const grant = grants.get(task?.sessionId)
      if (grant?.active && task.sourceDeviceId === grant.peerId && task.targetDeviceId === owner.id) return grant
      return undefined
    }

    async function runTask(task, owner) {
      if (!ID.test(task?.id ?? '') || task.targetDeviceId !== owner.id || !OPERATIONS.includes(task.operation)) return undefined
      const path = `/v1/tasks/${task.id}`
      const { task: claimed } = await call(owner, { action: 'claim', taskId: task.id }, path + '/claim', { deviceId: owner.id })
      if (claimed?.id !== task.id || claimed.status !== 'running' || claimed.operation !== task.operation) return undefined
      const grant = grantFor(claimed, owner)
      if (!grant) return { path, taskId: claimed.id, body: { deviceId: owner.id, ok: false,
        error: { code: 'HANDOFF_NOT_SHARED', message: '原设备已撤销或尚未分享该会话' } } }
      const taskSignal = AbortSignal.any([signal, grant.lifetime.signal, AbortSignal.timeout(15000)])
      try {
        const payload = claimed.payload
        let result
        if (claimed.operation === 'dsh.snapshot') {
          if (!payload || Object.keys(payload).length) throw new Error('无效快照参数')
          // 读取 Host 标准历史首帧，0.2.1 和 0.2.2 使用相同的会话地址与事件格式。
          const frames = child.sessionController.follow({ address: { kind: 'session', sessionId: grant.sessionId }, maxMessages: 20 }, taskSignal)
          for await (const frame of frames) {
            taskSignal.throwIfAborted()
            if (frame.type !== 'snapshot' || frame.header.id !== grant.sessionId) throw new Error('无效会话历史')
            result = sessionSnapshot(frame.records.filter(record => record.type === 'event').map(record => record.event), grant.agent)
            break
          }
          if (!result) throw new Error('会话历史为空')
        } else {
          if (!payload || Object.keys(payload).length !== 1 || typeof child.on !== 'function') throw new Error('无效的接力消息')
          result = await guard.prompt(grant.sessionId, `companion-${claimed.id}`, payload.text, taskSignal)
        }
        return { path, taskId: claimed.id, grant, body: { deviceId: owner.id, ok: true, result } }
      } catch {
        return { path, taskId: claimed.id, body: { deviceId: owner.id, ok: false,
          error: { code: 'HANDOFF_DSH_FAILED', message: 'DSH 未能完成该接力操作，请在原设备查看会话状态' } } }
      }
    }

    async function complete(owner) {
      try {
        const { deviceId, ...stored } = pending.body
        const completion = pending.grant && !pending.grant.active
          ? { ok: false, error: { code: 'HANDOFF_NOT_SHARED', message: '原设备已撤销会话接力' } }
          : stored
        await call(owner, { action: 'complete', taskId: pending.taskId, completion }, pending.path + '/complete', { deviceId, ...completion })
      } catch (error) {
        if (!['TASK_RESULT_CONFLICT', 'TASK_NOT_RUNNING', 'TASK_NOT_FOUND', 'SESSION_ACCESS_DENIED', 'HANDOFF_REVOKED'].includes(error.code)) throw error
      }
      pending = undefined
    }

    async function poll(owner) {
      while (!signal.aborted && (pending || [...grants.values()].some(grant => grant.active))) {
        try {
          if (pending) await complete(owner)
          const { tasks } = await call(owner, { action: 'next' }, `/v1/devices/${owner.id}/tasks/handoff?limit=8`)
          for (const task of tasks) {
            signal.throwIfAborted()
            try {
              pending = await runTask(task, owner)
            } catch (error) {
              if (['TASK_NOT_CLAIMABLE', 'TASK_NOT_RUNNING', 'TASK_NOT_FOUND', 'SESSION_ACCESS_DENIED', 'HANDOFF_REVOKED'].includes(error.code)) continue
              throw error
            }
            // 连接恢复后重发同一回执，避免重新向 DSH 投递。
            if (pending) await complete(owner)
          }
        } catch (error) {
          if (signal.aborted) break
          if (error.code === 'UNAUTHENTICATED') {
            for (const grant of grants.values()) grant.lifetime.abort()
            grants.clear()
            pending = undefined
            registration = undefined
            break
          }
        }
        await delay(800, undefined, { signal }).catch(() => {})
      }
    }

    child.commands.register({
      name: 'companion-share', description: '允许指定设备在此会话中读取对话和排队发送消息',
      input: { hint: '<设备标识> 或 stop' }, recordInput: false,
      async handler({ agent, rawInput, signal: commandSignal }) {
        const peerId = rawInput.trim()
        const sessionId = agent.session.id
        const current = [...grants.values()].find(grant => grant.sessionId === sessionId)
        if (sharing.has(sessionId)) return { kind: 'error', text: '当前接力设置正在更新' }
        if (peerId !== 'stop' && (!ID.test(peerId) || current)) {
          return { kind: 'error', text: current ? '此会话已分享。请先运行 /companion-share stop' : '请填入协同设备标识，例如 /companion-share dev-设备标识' }
        }
        if (peerId === 'stop' && !current) return { kind: 'success', text: '当前会话没有开启接力' }
        sharing.add(sessionId)
        try {
          commandSignal.throwIfAborted()
          if (peerId === 'stop') {
            // 先撤销本地授权，再同步中转服务。连接中断时可再次运行 stop。
            current.active = false
            current.lifetime.abort()
            const owner = await register()
            await call(owner, { action: 'revoke', sessionId: current.relayId }, `/v1/sessions/${current.relayId}/revoke`, {})
            grants.delete(current.relayId)
            return { kind: 'success', text: '已停止会话接力' }
          }
          const owner = await register()
          commandSignal.throwIfAborted()
          const { session } = await call(owner, { action: 'share', peerId }, '/v1/sessions', {
            title: 'DSH 会话接力', deviceId: owner.id, memberDeviceIds: [peerId], handoff: true,
          })
          if (!ID.test(session?.id ?? '') || session.handoff !== true || session.creatorId !== owner.id ||
              !Array.isArray(session.memberDeviceIds) || session.memberDeviceIds.length !== 2 ||
              !session.memberDeviceIds.includes(peerId) || !session.memberDeviceIds.includes(owner.id)) {
            throw new Error('协同服务返回无效的接力会话')
          }
          grants.set(session.id, { relayId: session.id, sessionId, peerId, agent, active: true, lifetime: new AbortController() })
          worker ??= poll(owner).catch(() => {}).finally(() => { worker = undefined })
          return { kind: 'success', text: `已分享此会话。请在接收设备的会话接力列表中打开 ${session.id}` }
        } catch {
          return { kind: 'error', text: peerId === 'stop' && !current.active
            ? '本机已撤销接力。中转服务暂未确认，可重试 /companion-share stop'
            : '协同服务未确认会话分享，请检查设备标识与连接' }
        } finally {
          sharing.delete(sessionId)
        }
      },
    })
    child.effect(() => () => {
      controller.abort()
      for (const grant of grants.values()) grant.lifetime.abort()
      grants.clear()
    })
  })
}
