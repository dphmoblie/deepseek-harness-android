import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCompanionServer } from './server.mjs'

async function fixture() {
  const stateDir = await mkdtemp(join(tmpdir(), 'dsh-companion-'))
  const stateKey = randomBytes(32).toString('base64url')
  const app = createCompanionServer({ stateDir, stateKey, token: 'local-test-token' })
  const address = await app.start()
  const request = async (path, options = {}, credential = 'local-test-token') => {
    const headers = { authorization: `Bearer ${credential}`, ...(options.body ? { 'content-type': 'application/json' } : {}), ...(options.headers ?? {}) }
    const response = await fetch(`${address.url}${path}`, { ...options, headers })
    const text = await response.text()
    let body = null
    try { body = text ? JSON.parse(text) : null } catch { body = text }
    return { response, body }
  }
  return { app, request, stateDir, stateKey }
}

function post(body) {
  return { method: 'POST', body: JSON.stringify(body) }
}

function textResult(workspaceId, relativePath, content) {
  return { workspaceId, relativePath, encoding: 'utf8', bytes: Buffer.byteLength(content, 'utf8'), sha256: createHash('sha256').update(content).digest('hex'), content }
}

test('设备注册、能力自动路由、领取和完成任务', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })

  const phone = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ name: '手机', platform: 'android', capabilities: ['files.read'], workspaceIds: ['project-a'] }) })
  const pc = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ name: '电脑', platform: 'windows', capabilities: ['files.read'], workspaceIds: ['project-a'] }) })
  assert.equal(phone.response.status, 200)
  assert.equal(pc.response.status, 200)
  const sourceDeviceId = phone.body.device.id
  const targetDeviceId = pc.body.device.id
  const session = await request('/v1/sessions', post({ title: '协同测试', deviceId: sourceDeviceId, memberDeviceIds: [targetDeviceId] }), phone.body.deviceToken)
  assert.equal(session.response.status, 201)
  const task = await request('/v1/tasks', { method: 'POST', body: JSON.stringify({ requestId: 'req-1', sourceDeviceId, sessionId: session.body.session.id, operation: 'files.read', targetDeviceId, payload: { workspaceId: 'project-a', relativePath: 'reports/result.txt' } }) }, phone.body.deviceToken)
  assert.equal(task.response.status, 202)
  assert.equal(task.body.task.targetDeviceId, targetDeviceId)
  const duplicate = await request('/v1/tasks', { method: 'POST', body: JSON.stringify({ requestId: 'req-1', sourceDeviceId, sessionId: session.body.session.id, operation: 'files.read', targetDeviceId, payload: { workspaceId: 'project-a', relativePath: 'reports/result.txt' } }) }, phone.body.deviceToken)
  assert.equal(duplicate.response.status, 200)
  assert.equal(duplicate.body.duplicate, true)
  const next = await request(`/v1/devices/${targetDeviceId}/tasks/next`, {}, pc.body.deviceToken)
  assert.equal(next.body.tasks.length, 1)
  const claim = await request(`/v1/tasks/${task.body.task.id}/claim`, { method: 'POST', body: JSON.stringify({ deviceId: targetDeviceId }) }, pc.body.deviceToken)
  assert.equal(claim.body.task.status, 'running')
  const progress = await request(`/v1/tasks/${task.body.task.id}/progress`, { method: 'POST', body: JSON.stringify({ deviceId: targetDeviceId, progress: 50, message: '读取中' }) }, pc.body.deviceToken)
  assert.equal(progress.body.task.progress, 50)
  const result = textResult('project-a', 'reports/result.txt', '私有协同正文')
  const wrongDigest = await request(`/v1/tasks/${task.body.task.id}/complete`, post({ deviceId: targetDeviceId, ok: true, result: { ...result, sha256: 'a'.repeat(64) } }), pc.body.deviceToken)
  assert.equal(wrongDigest.body.error.code, 'FILE_DIGEST_MISMATCH')
  const complete = await request(`/v1/tasks/${task.body.task.id}/complete`, post({ deviceId: targetDeviceId, ok: true, result }), pc.body.deviceToken)
  assert.equal(complete.body.task.status, 'succeeded')
  const snapshot = await request(`/v1/sessions/${session.body.session.id}`, {}, phone.body.deviceToken)
  assert.equal(JSON.stringify(snapshot.body.events).includes(result.content), false)
  const saved = await readFile(join(stateDir, 'state.json'))
  assert.equal(saved.includes(result.content), false)
  assert.equal(saved.includes('协同测试'), false)
})

