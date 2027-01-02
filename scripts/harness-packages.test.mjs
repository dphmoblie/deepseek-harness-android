import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
const require = createRequire(import.meta.url)
const { version, verifyLock, fingerprint, createManager } = require('../android/app/src/main/assets/support/harness-packages.cjs')
const { createManager: createPlugins } = require('../android/app/src/main/assets/support/plugin-manager.cjs')
const integrity = 'sha512-' + 'a'.repeat(86) + '=='
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-versions-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (relative, value) => {
    const target = path.join(root, relative)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value))
  }
  return { root, write }
}
function lock() {
  return { packages: { '': {}, 'node_modules/@deepseek-ai/dsh': { version: '0.2.1-rc.2', resolved: 'https://registry.npmjs.org/@deepseek-ai/dsh/-/dsh-0.2.1-rc.2.tgz', integrity } } }
}
test('版本参数拒绝范围、Shell 注入与路径穿越', () => {
  assert.equal(version('0.2.1-rc.2'), '0.2.1-rc.2')
  for (const value of ['../x', 'latest', '^0.2.1', '0.2.1;id', '--version', '01.2.3', '1.2.3/evil', '1.2.3\n', '1'.repeat(100)]) assert.throws(() => version(value))
})
test('锁文件拒绝来源替换、摘要变化和第二套核心版本', () => {
  verifyLock(lock(), '0.2.1-rc.2', integrity)
  const wrong = lock()
  wrong.packages['node_modules/@deepseek-ai/dsh'].resolved = 'https://example.com/a.tgz'
  assert.throws(() => verifyLock(wrong, '0.2.1-rc.2', integrity), /HARNESS_PACKAGE_INVALID/u)
  assert.throws(() => verifyLock(lock(), '0.2.1-rc.2', 'sha512-' + 'b'.repeat(86) + '=='), /HARNESS_INTEGRITY_INVALID/u)
  const duplicate = lock()
  duplicate.packages['node_modules/another/node_modules/@deepseek-ai/dsh-tools'] = { ...duplicate.packages['node_modules/@deepseek-ai/dsh'], version: '0.2.0-rc.2' }
  assert.throws(() => verifyLock(duplicate, '0.2.1-rc.2', integrity), /HARNESS_DEPENDENCY_MISMATCH/u)
})
test('离线校验检测包内容变化，额外插件和 ready 元数据不改变安装摘要', t => {
  const { root, write } = fixture(t)
  write('node_modules/package/index.js', 'original')
  const original = fingerprint(root)
  write('ready.json', { runtime: 'new-runtime' })
  write('node_modules/plugin/index.js', '用户新装插件')
  assert.equal(fingerprint(root, original.files).sha256, original.sha256)
  write('node_modules/package/index.js', 'changed')
  assert.notEqual(fingerprint(root, original.files).sha256, original.sha256)
  assert.throws(() => fingerprint(root, ['../escape']), /HARNESS_PATH_INVALID/u)
})
test('目录管理拒绝符号链接逃逸，保留外部文件', t => {
  const { root, write } = fixture(t)
  write('outside/keep.txt', 'keep')
  fs.mkdirSync(path.join(root, 'root/.dsh-mobile'), { recursive: true })
  fs.symlinkSync(path.join(root, 'outside'), path.join(root, 'root/.dsh-mobile/harness-versions'), 'junction')
  assert.throws(() => createManager(root), /HARNESS_PATH_INVALID/u)
  assert.equal(fs.readFileSync(path.join(root, 'outside/keep.txt'), 'utf8'), 'keep')
})
test('安装失败只清理本次暂存，不触碰旧版本、会话、插件与密钥', t => {
  const { root, write } = fixture(t)
  write('root/.dsh/sessions/session.json', '会话')
  write('root/.dsh/.credentials.yaml', '测试占位，不是真实凭据')
  write('root/.dsh-mobile/plugin-manager/user-data.json', '插件数据')
  write('opt/dsh-bundled/package.json', { dependencies: {} })
  const calls = []
  const manager = createManager(root, (bin, args, options) => { calls.push({ bin, args, options }); return { status: 1 } })
  assert.throws(() => manager.install('0.2.1-rc.2', integrity), /HARNESS_INSTALL_FAILED/u)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].args.includes('--ignore-scripts'))
  assert.equal(calls[0].args.includes('--legacy-peer-deps'), false)
  assert.equal(calls[0].options.shell, undefined)
  assert.deepEqual(Object.keys(calls[0].options.env).sort(), ['HOME', 'LANG', 'NODE_OPTIONS', 'PATH', 'TMPDIR'])
  assert.deepEqual(fs.readdirSync(path.join(root, 'root/.dsh-mobile/harness-versions/versions')), [])
  assert.equal(fs.readFileSync(path.join(root, 'root/.dsh/sessions/session.json'), 'utf8'), '会话')
  assert.equal(fs.readFileSync(path.join(root, 'root/.dsh-mobile/plugin-manager/user-data.json'), 'utf8'), '插件数据')
  assert.ok(fs.existsSync(path.join(root, 'root/.dsh/.credentials.yaml')))
})
test('profile 重新接链支持 pnpm 隔离布局并保留用户插件和配置', t => {
  const { root, write } = fixture(t)
  write('opt/dsh/package.json', { dependencies: { '@deepseek-ai/dsh': '0.2.1-rc.2' } })
  write('opt/dsh/node_modules/.pnpm/dsh/node_modules/@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', dependencies: { '@deepseek-ai/dsh-tools': '0.2.1-rc.2' } })
  write('opt/dsh/node_modules/.pnpm/dsh/node_modules/@deepseek-ai/dsh-tools/package.json', { name: '@deepseek-ai/dsh-tools' })
  fs.mkdirSync(path.join(root, 'opt/dsh/node_modules/@deepseek-ai'), { recursive: true })
  fs.symlinkSync(path.join(root, 'opt/dsh/node_modules/.pnpm/dsh/node_modules/@deepseek-ai/dsh'), path.join(root, 'opt/dsh/node_modules/@deepseek-ai/dsh'), 'junction')
  write('root/.dsh/profiles/web/package.json', { dsh: { profile: { bundles: ['custom-plugin'] } } })
  write('root/.dsh/profiles/web/node_modules/custom-plugin/data.json', '用户数据')
  createManager(root).prepare()
  assert.ok(fs.realpathSync(path.join(root, 'root/.dsh/profiles/node_modules/@deepseek-ai/dsh-tools')).endsWith('dsh-tools'))
  assert.equal(fs.readFileSync(path.join(root, 'root/.dsh/profiles/web/node_modules/custom-plugin/data.json'), 'utf8'), '用户数据')
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'root/.dsh/profiles/web/package.json'), 'utf8')).dsh.profile.bundles, ['custom-plugin'])
})

