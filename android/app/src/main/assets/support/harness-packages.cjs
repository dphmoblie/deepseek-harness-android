'use strict'

// 独立 Harness 包事务：固定 npm 来源、参数数组调用、安装脚本默认关闭；绝不删除会话或插件数据。
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { spawnSync } = require('node:child_process')
const VERSION = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})(?:-[a-zA-Z0-9]+(?:[.-][a-zA-Z0-9]+)*)?$/u
const CORE = /^@deepseek-ai\/dsh(?:-[a-z0-9-]+)?$/u
// 只共享已核对的按需包直接依赖。新增官方包时同步核对 RuntimeTerminalPluginBackup 的保留范围。
const SHARED_PLUGIN_DEPS = new Map([
  ['@deepseek-ai/dsh-subagent-codex', ['@deepseek-ai/dsh-brand', '@deepseek-ai/dsh-tool-subagent', '@deepseek-ai/dsh-sdk-protocol']],
  ['@deepseek-ai/dsh-subagent-claude-code', ['@deepseek-ai/dsh-brand', '@deepseek-ai/dsh-tool-subagent']],
])
const BRIDGE = '@deepseek-harness/dsh-mobile-shizuku'
const BRIDGE_MANIFEST = path.join('node_modules', BRIDGE, 'package.json')
// 与 MobileAuthPreload 的固定刷新表同序，入口及清单在依赖模块之后发布。
const BRIDGE_FILES = [
  'lib/turn-signal.js', 'lib/pty-guard.js', 'lib/session-error-reporter.js', 'lib/companion-handoff.mjs', 'lib/rpc.mjs',
  'lib/sessions.mjs', 'lib/workspaces.mjs', 'lib/shell.mjs', 'lib/host.mjs',
  'lib/companion-gateway.mjs', 'lib/companion-client.js', 'lib/index.js', 'package.json',
].map(name => path.join('node_modules', BRIDGE, name))
const BRIDGE_FILE_LIMIT = 256 * 1024
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
// 0.2.2-rc.4 的 npm 安装树已有十万项、约 8 MiB 路径。只有清单使用单独的读写上限。
const INVENTORY_LIMIT = 32 * 1024 * 1024
/**
 * 上游 npm 版本只带官方前端，没有我们的 Android 适配层（安全区与移动布局、外置浏览器会话续接）。
 * 适配层是 dist 根目录下的静态文件，注入方式与 scripts/build-official-frontend.mjs 保持一致：
 * 两个文件放进 dist，再在 index.html 的 `</head>` 前插入同样的三行。
 * 这样切换上游版本后仍是移动端布局，不必修改上游代码或另起一套前端。
 */
