import { sign } from 'node:crypto'
import { request as requestHttps } from 'node:https'
import { setTimeout as delay } from 'node:timers/promises'
import { openEnvelope, REPLAY_WINDOW_MS, sealEnvelope } from './envelope.mjs'
import { base64url, GatewayError, proofText } from './transport.mjs'

const REQUEST_MS = 26_000
const MAX_RESPONSE = 2 * 1024 * 1024

export function relayOrigin(endpoint) {
  try {
    if (typeof endpoint !== 'string' || endpoint.length > 240) throw new Error()
    const url = new URL(endpoint)
    if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin
  } catch {
    // HTTPS 地址必须来自本机线路设置。
  }
  throw new GatewayError('INVALID_RELAY_ENDPOINT')
}

function requestJson(url, { body, token, signal, ca }) {
  return new Promise((resolve, reject) => {
    const encoded = body === undefined ? undefined : JSON.stringify(body)
    const request = requestHttps(url, {
      method: body === undefined ? 'GET' : 'POST',
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]),
      ...(ca && { ca }),
      headers: { ...(token && { Authorization: `Bearer ${token}` }),
        ...(encoded !== undefined && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(encoded) }) },
    }, response => {
      if (!response.headers['content-type']?.startsWith('application/json')) {
        response.resume()
        reject(new GatewayError('RELAY_INVALID_RESPONSE', 502))
        return
      }
      let bytes = 0
      const chunks = []
      response.on('data', chunk => {
        bytes += chunk.length
        if (bytes > MAX_RESPONSE) {
          request.destroy(new GatewayError('RELAY_INVALID_RESPONSE', 502))
          return
        }
        chunks.push(chunk)
      })
      response.once('error', reject)
      response.once('end', () => {
        try {
          const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (response.statusCode >= 200 && response.statusCode < 300) resolve(value)
          else reject(new GatewayError(response.statusCode === 401 ? 'UNAUTHENTICATED' : 'RELAY_REQUEST_FAILED', response.statusCode))
        } catch (error) { reject(error) }
      })
    })
    request.once('error', reject)
    request.end(encoded)
  })
}