function downloadedPlugin(t, plugin = '@deepseek-ai/dsh-subagent-codex', core = '@deepseek-ai/dsh-tool-subagent') {
  const { root, write } = fixture(t)
  const version = '0.2.2-rc.5'
  const web = 'root/.dsh/profiles/web'
  const profile = { dependencies: { [plugin]: version }, dsh: { profile: { bundles: [plugin] } } }
  const bundle = { name: plugin, version, dependencies: { [core]: version }, dsh: { bundle: { patch: './cordis.patch.yml' } } }
  write('opt/dsh/package.json', { dependencies: { [core]: version } })
  write(`opt/dsh/node_modules/${core}/package.json`, { name: core, version })
  write(`opt/dsh/node_modules/${core}/index.js`, 'module.exports = Symbol()')
  write(`${web}/package.json`, profile)
  write(`${web}/node_modules/${plugin}/package.json`, bundle)
  write(`${web}/node_modules/${plugin}/cordis.patch.yml`, '[]')
  write(`${web}/node_modules/${core}/package.json`, { name: core, version })
  write(`${web}/node_modules/${core}/index.js`, 'module.exports = Symbol()')
  return { root, write, core, version, web, profile, plugin, bundle, manager: createManager(root) }
}

test('官方按需插件带来的浅层依赖与运行时共用同一实例，保留插件和用户配置', t => {
  for (const id of ['@deepseek-ai/dsh-subagent-codex', '@deepseek-ai/dsh-subagent-claude-code']) {
    const { root, web, core, profile, manager } = downloadedPlugin(t, id)
    const modules = path.join(root, web, 'node_modules')
    const entry = path.join(modules, id, 'package.json')
    const original = fs.readFileSync(entry)
    const active = path.join(root, 'opt/dsh/node_modules', core)
    assert.notEqual(fs.realpathSync(path.join(modules, core)), fs.realpathSync(active))
    const oldFile = path.join(modules, core, 'original.txt')
    fs.writeFileSync(oldFile, 'preserved')
    manager.prepare()
    manager.prepare()
    const backups = fs.readdirSync(modules).filter(name => name.startsWith('.dsh-shared-'))
    assert.equal(backups.length, 1)
    assert.equal(fs.readFileSync(path.join(modules, backups[0], path.basename(core), 'original.txt'), 'utf8'), 'preserved')
    assert.equal(createRequire(entry)(core), require(active))
    assert.deepEqual(fs.readFileSync(entry), original)
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, web, 'package.json'))), profile)
  }
})

test('不能借安装插件替换直接依赖、未声明的核心包、其他版本或不可信清单', t => {
  for (const kind of ['direct', 'undeclared', 'mismatch', 'invalid', 'fallback', 'bundle', 'local', 'unrelated']) {
    const { root, write, web, core, version, profile, bundle, plugin, manager } = downloadedPlugin(t, undefined,
      kind === 'unrelated' ? '@deepseek-ai/dsh-session' : undefined)
    if (kind === 'local') profile.dependencies[plugin] = 'file:./other'
    if (kind === 'direct') profile.dependencies[core] = version
    if (kind === 'undeclared') delete bundle.dependencies[core]
    if (kind === 'mismatch') bundle.dependencies[core] = '0.1.0'
    if (kind === 'invalid') bundle.name = 'other'
    if (kind === 'bundle') profile.dsh.profile.bundles.push(core)
    if (kind === 'fallback') write(`root/.dsh/profiles/node_modules/${core}/package.json`, { name: core, version })
    write(`${web}/package.json`, profile)
    write(`${web}/node_modules/${plugin}/package.json`, bundle)
    assert.throws(() => manager.prepare(), /HARNESS_PROFILE_CONFLICT/u, kind)
    assert.ok(fs.lstatSync(path.join(root, web, 'node_modules', core)).isDirectory(), kind)
  }
})

test('切到独立版再切回内置版：保留插件市场，核心包跟随当前版本，插件私有依赖不进入 profile', t => {
  const { root, write } = fixture(t)
  const core = '@deepseek-ai/dsh'
  const market = 'dshmarket'
  const profile = 'root/.dsh/profiles'
  write(`${profile}/web/package.json`, { dsh: { profile: { bundles: [market] } } })
  for (const [base, version] of [['opt/dsh', '0.2.2-rc.5'], ['opt/independent', '0.2.2-rc.4']]) {
    write(`${base}/package.json`, { dependencies: { [core]: version, ...(base === 'opt/dsh' ? { [market]: '1.73.14' } : {}) } })
    write(`${base}/node_modules/${core}/package.json`, { name: core, version })
  }
  write(`opt/dsh/node_modules/${market}/package.json`, {
    name: market, version: '1.73.14', dependencies: { 'market-private': '1.0.0' }, dsh: { bundle: { patch: './cordis.patch.json' } },
  })
  write(`opt/dsh/node_modules/${market}/cordis.patch.json`, [])
  write('opt/dsh/node_modules/market-private/package.json', { name: 'market-private', version: '1.0.0' })
  const modules = path.join(root, profile, 'node_modules')
  const active = path.join(root, 'opt/dsh')
  const bundled = path.join(root, 'opt/bundled')
  const independent = path.join(root, 'opt/independent')
  const plugins = () => createPlugins(root, undefined, JSON.parse)
  fs.mkdirSync(modules, { recursive: true })
  fs.symlinkSync(path.join(active, 'node_modules', market), path.join(modules, market), 'junction')
  assert.equal(plugins().checkpoint().preserved, 1)
  const preserved = fs.realpathSync(path.join(modules, market))
  const check = expected => {
    createManager(root).prepare()
    const manager = plugins()
    manager.repair()
    assert.equal(manager.checkCompatibility().checked, 1)
    assert.equal(fs.realpathSync(path.join(modules, market)), preserved)
    for (const base of [modules, path.join(root, profile, 'web/node_modules')]) {
      assert.equal(JSON.parse(fs.readFileSync(path.join(base, core, 'package.json'), 'utf8')).version, expected)
      assert.equal(fs.existsSync(path.join(base, 'market-private')), false)
    }
  }
  // 模拟 PRoot 把独立包临时挂到 /opt/dsh，profile 和插件保留区在挂载点外。
  fs.renameSync(active, bundled)
  fs.renameSync(independent, active)
  check('0.2.2-rc.4')
  assert.equal(plugins().checkpoint().preserved, 0)
  fs.renameSync(active, independent)
  fs.renameSync(bundled, active)
  check('0.2.2-rc.5')
  plugins().setEnabled(market, false)
  createManager(root).prepare()
  assert.equal(plugins().checkCompatibility().checked, 0)
  assert.equal(fs.realpathSync(path.join(modules, market)), preserved)
})

