import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setImmediate as nextTask } from 'node:timers/promises'
import test from 'node:test'
import { installSessions } from './sessions.mjs'

const peer = 'dev_' + randomUUID()
const sessionId = 'session-' + randomUUID()
const record = (type, data) => ({ type: 'event', event: { type, data } })
const assistant = text => record('assistant/message', { message: { content: [{ type: 'text', text }] } })
const snapshot = (records = []) => ({ type: 'snapshot', header: { id: sessionId }, records })
const chunk = (attemptId, text) => ({ type: 'assistant-stream', frame: {
  type: 'chunk', attemptId, chunk: { type: 'text-delta', text },
} })
const resume = ({ stream_id, last_seq }) => ({ stream_id, last_seq })
const queued = rpcId => ({ id: randomUUID(), source: { kind: 'user', rpcId } })
const agent = { session: { id: sessionId } }

async function fixture(t, { initial = snapshot(), follow, state, withEvents = true, prompt, list } = {}) {
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  const listeners = new Map()
  const notify = (name, payload) => listeners.get(name)?.(payload)
  const admitted = []
  const received = new Set()
  const subscriptions = []
  let guard
  let advance
  async function *subscribe(_request, signal) {
    subscriptions.push(signal)
    if (follow) return yield *follow(signal, subscriptions.length)
    yield initial
    while (!signal.aborted) {
      const pending = Promise.withResolvers()
      advance = pending.resolve
      signal.addEventListener('abort', advance, { once: true })
      const frame = await pending.promise
      signal.removeEventListener('abort', advance)
      if (!signal.aborted) yield frame
    }
  }
  const ctx = {
    tools: { guard(fn) { guard = fn; return () => { guard = undefined } } },
    sessionController: {
      async list() { return list ? list() : { items: [{ sessionId }] } },
      follow: subscribe, state,
      async prompt(request, signal) {
        admitted.push(request)
        const result = prompt ? await prompt(request, signal) : { accepted: true }
        if (result.accepted && !received.has(request.requestId)) {
          received.add(request.requestId)
          notify('agent/inbox/inserted', { agent, message: queued(request.requestId) })
        }
        return result
      },
    },
  }
  if (withEvents) ctx.on = (name, handler) => {
    listeners.set(name, handler)
    return () => listeners.delete(name)
  }
  const sessions = installSessions(ctx, lifetime.signal)
  const share = (device = peer) => sessions.share(device, sessionId, lifetime.signal)
  await share()
  return {
    admitted, subscriptions, share, notify,
    list: () => sessions.remote(peer, 'session.list', {}, lifetime.signal),
    revoke: () => sessions.revoke(peer, sessionId),
    blocked: (id = sessionId) => Boolean(guard?.({ agent: { session: { id } } })),
    async emit(frame) {
      if (frame.type === 'event') listeners.get('session/event')?.({ id: sessionId }, frame.event)
      advance?.(frame)
      await nextTask()
    },
    open: (cursor, signal = lifetime.signal) => sessions.remote(peer, 'session.open', { session_id: sessionId, ...cursor }, signal),
    send: (signal = lifetime.signal, id = randomUUID()) => sessions.remote(peer, 'session.prompt', { session_id: sessionId, text: '继续' }, signal, id),
  }
}

test('长消息按序分页，最坏转义字节和分块边界处的代理对均可还原', async t => {
  const text = ('中'.repeat(3799) + '🍵' + '\x01'.repeat(7600) + '\n').repeat(6)
  const { open } = await fixture(t, { initial: snapshot([assistant(text)]) })
  let page = await open()
  const events = []
  assert.equal(page.reset, true)
  assert.ok(page.has_more)
  for (;;) {
    assert.ok(page.events.length > 0)
    assert.ok(Buffer.byteLength(JSON.stringify(page)) < 25 * 1024)
    for (const event of page.events) {
      assert.equal(event.seq, events.length + 1)
      assert.equal(event.type, events.length ? 'message.delta' : 'message')
      assert.equal(event.text.isWellFormed(), true)
      events.push(event)
    }
    assert.equal(page.last_seq, events.length)
    if (!page.has_more) break
    page = await open(resume(page))
    assert.equal(page.reset, false)
  }
  assert.equal(new Set(events.map(event => event.message_id)).size, 1)
  assert.equal(events.map(event => event.text).join(''), text)
  assert.deepEqual((await open(resume(page))).events, [])
})

