import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SESSION_ERROR_COMMAND,
  classifySessionError,
  extractSessionError,
  installSessionErrorReporter,
  scrubSessionErrorSummary,
} from './runtime-profile/plugins/dsh-mobile-shizuku/lib/session-error-reporter.js'

const PORT = 43120
const TOKEN = 'B'.repeat(43)
const SESSION_ID = 'session-3f7e8122-1c2b-4d4a-9e01-7c65a4b32109'

function fakeCtx() {
  const listeners = []
  return {
    listeners,
    on(name, handler) {
      listeners.push({ name, handler })
      return () => {}
    },
    emit(name, ...args) {
      let ret
      for (const item of listeners) if (item.name === name) ret = item.handler(...args)
      return ret
    },
  }
}

test('scrubSessionErrorSummary 隐藏密钥、Authorization 头、查询参数与本机路径', () => {
  const sample = `sk-${'x'.repeat(16)}`
  const raw = `401 Unauthorized Bearer secret_abc123 key=${sample} /data/user/0/app/foo?token=xyz\nnext`
  const out = scrubSessionErrorSummary(raw)
  assert.ok(!out.includes('secret_abc123'))
  assert.ok(!out.includes(sample))
  assert.ok(!out.includes('/data/user/0/app/foo'))
  assert.ok(!out.includes('token=xyz'))
  assert.ok(!out.includes('\n'))
})

test('classifySessionError 正确映射常见 HTTP 状态与已知 dsh 故障签名', () => {
  assert.equal(classifySessionError({ category: 'llm_error', status: 401, text: 'Unauthorized' }), 'LLM_AUTH_FAILED')
  assert.equal(classifySessionError({ category: 'llm_error', status: 402, text: 'Insufficient balance' }), 'LLM_PAYMENT_REQUIRED')
  assert.equal(classifySessionError({ category: 'llm_error', status: 429, text: 'Too many requests' }), 'LLM_RATE_LIMITED')
  assert.equal(classifySessionError({ category: 'llm_error', status: 400, text: 'maximum context length exceeded' }), 'LLM_CONTEXT_OVERFLOW')
  assert.equal(classifySessionError({ category: 'tool_error', text: 'no sandbox backend is usable' }), 'SANDBOX_UNAVAILABLE')
  assert.equal(classifySessionError({ category: 'tool_error', text: 'binding arguments must be lossless JSON' }), 'TOOL_ARG_UNDEFINED')
  assert.equal(classifySessionError({ category: 'turn_error', text: "Cannot read properties of undefined (reading 'prepare')" }), 'MODULE_IDENTITY_SPLIT')
  assert.equal(classifySessionError({ category: 'llm_error', status: 503, text: '503 Service Unavailable' }), 'LLM_SERVER_ERROR')
})

test('extractSessionError 识别 turn/end 错误、tool 失败与 llm/retry，跳过正常完成和历史中断', () => {
  const session = { id: SESSION_ID }
  assert.equal(extractSessionError(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } }), null)
  assert.equal(extractSessionError(session, { type: 'turn/end', data: { reason: { kind: 'interrupted' } } }), null)
  assert.equal(extractSessionError(session, { type: 'turn/end', data: { reason: { kind: 'forked' } } }), null)

  const turnErr = extractSessionError(session, {
    type: 'turn/end',
    data: { reason: { kind: 'error', message: 'HTTP 402 Insufficient Balance', status: 402 } },
  })
  assert.equal(turnErr.category, 'turn_error')
  assert.equal(turnErr.code, 'LLM_PAYMENT_REQUIRED')
  assert.equal(turnErr.status, 402)

  const toolErr = extractSessionError(session, {
    type: 'tool/result',
    data: { toolName: 'bash', isError: true, error: { message: 'no sandbox backend is usable' } },
  })
  assert.equal(toolErr.category, 'tool_error')
  assert.equal(toolErr.code, 'SANDBOX_UNAVAILABLE')
  assert.equal(toolErr.tool, 'bash')

  const retryErr = extractSessionError(session, {
    type: 'llm/retry',
    data: { status: 429, message: 'Rate limit exceeded' },
  })
  assert.equal(retryErr.category, 'llm_error')
  assert.equal(retryErr.code, 'LLM_RATE_LIMITED')
  assert.equal(retryErr.status, 429)
})

test('installSessionErrorReporter 写脱敏 stderr 行并经设备桥上报 report-session-error', () => {
  const ctx = fakeCtx()
  const stderrLines = []
  const calls = []
  let clock = 10_000

  installSessionErrorReporter(ctx, {
    bridgeConfig: () => ({ numericPort: PORT, token: TOKEN }),
    fetch: (url, init) => {
      calls.push({ url, init })
      return Promise.resolve({ ok: true, status: 200 })
    },
    writeStderr: line => stderrLines.push(line),
    now: () => clock,
  })

  const ret = ctx.emit('session/event', { id: SESSION_ID }, {
    type: 'turn/end',
    data: {
      reason: {
        kind: 'error',
        status: 401,
        message: 'Invalid API key sk-supersecret99999999',
      },
    },
  })
  // 同步 listener 不得返回 Promise。
  assert.equal(ret, undefined)
  assert.equal(stderrLines.length, 1)
  assert.ok(stderrLines[0].includes('[dsh-session-diag]'))
  assert.ok(stderrLines[0].includes('code=LLM_AUTH_FAILED'))
  assert.ok(!stderrLines[0].includes('sk-supersecret99999999'))

  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `http://127.0.0.1:${PORT}/device-command`)
  const body = JSON.parse(calls[0].init.body)
  assert.equal(body.command, SESSION_ERROR_COMMAND)
  const payload = JSON.parse(body.param)
  assert.equal(payload.category, 'turn_error')
  assert.equal(payload.code, 'LLM_AUTH_FAILED')
  assert.equal(payload.status, 401)
  assert.match(payload.session, /^[0-9a-f]{16}$/)
  assert.ok(!payload.summary.includes('sk-supersecret99999999'))

  // 2 秒内相同签名被去重，不刷屏。
  clock += 500
  ctx.emit('session/event', { id: SESSION_ID }, {
    type: 'turn/end',
    data: { reason: { kind: 'error', status: 401, message: 'Invalid API key' } },
  })
  assert.equal(calls.length, 1)
})