test('相同 requestId 的不同请求被拒绝', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const phone = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ name: '手机', platform: 'android', capabilities: ['files.read'], workspaceIds: ['project-a'] }) })
  const sourceDeviceId = phone.body.device.id
  const session = await request('/v1/sessions', { method: 'POST', body: JSON.stringify({ title: '幂等', deviceId: sourceDeviceId }) }, phone.body.deviceToken)
  const body = { requestId: 'same', sourceDeviceId, sessionId: session.body.session.id, operation: 'files.read', targetPlatform: 'android', payload: { workspaceId: 'project-a', relativePath: 'a.txt' } }
  assert.equal((await request('/v1/tasks', { method: 'POST', body: JSON.stringify(body) }, phone.body.deviceToken)).response.status, 202)
  const conflict = await request('/v1/tasks', { method: 'POST', body: JSON.stringify({ ...body, payload: { workspaceId: 'project-a', relativePath: 'b.txt' } }) }, phone.body.deviceToken)
  assert.equal(conflict.response.status, 409)
  assert.equal(conflict.body.error.code, 'REQUEST_ID_REUSED')
})

test('会话快照只返回近期任务，游标翻页不受新任务影响', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const phone = await request('/v1/devices/register', post({ name: '手机', platform: 'android', capabilities: [] }))
  const sourceDeviceId = phone.body.device.id
  const token = phone.body.deviceToken
  const session = await request('/v1/sessions', post({ title: '会话分页', deviceId: sourceDeviceId }), token)
  const sessionId = session.body.session.id
  const path = '/v1/sessions/' + sessionId

  async function createTask(requestId, taskSessionId = sessionId) {
    const result = await request('/v1/tasks', post({ requestId, sourceDeviceId, sessionId: taskSessionId, operation: 'device.info' }), token)
    assert.equal(result.response.status, 202)
    return result.body.task.id
  }

  const tasks = []
  for (let index = 0; index < 52; index++) tasks.push(await createTask('page-' + index))
  const latest = await request(path + '?limit=1', {}, token)
  assert.deepEqual(latest.body.tasks.map(task => task.id), [tasks[51]])
  assert.equal(latest.body.nextBefore, tasks[51])
  const added = await createTask('page-new')
  const older = await request(path + '?limit=2&before=' + latest.body.nextBefore, {}, token)
  assert.deepEqual(older.body.tasks.map(task => task.id), [tasks[50], tasks[49]])
  assert.equal(older.body.nextBefore, tasks[49])
  const last = await request(path + '?limit=2&before=' + tasks[1], {}, token)
  assert.deepEqual(last.body.tasks.map(task => task.id), [tasks[0]])
  assert.equal(last.body.nextBefore, null)
  const defaults = await request(path, {}, token)
  assert.equal(defaults.body.tasks.length, 50)
  assert.equal(defaults.body.tasks[0].id, added)

  const otherSession = await request('/v1/sessions', post({ title: '另一个会话', deviceId: sourceDeviceId }), token)
  const otherTask = await createTask('other-page', otherSession.body.session.id)
  const wrongCursor = await request(path + '?limit=1&before=' + otherTask, {}, token)
  assert.equal(wrongCursor.response.status, 400)
  assert.equal((await request(path + '?limit=101', {}, token)).response.status, 400)
})