test('保留区不能冒充核心包，也不能用其他包或任意目录替代插件', t => {
  const { root, write } = fixture(t)
  const store = 'root/.dsh-mobile/plugin-manager/versions/12345678-1234-1234-1234-123456789abc/node_modules'
  write('root/.dsh/profiles/web/package.json', { dsh: { profile: { bundles: ['@deepseek-ai/dsh', 'dshmarket'] } } })
  for (const [name, target, declared = name] of [
    ['@deepseek-ai/dsh', `${store}/@deepseek-ai/dsh`],
    ['unregistered', `${store}/unregistered`],
    ['dshmarket', `${store}/other`],
    ['dshmarket', `${store}/dshmarket`, 'other'],
    ['dshmarket', 'outside/dshmarket'],
  ]) {
    write('opt/dsh/package.json', { dependencies: { [name]: '1.0.0' } })
    write(`${target}/package.json`, { name: declared, version: '1.0.0' })
    const link = path.join(root, 'opt/dsh/node_modules', name)
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(path.join(root, target), link, 'junction')
    assert.throws(() => createManager(root).prepare(), /HARNESS_PATH_INVALID/u)
    fs.unlinkSync(link)
  }
})

test('重新接链拒绝经过作用域目录链接写到 profile 外', t => {
  const { root, write } = fixture(t)
  write('opt/dsh/package.json', { dependencies: { '@deepseek-ai/dsh': '0.2.1-rc.2' } })
  write('opt/dsh/node_modules/@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh' })
  const base = path.join(root, 'root/.dsh/profiles/node_modules')
  const outside = path.join(root, 'outside')
  fs.mkdirSync(base, { recursive: true })
  fs.mkdirSync(outside)
  fs.symlinkSync(outside, path.join(base, '@deepseek-ai'), 'junction')
  assert.throws(() => createManager(root).prepare(), /HARNESS_PATH_INVALID/u)
  assert.deepEqual(fs.readdirSync(outside), [])
})

test('重复准备 profile 只换指向旧包的链接', t => {
  const { root, write } = fixture(t)
  write('opt/dsh/package.json', { dependencies: { dep: '1.0.0' } })
  write('opt/dsh/node_modules/dep/package.json', { name: 'dep' })
  write('old/dep/package.json', { name: 'dep' })
  const manager = createManager(root)
  manager.prepare()

  const stale = path.join(fs.realpathSync(root), 'root/.dsh/profiles/web/node_modules/dep')
  fs.unlinkSync(stale)
  fs.symlinkSync(path.join(root, 'old/dep'), stale, 'junction')
  const unlink = t.mock.method(fs, 'unlinkSync')
  const symlink = t.mock.method(fs, 'symlinkSync')
  manager.prepare()
  assert.deepEqual(unlink.mock.calls.map(call => call.arguments[0]), [stale])
  assert.deepEqual(symlink.mock.calls.map(call => call.arguments[1]), [stale])
  assert.equal(fs.realpathSync(stale), fs.realpathSync(path.join(root, 'opt/dsh/node_modules/dep')))

  unlink.mock.resetCalls()
  symlink.mock.resetCalls()
  manager.prepare()
  assert.equal(unlink.mock.callCount(), 0)
  assert.equal(symlink.mock.callCount(), 0)
})

test('安装按阶段上报进度，失败时标出停在哪一步', t => {
  const { root, write } = fixture(t)
  write('opt/dsh-bundled/package.json', { dependencies: {} })
  const events = []
  const manager = createManager(root, () => ({ status: 1 }), (stage, percent) => events.push([stage, percent]))
  assert.throws(() => manager.install('0.2.1-rc.2', integrity), error => error.stage === 'resolve' && /HARNESS_INSTALL_FAILED/u.test(error.message))
  // 阶段只在真正进入时上报：npm 第一步就失败，不应该出现后面的阶段。
  assert.deepEqual(events, [['prepare', 5], ['resolve', 15]])
})

test('环境探测返回 Node ABI，并为 node-gyp 保留 /usr/local/bin', t => {
  const { root, write } = fixture(t)
  write('opt/dsh-bundled/package.json', { dependencies: {} })
  const calls = []
  const manager = createManager(root, (bin, args, options) => {
    calls.push({ bin, args, options })
    return { status: 0, stdout: JSON.stringify({ ok: true, abi: '123', arch: 'arm64', node: 'v24.0.0' }) + '\n' }
  })
  const environment = manager.environment()
  assert.equal(environment.ok, true)
  assert.equal(environment.abi, process.versions.modules)
  assert.equal(environment.arch, process.arch)
  assert.equal(environment.node, process.version)
  assert.equal(calls.length, 0)
  // 触发安装前的第一步即可检查 npm 子进程环境，不需要联网或写入完整包。
  const failing = createManager(root, (bin, args, options) => {
    calls.push({ bin, args, options })
    return { status: 1 }
  })
  assert.throws(() => failing.install('0.2.1-rc.2', integrity), /HARNESS_INSTALL_FAILED/u)
  assert.match(calls.at(-1).options.env.PATH, /:\/usr\/local\/bin:/u)
  // PRoot 访客里 IPv6 不可达：npm 子进程必须关闭地址族自动选择并优先 IPv4，否则整次安装超时。
  assert.match(calls.at(-1).options.env.NODE_OPTIONS, /--no-network-family-autoselection/u)
  assert.match(calls.at(-1).options.env.NODE_OPTIONS, /--dns-result-order=ipv4first/u)
})

