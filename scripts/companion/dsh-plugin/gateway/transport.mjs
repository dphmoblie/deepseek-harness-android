import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import { createServer } from 'node:https'

export const LANES = {
  control: { frameBytes: 64 * 1024, queueBytes: 2 * 1024 * 1024, batchBytes: 256 * 1024, batch: 32 },
  data: { frameBytes: 512 * 1024, queueBytes: 8 * 1024 * 1024, batchBytes: 1024 * 1024, batch: 4 },
}
// 单批预留帧标识、JSON 结构和 Android 回环回复的额外封装字节。
const FRAME_WIRE_OVERHEAD = 64
// 网关线路同时接受历史服务分配的 32 位设备 ID 与公钥摘要设备 ID。
const ID = /^dev_[A-Za-z0-9._-]{32,64}$/u
const TOKEN = /^[A-Za-z0-9_-]{43}$/u
const FRAME_ID = /^[A-Za-z0-9_-]{16,64}$/u
const SESSION_MS = 15 * 60_000
const CHALLENGE_MS = 45_000
const QUEUE_MS = 15 * 60_000
const utf8 = new TextDecoder('utf-8', { fatal: true })

export class GatewayError extends Error {
  constructor(code, status = 400) {
    super(code)
    this.code = code
    this.status = status
  }
}

export function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function exact(value, allowed) {
  if (!record(value) || Object.keys(value).some(key => !allowed.includes(key))) throw new GatewayError('INVALID_REQUEST')
  return value
}

export function deviceId(value) {
  if (typeof value !== 'string' || !ID.test(value)) throw new GatewayError('INVALID_DEVICE_ID')
  return value
}

export function base64url(value, min, max = min) {
  if (typeof value !== 'string' || value.length > Math.ceil(max * 4 / 3) || !/^[A-Za-z0-9_-]+$/u.test(value)) {
    throw new GatewayError('INVALID_ENCODING')
  }
  const buffer = Buffer.from(value, 'base64url')
  if (buffer.length < min || buffer.length > max || buffer.toString('base64url') !== value) throw new GatewayError('INVALID_ENCODING')
  return buffer
}

export const sha256 = value => createHash('sha256').update(value).digest('base64url')
export const newToken = () => randomBytes(32).toString('base64url')
export const proofText = (...values) => Buffer.from(values.join('\n'), 'utf8')

export function readPublicKey(value) {
  const encoded = base64url(value, 91)
  try {
    const key = createPublicKey({ key: encoded, type: 'spki', format: 'der' })
    if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' &&
        key.export({ type: 'spki', format: 'der' }).equals(encoded)) return key
  } catch {
    // 公钥只接受规范编码的 P-256 SPKI。
  }
  throw new GatewayError('INVALID_PUBLIC_KEY')
}

export function verifyIdentity(id, publicKey) {
  const key = readPublicKey(publicKey)
  if (deviceId(id) !== `dev_${sha256(key.export({ type: 'spki', format: 'der' }))}`) throw new GatewayError('INVALID_DEVICE_ID')
  return key
}

export function verifyProof(key, value, ...fields) {
  const signature = base64url(value, 8, 72)
  if (!verify('sha256', proofText(...fields), key, signature)) throw new GatewayError('INVALID_PROOF', 401)
}

export async function readJson(request, max = 8192) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(request.headers['content-type'] ?? '')) {
    throw new GatewayError('INVALID_CONTENT_TYPE', 415)
  }
  if (Number(request.headers['content-length']) > max) throw new GatewayError('FRAME_TOO_LARGE', 413)
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > max) throw new GatewayError('FRAME_TOO_LARGE', 413)
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(utf8.decode(Buffer.concat(chunks, bytes)))
    if (record(body)) return body
  } catch {
    // 对端只接收受限的 UTF-8 JSON，不回显正文。
  }
  throw new GatewayError('INVALID_JSON')
}

export function sendJson(response, status, data) {
  if (response.destroyed) return
  const encoded = JSON.stringify(data)
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(encoded),
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  response.end(encoded)
}

export function listenTls(tls, handler) {
  const server = createServer({ ...tls, minVersion: 'TLSv1.2', requestTimeout: 12_000, headersTimeout: 8_000, keepAliveTimeout: 3_000,
    maxHeaderSize: 8192 }, async (request, response) => {
    try {
      // 仅使用本站路径，不采用来自客户端的 Host/URL 生成下游地址。
      if (!request.url?.startsWith('/') || request.url.startsWith('//') || request.url.length > 200) throw new GatewayError('INVALID_REQUEST')
      await handler(request, response, new URL(request.url, 'https://localhost'))
    } catch (error) {
      if (!request.complete) request.resume()
      if (!response.headersSent) sendJson(response, error instanceof GatewayError ? error.status : 500,
        { error: { code: error instanceof GatewayError ? error.code : 'GATEWAY_UNAVAILABLE' } })
    }
  })
  server.maxConnections = 96
  // 对必须保持连接的长轮询使用独立判断；慢请求有独立的 HTTP 读超时。
  server.setTimeout(24_000, socket => socket.destroy())
  return server
}

export function startServer(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = error => { server.off('listening', onListen); reject(error) }
    const onListen = () => { server.off('error', onError); resolve(server.address().port) }
    server.once('error', onError)
    server.once('listening', onListen)
    server.listen(port, host)
  })
}

export function stopServer(server) {
  return new Promise((resolve, reject) => {
    if (!server.listening) { resolve(); return }
    server.close(error => error ? reject(error) : resolve())
    server.closeAllConnections()
  })
}