const ADAPTER_FILES = ['dsh-android.css', 'dsh-mobile-session.js']
const ADAPTER_MARKER = 'dsh-official-frontend'
const ADAPTER_HEAD = [
  '      <script src="/dsh-mobile-session.js"></script>',
  '    <meta name="dsh-official-frontend" content="android-adapted-v1" />',
  '    <link rel="stylesheet" href="/dsh-android.css" />',
  '  </head>',
].join('\n')
const fail = (code, detail) => {
  const error = new Error(code)
  if (detail) error.detail = detail
  throw error
}
function version(value) {
  if (typeof value !== 'string' || value.length > 96 || !VERSION.test(value)) fail('HARNESS_VERSION_INVALID')
  return value
}
const within = (base, target) => target === base || target.startsWith(base + path.sep)
function read(file, limit = 8 * 1024 * 1024) {
  const stat = fs.statSync(file)
  if (!stat.isFile() || stat.size > limit) fail('HARNESS_PACKAGE_INVALID')
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}
const encoded = value => Buffer.from(JSON.stringify(value) + '\n')
function atomic(file, value, limit = Infinity) {
  const text = encoded(value)
  if (text.length > limit) fail('HARNESS_PACKAGE_TOO_LARGE')
  atomicBytes(file, text)
}
function atomicBytes(file, text) {
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) fail('HARNESS_PATH_INVALID')
  const temporary = file + '.' + crypto.randomUUID() + '.tmp'
  const fd = fs.openSync(temporary, 'wx', 0o600)
  try {
    try { fs.writeFileSync(fd, text); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    fs.renameSync(temporary, file)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
}
/** 路径校验逐层拒绝链接，递归删除只能触及本管理器创建的单个版本目录。 */
function directory(root, relative) {
  let cursor = root
  for (const part of relative.split('/')) {
    if (!part || part === '.' || part === '..') fail('HARNESS_PATH_INVALID')
    cursor = path.join(cursor, part)
    if (!fs.existsSync(cursor)) fs.mkdirSync(cursor, { mode: 0o700 })
    if (!fs.lstatSync(cursor).isDirectory() || fs.lstatSync(cursor).isSymbolicLink()) fail('HARNESS_PATH_INVALID')
  }
  return cursor
}
function fingerprint(directoryPath, inventory = null, { peerLib = false, replacement = null, replacements = null } = {}) {
  const hash = crypto.createHash('sha256')
  let bytes = 0
  let count = 0
  const files = inventory ?? []
  function visit(full) {
      const relative = path.relative(directoryPath, full)
      if (!peerLib && (relative === 'ready.json' || relative === 'inventory.json')) return
      if (++count > 250000 || !within(directoryPath, full)) fail('HARNESS_PACKAGE_TOO_LARGE')
      if (!inventory) files.push(relative)
      const content = replacements?.get(relative) ?? (replacement?.relative === relative ? replacement.bytes : null)
      const stat = fs.lstatSync(full, { throwIfNoEntry: !content })
      hash.update(relative + '\0')
      if (content && stat && !stat.isFile()) fail('HARNESS_PATH_INVALID')
      if (stat?.isSymbolicLink()) {
        const target = fs.readlinkSync(full)
        if (!within(directoryPath, path.resolve(path.dirname(full), target))) fail('HARNESS_PATH_INVALID')
        hash.update('link\0' + target)
      } else if (stat?.isDirectory()) { hash.update('dir\0'); if (!inventory) walk(full) }
      else if (content || stat.isFile()) {
        bytes += content?.length ?? stat.size
        if (bytes > 3 * 1024 ** 3 || (content?.length ?? stat.size) > 256 * 1024 ** 2) fail('HARNESS_PACKAGE_TOO_LARGE')
        hash.update('file\0'); hash.update(content ?? fs.readFileSync(full))
      } else fail('HARNESS_PATH_INVALID')
  }
  function walk(folder) {
    for (const name of fs.readdirSync(folder).sort()) {
      if (peerLib && name.endsWith('.map') && fs.lstatSync(path.join(folder, name)).isFile()) continue
      visit(path.join(folder, name))
    }
  }
  if (inventory) {
    if (!Array.isArray(inventory) || inventory.length > 250000) fail('HARNESS_PACKAGE_INVALID')
    // 生命周期锁内连续文件通常同目录；只复用本次校验的相邻父目录，文件和链接仍逐项检查。
    let checkedParent
    for (const relative of inventory) {
      if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.split(/[\\/]/u).includes('..')) fail('HARNESS_PATH_INVALID')
      const full = path.join(directoryPath, relative)
      const parent = path.dirname(full)
      if (parent !== checkedParent) {
        if (!within(directoryPath, fs.realpathSync(parent))) fail('HARNESS_PATH_INVALID')
        checkedParent = parent
      }
      visit(full)
    }
  } else walk(directoryPath)
  return { sha256: hash.digest('hex'), bytes, files }
}
function verifyLock(lock, selected, integrity) {
  const packages = lock.packages
  if (!packages || Object.keys(packages).length > 10000) fail('HARNESS_PACKAGE_INVALID')
  const primary = packages['node_modules/@deepseek-ai/dsh']
  if (primary?.version !== selected || primary.integrity !== integrity) fail('HARNESS_INTEGRITY_INVALID')
  for (const [location, item] of Object.entries(packages)) {
    if (!location) continue
    if (location.includes('..') || location.startsWith('/') || location.includes('\\') || item.link) fail('HARNESS_PATH_INVALID')
    if (typeof item.resolved !== 'string') fail('HARNESS_PACKAGE_INVALID')
    const url = new URL(item.resolved)
    if (url.protocol !== 'https:' || url.hostname !== 'registry.npmjs.org' || url.port || url.username || url.password) fail('HARNESS_PACKAGE_INVALID')
    if (!/^sha512-[A-Za-z0-9+/]{86}==$/u.test(item.integrity ?? '')) fail('HARNESS_INTEGRITY_INVALID')
    const name = location.split('node_modules/').at(-1)
    if (CORE.test(name) && item.version !== selected) fail('HARNESS_DEPENDENCY_MISMATCH')
  }
}
// 仅信任本次宿主从签名 APK 投递的锁。先比对整份字节，再与线上主包和当前运行时的依赖逐项匹配。
// 新版未随 APK 收录、上游重新发布或运行时依赖变化时，仍由官方 npm 在线求解。
function packagedLock(input, digest, spec, selected, integrity) {
  if (!digest || digest === '-') return null
  if (!/^[0-9a-f]{64}$/u.test(digest)) fail('HARNESS_INTEGRITY_INVALID')
  const file = path.join(input, 'lock.json')
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024) fail('HARNESS_PATH_INVALID')
  const bytes = fs.readFileSync(file)
  if (sha256(bytes) !== digest) fail('HARNESS_INTEGRITY_INVALID')
  const lock = JSON.parse(bytes)
  const roots = lock.packages?.['']?.dependencies
  if (lock.lockfileVersion !== 3 || lock.name !== spec.name || lock.version !== spec.version || !roots ||
      Object.keys(roots).length !== Object.keys(spec.dependencies).length ||
      Object.entries(spec.dependencies).some(([name, pin]) => roots[name] !== pin) ||
      lock.packages['node_modules/@deepseek-ai/dsh']?.integrity !== integrity) return null
  verifyLock(lock, selected, integrity)
  return lock
}
/** `.pnpm` 目录名 → 版本串：`node-pty@1.2.0-beta.15(react@18.2.0)` 取 `1.2.0-beta.15`。 */
const storedVersion = (entry, prefix) => entry.slice(prefix.length).split('(')[0]
/** 版本串 → [数字段, 预发布段或 null]；非数字段按 0 处理，只用于排序，不用于校验。 */
const versionParts = value => {
  const [core, ...rest] = String(value).split('-')
  return [core.split('.').map(part => Number(part)), rest.length === 0 ? null : rest.join('-')]
}
/**
 * 比较两个版本串，供 `.pnpm` 兜底挑版本用。
 *
 * 不能用字符串排序代替：字典序会认为 `1.10.0` 小于 `1.9.0`，同一个包的多版本共存时就会挑到旧的
 * 那个，随后复用分支上的版本相等校验失配，装好的 prebuilds 被弃用、退化成 node-gyp 现编译。
 * 正式版大于同号预发布版（`1.2.0` > `1.2.0-beta.15`）。
 */
