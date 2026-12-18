import { networkInterfaces, hostname } from 'node:os'
import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { join, resolve } from 'node:path'
import { certificatePin, createLanCertificate, hostName, loadGatewayIdentity, loadJson, saveJson } from './identity.mjs'
import { createRelayTransport } from './relay-client.mjs'
import { newMessageId } from './envelope.mjs'
import {
  base64url, createPeerAuthentication, deviceId, exact, FrameQueue, frameBytes, GatewayError, laneLimits, listenTls, newToken,
  pollWait, readJson, readPublicKey, sendJson, sha256, startServer, stopServer, verifyIdentity, verifyProof,
} from './transport.mjs'

const PAIR_TTL = 2 * 60_000
const MAX_PEERS = 8
const BODY_OVERHEAD = 1024
const RPC_WINDOW_MS = 20_000

function privateIPv4(host) {
  if (isIP(host) !== 4) return false
  const [first, second] = host.split('.').map(Number)
  return first === 10 || first === 127 || first === 172 && second >= 16 && second <= 31 ||
    first === 192 && second === 168 || first === 169 && second === 254
}

export function localLanAddresses() {
  return [...new Set(Object.values(networkInterfaces()).flat().filter(info => info.family === 'IPv4' && !info.internal && privateIPv4(info.address))
    .map(info => info.address))]
}

const publicIdentity = identity => ({ device_id: identity.device_id, public_key: identity.public_key, agreement_key: identity.agreement_key })

function peerName(value) {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(value) || Buffer.byteLength(value, 'utf8') > 120) {
    throw new GatewayError('INVALID_DEVICE_NAME')
  }
  return value.trim() || undefined
}

function normalizePeer(value) {
  verifyIdentity(value.device_id, value.public_key)
  if (value.agreement_key !== undefined) {
    readPublicKey(value.agreement_key)
    if (value.agreement_key === value.public_key) throw new GatewayError('INVALID_PUBLIC_KEY')
  }
  if (value.pairing_id !== undefined) base64url(value.pairing_id, 32)
  return { device_id: value.device_id, public_key: value.public_key, agreement_key: value.agreement_key,
    pairing_id: value.pairing_id, name: peerName(value.name) }
}

