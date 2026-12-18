import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { createCompanionShell } from './shell.mjs'

async function loadMobileModules(t) {
  const parent = await realpath(tmpdir())
  const fixture = await realpath(await mkdtemp(join(parent, 'dsh-companion-mobile-shell-')))
  assert.equal(dirname(fixture), parent)
  t.after(() => rm(fixture, { recursive: true, force: true }))

  // 按安卓运行时安装的同目录布局加载源码，验证访客适配器和共享模块能一起工作。
  const hostModules = ['host.mjs', 'rpc.mjs', 'sessions.mjs', 'shell.mjs', 'workspaces.mjs']
  const adapterFile = 'companion-gateway.mjs'
  await Promise.all([
    ...hostModules.map(name => copyFile(new URL(name, import.meta.url), join(fixture, name))),
    copyFile(new URL('../../runtime-profile/plugins/dsh-mobile-shizuku/lib/companion-gateway.mjs', import.meta.url), join(fixture, adapterFile)),
  ])
  const { installCompanionGateway } = await import(pathToFileURL(join(fixture, adapterFile)).href)
  const { createRpcLink } = await import(pathToFileURL(join(fixture, 'rpc.mjs')).href)
  return { installCompanionGateway, createRpcLink }
}

test('安卓访客清理过期帧，单帧回执失败不阻塞后续回复，取消会中止桥重试', { timeout: 5000 }, async t => {
  const { installCompanionGateway } = await loadMobileModules(t)
  const peer = 'dev_' + randomUUID()
  const generation = randomUUID()
  const pairing = { pairing_revision: 1, pairing_generations: { [peer]: generation } }
  const pending = new Map()
  const replies = []
  const busy = Promise.withResolvers()
  let route
  let attempts = 0
  const child = {
    connection: { fetch: { register(definition) { route = definition; return () => {} } } },
    sessionController: { async list() { return { items: [] } } },
    tools: {},
    effect(attach) { t.after(attach()) },
  }
  function enqueue(body) {
    const id = randomUUID()
    pending.set(id, { id, peer_id: peer, peer_generation: generation, body })
    return id
  }
  const expired = { v: 1, kind: 'request', request_id: randomUUID(), method: 'session.list', params: {}, expires_at: Date.now() - 1 }
  const current = { ...expired, request_id: randomUUID(), expires_at: Date.now() + 20_000 }
  const denied = { ...current, request_id: randomUUID() }
  const bridgeFailure = code => ({ output: JSON.stringify({ ok: false, error: { code } }) })
  async function callBridge(_command, data) {
    const { method, params } = JSON.parse(data)
    const result = { ...pairing, peers: [{ device_id: peer }] }
    if (method === 'gateway.receive') result.frames = params.lane === 'control' ? [...pending.values()] : []
    if (method === 'gateway.ack') pending.delete(params.ids[0])
    if (method === 'gateway.send') {
      if (params.body.kind === 'response') {
        replies.push(params.body.request_id)
        if (params.body.request_id === denied.request_id) return bridgeFailure('COMPANION_DENIED')
        return bridgeFailure('COMPANION_NETWORK_UNAVAILABLE')
      }
      if (++attempts === 1) {
        enqueue(expired)
        enqueue(denied)
        enqueue(current)
        enqueue({ v: 1, kind: 'response', request_id: params.body.request_id, ok: true, result: { sessions: [] } })
        return bridgeFailure('COMPANION_NETWORK_UNAVAILABLE')
      }
      busy.resolve()
      throw new Error('COMPANION_BUSY')
    }
    return { output: JSON.stringify({ ok: true, result }) }
  }
  installCompanionGateway({ inject(_services, install) { install(child) } }, { callBridge })
  async function owner(method, signal) {
    const response = await route.fetch(new Request('http://localhost' + route.path, {
      method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: 'companion/call',
        payload: { args: { method, params: { peer_id: peer } } } }),
    }))
    return (await response.json()).result.value
  }
  await owner('gateway.peers')
  assert.deepEqual(await owner('session.remote.list'), { ok: true, result: { sessions: [] } })
  await nextTurn()
  assert.deepEqual([...pending.values()].map(frame => frame.body.request_id), [current.request_id])
  assert.deepEqual(replies, [denied.request_id, current.request_id])
  const caller = new AbortController()
  const waiting = owner('session.remote.list', caller.signal)
  await busy.promise
  caller.abort()
  assert.equal((await waiting).error.code, 'PEER_TIMEOUT')
  await delay(100)
  assert.equal(attempts, 2)
})

