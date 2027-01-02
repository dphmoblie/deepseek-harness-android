import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { installCompanionHost } from './host.mjs'
import { CompanionError, createRpcLink } from './rpc.mjs'

const peer = 'dev_' + randomUUID()
const sessionId = 'session-' + randomUUID()
const target = { peer_id: peer, session_id: sessionId }

function rpcFixture(t, dispatch) {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const handlers = new Map()
  const sent = []
  const call = createRpcLink({
    receive(lane, handler) { handlers.set(lane, handler) },
    send(_peer, lane, body) { sent.push({ lane, body }) },
  }, dispatch, controller.signal)

  async function deliver(body, lane = 'control') {
    let response
    await handlers.get(lane)(peer, body, { reply: (_lane, frame) => { response = frame } })
    return response
  }
  return { call, sent, deliver }
}

function promptFrame() {
  return { v: 1, kind: 'request', request_id: randomUUID(), method: 'session.prompt',
    params: { session_id: sessionId, text: '本地测试' } }
}

function fixture(t) {
  const handlers = new Map()
  const row = { sessionId, title: '本机会话', cwd: tmpdir() }
  const sessions = {
    async list() { return { items: [row] } },
    async *follow(_request, signal) {
      yield { type: 'snapshot', header: { id: sessionId }, records: [] }
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
    },
  }
  let route
  const child = {
    connection: { fetch: { register(definition) { route = definition.fetch; return () => {} } } },
    tools: { guard() { return () => {} } }, sessionController: sessions,
    effect(fn) { t.after(fn()) },
  }
  installCompanionHost({ inject: (_dependencies, install) => install(child) }, () => ({
    peers: () => [{ device_id: peer }],
    receive(lane, handler) { handlers.set(lane, handler) },
  }), { executeShell: async () => assert.fail('权限测试不应启动命令') })

  async function local(method, additional = {}) {
    const response = await route(new Request('http://localhost/api/companion/call', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: 'companion/call',
        payload: { args: { method, params: { ...target, ...additional } } } }),
    }))
    return (await response.json()).result.value
  }

  async function incoming(method, params = {}, id = randomUUID()) {
    const lane = method.startsWith('transfer.') ? 'data' : 'control'
    let response
    await handlers.get(lane)(peer, { v: 1, request_id: id, kind: 'request', method, params }, {
      reply(_lane, frame) { response = frame },
    })
    return response
  }
  return { local, incoming, sessions, row }
}

test('撤销共享后重放相同的会话清单和历史请求也要重新鉴权', async t => {
  const { local, incoming } = fixture(t)
  const listId = randomUUID()
  const openId = randomUUID()
  const open = () => incoming('session.open', { session_id: sessionId }, openId)
  const list = () => incoming('session.list', {}, listId)
  assert.ok((await local('session.share')).ok)
  assert.equal((await list()).result.sessions.length, 1)
  assert.ok((await open()).ok)
  assert.ok((await local('session.revoke')).ok)
  assert.deepEqual((await list()).result.sessions, [])
  assert.equal((await open()).error?.code, 'SESSION_DENIED')
})

test('解绑后重放已读文件块被拒绝，重新绑定也不能读取旧传输', async t => {
  const { local, incoming, row } = fixture(t)
  row.cwd = await realpath(await mkdtemp(join(tmpdir(), 'companion-permissions-')))
  t.after(() => rm(row.cwd, { recursive: true, force: true }))
  await writeFile(join(row.cwd, 'demo.txt'), '文件内容')
  await local('session.share')
  const [{ workspace_id }] = (await local('workspace.local.list')).result.workspaces
  const bind = () => local('workspace.bind', { workspace_id, write: false })
  assert.ok((await bind()).ok)
  const file = await incoming('file.read', { session_id: sessionId, workspace_id, path: 'demo.txt' })
  const id = randomUUID()
  const read = () => incoming('transfer.read', { transfer_id: file.result.transfer_id, offset: 0 }, id)
  assert.ok((await read()).result.bytes)
  assert.ok((await local('workspace.unbind')).ok)
  assert.equal((await read()).error?.code, 'TRANSFER_UNAVAILABLE')
  assert.ok((await bind()).ok)
  assert.equal((await read()).error?.code, 'TRANSFER_UNAVAILABLE')
})

