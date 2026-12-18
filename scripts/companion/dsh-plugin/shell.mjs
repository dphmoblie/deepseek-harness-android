import { randomUUID } from 'node:crypto'
import { assert, CompanionError, requestId, sha256 } from './rpc.mjs'

const MAX_SCRIPT_BYTES = 16 * 1024
const MAX_OUTPUT_BYTES = 12 * 1024
const REQUEST_LIFETIME = 120_000
const RECEIPT_LIFETIME = 5 * 60_000
const EXECUTION_TIMEOUT = 4 * 60_000
const MAX_JOBS = 64
const MAX_GRANTS = 128
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u
const SESSION_ID = /^session-[A-Za-z0-9._-]{1,190}$/u
const SUBMIT_FIELDS = new Set(['session_id', 'grant_id', 'job_id', 'script', 'justification', 'issued_at'])

export function validateShellScript(script) {
  assert(typeof script === 'string' && script.trim() && script === script.toWellFormed() &&
    !/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Bidi_Control}]/u.test(script) && Buffer.byteLength(script) <= MAX_SCRIPT_BYTES,
  'SHELL_INVALID', '请输入 16 KiB 以内的有效命令')
}

function validatedInput(params) {
  const script = typeof params.script === 'string' ? params.script.replace(/\r\n/gu, '\n') : ''
  validateShellScript(script)
  const justification = params.justification ?? ''
  assert(typeof justification === 'string' && justification === justification.toWellFormed() &&
    !/[\p{Cc}\p{Cf}]/u.test(justification) && Buffer.byteLength(justification) <= 512,
  'SHELL_INVALID', '操作说明须为 512 字节以内的单行文本')
  assert(Number.isSafeInteger(params.issued_at) && Math.abs(Date.now() - params.issued_at) < REQUEST_LIFETIME,
    'SHELL_REQUEST_EXPIRED', '命令请求已过期，请核对两端系统时间后重新提交')
  return { script, justification: justification.trim() }
}