test('从流式快照到实时增量跨帧拼接代理对，最终正文覆盖同一条消息', async t => {
  const attemptId = randomUUID()
  const activeAttempt = { attemptId, stream: [
    { type: 'reasoning-chunks', texts: ['私有推理'] },
    { type: 'text-chunks', texts: ['开始', '\ud83c'] },
  ] }
  const { open, emit } = await fixture(t, { initial: { ...snapshot(), assistantStream: { activeAttempt } } })
  const first = await open()
  await emit(chunk(attemptId, '\udf75继续\ud83d'))
  await emit(chunk(attemptId, '\ude80'))
  const next = await open(resume(first))
  const deltas = [...first.events, ...next.events]
  assert.equal(deltas.map(event => event.text).join(''), '开始🍵继续🚀')
  assert.ok(deltas.every(event => event.message_id === attemptId && event.text.isWellFormed()))
  assert.equal(first.running, true)
  await emit(assistant('开始🍵继续🚀'))
  const final = await open(resume(next))
  assert.equal(final.events[0].type, 'message')
  assert.equal(final.events[0].message_id, attemptId)
})

test('增量事件不拼接不同模型尝试的半个代理对，也不透出推理和工具参数', async t => {
  const { open, emit } = await fixture(t)
  const first = await open()
  await emit(chunk('a', '回答\ud83c'))
  await emit({ type: 'assistant-stream', frame: { type: 'end', attemptId: 'a', outcome: { kind: 'abandoned' } } })
  await emit({ type: 'assistant-stream', frame: { type: 'chunk', attemptId: 'b', chunk: { type: 'reasoning-delta', text: '私有推理' } } })
  await emit(chunk('b', '\udf75另一轮'))
  await emit(record('assistant/message', { message: { content: [{ type: 'tool-call', name: '读取', args: '私有参数' }] } }))
  const { events } = await open(resume(first))
  assert.doesNotMatch(JSON.stringify(events), /私有|🍵/u)
  assert.equal(events.at(-1).type, 'tool.call')
  assert.ok(events.every(event => event.text.isWellFormed()))
})

for (const [reason, text] of [
  [{ kind: 'error', error: { code: 'UNKNOWN', message: '私有错误正文', status: 503, requestId: '私有请求编号' } },
    '本轮执行失败，请在原设备查看详情'],
  [{ kind: 'aborted', reason: { kind: 'hook', reason: '私有取消原因' } }, '本轮已取消'],
  [{ kind: 'blocked' }, '原设备已拦截本轮操作'],
]) {
  test(`轮次结束 ${reason.kind} 在历史快照和实时增量中只投影脱敏状态`, async t => {
    const start = turn => record('turn/start', { turn })
    const end = turn => record('turn/end', { turn, reason })
    const { open, emit } = await fixture(t, { initial: snapshot([start(1), end(1)]) })
    const history = await open()
    assert.equal(history.running, false)
    assert.deepEqual(history.events, [{ type: 'turn.start', seq: 1 }, { type: 'turn.end', text, seq: 2 }])
    await emit(start(2))
    const running = await open(resume(history))
    assert.equal(running.running, true)
    await emit(end(2))
    const finished = await open(resume(running))
    assert.equal(finished.running, false)
    assert.deepEqual(finished.events, [{ type: 'turn.end', text, seq: 4 }])
    assert.doesNotMatch(JSON.stringify([history, finished]), /私有|UNKNOWN/u)
    assert.deepEqual((await open(resume(finished))).events, [])
  })
}