export function createRelayTransport({ endpoint, identity, lookupPeer, peerIds, receive, ca, onStatus, onPresence, clock = Date.now, replayed = new Map() }) {
  const origin = relayOrigin(endpoint)
  const lifecycle = new AbortController()
  const { signal } = lifecycle
  const presence = new Map()
  const local = { device_id: identity.device_id, public_key: identity.public_key }
  let authorization
  let authenticating
  let delivered
  let workers

  function call(path, body, token) {
    return requestJson(`${origin}/v1/relay${path}`, { body, token, signal, ca })
  }

  async function authenticate() {
    if (authorization?.expires_at > clock() + REQUEST_MS) return authorization.token
    authenticating ??= (async () => {
      const { challenge } = await call('/auth/challenge', local)
      base64url(challenge, 32)
      const proof = sign('sha256', proofText('dsh-companion-relay-auth-v1', local.device_id, challenge), identity.signing).toString('base64url')
      const session = await call('/auth/verify', { ...local, challenge, proof })
      base64url(session.token, 32)
      if (!Number.isSafeInteger(session.expires_at) || session.expires_at <= clock()) throw new GatewayError('RELAY_INVALID_RESPONSE', 502)
      // 同地址重启会清空中转队列。每次认证只记本轮已接收的帧，失效的旧回执不能覆盖新一轮。
      const reconnecting = Boolean(delivered)
      delivered = new WeakSet()
      authorization = session
      if (reconnecting) {
        for (const id of peerIds()) onPresence?.(id)
      }
      return session.token
    })().finally(() => { authenticating = undefined })
    return authenticating
  }

  async function authenticatedCall(path, body, verifyRoute) {
    try {
      const token = await authenticate()
      if (verifyRoute?.() === false) return
      let result
      try { result = await call(path, body, token) } catch (error) {
        if (error.code !== 'UNAUTHENTICATED') throw error
        if (authorization?.token === token) authorization = undefined
        const nextToken = await authenticate()
        if (verifyRoute?.() === false) return
        result = await call(path, body, nextToken)
      }
      onStatus?.(undefined)
      return result
    } catch (error) {
      if (!signal.aborted && error.code !== 'DEVICE_NOT_PAIRED') onStatus?.('RELAY_CONNECTION_FAILED')
      throw error
    }
  }

  function acceptNew(id) {
    const now = clock()
    for (const [tracked, expires] of replayed) {
      if (expires > now) break
      replayed.delete(tracked)
    }
    if (replayed.has(id)) return false
    if (replayed.size >= 32_768) throw new GatewayError('QUEUE_FULL', 429)
    return true
  }

  async function pollLane(lane) {
    while (!signal.aborted) {
      try {
        const batch = await authenticatedCall(`/frames/${lane}?wait=18000`)
        if (!Array.isArray(batch.frames) || batch.frames.length > (lane === 'control' ? 32 : 4)) throw new GatewayError('RELAY_INVALID_RESPONSE', 502)
        const ids = []
        for (const frame of batch.frames) {
          base64url(frame.id, 18)
          const envelope = frame.body
          const source = lookupPeer(envelope?.src_device_id)
          const replayKey = `${source?.device_id}/${frame.id}`
          let body
          if (source && frame.id === envelope.message_id && acceptNew(replayKey)) {
            try { body = openEnvelope(identity, source, lane, envelope, clock()) } catch { /* 跳过验签失败的密文 */ }
          }
          if (body) {
            presence.set(source.device_id, clock())
            await receive(source.device_id, lane, body)
            replayed.set(replayKey, clock() + REPLAY_WINDOW_MS)
            if (source === lookupPeer(source.device_id)) onPresence?.(source.device_id)
          }
          ids.push(frame.id)
        }
        if (ids.length) await authenticatedCall(`/frames/${lane}/ack`, { ids })
      } catch {
        await delay(1000, undefined, { signal }).catch(() => {})
      }
    }
  }

  async function pollPresence() {
    while (!signal.aborted) {
      try {
        await Promise.all(peerIds().map(async id => {
          const source = lookupPeer(id)
          const result = await authenticatedCall(`/peers/${id}/status`)
          if (!source || source !== lookupPeer(id)) return
          if (result.online === true && Number.isSafeInteger(result.seen_ago_ms) && result.seen_ago_ms >= 0 && result.seen_ago_ms < 35_000) {
            presence.set(id, Math.max(presence.get(id) ?? 0, clock() - result.seen_ago_ms))
            onPresence?.(id)
          } else if (result.online !== true) presence.delete(id)
        }))
      } catch { /* 连接中断时已观察状态会自动过期 */ }
      await delay(8000, undefined, { signal }).catch(() => {})
    }
  }

  return {
    lastSeen: id => presence.get(id),
    hasDelivered: frame => delivered?.has(frame) ?? false,
    forgetPeer: id => presence.delete(id),
    async start({ background = false } = {}) {
      if (!background) await authenticate()
      workers ??= Promise.all([pollLane('control'), pollLane('data'), pollPresence()])
    },
    async close() {
      lifecycle.abort()
      await workers
    },
    async send(id, lane, body, queued) {
      const peer = lookupPeer(id)
      if (!peer) throw new GatewayError('DEVICE_NOT_PAIRED', 403)
      // 同一帧重试须保持密文逐字节相同，避免中转端把未确认消息识别为冲突。
      const envelope = queued?.envelope ?? sealEnvelope(identity, peer, lane, body, clock(), queued?.id)
      if (queued) queued.envelope = envelope
      let sentDuring
      const result = await authenticatedCall(`/frames/${lane}`, { body: envelope }, () => {
        if (lookupPeer(id) !== peer) throw new GatewayError('DEVICE_NOT_PAIRED', 403)
        // 鉴权和续期都可能跨过调用截止时间，已撤回的帧不能再提交给中转。
        if (queued?.signal?.aborted || queued?.expiresAt <= clock()) return false
        sentDuring = delivered
        return true
      })
      if (result === undefined) return
      if (result.accepted !== true) throw new GatewayError('RELAY_INVALID_RESPONSE', 502)
      if (queued) sentDuring.add(queued)
      return envelope.message_id
    },
  }
}
