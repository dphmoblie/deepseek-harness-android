import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createManager } = require('../android/app/src/main/assets/support/plugin-manager.cjs')
const { createManager: createHarness } = require('../android/app/src/main/assets/support/harness-packages.cjs')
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
  const host = version => {
    write('opt/dsh/package.json', { dependencies: { '@deepseek-ai/dsh': version } })
    write('opt/dsh/node_modules/@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', version })
  }
  host(a)
  const archives = new Map()
  const releases = ['1.0.0', '2.0.0', '3.0.0'].map((version, i) => {
    write('package/package.json', { name: id, version, engines: { dsh: opts.range ?? '>=0.2.2-rc.1 <0.5.0-0', node: opts.engineNode },
      dsh: { bundle: { patch: './cordis.patch.json' }, engines: { dsh: opts.nested ?? '*' } },
      peerDependencies: { '@deepseek-ai/dsh': '>=0.2.2-rc.1', ...opts.peers } })
    write('package/cordis.patch.json', [])
    const file = path.join(root, 'archive.tgz')
    tar.c({ cwd: root, file, gzip: true, sync: true }, ['package/package.json', 'package/cordis.patch.json'])
    const bytes = fs.readFileSync(file)
    archives.set(version, bytes)
    return { id, version, hosts: [a, b, c].slice(0, i + 1), dependencies: [], bytes: bytes.length, node: opts.node,
      integrity: 'sha512-' + crypto.createHash('sha512').update(bytes).digest('base64') }
  })
  let downloads = 0
  const manager = () => createManager(root, undefined, JSON.parse, undefined, { storeOptions: {
    catalog: { releases, dependencies: [], plugins: { [id]: { serverImports: opts.serverImports ?? [] } } }, tar, semver, download: row => {
      downloads++
      const data = archives.get(row.version)
      return opts.corrupt ? Buffer.alloc(data.length) : data
    },
  } })
  const run = (action, version, target = a) => manager().manageStore(action, id, version + '.0.0', target)
  const home = path.join(root, 'root/.dsh-mobile/plugin-manager')
  const active = path.join(root, 'root/.dsh/profiles/node_modules', id)
  return { root, manager, run, host, write, profile, home, active, downloads: () => downloads }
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
      const meta = catalog.plugins[r.id]
      assert.match(meta.repository, /^[a-z0-9-]+\/[a-z0-9_.-]+$/i)
      for (const name of meta.serverImports) assert.match(name, /^@deepseek-ai\/(?:dsh-[a-z0-9-]+|cordis)$/)
      if (r.react) assert.ok(semver.validRange(r.react))
      if (r.node) assert.ok(semver.validRange(r.node))
      for (const name of r.dependencies) assert.equal(catalog.dependencies.filter(d => d.id === name).length, 1)
    }
  }
})

test('Node 下界不符时安装不发请求，仍可预下载；实际声明必须与目录一致', async t => {
  const high = '>=999.0.0'
  const old = fixture(t, { node: high, engineNode: high })
  assert.equal(old.manager().list().store.node, process.versions.node)
  await assert.rejects(old.run('install', 2, b), /PLUGIN_ENGINE_UNSUPPORTED/)
  assert.equal(old.downloads(), 0)
  await old.run('download', 2, b)
  assert.equal(old.manager().list().store.downloads.length, 1)
  assert.equal(old.manager().list().plugins.length, 0)
  const mismatched = fixture(t, { node: '>=20.0.0', engineNode: '>=21.0.0' })
  await assert.rejects(mismatched.run('install', 1), /PLUGIN_STORE_INTEGRITY/)
  assert.equal(mismatched.manager().list().plugins.length, 0)
  const compatible = fixture(t, { node: '>=20.0.0', engineNode: '>=20.0.0' })
  await compatible.run('install', 1)
  assert.equal(compatible.manager().checkCompatibility().checked, 1)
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
  assert.equal(fs.readdirSync(path.join(home, 'versions')).length, 1)
  assert.equal(fs.existsSync(path.join(home, 'transaction.json')), false)
  fs.writeFileSync(index, '{}')
  assert.throws(() => manager().pruneVersions(), /PLUGIN_CONFIG_INVALID/)
})

