import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, sign } from 'node:crypto'
import { request } from 'node:https'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createLanGateway } from './dsh-plugin/gateway/lan.mjs'
import { createDesktopGateway } from './dsh-plugin/desktop-gateway.mjs'
import { certificatePin, createLanCertificate, loadGatewayIdentity } from './dsh-plugin/gateway/identity.mjs'
import { createOpaqueRelay } from './dsh-plugin/gateway/relay.mjs'
import { openEnvelope, sealEnvelope } from './dsh-plugin/gateway/envelope.mjs'
import { createRelayTransport } from './dsh-plugin/gateway/relay-client.mjs'
import { FrameQueue, laneLimits, proofText } from './dsh-plugin/gateway/transport.mjs'

const proof = (identity, ...fields) => sign('sha256', proofText(...fields), identity.signing).toString('base64url')

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-gateway-test-'))
  t.after(async () => { await rm(directory, { recursive: true, force: true }) })
  return directory
}

function httpsJson(root, path, { body, token, ca }) {
  return new Promise((resolve, reject) => {
    const json = body === undefined ? undefined : JSON.stringify(body)
    const req = request(new URL(root + path), { ca, method: json === undefined ? 'GET' : 'POST',
      signal: AbortSignal.timeout(5000), headers: { ...(token && { Authorization: `Bearer ${token}` }),
        ...(json !== undefined && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(json) }) } }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.once('error', reject)
      response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }))
    })
    req.once('error', reject)
    req.end(json)
  })
}

async function setupLan(t, directory) {
  const stateDir = join(directory, 'lan')
  const owner = loadGatewayIdentity(stateDir)
  const phone = loadGatewayIdentity(join(directory, 'phone'))
  const tls = createLanCertificate(owner.tls, '127.0.0.1')
  const gateway = createLanGateway({ stateDir, tls })
  t.after(() => gateway.close())
  const { url } = await gateway.start()
  const call = (path, body, token) => httpsJson(url, path, { body, token, ca: tls.cert })
  const invite = () => JSON.parse(Buffer.from(gateway.offer().invitation.split(':')[1], 'base64url').toString('utf8'))
  function pairInput(entry) {
    return { code: entry.code, device_id: phone.device_id, public_key: phone.public_key, agreement_key: phone.agreement_key,
      proof: proof(phone, 'dsh-companion-pair-v1', owner.device_id, phone.device_id, entry.code, phone.agreement_key) }
  }
  return { gateway, owner, phone, tls, call, invite, pairInput, stateDir }
}

test('局域网使用固定证书公钥指纹、一次邀请与签名挑战验证手机身份', async t => {
  const directory = await fixture(t)
  const { gateway, owner, phone, tls, call, invite, pairInput, stateDir } = await setupLan(t, directory)
  const offer = invite()
  assert.equal(offer.pin, certificatePin(tls.cert))
  assert.equal(offer.device_id, owner.device_id)
  const pairing = pairInput(offer)
  const bad = { ...pairing, proof: proof(owner, 'dsh-companion-pair-v1', owner.device_id, phone.device_id, offer.code, phone.agreement_key) }
  assert.equal((await call('/v1/pair/accept', bad)).status, 401)
  assert.equal((await call('/v1/pair/accept', pairing)).body.accepted, true)
  assert.equal((await call('/v1/pair/accept', pairing)).status, 403)
  const { challenge } = (await call('/v1/auth/challenge', { device_id: phone.device_id })).body
  const login = { device_id: phone.device_id, challenge, proof: proof(phone, 'dsh-companion-auth-v1', owner.device_id, phone.device_id, challenge) }
  const { token } = (await call('/v1/auth/verify', login)).body
  assert.equal((await call('/v1/auth/verify', login)).status, 401)
  assert.equal((await call('/v1/frames/control')).status, 401)
  assert.equal((await call('/v1/frames/control', undefined, token)).status, 200)
  assert.equal(gateway.peers()[0].device_id, phone.device_id)
  const restarted = createLanGateway({ stateDir })
  assert.equal(restarted.identity.device_id, owner.device_id)
  assert.equal(restarted.peers()[0].device_id, phone.device_id)
  if (process.platform === 'win32') assert.match(await readFile(join(stateDir, 'identity.json'), 'utf8'), /^\{"dpapi":"[A-Za-z0-9+/=]+"\}$/u)
  assert.equal(gateway.revoke(phone.device_id), true)
  assert.equal((await call('/v1/frames/control', undefined, token)).status, 401)
})