test('手机请求已被中转受理后丢失，换线只补投一次，旧代次、取消和撤权不补投', { timeout: 8500 }, async t => {
  const { installCompanionGateway } = await loadMobileModules(t)
  const peer = 'dev_' + randomUUID()
  const pairing = { pairing_revision: 1, pairing_generations: { [peer]: randomUUID() } }
  const frames = []
  const sent = []
  const accepted = Promise.withResolvers()
  const toCancel = Promise.withResolvers()
  const toRevoke = Promise.withResolvers()
  let revision = 1
  let route
  const child = {
    connection: { fetch: { register(definition) { route = definition; return () => {} } } },
    sessionController: { async list() { return { items: [] } } },
    tools: {},
    effect(attach) { t.after(attach()) },
  }
  async function callBridge(_command, data) {
    const { method, params } = JSON.parse(data)
    const result = { ...pairing, transport_revision: revision, peers: [{ device_id: peer }] }
    if (method === 'gateway.receive') result.frames = params.lane === 'control' ? frames : []
    if (method === 'gateway.ack') frames.shift()
    if (method === 'gateway.send') {
      sent.push(params)
      if (sent.length === 1) return { output: JSON.stringify({ ok: false, error: { code: 'COMPANION_ROUTE_CHANGED' } }) }
      result.accepted = true
      if (sent.length === 2) accepted.resolve()
      if (sent.length === 4) toCancel.resolve()
      if (sent.length === 5) toRevoke.resolve()
      if (sent.length === 3) {
        frames.push({ id: randomUUID(), peer_id: peer, peer_generation: params.peer_generation,
          body: { v: 1, kind: 'response', request_id: params.body.request_id, ok: true, result: { accepted: true } } })
      }
    }
    return { output: JSON.stringify({ ok: true, result }) }
  }
  installCompanionGateway({ inject(_services, install) { install(child) } }, { callBridge })
  async function prompt(signal) {
    const args = { method: 'session.remote.prompt', params: { peer_id: peer, session_id: 'test-session', text: '续发一次' } }
    const response = await route.fetch(new Request('http://localhost' + route.path, {
      method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: 'companion/call', payload: { args } }),
    }))
    return (await response.json()).result.value
  }
  const waiting = prompt()
  await accepted.promise
  revision = 0
  await delay(320)
  assert.equal(sent.length, 2)
  revision = 2
  assert.deepEqual(await waiting, { ok: true, result: { accepted: true } })
  assert.deepEqual(sent, [sent[0], sent[0], sent[0]])
  const caller = new AbortController()
  const cancelled = prompt(caller.signal)
  await toCancel.promise
  caller.abort()
  assert.equal((await cancelled).error.code, 'PEER_TIMEOUT')
  const revoked = prompt()
  await toRevoke.promise
  pairing.pairing_revision++
  pairing.pairing_generations[peer] = randomUUID()
  revision++
  assert.equal((await revoked).error.code, 'DEVICE_NOT_PAIRED')
  await delay(320)
  assert.equal(sent.length, 5)
})