export function createLanGateway({ stateDir, host = '127.0.0.1', port = 0, advertiseHost = host, tls, clock = Date.now, onError } = {}) {
  if (typeof stateDir !== 'string' || !stateDir || !privateIPv4(host)) throw new GatewayError('INVALID_LAN_CONFIGURATION')
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new GatewayError('INVALID_PORT')
  const advertised = hostName(advertiseHost)
  if (isIP(advertised) && !privateIPv4(advertised)) throw new GatewayError('INVALID_LAN_CONFIGURATION')
  const directory = resolve(stateDir)
  const identity = loadGatewayIdentity(directory)
  const saved = join(directory, 'paired-devices.json')
  let paired = new Map(loadJson(saved, []).map(item => [item.device_id, normalizePeer(item)]))
  const online = new Map()
  const input = new Map()
  const output = new Map()
  const draining = new Map()
  const handlers = new Map()
  const replayed = new Map()
  const generations = new Map([...paired.keys()].map(id => [id, randomUUID()]))
  let onPeerChange
  const auth = createPeerAuthentication({ lookup: id => paired.get(id), purpose: 'dsh-companion-auth-v1', audience: identity.device_id, clock })
  let invitation
  let bound
  let starting
  let closing
  let relay
  let relayEndpoint
  let relayError
  let relayUpdate = Promise.resolve()
  let lifecycle = new AbortController()
  const forwarding = new Map()

  function peer(id) {
    const entry = paired.get(deviceId(id))
    if (!entry) throw new GatewayError('DEVICE_NOT_PAIRED', 403)
    return entry
  }

  function queueKey(id, lane) { return `${id}/${lane}` }

  function queue(registry, id, lane) {
    peer(id)
    const key = queueKey(id, lane)
    if (!registry.has(key)) registry.set(key, new FrameQueue(lane, clock))
    return registry.get(key)
  }

  function preferRelay(id) {
    const seen = online.get(id) ?? 0
    return relay && (seen <= clock() - 35_000 || seen <= (relay.lastSeen(id) ?? 0))
  }

  // 直连队列在限时内保留同一帧，手机切回直连时可凭跨线路回执去重。
  function forward(id, lane) {
    const key = queueKey(id, lane)
    const pending = output.get(key)
    if (!pending || !preferRelay(id)) return
    const transport = relay
    const source = peer(id)
    const previous = forwarding.get(key) ?? Promise.resolve()
    const work = previous.catch(() => {}).then(() => pending.forwardTo(transport, frame => {
      if (paired.get(id) !== source || relay !== transport || !preferRelay(id)) throw new GatewayError('ROUTE_CHANGED', 409)
      return transport.send(id, lane, frame.body, frame)
    })).finally(() => {
      if (forwarding.get(key) === work) forwarding.delete(key)
    })
    forwarding.set(key, work)
    return work
  }

  function forwardPending(id) {
    for (const lane of ['control', 'data']) {
      void forward(id, lane)?.catch(() => onError?.({ code: 'RELAY_HANDOVER_FAILED', lane }))
    }
  }

  function send(id, lane, body, source, deadline, signal) {
    signal?.throwIfAborted()
    if (paired.get(id) !== source || lifecycle.signal.aborted) throw new GatewayError('DEVICE_NOT_PAIRED', 403)
    const now = clock()
    const expiresAt = Number.isSafeInteger(deadline) ? Math.min(deadline, now + RPC_WINDOW_MS) : now + RPC_WINDOW_MS
    if (expiresAt <= now) throw new GatewayError('FRAME_EXPIRED', 409)
    const frameId = newMessageId(source, now)
    queue(output, id, lane).add(body, frameBytes(body, lane), frameId, undefined, expiresAt, signal)
    forwardPending(id)
    return frameId
  }

  // 持久化新配对成功后才撤销旧令牌、在途任务和队列。设备公钥相同也视为新授权关系。
  function retirePeer(id) {
    auth.revoke(id)
    online.delete(id)
    relay?.forgetPeer(id)
    for (const lane of ['control', 'data']) {
      const key = queueKey(id, lane)
      forwarding.delete(key)
      draining.get(key)?.abort()
      draining.delete(key)
      input.get(key)?.clear()
      output.get(key)?.clear()
      input.delete(key)
      output.delete(key)
    }
    onPeerChange?.(id)
  }

  function addPeer(entry) {
    const previous = paired.get(entry.device_id)
    if (previous && previous.agreement_key && previous.agreement_key !== entry.agreement_key) {
      throw new GatewayError('DEVICE_KEY_CHANGED', 409)
    }
    if (!previous && paired.size >= MAX_PEERS) throw new GatewayError('TOO_MANY_DEVICES', 409)
    const updated = new Map(paired).set(entry.device_id, entry)
    saveJson(saved, [...updated.values()])
    paired = updated
    generations.set(entry.device_id, randomUUID())
    if (previous) retirePeer(entry.device_id)
    return entry
  }

  function accept(body) {
    exact(body, ['code', 'device_id', 'public_key', 'proof', 'agreement_key', 'name', 'pairing_id'])
    const id = deviceId(body.device_id)
    const key = verifyIdentity(id, body.public_key)
    if (id === identity.device_id || !invitation || invitation.expiresAt <= clock() || typeof body.code !== 'string' || body.code.length !== 43 ||
        invitation.hash !== sha256(body.code)) throw new GatewayError('INVITATION_INVALID', 403)
    const entry = normalizePeer(body)
    const fields = ['dsh-companion-pair-v1', identity.device_id, id, body.code]
    if (entry.agreement_key) fields.push(entry.agreement_key)
    if (entry.pairing_id) {
      if (!entry.agreement_key || entry.pairing_id !== invitation.pairingId) throw new GatewayError('INVITATION_INVALID', 403)
      fields.push(entry.pairing_id)
    }
    verifyProof(key, body.proof, ...fields)
    addPeer(entry)
    invitation = undefined
    return { accepted: true, ...publicIdentity(identity), pairing_id: entry.pairing_id }
  }

  function drain(id, lane) {
    const key = queueKey(id, lane)
    const handler = handlers.get(lane)
    if (!handler || draining.has(key) || !paired.has(id) || lifecycle.signal.aborted) return
    const controller = new AbortController()
    draining.set(key, controller)
    const signal = AbortSignal.any([lifecycle.signal, controller.signal])
    const incoming = queue(input, id, lane)
    void (async () => {
      try {
        let frames = incoming.batch(true)
        while (frames.length && !signal.aborted) {
          for (const frame of frames) {
            if (signal.aborted || handlers.get(lane) !== handler) return
            try {
              await handler(id, frame.body, { signal, reply: frame.localReply })
            } catch {
              // 业务可能已执行，只有发起方可以利用原请求标识重试。单帧故障应释放队首。
              if (!signal.aborted) onError?.({ code: 'FRAME_HANDLER_FAILED', lane })
            }
            incoming.ack([frame.id])
          }
          frames = incoming.batch(true)
        }
      } finally {
        if (draining.get(key) === controller) draining.delete(key)
      }
    })()
  }

  async function handle(request, response, url) {
    const path = url.pathname
    const method = request.method
    if (path === '/v1/pair/accept' && method === 'POST') {
      sendJson(response, 200, accept(await readJson(request)))
      return
    }
    if (path === '/v1/auth/challenge' && method === 'POST') {
      const data = exact(await readJson(request), ['device_id'])
      sendJson(response, 200, auth.challenge(data.device_id))
      return
    }
    if (path === '/v1/auth/verify' && method === 'POST') {
      const data = exact(await readJson(request), ['device_id', 'challenge', 'proof'])
      const responseBody = auth.authenticate(data.device_id, data.challenge, data.proof)
      online.set(data.device_id, clock())
      sendJson(response, 200, responseBody)
      return
    }
    const match = /^\/v1\/frames\/(control|data)(\/ack)?$/u.exec(path)
    if (!match) throw new GatewayError('NOT_FOUND', 404)
    const id = auth.identify(request)
    const source = peer(id)
    const [, lane, ack] = match
    online.set(id, clock())
    const outgoing = queue(output, id, lane)
    if (!ack && method === 'GET') {
      const frames = await outgoing.poll(pollWait(url), response)
      auth.identify(request)
      sendJson(response, 200, { frames })
    } else if (!ack && method === 'POST') {
      const { body } = exact(await readJson(request, laneLimits(lane).frameBytes + BODY_OVERHEAD), ['body'])
      const bytes = frameBytes(body, lane)
      auth.identify(request)
      const reply = (replyLane, payload) => send(id, replyLane, payload, source, body.expires_at)
      queue(input, id, lane).add(body, bytes, undefined, reply)
      drain(id, lane)
      sendJson(response, 202, { accepted: true })
    } else if (ack && method === 'POST') {
      const data = exact(await readJson(request), ['ids'])
      auth.identify(request)
      outgoing.ack(data.ids)
      sendJson(response, 200, { accepted: true })
    } else {
      throw new GatewayError('METHOD_NOT_ALLOWED', 405)
    }
  }

  const name = peerName(hostname().slice(0, 60))
  function receiveRelayed(id, lane, body, transport) {
    const source = peer(id)
    if (relay !== transport) throw new GatewayError('ROUTE_CHANGED', 409)
    // 解密并核实配对后，只允许该设备确认自己的同通道帧。
    if (body.v === 1 && body.kind === 'gateway.ack') {
      try {
        queue(output, id, lane).ack(body.ids)
      } catch (error) {
        if (error.code !== 'INVALID_ACK') throw error
      }
      return
    }
    const reply = (replyLane, payload) => send(id, replyLane, payload, source, body.expires_at)
    queue(input, id, lane).add(body, frameBytes(body, lane), undefined, reply)
    drain(id, lane)
  }

  function configureRelay(endpoint, { ca, background = false, beforeCommit } = {}) {
    const change = relayUpdate.then(async () => {
      if (endpoint === relayEndpoint || endpoint === null && !relay) { beforeCommit?.(); return }
      if (endpoint === null) {
        beforeCommit?.()
        const previous = relay
        relay = undefined
        relayEndpoint = undefined
        relayError = undefined
        await previous?.close()
        return
      }
      const next = createRelayTransport({ endpoint, identity, lookupPeer: id => paired.get(id), peerIds: () => [...paired.keys()],
        receive: (id, lane, body) => receiveRelayed(id, lane, body, next), ca, clock, replayed,
        onPresence: id => { if (relay === next) forwardPending(id) },
        onStatus: error => { if (relay === next) relayError = error } })
      try {
        await next.start({ background })
        beforeCommit?.()
      } catch (error) {
        await next.close()
        throw error
      }
      const previous = relay
      relay = next
      relayEndpoint = endpoint
      relayError = undefined
      for (const id of paired.keys()) forwardPending(id)
      await previous?.close()
    })
    relayUpdate = change.catch(() => {})
    return change
  }

  return {
    identity: publicIdentity(identity),
    localIdentity: identity,
    lookupPeer: id => paired.get(id),
    pairingGeneration: id => generations.get(id),
    onPeerChange(handler) { onPeerChange = handler },
    relayRegistration: () => [identity, ...paired.values()].map(({ device_id, public_key }) => ({ device_id, public_key })),
    async start(nextHost = host, nextPort = port, beforeCommit) {
      if (closing) await closing
      if (starting) await starting
      if (bound?.host === nextHost && (nextPort === 0 || bound.port === nextPort)) {
        beforeCommit?.(bound.port)
        return { url: bound.url, port: bound.port }
      }
      if (!privateIPv4(nextHost) || !Number.isSafeInteger(nextPort) || nextPort < 0 || nextPort > 65535) {
        throw new GatewayError('INVALID_LAN_CONFIGURATION')
      }
      if (lifecycle.signal.aborted) lifecycle = new AbortController()
      const address = nextHost === host ? advertised : nextHost
      const options = tls ?? createLanCertificate(identity.tls, address, clock)
      const pin = certificatePin(options.cert)
      const server = listenTls(options, handle)
      starting = (async () => {
        const actualPort = await startServer(server, nextPort, nextHost)
        try { beforeCommit?.(actualPort) } catch (error) { await stopServer(server); throw error }
        const previous = bound
        const url = `https://${address}:${actualPort}`
        bound = { host: nextHost, port: actualPort, url, pin, server }
        invitation = undefined
        // 同时保留配对、帧队列与中转，只有监听地址和旧邀请发生变化。
        if (previous) await stopServer(previous.server)
        return { url, port: actualPort }
      })().finally(() => { starting = undefined })
      return starting
    },
    async close() {
      if (starting) await starting.catch(() => {})
      await relayUpdate
      if (relay) await configureRelay(null)
      forwarding.clear()
      lifecycle.abort()
      draining.clear()
      const previous = bound
      bound = undefined
      invitation = undefined
      for (const id of paired.keys()) auth.revoke(id)
      for (const registry of [input, output]) {
        for (const stream of registry.values()) stream.clear()
        registry.clear()
      }
      online.clear()
      if (previous) closing ??= stopServer(previous.server).finally(() => { closing = undefined })
      await closing
    },
    status() {
      if (invitation && invitation.expiresAt <= clock()) invitation = undefined
      return { v: 1, device_id: identity.device_id, name, mode: relay ? 'relay' : 'lan', state: bound || relay ? 'ready' : 'stopped',
        offer_id: invitation?.offerId ?? null,
        ...(bound && { url: bound.url }), ...(relayEndpoint && { relay_url: relayEndpoint }), ...(relayError && { relay_error: relayError }),
        capabilities: ['control', 'data'] }
    },
    offer() {
      if (!bound) throw new GatewayError('GATEWAY_UNAVAILABLE', 503)
      const code = newToken()
      const pairingId = newToken()
      const expiresAt = clock() + PAIR_TTL
      // 仅供本机界面核对邀请是否仍然有效。状态标识与配对凭据、二维码载荷各自独立。
      const offerId = randomUUID()
      invitation = { hash: sha256(code), expiresAt, pairingId, offerId }
      const body = { v: 1, mode: 'lan', url: bound.url, pin: bound.pin, code, expires_at: expiresAt, pairing_id: pairingId,
        ...publicIdentity(identity), ...(name && { name }) }
      return { invitation: 'dsh-companion:' + Buffer.from(JSON.stringify(body), 'utf8').toString('base64url'), expires_at: expiresAt,
        offer_id: offerId }
    },
    peers() {
      const lastSeen = clock() - 35_000
      return [...paired.values()].map(({ device_id, name: peerDisplayName }) => ({ device_id, name: peerDisplayName,
        online: Math.max(online.get(device_id) ?? 0, relay?.lastSeen(device_id) ?? 0) > lastSeen }))
    },
    revoke(id) {
      if (!paired.has(deviceId(id))) return false
      const updated = new Map(paired)
      updated.delete(id)
      saveJson(saved, [...updated.values()])
      paired = updated
      generations.delete(id)
      retirePeer(id)
      return true
    },
    send: (id, lane, body, options) => send(id, lane, body, peer(id), body?.expires_at, options?.signal),
    receive(lane, handler) {
      laneLimits(lane)
      if (typeof handler !== 'function' || handlers.has(lane)) throw new GatewayError('FRAME_HANDLER_UNAVAILABLE', 409)
      handlers.set(lane, handler)
      for (const id of paired.keys()) drain(id, lane)
      return () => { if (handlers.get(lane) === handler) handlers.delete(lane) }
    },
    configureRelay,
  }
}
