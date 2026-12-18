import { randomUUID, createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

export class CompanionError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

export function assert(condition, code, message) {
  if (!condition) throw new CompanionError(code, message)
}

export function object(input) {
  return input !== null && typeof input === 'object' && !Array.isArray(input)
}

// 兼容现有协同服务的 UUID 设备标识和网关的 SPKI 指纹标识。
// 两类标识都带有可验证的固定长度前缀，避免把任意短字符串当成设备路由。
export const deviceId = /^dev_[A-Za-z0-9._-]{32,64}$/u
export const requestId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u
export const sha256 = data => createHash('sha256').update(data).digest('hex')

export function errorData(error) {
  return error instanceof CompanionError ? { code: error.code, message: error.message }
    : { code: 'COMPANION_FAILED', message: '协同操作未完成，请检查连接和原设备状态' }
}

// 查询按当前授权重新读取。命令由执行端按任务编号去重，取消不受文件回执容量影响。
const RECEIPT_METHODS = new Set(['session.prompt', 'file.read', 'file.write', 'transfer.write', 'transfer.commit', 'transfer.close'])
const RETRY_DELAYS = [300, 900]
const RPC_TIMEOUT_MS = 20_000
const CLOCK_SKEW_MS = 5000
const MAX_RECEIPTS = 256
const timeoutError = () => new CompanionError('PEER_TIMEOUT', '等待对端回执超时')

export function createRpcLink(gateway, dispatch, signal, transferSession) {
  const pending = new Map()
  const receipts = new Map()
  const processing = new Set()

  function reserveReceipt(now) {
    if (receipts.size < MAX_RECEIPTS) return true
    // 处理中或仍可重放的限时请求必须保留原回执。旧版无截止时间的请求沿用有界缓存。
    for (const [key, entry] of receipts) {
      if (processing.has(entry) || entry.expiresAt > now) continue
      receipts.delete(key)
      return true
    }
    return false
  }

  async function forward(entry, body, incoming, deadline) {
    let timer
    try {
      // 转交前再次扣除排队和参数处理的耗时。宿主接受请求后即解除本次 RPC 的计时器。
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw timeoutError()
      timer = setTimeout(() => entry.controller.abort(timeoutError()), remaining).unref()
      const operation = AbortSignal.any([signal, incoming, entry.controller.signal])
      operation.throwIfAborted()
      const result = await dispatch(entry.peer, entry.method, body.params, operation, body.request_id)
      operation.throwIfAborted()
      return { ok: true, result }
    } catch (error) {
      return { ok: false, error: errorData(entry.controller.signal.reason ?? error) }
    } finally {
      clearTimeout(timer)
      processing.delete(entry)
    }
  }

  async function receive(receivedLane, peer, body, { signal: incoming = signal, reply: replyOnRoute } = {}) {
    if (signal.aborted || incoming.aborted || !object(body) || body.v !== 1 || typeof body.request_id !== 'string' || !requestId.test(body.request_id)) return
    if (body.kind === 'response') {
      const item = pending.get(body.request_id)
      if (!item || item.peer !== peer || item.lane !== receivedLane) return
      if (Date.now() >= item.expiresAt) item.reject(timeoutError())
      else if (body.ok === true) item.resolve(body.result)
      else item.reject(new CompanionError(
        /^[A-Z][A-Z0-9_]{0,63}$/u.test(body.error?.code ?? '') ? body.error.code : 'COMPANION_FAILED',
        '对端未完成协同操作',
      ))
      return
    }
    if (body.kind !== 'request' || !object(body.params) || typeof body.method !== 'string' || body.method.length > 64) return
    const lane = body.method.startsWith('transfer.') ? 'data' : 'control'
    if (lane !== receivedLane) return
    const reject = error => sendResponse(peer, lane, body.request_id, { ok: false, error: errorData(error) }, replyOnRoute)
    const now = Date.now()
    const expiresAt = body.expires_at
    if (expiresAt !== undefined && (!Number.isSafeInteger(expiresAt) || expiresAt > now + RPC_TIMEOUT_MS + CLOCK_SKEW_MS)) {
      return reject(new CompanionError('INVALID_REQUEST', '协同请求截止时间无效，请检查两端系统时间'))
    }
    // 旧版请求缺少发送时间，只能从本次收件起限时。新版在查回执前就拒绝迟到的原帧。
    const deadline = expiresAt === undefined ? now + RPC_TIMEOUT_MS : Math.min(expiresAt, now + RPC_TIMEOUT_MS)
    if (deadline <= now) return reject(timeoutError())
    const key = peer + ':' + body.request_id
    const remember = RECEIPT_METHODS.has(body.method)
    let entry = receipts.get(key)
    const fingerprint = remember || entry ? sha256(JSON.stringify([body.method, body.params, expiresAt])) : undefined
    if (!entry) {
      if (remember && !reserveReceipt(now)) return reject(new CompanionError('RPC_BUSY', '协同操作繁忙，请稍后重试'))
      const session = lane === 'data' ? transferSession?.(peer, body.params.transfer_id) : body.params.session_id
      entry = { peer, session, method: body.method, fingerprint, expiresAt, controller: new AbortController() }
      entry.reply = Promise.resolve().then(() => forward(entry, body, incoming, deadline))
      processing.add(entry)
      if (remember) receipts.set(key, entry)
    }
    if (entry.fingerprint !== fingerprint) return reject(new CompanionError('REQUEST_CONFLICT', '请求标识与参数不匹配'))
    const result = await entry.reply
    if (signal.aborted || incoming.aborted || entry.unpaired) return
    if (entry.revoked) return reject(new CompanionError('ACCESS_REVOKED', '协同权限已变化'))
    if (Date.now() >= deadline) return reject(timeoutError())
    await sendResponse(peer, lane, body.request_id, result, replyOnRoute)
  }

  async function sendResponse(peer, lane, id, result, replyOnRoute) {
    const response = { v: 1, kind: 'response', request_id: id, ...result }
    if (replyOnRoute) await replyOnRoute(lane, response)
    else await gateway.send(peer, lane, response)
  }

  const stop = ['control', 'data'].map(lane => gateway.receive(lane, (peer, body, options) => receive(lane, peer, body, options)))
  signal.addEventListener('abort', () => {
    for (const unsubscribe of stop) unsubscribe?.()
  }, { once: true })

  async function sendRequest(peer, lane, body, operation) {
    const generation = gateway.pairingGeneration?.(peer)
    for (let attempt = 0; ; attempt++) {
      operation.throwIfAborted()
      if (Date.now() >= body.expires_at) throw timeoutError()
      assert(generation === gateway.pairingGeneration?.(peer), 'DEVICE_NOT_PAIRED', '设备配对已更换')
      try {
        await gateway.send(peer, lane, body, { signal: operation, generation })
        return
      } catch (error) {
        // 线路断开时对端可能已经受理。仅在原配对和回执有效期内补投同一请求，继续等待业务回复。
        if (error?.code === 'DEVICE_BRIDGE_UNAVAILABLE' || error?.code === 'DEVICE_COMMAND_FAILED') return
        if (error?.code !== 'COMPANION_NETWORK_UNAVAILABLE') throw error
        const wait = RETRY_DELAYS[attempt]
        if (!generation || !RECEIPT_METHODS.has(body.method) || !wait || Date.now() + wait >= body.expires_at) return
        await delay(wait, undefined, { signal: operation })
      }
    }
  }

  async function call(peer, method, params, callerSignal = signal) {
    assert(deviceId.test(peer ?? ''), 'INVALID_DEVICE', '请选择已配对设备')
    const id = randomUUID()
    const status = Promise.withResolvers()
    // 响应可在发送操作回执之前到达，同时要让超时和取消中止调用。
    void status.promise.catch(() => {})
    const expiresAt = Date.now() + RPC_TIMEOUT_MS
    const sending = new AbortController()
    const deadline = AbortSignal.any([signal, callerSignal, sending.signal, AbortSignal.timeout(RPC_TIMEOUT_MS)])
    const cancel = () => status.reject(timeoutError())
    deadline.throwIfAborted()
    deadline.addEventListener('abort', cancel, { once: true })
    const lane = method.startsWith('transfer.') ? 'data' : 'control'
    pending.set(id, { ...status, peer, lane, expiresAt })
    try {
      // 传输写入可能仍在等待对端确认，撤销和超时应能直接结束本地等待。
      const body = { v: 1, kind: 'request', request_id: id, expires_at: expiresAt, method, params: structuredClone(params) }
      void sendRequest(peer, lane, body, deadline).catch(status.reject)
      return await status.promise
    } finally {
      deadline.removeEventListener('abort', cancel)
      sending.abort()
      pending.delete(id)
    }
  }

  call.revokeAccess = (peer, session, scope) => {
    for (const item of new Set([...processing, ...receipts.values()])) {
      if (item.peer !== peer) continue
      if (scope === 'peer') item.unpaired = true
      else {
        if (item.session !== session && item.method !== 'session.list') continue
        if (scope === 'workspace' && !/^(?:file|workspace|transfer)\./u.test(item.method)) continue
        if (scope === 'shell' && !item.method.startsWith('shell.')) continue
      }
      item.revoked = true
      item.controller.abort()
      item.reply = Promise.resolve({ ok: false, error: { code: 'ACCESS_REVOKED', message: '协同权限已变化' } })
    }
  }
  call.revokePeer = peer => {
    call.revokeAccess(peer, undefined, 'peer')
    const prefix = peer + ':'
    for (const key of receipts.keys()) {
      if (key.startsWith(prefix)) receipts.delete(key)
    }
    for (const item of pending.values()) {
      if (item.peer === peer) item.reject(new CompanionError('DEVICE_NOT_PAIRED', '设备配对已撤销或更换'))
    }
  }
  return call
}