// npm install 只产出锁文件，npm ci 负责造出扁平依赖树。
// 内置运行时是 pnpm 隔离布局，所以 bundled 侧要显式造 .pnpm 虚拟存储。
function emit(directory, relative, value) {
  const target = path.join(directory, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value))
}
const nativeArch = process.platform + '-' + process.arch
const nativeBinary = path.join('prebuilds', nativeArch, 'pty.node')
function installer(t, populate) {
  const { root, write } = fixture(t)
  write('opt/dsh-bundled/package.json', { dependencies: { pnpm: '11.19.0' } })
  write('opt/dsh-bundled/node_modules/@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', version: '0.2.1-rc.2', dependencies: {} })
  const bridge = 'opt/dsh-bundled/node_modules/@deepseek-harness/dsh-mobile-shizuku'
  write(bridge + '/package.json', { name: '@deepseek-harness/dsh-mobile-shizuku', version: '0.1.0' })
  write(bridge + '/lib/index.js', 'module.exports = {}')
  write(bridge + '/cordis.patch.yml', 'patch: []')
  const calls = []
  const execute = (bin, args, options) => {
    calls.push({ args, cwd: options.cwd })
    if (args[1] === 'install') { emit(options.cwd, 'package-lock.json', lock()); return { status: 0 } }
    if (args[1] === 'ci') { populate(path.join(options.cwd, 'node_modules')); return { status: 0 } }
    return { status: 0 }
  }
  const events = []
  const manager = createManager(root, execute, (stage, percent) => events.push([stage, percent]))
  const installed = path.join(root, 'root/.dsh-mobile/harness-versions/versions/0.2.1-rc.2/node_modules')
  return { root, write, calls, events, manager, installed }
}
const compileCalls = calls => calls.filter(call => call.args.some(value => String(value).includes('node-gyp')))

const officialLock = new URL('../android/app/src/main/assets/support/harness-locks/0.3.0-rc.4.json', import.meta.url)
const digestOf = bytes => createHash('sha256').update(bytes).digest('hex')
const selectedRc = '0.3.0-rc.4'
const officialIntegrity = 'sha512-oFCpk2UMNSwwVECCq7HIbOD7zwg7z9CXkaDKXhUd00AdsE7fG6WFd4P32AN+qmO+uwvloK5QqHMReu1823p37Q=='

function exerciseInstaller(t, { pinned = true, runtime = {}, solve = () => lock() } = {}) {
  const { root, write } = fixture(t)
  write('opt/dsh-bundled/package.json', { dependencies: runtime })
  const input = 'root/.dsh-mobile/npm-install'
  const bytes = fs.readFileSync(officialLock)
  if (pinned) write(input + '/lock.json', bytes.toString('utf8'))
  const phases = []
  const calls = []
  const manager = createManager(root, (bin, args, options) => {
    const directory = options.cwd
    const raw = name => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))
    const spec = raw('package.json')
    const cache = args.find(value => value.startsWith('--cache=')).slice(8)
    assert.equal(bin, process.execPath)
    for (const flag of ['--ignore-scripts', '--no-audit', '--no-fund', '--bin-links=false',
      '--registry=https://registry.npmjs.org', '--loglevel=http', '--color=false', '--logs-max=0', '--no-update-notifier']) {
      assert.ok(args.includes(flag), flag)
    }
    assert.deepEqual(options.stdio, ['ignore', 'pipe', 'inherit'])
    calls.push({ command: args[1], args, cache, spec })
    if (args[1] === 'install') {
      assert.ok(args.includes('--package-lock-only'))
      emit(directory, 'package-lock.json', solve(spec))
      return { status: 0 }
    }
    assert.equal(args[1], 'ci')
    assert.ok(args.includes('--prefer-offline'))
    calls.at(-1).lock = raw('package-lock.json')
    emit(cache, 'incomplete-download', 'test')
    return { status: 1 }
  }, (stage, percent) => phases.push([stage, percent]))
  const run = (selected = selectedRc, sri = officialIntegrity, digest = pinned ? digestOf(bytes) : '-') =>
    manager.install(selected, sri, digest)
  return { root, write, run, phases, calls, input, bytes }
}
test('APK 精确锁覆盖所选 Linux ARM64 包，首装跳过两轮求解，下载失败仅复用归档缓存', t => {
  const { root, run, phases, calls, input, bytes } = exerciseInstaller(t)
  const pinned = JSON.parse(bytes)
  verifyLock(pinned, selectedRc, officialIntegrity)
  for (const name of ['@deepseek-ai/dsh', '@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']) {
    assert.equal(pinned.packages['node_modules/' + name].version, selectedRc)
  }
  assert.ok(pinned.packages['node_modules/node-pty'])
  for (const [location, item] of Object.entries(pinned.packages)) {
    if (!location) continue
    const name = item.name ?? location.split('node_modules/').at(-1)
    assert.equal(item.resolved, 'https://registry.npmjs.org/' + name + '/-/' + name.split('/').at(-1) + '-' + item.version + '.tgz')
  }
  for (let i = 0; i < 2; i++) {
    assert.throws(() => run(), error => error.stage === 'fetch' && error.message === 'HARNESS_INSTALL_FAILED')
    assert.deepEqual(phases.splice(0), [['prepare', 5], ['lock', 25], ['fetch', 35]])
    assert.equal(calls[i].command, 'ci')
    assert.deepEqual(calls[i].lock, pinned)
    assert.equal(calls[i].cache, path.join(fs.realpathSync(root), input, 'cache'))
    assert.equal(fs.readFileSync(path.join(calls[i].cache, 'incomplete-download'), 'utf8'), 'test')
    assert.deepEqual(fs.readdirSync(path.join(root, 'root/.dsh-mobile/harness-versions/versions')), [])
  }
})
test('新版本、主包摘要变化、运行时直接依赖变化及无 APK 锁均可在线求解，首锁合规不再全量重算', t => {
  for (const mode of ['new', 'changed', 'runtime', 'absent']) {
    const { run, calls, phases } = exerciseInstaller(t, {
      pinned: mode !== 'absent',
      runtime: mode === 'runtime' ? { pnpm: '11.20.0' } : {},
      solve: spec => {
        const value = lock()
        const item = value.packages['node_modules/@deepseek-ai/dsh']
        item.version = spec.dependencies['@deepseek-ai/dsh']
        item.resolved = 'https://registry.npmjs.org/@deepseek-ai/dsh/-/dsh-' + item.version + '.tgz'
        item.integrity = mode === 'changed' ? integrity : officialIntegrity
        return value
      },
    })
    assert.throws(() => run(mode === 'new' ? '0.3.0-rc.5' : selectedRc, mode === 'changed' ? integrity : officialIntegrity),
      error => error.stage === 'fetch')
    assert.deepEqual(calls.map(c => c.command), ['install', 'ci'])
    assert.equal(calls[0].args.includes('--prefer-offline'), false)
    assert.notEqual(calls[0].cache, calls[1].cache)
    assert.deepEqual(phases.map(([stage]) => stage), ['prepare', 'resolve', 'lock', 'fetch'])
  }
})
test('仅核心依赖版本漂移才重算，第二轮仍校验来源、摘要与版本', t => {
  for (const mode of ['fixed', 'source', 'integrity', 'drift']) {
    const { run, calls } = exerciseInstaller(t, {
      pinned: false,
      solve: spec => {
        const value = lock()
        const tools = { ...value.packages['node_modules/@deepseek-ai/dsh'] }
        value.packages['node_modules/@deepseek-ai/dsh-tools'] = tools
        if (!spec.overrides || mode === 'drift') tools.version = '0.2.1-rc.1'
        else if (mode === 'source') tools.resolved = 'https://example.org/tools.tgz'
        else if (mode === 'integrity') tools.integrity = 'missing'
        return value
      },
    })
    assert.throws(() => run('0.2.1-rc.2', integrity), error => error.stage === (mode === 'fixed' ? 'fetch' : 'lock'))
    assert.deepEqual(calls.map(c => c.command), mode === 'fixed' ? ['install', 'install', 'ci'] : ['install', 'install'])
    assert.equal(calls[1].spec.overrides['@deepseek-ai/dsh-tools'], '0.2.1-rc.2')
  }
})
test('投递的锁文件被替换或归档缓存目录越界时，在运行 npm ci 前拒绝', t => {
  for (const mode of ['bytes', 'source', 'cache']) {
    const { root, write, run, calls, input, bytes } = exerciseInstaller(t)
    if (mode === 'cache') {
      write('outside/keep.txt', 'keep')
      fs.symlinkSync(path.join(root, 'outside'), path.join(root, input, 'cache'), 'junction')
      assert.throws(() => run(), /HARNESS_PATH_INVALID/u)
      assert.deepEqual(fs.readdirSync(path.join(root, 'outside')), ['keep.txt'])
    } else {
      const changed = Buffer.from(bytes.toString('utf8').replace('registry.npmjs.org', 'example.org'))
      write(input + '/lock.json', changed.toString('utf8'))
      if (mode === 'source') assert.throws(() => run(selectedRc, officialIntegrity, digestOf(changed)), /HARNESS_PACKAGE_INVALID/u)
      else assert.throws(() => run(), /HARNESS_INTEGRITY_INVALID/u)
    }
    assert.equal(calls.length, 0)
  }
})

