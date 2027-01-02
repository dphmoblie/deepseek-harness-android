import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createManager } = require('../android/app/src/main/assets/support/plugin-manager.cjs')
const catalog = require('../android/app/src/main/assets/support/plugin-store.json')
// 与访客一样从 npm 本身解析，不额外下载依赖或执行插件代码。
const bin = path.dirname(process.execPath)
const npm = createRequire(process.env.npm_execpath?.endsWith('npm-cli.js') ? process.env.npm_execpath :
  path.resolve(bin, process.platform === 'win32' ? '.' : '../lib', 'node_modules/npm/bin/npm-cli.js'))
const tar = npm('tar')
const semver = npm('semver')
const id = '@demo/plugin'
const a = '0.2.2-rc.5', b = '0.3.0-rc.4', c = '0.4.0-rc.2'

function fixture(t, opts = {}) {
  const base = fs.realpathSync(os.tmpdir())
  const root = fs.realpathSync(fs.mkdtempSync(path.join(base, 'plugin-store-')))
  t.after(() => {
    assert.equal(path.dirname(root), base)
    assert.match(path.basename(root), /^plugin-store-[a-zA-Z0-9]{6}$/)
    assert.equal(fs.realpathSync(root), root)
    fs.rmSync(root, { recursive: true })
  })
  const write = (name, obj) => {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(obj))
    return file
  }
  const profile = write('root/.dsh/profiles/web/package.json', { dsh: { profile: { bundles: [] } } })
  const host = version => write('opt/dsh/node_modules/@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', version })
  host(a)
  const archives = new Map()
  const releases = ['1.0.0', '2.0.0', '3.0.0'].map((version, i) => {
    write('package/package.json', { name: id, version, engines: { dsh: opts.range ?? '>=0.2.2-rc.1 <0.5.0-0' },
      dsh: { ...(opts.dshEngine ? { engines: { dsh: opts.dshEngine } } : {}), bundle: { patch: './cordis.patch.json' } },
      peerDependencies: { '@deepseek-ai/dsh': '>=0.2.2-rc.1' } })
    write('package/cordis.patch.json', [])
    const file = path.join(root, 'archive.tgz')
    tar.c({ cwd: root, file, gzip: true, sync: true }, ['package/package.json', 'package/cordis.patch.json'])
    const bytes = fs.readFileSync(file)
    archives.set(version, bytes)
    return { id, version, hosts: [a, b, c].slice(0, i + 1), dependencies: [], bytes: bytes.length,
      integrity: 'sha512-' + crypto.createHash('sha512').update(bytes).digest('base64') }
  })
  let downloads = 0
  const manager = () => createManager(root, undefined, JSON.parse, undefined, { storeOptions: {
    catalog: { releases, dependencies: [] }, tar, semver, download: row => {
      downloads++
      const data = archives.get(row.version)
      return opts.corrupt ? Buffer.alloc(data.length) : data
    },
  } })
  const run = (action, version, target = a) => manager().manageStore(action, id, version + '.0.0', target)
  const home = path.join(root, 'root/.dsh-mobile/plugin-manager')
  const active = path.join(root, 'root/.dsh/profiles/node_modules', id)
  return { manager, run, host, write, profile, home, active, downloads: () => downloads }
}