test('安卓访客执行已授权命令并等待原生桥确认取消', { timeout: 12_000 }, async t => {
  const { installCompanionGateway, createRpcLink } = await loadMobileModules(t)
  const lifetime = new AbortController()
  const cancelConfirmed = Promise.withResolvers()
  let disposeHost
  t.after(() => {
    cancelConfirmed.resolve()
    lifetime.abort()
    disposeHost?.()
  })

  const desktopId = 'dev_' + 'd'.repeat(43)
  const mobileId = 'dev_' + 'm'.repeat(43)
  const generation = randomUUID()
  const sessionId = 'session-mobile-shell-test'
  const session = { session_id: sessionId }
  const deskSession = { ...session, peer_id: desktopId }
  const pairing = { pairing_revision: 1, pairing_generations: { [desktopId]: generation } }
  const inbound = new Map()
  const listeners = new Map()
  const nativeRequests = []
  const peerRequests = []
  let statusRequests = 0
  const running = Promise.withResolvers()
  const cancelling = Promise.withResolvers()
  const successfulScript = "printf '安卓协同测试\\n'"
  const cancellableScript = 'sleep 1'
  let ownerRoute

  const child = {
    connection: { fetch: { register(route) { ownerRoute = route; return () => {} } } },
    sessionController: { async list() { return { items: [{ sessionId, cwd: '/tmp/mobile-companion-fixture' }] } } },
    tools: {},
    effect(attach) { disposeHost = attach() },
  }
  const context = { inject(_services, install) { install(child) } }

  const remote = createRpcLink({
    send(peer, lane, request) {
      assert.equal(peer, mobileId)
      assert.equal(lane, 'control')
      const id = randomUUID()
      inbound.set(id, { id, peer_id: desktopId, peer_generation: generation, body: request })
    },
    receive(lane, listener) {
      listeners.set(lane, listener)
      return () => listeners.delete(lane)
    },
  }, () => assert.fail('电脑端夹具只接收回执'), lifetime.signal)

  async function callBridge(command, text, signal) {
    const request = JSON.parse(text)
    if (command === 'companionShell') {
      nativeRequests.push(request)
      if (request.action === 'cancel') {
        assert.equal(request.id, nativeRequests.at(-2).id)
        assert.equal(signal, undefined)
        cancelling.resolve()
        await cancelConfirmed.promise
        return { exitCode: 0, output: '', truncated: false }
      }
      assert.equal(request.action, 'run')
      assert.equal(request.peer, desktopId)
      assert.equal(request.generation, generation)
      if (request.script === successfulScript) return { exitCode: 7, output: '安卓协同测试\n', truncated: false }
      assert.equal(request.script, cancellableScript)
      signal.throwIfAborted()
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        running.resolve()
      })
    }
    assert.equal(command, 'companionGateway')
    const { method, params } = request
    let result
    switch (method) {
      case 'gateway.status':
        statusRequests++
        return { output: JSON.stringify({ ok: false, error: { code: 'COMPANION_BUSY' } }) }
      case 'gateway.peers':
        peerRequests.push(request.request_id)
        if (peerRequests.length === 1) throw new Error('COMPANION_BUSY')
        result = { ...pairing, peers: [{ device_id: desktopId }] }
        break
      case 'gateway.receive':
        result = { ...pairing, frames: params.lane === 'control' ? [...inbound.values()] : [] }
        break
      case 'gateway.ack':
        for (const id of params.ids) assert.equal(inbound.delete(id), true)
        break
      case 'gateway.send':
        assert.equal(params.peer_id, desktopId)
        assert.equal(params.peer_generation, generation)
        await listeners.get(params.lane)(mobileId, params.body)
        break
      default:
        assert.fail('意外的安卓网关方法 ' + method)
    }
    return { output: JSON.stringify({ ok: true, result }), truncated: false }
  }
  installCompanionGateway(context, { callBridge })

  async function owner(method, params) {
    const endpoint = 'companion/call'
    assert.equal(ownerRoute.path, '/api/' + endpoint)
    const request = new Request('http://localhost' + ownerRoute.path, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: endpoint, payload: { args: { method, params } } }),
    })
    const response = await ownerRoute.fetch(request)
    assert.equal(response.status, 200)
    return (await response.json()).result.value
  }

  async function receipt(jobId, expected) {
    const deadline = Date.now() + 2_000
    let value
    do {
      value = await remote(mobileId, 'shell.status', { ...session, job_id: jobId })
      if (value.state === expected) return value
      await delay(30)
    } while (Date.now() < deadline)
    assert.equal(value.state, expected)
  }

  const submission = (script, grant) => ({ ...session, script, grant_id: grant, job_id: randomUUID(), issued_at: Date.now() })
  // 桥拒绝受理才复用同一编号重试，网关内部已经返回的忙碌回执直接交给用户。
  assert.equal((await owner('gateway.status', {})).error.code, 'COMPANION_BUSY')
  assert.equal(statusRequests, 1)
  assert.equal((await owner('gateway.peers', {})).ok, true)
  assert.equal(peerRequests.length, 2)
  assert.equal(peerRequests[0], peerRequests[1])
  await assert.rejects(remote(mobileId, 'shell.submit', submission(successfulScript, randomUUID())), { code: 'SHELL_DENIED' })
  assert.equal(nativeRequests.length, 0)
  assert.equal((await owner('session.share', deskSession)).ok, true)
  assert.equal((await owner('shell.local.grant', deskSession)).result.enabled, true)
  const access = await remote(mobileId, 'shell.info', session)
  assert.equal(access.enabled, true)

  const invalid = [
    { script: 'printf "\u2066"' },
    { script: '测'.repeat(5462) },
    { justification: '测'.repeat(171) },
    { justification: '两\n行' },
    { justification: '左\u202e右' },
  ]
  for (const patch of invalid) {
    await assert.rejects(remote(mobileId, 'shell.submit', { ...submission(successfulScript, access.grant_id), ...patch }),
      { code: 'SHELL_INVALID' })
  }
  assert.equal(nativeRequests.length, 0)

  const first = { ...submission(successfulScript, access.grant_id), justification: '验证访客桥接' }
  await remote(mobileId, 'shell.submit', first)
  const completed = await receipt(first.job_id, 'succeeded')
  assert.deepEqual(completed.result, { exit_code: 7, text: '安卓协同测试\n', truncated: false })
  assert.equal(nativeRequests[0].justification, first.justification)

  const second = submission(cancellableScript, access.grant_id)
  await remote(mobileId, 'shell.submit', second)
  await running.promise
  const cancelled = await remote(mobileId, 'shell.cancel', { ...session, job_id: second.job_id })
  await cancelling.promise
  assert.equal(cancelled.state, 'cancelling')
  assert.equal((await remote(mobileId, 'shell.status', { ...session, job_id: second.job_id })).state, 'cancelling')
  cancelConfirmed.resolve()
  await receipt(second.job_id, 'cancelled')

  await owner('shell.local.revoke', deskSession)
  assert.equal((await owner('shell.local.grant', deskSession)).result.enabled, true)
  const renewed = await remote(mobileId, 'shell.info', session)
  assert.notEqual(renewed.grant_id, access.grant_id)
  assert.equal(renewed.latest_job_id, undefined)
  await assert.rejects(remote(mobileId, 'shell.submit', first), { code: 'SHELL_DENIED' })
  await assert.rejects(remote(mobileId, 'shell.status', { ...session, job_id: first.job_id }), { code: 'SHELL_JOB_UNKNOWN' })
  assert.equal(nativeRequests.length, 3)
})

