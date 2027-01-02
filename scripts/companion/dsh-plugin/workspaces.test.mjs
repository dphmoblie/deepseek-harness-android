import test from 'node:test'
import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createWorkspaces, remoteFile } from './workspaces.mjs'
import { sha256 } from './rpc.mjs'

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-companion-workspace-')))
  await writeFile(join(root, 'report.txt'), '原始正文', 'utf8')
  return root
}

async function sharedWorkspace(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'dsh-companion-grants-')))
  assert.equal(dirname(base), await realpath(tmpdir()))
  t.after(() => rm(base, { recursive: true, force: true }))
  const cwd = join(base, 'project')
  await mkdir(cwd)
  const path = 'report.txt'
  const original = '原始正文'
  await writeFile(join(cwd, path), original)
  const workspaces = createWorkspaces()
  const peer = 'dev_peer_workspace_test'
  const session = { sessionId: 'session-grants', cwd }
  const [{ workspace_id }] = (await workspaces.available(session)).workspaces
  const params = { session_id: session.sessionId, workspace_id, path }
  const bind = write => workspaces.bind(peer, session, { workspace_id, write })
  const call = (deviceId, method, input) => method.startsWith('transfer.')
    ? workspaces.transfer(deviceId, method, input)
    : workspaces.file(deviceId, method, input)
  async function upload(text) {
    const { transfer_id } = await workspaces.file(peer, 'file.write', {
      ...params, expected_sha256: sha256(original), sha256: sha256(text), size: Buffer.byteLength(text),
    })
    await workspaces.transfer(peer, 'transfer.write', { transfer_id, offset: 0, bytes: Buffer.from(text).toString('base64url') })
    return { transfer_id }
  }
  await bind(true)
  return { base, cwd, original, workspaces, peer, session, params, bind, call, upload }
}

test('撤销时停止在途目录读取、绑定和旧传输，重新授权只恢复新请求', async t => {
  const { workspaces, peer, session, params, bind } = await sharedWorkspace(t)
  const read = await workspaces.file(peer, 'file.read', params)
  assert.equal(workspaces.transferSession(peer, read.transfer_id), session.sessionId)
  assert.equal(workspaces.transferSession('other', read.transfer_id), undefined)
  const pending = workspaces.file(peer, 'file.list', { ...params, path: '' })
  workspaces.revoke(peer, session.sessionId)
  assert.equal(workspaces.transferSession(peer, read.transfer_id), undefined)
  await assert.rejects(pending, { code: 'WORKSPACE_DENIED' })
  const rebinding = bind(true)
  workspaces.revoke(peer, session.sessionId)
  await assert.rejects(rebinding, { code: 'WORKSPACE_DENIED' })
  assert.deepEqual(workspaces.list(peer, session.sessionId), { workspaces: [] })
  await bind(false)
  await assert.rejects(workspaces.transfer(peer, 'transfer.read', { transfer_id: read.transfer_id, offset: 0 }),
    { code: 'TRANSFER_UNAVAILABLE' })
  await assert.rejects(workspaces.file(peer, 'file.write', params), { code: 'WORKSPACE_DENIED' })
})

test('文件提交中的 RPC 被取消时，原文件和目录保持完整', async t => {
  const { workspaces, peer, upload, cwd, params, original } = await sharedWorkspace(t)
  const request = await upload('取消的文件修改')
  const controller = new AbortController()
  const committing = workspaces.transfer(peer, 'transfer.commit', request, controller.signal)
  controller.abort()
  await assert.rejects(committing, { name: 'AbortError' })
  assert.equal(await readFile(join(cwd, params.path), 'utf8'), original)
  assert.deepEqual(await readdir(cwd), [params.path])
})

test('工作区不得绑定 DSH 配置、协同状态目录或其上级目录', async t => {
  const { base, cwd, workspaces } = await sharedWorkspace(t)
  for (const key of ['DSH_HOME', 'DSH_COMPANION_LAN_STATE_DIR']) {
    const previous = process.env[key]
    try {
      process.env[key] = cwd
      await assert.rejects(workspaces.available({ cwd: base }), { code: 'WORKSPACE_UNAVAILABLE' })
      await assert.rejects(workspaces.available({ cwd }), { code: 'WORKSPACE_UNAVAILABLE' })
    } finally {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    }
  }
})