test('商店目录每个版本有唯一标识、固定摘要、明确宿主和锁定的普通依赖', () => {
  const keys = new Set()
  for (const r of [...catalog.releases, ...catalog.dependencies]) {
    assert.match(r.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/)
    assert.ok(r.bytes > 0 && r.bytes <= 8 * 1024 * 1024)
    assert.ok(semver.valid(r.version))
    assert.ok(!keys.has(r.id + '@' + r.version))
    keys.add(r.id + '@' + r.version)
    if (r.hosts) {
      assert.ok(r.hosts.length && r.hosts.every(v => semver.valid(v)))
      assert.doesNotMatch(r.id, /^@deepseek-ai\//)
      for (const name of r.dependencies) assert.equal(catalog.dependencies.filter(d => d.id === name).length, 1)
    }
  }
})

test('预下载不改当前清单，三个宿主往返加载各自的版本，清理不会误删', async t => {
  const { manager, run, host, profile, downloads } = fixture(t)
  const original = fs.readFileSync(profile)
  await run('download', 3, c)
  await run('install', 3, c)
  await run('install', 2, b)
  assert.deepEqual(fs.readFileSync(profile), original)
  assert.equal(manager().list().plugins.length, 0)
  await run('install', 1)
  manager().setEnabled(id, false)
  for (const [v, expected] of [[b, '2.0.0'], [c, '3.0.0'], [a, '1.0.0'], [b, '2.0.0']]) {
    host(v)
    manager().repair()
    const result = manager().list()
    assert.equal(result.plugins.length, 1)
    assert.equal(result.plugins[0].version, expected)
    assert.equal(result.plugins[0].enabled, v !== a)
    assert.equal(result.store.copies.length, 3)
    assert.equal(manager().pruneVersions().kept, 3)
    manager().checkCompatibility()
  }
  assert.equal(downloads(), 3)
})

test('同一宿主锁定、切换旧版、数据隔离与解除绑定，下载缓存跨宿主复用', async t => {
  const { run, active, manager, downloads, host } = fixture(t)
  await run('install', 2)
  fs.mkdirSync(path.join(active, 'data'))
  const file = path.join(active, 'data/state')
  fs.writeFileSync(file, '旧值')
  await run('lock', 2)
  await assert.rejects(run('install', 3), /PLUGIN_STORE_IN_USE/)
  await assert.rejects(run('unbind', 2), /PLUGIN_STORE_IN_USE/)
  assert.throws(() => manager().update(id), /PLUGIN_STORE_IN_USE/)
  assert.throws(() => manager().rollback(id), /PLUGIN_STORE_IN_USE/)
  await run('unlock', 2)
  await run('install', 3)
  assert.equal(fs.readFileSync(file, 'utf8'), '旧值')
  fs.writeFileSync(file, '新值')
  await run('install', 2)
  assert.equal(fs.readFileSync(file, 'utf8'), '旧值')
  await run('install', 2, b)
  assert.equal(downloads(), 2)
  host(b); manager().repair()
  assert.equal(fs.existsSync(file), false)
  await run('unbind', 2, b)
  assert.equal(manager().list().plugins.length, 0)
  await assert.rejects(run('remove', 2, b), /PLUGIN_STORE_IN_USE/)
  host(a); manager().repair()
  assert.equal(fs.readFileSync(file, 'utf8'), '旧值')
  await run('remove', 3)
  assert.deepEqual(manager().list().store.downloads.map(r => r.version), ['2.0.0'])
})

test('无绑定的宿主不加载，链接丢失按绑定恢复而非按下载日期恢复', async t => {
  const { run, manager, active, host } = fixture(t)
  await run('install', 1)
  await run('install', 2, b)
  fs.unlinkSync(active)
  manager().repair()
  assert.equal(manager().list().plugins[0].version, '1.0.0')
  host(c); manager().repair()
  assert.equal(manager().list().plugins.length, 0)
  host(a); manager().repair()
  assert.equal(manager().list().plugins[0].version, '1.0.0')
})

test('无匹配、冒充官方包、未知操作、无效版本、摘要错误都不会装入插件', async t => {
  const { run, manager, downloads } = fixture(t, { corrupt: true })
  await assert.rejects(run('install', 1, c), /PLUGIN_ENGINE_UNSUPPORTED/)
  await assert.rejects(manager().manageStore('install', '@deepseek-ai/dsh', '1.0.0', a), /PLUGIN_PROTECTED/)
  await assert.rejects(run('exec', 1), /PLUGIN_INPUT_INVALID/)
  await assert.rejects(run('install', '../'), /PLUGIN_INPUT_INVALID/)
  assert.equal(downloads(), 0)
  await assert.rejects(run('install', 1), /PLUGIN_STORE_INTEGRITY/)
  assert.equal(manager().list().plugins.length, 0)
})

test('发布包自身范围不兼容时，目录命中也拒绝生效', async t => {
  const { run, manager } = fixture(t, { range: '>=0.4.0' })
  await assert.rejects(run('install', 1), /PLUGIN_ENGINE_UNSUPPORTED/)
  assert.equal(manager().list().plugins.length, 0)
})

test('切换时写索引失败，恢复链接和清单，损坏的索引禁止清理', async t => {
  const { run, manager, home } = fixture(t)
  await run('install', 1)
  const rename = fs.renameSync
  let once = true
  const index = path.join(home, 'store-v1.json')
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (once && to === index) { once = false; throw new Error('写入中断') }
    return rename(from, to)
  })
  await assert.rejects(run('install', 2), /写入中断/)
  mock.mock.restore()
  assert.equal(manager().list().plugins[0].version, '1.0.0')
  assert.equal(manager().list().store.copies.length, 1)
  assert.equal(fs.existsSync(path.join(home, 'transaction.json')), false)
  fs.writeFileSync(index, '{}')
  assert.throws(() => manager().pruneVersions(), /PLUGIN_CONFIG_INVALID/)
})

test('首次商店安装写索引失败后不残留空索引与孤儿目录，切换宿主后商店仍可用', async t => {
  const { run, manager, home, host } = fixture(t)
  const index = path.join(home, 'store-v1.json')
  const rename = fs.renameSync
  let once = true
  const mock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (once && to === index) { once = false; throw new Error('首装中断') }
    return rename(from, to)
  })
  await assert.rejects(run('install', 1), /首装中断/)
  mock.mock.restore()
  assert.equal(fs.existsSync(path.join(home, 'transaction.json')), false)
  assert.equal(fs.existsSync(index), false)
  assert.deepEqual(fs.existsSync(path.join(home, 'versions')) ? fs.readdirSync(path.join(home, 'versions')) : [], [])
  host(b)
  manager().repair()
  await run('install', 2, b)
  assert.equal(manager().list().plugins[0].version, '2.0.0')
})

test('预发布宿主上 ^ / ~ 范围兼容校验不误杀且快照令牌过期时回滚不死锁', async t => {
  const { run, manager, home } = fixture(t, { range: '^0.2.2-rc.1', dshEngine: '^0.2.2-rc.1' })
  await run('install', 1)
  // 模拟 dsh.engines.dsh 声明 ^0.2.2-rc.1 的已启用插件通过 checkCompatibility 门禁。
  assert.equal(manager().checkCompatibility().checked, 1)
  // 模拟事务中断后又经历运行盘重建（profiles/web/package.json 丢失 stateToken）：recover 不得因 refreshState 失败而死锁。
  const index = JSON.parse(fs.readFileSync(path.join(home, 'store-v1.json'), 'utf8'))
  const profilePath = path.resolve(home, '../../.dsh/profiles/web/package.json')
  const pkg = JSON.parse(fs.readFileSync(profilePath, 'utf8'))
  delete pkg.dshMobile.stateToken
  fs.writeFileSync(profilePath, JSON.stringify(pkg, null, 2))
  fs.writeFileSync(
    path.join(home, 'transaction.json'),
    JSON.stringify({ store: { index, rows: [{ id, position: 0, enabled: true }], hadIndex: true }, entries: [] }),
  )
  manager().recover()
  assert.equal(fs.existsSync(path.join(home, 'transaction.json')), false)
})
