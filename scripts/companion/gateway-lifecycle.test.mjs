import assert from 'node:assert/strict'
import { randomBytes, sign } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { openEnvelope, sealEnvelope } from './dsh-plugin/gateway/envelope.mjs'
import { createLanCertificate, loadGatewayIdentity } from './dsh-plugin/gateway/identity.mjs'
import { createLanGateway } from './dsh-plugin/gateway/lan.mjs'
import { createOpaqueRelay } from './dsh-plugin/gateway/relay.mjs'
import { FrameQueue, proofText } from './dsh-plugin/gateway/transport.mjs'
import { createRpcLink } from './dsh-plugin/rpc.mjs'

async function fixture(t) {
  const root = await realpath(tmpdir())
  const folder = await realpath(await mkdtemp(join(root, 'dsh-pairing-')))
  assert.equal(dirname(folder), root)
  const stateDir = join(folder, 'pc')
  const pc = loadGatewayIdentity(stateDir)
  const phone = loadGatewayIdentity(join(folder, 'phone'))
  const tls = createLanCertificate(pc.tls, '127.0.0.1')
  const gateway = createLanGateway({ stateDir, tls })
  t.after(async () => {
    await gateway.close()
    await rm(folder, { recursive: true, force: true })
  })
  const { url } = await gateway.start()
  const proof = (...fields) => sign('sha256', proofText(...fields), phone.signing).toString('base64url')
  function call(path, body, token, origin = url) {
    return new Promise((resolve, reject) => {
      const req = request(origin + '/v1/' + path, {
        agent: false, ca: tls.cert, signal: AbortSignal.timeout(5000), method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) },
      }, res => {
        const parts = []
        res.on('data', part => parts.push(part))
        res.once('error', reject)
        res.once('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(parts).toString('utf8')) }))
      })
      req.once('error', reject)
      req.end(body && JSON.stringify(body))
    })
  }
  async function pair() {
    const offer = JSON.parse(Buffer.from(gateway.offer().invitation.split(':')[1], 'base64url').toString('utf8'))
    const { device_id, public_key, agreement_key } = phone
    const signing = ['dsh-companion-pair-v1', pc.device_id, device_id, offer.code, agreement_key, offer.pairing_id]
    const input = { code: offer.code, device_id, public_key, agreement_key, proof: proof(...signing), pairing_id: offer.pairing_id }
    const wrong = randomBytes(32).toString('base64url')
    assert.equal((await call('pair/accept', { ...input, pairing_id: wrong })).status, 403)
    assert.equal((await call('pair/accept', input)).body.pairing_id, offer.pairing_id)
    const { challenge } = (await call('auth/challenge', { device_id })).body
    const token = await call('auth/verify', { device_id, challenge, proof: proof('dsh-companion-auth-v1', pc.device_id, device_id, challenge) })
    assert.equal(token.status, 200)
    return { token: token.body.token, pairing_id: offer.pairing_id }
  }
  return { pc, phone, gateway, pair, call, stateDir, tls, proof }
}

async function loginRelay({ phone, call, proof }, endpoint) {
  const auth = { device_id: phone.device_id, public_key: phone.public_key }
  const { challenge } = (await call('relay/auth/challenge', auth, undefined, endpoint)).body
  const login = await call('relay/auth/verify', { ...auth, challenge,
    proof: proof('dsh-companion-relay-auth-v1', phone.device_id, challenge) }, undefined, endpoint)
  assert.equal(login.status, 200)
  return (path, body) => call('relay/' + path, body, login.body.token, endpoint)
}

