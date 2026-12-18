import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { certificatePin } from './dsh-plugin/gateway/identity.mjs'
import { createOpaqueRelay } from './dsh-plugin/gateway/relay.mjs'

const execute = promisify(execFile)
const adb = process.env.ADB || 'adb'
const testPackage = 'io.deepseekharness.mobile.test'
const androidTest = 'io.deepseekharness.mobile.remote.CompanionHarnessInstrumentedTest#pairedGatewayRoundTrip'

// 邀请只通过标准输入交给共存包，手机读后即清理。避免在命令行、仪器测试参数和日志中携带配对凭据。
function deliverSignal(value, invitationId) {
  assert.match(invitationId, /^[a-f0-9]{32}$/u)
  return new Promise((resolve, reject) => {
    const command = `'umask 077 && cd files && cat > "$1.pending" && mv "$1.pending" "$1"'`
    const writer = spawn(adb, ['shell', '-T', 'run-as', testPackage, 'sh', '-c', command, 'companion', `companion-invitation-${invitationId}`],
      { windowsHide: true, timeout: 10000, stdio: ['pipe', 'ignore', 'ignore'] })
    writer.once('error', reject)
    writer.stdin.once('error', reject)
    writer.once('close', code => code === 0 ? resolve() : reject(new Error('手机未接收测试信号')))
    writer.stdin.end(value)
  })
}

function testPort(value) {
  if (value === undefined) return 0
  assert.match(value, /^\d{4,5}$/u)
  const port = Number(value)
  assert.ok(port >= 1024 && port <= 65535)
  return port
}