test('审批投影仅传状态，缺少被动状态时保留宿主事件，并忽略过期查询', async t => {
  let sample = {}
  const { open, emit } = await fixture(t, { state: () => sample })
  const first = await open()
  await emit(record('approval/asked', { id: 'one', reason: '私有参数', displayReason: '私有脚本' }))
  const asked = await open(resume(first))
  assert.deepEqual(asked.events.map(event => event.approval_state), ['pending'])
  assert.doesNotMatch(JSON.stringify(asked), /私有/u)
  const late = Promise.withResolvers()
  sample = late.promise
  const stale = open(resume(asked))
  await nextTask()
  await emit(record('approval/decided', { id: 'one', outcome: 'allowed-once' }))
  late.resolve({ pendingInput: ['approval'] })
  const decided = await stale
  assert.deepEqual(decided.events.map(event => event.approval_state), ['resolved'])
  assert.match(decided.events[0].text, /同意/u)
  sample = { pendingInput: ['approval'] }
  const waiting = await open(resume(decided))
  assert.deepEqual(waiting.events.map(event => event.approval_state), ['pending'])
  assert.deepEqual((await open(resume(waiting))).events, [])
  sample = { pendingInput: ['question'] }
  assert.deepEqual((await open(resume(waiting))).events.map(event => event.approval_state), ['resolved'])
})

test('游标过期或越界必须重同步，重开从仍保留的第一条事件开始', async t => {
  const { open } = await fixture(t, { initial: snapshot(Array.from({ length: 530 }, () => assistant('消息'))) })
  const page = await open()
  assert.ok(page.events[0].seq > 1)
  const baseline = page.events[0].seq - 1
  for (const last_seq of [-1, NaN, null, '1', 2.5, baseline - 1, 531]) {
    await assert.rejects(open({ stream_id: page.stream_id, last_seq }), { code: 'RESYNC_REQUIRED' })
  }
  await assert.rejects(open({ stream_id: randomUUID(), last_seq: baseline }), { code: 'RESYNC_REQUIRED' })
  assert.deepEqual((await open({ stream_id: page.stream_id, last_seq: baseline })).events, page.events)
})

for (const withEvents of [true, false]) {
  test(`撤销及断网后，工具限制持续到对应轮次结束（${withEvents ? '宿主事件' : '订阅回退'}）`, async t => {
    const admitted = Promise.withResolvers()
    const host = await fixture(t, { withEvents, prompt: (_request, signal) => {
      signal.addEventListener('abort', () => admitted.reject(signal.reason), { once: true })
      return admitted.promise
    } })
    const network = new AbortController()
    const sending = host.send(network.signal)
    await nextTask()
    assert.equal(host.blocked(), true)
    assert.equal(host.blocked('session-other'), false)
    network.abort()
    host.revoke()
    admitted.resolve({ accepted: true })
    await sending.catch(() => {})
    await assert.rejects(host.open(), { code: 'SESSION_DENIED' })
    await host.emit(record('turn/end', { turn: 3 }))
    assert.equal(host.blocked(), true)
    await host.emit(record('turn/start', { turn: 4 }))
    await host.emit(record('user/message', { source: { kind: 'user', rpcId: host.admitted[0].requestId } }))
    await host.emit(record('turn/end', { turn: 3 }))
    assert.equal(host.blocked(), true)
    await host.emit(record('turn/end', { turn: 4 }))
    assert.equal(host.blocked(), false)
    assert.equal(host.subscriptions[0].aborted, true)
  })
}