test('中转原端口重启后仅补投待确认帧，沿用同一配对、密文和截止时间', { timeout: 30_000 }, async t => {
  const setup = await fixture(t)
  const { pc, phone, gateway, pair, tls } = setup
  const { pairing_id } = await pair()
  const remote = { ...pc, pairing_id }
  const peers = gateway.relayRegistration()
  let relay = createOpaqueRelay({ tls, peers })
  t.after(() => relay.close())
  const { port } = await relay.start()
  const endpoint = 'https://127.0.0.1:' + port
  await gateway.configureRelay(endpoint, { ca: tls.cert })
  let tunnel = await loginRelay(setup, endpoint)
  const initial = Promise.withResolvers()
  const confirmed = Promise.withResolvers()
  const resumed = Promise.withResolvers()
  const again = Promise.withResolvers()
  gateway.receive('control', (_peer, body) => {
    if (body.stage === 'initial') initial.resolve()
    if (body.stage === 'before-restart') confirmed.resolve()
    if (body.stage === 'resumed') resumed.resolve()
    if (body.stage === 'again') again.resolve()
  })
  async function notify(body) {
    const envelope = sealEnvelope(phone, remote, 'control', body)
    assert.equal((await tunnel('frames/control', { body: envelope })).status, 202)
  }
  await notify({ stage: 'initial' })
  await initial.promise
  const canceled = new AbortController()
  const expires_at = Date.now() + 20_000
  const body = { text: '未确认消息', expires_at }
  const id = gateway.send(phone.device_id, 'control', body)
  const first = (await tunnel('frames/control?wait=3000')).body.frames
  assert.deepEqual(first.map(frame => frame.id), [id])
  const processedId = gateway.send(phone.device_id, 'control', { text: '已处理', expires_at })
  const withdrawnId = gateway.send(phone.device_id, 'control', { text: '已撤回', expires_at }, { signal: canceled.signal })
  // 顺序发送的最后一帧已抵达，证明三条消息都已进入重启前的中转队列。
  const deadline = Date.now() + 3000
  let queued
  do {
    queued = (await tunnel('frames/control')).body.frames.map(frame => frame.id)
    if (queued.length === 3) break
    await new Promise(resolve => setTimeout(resolve, 25))
  } while (Date.now() < deadline)
  assert.deepEqual(queued, [id, processedId, withdrawnId])
  canceled.abort()
  await notify({ v: 1, kind: 'gateway.ack', ids: [processedId] })
  await notify({ stage: 'before-restart' })
  await confirmed.promise

  await relay.close()
  relay = createOpaqueRelay({ tls, peers, port })
  await relay.start()
  tunnel = await loginRelay(setup, endpoint)
  await notify({ stage: 'resumed' })
  await resumed.promise
  const replay = (await tunnel('frames/control?wait=3000')).body.frames
  assert.deepEqual(replay.map(frame => frame.id), [id])
  assert.equal(JSON.stringify(replay), JSON.stringify(first))
  assert.deepEqual(openEnvelope(phone, remote, 'control', replay[0].body), body)
  assert.ok(Date.now() < expires_at)
  assert.equal((await tunnel('frames/control/ack', { ids: [id] })).status, 200)
  // 同一代次再次接收手机消息，不能再向已经消费的中转队列投递一次。
  await notify({ stage: 'again' })
  await again.promise
  assert.deepEqual((await tunnel('frames/control?wait=350')).body.frames, [])
})

