import { randomUUID } from 'node:crypto'
import { assert, CompanionError, requestId, sha256 } from './rpc.mjs'

const SESSION_ID = /^session-[A-Za-z0-9._-]{1,190}$/u
const COMPANION_REQUEST = /^companion-[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u
const STREAM_LIMIT = 512
const SNAPSHOT_LIMIT = 256
const BYTE_LIMIT = 24 * 1024
const MAX_SUBSCRIPTIONS = 24
const OPEN_TIMEOUT = 8000
const textOf = (value, limit) => typeof value === 'string' ? value.slice(0, limit).toWellFormed().replace(/\u0000/gu, '') : ''

function textBlocks(value) {
  return Array.isArray(value) ? value.filter(block => block?.type === 'text').map(block => textOf(block.text)).join('\n') : ''
}

function normalized(record) {
  const event = record?.event ?? record
  const data = event?.data
  switch (event?.type) {
    case 'user/message':
    case 'assistant/message': {
      if (event.surfaceOp && event.surfaceOp !== 'append') return null
      const source = data?.message?.source ?? data?.source
      if (event.type === 'user/message' && source?.kind && source.kind !== 'user') return null
      const text = textBlocks(data?.message?.content ?? data?.content)
      return text ? { type: 'message', role: event.type === 'user/message' ? 'user' : 'assistant', text } : null
    }
    case 'turn/start': return { type: 'turn.start' }
    case 'turn/end': {
      // 原始错误可能包含路径、请求头或模型返回正文。对端仅显示归类后的状态。
      const reason = data?.reason?.kind
      if (reason === 'error') return { type: 'turn.end', text: '本轮执行失败，请在原设备查看详情' }
      if (reason === 'aborted') return { type: 'turn.end', text: '本轮已取消' }
      if (reason === 'blocked') return { type: 'turn.end', text: '原设备已拦截本轮操作' }
      return { type: 'turn.end' }
    }
    case 'tool/call': return { type: 'tool.call', text: textOf(data?.name, 100) || '工具已调用' }
    case 'tool/result': return { type: 'tool.result', text: data?.message?.isError ? '工具调用失败或被拒绝' : '工具已结束' }
    case 'approval/asked': return { type: 'approval', approval_state: 'pending', text: '会话正在等待原设备审批' }
    case 'approval/decided': return { type: 'approval', approval_state: 'resolved',
      text: data?.outcome === 'allowed-once' ? '原设备已同意本次操作' : '原设备未批准本次操作' }
    default: return null
  }
}

function visibleDelta(frame) {
  if (frame?.type !== 'chunk') return ''
  const chunk = frame.chunk
  if (chunk?.type !== 'text_delta' && chunk?.type !== 'text-delta') return ''
  const text = chunk.delta?.text ?? chunk.textDelta ?? chunk.delta ?? chunk.text
  return typeof text === 'string' ? text : ''
}

function companionRequest(message) {
  const source = message?.source
  if (source?.kind && source.kind !== 'user') return
  if (typeof source?.rpcId === 'string' && COMPANION_REQUEST.test(source.rpcId)) return source.rpcId
}

// 宿主可在恢复会话时同时领取旧消息和新输入。每条接力单独跟踪，直到它被丢弃或其所属轮次结束。
export function installPromptGuard(ctx, lifetime, onIdle = () => {}) {
  const fenced = new Map()
  const completed = new Set()
  const canPrompt = typeof ctx.tools?.guard === 'function'
  const disposeGuard = canPrompt ? ctx.tools.guard(exec => fenced.has(exec.agent?.session?.id)
    ? '此接力轮次仅执行对话。文件操作请使用已授权的协同工作区。' : undefined) : undefined

  function track(id, rpcId, fence) {
    if (!rpcId || lifetime.aborted) return
    if (!fenced.has(id)) fenced.set(id, new Map())
    fenced.get(id).set(rpcId, fence)
  }

  function remove(id, rpcId, fence) {
    const session = fenced.get(id)
    if (!fence || session?.get(rpcId) !== fence) return
    if (!ctx.on && (fence.entered || fence.canceled)) {
      completed.add(id + ':' + rpcId)
      if (completed.size > STREAM_LIMIT) completed.delete(completed.values().next().value)
    }
    session.delete(rpcId)
    if (!session.size) {
      fenced.delete(id)
      onIdle(id)
    }
  }

  function discard(id, rpcId) {
    const fence = fenced.get(id)?.get(rpcId)
    if (!fence || fence.entered) return
    // 编辑和改为即时输入均先移除再插入。等同批事件处理完，只释放原来的排队记录。
    fence.canceled = true
    setImmediate(() => remove(id, rpcId, fence))
  }

  function restore(id, inbox, seq) {
    for (const target of ['next-turn', 'next-step']) {
      const queue = inbox?.[target]
      if (!Array.isArray(queue)) continue
      for (const [index, message] of queue.entries()) {
        track(id, companionRequest(message), { target, index, seq })
      }
    }
  }

  function claim(id, rpcId, turn, seq) {
    const fence = fenced.get(id)?.get(rpcId)
    if (Number.isSafeInteger(fence?.seq) && seq <= fence.seq) return
    track(id, rpcId, { entered: true, turn: turn ?? fence?.turn, seq: seq ?? fence?.seq })
  }

  // 只有订阅时，宿主只提供队列变动记录。跟踪接力所在的位置，避免把移除本机输入误判为取消接力。
  function splice(id, { target, start, removedCount = 0, inserted, outcome }, seq) {
    if (target !== 'next-turn' && target !== 'next-step') return
    if (!Array.isArray(inserted) || !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(removedCount) || removedCount < 0) return
    for (const [rpcId, fence] of fenced.get(id) ?? []) {
      if (fence.canceled || fence.target !== target || fence.index < start || seq <= fence.seq) continue
      if (fence.index >= start + removedCount) {
        fence.index += inserted.length - removedCount
        fence.seq = seq
      } else if (outcome === 'canceled') discard(id, rpcId)
      else claim(id, rpcId, fence.turn, seq)
    }
    for (const [offset, message] of inserted.entries()) {
      const rpcId = companionRequest(message)
      if (!rpcId || seq <= fenced.get(id)?.get(rpcId)?.seq) continue
      track(id, rpcId, { target, index: start + offset, seq })
    }
  }

  function observe(id, event) {
    const turn = event?.data?.turn
    if (!ctx.on && event?.type === 'agent/inbox/spliced') return splice(id, event.data, event.seq)
    if (event?.type === 'user/message' && (!event.surfaceOp || event.surfaceOp === 'append')) {
      const rpcId = companionRequest(event.data?.message ?? event.data)
      if (rpcId) claim(id, rpcId, turn, event.seq)
      return
    }
    if (event?.type !== 'turn/start' && event?.type !== 'turn/end') return
    for (const [rpcId, fence] of fenced.get(id) ?? []) {
      if (Number.isSafeInteger(fence.seq) && event.seq <= fence.seq) continue
      if (!fence.entered && event.type === 'turn/start') fence.turn = turn
      if (!fence.entered || event.type !== 'turn/end' || (fence.turn !== undefined && turn !== fence.turn)) continue
      remove(id, rpcId, fence)
    }
  }

  const on = (name, handler) => ctx.on?.(name, handler, { global: true })
  const listeners = [
    on('session/event', (session, event) => observe(session.id, event)),
    on('session/disposed', session => fenced.delete(session.id)),
    on('agent/created', ({ agent }) => restore(agent.session.id, {
      'next-turn': agent.inbox?.nextTurn, 'next-step': agent.inbox?.nextStep,
    })),
    on('agent/inbox/inserted', ({ agent, message }) => track(agent.session.id, companionRequest(message), {})),
    on('agent/inbox/discarded', ({ agent, message }) => discard(agent.session.id, companionRequest(message))),
    on('agent/inbox/claimed', ({ agent, message, turn }) => claim(agent.session.id, companionRequest(message), turn)),
  ]
  lifetime.addEventListener('abort', () => {
    for (const unsubscribe of listeners) unsubscribe?.()
    disposeGuard?.()
    fenced.clear()
    completed.clear()
  }, { once: true })

  async function prompt(id, rpcId, text, signal) {
    signal.throwIfAborted()
    lifetime.throwIfAborted()
    assert(canPrompt, 'METHOD_UNAVAILABLE', '当前 DSH 版本仅支持查看远程会话')
    assert(typeof text === 'string' && text.trim() && !text.trimStart().startsWith('/') && text === text.toWellFormed() &&
      !text.includes('\0') && Buffer.byteLength(text) <= 16 * 1024, 'PROMPT_INVALID', '请输入 16 KiB 以内的普通对话文本')
    assert(!fenced.has(id), 'SESSION_BUSY', '原会话正在接收消息')
    const fence = {}
    track(id, rpcId, fence)
    try {
      // 提交开始后，网络中断无法证明宿主未入队。仅随本机插件结束取消提交。
      const result = await ctx.sessionController.prompt({ sessionId: id, requestId: rpcId, mode: 'queue',
        content: [{ type: 'text', text }] }, lifetime)
      assert(result?.accepted === true, 'PROMPT_REJECTED', '原会话未接收消息')
      // 两版宿主均在确认前同步通知入队。重复请求只返回已接收，不能让临时占位永久阻塞会话。
      if (ctx.on || completed.has(id + ':' + rpcId)) remove(id, rpcId, fence)
      return { accepted: true }
    } catch (error) {
      remove(id, rpcId, fence)
      throw error
    }
  }
  return { canPrompt, prompt, observe, restore, busy: id => fenced.has(id) }
}

export function installSessions(ctx, lifetime) {
  const grants = new Map()
  const mirrors = new Map()
  const approved = (peer, id) => grants.get(peer)?.has(id) === true
  const guard = installPromptGuard(ctx, lifetime, id => {
    if (mirrors.get(id)?.ready) release(id)
  })
  const { canPrompt } = guard

  function release(id) {
    if ([...grants.values()].some(set => set.has(id))) return
    if (!ctx.on && guard.busy(id)) return
    mirrors.get(id)?.controller.abort(new CompanionError('SESSION_DENIED', '原设备已撤销此会话的授权'))
  }

  // 缺少宿主事件接口时，接力结束只能通过订阅获知。断开后即使已撤销共享也要跟踪本机轮次。
  function recoverGuard(id) {
    if (ctx.on || lifetime.aborted || !guard.busy(id) || mirrors.has(id)) return
    const retry = setTimeout(() => {
      if (lifetime.aborted || !guard.busy(id) || mirrors.has(id)) return
      if (mirrors.size >= MAX_SUBSCRIPTIONS) recoverGuard(id)
      else open(id)
    }, 1000)
    retry.unref()
  }

  function query(id) {
    assert(typeof id === 'string' && SESSION_ID.test(id), 'SESSION_INVALID', '会话标识无效')
    return id
  }

  async function local(signal) {
    const result = await ctx.sessionController.list({}, signal)
    return (result.items ?? []).filter(row => SESSION_ID.test(row.sessionId) && !row.origin && !row.blank)
  }

  function summary(row) {
    const title = row.projections?.title
    return { session_id: row.sessionId, title: textOf(title?.value ?? title ?? row.title, 100) || 'DSH 会话', running: row.running === true }
  }

  function open(id) {
    if (mirrors.has(id)) return mirrors.get(id)
    assert(mirrors.size < MAX_SUBSCRIPTIONS, 'SESSION_BUSY', '同时分享的会话已达上限')
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, lifetime])
    const state = { id: randomUUID(), cursor: 0, events: [], running: false, approval: false,
      opened: Promise.withResolvers(), ready: false, waiters: 0, controller }
    void state.opened.promise.catch(() => {})
    mirrors.set(id, state)
    const unavailable = new CompanionError('SESSION_UNAVAILABLE', '宿主会话订阅已中断，请重新打开会话')
    // 首帧期限属于共享订阅。即使宿主忽略取消，也要同步释放名额，让下次打开可以重试。
    const timer = setTimeout(() => controller.abort(unavailable), OPEN_TIMEOUT)
    timer.unref()
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      state.opened.reject(signal.reason)
      if (mirrors.get(id) === state) mirrors.delete(id)
      recoverGuard(id)
    }, { once: true })
    function append(event) {
      if (!event) return
      if (event.type === 'turn.start') state.running = true
      if (event.type === 'turn.end') state.running = false
      if (event.type === 'approval') state.approval = event.approval_state === 'pending'
      state.events.push({ ...event, seq: ++state.cursor })
      if (state.events.length > STREAM_LIMIT) state.events.shift()
    }
    state.append = append
    // 单个 UTF-16 码元经 JSON 转义后最多占六字节。分块为帧头留出空间，保留完整代理对。
    function appendMessage(message) {
      if (!message?.text || message.text.length <= 3800) return append(message)
      const messageId = message.message_id ?? randomUUID()
      for (let start = 0; start < message.text.length;) {
        let end = Math.min(start + 3800, message.text.length)
        if (end < message.text.length && /[\uD800-\uDBFF]/u.test(message.text[end - 1])) end -= 1
        append({ ...message, message_id: messageId, type: start === 0 ? message.type : 'message.delta',
          text: message.text.slice(start, end) })
        start = end
      }
    }
    let assistantId
    let pendingHigh = ''
    function appendDelta(attemptId, text) {
      if (attemptId !== assistantId) pendingHigh = ''
      assistantId = attemptId
      const combined = pendingHigh + text
      // 模型可在任意 UTF-16 码元处断帧，等到同一次尝试的下一帧再校验尾部代理对。
      pendingHigh = /[\uD800-\uDBFF]$/u.test(combined) ? combined.at(-1) : ''
      const visible = textOf(combined, combined.length - pendingHigh.length)
      if (visible) appendMessage({ type: 'message.delta', role: 'assistant', text: visible, message_id: assistantId })
    }
    function appendRecord(record) {
      const event = record.event ?? record
      const message = normalized(record)
      if (assistantId && message?.role === 'assistant') message.message_id = assistantId
      appendMessage(message)
      if (event.type === 'turn/end' || event.type === 'assistant/message' || event.type === 'assistant/attempt') {
        assistantId = undefined
        pendingHigh = ''
      }
      if (event?.type !== 'assistant/message') return
      for (const tool of event.data?.message?.content ?? []) {
        if (tool?.type === 'tool-call') append({ type: 'tool.call', text: textOf(tool.name, 100) || '工具已调用' })
      }
    }
    void (async () => {
      try {
        for await (const frame of ctx.sessionController.follow({ address: { kind: 'session', sessionId: id }, maxMessages: SNAPSHOT_LIMIT, assistantStream: true }, signal)) {
          if (signal.aborted) break
          assert(state.ready !== (frame.type === 'snapshot'), 'SESSION_INVALID', '宿主会话首帧无效')
          if (frame.type === 'snapshot') {
            assert(frame.header?.id === id, 'SESSION_INVALID', '会话历史与所选会话不匹配')
            for (const record of frame.records ?? []) {
              if (!ctx.on) guard.observe(id, record.event ?? record)
              appendRecord(record)
            }
            // 有限历史窗口可能已截去原入队记录，快照中的完整待处理队列仍可恢复其位置。
            if (!ctx.on) guard.restore(id, frame.projections?.values?.inbox, frame.cursor)
            const attempt = frame.assistantStream?.activeAttempt
            if (attempt) {
              state.running = true
              const prefix = []
              for (const part of attempt.stream ?? []) {
                if (part?.type === 'text-chunks') prefix.push(part.texts.join(''))
                if (part?.type === 'chunk') prefix.push(visibleDelta(part))
              }
              appendDelta(attempt.attemptId, prefix.join(''))
            }
            clearTimeout(timer)
            state.ready = true
            state.opened.resolve()
            release(id)
          } else if (frame.type === 'assistant-stream') {
            const part = frame.frame
            if (part.type === 'end' && part.outcome?.kind === 'abandoned' && part.attemptId === assistantId) {
              assistantId = undefined
              pendingHigh = ''
            }
            const delta = visibleDelta(part)
            if (delta) appendDelta(part.attemptId, delta)
          } else {
            const raw = frame.event
            if (!ctx.on) guard.observe(id, raw)
            appendRecord(frame)
            if (raw?.type === 'turn/end') release(id)
          }
        }
      } catch (error) {
        controller.abort(error instanceof CompanionError ? error : unavailable)
      } finally {
        controller.abort(unavailable)
      }
    })()
    return state
  }

  async function get(id, signal) {
    signal.throwIfAborted()
    lifetime.throwIfAborted()
    const state = open(id)
    if (state.ready) return state
    const waiter = Promise.withResolvers()
    const stop = () => waiter.reject(signal.reason)
    state.waiters++
    signal.addEventListener('abort', stop, { once: true })
    try {
      await Promise.race([state.opened.promise, waiter.promise])
      return state
    } finally {
      signal.removeEventListener('abort', stop)
      state.waiters--
      if (!state.ready && !state.waiters) state.controller.abort()
    }
  }

  return {
    async lookup(id, signal) {
      const row = (await local(signal)).find(candidate => candidate.sessionId === query(id))
      assert(row, 'SESSION_UNAVAILABLE', '所选会话未在本机就绪')
      return row
    },
    async local(signal) { return { sessions: (await local(signal)).slice(0, 100).map(summary) } },
    async share(peer, id, signal, verifyPairing = () => {}) {
      await this.lookup(id, signal)
      signal.throwIfAborted()
      verifyPairing()
      if (!grants.has(peer)) grants.set(peer, new Map())
      if (!approved(peer, id)) grants.get(peer).set(id, Symbol())
      return {}
    },
    approved,
    revoke(peer, id) {
      grants.get(peer)?.delete(id)
      if (grants.get(peer)?.size === 0) grants.delete(peer)
      release(id)
    },
    revokePeer(peer) {
      for (const id of grants.get(peer)?.keys() ?? []) this.revoke(peer, id)
    },
    async remote(peer, method, params, signal, incomingId) {
      if (method === 'session.list') {
        const before = new Map(grants.get(peer))
        const rows = await local(signal)
        signal.throwIfAborted()
        return { sessions: rows.filter(({ sessionId }) => before.has(sessionId) &&
          before.get(sessionId) === grants.get(peer)?.get(sessionId)).map(summary) }
      }
      const id = query(params.session_id)
      const grant = grants.get(peer)?.get(id)
      assert(grant, 'SESSION_DENIED', '原设备未授权此会话')
      const state = await get(id, signal)
      const verifyGrant = () => {
        signal.throwIfAborted()
        assert(grants.get(peer)?.get(id) === grant, 'SESSION_DENIED', '原设备已撤销此会话的授权')
        assert(mirrors.get(id) === state, 'RESYNC_REQUIRED', '会话订阅已更换，请重新打开会话')
      }
      verifyGrant()
      if (method === 'session.open') {
        if (typeof ctx.sessionController.state === 'function') {
          const cursor = state.cursor
          const current = await ctx.sessionController.state({ sessionId: id }, signal)
          verifyGrant()
          // 旧版宿主仅提供事件。查询在途若收到新事件，不让旧状态覆盖审批结果。
          const approval = Array.isArray(current?.pendingInput) ? current.pendingInput.includes('approval') : undefined
          if (state.cursor === cursor && approval !== undefined && approval !== state.approval) {
            state.append({ type: 'approval', approval_state: approval ? 'pending' : 'resolved',
              text: approval ? '会话正在等待原设备审批' : '原设备审批已结束' })
          }
        }
        verifyGrant()
        const last = params.last_seq === undefined ? 0 : params.last_seq
        assert(Number.isSafeInteger(last) && last >= 0, 'RESYNC_REQUIRED', '会话事件游标无效')
        const reset = params.stream_id === undefined && last === 0
        assert(reset || params.stream_id === state.id && last <= state.cursor && last >= (state.events[0]?.seq ?? 1) - 1,
          'RESYNC_REQUIRED', '会话事件游标已失效，请重新打开会话')
        let bytes = 0
        const events = []
        const startingAt = reset ? (state.events[0]?.seq ?? 1) - 1 : last
        for (const event of state.events) {
          if (event.seq <= startingAt) continue
          bytes += Buffer.byteLength(JSON.stringify(event)) + 1
          if (bytes > BYTE_LIMIT) break
          events.push(event)
        }
        const lastSeq = events.at(-1)?.seq ?? startingAt
        return { stream_id: state.id, last_seq: lastSeq, has_more: lastSeq < state.cursor, reset, running: state.running, can_prompt: canPrompt, events }
      }
      assert(method === 'session.prompt' && requestId.test(incomingId), 'METHOD_UNAVAILABLE', '会话操作不可用')
      const row = await this.lookup(id, signal)
      verifyGrant()
      assert(!state.running && !row.running, 'SESSION_BUSY', '原会话正在运行，请稍后发送')
      const rpcId = 'companion-' + sha256(peer + ':' + incomingId)
      const receipt = await guard.prompt(id, rpcId, params.text, signal)
      verifyGrant()
      return receipt
    },
  }
}
