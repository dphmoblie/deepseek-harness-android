import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { Agent, request as httpsRequest } from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { connect as connectTls } from 'node:tls'
import { promisify } from 'node:util'
import { createCompanionServer } from './server.mjs'
import { certificatePin, createLanCertificate, loadGatewayIdentity } from './dsh-plugin/gateway/identity.mjs'
import { CompanionError, createRpcLink } from './dsh-plugin/rpc.mjs'

const execute = promisify(execFile)
const plugin = fileURLToPath(new URL('./dsh-plugin/', import.meta.url))
const firstText = '原设备测试消息'
const continuation = '接收设备测试消息'
const firstAnswer = '已处理原设备消息'
const nextAnswer = '已恢复原会话并处理接力消息'

function modelServer({ verifyToolFence = false } = {}) {
  return createServer(async (request, response) => {
    try {
      if (request.method !== 'POST' || request.url !== '/v1/messages') { response.writeHead(404).end(); return }
      const chunks = []
      let bytes = 0
      for await (const chunk of request) {
        bytes += chunk.byteLength
        if (bytes > 2 * 1024 * 1024) throw new Error('模拟请求过大')
        chunks.push(chunk)
      }
      const { model, messages, tools } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const dialog = JSON.stringify(messages)
      const answer = dialog.includes('pc-to-phone') ? 'phone-reply-ok' : dialog.includes('phone-to-pc') ? 'pc-reply-ok'
        : dialog.includes(continuation) && dialog.includes(firstText) && dialog.includes(firstAnswer) ? nextAnswer
        : dialog.includes(firstText) ? firstAnswer : '接力测试'
      const toolId = 'toolu_companion_fence'
      const toolResult = messages.flatMap(message => Array.isArray(message.content) ? message.content : [])
        .find(part => part.type === 'tool_result' && part.tool_use_id === toolId)
      const requestTool = verifyToolFence && answer === nextAnswer && !toolResult && tools?.some(tool => tool.name === 'working_directory')
      if (verifyToolFence && answer === nextAnswer && toolResult) {
        assert.equal(toolResult.is_error, true)
        assert.match(JSON.stringify(toolResult.content), /此接力轮次仅执行对话/u)
      }
      const events = [
        { type: 'message_start', message: { id: 'msg_local', type: 'message', role: 'assistant', model, content: [], usage: { input_tokens: 1, output_tokens: 0 } } },
        { type: 'content_block_start', index: 0, content_block: requestTool
          ? { type: 'tool_use', id: toolId, name: 'working_directory', input: {} } : { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: requestTool
          ? { type: 'input_json_delta', partial_json: '{}' } : { type: 'text_delta', text: answer } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: requestTool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ]
      response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
      const encoded = events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      response.write(encoded.slice(0, 3).join(''))
      if (answer === nextAnswer && !requestTool) await delay(1_500)
      response.end(encoded.slice(3).join(''))
    } catch {
      response.writeHead(400).end()
    }
  })
}

function locateCli(env, pkg, bin) {
  const root = dirname(process.execPath)
  return env ? resolve(env) : [join(root, 'node_modules', pkg, bin),
    join(root, '..', 'lib', 'node_modules', pkg, bin)].find(candidate => existsSync(candidate))
}

function childEnvironment(temporary) {
  const allowed = new Set(['path', 'systemroot', 'systemdrive', 'windir', 'comspec', 'pathext', 'lang', 'lc_all'])
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase())))
  // 可选的本机扩展路径供仅装有安卓物料的 DSH 配方借用同版本 Windows 扩展。
  const nativeAddonsPath = process.env.DSH_COMPANION_SMOKE_NODE_PATH
  return { ...env, DSH_HOME: join(temporary, 'dsh-home'), USERPROFILE: temporary,
    APPDATA: temporary, LOCALAPPDATA: temporary, TEMP: temporary, TMP: temporary,
    ...(nativeAddonsPath ? { NODE_PATH: resolve(nativeAddonsPath) } : {}),
    NPM_CONFIG_USERCONFIG: join(temporary, 'npmrc'), NPM_CONFIG_CACHE: join(temporary, 'npm-cache') }
}