test('撤销优先于已开始但仍在查询宿主的授权和续发', async t => {
  const { local, incoming, sessions, row } = fixture(t)
  let prompts = 0
  sessions.prompt = async () => { prompts += 1; return { accepted: true } }
  const list = sessions.list
  async function overlap(start, revoke) {
    const entered = Promise.withResolvers()
    const resume = Promise.withResolvers()
    sessions.list = () => { entered.resolve(); return resume.promise }
    const result = start()
    await entered.promise
    assert.ok((await local(revoke)).ok)
    sessions.list = list
    resume.resolve({ items: [row] })
    return result
  }
  const share = () => local('session.share')
  assert.equal((await overlap(share, 'session.revoke')).ok, false)
  assert.ok((await share()).ok)
  assert.equal((await overlap(() => local('shell.local.grant'), 'shell.local.revoke')).ok, false)
  assert.equal((await local('shell.local.status')).result.enabled, false)
  const send = () => incoming('session.prompt', { session_id: sessionId, text: '本地测试' })
  assert.equal((await overlap(send, 'session.revoke')).ok, false)
  assert.equal(prompts, 0)
})

test('网关发送等待期间撤销配对，进行中的 RPC 立即结束', { timeout: 2000 }, async () => {
  const controller = new AbortController()
  const sending = Promise.withResolvers()
  const call = createRpcLink({ receive() {}, send() { return sending.promise } }, () => {}, controller.signal)
  const result = call(peer, 'session.list', {})
  call.revokePeer(peer)
  try {
    await assert.rejects(result, { code: 'DEVICE_NOT_PAIRED' })
  } finally {
    sending.resolve()
    controller.abort()
  }
})

test('切网丢失传输回执后原请求只执行一次，补投沿用配对、正文、编号和截止时间', { timeout: 3000 }, async t => {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const generation = randomUUID()
  const handlers = new Map()
  const frames = []
  let executions = 0
  const desktop = rpcFixture(t, () => ({ count: ++executions }))
  const call = createRpcLink({
    pairingGeneration: () => generation,
    receive(lane, handler) { handlers.set(lane, handler) },
    async send(id, lane, body, options) {
      frames.push(structuredClone({ id, lane, body, generation: options.generation }))
      const reply = await desktop.deliver(body, lane)
      if (frames.length === 1) throw new CompanionError('COMPANION_NETWORK_UNAVAILABLE')
      await handlers.get(lane)(id, reply)
    },
  }, () => {}, controller.signal)
  const params = { session_id: sessionId, text: '只执行一次' }
  const result = call(peer, 'session.prompt', params)
  params.text = '调用后修改'
  assert.deepEqual(await result, { count: 1 })
  assert.equal(frames.length, 2)
  assert.equal(frames[0].generation, generation)
  assert.deepEqual(frames[1], frames[0])
  assert.equal(executions, 1)
})

test('旧线路失败后仍接收新线路的业务回复，权限拒绝、过期和重新配对阻止补投', { timeout: 4000 }, async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const controller = new AbortController()
  t.after(() => controller.abort())
  const handlers = new Map()
  let generation = randomUUID()
  let failure = 'COMPANION_NETWORK_UNAVAILABLE'
  const frames = []
  const call = createRpcLink({
    pairingGeneration: () => generation,
    receive(lane, handler) { handlers.set(lane, handler) },
    send(_id, _lane, body) {
      frames.push(body)
      throw new CompanionError(failure)
    },
  }, () => {}, controller.signal)
  const invoke = () => call(peer, 'session.prompt', { session_id: sessionId, text: '原请求' })
  const waiting = invoke()
  await delay(5)
  await handlers.get('control')(peer, { v: 1, kind: 'response', request_id: frames[0].request_id, ok: true, result: { accepted: true } })
  assert.deepEqual(await waiting, { accepted: true })
  const changed = invoke()
  generation = randomUUID()
  await assert.rejects(changed, { code: 'DEVICE_NOT_PAIRED' })
  const expired = invoke()
  now += 20_000
  await assert.rejects(expired, { code: 'PEER_TIMEOUT' })
  for (failure of ['COMPANION_DENIED', 'COMPANION_UNAUTHENTICATED', 'COMPANION_TLS_FAILED']) {
    await assert.rejects(invoke(), { code: failure })
  }
  assert.equal(frames.length, 6)
})