export async function androidSmoke({ rpc, workspace, modelPort, firstText, relayTls }) {
  const host = process.env.DSH_COMPANION_SMOKE_LAN
  const digest = process.env.DSH_COMPANION_SMOKE_BUNDLED_SHA256?.toLowerCase()
  if (digest !== undefined) assert.match(digest, /^[a-f0-9]{64}$/u, '验收归档必须指定完整 SHA-256')
  const run = async (...args) => (await execute(adb, args, { windowsHide: true, timeout: 240_000 })).stdout.trim()
  const call = async (method, params = {}) => {
    const reply = await rpc('companion/call', { method, params })
    assert.ok(reply.ok, `${method} 失败（${reply.error?.code ?? '未知'}）`)
    return reply.result
  }
  let ended = false
  async function until(label, check, timeout = 65_000) {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const value = await check()
      if (value) return value
      if (ended) break
      await delay(350)
    }
    throw new Error('未完成真机验收步骤 ' + label)
  }

  assert.equal(await run('get-state'), 'device')
  assert.ok(host && (await call('gateway.status')).interfaces.includes(host), '请用 DSH_COMPANION_SMOKE_LAN 指定手机可达的电脑网卡')
  await call('gateway.lan.start', { host })
  const report = join(workspace, 'report.txt')
  await writeFile(report, 'pc-before', { flag: 'wx' })
  const { sessionId } = await rpc('session/create', { request: { cwd: workspace } })
  await rpc('session/prompt', { request: { sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text: firstText }] } })
  await until('电脑会话就绪', async () => (await call('session.local.list')).sessions.some(item => item.session_id === sessionId && !item.running))
  const port = await run('reverse', 'tcp:0', `tcp:${modelPort}`)
  assert.match(port, /^\d{1,5}$/u)
  let instrumentation
  let restore
  let backgroundStart
  let relay
  let relayConfig
  let reverseRelayPort
  let restartReady = false
  const invitationId = randomUUID().replaceAll('-', '')
  try {
    console.log('电脑测试会话已就绪，等待安卓运行时。')
    const runner = execute(adb, ['shell', 'am', 'instrument', '-w', '-r', '-e', 'class', androidTest,
      ...(digest ? ['-e', 'companionBundledSha256', digest] : []),
      ...(relayTls ? ['-e', 'companionTestRelayPin', certificatePin(relayTls.cert)] : []),
      '-e', 'companionInvitationId', invitationId,
      '-e', 'companionBackground', process.env.DSH_COMPANION_SMOKE_BACKGROUND === '1' ? 'true' : 'false',
      '-e', 'companionModelPort', port, `${testPackage}.test/androidx.test.runner.AndroidJUnitRunner`],
      { windowsHide: true, timeout: digest ? 480_000 : 180_000 })
    let ready = false
    let needsInvitation = false
    let runtimeDigest
    createInterface({ input: runner.child.stdout }).on('line', line => {
      const runtime = /^INSTRUMENTATION_STATUS: companionRuntime=(io\.deepseekharness\.mobile\.test) ([0-9a-zA-Z.+_-]{1,64}) ([0-9a-zA-Z.+_-]{1,64}) ([0-9a-f]{64})$/u.exec(line)
      if (runtime) {
        runtimeDigest = runtime[4]
        console.log(`验收包 ${runtime[1]}，Ubuntu 运行时 ${runtime[2]}，清单声明的 DSH 版本 ${runtime[3]}，归档 ${runtimeDigest}`)
      }
      const phase = /^INSTRUMENTATION_STATUS: companionStage=([A-Z0-9_]{1,96})$/u.exec(line)?.[1]
      if (phase) console.log('手机验收阶段', phase)
      if (phase === 'INVITATION') needsInvitation = true
      if (phase === 'BACKGROUND_START') backgroundStart = Date.now()
      if (phase === 'RESTORE' && !restore) {
        if (backgroundStart) console.log('后台运行时长（秒）', Math.floor((Date.now() - backgroundStart) / 1000))
        restore = run('shell', 'am', 'start', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER',
          '-n', `${testPackage}/io.deepseekharness.mobile.MainActivity`).catch(() => console.error('未能恢复共存测试页'))
      }
      if (phase === 'PC_SESSION') ready = true
      if (phase === 'RELAY_RESTART_READY') restartReady = true
    })
    instrumentation = runner.then(result => result.stdout).finally(() => { ended = true })
    void instrumentation.catch(() => {})
    await until('安卓运行时准备', () => needsInvitation, digest ? 280_000 : 45_000)
    assert.ok(runtimeDigest && (!digest || runtimeDigest === digest), '手机验收运行时摘要不匹配')
    const { invitation } = await call('gateway.pair.offer')
    await deliverSignal(invitation, invitationId)
    const phone = await until('原生网关配对', async () => (await call('gateway.peers')).peers[0])
    const peer = { peer_id: phone.device_id }
    if (relayTls) {
      const { peers } = await call('gateway.relay.registration')
      assert.equal(peers.length, 2)
      relayConfig = { tls: relayTls, peers, host: '127.0.0.1', port: testPort(process.env.DSH_COMPANION_SMOKE_RELAY_PORT) }
      relay = createOpaqueRelay(relayConfig)
      relayConfig.port = (await relay.start()).port
      // 测试入口可经临时转发再回到同一台电脑的 HTTPS 中转，两个端口都只监听回环。
      const entry = testPort(process.env.DSH_COMPANION_SMOKE_RELAY_ENTRY) || relayConfig.port
      reverseRelayPort = testPort(await run('reverse', 'tcp:0', `tcp:${entry}`))
      await call('gateway.relay.configure', { endpoint: `https://127.0.0.1:${entry}` })
      assert.equal((await call('gateway.status')).mode, 'relay')
      await deliverSignal(String(reverseRelayPort), invitationId)
    }
    const own = { ...peer, session_id: sessionId }
    await call('session.share', own)
    const [workspaceEntry] = (await call('workspace.local.list', { session_id: sessionId })).workspaces
    await call('workspace.bind', { ...own, workspace_id: workspaceEntry.workspace_id, write: true })
    await call('shell.local.grant', own)
    console.log('手机已配对，已为本次电脑测试会话授权。')
    await until('手机插件上线', () => ready, 100_000)
    const session = await until('手机共享会话', async () => (await call('session.remote.list', peer)).sessions.find(row => !row.running))
    const remote = { ...peer, session_id: session.session_id }
    const binding = await until('手机工作区', async () => (await call('workspace.remote.list', remote)).workspaces.find(entry => entry.writable))
    const permission = await until('手机命令权限', async () => {
      const value = await call('shell.remote.info', remote)
      return value.enabled && value
    })
    const file = { ...remote, workspace_id: binding.workspace_id, path: 'report.txt' }
    const original = await call('file.remote.read', file)
    assert.equal(original.text, 'phone-before')
    console.log('电脑已读取手机授权工作区。')
    const first = await call('session.remote.open', remote)
    assert.ok(first.events.some(event => event.role === 'assistant' && event.type === 'message' && event.text === '已处理原设备消息'))
    if (relay) {
      await until('手机已读电脑会话历史', () => restartReady)
      await relay.close()
      relay = createOpaqueRelay(relayConfig)
      assert.equal((await relay.start()).port, relayConfig.port)
      await deliverSignal('relay-ready', invitationId)
      console.log('已在原端口重启 HTTPS 中转，开始用两端原有的事件游标续发。')
    }
    assert.ok((await call('session.remote.prompt', { ...remote, text: 'pc-to-phone' })).accepted)
    let cursor = first.last_seq
    await until('手机会话续发', async () => {
      const next = await call('session.remote.open', { ...remote, last_seq: cursor, stream_id: first.stream_id })
      assert.equal(next.stream_id, first.stream_id)
      assert.equal(next.reset, false)
      for (const event of next.events) assert.equal(event.seq, ++cursor)
      assert.equal(next.last_seq, cursor)
      return next.events.some(event => event.type === 'message' && event.text === 'phone-reply-ok')
    })
    console.log('电脑已续发手机 DSH 会话，事件序号连续。')
    const job = { ...remote, job_id: randomUUID() }
    await call('shell.remote.submit', { ...job, issued_at: Date.now(), grant_id: permission.grant_id, script: "printf 'phone-shell-ok'" })
    const receipt = await until('安卓命令回执', async () => {
      const reply = await call('shell.remote.status', job)
      return !['running', 'cancelling'].includes(reply.state) && reply
    })
    const shellVerified = receipt.result?.exit_code === 0 && receipt.result?.text?.trim() === 'phone-shell-ok'
    console.log('安卓命令回执', shellVerified ? '成功' : receipt.error_code || receipt.state)
    await until('手机写入电脑工作区', async () => (await readFile(report, 'utf8')) === 'pc-after')
    await call('file.remote.write', { ...file, expected_sha256: original.sha256, text: 'phone-after' })
    console.log('手机写入电脑工作区已核验，电脑写入手机工作区已提交。')
    const result = await instrumentation
    assert.match(result, /OK \(1 test\)/u, '真机测试未通过')
    assert.ok(shellVerified, '手机执行命令尚未验证')
    if (relay) console.log('两端已通过 HTTPS 密文中转重启、原会话续传及切回局域网验收。')
    console.log('两端真实 DSH 插件已通过局域网配对、双向会话接力、双向文件读写与双向命令验收。')
  } catch (error) {
    console.error('电脑验收中止', error.code ?? error.name)
    throw error
  } finally {
    if (instrumentation) {
      const output = await instrumentation.catch(() => '')
      await restore
      if (!output.includes('OK (1 test)')) {
        const details = output.split(/\r?\n/u).filter(line => /(?:Exception|Error|CompanionHarnessInstrumentedTest\.kt|INSTRUMENTATION_CODE)/u.test(line))
        console.error(details.slice(0, 9).join('\n').replace(/(?:https?:\/\/|dsh-companion:|token=)\S+/giu, '[已隐藏]').slice(0, 1200))
      }
    }
    await Promise.all([
      relay?.close(),
      run('reverse', '--remove', `tcp:${port}`),
      reverseRelayPort && run('reverse', '--remove', `tcp:${reverseRelayPort}`),
      run('shell', 'run-as', testPackage, 'rm', '-f', `files/companion-invitation-${invitationId}`, `files/companion-invitation-${invitationId}.pending`),
    ])
  }
}
