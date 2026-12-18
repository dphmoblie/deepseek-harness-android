import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClientError, createWorkspace, parseArgs } from './windows-client.mjs'

async function workspaceFixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-windows-client-'))
  await mkdir(join(root, 'reports'))
  await writeFile(join(root, 'reports', 'summary.md'), '# 摘要\n', 'utf8')
  await writeFile(join(root, 'secret.bin'), Buffer.from([0, 1, 2]))
  return { root, workspace: createWorkspace(root, 'workspace-test') }
}

test('只列出选定工作区并拒绝路径穿越', async t => {
  const fixture = await workspaceFixture()
  t.after(() => rm(fixture.root, { recursive: true, force: true }))

  const listing = fixture.workspace.list('', 3, 20)
  assert.equal(listing.workspaceId, 'workspace-test')
  assert.ok(listing.entries.some(entry => entry.relativePath === 'reports/summary.md'))
  assert.throws(() => fixture.workspace.read('../outside.txt', 100), error => error instanceof ClientError && error.code === 'PATH_INVALID')
})

test('只读取文本白名单并拒绝二进制与超限文件', async t => {
  const fixture = await workspaceFixture()
  t.after(() => rm(fixture.root, { recursive: true, force: true }))

  const value = fixture.workspace.read('reports/summary.md', 100)
  assert.equal(value.content, '# 摘要\n')
  assert.equal(value.encoding, 'utf8')
  assert.throws(() => fixture.workspace.read('secret.bin', 100), error => error instanceof ClientError && error.code === 'FILE_TYPE_UNSUPPORTED')
  assert.throws(() => fixture.workspace.read('reports/summary.md', 1), error => error instanceof ClientError && error.code === 'FILE_TOO_LARGE')
})

test('工作区标识保持固定', async t => {
  const fixture = await workspaceFixture()
  t.after(() => rm(fixture.root, { recursive: true, force: true }))

  assert.equal(fixture.workspace.id, 'workspace-test')
})

test('只有显式启用后才能依据旧摘要替换现有 UTF-8 文本', async t => {
  const fixture = await workspaceFixture()
  t.after(() => rm(fixture.root, { recursive: true, force: true }))
  const path = 'reports/summary.md'
  const original = fixture.workspace.read(path, 100)
  const content = '# 更新摘要\n'
  const sha256 = createHash('sha256').update(content).digest('hex')

  assert.equal(parseArgs(['run']).workspace_write, undefined)
  assert.equal(parseArgs(['run', '--workspace-write']).workspace_write, true)
  assert.throws(() => parseArgs(['run', '--workspace-write', 'false']), { code: 'INVALID_INPUT' })
  assert.throws(() => fixture.workspace.replace(path, content, original.sha256, sha256), { code: 'WORKSPACE_WRITE_DISABLED' })
  const writable = createWorkspace(fixture.root, 'workspace-test', { writable: true })
  assert.deepEqual(writable.replace(path, content, original.sha256, sha256), {
    workspaceId: 'workspace-test', relativePath: path, bytes: Buffer.byteLength(content), sha256,
  })
  assert.throws(() => writable.replace(path, content, original.sha256, sha256), { code: 'FILE_CHANGED' })
  assert.throws(() => writable.replace(path, content, sha256, original.sha256), { code: 'FILE_DIGEST_MISMATCH' })
  assert.throws(() => writable.replace('reports/missing.txt', content, original.sha256, sha256), { code: 'FILE_NOT_FOUND' })
  assert.throws(() => writable.replace('reports/.hidden.txt', content, original.sha256, sha256), { code: 'FILE_TYPE_UNSUPPORTED' })
  assert.throws(() => writable.replace('../summary.md', content, original.sha256, sha256), { code: 'PATH_INVALID' })
  assert.equal(await readFile(join(fixture.root, path), 'utf8'), content)
  assert.deepEqual(await readdir(join(fixture.root, 'reports')), ['summary.md'])
})

test('替换拒绝通过目录链接访问工作区以外的文件', async t => {
  const fixture = await workspaceFixture()
  const outside = await mkdtemp(join(tmpdir(), 'dsh-windows-outside-'))
  t.after(async () => {
    await rm(fixture.root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  })
  const marker = join(outside, 'report.txt')
  await writeFile(marker, '保留原件', 'utf8')
  await symlink(outside, join(fixture.root, 'redirect'), process.platform === 'win32' ? 'junction' : 'dir')
  const digest = createHash('sha256').update('保留原件').digest('hex')
  const writable = createWorkspace(fixture.root, 'workspace-test', { writable: true })
  assert.throws(() => writable.replace('redirect/report.txt', '保留原件', digest, digest), { code: 'PATH_OUTSIDE_WORKSPACE' })
  assert.equal(await readFile(marker, 'utf8'), '保留原件')
})