// 上游版本只带官方前端：适配层由校验流程从内置运行时补装（见 harness-packages.cjs 的 adapt）。
function installedVersion(t, { sources = true } = {}) {
  const { root, write } = fixture(t)
  write('opt/dsh-bundled/node_modules/@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', version: '0.2.1-rc.1' })
  write('opt/dsh-bundled/node_modules/@deepseek-ai/dsh-web-frontend/package.json', { name: '@deepseek-ai/dsh-web-frontend', version: '0.2.1-rc.1' })
  write('opt/dsh-bundled/node_modules/@deepseek-ai/dsh-web-frontend/dist/index.html', '<!doctype html>\n<html><head></head><body><div id="root"></div></body></html>\n')
  if (sources) {
    write('opt/dsh-bundled/node_modules/@deepseek-ai/dsh-web-frontend/dist/dsh-android.css', '/* 适配样式 */')
    write('opt/dsh-bundled/node_modules/@deepseek-ai/dsh-web-frontend/dist/dsh-mobile-session.js', '/* 会话续接 */')
  }
  const relative = 'root/.dsh-mobile/harness-versions/versions/0.2.1-rc.2'
  write(relative + '/node_modules/@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', version: '0.2.1-rc.2' })
  write(relative + '/node_modules/@deepseek-ai/dsh-web-frontend/package.json', { name: '@deepseek-ai/dsh-web-frontend', version: '0.2.1-rc.2' })
  write(relative + '/node_modules/@deepseek-ai/dsh-web-frontend/dist/index.html',
    '<!doctype html>\n<html lang="en">\n  <head>\n    <title>DeepSeek Harness</title>\n  </head>\n  <body>\n    <div id="root"></div>\n  </body>\n</html>\n')
  const directory = path.join(root, relative)
  const digest = fingerprint(directory)
  write(relative + '/ready.json', { version: '0.2.1-rc.2', arch: process.arch, abi: process.versions.modules, sha256: digest.sha256, bytes: digest.bytes })
  write(relative + '/inventory.json', digest.files)
  return { root, write, directory, dist: path.join(directory, 'node_modules/@deepseek-ai/dsh-web-frontend/dist'), manager: createManager(root) }
}
test('超过 8 MiB 的独立版清单仍逐项校验，不能把损坏的包切为默认', t => {
  const { manager, directory } = installedVersion(t, { sources: false })
  const manifest = path.join(directory, 'inventory.json')
  fs.appendFileSync(manifest, ' '.repeat(8 * 1024 * 1024))
  assert.equal(manager.verify('0.2.1-rc.2').version, '0.2.1-rc.2')
  fs.appendFileSync(path.join(directory, 'node_modules/@deepseek-ai/dsh/package.json'), ' ')
  assert.throws(() => manager.verify('0.2.1-rc.2'), /HARNESS_INTEGRITY_INVALID/u)
  fs.truncateSync(manifest, 32 * 1024 * 1024 + 1)
  assert.throws(() => manager.verify('0.2.1-rc.2'), /HARNESS_PACKAGE_INVALID/u)
})

