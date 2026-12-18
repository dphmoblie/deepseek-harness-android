import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { createDesktopShell } from './dsh-plugin/desktop-shell.mjs'

test('Windows 协同命令在 DSH 受限进程中执行并只保留脱敏审计记录', { skip: process.platform !== 'win32' }, async t => {
  const temp = await realpath(tmpdir())
  const root = await realpath(await mkdtemp(join(temp, 'dsh-desktop-shell-')))
  assert.equal(dirname(root), temp)
  const state = join(root, 'gateway')
  const workspace = join(root, 'workspace')
  const audit = join(state, 'shell-audit')
  await Promise.all([mkdir(workspace), mkdir(audit, { recursive: true })])
  const today = new Date().toISOString().slice(0, 10)
  const recent = new Date(Date.now() - 89 * 86_400_000).toISOString().slice(0, 10)
  await Promise.all([
    writeFile(join(audit, recent + '.jsonl'), ''),
    writeFile(join(audit, '2000-01-01.jsonl'), ''),
  ])
  const originalState = process.env.DSH_COMPANION_LAN_STATE_DIR
  const originalFixture = process.env.DSH_COMPANION_FIXTURE_SECRET
  process.env.DSH_COMPANION_LAN_STATE_DIR = state
  process.env.DSH_COMPANION_FIXTURE_SECRET = '测试密钥'
  t.after(async () => {
    if (originalState === undefined) delete process.env.DSH_COMPANION_LAN_STATE_DIR
    else process.env.DSH_COMPANION_LAN_STATE_DIR = originalState
    if (originalFixture === undefined) delete process.env.DSH_COMPANION_FIXTURE_SECRET
    else process.env.DSH_COMPANION_FIXTURE_SECRET = originalFixture
    // 测试仅清理由本次用例创建的专用临时目录。
    await rm(root, { recursive: true, force: true })
  })
  const runner = resolve('fake-windows-sandbox.exe')
  const script = "Write-Output '测试正文'; exit 7"
  let terminated = false
  const execute = createDesktopShell({
    sandbox: { async confine(argv, policy) {
      assert.deepEqual(policy, { mode: 'workspace-write', workspaceRoot: workspace })
      assert.match(argv[0], /\\WindowsPowerShell\\v1\.0\\powershell\.exe$/iu)
      assert.deepEqual(argv.slice(1, 5), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand'])
      assert.ok(argv.every(value => !value.includes('测试正文')))
      return { argv: [runner, '--', ...argv], enforcement: 'partial' }
    } },
    subprocess: { spawn(spec) {
      assert.equal(spec.argv[0], runner)
      assert.equal(spec.cwd, workspace)
      assert.deepEqual(spec.stdio, { stdin: { data: script }, stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } })
      assert.equal(spec.env.DSH_COMPANION_FIXTURE_SECRET, undefined)
      assert.ok(Object.hasOwn(spec.env, 'DSH_COMPANION_FIXTURE_SECRET'))
      return {
        done: Promise.resolve({ exitCode: 7 }),
        terminate() { terminated = true },
        async waitForExit() { return terminated },
        collected: {
          stdout: { readFrom: () => ({ text: '测试正文', lossy: false }) },
          stderr: { readFrom: () => ({ text: '', lossy: false }) },
        },
      }
    } },
  })
  const requestId = randomUUID()
  assert.deepEqual(await execute({ script, cwd: workspace, requestId }), { exit_code: 7, text: '测试正文', truncated: false })
  assert.equal(terminated, true)
  const auditText = await readFile(join(audit, today + '.jsonl'), 'utf8')
  assert.doesNotMatch(auditText, /测试正文|测试密钥/u)
  const records = auditText.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(records.map(({ at, ...record }) => {
    assert.ok(Number.isFinite(Date.parse(at)))
    return record
  }), [
    { request_id: requestId, state: 'started' },
    { request_id: requestId, state: 'finished', exit_code: 7 },
  ])
  assert.deepEqual((await readdir(audit)).sort(), [recent + '.jsonl', today + '.jsonl'])
  await assert.rejects(execute({ script, cwd: root, requestId: randomUUID() }), { code: 'SHELL_WORKSPACE_INVALID' })

  const cancelled = new AbortController()
  const cancelledId = randomUUID()
  const uncertain = createDesktopShell({
    sandbox: { async confine() { return { argv: [runner], enforcement: 'partial' } } },
    subprocess: { spawn() {
      cancelled.abort()
      return {
        done: Promise.reject(cancelled.signal.reason),
        terminate() { throw new Error('夹具无法确认进程退出') },
      }
    } },
  })
  await assert.rejects(uncertain({ script, cwd: workspace, requestId: cancelledId }, cancelled.signal),
    { code: 'SHELL_CLEANUP_UNCONFIRMED' })
  const auditAfterCancel = await readFile(join(audit, today + '.jsonl'), 'utf8')
  const last = JSON.parse(auditAfterCancel.trim().split('\n').at(-1))
  assert.equal(last.request_id, cancelledId)
  assert.equal(last.state, 'failed')
  assert.equal(last.error_code, 'SHELL_CLEANUP_UNCONFIRMED')

  let launched = false
  const swapped = createDesktopShell({
    sandbox: { async confine() {
      const original = join(root, 'original-workspace')
      assert.equal(dirname(await realpath(workspace)), root)
      assert.equal(dirname(original), root)
      await rename(workspace, original)
      await mkdir(workspace)
      return { argv: [runner], enforcement: 'partial' }
    } },
    subprocess: { spawn() { launched = true } },
  })
  await assert.rejects(swapped({ script, cwd: workspace, requestId: randomUUID() }), { code: 'SHELL_WORKSPACE_INVALID' })
  assert.equal(launched, false)
})
