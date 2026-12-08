import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClientError, createWorkspace } from './windows-client.mjs'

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