test('文件数据通道拥塞时信令仍可往返，网关重放未确认帧', async t => {
  const { gateway, owner, phone, call, invite, pairInput } = await setupLan(t, await fixture(t))
  assert.equal((await call('/v1/pair/accept', pairInput(invite()))).status, 200)
  const { challenge } = (await call('/v1/auth/challenge', { device_id: phone.device_id })).body
  const login = { device_id: phone.device_id, challenge, proof: proof(phone, 'dsh-companion-auth-v1', owner.device_id, phone.device_id, challenge) }
  const { token } = (await call('/v1/auth/verify', login)).body
  const dataBlocked = Promise.withResolvers()
  const control = Promise.withResolvers()
  gateway.receive('data', () => dataBlocked.promise)
  gateway.receive('control', (id, body, { reply }) => {
    reply('control', { acknowledged: true })
    control.resolve({ id, body })
  })
  const data = await call('/v1/frames/data', { body: { chunk: 'x'.repeat(256 * 1024) } }, token)
  assert.equal(data.status, 202)
  const signal = await call('/v1/frames/control', { body: { message: '信令测试' } }, token)
  assert.equal(signal.status, 202)
  assert.deepEqual(await control.promise, { id: phone.device_id, body: { message: '信令测试' } })
  const received = await call('/v1/frames/control', undefined, token)
  assert.deepEqual(received.body.frames.map(frame => frame.body), [{ acknowledged: true }])
  assert.equal((await call('/v1/frames/control/ack', { ids: received.body.frames.map(frame => frame.id) }, token)).status, 200)
  const response = { followup: true }
  const pending = call('/v1/frames/control?wait=1000', undefined, token)
  await delay(30)
  const id = gateway.send(phone.device_id, 'control', response)
  assert.deepEqual((await pending).body.frames, [{ id, body: response }])
  assert.deepEqual((await call('/v1/frames/control', undefined, token)).body.frames, [{ id, body: response }])
  assert.equal((await call('/v1/frames/control/ack', { ids: [id] }, token)).status, 200)
  assert.deepEqual((await call('/v1/frames/control', undefined, token)).body.frames, [])
  dataBlocked.resolve()
})

test('电脑恢复已保存的局域网端口和设备密钥', async t => {
  const stateDir = await fixture(t)
  const first = createDesktopGateway({ stateDir })
  t.after(() => first.close())
  const { url, port } = await first.startLan('127.0.0.1')
  const { device_id } = await first.status()
  assert.equal(new URL(url).port, String(port))
  await first.close()

  const restarted = createDesktopGateway({ stateDir })
  t.after(() => restarted.close())
  const state = await restarted.status()
  assert.equal(state.url, url)
  assert.equal(state.device_id, device_id)
  assert.deepEqual(restarted.relayRegistration(), first.relayRegistration())
  assert.deepEqual(Object.keys(restarted.relayRegistration()[0]), ['device_id', 'public_key'])
})