function waitForWeb(child) {
  let output = ''
  let diagnostics = ''
  return new Promise((resolveWeb, reject) => {
    const timer = setTimeout(() => {
      const details = (output + diagnostics).replace(/https?:\/\/\S+|(?:token|api.key)=[^\s]+/giu, '[已隐藏]').slice(-2000)
      settle(new Error(`等待 DSH 网页服务启动超时 ${details}`))
    }, 110_000)
    function settle(error, url) {
      clearTimeout(timer)
      child.stdout.off('data', onData)
      child.stderr.off('data', onDiagnostic)
      child.off('exit', onExit)
      child.off('error', onError)
      if (error) reject(error)
      else resolveWeb(url)
    }
    function onData(chunk) {
      output = (output + chunk.toString('utf8')).slice(-8192)
      const match = output.match(/(http:\/\/(?:127\.0\.0\.1|localhost):\d+\/\?token=[A-Za-z0-9_%.-]+)/u)
      if (match) settle(undefined, new URL(match[1]))
    }
    function onDiagnostic(chunk) {
      diagnostics = (diagnostics + chunk.toString('utf8')).replace(/https?:\/\/\S+/gu, '[本地地址]').slice(-2000)
    }
    function onExit(code) { settle(new Error(`DSH 网页服务提前结束（${code}）` + diagnostics)) }
    function onError() { settle(new Error('无法启动 DSH 网页服务')) }
    child.stdout.on('data', onData)
    child.stderr.on('data', onDiagnostic)
    child.once('exit', onExit)
    child.once('error', onError)
  })
}