test('旧独立版仅在桥接依赖实现相同时更新精确版本，保留原包与完整性检查', t => {
  const selected = '0.2.1-rc.2'
  const bundled = '0.2.1-rc.1'
  const bridge = '@deepseek-harness/dsh-mobile-shizuku'
  const peer = '@deepseek-ai/dsh-tools'
  for (const compatible of [true, false]) {
    const { manager, directory, root, dist } = installedVersion(t)
    const builtin = path.join(root, 'opt/dsh-bundled')
    const manifest = `node_modules/${bridge}/package.json`
    for (const base of [builtin, directory]) {
      emit(base, manifest, { name: bridge, peerDependencies: { [peer]: bundled } })
      emit(base, `node_modules/${peer}/package.json`, { name: peer, version: base === builtin ? bundled : selected, main: 'lib/index.js' })
      emit(base, `node_modules/${peer}/lib/index.js`, 'export * from "./api.js"')
      emit(base, `node_modules/${peer}/lib/api.js`, compatible || base === builtin ? 'export const a = 1' : 'export const b = 2')
    }
    const map = `node_modules/${peer}/lib/api.js.map`
    emit(directory, map, '{}')
    const digest = fingerprint(directory)
    emit(directory, 'inventory.json', digest.files)
    emit(directory, 'ready.json', { version: selected, arch: process.arch, abi: process.versions.modules, sha256: digest.sha256, bytes: digest.bytes })
    if (compatible) {
      // 模拟桥已原子替换，但 ready.json 还没完成最终提交时退出。
      const rename = fs.renameSync
      const interrupted = t.mock.method(fs, 'renameSync', (from, to) => {
        rename(from, to)
        if (to === path.join(directory, manifest)) throw new Error('interrupted')
      })
      assert.throws(() => manager.verify(selected), /interrupted/u)
      interrupted.mock.restore()
      emit(directory, map, 'changed')
      assert.throws(() => manager.verify(selected), /HARNESS_INTEGRITY_INVALID/u)
      emit(directory, map, '{}')
    }
    const ready = manager.verify(selected)
    assert.equal(ready.pendingAdaptation, undefined)
    assert.match(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), /dsh-official-frontend/u)
    const pin = base => JSON.parse(fs.readFileSync(path.join(base, manifest), 'utf8')).peerDependencies[peer]
    assert.equal(pin(directory), compatible ? selected : bundled)
    assert.equal(pin(builtin), bundled)
    assert.equal(manager.verify(selected).sha256, ready.sha256)
    emit(directory, map, 'changed')
    assert.throws(() => manager.verify(selected), /HARNESS_INTEGRITY_INVALID/u)
  }
})

function installedBridge(t, { compatible = true } = {}) {
  const runtime = installedVersion(t)
  const { directory, root } = runtime
  const selected = '0.2.1-rc.2'
  const bundled = '0.2.1-rc.1'
  const bridge = '@deepseek-harness/dsh-mobile-shizuku'
  const peer = '@deepseek-ai/dsh-tools'
  const builtin = path.join(root, 'opt/dsh-bundled')
  const source = path.join(builtin, 'plugins/dsh-mobile-shizuku')
  const destination = path.join(directory, 'node_modules', bridge)
  const manifest = { name: bridge, version: '0.1.0', type: 'module', peerDependencies: { [peer]: bundled } }
  emit(source, 'package.json', { ...manifest, exports: { './client': './lib/companion-client.js' }, dsh: { client: { platform: 'web' } } })
  const modules = ['turn-signal.js', 'pty-guard.js', 'session-error-reporter.js', 'companion-handoff.mjs', 'rpc.mjs', 'sessions.mjs', 'workspaces.mjs',
    'shell.mjs', 'host.mjs', 'companion-gateway.mjs', 'companion-client.js', 'index.js']
  for (const name of modules) emit(source, `lib/${name}`, `// 新模块 ${name}`)
  fs.mkdirSync(path.join(builtin, 'node_modules/@deepseek-harness'), { recursive: true })
  fs.symlinkSync(source, path.join(builtin, 'node_modules', bridge), 'junction')
  emit(destination, 'package.json', manifest)
  emit(destination, 'lib/index.js', '// 旧入口')
  emit(destination, 'lib/turn-signal.js', '// 旧信号')
  for (const base of [builtin, directory]) {
    emit(base, `node_modules/${peer}/package.json`, { name: peer, version: base === builtin ? bundled : selected, main: 'lib/index.js' })
    emit(base, `node_modules/${peer}/lib/index.js`, compatible || base === builtin ? '// 兼容' : '// 不兼容')
  }
  const digest = fingerprint(directory)
  emit(directory, 'inventory.json', digest.files)
  emit(directory, 'ready.json', { version: selected, arch: process.arch, abi: process.versions.modules, sha256: digest.sha256, bytes: digest.bytes })
  return { ...runtime, bridge, peer, selected, source, destination, modules }
}

test('独立版补齐新版协同模块与面板，保留非受管文件，后续升级仍核对旧指纹', t => {
  const { manager, directory, bridge, peer, selected, source, destination, modules } = installedBridge(t)
  emit(destination, 'lib/custom.js', '// 保留')
  const ready = manager.verify(selected)
  const client = createRequire(path.join(directory, 'resolve.cjs')).resolve(`${bridge}/client`)
  assert.equal(client, path.join(destination, 'lib/companion-client.js'))
  const plugin = JSON.parse(fs.readFileSync(path.join(destination, 'package.json'), 'utf8'))
  assert.equal(plugin.peerDependencies[peer], selected)
  assert.equal(plugin.dsh.client.platform, 'web')
  for (const name of modules) assert.equal(fs.readFileSync(path.join(destination, 'lib', name), 'utf8'), `// 新模块 ${name}`)
  assert.equal(fs.readFileSync(path.join(destination, 'lib/custom.js'), 'utf8'), '// 保留')
  const inventory = JSON.parse(fs.readFileSync(path.join(directory, 'inventory.json'), 'utf8'))
  assert.equal(inventory.filter(file => file.endsWith('shell.mjs')).length, 1)
  assert.equal(fingerprint(directory, inventory).sha256, ready.sha256)
  const renames = t.mock.method(fs, 'renameSync')
  assert.equal(manager.verify(selected).sha256, ready.sha256)
  assert.equal(renames.mock.callCount(), 0)
  renames.mock.restore()
  emit(source, 'lib/shell.mjs', '// 第二版')
  emit(destination, 'lib/shell.mjs', '// 未授权改动')
  assert.throws(() => manager.verify(selected), /HARNESS_INTEGRITY_INVALID/u)
  emit(destination, 'lib/shell.mjs', '// 新模块 shell.mjs')
  assert.notEqual(manager.verify(selected).sha256, ready.sha256)
  assert.equal(fs.readFileSync(path.join(destination, 'lib/shell.mjs'), 'utf8'), '// 第二版')
})

test('多文件刷新中断后只续写已校验的事务，完成后再同步新 APK', t => {
  for (const step of ['rpc.mjs', 'index.js', 'inventory.json']) {
    const { manager, directory, selected, source, destination } = installedBridge(t)
    const rename = fs.renameSync
    const interrupted = t.mock.method(fs, 'renameSync', (from, to) => {
      rename(from, to)
      if (path.basename(to) === step) throw new Error('interrupted')
    })
    assert.throws(() => manager.verify(selected), /interrupted/u)
    interrupted.mock.restore()
    emit(source, 'lib/host.mjs', '// 第三版')
    emit(destination, 'lib/rpc.mjs', '// 未授权改动')
    assert.throws(() => manager.verify(selected), /HARNESS_INTEGRITY_INVALID/u)
    emit(destination, 'lib/rpc.mjs', '// 新模块 rpc.mjs')
    const ready = manager.verify(selected)
    assert.equal(ready.pendingBridge, undefined)
    assert.equal(fs.readFileSync(path.join(destination, 'lib/host.mjs'), 'utf8'), '// 第三版')
    assert.equal(manager.verify(selected).sha256, ready.sha256)
  }
})