test('原端口暂不可用时仅重试已保存的地址，释放后自动恢复同一设备', { timeout: 20_000 }, async t => {
  const stateDir = await fixture(t)
  const owner = createDesktopGateway({ stateDir })
  t.after(() => owner.close())
  const { url } = await owner.startLan('127.0.0.1')
  const identity = (await owner.status()).device_id
  const waiting = createDesktopGateway({ stateDir })
  t.after(() => waiting.close())
  const initial = await waiting.status()
  assert.equal(initial.url, undefined)
  assert.equal(initial.lan_error, 'LAN_START_FAILED')
  await owner.close()
  const deadline = Date.now() + 8000
  let result = await waiting.status()
  while (!result.url && Date.now() < deadline) {
    await delay(100)
    result = await waiting.status()
  }
  assert.equal(result.url, url)
  assert.equal(result.device_id, identity)
  assert.equal(result.lan_error, undefined)
  assert.equal(result.online, true)
})

test('数据分批允许最大尺寸的端到端密文并容纳安卓 HTTPS 响应上限', () => {
  const identity = laneLimits('data')
  const bits = { ciphertext: 'A'.repeat(Math.ceil((identity.frameBytes + 16) * 4 / 3)) }
  const bytes = Buffer.byteLength(JSON.stringify(bits))
  const queue = new FrameQueue('data', Date.now)
  queue.add(bits, bytes)
  queue.add(bits, bytes)
  const batch = { frames: queue.batch() }
  assert.equal(batch.frames.length, 1)
  assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 1024 * 1024 + 8192)
  assert.throws(() => queue.add({}, identity.batchBytes), /FRAME_TOO_LARGE/u)
})

test('公网中转只接收端到端密文，跨通道或内容篡改无法解密', async t => {
  const directory = await fixture(t)
  const phone = loadGatewayIdentity(join(directory, 'mobile'))
  const pc = loadGatewayIdentity(join(directory, 'desktop'))
  const other = loadGatewayIdentity(join(directory, 'other'))
  const tls = createLanCertificate(pc.tls, '127.0.0.1')
  const relay = createOpaqueRelay({ tls, peers: [
    { device_id: pc.device_id, public_key: pc.public_key },
    { device_id: phone.device_id, public_key: phone.public_key },
  ] })
  t.after(() => relay.close())
  const { port } = await relay.start()
  const endpoint = `https://127.0.0.1:${port}`
  const marker = randomBytes(12).toString('hex')
  const body = { content: `测试正文 ${marker}` }
  const envelope = sealEnvelope(pc, phone, 'control', body)
  assert.equal(JSON.stringify(envelope).includes(marker), false)
  assert.deepEqual(openEnvelope(phone, pc, 'control', envelope), body)
  assert.throws(() => openEnvelope(phone, pc, 'data', envelope), /INVALID_ENVELOPE/u)
  assert.throws(() => openEnvelope(phone, pc, 'control', { ...envelope, nonce: randomBytes(12).toString('base64url') }), /INVALID_ENVELOPE/u)

  const call = (path, value, token) => httpsJson(endpoint, path, { body: value, token, ca: tls.cert })
  assert.equal((await call('/v1/relay/auth/challenge', { device_id: other.device_id, public_key: other.public_key })).status, 403)
  const pcAuth = { device_id: pc.device_id, public_key: pc.public_key }
  const { challenge } = (await call('/v1/relay/auth/challenge', pcAuth)).body
  const { token } = (await call('/v1/relay/auth/verify', { ...pcAuth, challenge,
    proof: proof(pc, 'dsh-companion-relay-auth-v1', pc.device_id, challenge) })).body
  assert.equal((await call('/v1/relay/frames/control', { body }, token)).status, 400)
  assert.equal((await call('/v1/relay/frames/control', { body: envelope }, token)).status, 202)
  const delivered = Promise.withResolvers()
  const receiver = createRelayTransport({ endpoint, identity: phone, lookupPeer: id => id === pc.device_id ? pc : undefined,
    peerIds: () => [pc.device_id], receive: (id, lane, payload) => delivered.resolve({ id, lane, payload }), ca: tls.cert })
  t.after(() => receiver.close())
  await receiver.start()
  assert.deepEqual(await delivered.promise, { id: pc.device_id, lane: 'control', payload: body })
})