function compareVersion(left, right) {
  const [coreLeft, preLeft] = versionParts(left)
  const [coreRight, preRight] = versionParts(right)
  for (let index = 0; index < Math.max(coreLeft.length, coreRight.length); index += 1) {
    const diff = (coreLeft[index] ?? 0) - (coreRight[index] ?? 0)
    if (Number.isFinite(diff) && diff !== 0) return diff > 0 ? 1 : -1
  }
  if (preLeft === preRight) return 0
  if (preLeft === null) return 1
  if (preRight === null) return -1
  const leftParts = preLeft.split('.')
  const rightParts = preRight.split('.')
  for (let i = 0; i < Math.max(leftParts.length, rightParts.length); i += 1) {
    if (i >= leftParts.length) return -1
    if (i >= rightParts.length) return 1
    const a = leftParts[i]
    const b = rightParts[i]
    if (a === b) continue
    const aNum = /^[0-9]+$/u.test(a)
    const bNum = /^[0-9]+$/u.test(b)
    if (aNum && bNum) return Number(a) > Number(b) ? 1 : -1
    if (aNum !== bNum) return aNum ? -1 : 1
    return a > b ? 1 : -1
  }
  return 0
}
/** 在 npm 扁平布局、pnpm 虚拟存储和常规解析三种布局里定位单个包目录；找不到返回 null。 */
function locate(modules, anchor, name) {
  const flat = path.join(modules, name)
  if (fs.existsSync(path.join(flat, 'package.json'))) return flat
  const anchorFile = path.basename(anchor) === 'package.json' ? anchor : path.join(anchor, 'package.json')
  try { return path.dirname(createRequire(anchorFile).resolve(name + '/package.json')) } catch {}
  const store = path.join(modules, '.pnpm')
  const prefix = name.replace('/', '+') + '@'
  const entries = fs.existsSync(store) ? fs.readdirSync(store).filter(entry => entry.startsWith(prefix)) : []
  // 多版本共存时取版本最高的那个，而不是名字排最后的那个。
  return entries
    .sort((left, right) => compareVersion(storedVersion(right, prefix), storedVersion(left, prefix)))
    .map(entry => path.join(store, entry, 'node_modules', name))
    .find(candidate => fs.existsSync(path.join(candidate, 'package.json'))) ?? null
}
function createManager(root, execute = spawnSync, report = () => {}) {
  root = fs.realpathSync(root)
  const home = directory(root, 'root/.dsh-mobile/harness-versions')
  const versions = directory(home, 'versions')
  const bundled = path.join(root, 'opt/dsh-bundled')
  const installed = path.join(root, 'opt/dsh')
  const npm = path.join(root, 'opt/node/lib/node_modules/npm/bin/npm-cli.js')
  // 依赖解析在移动网络下可能超过 4 分钟；240s 会把还在下载的 npm 直接 SIGTERM 掉（实测 exit=null signal=SIGTERM）。
  function run(args, cwd, timeout = 900000) {
    const result = execute(process.execPath, args, {
      cwd, timeout, maxBuffer: 1024 * 1024, encoding: 'utf8',
      // 只有 npm 的请求日志实时交给宿主的受控计数器，避免在 spawnSync 中积压到退出或撑爆缓冲区。
      ...(args[0] === npm ? { stdio: ['ignore', 'pipe', 'inherit'] } : {}),
      // node-gyp 会从 PATH 查找 python3；Ubuntu 运行时把它放在 /usr/local/bin。
      // 这里仍然保留 /opt/node/bin 在最前，避免误用宿主或系统 Node。
      //
      // PRoot 访客里 IPv6 是不可达的（connect 返回 ENETUNREACH），而 Node 24 默认开启的
      // 地址族自动选择会先去试 IPv6，随后整次请求卡到超时：npm 实测 `ETIMEDOUT`，
      // 安装停在「解析依赖版本」阶段。关掉自动选择、显式按 IPv4 优先解析后，
      // registry.npmjs.org 在真机上可正常访问。只影响这些子进程，不改 DSH 自身的网络行为。
      env: {
        HOME: cwd,
        TMPDIR: cwd,
        PATH: path.dirname(process.execPath) + ':/usr/local/bin:/usr/bin:/bin',
        LANG: 'C.UTF-8',
        NODE_OPTIONS: '--dns-result-order=ipv4first --no-network-family-autoselection',
      },
    })
    if (result.status !== 0 || result.error || result.signal) fail('HARNESS_INSTALL_FAILED', failureDetail(result))
    return result.stdout
  }

  /**
   * 把子进程输出收成一行可读线索，交给宿主展示/写诊断。
   *
   * 只留最后几行、压平空白、抹掉 URL 与绝对路径：npm 的报错里常带 registry 地址和内网路径，
   * 这些不该出现在界面或导出日志里。
   */
  function failureDetail(result) {
    // 先给可判定的证据：退出码、信号、spawn 错误、输出字节数。没有这些时，
    // 界面上的「失败」无法区分「npm 报错」「被信号杀」「输出超限」三种情况。
    const head = [
      'exit=' + String(result.status),
      'signal=' + String(result.signal ?? '-'),
      'error=' + String(result.error?.code ?? '-'),
      'stdout=' + String(result.stdout?.length ?? 0) + 'B',
      ...(result.stderr == null ? [] : ['stderr=' + String(result.stderr.length) + 'B']),
    ].join(' ')
    const raw = [result.stderr, result.stdout].filter(Boolean).join('\n')
    const text = String(raw)
      .replace(/https?:\/\/\S+/gu, '<url>')
      .replace(/\/(?:[A-Za-z0-9._-]+\/){2,}[A-Za-z0-9._-]+/gu, '<path>')
      .replace(/[\u0000-\u001f\u007f]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
    const tail = text.length > 300 ? text.slice(-300) : text
    return tail ? head + ' | ' + tail : head
  }
  function npmArgs(command, stage, cache) {
    return [npm, command, '--ignore-scripts', '--no-audit', '--no-fund', '--bin-links=false',
      '--registry=https://registry.npmjs.org', '--loglevel=http', '--color=false', '--logs-max=0', '--no-update-notifier',
      '--fetch-retries=3', '--fetch-retry-mintimeout=1500', '--fetch-retry-maxtimeout=8000',
      // 元数据与大型 ARM64 平台包分开设置。每次在线求解从新目录开始，不能用过期元数据隐藏新版。
      ...(command === 'ci' ? ['--prefer-offline', '--maxsockets=8', '--fetch-timeout=270000'] : ['--fetch-timeout=60000']),
      '--userconfig=' + path.join(stage, 'npmrc'), '--globalconfig=' + path.join(stage, 'global-npmrc'), '--cache=' + cache]
  }
  /** 在 npm 扁平布局或内置 pnpm 隔离布局里定位前端 dist；包不存在时返回 null。 */
  function frontendDist(base) {
    const modules = path.join(base, 'node_modules')
    const directory = locate(modules, path.join(modules, '@deepseek-ai/dsh/package.json'), '@deepseek-ai/dsh-web-frontend')
    if (!directory) return null
    const dist = path.join(directory, 'dist')
    return fs.lstatSync(path.join(dist, 'index.html'), { throwIfNoEntry: false })?.isFile() ? dist : null
  }
  /** 适配层源文件取自内置运行时；旧运行时缺少这些文件时返回 null，而不是把版本判成损坏。 */
  function adapterSources() {
    const dist = frontendDist(bundled)
    if (!dist) return null
    const files = []
    for (const name of ADAPTER_FILES) {
      const stat = fs.lstatSync(path.join(dist, name), { throwIfNoEntry: false })
      if (!stat?.isFile() || stat.size === 0 || stat.size > 512 * 1024) return null
      files.push([name, fs.readFileSync(path.join(dist, name))])
    }
    return files
  }
  // 先放置未被入口引用的新文件，最后由调用者原子替换入口。不能覆盖上游已收录的同名文件。
  function prepareAdapters(target, inventory = null) {
    const dist = frontendDist(target)
    if (!dist) return null
    if (!within(target, dist) || fs.realpathSync(dist) !== dist) fail('HARNESS_PATH_INVALID')
    const index = path.join(dist, 'index.html')
    const stat = fs.lstatSync(index, { throwIfNoEntry: false })
    if (!stat?.isFile() || stat.size > 1024 * 1024) return null
    const html = fs.readFileSync(index, 'utf8')
    if (html.includes(ADAPTER_MARKER)) return null
    // 只处理结构可识别的官方入口；不认识的结构宁可不动，避免把版本改成无法启动的样子。
    if (!html.includes('</head>') || !html.includes('<div id="root">')) return null
    const sources = adapterSources()
    if (!sources) return null
    const relative = path.relative(target, index)
    const added = sources.map(([name]) => path.relative(target, path.join(dist, name)))
    if (inventory && (!inventory.includes(relative) || added.some(name => inventory.includes(name)))) return null
    for (const [name, bytes] of sources) atomicBytes(path.join(dist, name), bytes)
    return { relative, bytes: Buffer.from(html.replace('</head>', ADAPTER_HEAD)), added }
  }
  // 复制的设备桥固定了内置 dsh 的精确版本，即使两个 RC 的实现完全相同，上游也会跳过它。
  // 仅在原版与目标的包身份、入口和完整 lib 逐一匹配时，才调整独立副本的 dsh peer 声明。
  function planBridgeUpdate(target, selected, candidate = null) {
    const modules = path.join(target, 'node_modules')
    const file = path.join(target, BRIDGE_MANIFEST)
    if (!fs.existsSync(file)) return false
    if (fs.realpathSync(file) !== file) fail('HARNESS_PATH_INVALID')
    const bridge = candidate ?? read(file)
    const peers = Object.entries(bridge.peerDependencies ?? {})
    if (bridge.name !== BRIDGE) return false
    if (!peers.some(([name, pin]) => CORE.test(name) && pin !== selected)) return candidate ?? false
    // build-embedded-runtime.py 会裁掉调试映射，只在比较桥接依赖时忽略它们。
    const libHash = base => fingerprint(path.join(base, 'lib'), null, { peerLib: true }).sha256
    // 从桥的真实位置解析。旧 pnpm 在工作区插件下接链，不能随便选 .pnpm 中版本最高的副本。
    const peerOf = (anchor, base, name) => {
      const candidate = anchor.resolve.paths(name)?.filter(dir => within(base, dir))
        .map(dir => path.join(dir, name)).find(dir => fs.existsSync(path.join(dir, 'package.json')))
      return candidate && fs.realpathSync(candidate)
    }
    try {
      const origin = fs.realpathSync(path.join(bundled, BRIDGE_MANIFEST))
      if (!within(bundled, origin)) return false
      const original = createRequire(origin)
      const copy = createRequire(file)
      for (const [name, pin] of peers) {
        if (!CORE.test(name) && name !== '@deepseek-ai/cordis') return false
        const source = peerOf(original, bundled, name)
        const destination = path.join(modules, name)
        if (!source || !within(bundled, source) || peerOf(copy, target, name) !== destination) return false
        const before = read(path.join(source, 'package.json'))
        const after = read(path.join(destination, 'package.json'))
        if (before.name !== name || after.name !== name || before.version !== pin ||
            after.version !== (CORE.test(name) ? selected : pin) || before.main !== 'lib/index.js' ||
            before.main !== after.main || before.type !== after.type || JSON.stringify(before.exports) !== JSON.stringify(after.exports)) return false
        const lib = path.join(destination, 'lib')
        if (fs.realpathSync(lib) !== lib || !fs.lstatSync(path.join(lib, 'index.js')).isFile() ||
            libHash(source) !== libHash(destination)) return false
      }
    } catch { return false }
    for (const [name] of peers) if (CORE.test(name)) bridge.peerDependencies[name] = selected
    return bridge
  }
  // 每步只原子替换一个已收录文件。写入前记下新摘要和新增路径，中断后只认完整的旧树或新树。
  function adapt(target, ready, inventory, replacement) {
    const added = replacement.added ?? []
    const files = inventory.concat(added)
    const manifest = added.length ? encoded(files) : null
    if (manifest && manifest.length > INVENTORY_LIMIT) fail('HARNESS_PACKAGE_TOO_LARGE')
    const digest = fingerprint(target, files, { replacement })
    const state = path.join(target, 'ready.json')
    atomic(state, { ...ready, pendingAdaptation: { sha256: digest.sha256, added } })
    atomicBytes(path.join(target, replacement.relative), replacement.bytes)
    if (manifest) atomicBytes(path.join(target, 'inventory.json'), manifest)
    ready.sha256 = digest.sha256
    ready.bytes = digest.bytes
    atomic(state, ready)
  }
  function bridgeBytes(file) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!stat) return null
    if (!stat.isFile()) fail('HARNESS_PATH_INVALID')
    if (stat.size > BRIDGE_FILE_LIMIT) fail('HARNESS_PACKAGE_TOO_LARGE')
    return fs.readFileSync(file)
  }
  // 内置包允许 pnpm 的工作区链接；独立副本及两端 lib 都只认各自真实目录。
  function bridgeChanges(target, selected, inventory) {
    const source = path.join(bundled, 'node_modules', BRIDGE)
    if (!fs.existsSync(path.join(source, 'package.json'))) return null
    const origin = fs.realpathSync(source)
    if (!within(bundled, origin)) fail('HARNESS_PATH_INVALID')
    const manifest = bridgeBytes(path.join(origin, 'package.json'))
    const candidate = JSON.parse(manifest)
    if (candidate?.name !== BRIDGE || candidate.dsh?.client?.platform !== 'web' ||
        candidate.exports?.['./client'] !== './lib/companion-client.js') return null
    const file = path.join(target, BRIDGE_MANIFEST)
    if (fs.realpathSync(file) !== file) fail('HARNESS_PATH_INVALID')
    const installed = read(file, BRIDGE_FILE_LIMIT)
    if (installed.name !== BRIDGE || candidate.version !== installed.version) return null
    const compatible = planBridgeUpdate(target, selected, candidate)
    if (!compatible) return null
    const lib = path.join(origin, 'lib')
    if (fs.realpathSync(lib) !== lib) fail('HARNESS_PATH_INVALID')
    const changes = []
    for (const relative of BRIDGE_FILES) {
      const input = relative === BRIDGE_MANIFEST ? encoded(compatible) : bridgeBytes(path.join(lib, path.basename(relative)))
      // 旧内置运行时尚未收到整套资源时，保留独立版当前可用的副本。
      if (!input?.length) return null
      const output = path.join(target, relative)
      if (fs.realpathSync(path.dirname(output)) !== path.dirname(output)) fail('HARNESS_PATH_INVALID')
      const current = bridgeBytes(output)
      const managed = inventory.includes(relative)
      if (current && !managed && !input.equals(current)) fail('HARNESS_INTEGRITY_INVALID')
      if (current && managed && input.equals(current)) continue
      changes.push({ relative, previous: current && sha256(current), content: input.toString('base64') })
    }
    return changes
  }
  // 更新可能碰到多个已收录的模块。先暂存完整变更，再发布依赖与入口；APK 再次升级也能续完原事务。
  function publishBridge(target, ready, inventory, changes = null) {
    const state = path.join(target, 'ready.json')
    const stage = path.join(home, `.dsh-bridge-${version(ready.version)}.json`)
    const pending = ready.pendingBridge
    if (pending) {
      const stat = fs.lstatSync(stage)
      if (!stat.isFile() || stat.size > 5 * 1024 * 1024) fail('HARNESS_PATH_INVALID')
      const staged = fs.readFileSync(stage)
      if (sha256(staged) !== pending.staged) fail('HARNESS_INTEGRITY_INVALID')
      changes = JSON.parse(staged)
    }
    if (!Array.isArray(changes) || !changes.length || changes.length > BRIDGE_FILES.length) fail('HARNESS_PACKAGE_INVALID')
    const replacements = new Map()
    const files = inventory.slice()
    let previousIndex = -1
    for (const { relative, previous, content } of changes) {
      const index = BRIDGE_FILES.indexOf(relative)
      if (index <= previousIndex || typeof content !== 'string') fail('HARNESS_PATH_INVALID')
      previousIndex = index
      const output = path.join(target, relative)
      if (fs.realpathSync(path.dirname(output)) !== path.dirname(output)) fail('HARNESS_PATH_INVALID')
      const input = Buffer.from(content, 'base64')
      if (!input.length || input.length > BRIDGE_FILE_LIMIT) fail('HARNESS_PACKAGE_INVALID')
      const current = bridgeBytes(output)
      // 中断时各模块只允许是原文件或已发布的新文件，不能用投影摘要掩盖被改动的旧文件。
      if ((current && sha256(current)) !== previous && !current?.equals(input)) fail('HARNESS_INTEGRITY_INVALID')
      replacements.set(relative, input)
      if (!files.includes(relative)) files.push(relative)
    }
    const manifest = files.length === inventory.length ? null : encoded(files)
    if (manifest && manifest.length > INVENTORY_LIMIT) fail('HARNESS_PACKAGE_TOO_LARGE')
    const digest = fingerprint(target, files, { replacements })
    if (pending) {
      if (pending.sha256 !== digest.sha256) fail('HARNESS_INTEGRITY_INVALID')
    } else {
      const staged = encoded(changes)
      atomicBytes(stage, staged)
      atomic(state, { ...ready, pendingBridge: { staged: sha256(staged), sha256: digest.sha256 } })
    }
    for (const [relative, input] of replacements) atomicBytes(path.join(target, relative), input)
    if (manifest) atomicBytes(path.join(target, 'inventory.json'), manifest)
    delete ready.pendingBridge
    ready.sha256 = digest.sha256
    ready.bytes = digest.bytes
    atomic(state, ready)
    fs.unlinkSync(stage)
    return files
  }
  function compatiblePackage(selected) {
    const target = path.join(versions, version(selected))
    if (!fs.lstatSync(target).isDirectory() || fs.lstatSync(target).isSymbolicLink()) fail('HARNESS_PATH_INVALID')
    const record = path.join(target, 'ready.json')
    if (!fs.lstatSync(record).isFile()) fail('HARNESS_PATH_INVALID')
    const ready = read(record, 65536)
    if (ready.version !== selected || ready.arch !== process.arch || ready.abi !== process.versions.modules) fail('HARNESS_ABI_MISMATCH')
    return { target, ready }
  }
  function verify(selected) {
    const { target, ready } = compatiblePackage(selected)
    const manifest = path.join(target, 'inventory.json')
    let inventory = read(manifest, INVENTORY_LIMIT)
    if (!Array.isArray(inventory)) fail('HARNESS_PACKAGE_INVALID')
    if (ready.pendingBridge) inventory = publishBridge(target, ready, inventory)
    let digest
    try { digest = fingerprint(target, inventory) } catch (error) {
      // 缺失已登记文件属于确定的包损坏。临时 I/O 故障仍交给宿主报告，不能因此丢掉默认选择。
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') fail('HARNESS_INTEGRITY_INVALID')
      throw error
    }
    const pending = ready.pendingAdaptation
    if (digest.sha256 !== ready.sha256 && digest.sha256 !== pending?.sha256) {
      // 入口已替换、清单还没提交：只在补齐路径后命中预先记录的摘要时才更新清单。
      if (!Array.isArray(pending?.added) || pending.added.length !== ADAPTER_FILES.length) fail('HARNESS_INTEGRITY_INVALID')
      inventory = inventory.concat(pending.added)
      digest = fingerprint(target, inventory)
      if (digest.sha256 !== pending.sha256) fail('HARNESS_INTEGRITY_INVALID')
      atomic(manifest, inventory, INVENTORY_LIMIT)
    }
    if (pending) {
      delete ready.pendingAdaptation
      ready.sha256 = digest.sha256
      ready.bytes = digest.bytes
      atomic(path.join(target, 'ready.json'), ready)
    }
    if (inventory.includes(BRIDGE_MANIFEST)) {
      const changes = bridgeChanges(target, selected, inventory)
      if (changes?.length) inventory = publishBridge(target, ready, inventory, changes)
      if (!changes) {
        const bridge = planBridgeUpdate(target, selected)
        if (bridge) adapt(target, ready, inventory, { relative: BRIDGE_MANIFEST, bytes: encoded(bridge) })
      }
    }
    const frontend = prepareAdapters(target, inventory)
    if (frontend) adapt(target, ready, inventory, frontend)
    return ready
  }
  function environment() {
    return { ok: true, abi: process.versions.modules, arch: process.arch, node: process.version }
  }
  function install(selected, integrity, lockDigest) {
    version(selected)
    if (!/^sha512-[A-Za-z0-9+/]{86}==$/u.test(integrity ?? '')) fail('HARNESS_INTEGRITY_INVALID')
    const target = path.join(versions, selected)
    if (fs.existsSync(target)) { report('verify', 90); verify(selected); report('done', 100); return { ok: true } }
    const stage = fs.mkdtempSync(path.join(versions, '.install-'))
    // 阶段进度：npm 自己解析依赖、下 tarball 时不吐可用百分比，所以这里只报阶段，
    // 界面按阶段完成度画条并显示已用时间，不假装知道剩余字节。
    let phase = 'prepare'
    try {
      report(phase, 5)
      fs.writeFileSync(path.join(stage, 'npmrc'), '', { mode: 0o600 })
      fs.writeFileSync(path.join(stage, 'global-npmrc'), '', { mode: 0o600 })
      const old = read(path.join(bundled, 'package.json'))
      const dependencies = { '@deepseek-ai/dsh': selected, '@deepseek-ai/dsh-base': selected, '@deepseek-ai/dsh-web-app': selected,
        pnpm: old.dependencies?.pnpm ?? '11.19.0', react: old.dependencies?.react ?? '18.3.1' }
      const spec = { name: 'dsh-mobile-harness-version', version: '1.0.0', private: true, dependencies }
      atomic(path.join(stage, 'package.json'), spec)
      const input = lockDigest ? directory(root, 'root/.dsh-mobile/npm-install') : null
      const metadata = path.join(stage, 'cache')
      const lockFile = path.join(stage, 'package-lock.json')
      const pinned = packagedLock(input, lockDigest, spec, selected, integrity)
      if (pinned) {
        phase = 'lock'
        report(phase, 25)
        atomic(lockFile, pinned)
      } else {
        phase = 'resolve'
        report(phase, 15)
        const resolve = [...npmArgs('install', stage, metadata), '--package-lock-only']
        run(resolve, stage)
        const lock = read(lockFile)
        phase = 'lock'
        report(phase, 25)
        // 首轮精确锁已通过全部校验时直接 npm ci。只有核心依赖分裂才固定闭包并重新求解。
        try { verifyLock(lock, selected, integrity) } catch (error) {
          if (error.message !== 'HARNESS_DEPENDENCY_MISMATCH') throw error
          spec.overrides = Object.fromEntries(Object.keys(lock.packages).map(location => location.split('node_modules/').at(-1))
            .filter(name => CORE.test(name)).map(name => [name, selected]))
          atomic(path.join(stage, 'package.json'), spec)
          fs.unlinkSync(lockFile)
          run([...resolve, '--prefer-offline'], stage)
          verifyLock(read(lockFile), selected, integrity)
        }
      }
      phase = 'fetch'
      report(phase, 35)
      // 仅 npm ci 可复用上次未完成的归档下载。npm 仍逐包按已校验的锁核对 SHA-512。
      run(npmArgs('ci', stage, input ? directory(input, 'cache') : metadata), stage)
      phase = 'bridge'
      report(phase, 78)
      const modules = path.join(stage, 'node_modules')
      const bridgeSource = fs.realpathSync(path.join(bundled, 'node_modules', BRIDGE))
      const bridgeTarget = path.join(modules, BRIDGE)
      fs.mkdirSync(bridgeTarget, { recursive: true, mode: 0o700 })
      for (const file of ['package.json', 'lib', 'cordis.patch.yml']) {
        fs.cpSync(path.join(bridgeSource, file), path.join(bridgeTarget, file), { recursive: true, dereference: true })
      }
      const dshManifest = path.join(modules, '@deepseek-ai/dsh/package.json')
      const cli = read(dshManifest)
      cli.dependencies[BRIDGE] = read(path.join(bridgeTarget, 'package.json')).version
      atomic(dshManifest, cli)
      phase = 'native'
      report(phase, 84)
      // node-pty 是 dsh-subprocess-local 的间接依赖，内置运行时用 pnpm 隔离安装，
      // 顶层没有它的软链，只有 createRequire 会在这里抛 MODULE_NOT_FOUND 并把安装永久卡住。
      // 发布包自带各平台 prebuilds/<platform>-<arch>/pty.node（lib/utils.js 优先加载），
      // 装好的树里已经有可加载的二进制就不再构建、也不再整包覆盖。
      const bundledModules = path.join(bundled, 'node_modules')
      const bundledAnchor = path.join(bundledModules, '@deepseek-ai/dsh/package.json')
      const ptyDirectory = locate(modules, path.join(modules, '@deepseek-ai/dsh/package.json'), 'node-pty')
      if (!ptyDirectory) fail('HARNESS_PACKAGE_INVALID')
      const nativeArch = process.platform + '-' + process.arch
      const nativePath = path.join('prebuilds', nativeArch, 'pty.node')
      const usable = file => {
        const stat = fs.lstatSync(file, { throwIfNoEntry: false })
        return Boolean(stat?.isFile() && stat.size > 0)
      }
      if (!usable(path.join(ptyDirectory, nativePath))) {
        const bundledPty = locate(bundledModules, bundledAnchor, 'node-pty')
        const reusable = bundledPty && usable(path.join(bundledPty, nativePath)) &&
          read(path.join(bundledPty, 'package.json')).version === read(path.join(ptyDirectory, 'package.json')).version
        if (reusable) {
          // 同版本随包二进制可直接沿用：只补本机架构这一个 prebuilds 子目录。
          fs.cpSync(path.join(bundledPty, 'prebuilds', nativeArch), path.join(ptyDirectory, 'prebuilds', nativeArch),
            { recursive: true, dereference: true })
        } else {
          const gyp = locate(bundledModules, bundledAnchor, 'node-gyp')
          if (!gyp) fail('HARNESS_PACKAGE_INVALID')
          run([path.join(gyp, 'bin/node-gyp.js'), 'rebuild', '--nodedir=' + path.join(root, 'opt/node')], ptyDirectory)
        }
      }
      phase = 'smoke'
      report(phase, 92)
      // 真实加载原生模块并创建 PTY；不以目录存在冒充可执行。
      run(['-e', 'const p=require(process.argv[1]);const t=p.spawn("/bin/true",[],{name:"xterm",cols:80,rows:24});t.onExit(e=>process.exit(e.exitCode));setTimeout(()=>process.exit(1),10000).unref()', ptyDirectory], stage, 20000)
      run([path.join(modules, '@deepseek-ai/dsh/lib/bin.js'), '--version'], stage, 30000)
      // 仅移除本次事务内部的 npm 缓存；锁文件与完整依赖树保留供离线核验。
      fs.rmSync(path.join(stage, 'cache'), { recursive: true, force: true })
      phase = 'record'
      report(phase, 96)
      // 补装 Android 适配层要在记录指纹之前完成，让 ready.json 覆盖最终安装树；
      // 旧版本在显式复核或启动异常后的 verify 里补装并刷新指纹（见 adapt）。
      const bridgeUpdate = planBridgeUpdate(stage, selected)
      if (bridgeUpdate) atomic(path.join(stage, BRIDGE_MANIFEST), bridgeUpdate)
      const frontend = prepareAdapters(stage)
      if (frontend) atomicBytes(path.join(stage, frontend.relative), frontend.bytes)
      const digest = fingerprint(stage)
      atomic(path.join(stage, 'inventory.json'), digest.files, INVENTORY_LIMIT)
      atomic(path.join(stage, 'ready.json'), { version: selected, abi: process.versions.modules, arch: process.arch, sha256: digest.sha256, bytes: digest.bytes })
      fs.renameSync(stage, target)
      report('done', 100)
      return { ok: true }
    } catch (error) {
      if (error && typeof error === 'object' && error.stage === undefined) error.stage = phase
      throw error
    } finally {
      if (fs.existsSync(stage) && path.dirname(stage) === versions && path.basename(stage).startsWith('.install-')) {
        try { fs.rmSync(stage, { recursive: true, force: true }) } catch {}
      }
    }
  }
  // checkpoint 会把内置的第三方插件（如 dshmarket）搬到保留区，并在原位留下链接。
  // 只认 profile 已登记、事务目录与包名都精确匹配的插件，不能把保留区当作通用依赖根。
  function preservedBundle(name, resolved) {
    if (name.startsWith('@deepseek-ai/') || name === BRIDGE ||
        ['react', 'react-dom', 'cordis'].includes(name)) return false
    const base = path.join(root, 'root/.dsh-mobile/plugin-manager/versions')
    const [transaction] = path.relative(base, resolved).split(path.sep)
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(transaction) ||
        resolved !== path.join(base, transaction, 'node_modules', name)) return false
    const manifest = path.join(resolved, 'package.json')
    const profileFile = path.join(root, 'root/.dsh/profiles/web/package.json')
    if (!fs.lstatSync(manifest).isFile() || read(manifest).name !== name || fs.realpathSync(profileFile) !== profileFile) return false
    const profile = read(profileFile)
    return [profile.dsh?.profile?.bundles, profile.dshMobile?.disabledBundles]
      .some(names => Array.isArray(names) && names.includes(name))
  }
  // 官方插件页用 pnpm hoisted 把按需包的依赖放到 web/node_modules。仅在遇到实体冲突时
  // 核对插件、依赖及安装清单，不执行插件代码，也不接受直接安装的核心包或链接清单。
  function isPluginDependency(base, name, source) {
    const manifest = folder => {
      const file = path.join(folder, 'package.json')
      if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() ||
          !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null
      return read(file, 1024 * 1024)
    }
    try {
      const profile = manifest(path.dirname(base))
      if (['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
        .some(key => Object.hasOwn(profile[key] ?? {}, name))) return false
      if ([profile.dsh?.profile?.bundles, profile.dshMobile?.disabledBundles]
        .some(list => Array.isArray(list) && list.includes(name))) return false
      const local = manifest(path.join(base, name))
      const active = manifest(source)
      if (local?.name !== name || local.dsh?.bundle || active?.name !== name || active.dsh?.bundle) return false
      version(local.version)
      version(active.version)
      for (const [id, deps] of SHARED_PLUGIN_DEPS) {
        if (!deps.includes(name)) continue
        const spec = profile.dependencies?.[id]
        if (![local.version, '^' + local.version, '~' + local.version].includes(spec)) continue
        const plugin = manifest(path.join(base, id))
        if (plugin?.name === id && plugin.version === local.version && typeof plugin.dsh?.bundle?.patch === 'string' &&
            plugin.dsh.bundle.patch.length > 0 && plugin.dependencies?.[name] === local.version) return true
      }
    } catch { /* 不完整或越界的清单按原有冲突处理。 */ }
    return false
  }

  function linkPluginDependency(base, target, source) {
    // 原目录留在本 profile 的隐藏目录，移出 Node 查找路径。建链失败先还原，不删用户文件。
    const backup = path.join(fs.mkdtempSync(path.join(base, '.dsh-shared-')), path.basename(target))
    fs.renameSync(target, backup)
    try { fs.symlinkSync(source, target, 'junction') } catch (error) {
      fs.renameSync(backup, target)
      throw error
    }
  }
  function prepare(selected) {
    // 复用接链进程比较 ABI，不再为一次正常切换重读整棵 npm 安装树。
    if (selected !== undefined) {
      const { ready } = compatiblePackage(selected)
      if (ready.pendingAdaptation || ready.pendingBridge) fail('HARNESS_PACKAGE_INVALID')
    }
    const modules = path.join(installed, 'node_modules')
    const packages = new Map()
    const queue = [installed]
    // 遍历真实依赖闭包，兼容 npm 扁平目录和内置 pnpm 隔离目录。
    while (queue.length) {
      const anchor = queue.pop()
      const pkg = read(path.join(anchor, 'package.json'))
      const req = createRequire(path.join(anchor, 'package.json'))
      for (const name of Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies })) {
        if (packages.has(name)) continue
        if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/u.test(name) || name.includes('..')) fail('HARNESS_PACKAGE_INVALID')
        const directory = req.resolve.paths(name)?.map(base => path.join(base, name)).find(candidate => fs.existsSync(path.join(candidate, 'package.json')))
        if (!directory) continue
        const resolved = fs.realpathSync(directory)
        if (packages.size > 10000) fail('HARNESS_PACKAGE_TOO_LARGE')
        if (!within(installed, resolved)) {
          if (anchor !== installed || directory !== path.join(modules, name) || !preservedBundle(name, resolved)) fail('HARNESS_PATH_INVALID')
          // 保持指向插件管理器维护的入口；不把插件的私有依赖提升到两个 profile 的模块根。
          packages.set(name, directory)
          continue
        }
        packages.set(name, resolved)
        queue.push(resolved)
      }
    }
    const profiles = directory(root, 'root/.dsh/profiles')
    for (const relative of ['node_modules', 'web/node_modules']) {
      const base = directory(profiles, relative)
      const scopes = new Set()
      for (const [name, source] of packages) {
        if (name.startsWith('@')) {
          const scope = name.split('/')[0]
          if (!scopes.has(scope)) {
            directory(base, scope)
            scopes.add(scope)
          }
        }
        const target = path.join(base, name)
        // 仅处理官方按需包带来的间接依赖。共享根的实体冲突、未知来源和插件本体仍受保护。
        const existing = fs.lstatSync(target, { throwIfNoEntry: false })
        if (existing) {
          if (!existing.isSymbolicLink()) {
            if (CORE.test(name)) {
              if (relative !== 'web/node_modules' || !isPluginDependency(base, name, source)) fail('HARNESS_PROFILE_CONFLICT')
              linkPluginDependency(base, target, source)
            }
            continue
          }
          if (fs.readlinkSync(target) === source) continue
          fs.unlinkSync(target)
        }
        fs.symlinkSync(source, target, 'junction')
      }
    }
    return { ok: true }
  }
  function verifyAndPrepare(selected) {
    verify(selected)
    report('prepare', 0)
    return prepare()
  }
  function remove(selected) {
    const target = path.join(versions, version(selected))
    if (!fs.lstatSync(target).isDirectory() || fs.lstatSync(target).isSymbolicLink()) fail('HARNESS_PATH_INVALID')
    fs.rmSync(target, { recursive: true })
    return { ok: true }
  }
  return { install, verify, prepare, verifyAndPrepare, remove, environment }
}
module.exports = { version, verifyLock, fingerprint, createManager }
if (require.main === module) {
  const report = (stage, percent) => process.stdout.write('HARNESS-PROGRESS ' + JSON.stringify({ stage, percent }) + '\n')
  try {
    const [operation, selected, integrity, lockDigest] = process.argv.slice(2)
    const manager = createManager('/', spawnSync, report)
    if (!['install', 'verify', 'prepare', 'verifyAndPrepare', 'remove', 'environment'].includes(operation)) fail('HARNESS_VERSION_INVALID')
    const result = manager[operation](selected, integrity, lockDigest)
    process.stdout.write('\n' + JSON.stringify(result) + '\n')
  } catch (error) {
    const code = /^HARNESS_[A-Z_]+$/u.test(error.message) ? error.message : 'HARNESS_PACKAGE_FAILED'
    process.stdout.write('\n' + JSON.stringify({
      error: code,
      ...(error.stage ? { stage: error.stage } : {}),
      ...(error.detail ? { detail: error.detail } : {}),
    }) + '\n')
    process.exitCode = 1
  }
}