test('局域网与中转切换时原请求和晚到回执沿用同一帧标识，停用中转后立即回到直连', { timeout: 30_000 }, async t => {
  const setup = await fixture(t)
  const { pc, phone, gateway, pair, call, tls } = setup
  const { token, pairing_id } = await pair()
  const remote = { ...pc, pairing_id }
  const relay = createOpaqueRelay({ tls, peers: gateway.relayRegistration() })
  const endpoint = 'https://127.0.0.1:' + (await relay.start()).port
  t.after(() => relay.close())
  await gateway.configureRelay(endpoint, { ca: tls.cert })
  const tunnel = await loginRelay(setup, endpoint)
  const lan = (path, body) => call(path, body, token)
  const direct = Promise.withResolvers()
  const indirect = Promise.withResolvers()
  gateway.receive('control', (_id, body, { reply }) => {
    if (body.via === 'lan') direct.resolve(reply)
    if (body.via === 'relay') indirect.resolve(reply)
  })
  assert.equal((await lan('frames/control', { body: { via: 'lan' } })).status, 202)
  const replyDirect = await direct.promise
  const data = { request_id: 'transfer', text: '仅在两端可见' }
  const dataId = await gateway.send(phone.device_id, 'data', data)
  assert.equal((await lan('frames/data')).body.frames[0].id, dataId)
  const encrypted = sealEnvelope(phone, remote, 'control', { via: 'relay' })
  assert.equal((await tunnel('frames/control', { body: encrypted })).status, 202)
  const replyIndirect = await indirect.promise
  const directResponse = { request_id: 'direct', result: '直连请求的迟到回执' }
  const responseId = await replyDirect('control', directResponse)
  for (const [lane, id, value] of [['control', responseId, directResponse], ['data', dataId, data]]) {
    const { frames } = (await tunnel(`frames/${lane}?wait=2500`)).body
    assert.equal(frames.length, 1)
    assert.equal(frames[0].id, id)
    assert.equal(JSON.stringify(frames[0]).includes(value.text ?? value.result), false)
    assert.deepEqual(openEnvelope(phone, remote, lane, frames[0].body), value)
    assert.equal((await tunnel(`frames/${lane}/ack`, { ids: [id] })).status, 200)
  }
  // 文件通道额外发送已处理回执，控制通道模拟确认丢失。
  const malformed = sealEnvelope(phone, remote, 'data', { v: 1, kind: 'gateway.ack', ids: ['invalid'] })
  assert.equal((await tunnel('frames/data', { body: malformed })).status, 202)
  const receipt = sealEnvelope(phone, remote, 'data', { v: 1, kind: 'gateway.ack', ids: [dataId] })
  assert.equal((await tunnel('frames/data', { body: receipt })).status, 202)
  const deadline = Date.now() + 3000
  while ((await lan('frames/data')).body.frames.length && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  await gateway.configureRelay(null)
  const indirectResponse = { request_id: 'relay', result: '中转请求的迟到回执' }
  const finalId = await replyIndirect('control', indirectResponse)
  const directFrames = (await lan('frames/control')).body.frames
  assert.deepEqual(directFrames, [{ id: responseId, body: directResponse }, { id: finalId, body: indirectResponse }])
  assert.deepEqual((await lan('frames/data')).body.frames, [])
  assert.equal((await lan('frames/control/ack', { ids: [responseId, finalId] })).status, 200)
  assert.deepEqual((await lan('frames/control')).body.frames, [])
  await pair()
  assert.throws(() => replyIndirect('control', indirectResponse), /DEVICE_NOT_PAIRED/u)
})

test('切网补投跳过过期和已确认的帧，同一中转只接收一次', async () => {
  let now = 0
  const queue = new FrameQueue('control', () => now)
  const first = queue.add({ n: 1 }, 7, undefined, undefined, 100)
  queue.add({ n: 2 }, 7, undefined, undefined, 20)
  const third = queue.add({ n: 3 }, 7, undefined, undefined, 100)
  now = 20
  const delivered = []
  const server = {}
  const send = frame => {
    delivered.push(frame.id)
    queue.ack([third])
  }
  await queue.forwardTo(server, send)
  await queue.forwardTo(server, send)
  assert.deepEqual(delivered, [first])
  now = 100
  assert.deepEqual(queue.batch(), [])
})

test('调用取消后局域网队列撤回未投出的请求，中转补投期间取消也跳过对应帧', { timeout: 10_000 }, async t => {
  const { gateway, phone, pair, call } = await fixture(t)
  const { token } = await pair()
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  const remote = createRpcLink(gateway, () => {}, lifetime.signal)
  const caller = new AbortController()
  const pending = remote(phone.device_id, 'session.prompt', { session_id: 'session-test', text: '取消' }, caller.signal)
  caller.abort()
  await assert.rejects(pending, { code: 'PEER_TIMEOUT' })
  assert.deepEqual((await call('frames/control', undefined, token)).body.frames, [])

  const queue = new FrameQueue('control', Date.now)
  const canceled = new AbortController()
  queue.add({ n: 1 }, 7)
  queue.add({ n: 2 }, 7, undefined, undefined, Date.now() + 20_000, canceled.signal)
  queue.add({ n: 3 }, 7)
  const delivered = []
  await queue.forwardTo({}, frame => {
    delivered.push(frame.body.n)
    canceled.abort()
  })
  assert.deepEqual(delivered, [1, 3])
  assert.deepEqual(queue.batch().map(frame => frame.body.n), [1, 3])
})

test('同一设备重新扫码后旧授权、未领帧和延迟回执一起失效，新配对立即可用', { timeout: 30_000 }, async t => {
  const { gateway, phone, pair, call, stateDir } = await fixture(t)
  const id = phone.device_id
  const changed = []
  gateway.onPeerChange(peer => changed.push(peer))
  const old = await pair()
  const first = gateway.pairingGeneration(id)
  assert.ok(first)
  const blocked = Promise.withResolvers()
  const delivered = Promise.withResolvers()
  const resumed = Promise.withResolvers()
  t.after(() => blocked.resolve())
  gateway.receive('control', async (_peer, body, options) => {
    if (body.wait) {
      delivered.resolve(options)
      await blocked.promise
    } else resumed.resolve(body)
  })
  gateway.send(id, 'control', { old: true })
  assert.equal((await call('frames/control', { body: { wait: true } }, old.token)).status, 202)
  const prior = await delivered.promise
  const current = await pair()
  assert.notEqual(current.pairing_id, old.pairing_id)
  assert.notEqual(gateway.pairingGeneration(id), first)
  assert.deepEqual(changed, [id])
  assert.equal(prior.signal.aborted, true)
  assert.throws(() => prior.reply('control', { old: true }), /DEVICE_NOT_PAIRED/u)
  assert.equal((await call('frames/control', undefined, old.token)).status, 401)
  assert.deepEqual((await call('frames/control', undefined, current.token)).body.frames, [])
  assert.equal((await call('frames/control', { body: { current: true } }, current.token)).status, 202)
  assert.deepEqual(await resumed.promise, { current: true })
  blocked.resolve()
  const restarted = createLanGateway({ stateDir })
  assert.equal(restarted.lookupPeer(id).pairing_id, current.pairing_id)
  await restarted.close()
  assert.equal(gateway.revoke(id), true)
  assert.equal(gateway.pairingGeneration(id), undefined)
  assert.deepEqual(changed, [id, id])
})

test('中转密文绑定本次扫码，跨配对、过期或超前的帧无法投递', { timeout: 30_000 }, async t => {
  const { pc, phone, pair, gateway } = await fixture(t)
  const { pairing_id } = await pair()
  const peer = gateway.lookupPeer(phone.device_id)
  const remote = { ...pc, pairing_id }
  const time = 1_797_047_208_123
  const body = { text: '回执' }
  const sealed = sealEnvelope(pc, peer, 'control', body, time)
  assert.equal(sealed.message_id.slice(0, 8), 'AaJoXEi7')
  assert.deepEqual(openEnvelope(phone, remote, 'control', sealed, time + 899_999), body)
  assert.deepEqual(openEnvelope(phone, remote, 'control', sealed, time - 60_000), body)
  assert.throws(() => openEnvelope(phone, remote, 'control', sealed, time + 900_000), /INVALID_ENVELOPE/u)
  assert.throws(() => openEnvelope(phone, remote, 'control', sealed, time - 60_001), /INVALID_ENVELOPE/u)
  const reverse = sealEnvelope(phone, remote, 'data', body, time)
  assert.deepEqual(openEnvelope(pc, peer, 'data', reverse, time), body)
  await pair()
  const next = gateway.lookupPeer(phone.device_id)
  assert.throws(() => openEnvelope(pc, next, 'data', reverse, time), /INVALID_ENVELOPE/u)
  assert.throws(() => openEnvelope(phone, { ...pc, pairing_id: next.pairing_id }, 'control', sealed, time), /INVALID_ENVELOPE/u)
})

test('失败帧释放队首，后续信令仍可处理且网关不会擅自重复执行', { timeout: 20_000 }, async t => {
  const { gateway, call, pair } = await fixture(t)
  const { token } = await pair()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const finished = Promise.withResolvers()
  const seen = []
  gateway.receive('control', async (_peer, body) => {
    seen.push(body.seq)
    if (body.seq === 1) {
      started.resolve()
      await release.promise
      throw new Error('模拟回执传输失败')
    }
    finished.resolve()
  })
  assert.equal((await call('frames/control', { body: { seq: 1 } }, token)).status, 202)
  await started.promise
  assert.equal((await call('frames/control', { body: { seq: 2 } }, token)).status, 202)
  release.resolve()
  await finished.promise
  assert.deepEqual(seen, [1, 2])
})