test('真实接链流程按绑定切换，预发布范围与安装时一致，复核只读且不把私有依赖提升到宿主', async t => {
  const tools = '@deepseek-ai/dsh-tools'
  const { root, run, manager, active, write, host, profile } = fixture(t, { nested: '>=0.2.2-rc.3', serverImports: [tools] })
  const setHost = version => {
    host(version)
    write(`opt/dsh/node_modules/${tools}/package.json`, { name: tools, version })
    createHarness(root).prepare()
  }
  setHost(a)
  await run('install', 1)
  const first = fs.realpathSync(active)
  await run('install', 2, b)
  manager().checkpoint()
  setHost(b)
  manager().recover({ beforeRepair: true })
  manager().repair()
  assert.equal(manager().checkCompatibility().checked, 1)
  const local = path.resolve(fs.realpathSync(active), '../..')
  assert.equal(fs.realpathSync(path.join(local, tools)), path.join(root, 'opt/dsh/node_modules', tools))
  assert.equal(fs.existsSync(path.join(root, 'root/.dsh/profiles/node_modules', tools)), false)
  const saved = fs.readFileSync(profile)
  fs.unlinkSync(path.join(local, tools))
  assert.throws(() => manager().checkCompatibility(), /PLUGIN_DEPENDENCY_UNSUPPORTED/)
  assert.equal(fs.existsSync(path.join(local, tools)), false)
  assert.deepEqual(fs.readFileSync(profile), saved)
  manager().repair()
  assert.equal(manager().checkCompatibility().checked, 1)
  setHost(a)
  manager().repair()
  assert.equal(fs.realpathSync(active), first)
  assert.equal(manager().checkCompatibility().checked, 1)
})

test('预览目标的依赖只在真正挂载时判定，依赖不符不改当前链接，回退后仍可启动', async t => {
  const { run, host, active, write, profile, manager } = fixture(t, { peers: { react: '^18.2.0' } })
  const react = version => write('opt/dsh/node_modules/react/package.json', { name: 'react', version })
  react('18.3.1')
  assert.equal(manager().list().store.react, '18.3.1')
  await run('install', 1)
  await run('install', 2, b)
  const original = fs.realpathSync(active)
  const config = fs.readFileSync(profile)
  host(b); react('19.3.1')
  assert.throws(() => manager().repair(), /PLUGIN_DEPENDENCY_UNSUPPORTED/)
  assert.deepEqual(fs.readFileSync(profile), config)
  assert.equal(fs.realpathSync(active), original)
  host(a); react('18.3.1'); manager().repair()
  assert.equal(manager().checkCompatibility().checked, 1)
})

test('安全停用同步版本页索引，坏依赖不会阻断启动也不能直接重新启用', async t => {
  const tools = '@deepseek-ai/dsh-tools'
  const { run, home, write, manager } = fixture(t, { serverImports: [tools] })
  const dep = write(`opt/dsh/node_modules/${tools}/package.json`, { name: tools, version: a })
  await run('install', 1)
  const enabled = () => JSON.parse(fs.readFileSync(path.join(home, 'store-v1.json'))).copies[0].enabled
  manager().disableThirdParty()
  assert.equal(enabled(), false)
  fs.writeFileSync(dep, JSON.stringify({ name: tools, version: b }))
  manager().repair()
  assert.equal(manager().checkCompatibility().checked, 0)
  assert.throws(() => manager().setEnabled(id, true), /PLUGIN_DEPENDENCY_UNSUPPORTED/)
  assert.equal(enabled(), false)
  fs.writeFileSync(dep, JSON.stringify({ name: tools, version: a }))
  manager().setEnabled(id, true)
  assert.equal(enabled(), true)
})