test('接力任务限原会话和获准设备，接力队列独立，撤销后回执不可再访问', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const register = async (name, platform, capabilities) => (await request('/v1/devices/register', post({ name, platform, capabilities }))).body
  const owner = await register('原会话', 'windows', ['dsh.snapshot', 'dsh.prompt'])
  const phone = await register('获准设备', 'android', [])
  const outsider = await register('其他设备', 'browser', [])
  const share = await request('/v1/sessions', post({ handoff: true, memberDeviceIds: [phone.device.id] }), owner.deviceToken)
  assert.equal(share.response.status, 201)
  assert.equal(share.body.session.handoff, true)
  const sessionId = share.body.session.id
  const submit = (overrides, token = phone.deviceToken) => request('/v1/tasks', post({
    requestId: 'continue', sessionId, operation: 'dsh.prompt', targetDeviceId: owner.device.id,
    payload: { text: '接着完成这段对话' }, ...overrides,
  }), token)
  assert.equal((await submit({}, outsider.deviceToken)).response.status, 403)
  assert.equal((await submit({ targetDeviceId: phone.device.id })).response.status, 403)
  assert.equal((await submit({ payload: { text: '/companion-share stop' } })).response.status, 400)
  const { body: { task } } = await submit({})
  const next = `/v1/devices/${owner.device.id}/tasks`
  assert.equal((await request(next + '/next', {}, owner.deviceToken)).body.tasks.length, 0)
  assert.equal((await request(next + '/handoff', {}, owner.deviceToken)).body.tasks[0].id, task.id)
  const revoke = `/v1/sessions/${sessionId}/revoke`
  assert.equal((await request(revoke, post({}), phone.deviceToken)).response.status, 403)
  assert.deepEqual((await request(revoke, post({}), owner.deviceToken)).body, { revoked: true })
  assert.equal((await request('/v1/sessions', {}, phone.deviceToken)).body.sessions.length, 0)
  assert.equal((await request(`/v1/tasks/${task.id}`, {}, phone.deviceToken)).body.error.code, 'HANDOFF_REVOKED')
  assert.equal((await request(next + '/handoff', {}, owner.deviceToken)).body.tasks.length, 0)
})

test('文件上传会校验大小和摘要', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const phone = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ name: '手机', platform: 'android', capabilities: ['files.read'], workspaceIds: ['project-a'] }) })
  const sourceDeviceId = phone.body.device.id
  const session = await request('/v1/sessions', { method: 'POST', body: JSON.stringify({ title: '文件', deviceId: sourceDeviceId }) }, phone.body.deviceToken)
  const file = await request('/v1/files', { method: 'POST', body: JSON.stringify({ sessionId: session.body.session.id, deviceId: sourceDeviceId, workspaceId: 'project-a', name: '报告.txt', relativePath: 'reports/report.txt', size: 5 }) }, phone.body.deviceToken)
  assert.equal(file.response.status, 201)
  const upload = await request(`/v1/files/${file.body.file.id}/upload`, { method: 'PUT', body: Buffer.from('hello'), headers: { 'content-type': 'application/octet-stream' } }, phone.body.deviceToken)
  assert.equal(upload.response.status, 200)
  assert.equal(upload.body.file.status, 'ready')
  const download = await request(`/v1/files/${file.body.file.id}/download`, {}, phone.body.deviceToken)
  assert.equal(download.response.status, 200)
  assert.equal(download.body, 'hello')
  assert.equal((await readFile(join(stateDir, 'files', `${file.body.file.id}.bin`))).includes('hello'), false)
})

test('设备标识由服务分配，旧设备令牌不能覆盖同一设备', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const first = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ id: 'forbidden', name: '电脑', platform: 'windows', capabilities: ['device.info'] }) })
  assert.equal(first.response.status, 400)
  assert.match(first.body.error.code, /INVALID_INPUT/u)
  const registered = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ name: '电脑', platform: 'windows', capabilities: ['device.info'] }) })
  const heartbeat = await request(`/v1/devices/${registered.body.device.id}/heartbeat`, { method: 'POST', body: JSON.stringify({ deviceId: registered.body.device.id }) }, registered.body.deviceToken)
  assert.equal(heartbeat.response.status, 200)
  const denied = await request(`/v1/devices/${registered.body.device.id}/heartbeat`, { method: 'POST', body: JSON.stringify({ deviceId: registered.body.device.id }) }, registered.body.deviceToken.slice(0, -1) + 'x')
  assert.equal(denied.response.status, 401)
})