async function runSmoke(scenario = 'legacy', explicitEntry = process.argv[2]) {
  const dsh = locateCli(explicitEntry || process.env.DSH_COMPANION_SMOKE_DSH, '@deepseek-ai/dsh', 'lib/bin.js')
  const npm = locateCli(process.env.DSH_COMPANION_SMOKE_NPM, 'npm', 'bin/npm-cli.js')
  if (!dsh || !npm) throw new Error('无法定位本机 DSH 或 npm')
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-handoff-smoke-'))
  const env = childEnvironment(temporary)
  const workspace = join(temporary, 'workspace')
  const processTemp = join(temporary, 'process-temp')
  const outsideWorkspace = join(temporary, 'outside-workspace')
  const run = (entry, args) => execute(process.execPath, [entry, ...args], {
    cwd: temporary, env, timeout: 45000, windowsHide: true,
  })
  const secret = randomBytes(32).toString('base64url')
  const model = modelServer({ verifyToolFence: true })
  const relay = createCompanionServer({ stateDir: join(temporary, 'relay'), token: secret,
    stateKey: randomBytes(32).toString('base64url') })
  let child
  let childExit
  try {
    // DSH 的 Windows 沙箱要求工作区与临时目录互不包含。
    await Promise.all([mkdir(workspace), mkdir(processTemp), mkdir(outsideWorkspace)])
    Object.assign(env, { TEMP: processTemp, TMP: processTemp })
    const { stdout: version } = await run(dsh, ['--version'])
    const { stdout: packed } = await run(npm, ['pack', plugin, '--pack-destination', temporary, '--json', '--offline'])
    const [{ filename }] = JSON.parse(packed)
    await run(dsh, ['plugin', '--profile', 'web', 'add', join(temporary, filename), '--offline'])
    let relayTls
    if (scenario === 'android' && process.env.DSH_COMPANION_SMOKE_RELAY === '1') {
      // 只有隔离的 DSH 子进程信任本轮回环测试证书。私钥仅在测试进程内使用。
      const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
      relayTls = createLanCertificate(privateKey, '127.0.0.1')
      env.NODE_EXTRA_CA_CERTS = join(temporary, 'relay-ca.pem')
      await writeFile(env.NODE_EXTRA_CA_CERTS, relayTls.cert, { mode: 0o600, flag: 'wx' })
    }
    const { url: relayUrl } = await relay.start()
    await new Promise((resolveListen, rejectListen) => {
      model.once('error', rejectListen)
      model.listen(0, '127.0.0.1', resolveListen)
    })
    child = spawn(process.execPath, [dsh, '--profile', 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'], {
      cwd: temporary, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
        ...env, DSH_COMPANION_ENDPOINT: relayUrl, DSH_COMPANION_ENROLLMENT_TOKEN: secret,
        DEEPSEEK_API_KEY: 'sk-' + randomBytes(16).toString('hex'), DEEPSEEK_BASE_URL: `http://127.0.0.1:${model.address().port}`,
      },
    })
    childExit = new Promise(resolveExit => { child.once('close', resolveExit) })
    const launch = await waitForWeb(child)
    child.stdout.resume()
    child.stderr.resume()
    const authenticated = await fetch(launch, { redirect: 'manual', signal: AbortSignal.timeout(15_000) })
      .catch(error => { throw new Error('本机 DSH 登录请求失败：' + error.message) })
    assert.equal(authenticated.status, 303, '本机 DSH 登录未成功')
    const cookie = authenticated.headers.get('set-cookie')?.split(';', 1)[0]
    assert.ok(cookie, '本机 DSH 未签发登录 Cookie')

    async function rpc(method, payload) {
      const response = await fetch(`${launch.origin}/api/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json', origin: launch.origin, cookie },
        body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload: { args: payload } }),
        signal: AbortSignal.timeout(scenario === 'android' ? 35_000 : 10_000),
      }).catch(error => { throw new Error(`DSH ${method} 请求失败：${error.message}`) })
      assert.equal(response.status, 200, `DSH ${method} 请求失败`)
      const { result } = await response.json()
      if (!result.ok) throw new Error(`DSH ${method} 失败（${result.error?.code ?? '未知'}）${result.error?.message ?? ''}`)
      return result.value
    }

    if (scenario === 'android') {
      const { androidSmoke } = await import('./android-smoke.mjs')
      console.log(`电脑 DSH ${version.trim()}，模拟模型已就绪。`)
      await androidSmoke({ rpc, workspace, modelPort: model.address().port, firstText, relayTls })
      return
    }
    if (scenario !== 'legacy') {
      await gatewaySmoke(temporary, workspace, launch.origin, cookie, rpc, scenario === 'shell')
      console.log(`DSH ${version.trim()} 网页宿主通过配对、会话授权、历史和实时接力验证。`)
      return
    }

    async function relayRequest(path, token, body, expectedStatus = 200) {
      const response = await fetch(relayUrl + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(5000),
      })
      assert.equal(response.status, expectedStatus, `协同 ${path.replace(/(?:dev|ses|tsk)-[\w-]+/g, ':id')} 请求失败`)
      return response.json()
    }

    const register = name => relayRequest('/v1/devices/register', secret, {
      name, platform: 'android', protocolVersion: 1, capabilities: ['device.info'], workspaceIds: [],
    })
    const peer = await register('接收测试设备')
    const unrelated = await register('未获授权的测试设备')
    const { sessionId } = await rpc('session/create', { request: { cwd: temporary } })
    await rpc('session/prompt', { request: { sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text: firstText }] } })
    const executeCommand = line => rpc('commands/execute', { agentId: sessionId, line, submittedAttachments: [] })
    const share = await executeCommand(`/companion-share ${peer.device.id}`)
    assert.equal(share?.result?.kind, 'success', share?.result?.text ?? 'DSH 未注册接力命令')
    const { sessions } = await relayRequest('/v1/sessions', peer.deviceToken)
    const entry = sessions.find(session => session.handoff)
    assert.ok(entry, '接收设备未看到共享会话')
    assert.ok(!JSON.stringify(entry).includes(sessionId), '中转服务泄露原会话标识')
    assert.equal((await relayRequest('/v1/sessions', unrelated.deviceToken)).sessions.length, 0)

    async function task(operation, payload) {
      const { task: created } = await relayRequest('/v1/tasks', peer.deviceToken, {
        requestId: randomUUID(), sessionId: entry.id, targetDeviceId: entry.creatorId, operation, payload,
      }, 202)
      for (let index = 0; index < 40; index += 1) {
        const { task: current } = await relayRequest(`/v1/tasks/${created.id}`, peer.deviceToken)
        if (current.status === 'succeeded' || current.status === 'failed') return current
        await delay(250)
      }
      throw new Error(`等待 ${operation} 状态超时`)
    }

    async function waitAnswer(expected) {
      for (let retry = 0; retry < 10; retry += 1) {
        const snapshot = await task('dsh.snapshot', {})
        assert.equal(snapshot.status, 'succeeded', snapshot.error?.code)
        if (snapshot.result.messages.some(row => row.role === 'assistant' && row.text === expected)) return snapshot.result
      }
      throw new Error('接收设备未读取到模拟模型生成的会话正文')
    }

    await waitAnswer(firstAnswer)
    const queued = await task('dsh.prompt', { text: continuation })
    assert.equal(queued.status, 'succeeded', queued.error?.code)
    assert.equal(queued.result.accepted, true)
    const snapshot = await waitAnswer(nextAnswer)
    assert.ok(snapshot.messages.some(row => row.role === 'user' && row.text === continuation))
    const refused = await relayRequest('/v1/tasks', peer.deviceToken, {
      requestId: randomUUID(), sessionId: entry.id, targetDeviceId: entry.creatorId,
      operation: 'dsh.prompt', payload: { text: '/companion-share stop' },
    }, 400)
    assert.equal(refused.error.code, 'INVALID_INPUT')
    assert.equal((await executeCommand('/companion-share stop')).result.kind, 'success')
    assert.equal((await relayRequest('/v1/sessions', peer.deviceToken)).sessions.length, 0)
    console.log(`DSH ${version.trim()} 网页宿主通过会话授权、历史读取、原会话接力、回复与撤销验证。`)
  } finally {
    child?.kill()
    await childExit
    await new Promise(resolveClose => { model.close(resolveClose); model.closeAllConnections() })
    await relay.close()
    await rm(temporary, { recursive: true, force: true })
  }
}

async function gatewaySmoke(temporary, workspace, origin, cookie, rpc, testShell) {
  async function call(method, params = {}) {
    const reply = await rpc('companion/call', { method, params })
    assert.equal(reply.ok, true, `${method} 失败（${reply.error?.code ?? '未知'}）`)
    return reply.result
  }

  const browser = await fetch(origin, { headers: { cookie }, signal: AbortSignal.timeout(15_000) })
    .catch(error => { throw new Error('读取官方 DSH 页面失败：' + error.message) })
  assert.equal(browser.status, 200, '官方 DSH 页面未通过认证')
  const html = await browser.text()
  assert.ok(html.includes('@deepseek-harness/dsh-companion'), '官方浏览器启动清单缺少协同插件')
  if (testShell) {
    const unauthorized = await fetch(origin + '/api/companion/call', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({
        type: 'client-request', rpcId: randomUUID(), method: 'companion/call',
        payload: { args: { method: 'shell.local.grant', params: {} } },
      }),
      signal: AbortSignal.timeout(10_000),
    })
    assert.ok([401, 403].includes(unauthorized.status), '无主机凭据不能调用本机授权接口')
  }
  const status = await call('gateway.status')
  const host = status.interfaces?.[0]
  assert.ok(host, '本机没有可测试的局域网网卡')
  await call('gateway.lan.start', { host })
  const { invitation } = await call('gateway.pair.offer')
  const offer = JSON.parse(Buffer.from(invitation.split(':')[1], 'base64url').toString('utf8'))
  const phone = loadGatewayIdentity(join(temporary, 'phone'))
  const proof = (...fields) => sign('sha256', Buffer.from(fields.join('\n'), 'utf8'), phone.signing).toString('base64url')
  const agent = new Agent()
  // 测试端和安卓扫描逻辑一样，在发送任何请求前固定邀请里的公钥指纹。
  agent.createConnection = (options, ready) => {
    const socket = connectTls({ ...options, rejectUnauthorized: false })
    const onError = error => ready(error)
    socket.once('error', onError)
    socket.once('secureConnect', () => {
      if (certificatePin(socket.getPeerX509Certificate().toString()) !== offer.pin) {
        socket.destroy(new Error('局域网证书指纹不匹配'))
        return
      }
      socket.off('error', onError)
      ready(undefined, socket)
    })
  }
  let auth
  async function network(path, value) {
    const body = value === undefined ? undefined : JSON.stringify(value)
    return await new Promise((resolve, reject) => {
      const request = httpsRequest(new URL(path, offer.url), { agent, method: body === undefined ? 'GET' : 'POST',
        signal: AbortSignal.timeout(12_000), headers: { ...(auth && { authorization: `Bearer ${auth}` }),
          ...(body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }) } }, async response => {
        try {
          assert.ok(response.statusCode >= 200 && response.statusCode < 300, `测试网关拒绝 ${path}（${response.statusCode}）`)
          const chunks = []
          for await (const chunk of response) chunks.push(chunk)
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch (error) { reject(error) }
      })
      request.once('error', error => reject(new Error(`局域网 ${path} 请求失败：${error.message}`)))
      request.end(body)
    })
  }

  const controller = new AbortController()
  const listeners = new Map()
  const simulatedPhoneShell = testShell && createPhoneShellFixture()
  const statusRequests = new Map()
  let repeatedStatus
  let receive
  try {
    const pair = await network('/v1/pair/accept', { code: offer.code, device_id: phone.device_id, public_key: phone.public_key,
      agreement_key: phone.agreement_key, proof: proof('dsh-companion-pair-v1', offer.device_id, phone.device_id, offer.code, phone.agreement_key) })
    assert.equal(pair.accepted, true)
    assert.equal(pair.device_id, offer.device_id)
    const { challenge } = await network('/v1/auth/challenge', { device_id: phone.device_id })
    const credential = await network('/v1/auth/verify', { device_id: phone.device_id, challenge,
      proof: proof('dsh-companion-auth-v1', offer.device_id, phone.device_id, challenge) })
    auth = credential.token

    const remote = createRpcLink({
      send(_id, lane, body) {
        if (testShell && body.kind === 'request' && body.method === 'shell.status') statusRequests.set(body.params.job_id, body)
        return network(`/v1/frames/${lane}`, { body })
      },
      receive(lane, handler) { listeners.set(lane, handler); return () => listeners.delete(lane) },
    }, simulatedPhoneShell ? simulatedPhoneShell.dispatch : () => assert.fail('原设备不应向测试端发起新请求'), controller.signal)
    receive = (async () => {
      while (!controller.signal.aborted) {
        const { frames } = await network('/v1/frames/control?wait=200')
        for (const frame of frames) {
          if (frame.body?.kind === 'response' && frame.body.request_id === repeatedStatus?.id) repeatedStatus.resolve(frame.body)
          await listeners.get('control')?.(offer.device_id, frame.body)
        }
        if (frames.length) await network('/v1/frames/control/ack', { ids: frames.map(frame => frame.id) })
      }
    })()
    void receive.catch(() => {})
    assert.deepEqual(await remote(offer.device_id, 'session.list', {}), { sessions: [] })

    const { sessionId } = await rpc('session/create', { request: { cwd: workspace } })
    await rpc('session/prompt', { request: { sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text: firstText }] } })
    if (simulatedPhoneShell) {
      const denied = await rpc('companion/call', { method: 'shell.local.grant', params: { session_id: sessionId, peer_id: phone.device_id } })
      assert.equal(denied.ok, false, '未共享的会话不能授权 Shell')
    }
    await call('session.share', { session_id: sessionId, peer_id: phone.device_id })
    assert.equal((await remote(offer.device_id, 'session.list', {})).sessions[0].session_id, sessionId)
    const state = { session_id: sessionId }
    const all = []
    async function until(check) {
      for (let index = 0; index < 60; index += 1) {
        const output = await remote(offer.device_id, 'session.open', state)
        state.stream_id = output.stream_id
        state.last_seq = output.last_seq
        all.push(...output.events)
        if (check(output)) return
        await delay(100)
      }
      assert.fail(`等待会话事件超时（${all.map(event => event.type).join(', ')}）`)
    }
    await until(output => !output.running && all.some(event => event.text === firstAnswer))
    assert.ok(all.some(event => event.text === firstText))
    assert.deepEqual(await remote(offer.device_id, 'session.prompt', { session_id: sessionId, text: continuation }), { accepted: true })
    await until(output => output.running && output.events.some(event => event.type === 'message.delta' && event.text === nextAnswer))
    await until(output => !output.running && all.some(event => event.type === 'message' && event.text === nextAnswer))
    assert.ok(all.some(event => event.type === 'tool.result' && event.text === '工具调用失败或被拒绝'))
    assert.ok(all.every((event, index) => index === 0 || event.seq === all[index - 1].seq + 1))
    await assert.rejects(remote(offer.device_id, 'session.open', { ...state, stream_id: randomUUID() }), { code: 'RESYNC_REQUIRED' })
    if (simulatedPhoneShell) {
      const repeatStatus = async jobId => {
        // 模拟网关重发已经处理过的命令状态帧，保留原有传输请求标识。
        const body = statusRequests.get(jobId)
        assert.ok(body, '命令已有对应的状态请求')
        const receipt = Promise.withResolvers()
        repeatedStatus = { id: body.request_id, resolve: receipt.resolve }
        const timeout = AbortSignal.timeout(5_000)
        const expired = () => receipt.reject(new Error('重发命令状态请求超时'))
        void receipt.promise.catch(() => {})
        timeout.addEventListener('abort', expired, { once: true })
        try {
          await network('/v1/frames/control', { body })
          return await receipt.promise
        } finally {
          timeout.removeEventListener('abort', expired)
          repeatedStatus = undefined
        }
      }
      await shellSmoke(call, (method, params) => remote(offer.device_id, method, params), sessionId, phone.device_id,
        simulatedPhoneShell, temporary, repeatStatus)
      await call('shell.local.grant', { session_id: sessionId, peer_id: phone.device_id })
    }
    await call('session.revoke', { session_id: sessionId, peer_id: phone.device_id })
    await assert.rejects(remote(offer.device_id, 'session.open', state), { code: 'SESSION_DENIED' })
    if (simulatedPhoneShell) assert.equal((await remote(offer.device_id, 'shell.info', { session_id: sessionId })).enabled, false)
  } finally {
    controller.abort()
    agent.destroy()
    await receive?.catch(() => {})
  }
}

function createPhoneShellFixture() {
  const sessionId = 'session-' + randomUUID()
  const grantId = randomUUID()
  const script = 'printf %s companion-shell-phone-fixture'
  let jobId
  let issuedAt
  return {
    sessionId,
    script,
    dispatch(_peer, method, params) {
      assert.equal(params.session_id, sessionId)
      if (method === 'shell.info') return { enabled: true, grant_id: grantId }
      if (method === 'shell.submit') {
        if (params.grant_id !== grantId) throw new CompanionError('SHELL_DENIED', '此设备未获得命令授权')
        assert.equal(params.script, script)
        assert.equal(params.justification, '验证从电脑发往手机的命令')
        assert.ok(Number.isSafeInteger(params.issued_at) && Math.abs(Date.now() - params.issued_at) < 30_000)
        jobId = params.job_id
        issuedAt = params.issued_at
        return { job_id: jobId, state: 'running' }
      }
      assert.equal(method, 'shell.status')
      assert.equal(params.job_id, jobId)
      assert.ok(issuedAt)
      return { job_id: jobId, state: 'succeeded', result: { exit_code: 0, text: 'companion-shell-phone-fixture', truncated: false } }
    },
  }
}

async function waitForShellState(status, expected) {
  const deadline = Date.now() + 12_000
  let reply
  do {
    reply = await status()
    if (reply.state === expected) return reply
    if (reply.state !== 'running' && reply.state !== 'cancelling') break
    await delay(100)
  } while (Date.now() < deadline)
  assert.equal(reply.state, expected, `Shell 状态（${reply.error_code ?? '无错误码'}）`)
}

async function shellSmoke(call, remote, sessionId, phoneId, simulatedPhoneShell, temporary, repeatStatus) {
  const ownSession = { session_id: sessionId }
  const authorization = { ...ownSession, peer_id: phoneId }
  const marker = '协同 Shell 验收 ' + randomBytes(8).toString('hex')
  const command = {
    ...ownSession, job_id: randomUUID(), script: `Write-Output '${marker}'\nexit 7`,
    justification: '验证从手机发往电脑的输出和退出码', issued_at: Date.now(),
  }
  assert.equal((await remote('shell.info', ownSession)).enabled, false)
  await assert.rejects(remote('shell.submit', { ...command, grant_id: randomUUID() }), { code: 'SHELL_DENIED' })

  await call('shell.local.grant', authorization)
  const { enabled, grant_id: grantId } = await remote('shell.info', ownSession)
  assert.equal(enabled, true)
  assert.equal(typeof grantId, 'string')
  command.grant_id = grantId
  const requestStatus = job => remote('shell.status', { ...ownSession, job_id: job.job_id })
  await assert.rejects(remote('shell.submit', { ...command, issued_at: Date.now() - 180_000 }), { code: 'SHELL_REQUEST_EXPIRED' })
  assert.equal((await remote('shell.submit', command)).job_id, command.job_id)
  const completed = await waitForShellState(() => requestStatus(command), 'succeeded')
  assert.equal((await remote('shell.info', ownSession)).latest_job_id, command.job_id,
    '重新打开命令面板后应能发现准备恢复的回执')
  assert.equal(completed.result.exit_code, 7)
  assert.ok(completed.result.text.trim() === marker, 'Windows 进程未返回预期的中文输出')
  assert.equal(completed.result.truncated, false)
  const repeated = await remote('shell.submit', command)
  assert.ok(repeated.job_id === completed.job_id && repeated.state === completed.state &&
    repeated.result?.exit_code === completed.result.exit_code && repeated.result?.text === completed.result.text,
  '重复提交应读取同一任务状态')
  await assert.rejects(remote('shell.submit', { ...command, script: 'Write-Output fixture-conflict' }), { code: 'SHELL_REQUEST_CONFLICT' })

  const outside = {
    ...command, job_id: randomUUID(), issued_at: Date.now(),
    script: "Set-Content -LiteralPath '../outside-workspace/companion-marker.txt' -Value 'companion-fixture'",
  }
  assert.equal((await remote('shell.submit', outside)).job_id, outside.job_id)
  const boundary = await waitForShellState(() => requestStatus(outside), 'succeeded')
  assert.notEqual(boundary.result.exit_code, 0, '工作区外的标记写入必须由本机沙箱拒绝')
  assert.equal(existsSync(join(temporary, 'outside-workspace', 'companion-marker.txt')), false)

  const sleeping = {
    ...command, job_id: randomUUID(), issued_at: Date.now(),
    script: "Set-Content -LiteralPath 'companion-started.txt' -Value 'started'\nStart-Sleep -Seconds 20\nSet-Content -LiteralPath 'companion-finished.txt' -Value 'finished'",
  }
  assert.equal((await remote('shell.submit', sleeping)).state, 'running')
  assert.equal((await remote('shell.info', ownSession)).latest_job_id, sleeping.job_id,
    '命令仍在运行时应可恢复查询')
  const startedMarker = join(temporary, 'workspace', 'companion-started.txt')
  const startDeadline = Date.now() + 10_000
  while (!existsSync(startedMarker) && Date.now() < startDeadline) await delay(100)
  assert.ok(existsSync(startedMarker), '应在取消前确认 PowerShell 已开始执行')
  const cancelled = await remote('shell.cancel', { ...ownSession, job_id: sleeping.job_id })
  assert.ok(['cancelling', 'cancelled'].includes(cancelled.state))
  await waitForShellState(() => requestStatus(sleeping), 'cancelled')
  assert.equal(existsSync(join(temporary, 'workspace', 'companion-finished.txt')), false)

  const auditDir = join(temporary, 'dsh-home', 'companion-gateway', 'shell-audit')
  const auditFiles = (await readdir(auditDir)).filter(file => /^\d{4}-\d{2}-\d{2}\.jsonl$/u.test(file))
  const auditText = (await Promise.all(auditFiles.map(file => readFile(join(auditDir, file), 'utf8')))).join('\n')
  const audit = auditText.split('\n').filter(line => line.trim()).map(line => JSON.parse(line))
  assert.ok(audit.some(entry => entry.request_id === command.job_id && entry.state === 'finished' && entry.exit_code === 7))
  assert.ok(audit.some(entry => entry.request_id === sleeping.job_id && entry.state === 'cancelled'))
  const auditFields = new Set(['at', 'request_id', 'state', 'exit_code', 'error_code'])
  assert.ok(audit.every(entry => Object.keys(entry).every(key => auditFields.has(key))) && !auditText.includes(marker),
    '命令本地审计应只记录元数据')

  await call('shell.local.revoke', authorization)
  assert.deepEqual(await remote('shell.info', ownSession), { enabled: false },
    '撤销后不应再返回命令任务标识')
  await assert.rejects(remote('shell.submit', { ...command, job_id: randomUUID(), issued_at: Date.now() }), { code: 'SHELL_DENIED' })
  const retriedStatus = await repeatStatus(command.job_id)
  assert.ok(retriedStatus.ok === false && retriedStatus.error?.code === 'SHELL_DENIED' && retriedStatus.result === undefined,
    '撤销后重发同一个状态请求仍需按当前授权校验')

  const phoneSession = { peer_id: phoneId, session_id: simulatedPhoneShell.sessionId }
  const phoneGrant = await call('shell.remote.info', phoneSession)
  assert.equal(phoneGrant.enabled, true)
  const phoneCommand = {
    ...phoneSession, grant_id: phoneGrant.grant_id, job_id: randomUUID(), script: simulatedPhoneShell.script,
    justification: '验证从电脑发往手机的命令', issued_at: Date.now(),
  }
  assert.equal((await call('shell.remote.submit', phoneCommand)).job_id, phoneCommand.job_id)
  const result = await call('shell.remote.status', { ...phoneSession, job_id: phoneCommand.job_id })
  assert.ok(result.job_id === phoneCommand.job_id && result.state === 'succeeded' &&
    result.result?.exit_code === 0 && result.result?.text === 'companion-shell-phone-fixture' && result.result?.truncated === false,
  '电脑应收到与原命令关联的模拟安卓结果')
  console.log('真实电脑 DSH 网关通过 Shell 授权、工作区隔离、结果查询、取消、审计和撤销，反向命令到达模拟安卓设备。')
}

async function serveAndroid(tokenFile) {
  if (!tokenFile) throw new Error('请提供独立测试凭据文件路径')
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-handoff-relay-'))
  const secret = randomBytes(32).toString('base64url')
  const model = modelServer()
  const relay = createCompanionServer({ stateDir: join(temporary, 'relay'), token: secret,
    stateKey: randomBytes(32).toString('base64url') })
  try {
    const { url } = await relay.start()
    await new Promise((resolveListen, rejectListen) => {
      model.once('error', rejectListen)
      model.listen(0, '127.0.0.1', resolveListen)
    })
    await writeFile(resolve(tokenFile), secret, { mode: 0o600, flag: 'wx' })
    console.log(JSON.stringify({ relayPort: Number(new URL(url).port), modelPort: model.address().port }))
    await new Promise(resolveStop => {
      process.once('SIGINT', resolveStop)
      process.once('SIGTERM', resolveStop)
    })
  } finally {
    await new Promise(resolveClose => { model.close(resolveClose); model.closeAllConnections() })
    await relay.close()
    await rm(temporary, { recursive: true, force: true })
  }
}

try {
  if (process.argv[2] === '--serve-android') await serveAndroid(process.argv[3])
  else if (process.argv[2] === '--android-gateway') await runSmoke('android', process.argv[3] || '')
  else if (process.argv[2] === '--gateway') await runSmoke('gateway', process.argv[3] || '')
  else if (process.argv[2] === '--shell') await runSmoke('shell', process.argv[3] || '')
  else await runSmoke()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
