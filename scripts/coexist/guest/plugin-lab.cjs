'use strict'
// 只在实验盘上的随机目录中构造本地插件。不给管理器真实配置、网络或外部命令。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createManager } = require('./plugin-manager.cjs')

const read = file => fs.readFileSync(file, 'utf8')
const stat = file => fs.lstatSync(file, { bigint: true })
function checkGroup(dir, value) {
  const first = stat(dir + '/data/main')
  for (const name of ['/data/main', '/data/alias', '/storage/third']) {
    const file = dir + name
    const member = stat(file)
    assert.ok(member.isFile() && member.dev === first.dev && member.ino === first.ino)
    assert.equal(member.nlink, 3n)
    assert.equal(read(file), value)
  }
  assert.equal(stat(dir + '/storage/independent').nlink, 1n)
  assert.equal(read(dir + '/storage/independent'), 'abc')
  return first.ino
}

function run(root) {
  const name = 'demo-plugin'
  const profiles = root + '/root/.dsh/profiles'
  const entry = profiles + '/node_modules/' + name
  const profile = profiles + '/web/package.json'
  const version = () => JSON.parse(read(entry + '/package.json')).version
  function write(file, data) {
    assert.ok(path.resolve(file).startsWith(root + '/'))
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data), { flag: 'wx', mode: 0o600 })
  }
  function manager(release) {
    return createManager(root, (spec, stage) => {
      assert.equal(spec, name)
      const dir = stage + '/node_modules/' + name
      write(dir + '/package.json', { name, version: release, dsh: { bundle: { patch: './cordis.patch.json' } } })
      write(dir + '/cordis.patch.json', [{ insert: [{ id: 'child', name: 'demo-plugin/child' }] }])
      write(dir + '/index.js', 'module.exports = {}\n')
      if (release === '2.0.0') {
        write(dir + '/data/main', 'default')
        write(dir + '/storage/new', 'kept')
      }
    }, JSON.parse, undefined, { preserveHardlinks: true })
  }
  write(profile, { dsh: { profile: { bundles: [] } } })
  manager('1.0.0').importPackage(name)
  assert.equal(version(), '1.0.0')
  const old = fs.realpathSync(entry)
  write(old + '/data/main', 'abc')
  write(old + '/storage/independent', 'abc')
  fs.linkSync(old + '/data/main', old + '/data/alias')
  fs.linkSync(old + '/data/main', old + '/storage/third')
  const original = checkGroup(old, 'abc')
  console.log('COEX_LINKS')

  const update = manager('2.0.0')
  update.update(name)
  assert.equal(version(), '2.0.0')
  assert.notEqual(checkGroup(entry, 'abc'), original)
  assert.equal(read(entry + '/storage/new'), 'kept')
  fs.appendFileSync(entry + '/data/alias', '!')
  checkGroup(entry, 'abc!')
  assert.equal(checkGroup(old, 'abc'), original)
  console.log('COEX_UPDATED')

  update.rollback(name)
  assert.equal(fs.realpathSync(entry), old)
  assert.equal(version(), '1.0.0')
  assert.equal(checkGroup(entry, 'abc'), original)
  console.log('COEX_ROLLBACK')

  // 跨出受管目录的第四个名字必须拒绝迁移，不能把部分链接静默复制过去。
  const before = read(profile)
  fs.linkSync(old + '/data/main', root + '/outside')
  assert.throws(() => update.update(name), /PLUGIN_DATA_UNSAFE/)
  assert.equal(read(profile), before)
  assert.equal(fs.realpathSync(entry), old)
  assert.equal(stat(root + '/outside').ino, original)
  console.log('COEX_GUARDED')
}

try {
  assert.equal(process.getuid(), 1000)
  assert.match(read('/proc/self/status'), /^NoNewPrivs:\s+1$/m)
  assert.match(read('/proc/self/status'), /^CapEff:\s+0+$/m)
  // 内核会自动创建未启用的隧道接口；只允许回环启用，禁止设备网卡和其他活动接口。
  for (const nic of fs.readdirSync('/sys/class/net')) {
    if (nic === 'lo') continue
    assert.ok(['dummy0', 'sit0', 'tunl0'].includes(nic))
    const flags = read('/sys/class/net/' + nic + '/flags').trim()
    assert.match(flags, /^0x[0-9a-f]{1,8}$/i)
    assert.equal(Number(flags) & 1, 0)
  }
  assert.match(read('/proc/mounts'), /^\/dev\/vdb \/root ext4 /m)
  assert.ok(!fs.existsSync('/root/.dsh') && !fs.existsSync('/root/.coexist-v1'))
  const root = fs.mkdtempSync('/root/.pluginlab-')
  assert.match(root, /^\/root\/\.pluginlab-[A-Za-z0-9]{6}$/)
  try { run(root) } finally { fs.rmSync(root, { recursive: true }) }
} catch {
  // 只由 PID 1 回报统一失败，不透传路径、堆栈或原始错误。
  process.exitCode = 1
}
