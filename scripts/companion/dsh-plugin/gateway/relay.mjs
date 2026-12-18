import { createPeerAuthentication, deviceId, exact, FrameQueue, GatewayError, listenTls, pollWait, readJson, record, sendJson,
  startServer, stopServer, verifyIdentity } from './transport.mjs'
import { relayFrameLimit, validateEnvelope } from './envelope.mjs'

export function createOpaqueRelay({ tls, peers, host = '127.0.0.1', port = 0, clock = Date.now } = {}) {
  if (!tls?.key || !tls?.cert || !Array.isArray(peers) || peers.length < 2 || peers.length > 32 ||
      !Number.isSafeInteger(port) || port < 0 || port > 65535) throw new GatewayError('INVALID_RELAY_CONFIGURATION')
  const allowed = new Map(peers.map(peer => {
    if (!record(peer) || Object.keys(peer).some(key => !['device_id', 'public_key'].includes(key))) throw new GatewayError('INVALID_RELAY_CONFIGURATION')
    const id = deviceId(peer.device_id)
    verifyIdentity(id, peer.public_key)
    return [id, { public_key: peer.public_key }]
  }))
  if (allowed.size < 2) throw new GatewayError('INVALID_RELAY_CONFIGURATION')
  const registered = new Map()
  const queues = new Map()
  const presence = new Map()
  const auth = createPeerAuthentication({ lookup: id => registered.get(id), purpose: 'dsh-companion-relay-auth-v1', clock })

  function queue(peer, lane) {
    const key = `${peer}/${lane}`
    if (!queues.has(key)) queues.set(key, new FrameQueue(lane, clock))
    return queues.get(key)
  }

  async function handle(request, response, url) {
    const path = url.pathname
    const method = request.method
    if (path === '/v1/relay/auth/challenge' && method === 'POST') {
      const input = exact(await readJson(request), ['device_id', 'public_key'])
      const id = deviceId(input.device_id)
      const expected = allowed.get(id)
      if (!expected || expected.public_key !== input.public_key) throw new GatewayError('DEVICE_NOT_ALLOWED', 403)
      registered.set(id, { public_key: input.public_key })
      sendJson(response, 200, auth.challenge(id))
      return
    }
    if (path === '/v1/relay/auth/verify' && method === 'POST') {
      const input = exact(await readJson(request), ['device_id', 'public_key', 'challenge', 'proof'])
      verifyIdentity(input.device_id, input.public_key)
      sendJson(response, 200, auth.authenticate(input.device_id, input.challenge, input.proof))
      return
    }
    const status = /^\/v1\/relay\/peers\/(dev_[A-Za-z0-9_-]{43})\/status$/u.exec(path)
    const match = /^\/v1\/relay\/frames\/(control|data)(\/ack)?$/u.exec(path)
    if (!status && !match) throw new GatewayError('NOT_FOUND', 404)
    const id = auth.identify(request)
    presence.set(id, clock())
    if (status && method === 'GET') {
      if (!allowed.has(status[1])) throw new GatewayError('DEVICE_NOT_ALLOWED', 403)
      const seenAgo = presence.has(status[1]) ? Math.max(0, clock() - presence.get(status[1])) : Infinity
      sendJson(response, 200, { online: seenAgo < 35_000, ...(seenAgo < 35_000 && { seen_ago_ms: seenAgo }) })
      return
    }
    if (!match) throw new GatewayError('METHOD_NOT_ALLOWED', 405)
    const [, lane, ack] = match
    if (!ack && method === 'POST') {
      const { body } = exact(await readJson(request, relayFrameLimit(lane) + 1024), ['body'])
      const size = validateEnvelope(body, lane)
      if (body.src_device_id !== id || !allowed.has(body.dst_device_id)) throw new GatewayError('ROUTE_NOT_ALLOWED', 403)
      // 中转队列仅保留认证过的路由字段与不透明密文，由目标设备确认收取。
      queue(body.dst_device_id, lane).add(body, size, body.message_id)
      sendJson(response, 202, { accepted: true })
    } else if (!ack && method === 'GET') {
      const frames = await queue(id, lane).poll(pollWait(url), response)
      auth.identify(request)
      sendJson(response, 200, { frames })
    } else if (ack && method === 'POST') {
      const { ids } = exact(await readJson(request), ['ids'])
      queue(id, lane).ack(ids)
      sendJson(response, 200, { accepted: true })
    } else {
      throw new GatewayError('METHOD_NOT_ALLOWED', 405)
    }
  }

  const server = listenTls(tls, handle)
  return {
    start: async () => ({ port: await startServer(server, port, host) }),
    async close() {
      for (const frames of queues.values()) frames.clear()
      await stopServer(server)
    },
  }
}