export function createPeerAuthentication({ lookup, purpose, audience, clock }) {
  const challenges = new Map()
  const tokens = new Map()

  function challenge(id) {
    if (!lookup(deviceId(id))) throw new GatewayError('DEVICE_NOT_PAIRED', 403)
    const value = newToken()
    const expiresAt = clock() + CHALLENGE_MS
    challenges.set(id, { hash: sha256(value), expiresAt })
    return { challenge: value, expires_at: expiresAt }
  }

  function authenticate(id, value, proof) {
    const peer = lookup(deviceId(id))
    const issued = challenges.get(id)
    if (!peer || !issued || issued.expiresAt <= clock() || typeof value !== 'string' || !TOKEN.test(value) || issued.hash !== sha256(value)) {
      throw new GatewayError('INVALID_CHALLENGE', 401)
    }
    challenges.delete(id)
    const fields = audience ? [purpose, audience, id, value] : [purpose, id, value]
    verifyProof(verifyIdentity(id, peer.public_key), proof, ...fields)
    const token = newToken()
    const expiresAt = clock() + SESSION_MS
    tokens.set(id, { hash: sha256(token), expiresAt })
    return { token, expires_at: expiresAt }
  }

  function identify(request) {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/u.exec(request.headers.authorization ?? '')
    if (match) {
      const hash = sha256(match[1])
      for (const [id, token] of tokens) {
        if (token.hash === hash && token.expiresAt > clock() && lookup(id)) return id
      }
    }
    throw new GatewayError('UNAUTHENTICATED', 401)
  }

  return { challenge, authenticate, identify, revoke(id) { challenges.delete(id); tokens.delete(id) } }
}

export function laneLimits(lane) {
  if (!Object.hasOwn(LANES, lane)) throw new GatewayError('INVALID_LANE')
  return LANES[lane]
}

export function frameBytes(body, lane, overhead = 0) {
  if (!record(body)) throw new GatewayError('INVALID_FRAME')
  const bytes = Buffer.byteLength(JSON.stringify(body)) + overhead
  if (bytes > laneLimits(lane).frameBytes) throw new GatewayError('FRAME_TOO_LARGE', 413)
  return bytes
}

export class FrameQueue {
  #frames = []
  #wake
  #bytes = 0
  #limits
  #clock

  constructor(lane, clock) {
    this.#limits = laneLimits(lane)
    this.#clock = clock
  }

  #purge() {
    const now = this.#clock()
    this.#frames = this.#frames.filter(frame => {
      if (!frame.signal?.aborted && frame.expiresAt > now) return true
      this.#bytes -= frame.bytes
      return false
    })
  }

  add(body, bytes, suppliedId, localReply, expiresAt = this.#clock() + QUEUE_MS, signal) {
    this.#purge()
    if (bytes + FRAME_WIRE_OVERHEAD > this.#limits.batchBytes) throw new GatewayError('FRAME_TOO_LARGE', 413)
    const id = suppliedId ?? randomBytes(18).toString('base64url')
    const previous = this.#frames.find(frame => frame.id === id)
    if (previous) {
      if (JSON.stringify(previous.body) !== JSON.stringify(body)) throw new GatewayError('FRAME_CONFLICT', 409)
      return id
    }
    if (this.#frames.length >= 256 || this.#bytes + bytes > this.#limits.queueBytes) throw new GatewayError('QUEUE_FULL', 429)
    this.#frames.push({ id, body, bytes, localReply, expiresAt, signal })
    this.#bytes += bytes
    this.#wake?.()
    return id
  }

  batch(includeLocalReply = false) {
    this.#purge()
    const frames = []
    let bytes = 0
    for (const frame of this.#frames) {
      bytes += frame.bytes + FRAME_WIRE_OVERHEAD
      if (frames.length >= this.#limits.batch || bytes > this.#limits.batchBytes) break
      const { id, body, localReply } = frame
      frames.push(includeLocalReply ? { id, body, localReply } : { id, body })
    }
    return frames
  }

  ack(ids) {
    if (!Array.isArray(ids) || ids.length > this.#limits.batch || ids.some(id => typeof id !== 'string' || !FRAME_ID.test(id))) {
      throw new GatewayError('INVALID_ACK')
    }
    const received = new Set(ids)
    this.#frames = this.#frames.filter(frame => {
      if (!received.has(frame.id)) return true
      this.#bytes -= frame.bytes
      return false
    })
  }

  async forwardTo(transport, send) {
    this.#purge()
    for (const frame of this.#frames) {
      const delivered = transport.hasDelivered?.(frame) ?? frame.forwarded === transport
      if (delivered || frame.signal?.aborted || frame.expiresAt <= this.#clock() || !this.#frames.includes(frame)) continue
      await send(frame)
      if (!transport.hasDelivered) frame.forwarded = transport
    }
  }

  clear() {
    this.#frames = []
    this.#bytes = 0
    this.#wake?.()
  }

  async poll(wait, response) {
    const queued = this.batch()
    if (queued.length || wait === 0) return queued
    if (this.#wake) throw new GatewayError('POLL_ALREADY_ACTIVE', 409)
    await new Promise(resolve => {
      const done = () => {
        this.#wake = undefined
        clearTimeout(timer)
        response.off('close', done)
        resolve()
      }
      const timer = setTimeout(done, wait)
      this.#wake = done
      response.once('close', done)
    })
    return this.batch()
  }
}

export function pollWait(url) {
  const raw = url.searchParams.get('wait')
  if (raw === null) return 0
  if (!/^\d{1,5}$/u.test(raw) || Number(raw) > 20_000) throw new GatewayError('INVALID_TIMEOUT')
  return Number(raw)
}