test('无关设备不能读取会话快照', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const owner = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ name: '发起端', platform: 'browser', capabilities: ['device.info'] }) })
  const stranger = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ name: '无关端', platform: 'windows', capabilities: ['device.info'] }) })
  const session = await request('/v1/sessions', {
    method: 'POST',
    body: JSON.stringify({ title: '访问隔离', deviceId: owner.body.device.id }),
  }, owner.body.deviceToken)
  const snapshot = await request(`/v1/sessions/${session.body.session.id}`, {}, stranger.body.deviceToken)
  assert.equal(snapshot.response.status, 403)
  assert.equal(snapshot.body.error.code, 'SESSION_ACCESS_DENIED')
  const target = await request('/v1/devices/register', post({ name: '受邀端', platform: 'windows', capabilities: ['device.info'] }))
  const id = session.body.session.id
  const requestBody = { requestId: 'membership', sessionId: id, operation: 'device.info', targetPlatform: 'windows' }
  const unauthorizedTask = await request('/v1/tasks', post(requestBody), stranger.body.deviceToken)
  assert.equal(unauthorizedTask.body.error.code, 'SESSION_ACCESS_DENIED')
  const unauthorizedMember = await request(`/v1/sessions/${id}/members`, post({ memberDeviceIds: [stranger.body.device.id] }), stranger.body.deviceToken)
  assert.equal(unauthorizedMember.body.error.code, 'SESSION_ACCESS_DENIED')
  const waiting = await request('/v1/tasks', post(requestBody), owner.body.deviceToken)
  assert.equal(waiting.body.task.status, 'waiting')
  const update = await request(`/v1/sessions/${id}/members`, post({ memberDeviceIds: [target.body.device.id] }), owner.body.deviceToken)
  assert.deepEqual(update.body.session.memberDeviceIds, [owner.body.device.id, target.body.device.id])
  const routed = await request(`/v1/tasks/${waiting.body.task.id}`, {}, owner.body.deviceToken)
  assert.equal(routed.body.task.targetDeviceId, target.body.device.id)
  assert.equal(routed.body.task.status, 'queued')
})

test('完成任务必须先领取，重复相同回执幂等', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const source = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ name: '手机', platform: 'android', capabilities: ['device.info'] }) })
  const target = await request('/v1/devices/register', { method: 'POST', body: JSON.stringify({ name: '电脑', platform: 'windows', capabilities: ['device.info'] }) })
  const session = await request('/v1/sessions', post({ title: '任务', deviceId: source.body.device.id, memberDeviceIds: [target.body.device.id] }), source.body.deviceToken)
  const task = await request('/v1/tasks', { method: 'POST', body: JSON.stringify({ requestId: 'claim-first', sourceDeviceId: source.body.device.id, sessionId: session.body.session.id, operation: 'device.info', targetDeviceId: target.body.device.id, payload: {} }) }, source.body.deviceToken)
  const premature = await request(`/v1/tasks/${task.body.task.id}/complete`, { method: 'POST', body: JSON.stringify({ deviceId: target.body.device.id, ok: true, result: { online: true } }) }, target.body.deviceToken)
  assert.equal(premature.response.status, 409)
  await request(`/v1/tasks/${task.body.task.id}/claim`, { method: 'POST', body: JSON.stringify({ deviceId: target.body.device.id }) }, target.body.deviceToken)
  const done = { deviceId: target.body.device.id, ok: true, result: { online: true } }
  assert.equal((await request(`/v1/tasks/${task.body.task.id}/complete`, { method: 'POST', body: JSON.stringify(done) }, target.body.deviceToken)).response.status, 200)
  assert.equal((await request(`/v1/tasks/${task.body.task.id}/complete`, { method: 'POST', body: JSON.stringify(done) }, target.body.deviceToken)).response.status, 200)
})