test('设备桥依赖不兼容、内置模块不全或目录越界时，保留旧版副本和外部文件', t => {
  for (const mode of ['incompatible', 'incomplete', 'linked']) {
    const { manager, selected, root, source, destination } = installedBridge(t, { compatible: mode !== 'incompatible' })
    if (mode === 'incomplete') fs.unlinkSync(path.join(source, 'lib/host.mjs'))
    if (mode === 'linked') {
      const outside = path.join(root, 'outside')
      fs.renameSync(path.join(destination, 'lib'), outside)
      fs.symlinkSync(outside, path.join(destination, 'lib'), 'junction')
      assert.throws(() => manager.verify(selected), /HARNESS_PATH_INVALID/u)
    } else manager.verify(selected)
    assert.equal(fs.readFileSync(path.join(destination, 'lib/index.js'), 'utf8'), '// 旧入口')
    assert.equal(fs.existsSync(path.join(destination, 'lib/shell.mjs')), false)
  }
})

test('复制设备桥按实际依赖位置比对：支持旧 pnpm 隔离布局，拒绝被不同的嵌套副本遮蔽', t => {
  const bridge = '@deepseek-harness/dsh-mobile-shizuku'
  const peer = '@deepseek-ai/dsh-tools'
  const selected = '0.2.1-rc.2'
  const bundled = '0.2.1-rc.1'
  function emitPeer(base, version, code) {
    emit(base, `${peer}/package.json`, { name: peer, version, main: 'lib/index.js' })
    emit(base, `${peer}/lib/index.js`, code)
  }
  for (const shadowed of [false, true]) {
    const { root, manager, installed } = installer(t, modules => {
      emit(modules, '@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', version: selected, dependencies: {} })
      emit(modules, 'node-pty/' + nativeBinary, 'prebuilt')
      emit(modules, 'node-pty/package.json', { name: 'node-pty' })
      emitPeer(modules, selected, 'original')
      if (shadowed) emitPeer(path.join(modules, bridge, 'node_modules'), selected, 'other')
    })
    const modules = path.join(root, 'opt/dsh-bundled/node_modules')
    emit(modules, `${bridge}/package.json`, { name: bridge, version: '0.1.0', peerDependencies: { [peer]: bundled } })
    const store = path.join(modules, '.pnpm/@deepseek-ai+dsh-tools@0.2.1-rc.1/node_modules')
    emitPeer(store, bundled, 'original')
    fs.mkdirSync(path.join(modules, bridge, 'node_modules/@deepseek-ai'), { recursive: true })
    fs.symlinkSync(path.join(store, peer), path.join(modules, bridge, 'node_modules', peer), 'junction')
    if (shadowed) emitPeer(modules, bundled, 'original')
    manager.install(selected, integrity)
    const actual = JSON.parse(fs.readFileSync(path.join(installed, bridge, 'package.json'), 'utf8'))
    assert.equal(actual.peerDependencies[peer], shadowed ? bundled : selected)
  }
})

test('补装适配层在入口或清单替换后中断，重试仍校验整棵树并补齐记录', t => {
  for (const step of ['index.html', 'inventory.json']) {
    const { manager, directory, dist } = installedVersion(t)
    const selected = '0.2.1-rc.2'
    const rename = fs.renameSync
    const interrupted = t.mock.method(fs, 'renameSync', (from, to) => {
      rename(from, to)
      if (path.basename(to) === step) throw new Error('interrupted')
    })
    assert.throws(() => manager.verify(selected), /interrupted/u)
    interrupted.mock.restore()
    const css = path.join(dist, 'dsh-android.css')
    fs.writeFileSync(css, 'changed')
    assert.throws(() => manager.verify(selected), /HARNESS_INTEGRITY_INVALID/u)
    fs.writeFileSync(css, '/* 适配样式 */')
    const ready = manager.verify(selected)
    assert.equal(ready.pendingAdaptation, undefined)
    const files = JSON.parse(fs.readFileSync(path.join(directory, 'inventory.json'), 'utf8'))
    assert.equal(files.filter(name => name.endsWith('dsh-android.css')).length, 1)
    assert.equal(fingerprint(directory, files).sha256, ready.sha256)
    assert.equal(manager.verify(selected).sha256, ready.sha256)
  }
})