test('明确拒绝入队会立即释放工具限制，未匹配的本机轮次不能释放接力限制', async t => {
  let accepted = false
  const host = await fixture(t, { prompt: () => ({ accepted }) })
  await assert.rejects(host.send(), { code: 'PROMPT_REJECTED' })
  assert.equal(host.blocked(), false)
  accepted = true
  await host.send()
  await host.emit(record('turn/start', { turn: 1 }))
  await host.emit(record('user/message', { source: { kind: 'user', rpcId: randomUUID() } }))
  await host.emit(record('turn/end', { turn: 1 }))
  assert.equal(host.blocked(), true)
  await assert.rejects(host.send(), { code: 'SESSION_BUSY' })
})

test('旧会话释放后从队列、领取通知或用户消息恢复接力限制，工具限制仅跟随所属轮次', async t => {
  const host = await fixture(t)
  await host.send()
  const message = queued(host.admitted[0].requestId)
  host.notify('session/disposed', agent.session)
  assert.equal(host.blocked(), false)
  host.notify('agent/created', { agent: { ...agent, inbox: { nextTurn: [message], nextStep: [] } } })
  assert.equal(host.blocked(), true)
  host.notify('session/disposed', agent.session)
  host.notify('agent/inbox/claimed', { agent, message: queued(randomUUID()), turn: 3 })
  assert.equal(host.blocked(), false)
  host.notify('agent/inbox/claimed', { agent, message, turn: 4 })
  assert.equal(host.blocked(), true)
  await host.emit(record('turn/end', { turn: 3 }))
  assert.equal(host.blocked(), true)
  await host.emit(record('turn/end', { turn: 4, reason: { kind: 'blocked' } }))
  assert.equal(host.blocked(), false)
  await host.emit(record('user/message', message))
  assert.equal(host.blocked(), true)
  await host.emit(record('turn/end', { turn: 5 }))
  assert.equal(host.blocked(), false)
})

test('编辑和转即时输入保留限制，移除另一条排队消息不影响已领取的接力', async t => {
  const host = await fixture(t)
  await host.send()
  const message = queued(host.admitted[0].requestId)
  const pending = queued('companion-' + randomUUID())
  const notify = (name, item) => host.notify('agent/inbox/' + name, { agent, message: item, turn: 2 })
  notify('discarded', message)
  notify('inserted', { ...message, content: [] })
  await nextTask()
  assert.equal(host.blocked(), true)
  notify('discarded', message)
  notify('inserted', message)
  notify('claimed', message)
  notify('inserted', pending)
  notify('discarded', pending)
  await nextTask()
  assert.equal(host.blocked(), true)
  await host.emit(record('turn/end', { turn: 2, reason: { kind: 'blocked' } }))
  assert.equal(host.blocked(), false)
  await host.send()
  notify('discarded', queued(host.admitted[1].requestId))
  await nextTask()
  assert.equal(host.blocked(), false)
  assert.deepEqual(await host.send(), { accepted: true })
})

for (const withEvents of [true, false]) {
  test(`已结束的接力重发只收到确认，允许继续发送（${withEvents ? '宿主事件' : '订阅回退'}）`, async t => {
    const host = await fixture(t, { withEvents })
    const id = randomUUID()
    await host.send(undefined, id)
    await host.emit(record('turn/start', { turn: 1 }))
    await host.emit(record('user/message', queued(host.admitted[0].requestId)))
    await host.emit(record('turn/end', { turn: 1 }))
    assert.deepEqual(await host.send(undefined, id), { accepted: true })
    assert.equal(host.blocked(), false)
    await host.send()
    assert.equal(host.blocked(), true)
  })
}