function safeResult(result) {
  assert(Number.isSafeInteger(result?.exit_code) && result.exit_code >= 0 && result.exit_code <= 0xffffffff &&
    typeof result.text === 'string', 'SHELL_RESULT_INVALID', '命令执行器返回了无效结果')
  const plain = result.text.toWellFormed().replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Bidi_Control}]/gu, '')
    .replace(/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*/gu, '$1\n[已隐藏]')
    .replace(/(\bBearer\s+)[^\s"']+/giu, '$1[已隐藏]')
    .replace(/((?:\b|_)(?:API[_-]?KEY|PASSWORD|(?:ACCESS[_-]?|REFRESH[_-]?)?TOKEN|SECRET(?:[_-]?KEY)?|AUTHORIZATION)["']?[ \t]*[:=][ \t]*)[^\r\n]+/giu, '$1[已隐藏]')
  const bytes = Buffer.from(plain)
  // 截断点若落在多字节字符中间，退回到该字符的起始字节。
  let end = Math.min(bytes.length, MAX_OUTPUT_BYTES)
  while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--
  return {
    exit_code: result.exit_code,
    text: bytes.toString('utf8', 0, end),
    truncated: result.truncated === true || bytes.length > MAX_OUTPUT_BYTES,
  }
}

export function shellInput(method, params) {
  const { session_id: session, job_id: job, grant_id: grant } = params
  assert(typeof session === 'string' && SESSION_ID.test(session), 'SHELL_INVALID', '请选择有效的会话')
  const allowed = method === 'shell.submit' ? SUBMIT_FIELDS
    : method === 'shell.info' ? new Set(['session_id']) : new Set(['session_id', 'job_id'])
  assert(Object.keys(params).every(key => allowed.has(key)), 'SHELL_INVALID', '命令请求包含无效字段')
  if (method !== 'shell.info') {
    assert(typeof job === 'string' && requestId.test(job), 'SHELL_INVALID', '命令任务标识无效')
  }
  if (method === 'shell.submit') {
    assert(typeof grant === 'string' && requestId.test(grant), 'SHELL_INVALID', '命令权限标识无效')
    return { ...params, ...validatedInput(params) }
  }
  return params
}

export function createCompanionShell({ executeShell, sessions, signal }) {
  const grants = new Map()
  const jobs = new Map()
  const grantKey = (peer, session) => JSON.stringify([peer, session])
  const enabled = typeof executeShell === 'function'
  const receipt = job => ({ job_id: job.id, state: job.state, ...job.outcome })

  signal.addEventListener('abort', () => {
    grants.clear()
    for (const job of jobs.values()) clearTimeout(job.expiryTimer)
    jobs.clear()
  }, { once: true })

  function collect() {
    const now = Date.now()
    for (const [id, job] of jobs) {
      if (job.expires > now) continue
      clearTimeout(job.expiryTimer)
      jobs.delete(id)
    }
  }

  function revoke(peer, session) {
    grants.delete(grantKey(peer, session))
    for (const job of jobs.values()) {
      if (job.peer !== peer || job.session !== session) continue
      job.outcome = undefined
      job.controller.abort()
    }
  }

  function info(peer, session) {
    const grant = grants.get(grantKey(peer, session))
    if (!grant || !sessions.approved(peer, session)) return { enabled: false }
    collect()
    let latestJobId
    for (const job of jobs.values()) {
      if (job.peer === peer && job.session === session && job.grant === grant) latestJobId = job.id
    }
    return { enabled: true, grant_id: grant.id, ...(latestJobId && { latest_job_id: latestJobId }) }
  }

  function settle(job, state, outcome) {
    if (jobs.get(job.id) !== job) return
    job.state = state
    job.expires = Date.now() + RECEIPT_LIFETIME
    job.outcome = grants.get(grantKey(job.peer, job.session)) === job.grant ? outcome : undefined
    // 即使对端不再轮询，到期也要移除可能带有敏感文本的回执。
    job.expiryTimer = setTimeout(() => jobs.delete(job.id), RECEIPT_LIFETIME)
    job.expiryTimer.unref()
  }

  function submit(peer, session, grant, params) {
    const { script, justification } = params
    const fingerprint = sha256(JSON.stringify([grant.id, session, script, justification]))
    const existing = jobs.get(params.job_id)
    if (existing) {
      assert(existing.peer === peer && existing.fingerprint === fingerprint,
        'SHELL_REQUEST_CONFLICT', '此任务标识已用于其他命令')
      return receipt(existing)
    }
    assert(jobs.size < MAX_JOBS, 'SHELL_BUSY', '协同命令任务已达上限，请稍后重试')
    assert(![...jobs.values()].some(job => !Number.isFinite(job.expires)), 'SHELL_BUSY', '此设备正在执行另一条协同命令')
    const controller = new AbortController()
    const timeout = AbortSignal.timeout(EXECUTION_TIMEOUT)
    const operation = AbortSignal.any([signal, controller.signal, timeout])
    const job = { id: params.job_id, peer, session, grant, fingerprint, controller, state: 'running', expires: Infinity }
    jobs.set(job.id, job)
    void (async () => {
      try {
        const row = await sessions.lookup(session, operation)
        operation.throwIfAborted()
        assert(row.cwd === grant.cwd && grants.get(grantKey(peer, session)) === grant && sessions.approved(peer, session),
          'SHELL_DENIED', '会话工作目录或命令权限已变化')
        const result = await executeShell({ script, justification, cwd: grant.cwd, sessionId: session, requestId: job.id, peerId: peer }, operation)
        operation.throwIfAborted()
        settle(job, 'succeeded', { result: safeResult(result) })
      } catch (error) {
        const code = error instanceof CompanionError && typeof error.code === 'string' && ERROR_CODE.test(error.code)
          ? error.code : 'SHELL_EXECUTION_FAILED'
        if (code === 'SHELL_CLEANUP_UNCONFIRMED' || code === 'SHELL_AUDIT_UNAVAILABLE') settle(job, 'failed', { error_code: code })
        else if (signal.aborted || controller.signal.aborted) settle(job, 'cancelled')
        else settle(job, 'failed', { error_code: timeout.aborted ? 'SHELL_TIMEOUT' : code })
      }
    })()
    return receipt(job)
  }

  return {
    localStatus(peer, session) {
      const shared = sessions.approved(peer, session)
      return { available: enabled, enabled: shared && grants.has(grantKey(peer, session)), session_shared: shared }
    },
    grant(peer, row) {
      signal.throwIfAborted()
      assert(enabled, 'SHELL_UNAVAILABLE', '此设备没有可用的协同命令执行器')
      const session = row.sessionId
      const key = grantKey(peer, session)
      assert(typeof row.cwd === 'string' && row.cwd && sessions.approved(peer, session), 'SHELL_DENIED', '请先共享该会话')
      assert(grants.has(key) || grants.size < MAX_GRANTS, 'SHELL_BUSY', '协同命令授权数量已达上限')
      const current = grants.get(key)
      if (current?.cwd !== row.cwd) {
        revoke(peer, session)
        grants.set(key, { id: randomUUID(), cwd: row.cwd })
      }
      return this.localStatus(peer, session)
    },
    revoke,
    revokePeer(peer) {
      for (const key of grants.keys()) {
        const [owner, session] = JSON.parse(key)
        if (owner === peer) revoke(peer, session)
      }
    },
    remote(peer, method, params) {
      const session = params.session_id
      if (method === 'shell.info') return info(peer, shellInput(method, params).session_id)
      const grant = grants.get(grantKey(peer, session))
      assert(grant && sessions.approved(peer, session), 'SHELL_DENIED', '原设备尚未允许此会话执行命令')
      const input = shellInput(method, params)
      collect()
      if (method === 'shell.submit') {
        assert(grant.id === params.grant_id, 'SHELL_DENIED', '原设备的命令权限已变化，请刷新')
        return submit(peer, session, grant, input)
      }
      const job = jobs.get(params.job_id)
      assert(job?.peer === peer && job.session === session && job.grant === grant, 'SHELL_JOB_UNKNOWN', '原设备没有该命令回执')
      if (method === 'shell.cancel' && job.state === 'running') {
        job.state = 'cancelling'
        job.controller.abort()
      }
      return receipt(job)
    },
  }
}