test('下载不回填旧快照，不写安装账本；同长坏缓存会重下，过期页面不发请求', async t => {
  const { manager, run, home, downloads, profile } = fixture(t)
  await run('install', 1)
  const ledger = path.join(home, 'installed-lock.json')
  const original = fs.readFileSync(ledger)
  const rebuilt = JSON.stringify({ dsh: { profile: { bundles: [] } } })
  fs.writeFileSync(profile, rebuilt)
  const archives = path.join(home, 'archives')
  const file = path.join(archives, fs.readdirSync(archives)[0])
  fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size))
  assert.equal(manager().list().store.downloads.length, 0)
  await assert.rejects(manager().manageStore('download', id, '1.0.0', a, b), /PLUGIN_STORE_STALE/)
  assert.equal(downloads(), 1)
  await run('download', 1)
  assert.equal(downloads(), 2)
  assert.equal(manager().list().store.downloads.length, 1)
  assert.deepEqual(fs.readFileSync(ledger), original)
  assert.equal(fs.readFileSync(profile, 'utf8'), rebuilt)
})

test('未提交的切换事务在新进程中恢复原版本、禁用状态和非商店配置', async t => {
  const { manager, run, home, active, profile } = fixture(t)
  fs.writeFileSync(profile, JSON.stringify({ dsh: { profile: { bundles: [] } }, other: 7 }))
  await run('install', 1)
  manager().setEnabled(id, false)
  const previous = fs.realpathSync(active)
  const journal = path.join(home, 'transaction.json')
  const unlink = fs.unlinkSync
  const rename = fs.renameSync
  const noCommit = t.mock.method(fs, 'unlinkSync', file => {
    if (file === journal) throw new Error('中断')
    return unlink(file)
  })
  const noReplay = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === active) throw new Error('中断')
    return rename(from, to)
  })
  await assert.rejects(run('install', 2), /中断/)
  noCommit.mock.restore(); noReplay.mock.restore()
  assert.ok(fs.existsSync(journal))
  assert.throws(() => manager().pruneVersions(), /PLUGIN_RECOVERY_FAILED/)
  manager().recover()
  assert.equal(fs.existsSync(journal), false)
  assert.equal(fs.realpathSync(active), previous)
  const result = manager().list()
  assert.equal(result.store.copies.length, 1)
  assert.equal(result.plugins[0].enabled, false)
  assert.equal(JSON.parse(fs.readFileSync(profile)).other, 7)
})