test('目录与文件状态回执只显示本层条目和受控字段', async t => {
  const { peer, params, call, original } = await sharedWorkspace(t)
  const root = { ...params, path: '' }
  assert.deepEqual(await remoteFile(call, peer, 'file.list', root), {
    entries: [{ name: params.path, kind: 'file', path: params.path }], truncated: false,
  })
  const metadata = { size: Buffer.byteLength(original), sha256: sha256(original) }
  assert.deepEqual(await remoteFile(async () => ({ ...metadata, extra: '内部信息' }), peer, 'file.stat', params), metadata)
  const invalid = async () => ({ entries: [{ name: params.path, kind: 'file', path: 'other/' + params.path }], truncated: false })
  await assert.rejects(remoteFile(invalid, peer, 'file.list', root), { code: 'TRANSFER_INVALID' })
})

test('工作区替换、根目录别名、子目录链接和跨目录硬链接均不能沿用原授权', async t => {
  const { base, cwd, original, workspaces, peer, session, params } = await sharedWorkspace(t)
  const outside = join(base, 'other')
  await mkdir(outside)
  await writeFile(join(outside, params.path), original)
  const alias = join(cwd, 'alias')
  await symlink(outside, alias, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(workspaces.available({ ...session, cwd: alias }), { code: 'WORKSPACE_UNAVAILABLE' })
  await assert.rejects(workspaces.file(peer, 'file.list', { ...params, path: 'alias' }), { code: 'PATH_INVALID' })
  await link(join(outside, params.path), join(cwd, 'linked.txt'))
  await assert.rejects(workspaces.file(peer, 'file.read', { ...params, path: 'linked.txt' }), { code: 'PATH_INVALID' })
  await rename(cwd, join(base, 'retired'))
  await rename(outside, cwd)
  await assert.rejects(workspaces.file(peer, 'file.list', { ...params, path: '' }), { code: 'PATH_CHANGED' })
  await assert.rejects(workspaces.bind(peer, session, { workspace_id: params.workspace_id, write: true }), { code: 'WORKSPACE_DENIED' })
})

test('关闭已开始提交的上传或更换同内容目标均中止保存', async t => {
  const { base, cwd, original, workspaces, peer, params, upload } = await sharedWorkspace(t)
  const first = await upload('已取消')
  const saving = workspaces.transfer(peer, 'transfer.commit', first)
  await workspaces.transfer(peer, 'transfer.close', first)
  await assert.rejects(saving, { code: 'TRANSFER_UNAVAILABLE' })
  const second = await upload('已过期')
  const target = join(cwd, params.path)
  await rename(target, join(base, 'previous.txt'))
  await writeFile(target, original)
  await assert.rejects(workspaces.transfer(peer, 'transfer.commit', second), { code: 'FILE_CHANGED' })
  assert.equal(await readFile(target, 'utf8'), original)
  assert.deepEqual(await readdir(cwd), [params.path])
})

test('并发上传同一文件只允许一个版本发布，旧摘要再次提交会被拒绝', async t => {
  const { cwd, workspaces, peer, params, upload } = await sharedWorkspace(t)
  const first = await upload('版本一')
  const second = await upload('版本二')
  const result = await Promise.allSettled([first, second].map(item => workspaces.transfer(peer, 'transfer.commit', item)))
  assert.equal(result[0].status, 'fulfilled')
  assert.equal(result[1].reason?.code, 'TRANSFER_BUSY')
  await assert.rejects(workspaces.transfer(peer, 'transfer.commit', second), { code: 'FILE_CHANGED' })
  assert.equal(await readFile(join(cwd, params.path), 'utf8'), '版本一')
  assert.deepEqual(await readdir(cwd), [params.path])
})

test('跨块读取保留 UTF-8 原始标记，客户端核对对端写入回执', async t => {
  const { cwd, peer, params, call } = await sharedWorkspace(t)
  const text = '\ufeff' + '读写'.repeat(6000)
  await writeFile(join(cwd, params.path), text)
  const result = await remoteFile(call, peer, 'file.read', params)
  assert.equal(result.text, text)
  assert.equal(result.sha256, sha256(text))
  const wrongReceipt = async (...args) => args[1] === 'transfer.commit' ? { size: 0, sha256: sha256('') } : call(...args)
  await assert.rejects(remoteFile(wrongReceipt, peer, 'file.write', { ...params, text: '新内容', expected_sha256: result.sha256 }),
    { code: 'TRANSFER_INVALID' })
})

test('工作区绑定后 remoteFile 只通过分块传输读取和写入', async t => {
  const root = await fixture()
  t.after(() => rm(root, { recursive: true, force: true }))
  const workspaces = createWorkspaces()
  const session = { sessionId: 'session-workspace-test', cwd: root }
  const peer = 'dev_peer_workspace_test'
  const [{ workspace_id: workspaceId }] = (await workspaces.available(session)).workspaces
  await workspaces.bind(peer, session, { workspace_id: workspaceId, write: true })
  const call = (deviceId, method, params) => method.startsWith('transfer.')
    ? workspaces.transfer(deviceId, method, params)
    : workspaces.file(deviceId, method, params)

  const original = await remoteFile(call, peer, 'file.read', { session_id: session.sessionId, workspace_id: workspaceId, path: 'report.txt' })
  assert.equal(original.text, '原始正文')
  assert.equal(original.size, Buffer.byteLength('原始正文'))

  const next = '修改后的正文'
  const result = await remoteFile(call, peer, 'file.write', {
    session_id: session.sessionId, workspace_id: workspaceId, path: 'report.txt',
    expected_sha256: original.sha256, text: next,
  })
  assert.equal(result.size, Buffer.byteLength(next))
  assert.equal(await readFile(join(root, 'report.txt'), 'utf8'), next)

  await assert.rejects(() => remoteFile(call, peer, 'file.write', {
    session_id: session.sessionId, workspace_id: workspaceId, path: 'report.txt',
    expected_sha256: original.sha256, text: '过期正文',
  }), error => error.code === 'FILE_CHANGED')
})

test('只在同一设备有权读的工作区查找相对路径，多个候选要求手动选择', async t => {
  const temp = await realpath(tmpdir())
  const root = await realpath(await mkdtemp(join(temp, 'dsh-companion-find-')))
  assert.equal(dirname(root), temp)
  t.after(() => rm(root, { recursive: true, force: true }))
  const peer = 'dev_peer_workspace_test'
  const otherDevice = 'dev_other_workspace_test'
  const workspaces = createWorkspaces()
  const shared = new Set()
  const approved = (owner, id) => owner === peer && shared.has(id)
  const path = 'report.txt'

  async function bind(name, { content, owner = peer, share = true } = {}) {
    const cwd = join(root, name)
    await mkdir(cwd)
    if (content !== undefined) await writeFile(join(cwd, path), content)
    const session_id = 'session-' + name
    const session = { sessionId: session_id, cwd }
    const [{ workspace_id }] = (await workspaces.available(session)).workspaces
    await workspaces.bind(owner, session, { workspace_id, write: false })
    if (share) shared.add(session_id)
    return { session_id, workspace_id }
  }

  const primary = await bind('primary')
  const other = await bind('other', { content: '已授权工作区' })
  const hidden = await bind('hidden', { content: '未共享会话', share: false })
  await bind('binary', { content: Buffer.from([0xff]) })
  await bind('outside', { owner: otherDevice, content: '另一台设备的授权' })
  const params = { ...primary, path }
  for (const method of ['file.read', 'file.stat', 'file.write']) {
    await assert.rejects(workspaces.file(peer, method, params), { code: 'FILE_NOT_FOUND' })
  }
  assert.deepEqual(await workspaces.findRead(peer, params, approved), { ...other, name: 'other' })
  const duplicate = { sessionId: 'session-duplicate', cwd: join(root, 'other') }
  await workspaces.bind(peer, duplicate, { workspace_id: other.workspace_id, write: false })
  shared.add(duplicate.sessionId)
  assert.deepEqual(await workspaces.findRead(peer, params, approved), { ...other, name: 'other' })
  workspaces.revoke(peer, duplicate.sessionId)
  await assert.rejects(workspaces.findRead(peer, { ...params, path: '../report.txt' }, approved), { code: 'PATH_INVALID' })
  shared.add(hidden.session_id)
  await assert.rejects(workspaces.findRead(peer, params, approved), { code: 'FILE_AMBIGUOUS' })
  shared.delete(hidden.session_id)
  workspaces.revoke(peer, other.session_id)
  await assert.rejects(workspaces.findRead(peer, params, approved), { code: 'FILE_NOT_FOUND' })
})
