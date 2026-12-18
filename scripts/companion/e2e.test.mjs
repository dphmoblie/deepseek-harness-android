import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createCompanionServer } from './server.mjs'
import { main as runWindowsClient } from './windows-client.mjs'

const REGISTRATION_TOKEN = 'local-test-token-123456'

async function request(address, token, path, options = {}) {
  const response = await fetch(`${address.url}${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${token}`,
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.headers ?? {}),
    },
  })
  const body = await response.json()
  if (!response.ok) throw new Error(JSON.stringify(body))
  return body
}

test('浏览器发起任务，Windows 伴随端读取与修改共享文件，并保留同名收件', async t => {
  const stateDir = await mkdtemp(join(tmpdir(), 'dsh-companion-e2e-'))
  const workspace = join(stateDir, 'workspace')
  const inbox = join(stateDir, 'inbox')
  await mkdir(workspace)
  await mkdir(inbox)
  const content = '# 双端\n'
  const sha256 = createHash('sha256').update(content).digest('hex')
  await writeFile(join(workspace, 'report.txt'), content, 'utf8')
  const app = createCompanionServer({ stateDir, token: REGISTRATION_TOKEN, stateKey: randomBytes(32).toString('base64url') })
  const address = await app.start()
  const controller = new AbortController()
  const ready = Promise.withResolvers()
  const worker = runWindowsClient([
    'run', '--server', address.url, '--registration-token', REGISTRATION_TOKEN,
    '--workspace', workspace, '--workspace-id', 'win-demo', '--inbox', inbox, '--workspace-write', '--poll-ms', '50',
  ], { signal: controller.signal, onReady: ready.resolve })
  void worker.catch(ready.reject)
  t.after(async () => {
    controller.abort()
    await worker.catch(() => {})
    await app.close()
    await rm(stateDir, { recursive: true, force: true })
  })
  const windowsId = await ready.promise

  const browser = await request(address, REGISTRATION_TOKEN, '/v1/devices/register', {
    method: 'POST',
    body: JSON.stringify({ name: '浏览器', platform: 'browser', capabilities: [], workspaceIds: [] }),
  })
  const browserToken = browser.deviceToken
  const sourceDeviceId = browser.device.id
  const session = (await request(address, browserToken, '/v1/sessions', {
    method: 'POST',
    body: JSON.stringify({ title: '文件双端联调', deviceId: sourceDeviceId, memberDeviceIds: [windowsId] }),
  })).session
  const enqueue = async (id, operation, payload) => (await request(address, browserToken, '/v1/tasks', {
    method: 'POST',
    body: JSON.stringify({ requestId: id, sourceDeviceId, sessionId: session.id, operation, targetDeviceId: windowsId, payload }),
  })).task
  const waitForResult = async task => {
    for (let retry = 0; retry < 100; retry += 1) {
      const { task: current } = await request(address, browserToken, `/v1/tasks/${task.id}`)
      if (['succeeded', 'failed', 'canceled'].includes(current.status)) return current
      await delay(50)
    }
    assert.fail('伴随端未及时回执')
  }
  const result = await waitForResult(await enqueue('read', 'files.read', { workspaceId: 'win-demo', relativePath: 'report.txt' }))
  assert.equal(result.status, 'succeeded')
  assert.equal(result.targetDeviceId, windowsId)
  assert.equal(result.result.workspaceId, 'win-demo')
  assert.equal(result.result.sha256, sha256)
  assert.equal(result.result.content, content)

  const payload = { workspaceId: 'windows-inbox', relativePath: 'copied.txt', content: result.result.content, sha256 }
  const written = await waitForResult(await enqueue('copy', 'files.write', payload))
  assert.equal(written.status, 'succeeded')
  assert.equal(written.result.sha256, sha256)
  assert.equal(await readFile(join(inbox, 'copied.txt'), 'utf8'), content)
  assert.equal((await enqueue('copy', 'files.write', payload)).id, written.id)
  assert.equal((await waitForResult(await enqueue('copy-name-conflict', 'files.write', payload))).error.code, 'FILE_ALREADY_EXISTS')

  const updated = '# 双端更新\n'
  const updatedSha = createHash('sha256').update(updated).digest('hex')
  const replacement = { workspaceId: 'win-demo', relativePath: 'report.txt', content: updated,
    sha256: updatedSha, expectedSha256: result.result.sha256 }
  const replaced = await waitForResult(await enqueue('replace', 'files.replace', replacement))
  assert.equal(replaced.status, 'succeeded')
  assert.equal(replaced.result.sha256, updatedSha)
  assert.equal(await readFile(join(workspace, 'report.txt'), 'utf8'), updated)
  assert.equal((await waitForResult(await enqueue('replace-stale', 'files.replace', replacement))).error?.code, 'FILE_CHANGED')
  assert.equal(await readFile(join(workspace, 'report.txt'), 'utf8'), updated)
})