test('校验上游版本时补装 Android 适配层、刷新指纹并保持幂等', t => {
  const { manager, directory, dist } = installedVersion(t)
  const readyBefore = JSON.parse(fs.readFileSync(path.join(directory, 'ready.json'), 'utf8'))
  const before = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')
  assert.equal(manager.verify('0.2.1-rc.2').version, '0.2.1-rc.2')
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')
  assert.ok(html.length > before.length)
  assert.match(html, /<meta name="dsh-official-frontend" content="android-adapted-v1" \/>/u)
  assert.match(html, /<link rel="stylesheet" href="\/dsh-android\.css" \/>/u)
  assert.match(html, /<script src="\/dsh-mobile-session\.js"><\/script>/u)
  assert.ok(html.indexOf('dsh-mobile-session.js') < html.indexOf('dsh-android.css'))
  assert.equal(fs.readFileSync(path.join(dist, 'dsh-android.css'), 'utf8'), '/* 适配样式 */')
  assert.equal(fs.readFileSync(path.join(dist, 'dsh-mobile-session.js'), 'utf8'), '/* 会话续接 */')
  const readyAfter = JSON.parse(fs.readFileSync(path.join(directory, 'ready.json'), 'utf8'))
  assert.notEqual(readyAfter.sha256, readyBefore.sha256)
  const inventory = JSON.parse(fs.readFileSync(path.join(directory, 'inventory.json'), 'utf8'))
  assert.ok(inventory.some(entry => entry.endsWith('dsh-android.css')))
  assert.ok(inventory.some(entry => entry.endsWith('dsh-mobile-session.js')))
  // 第二次校验：文件不再变化，且不会把刚写入的适配层当成篡改。
  assert.equal(manager.verify('0.2.1-rc.2').version, '0.2.1-rc.2')
  assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), html)
})
test('完整性校验失败时不补装适配层', t => {
  const { manager, dist } = installedVersion(t)
  const index = path.join(dist, 'index.html')
  fs.writeFileSync(index, fs.readFileSync(index, 'utf8').replace('DeepSeek Harness', '已篡改'))
  assert.throws(() => manager.verify('0.2.1-rc.2'), /HARNESS_INTEGRITY_INVALID/u)
  assert.equal(fs.existsSync(path.join(dist, 'dsh-android.css')), false)
  assert.doesNotMatch(fs.readFileSync(index, 'utf8'), /dsh-official-frontend/u)
})
test('正常切换只比较版本与 ABI，异常复核仍检查每个已登记文件', t => {
  const { manager, write, directory } = installedVersion(t)
  const selected = '0.2.1-rc.2'
  write('opt/dsh/package.json', { dependencies: {} })
  const record = path.join(directory, 'ready.json')
  const ready = JSON.parse(fs.readFileSync(record))
  fs.unlinkSync(path.join(directory, 'node_modules/@deepseek-ai/dsh/package.json'))
  assert.deepEqual(manager.prepare(selected), { ok: true })
  assert.throws(() => manager.verifyAndPrepare(selected), /HARNESS_INTEGRITY_INVALID/u)
  fs.writeFileSync(record, JSON.stringify({ ...ready, abi: '0' }))
  assert.throws(() => manager.prepare(selected), /HARNESS_ABI_MISMATCH/u)
  fs.writeFileSync(record, JSON.stringify({ ...ready, pendingAdaptation: { sha256: ready.sha256 } }))
  assert.throws(() => manager.prepare(selected), /HARNESS_PACKAGE_INVALID/u)
  fs.writeFileSync(record, JSON.stringify({ ...ready, pendingBridge: { sha256: ready.sha256 } }))
  assert.throws(() => manager.prepare(selected), /HARNESS_PACKAGE_INVALID/u)
})
test('异常复核在完整校验后才接链，宿主能区分准备失败与包损坏', t => {
  const { root, write, directory } = installedVersion(t)
  const selected = '0.2.1-rc.2'
  write('opt/dsh/package.json', { dependencies: { '@deepseek-ai/dsh': selected } })
  const source = path.join(root, 'opt/dsh/node_modules/@deepseek-ai/dsh')
  write('opt/dsh/node_modules/@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh' })
  const link = path.join(root, 'root/.dsh/profiles/web/node_modules/@deepseek-ai/dsh')
  const stages = []
  const manager = createManager(root, undefined, stage => stages.push(stage))
  assert.deepEqual(manager.verifyAndPrepare(selected), { ok: true })
  assert.deepEqual(stages.splice(0), ['prepare'])
  assert.equal(fs.realpathSync(link), fs.realpathSync(source))

  fs.unlinkSync(link)
  fs.mkdirSync(link)
  assert.throws(() => manager.verifyAndPrepare(selected), /HARNESS_PROFILE_CONFLICT/u)
  assert.deepEqual(stages.splice(0), ['prepare'])
  fs.appendFileSync(path.join(directory, 'node_modules/@deepseek-ai/dsh/package.json'), ' ')
  assert.throws(() => manager.verifyAndPrepare(selected), /HARNESS_INTEGRITY_INVALID/u)
  assert.deepEqual(stages, [])
})
test('内置运行时缺少适配层时上游版本保持原样且仍可校验', t => {
  const { manager, dist } = installedVersion(t, { sources: false })
  const before = fs.readFileSync(path.join(dist, 'index.html'), 'utf8')
  assert.equal(manager.verify('0.2.1-rc.2').version, '0.2.1-rc.2')
  assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), before)
  assert.equal(fs.existsSync(path.join(dist, 'dsh-android.css')), false)
})

test('原生模块阶段：安装树自带同架构二进制时不构建也不同步', t => {
  const { manager, calls, events, installed } = installer(t, modules => {
    emit(modules, '@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', version: '0.2.1-rc.2', dependencies: {} })
    emit(modules, 'node-pty/package.json', { name: 'node-pty', version: '1.2.0-beta.15' })
    emit(modules, 'node-pty/' + nativeBinary, 'prebuilt-by-tarball')
  })
  assert.deepEqual(manager.install('0.2.1-rc.2', integrity), { ok: true })
  assert.equal(fs.readFileSync(path.join(installed, 'node-pty', nativeBinary), 'utf8'), 'prebuilt-by-tarball')
  assert.deepEqual(compileCalls(calls), [])
  assert.deepEqual(fs.readdirSync(path.join(installed, 'node-pty')).sort(), ['package.json', 'prebuilds'])
  assert.ok(events.some(([stage]) => stage === 'native'))
})
test('原生模块阶段：pnpm 隔离布局的随包二进制能被定位并补进安装树', t => {
  const { root, write, manager, calls, installed } = installer(t, modules => {
    emit(modules, '@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', version: '0.2.1-rc.2', dependencies: {} })
    // 这份 tarball 没有本机架构的二进制，需要从内置运行时补齐。
    emit(modules, 'node-pty/package.json', { name: 'node-pty', version: '1.2.0-beta.15' })
  })
  // node-pty 是 dsh-subprocess-local 的间接依赖：内置树里只有 .pnpm 虚拟存储有实体，
  // 顶层没有软链，旧实现的 createRequire 在这里必抛 MODULE_NOT_FOUND。
  const store = 'opt/dsh-bundled/node_modules/.pnpm/node-pty@1.2.0-beta.15/node_modules/node-pty'
  write(store + '/package.json', { name: 'node-pty', version: '1.2.0-beta.15' })
  write(store + '/' + nativeBinary, 'bundled-by-runtime')
  assert.equal(fs.existsSync(path.join(root, 'opt/dsh-bundled/node_modules/node-pty')), false)
  assert.deepEqual(manager.install('0.2.1-rc.2', integrity), { ok: true })
  assert.equal(fs.readFileSync(path.join(installed, 'node-pty', nativeBinary), 'utf8'), 'bundled-by-runtime')
  assert.deepEqual(compileCalls(calls), [])
})
test('原生模块阶段：两棵树都定位不到 node-pty 时报包无效并标出阶段', t => {
  const { manager } = installer(t, modules => {
    emit(modules, '@deepseek-ai/dsh/package.json', { name: '@deepseek-ai/dsh', version: '0.2.1-rc.2', dependencies: {} })
  })
  assert.throws(() => manager.install('0.2.1-rc.2', integrity),
    error => error.message === 'HARNESS_PACKAGE_INVALID' && error.stage === 'native')
})
