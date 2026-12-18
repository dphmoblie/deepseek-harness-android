import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { createLanCertificate, loadGatewayIdentity, saveJson } from './dsh-plugin/gateway/identity.mjs'
import { createLanGateway } from './dsh-plugin/gateway/lan.mjs'
import { createOpaqueRelay } from './dsh-plugin/gateway/relay.mjs'
import { createRelayTransport } from './dsh-plugin/gateway/relay-client.mjs'
import { installCompanionHost } from './dsh-plugin/host.mjs'

function ownerFixture(sessionId, cwd) {
  let route
  let dispose
  const context = {
    inject(_services, install) {
      install({
        connection: { fetch: { register(value) { route = value; return () => {} } } },
        sessionController: { async list() { return { items: [{ sessionId, cwd }] } } },
        tools: {},
        effect(attach) { dispose = attach() },
      })
    },
  }
  return {
    context,
    close: () => dispose?.(),
    async call(method, params) {
      const response = await route.fetch(new Request('http://127.0.0.1' + route.path, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request', rpcId: randomUUID(), method: 'companion/call', payload: { args: { method, params } },
        }),
      }))
      assert.equal(response.status, 200)
      const { result } = (await response.json()).result.value
      assert.ok(result, method + ' 应返回结果')
      return result
    },
  }
}

async function submit(origin, target, sessionId, targetId, script, result) {
  const route = { peer_id: targetId, session_id: sessionId }
  assert.deepEqual(await origin.call('shell.remote.info', route), { enabled: false })
  const grantRoute = { peer_id: origin.deviceId, session_id: sessionId }
  await target.call('session.share', grantRoute)
  assert.equal((await target.call('shell.local.grant', grantRoute)).enabled, true)
  const permission = await origin.call('shell.remote.info', route)
  const id = randomUUID()
  const accepted = await origin.call('shell.remote.submit', {
    ...route, grant_id: permission.grant_id, job_id: id, script, issued_at: Date.now(),
  })
  assert.equal(accepted.job_id, id)
  assert.equal((await origin.call('shell.remote.info', route)).latest_job_id, id)
  const deadline = Date.now() + 3_000
  let reply
  do {
    reply = await origin.call('shell.remote.status', { ...route, job_id: id })
    if (reply.state !== 'running') break
    await delay(25)
  } while (Date.now() < deadline)
  assert.deepEqual(reply, { job_id: id, state: 'succeeded', result })
  await target.call('shell.local.revoke', grantRoute)
  assert.deepEqual(await origin.call('shell.remote.info', route), { enabled: false })
}

const publicIdentity = ({ device_id, public_key, agreement_key }) => ({ device_id, public_key, agreement_key })

test('电脑与安卓访客的协同命令和回执可双向经过加密 HTTPS 中转', { timeout: 25_000 }, async t => {
  const parent = await realpath(tmpdir())
  const directory = await realpath(await mkdtemp(join(parent, 'dsh-relay-shell-')))
  assert.equal(dirname(directory), parent)
  const desktop = ownerFixture('session-relay-desktop', directory)
  const mobile = ownerFixture('session-relay-mobile', '/tmp/dsh-relay-shell')
  let gateway
  let relay
  let transport
  t.after(async () => {
    desktop.close()
    mobile.close()
    await Promise.all([transport?.close(), gateway?.close()])
    await relay?.close()
    await rm(directory, { recursive: true, force: true })
  })

  // 安卓夹具沿用 APK 的文件布局，以原样加载访客适配器与宿主 RPC。
  const hostModules = ['host.mjs', 'rpc.mjs', 'sessions.mjs', 'shell.mjs', 'workspaces.mjs']
  await Promise.all([
    ...hostModules.map(name => copyFile(new URL('./dsh-plugin/' + name, import.meta.url), join(directory, name))),
    copyFile(new URL('../runtime-profile/plugins/dsh-mobile-shizuku/lib/companion-gateway.mjs', import.meta.url),
      join(directory, 'companion-gateway.mjs')),
  ])
  const { installCompanionGateway } = await import(pathToFileURL(join(directory, 'companion-gateway.mjs')).href)
  const stateDir = join(directory, 'desktop')
  const pc = loadGatewayIdentity(stateDir)
  const phone = loadGatewayIdentity(join(directory, 'android'))
  desktop.deviceId = pc.device_id
  mobile.deviceId = phone.device_id
  saveJson(join(stateDir, 'paired-devices.json'), [publicIdentity(phone)])
  const tls = createLanCertificate(pc.tls, '127.0.0.1')
  gateway = createLanGateway({ stateDir })
  relay = createOpaqueRelay({ tls, peers: gateway.relayRegistration() })
  const { port } = await relay.start()
  const endpoint = 'https://127.0.0.1:' + port
  await gateway.configureRelay(endpoint, { ca: tls.cert })
  assert.equal(gateway.status().mode, 'relay')
  assert.equal(gateway.status().url, undefined, '验收期间只有中转线路可用')

  const pcScript = "Write-Output '电脑协同验收'"
  const phoneScript = "printf '手机协同验收'"
  const pcResult = { exit_code: 0, text: '电脑协同验收', truncated: false }
  const phoneResult = { exit_code: 0, text: '手机协同验收', truncated: false }
  installCompanionHost(desktop.context, () => gateway, { async executeShell({ script, peerId }) {
    assert.equal(peerId, phone.device_id)
    assert.equal(script, pcScript)
    return pcResult
  } })
  const generation = randomUUID()
  const pairing = { pairing_revision: 1, pairing_generations: { [pc.device_id]: generation } }
  const received = new Map()
  transport = createRelayTransport({
    endpoint, identity: phone, lookupPeer: id => id === pc.device_id ? pc : undefined,
    peerIds: () => [pc.device_id], ca: tls.cert,
    receive(peer, lane, body) {
      assert.equal(peer, pc.device_id)
      assert.equal(lane, 'control')
      const id = randomUUID()
      received.set(id, { id, peer_id: peer, peer_generation: generation, body })
    },
  })
  await transport.start()
  installCompanionGateway(mobile.context, { async callBridge(command, input) {
    const request = JSON.parse(input)
    if (command === 'companionShell') {
      assert.equal(request.action, 'run')
      assert.equal(request.peer, pc.device_id)
      assert.equal(request.generation, generation)
      assert.equal(request.script, phoneScript)
      return { exitCode: phoneResult.exit_code, output: phoneResult.text, truncated: phoneResult.truncated }
    }
    assert.equal(command, 'companionGateway')
    const { method, params } = request
    let result
    switch (method) {
      case 'gateway.peers':
        result = { ...pairing, peers: [{ device_id: pc.device_id }] }
        break
      case 'gateway.receive':
        result = { ...pairing, frames: params.lane === 'control' ? [...received.values()] : [] }
        break
      case 'gateway.ack':
        for (const id of params.ids) assert.equal(received.delete(id), true)
        break
      case 'gateway.send':
        assert.equal(params.peer_id, pc.device_id)
        assert.equal(params.peer_generation, generation)
        await transport.send(params.peer_id, params.lane, params.body)
        break
      default:
        assert.fail('意外的安卓网关方法 ' + method)
    }
    return { output: JSON.stringify({ ok: true, result }), truncated: false }
  } })

  await submit(desktop, mobile, 'session-relay-mobile', phone.device_id, phoneScript, phoneResult)
  await submit(mobile, desktop, 'session-relay-desktop', pc.device_id, pcScript, pcResult)
})