test('等待中的文件任务保持设备归属，领取超时后不再重派', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  let currentTime = Date.now()
  t.mock.method(Date, 'now', () => currentTime)
  const source = await request('/v1/devices/register', post({ name: '浏览器', platform: 'browser' }))
  const pc = await request('/v1/devices/register', post({ name: '原电脑', platform: 'windows', capabilities: ['files.read'], workspaceIds: ['project-a'] }))
  const { session } = (await request('/v1/sessions', post({ memberDeviceIds: [pc.body.device.id] }), source.body.deviceToken)).body
  const { task } = (await request('/v1/tasks', post({ requestId: 'lease', sessionId: session.id, operation: 'files.read', payload: { workspaceId: 'project-a', relativePath: '报告.txt' } }), source.body.deviceToken)).body
  const path = `/v1/tasks/${task.id}`
  assert.equal(task.status, 'queued')

  currentTime += 46_000
  const another = await request('/v1/devices/register', post({ name: '另一台电脑', platform: 'windows', capabilities: ['files.read'], workspaceIds: ['project-a'] }))
  await request(`/v1/sessions/${session.id}/members`, post({ memberDeviceIds: [another.body.device.id] }), source.body.deviceToken)
  const waited = (await request(path, {}, source.body.deviceToken)).body.task
  assert.equal(waited.targetDeviceId, pc.body.device.id)
  assert.equal(waited.waitingReason, 'DEVICE_OFFLINE')
  assert.equal(waited.status, 'waiting')

  const next = (await request(`/v1/devices/${pc.body.device.id}/tasks/next`, {}, pc.body.deviceToken)).body.tasks
  assert.deepEqual(next.map(entry => entry.id), [task.id])
  assert.equal((await request(`${path}/claim`, post({}), pc.body.deviceToken)).body.task.status, 'running')
  currentTime += 121_000
  const expired = (await request(path, {}, source.body.deviceToken)).body.task
  assert.equal(expired.status, 'failed')
  assert.equal(expired.error.code, 'TASK_RESULT_UNKNOWN')
  const retry = (await request(`/v1/devices/${pc.body.device.id}/tasks/next`, {}, pc.body.deviceToken)).body.tasks
  assert.deepEqual(retry, [])
})

test('收件校验文件名、正文长度和摘要，并保留有效的 Unicode 字符', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const source = await request('/v1/devices/register', post({ name: '浏览器', platform: 'browser' }))
  const pc = await request('/v1/devices/register', post({ name: '电脑', platform: 'windows', capabilities: ['files.write'], workspaceIds: ['windows-inbox'] }))
  const { session } = (await request('/v1/sessions', post({ memberDeviceIds: [pc.body.device.id] }), source.body.deviceToken)).body
  const { bytes, sha256, content } = textResult('windows-inbox', '报告.txt', '报告📱')
  const body = {
    requestId: 'receive', sessionId: session.id, operation: 'files.write', targetPlatform: 'windows',
    payload: { workspaceId: 'windows-inbox', relativePath: '报告.txt', content, sha256 },
  }
  const send = payload => request('/v1/tasks', post({ ...body, payload: { ...body.payload, ...payload } }), source.body.deviceToken)
  assert.equal((await send({ relativePath: '目录/报告.txt' })).body.error.code, 'INVALID_INPUT')
  assert.equal((await send({ relativePath: '报告.exe' })).body.error.code, 'INVALID_INPUT')
  assert.equal((await send({ content: '\uD800' })).body.error.code, 'INVALID_INPUT')
  assert.equal((await send({ content: 'a'.repeat(65_537) })).body.error.code, 'PAYLOAD_TOO_LARGE')
  assert.equal((await send({ content: '已修改' })).body.error.code, 'FILE_DIGEST_MISMATCH')

  const { task } = (await send({})).body
  assert.equal(task.targetDeviceId, pc.body.device.id)
  const path = `/v1/tasks/${task.id}`
  await request(`${path}/claim`, post({}), pc.body.deviceToken)
  const result = { workspaceId: body.payload.workspaceId, relativePath: body.payload.relativePath, bytes, sha256 }
  const wrong = await request(`${path}/complete`, post({ ok: true, result: { ...result, bytes: bytes + 1 } }), pc.body.deviceToken)
  assert.equal(wrong.body.error.code, 'FILE_DIGEST_MISMATCH')
  const done = await request(`${path}/complete`, post({ ok: true, result }), pc.body.deviceToken)
  assert.deepEqual(done.body.task.result, result)
})