test('订阅回退按队列位置识别取消、替换与领取，首步被拦截也能结束', async t => {
  const host = await fixture(t, { withEvents: false })
  await host.send()
  const message = queued(host.admitted[0].requestId)
  const splice = (start, inserted, removedCount = 0, outcome) => host.emit(record('agent/inbox/spliced', {
    target: 'next-turn', start, inserted, removedCount, outcome,
  }))
  await splice(0, [queued(randomUUID()), message])
  await splice(0, [], 1, 'canceled')
  await splice(0, [message], 1, 'canceled')
  await nextTask()
  assert.equal(host.blocked(), true)
  await host.emit(record('turn/start', { turn: 2 }))
  await splice(0, [], 1)
  await host.emit(record('turn/end', { turn: 2, reason: { kind: 'blocked' } }))
  assert.equal(host.blocked(), false)
  await host.send()
  await splice(0, [queued(host.admitted[1].requestId)])
  host.revoke()
  await splice(0, [], 1, 'canceled')
  await nextTask()
  assert.equal(host.blocked(), false)
  assert.equal(host.subscriptions[0].aborted, true)
})

test('历史截断后从队列投影恢复待处理输入，过期的取消和旧轮次不能提前解除限制', async t => {
  const message = queued('companion-' + randomUUID())
  const initial = { ...snapshot(), cursor: 80, projections: { values: { inbox: {
    'next-step': [message], 'next-turn': [],
  } } } }
  const host = await fixture(t, { withEvents: false, initial })
  const emit = (seq, type, data) => host.emit({ type: 'event', event: { seq, type, data } })
  const remove = { target: 'next-step', start: 0, removedCount: 1, inserted: [] }
  assert.deepEqual((await host.open()).events, [])
  assert.equal(host.blocked(), true)
  await emit(79, 'agent/inbox/spliced', { ...remove, outcome: 'canceled' })
  await nextTask()
  assert.equal(host.blocked(), true)
  await emit(81, 'turn/start', { turn: 8 })
  await emit(82, 'agent/inbox/spliced', remove)
  await emit(83, 'turn/end', { turn: 7 })
  assert.equal(host.blocked(), true)
  await emit(84, 'turn/end', { turn: 8, reason: { kind: 'blocked' } })
  assert.equal(host.blocked(), false)
})

test('另一台设备维持同一订阅时，撤销再授权仍阻止旧列表、历史、续发及迟到的提交回执', async t => {
  const row = { items: [{ sessionId }] }
  let list = row
  let state = {}
  const receipt = Promise.withResolvers()
  const host = await fixture(t, { list: () => list, state: () => state, prompt: () => receipt.promise })
  await host.share('dev_' + randomUUID())
  const first = await host.open()
  const rotate = async () => {
    await nextTask()
    host.revoke()
    list = row
    state = {}
    await host.share()
  }
  const paused = Promise.withResolvers()
  list = paused.promise
  state = paused.promise
  const pendingList = host.list()
  const pendingOpen = host.open()
  const pendingPrompt = host.send()
  await rotate()
  paused.resolve(row)
  assert.deepEqual(await pendingList, { sessions: [] })
  await assert.rejects(pendingOpen, { code: 'SESSION_DENIED' })
  await assert.rejects(pendingPrompt, { code: 'SESSION_DENIED' })
  assert.equal(host.admitted.length, 0)
  const accepted = host.send()
  await rotate()
  assert.equal(host.admitted.length, 1)
  receipt.resolve({ accepted: true })
  await assert.rejects(accepted, { code: 'SESSION_DENIED' })
  assert.equal(host.blocked(), true)
  assert.equal((await host.open()).stream_id, first.stream_id)
  assert.equal((await host.list()).sessions.length, 1)
})

test('首帧前退出、抛错和错误会话快照分别关闭旧订阅，重试能建立新订阅', async t => {
  const { open, subscriptions } = await fixture(t, { async *follow(signal, round) {
    if (round === 1) return
    if (round === 2) throw new Error('宿主错误含私有参数')
    if (round === 3) return yield { ...snapshot(), header: { id: 'session-other' } }
    yield snapshot([assistant('重试成功')])
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  } })
  await assert.rejects(open(), { code: 'SESSION_UNAVAILABLE' })
  await assert.rejects(open(), { code: 'SESSION_UNAVAILABLE' })
  await assert.rejects(open(), { code: 'SESSION_INVALID' })
  assert.equal((await open()).events[0].text, '重试成功')
  assert.equal(subscriptions.length, 4)
  assert.ok(subscriptions.slice(0, 3).every(signal => signal.aborted))
})