test('控制帧和文件帧共用发送起算的 20 秒截止时间，迟到的请求和成功回执均失效', async t => {
  let clock = Date.now()
  t.mock.method(Date, 'now', () => clock)
  let calls = 0
  const { call, sent, deliver } = rpcFixture(t, () => { calls++ })
  for (const [method, lane] of [['session.prompt', 'control'], ['shell.submit', 'control'], ['transfer.commit', 'data']]) {
    const pending = call(peer, method, { session_id: sessionId })
    const frame = sent.shift()
    assert.equal(frame.lane, lane)
    assert.equal(frame.body.expires_at, clock + 20_000)
    clock += 20_000
    assert.equal((await deliver(frame.body, lane)).error.code, 'PEER_TIMEOUT')
    const late = { v: 1, kind: 'response', request_id: frame.body.request_id, ok: true, result: { accepted: true } }
    await deliver(late, lane)
    await assert.rejects(pending, { code: 'PEER_TIMEOUT' })
  }
  assert.equal(calls, 0)
})

test('拒绝伪造截止时间，收件后转交宿主前再次核时，过期回放不能读取旧回执', async t => {
  let clock = Date.now()
  t.mock.method(Date, 'now', () => clock)
  let calls = 0
  const { deliver } = rpcFixture(t, () => ({ count: ++calls }))
  for (const expires_at of [null, '1234', clock + 0.5, clock + 900_000]) {
    assert.equal((await deliver({ ...promptFrame(), expires_at })).error.code, 'INVALID_REQUEST')
  }
  const queued = deliver({ ...promptFrame(), expires_at: clock + 500 })
  clock += 500
  assert.equal((await queued).error.code, 'PEER_TIMEOUT')
  const body = { ...promptFrame(), expires_at: clock + 20_000 }
  assert.equal((await deliver(body)).result.count, 1)
  assert.equal((await deliver(body)).result.count, 1)
  assert.equal((await deliver({ ...body, expires_at: body.expires_at + 1 })).error.code, 'REQUEST_CONFLICT')
  assert.equal((await deliver({ ...body, params: { ...body.params, text: '不同正文' } })).error.code, 'REQUEST_CONFLICT')
  clock += 21_000
  assert.equal((await deliver(body)).error.code, 'PEER_TIMEOUT')
  assert.equal(calls, 1)
})

test('宿主等待期间截止或撤销会中断下游操作，撤销后的重放不返回原结果', { timeout: 3000 }, async t => {
  const entered = Promise.withResolvers()
  let actions = 0
  let interrupted = 0
  const { call, deliver } = rpcFixture(t, async (_peer, _method, _params, signal) => {
    entered.resolve()
    signal.addEventListener('abort', () => { interrupted++ }, { once: true })
    await delay(1000, undefined, { signal })
    actions++
  })
  const body = promptFrame()
  const waiting = deliver(body)
  await entered.promise
  call.revokeAccess(peer, sessionId, 'session')
  assert.equal((await waiting).error.code, 'ACCESS_REVOKED')
  assert.equal((await deliver(body)).error.code, 'ACCESS_REVOKED')
  const timed = await deliver({ ...promptFrame(), expires_at: Date.now() + 100 })
  assert.equal(timed.error.code, 'PEER_TIMEOUT')
  assert.equal(interrupted, 2)
  assert.equal(actions, 0)
})

test('旧版请求仍可直接调用，回执换出时保留处理中请求和有效期内的副作用回执', async t => {
  let clock = Date.now()
  t.mock.method(Date, 'now', () => clock)
  const original = promptFrame()
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  let executions = 0
  const { deliver } = rpcFixture(t, (_peer, _method, _params, _signal, id) => {
    if (id !== original.request_id) return { accepted: true }
    executions++
    started.resolve()
    return release.promise
  })
  const first = deliver(original)
  await started.promise
  for (let index = 0; index < 260; index++) assert.ok((await deliver(promptFrame())).ok)
  const duplicate = deliver(original)
  assert.equal((await deliver({ ...original, method: 'session.open' })).error.code, 'REQUEST_CONFLICT')
  release.resolve({ accepted: true })
  assert.deepEqual(await first, await duplicate)
  assert.equal(executions, 1)

  const live = { ...promptFrame(), expires_at: clock + 20_000 }
  for (let index = 0; index < 256; index++) assert.ok((await deliver({ ...live, request_id: randomUUID() })).ok)
  assert.equal((await deliver(live)).error.code, 'RPC_BUSY')
  const cancel = { ...live, request_id: randomUUID(), method: 'shell.cancel', params: { session_id: sessionId, job_id: randomUUID() } }
  assert.ok((await deliver(cancel)).ok)
  clock += 20_000
  assert.ok((await deliver({ ...live, expires_at: clock + 20_000 })).ok)
})