test('服务重启后仍可读取加密会话，错误密钥无法打开', async t => {
  const { app, request, stateDir, stateKey } = await fixture()
  t.after(async () => { await rm(stateDir, { recursive: true, force: true }) })
  try {
    const owner = await request('/v1/devices/register', post({ name: '浏览器', platform: 'browser' }))
    const created = await request('/v1/sessions', post({ title: '保留会话' }), owner.body.deviceToken)
    const options = { stateDir, token: 'local-test-token' }
    assert.throws(() => createCompanionServer({ ...options, stateKey: randomBytes(32).toString('base64url') }), /协同状态无法解密/u)
    const restored = createCompanionServer({ ...options, stateKey })
    const address = await restored.start()
    try {
      const response = await fetch(`${address.url}/v1/sessions/${created.body.session.id}`, {
        headers: { authorization: `Bearer ${owner.body.deviceToken}` },
      })
      assert.equal(response.status, 200)
      assert.equal((await response.json()).session.title, '保留会话')
    } finally {
      await restored.close()
    }
  } finally {
    await app.close()
  }
})

test('设备心跳更新工作区租约后，设备列表立即反映开启与关闭', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const registered = await request('/v1/devices/register', post({ name: '手机', platform: 'android', capabilities: ['files.read'], workspaceIds: ['android-private'] }))
  const { device, deviceToken } = registered.body
  for (const workspaceIds of [['android-private', 'harness-default'], ['android-private']]) {
    const heartbeat = await request(
      `/v1/devices/${device.id}/heartbeat`,
      post({ deviceId: device.id, capabilities: ['files.read'], workspaceIds }),
      deviceToken,
    )
    assert.equal(heartbeat.response.status, 200)
    const devices = await request('/v1/devices', {}, deviceToken)
    assert.deepEqual(devices.body.devices.find(entry => entry.id === device.id)?.workspaceIds, workspaceIds)
  }
})

test('状态文件重命名失败时清理临时文件并停止接受请求', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  await mkdir(join(stateDir, 'state.json'))
  const options = post({ name: '手机', platform: 'android', capabilities: [] })
  const failed = await request('/v1/devices/register', options)
  assert.equal(failed.response.status, 500)
  assert.deepEqual((await readdir(stateDir)).sort(), ['files', 'state.json'])
  const unavailable = await request('/v1/devices/register', options)
  assert.equal(unavailable.response.status, 503)
  assert.equal(unavailable.body.error.code, 'STORAGE_UNAVAILABLE')
})

test('任务轮询按 JSON 字节数分批，转义后的大文本不会阻塞后续任务', async t => {
  const { app, request, stateDir } = await fixture()
  t.after(async () => { await app.close(); await rm(stateDir, { recursive: true, force: true }) })
  const source = await request('/v1/devices/register', post({ name: '浏览器', platform: 'browser' }))
  const phone = await request('/v1/devices/register', post({ name: '手机', platform: 'android', capabilities: ['files.write'], workspaceIds: ['android-private'] }))
  const receiver = phone.body.device.id
  const { session } = (await request('/v1/sessions', post({ memberDeviceIds: [receiver] }), source.body.deviceToken)).body
  const { content, sha256 } = textResult('android-private', '报告.txt', '\u0001'.repeat(64 * 1024))
  for (let index = 0; index < 5; index += 1) {
    const created = await request('/v1/tasks', post({
      requestId: `large-${index}`, sessionId: session.id, operation: 'files.write', targetDeviceId: receiver,
      payload: { workspaceId: 'android-private', relativePath: `报告-${index}.txt`, content, sha256 },
    }), source.body.deviceToken)
    assert.equal(created.response.status, 202)
  }
  const poll = () => request(`/v1/devices/${receiver}/tasks/next`, {}, phone.body.deviceToken)
  const { body: first } = await poll()
  assert.equal(first.tasks.length, 2)
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= 1_048_576)
  for (const task of first.tasks) {
    assert.equal((await request(`/v1/tasks/${task.id}/claim`, post({}), phone.body.deviceToken)).response.status, 200)
  }
  assert.equal((await poll()).body.tasks[0].requestId, 'large-2')
})
