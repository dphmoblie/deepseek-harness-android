import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { installCompanionHost } from './host.mjs'
import { CompanionError } from './rpc.mjs'

const ID = /^dev_[A-Za-z0-9._-]{32,64}$/u
const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u
const LANES = new Set(['control', 'data'])
const MAX_FRAMES = 32
const POLL_MS = 250
const REPLY_DENIED = new Set(['COMPANION_DENIED', 'COMPANION_UNAUTHENTICATED', 'COMPANION_TLS_FAILED'])

function validLane(value) {
  if (!LANES.has(value)) throw new Error('COMPANION_INVALID_LANE')
  return value
}

function parseReply(reply) {
  if (!reply || typeof reply.output !== 'string' || reply.truncated === true) throw new Error('COMPANION_INVALID_RESPONSE')
  let value
  try { value = JSON.parse(reply.output) } catch { throw new Error('COMPANION_INVALID_RESPONSE') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('COMPANION_INVALID_RESPONSE')
  if (value.ok !== true) {
    const code = typeof value.error?.code === 'string' ? value.error.code : 'COMPANION_FAILED'
    const error = new Error(code)
    error.code = code
    throw error
  }
  return value.result ?? {}
}

function createGateway(callBridge, signal) {
  const listeners = new Map()
  const loops = new Map()
  const transportWaiters = new Set()
  let transportRevision = -1
  let generations = new Map()
  let pairingRevision = -1
  let onPeerChange
  let stopped = false

  async function call(method, params, operationSignal = signal) {
    const request = JSON.stringify({ v: 1, request_id: randomUUID(), method, params })
    for (let attempt = 0; ; attempt++) {
      operationSignal.throwIfAborted()
      if (method === 'gateway.send') {
        if (params.peer_generation !== generations.get(params.peer_id)) throw new CompanionError('DEVICE_NOT_PAIRED', '设备配对已更换')
        if (params.body.expires_at <= Date.now()) throw new CompanionError('PEER_TIMEOUT', '等待对端回执超时')
      }
      try {
        return parseReply(await callBridge('companionGateway', request, operationSignal, 1_100_000, false, 15_000))
      } catch (error) {
        operationSignal?.throwIfAborted()
        const code = /^(?:COMPANION|DEVICE)_[A-Z0-9_]{1,52}$/u.exec(error?.code ?? error?.message)?.[0]
        // 原生在提交前确认线路已换，或桥明确拒绝受理。重投仍须通过上面的配对代次和截止时间校验。
        const routeChanged = method === 'gateway.send' && code === 'COMPANION_ROUTE_CHANGED'
        if ((routeChanged || error?.message === 'COMPANION_BUSY' && !error.code) && attempt < 4) {
          await delay(40 * (attempt + 1), undefined, { signal: operationSignal })
          continue
        }
        throw new CompanionError(code ?? 'COMPANION_FAILED', '安卓协同网关未完成请求')
      }
    }
  }

  function updatePairings(result) {
    const { pairing_revision: revision, pairing_generations: snapshot } = result
    if (!Number.isSafeInteger(revision) || revision < 0 || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new Error('COMPANION_INVALID_RESPONSE')
    }
    if (revision < pairingRevision) return false
    if (revision === pairingRevision) return true
    const updated = new Map(Object.entries(snapshot))
    if (updated.size > 8 || [...updated].some(([id, value]) => !ID.test(id) || typeof value !== 'string' || !GENERATION.test(value))) {
      throw new Error('COMPANION_INVALID_RESPONSE')
    }
    const previous = generations
    generations = updated
    pairingRevision = revision
    // 撤销后即使在下一次轮询前重新扫码，也能识别与上次不同的授权关系。
    for (const [id, generation] of previous) {
      if (updated.get(id) !== generation) onPeerChange?.(id)
    }
    return true
  }

  function observeTransport(revision) {
    if (!Number.isSafeInteger(revision) || revision <= transportRevision) return
    transportRevision = revision
    for (const resume of transportWaiters) resume()
  }

  function waitForTransportChange(revision, operation) {
    operation.throwIfAborted()
    if (transportRevision > revision) return
    return new Promise(resolve => {
      const resume = () => {
        transportWaiters.delete(resume)
        operation.removeEventListener('abort', resume)
        resolve()
      }
      transportWaiters.add(resume)
      operation.addEventListener('abort', resume, { once: true })
    })
  }

  async function send(peer, lane, body, { generation = generations.get(peer), signal: operation = signal } = {}) {
    if (!ID.test(peer ?? '') || !LANES.has(lane) || !generation) throw new Error('COMPANION_INVALID_REQUEST')
    const params = { peer_id: peer, peer_generation: generation, lane, body }
    while (!operation.aborted) {
      const startedAt = transportRevision
      const result = await call('gateway.send', params, operation)
      const revision = result.transport_revision
      if (body.kind !== 'request' || !Number.isSafeInteger(revision) || revision < 0) return result
      // 传输受理后，RPC 收到业务回执、撤销或超时都会终止 operation。每次换线只补投一次原请求。
      observeTransport(revision)
      await waitForTransportChange(Math.max(startedAt, revision), operation)
    }
    operation.throwIfAborted()
  }

  async function consume(frame, lane, handler, operation) {
    // 过期请求的回复已无法被对端接受。直接确认消费，避免旧线路留下的帧堵住新回执。
    const { body, peer_id: peer, peer_generation: generation } = frame
    const expired = () => body.kind === 'request' && Number.isSafeInteger(body.expires_at) && body.expires_at <= Date.now()
    if (!expired()) {
      await handler(peer, body, {
        signal: operation,
        async reply(replyLane, response) {
          if (expired()) return
          try {
            await send(peer, replyLane, response, { generation, signal: operation })
          } catch (error) {
            // 认证和证书拒绝是终态，禁止因下一次轮询再次执行原请求。
            if (!REPLY_DENIED.has(error?.code)) throw error
          }
        },
      })
    }
    await call('gateway.ack', { lane, ids: [frame.id] }, operation)
  }

  async function poll(lane, handler, controller) {
    while (!stopped && !controller.signal.aborted && !signal.aborted) {
      try {
        const result = await call('gateway.receive', { lane }, controller.signal)
        if (!updatePairings(result)) continue
        const frames = Array.isArray(result.frames) ? result.frames.slice(0, MAX_FRAMES) : []
        let retry = false
        for (const frame of frames) {
          if (controller.signal.aborted || signal.aborted) return
          if (!frame || typeof frame.id !== 'string' || !ID.test(frame.peer_id) ||
              typeof frame.peer_generation !== 'string' || generations.get(frame.peer_id) !== frame.peer_generation ||
              !frame.body || typeof frame.body !== 'object' || Array.isArray(frame.body)) continue
          try {
            await consume(frame, lane, handler, controller.signal)
          } catch {
            // 某一帧的回复或确认失败时，继续处理同批其他帧；未确认项由下一次轮询重取。
            retry = true
          }
        }
        // 优先消费同一批到达的业务回执，旧线路的迟到轮询不触发补投。
        observeTransport(result.transport_revision)
        if (!frames.length || retry) await delay(POLL_MS, undefined, { signal: controller.signal })
      } catch (error) {
        if (controller.signal.aborted || signal.aborted || stopped) break
        await delay(POLL_MS, undefined, { signal: controller.signal }).catch(() => {})
      }
    }
  }

  return {
    status: () => call('gateway.status', {}),
    peers: async () => {
      const result = await call('gateway.peers', {})
      updatePairings(result)
      return Array.isArray(result.peers) ? result.peers.filter(peer => generations.has(peer.device_id)) : []
    },
    send,
    pairingGeneration: peer => generations.get(peer),
    onPeerChange(handler) { onPeerChange = handler },
    receive(lane, handler) {
      validLane(lane)
      if (typeof handler !== 'function' || listeners.has(lane)) throw new Error('COMPANION_HANDLER_UNAVAILABLE')
      const controller = new AbortController()
      listeners.set(lane, controller)
      loops.set(lane, poll(lane, handler, controller))
      return () => {
        if (listeners.get(lane) !== controller) return
        listeners.delete(lane)
        controller.abort()
        loops.delete(lane)
      }
    },
    async close() {
      stopped = true
      for (const controller of listeners.values()) controller.abort()
      await Promise.allSettled(loops.values())
      listeners.clear()
      loops.clear()
    },
  }
}

/** 把安卓原生网关适配为与电脑端相同的 DSH Host RPC。 */
export function installCompanionGateway(ctx, { callBridge } = {}) {
  if (typeof ctx?.inject !== 'function' || typeof callBridge !== 'function') return
  let gateway
  installCompanionHost(ctx, signal => (gateway = createGateway(callBridge, signal)), {
    async executeShell({ script, justification, peerId }, signal) {
      signal.throwIfAborted()
      const generation = gateway.pairingGeneration(peerId)
      if (!generation) throw new CompanionError('COMPANION_PEER_UNKNOWN', '设备配对已撤销')
      const id = randomUUID()
      let cancellation
      const cancel = () => {
        // 主调用中断后，独立回环请求仍要等实际执行退出。
        cancellation ??= callBridge('companionShell', JSON.stringify({ action: 'cancel', id }), undefined, 256, false, 5_000)
        void cancellation.catch(() => {})
      }
      signal.addEventListener('abort', cancel, { once: true })
      try {
        const result = await callBridge('companionShell', JSON.stringify({
          action: 'run', id, peer: peerId, generation, script, justification: justification ?? '',
        }), signal, 8192, true, 185_000)
        signal.throwIfAborted()
        return { exit_code: result.exitCode, text: result.output, truncated: result.truncated }
      } catch (error) {
        const code = /^[A-Z][A-Z0-9_]{1,63}/u.exec(error?.message ?? '')?.[0] ?? 'COMPANION_SHELL_FAILED'
        if (signal.aborted || code === 'DEVICE_BRIDGE_UNAVAILABLE' || code === 'DEVICE_COMMAND_FAILED') {
          cancel()
          try {
            await cancellation
          } catch {
            throw new CompanionError('SHELL_CLEANUP_UNCONFIRMED', '安卓设备未确认协同命令已退出')
          }
          signal.throwIfAborted()
        }
        throw new CompanionError(code, '安卓设备未完成协同命令')
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    },
  })
}