test('实时市场 npm 插件支持按不同 DSH 宿主多版本绑定、切换自动同步、同宿主数据隔离与原生扩展拒绝', async t => {
  const { root, profile, host, write } = fixture(t)
  const liveId = 'community-live-demo'
  const liveActive = path.join(root, 'root/.dsh/profiles/node_modules', liveId)
  write('opt/dsh/node_modules/@deepseek-ai/dsh-tools/package.json', { name: '@deepseek-ai/dsh-tools', version: a })
  const writeLivePkg = (dir, version, { dshRange, hasNative = false, extraDep = null } = {}) => {
    const pkgDir = path.join(dir, 'node_modules', liveId)
    fs.mkdirSync(pkgDir, { recursive: true })
    fs.writeFileSync(path.join(pkgDir, 'cordis.patch.json'), '[]')
    fs.writeFileSync(path.join(pkgDir, 'index.js'), 'export const ok = true\n')
    const pkg = {
      name: liveId,
      version,
      dsh: { bundle: { patch: ['./cordis.patch.json'] } },
      engines: dshRange ? { dsh: dshRange } : {},
      peerDependencies: { '@deepseek-ai/dsh-tools': '*' },
    }
    if (extraDep) {
      pkg.dependencies = { [extraDep]: '1.0.0' }
      const depDir = path.join(dir, 'node_modules', extraDep)
      fs.mkdirSync(depDir, { recursive: true })
      fs.writeFileSync(path.join(depDir, 'package.json'), JSON.stringify({ name: extraDep, version: '1.0.0' }))
    }
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify(pkg))
    if (hasNative) fs.writeFileSync(path.join(pkgDir, 'addon.node'), 'ELF')
  }
  const installStub = (spec, dir) => {
    if (spec === `${liveId}@1.0.0`) writeLivePkg(dir, '1.0.0', { dshRange: '>=0.2.2-rc.1 <0.3.0-0', extraDep: 'tiny-helper' })
    else if (spec === `${liveId}@1.1.0`) writeLivePkg(dir, '1.1.0', { dshRange: '>=0.2.2-rc.1 <0.3.0-0' })
    else if (spec === `${liveId}@2.0.0`) writeLivePkg(dir, '2.0.0', { dshRange: '>=0.3.0-rc.1' })
    else if (spec === `${liveId}@9.9.9`) writeLivePkg(dir, '9.9.9', { dshRange: '>=0.2.2-rc.1', hasNative: true })
    else throw new Error('unexpected spec ' + spec)
  }
  const mgr = () => createManager(root, installStub, JSON.parse, undefined, { storeOptions: { tar, semver } })

  // 1. 拒绝含 .node 原生二进制扩展的实时插件
  await assert.rejects(mgr().manageStore('live-install', liveId, '9.9.9', a, a), /PLUGIN_NATIVE_UNSUPPORTED/)
  assert.equal(fs.existsSync(liveActive), false)

  // 2. 在宿主 a 安装 1.0.0，并写入用户数据
  await mgr().manageStore('live-install', liveId, '1.0.0', a, a)
  const v1Dir = fs.realpathSync(liveActive)
  fs.mkdirSync(path.join(v1Dir, 'data'), { recursive: true })
  fs.writeFileSync(path.join(v1Dir, 'data/state.json'), '{"v":1}')
  assert.equal(mgr().list().store.copies.find(c => c.id === liveId && c.selected).source, 'npm')

  // 3. 在宿主 a 升级到 1.1.0：数据迁移过去；再切回 1.0.0 不反向覆盖旧数据
  await mgr().manageStore('live-install', liveId, '1.1.0', a, a)
  const v11Dir = fs.realpathSync(liveActive)
  assert.equal(fs.readFileSync(path.join(v11Dir, 'data/state.json'), 'utf8'), '{"v":1}')
  fs.writeFileSync(path.join(v11Dir, 'data/state.json'), '{"v":11}')
  await mgr().manageStore('live-install', liveId, '1.0.0', a, a)
  assert.equal(fs.readFileSync(path.join(fs.realpathSync(liveActive), 'data/state.json'), 'utf8'), '{"v":1}')

  // 4. 锁定保护生效，解锁后可解绑或切换
  await mgr().manageStore('lock', liveId, '1.0.0', a, a)
  await assert.rejects(mgr().manageStore('live-install', liveId, '1.1.0', a, a), /PLUGIN_STORE_IN_USE/)
  await assert.rejects(mgr().manageStore('unbind', liveId, '1.0.0', a, a), /PLUGIN_STORE_IN_USE/)
  await mgr().manageStore('unlock', liveId, '1.0.0', a, a)

  // 5. 给宿主 b 预先绑定 2.0.0：不改宿主 a 的链接与配置
  await mgr().manageStore('live-install', liveId, '2.0.0', b, a)
  assert.equal(fs.realpathSync(liveActive), v1Dir)

  // 6. 切换当前 DSH 到宿主 b：repair/sync 自动把链接切到 2.0.0，验证通过
  host(b)
  write('opt/dsh/node_modules/@deepseek-ai/dsh-tools/package.json', { name: '@deepseek-ai/dsh-tools', version: b })
  mgr().repair()
  const v2Dir = fs.realpathSync(liveActive)
  assert.equal(JSON.parse(fs.readFileSync(path.join(v2Dir, 'package.json'), 'utf8')).version, '2.0.0')
  assert.equal(mgr().checkCompatibility().checked, 1)

  // 7. 切到未绑定任何版本的宿主 c：自动卸除不加载；切回宿主 a 自动恢复 1.0.0
  host(c)
  mgr().repair()
  assert.equal(fs.existsSync(liveActive), false)
  assert.deepEqual(JSON.parse(fs.readFileSync(profile, 'utf8')).dsh.profile.bundles, [])

  host(a)
  write('opt/dsh/node_modules/@deepseek-ai/dsh-tools/package.json', { name: '@deepseek-ai/dsh-tools', version: a })
  mgr().repair()
  assert.equal(fs.realpathSync(liveActive), v1Dir)
})