test('首帧超时立即回收订阅，迟到的旧快照和退出回调不能覆盖重试结果', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const blocked = Promise.withResolvers()
  t.after(blocked.resolve)
  const { open, subscriptions } = await fixture(t, { async *follow(signal, round) {
    if (round === 1) {
      await blocked.promise
      yield snapshot([assistant('过期消息')])
      return
    }
    yield snapshot([assistant('新的订阅')])
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  } })
  const first = open()
  await nextTask()
  t.mock.timers.tick(8001)
  assert.equal(subscriptions[0].aborted, true)
  await assert.rejects(first, { code: 'SESSION_UNAVAILABLE' })
  const fresh = await open()
  assert.equal(fresh.events[0].text, '新的订阅')
  blocked.resolve()
  await nextTask()
  assert.deepEqual((await open(resume(fresh))).events, [])
  assert.equal(subscriptions.length, 2)
})

test('并发等待共用首帧，最后一位调用方取消时才中止挂起的订阅', async t => {
  const { open, subscriptions } = await fixture(t, { async *follow(signal, round) {
    if (round > 1) yield snapshot()
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  } })
  const left = new AbortController()
  const right = new AbortController()
  const one = open({}, left.signal)
  const two = open({}, right.signal)
  await nextTask()
  assert.equal(subscriptions.length, 1)
  left.abort()
  await assert.rejects(one, { name: 'AbortError' })
  assert.equal(subscriptions[0].aborted, false)
  right.abort()
  await assert.rejects(two, { name: 'AbortError' })
  assert.equal(subscriptions[0].aborted, true)
  assert.equal((await open()).reset, true)
  assert.equal(subscriptions.length, 2)
})

test('会话订阅异常退出后拒绝迟到的状态结果，旧游标请求重同步', async t => {
  const interrupt = Promise.withResolvers()
  const pending = Promise.withResolvers()
  let sample = {}
  const { open } = await fixture(t, { state: () => sample, async *follow(signal, round) {
    yield snapshot([assistant('消息')])
    if (round === 1) {
      await interrupt.promise
      throw new Error('模拟断开')
    }
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  } })
  const page = await open()
  sample = pending.promise
  const stale = open(resume(page))
  await nextTask()
  interrupt.resolve()
  await nextTask()
  pending.resolve({ pendingInput: ['approval'] })
  await assert.rejects(stale, { code: 'RESYNC_REQUIRED' })
  sample = {}
  await assert.rejects(open(resume(page)), { code: 'RESYNC_REQUIRED' })
  const current = await open()
  assert.notEqual(current.stream_id, page.stream_id)
  assert.deepEqual(current.events, page.events)
})

test('订阅回退在接力中断后从宿主快照识别原轮次结束，撤销后继续收尾', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const disconnect = Promise.withResolvers()
  let rpcId
  const host = await fixture(t, { withEvents: false, async *follow(signal, round) {
    if (round === 1) {
      yield snapshot()
      await disconnect.promise
      throw new Error('模拟订阅异常')
    }
    yield snapshot([
      record('turn/start', { turn: 1 }), record('user/message', { source: { kind: 'user', rpcId } }),
      record('turn/end', { turn: 1 }),
    ])
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  } })
  await host.send()
  rpcId = host.admitted[0].requestId
  host.revoke()
  disconnect.resolve()
  await nextTask()
  assert.equal(host.blocked(), true)
  t.mock.timers.tick(2000)
  await nextTask()
  assert.equal(host.blocked(), false)
  assert.equal(host.subscriptions.length, 2)
  assert.ok(host.subscriptions.every(signal => signal.aborted))
})