test('协同 Shell 回执按完整 UTF-8 字符截断，主动过期并在宿主退出时撤销', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  const peer = 'dev_' + 'm'.repeat(43)
  const row = { sessionId: 'session-bounded-receipt', cwd: '/tmp/mobile-companion-fixture' }
  const session = { session_id: row.sessionId }
  const shell = createCompanionShell({
    signal: lifetime.signal,
    sessions: { approved: () => true, lookup: async () => row },
    executeShell: async () => ({
      exit_code: 0,
      text: ['DEMO_API_KEY=示例甲', '{"password":"示例乙"}', 'Bearer 示例丙', 'A' + '测'.repeat(4096)].join('\n'),
    }),
  })
  shell.grant(peer, row)
  const submit = () => {
    const { grant_id } = shell.remote(peer, 'shell.info', session)
    const job_id = randomUUID()
    shell.remote(peer, 'shell.submit', { ...session, grant_id, job_id, issued_at: Date.now(), script: 'printf ok' })
    return () => shell.remote(peer, 'shell.status', { ...session, job_id })
  }
  const status = submit()
  await nextTurn()
  const { text, truncated } = status().result
  assert.doesNotMatch(text, /示例|\ufffd/u)
  assert.equal(truncated, true)
  assert.ok(Buffer.byteLength(text) <= 12 * 1024)
  t.mock.timers.tick(300_000)
  assert.throws(status, { code: 'SHELL_JOB_UNKNOWN' })
  const current = submit()
  await nextTurn()
  assert.equal(current().state, 'succeeded')
  lifetime.abort()
  assert.throws(current, { code: 'SHELL_DENIED' })
  assert.deepEqual(shell.remote(peer, 'shell.info', session), { enabled: false })
})

test('会话查询期间撤销并重新授权，旧协同命令不进入执行器', async t => {
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  const peer = 'dev_' + 'p'.repeat(43)
  const row = { sessionId: 'session-pending-authorization', cwd: '/tmp/mobile-companion-fixture' }
  const session = { session_id: row.sessionId }
  const pending = Promise.withResolvers()
  let launched = false
  const shell = createCompanionShell({
    signal: lifetime.signal,
    sessions: { approved: () => true, lookup: () => pending.promise },
    executeShell: async () => { launched = true },
  })
  shell.grant(peer, row)
  const submission = {
    ...session, grant_id: shell.remote(peer, 'shell.info', session).grant_id,
    job_id: randomUUID(), issued_at: Date.now(), script: 'printf ok',
  }
  assert.equal(shell.remote(peer, 'shell.submit', submission).state, 'running')
  shell.revokePeer(peer)
  shell.grant(peer, row)
  pending.resolve(row)
  await nextTurn()
  assert.equal(launched, false)
  assert.throws(() => shell.remote(peer, 'shell.submit', submission), { code: 'SHELL_DENIED' })
  assert.equal(shell.remote(peer, 'shell.info', session).latest_job_id, undefined)
})
