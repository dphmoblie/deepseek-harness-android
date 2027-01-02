'use strict'

// 商店只接受 APK 随附的精确发行包。下载缓存不参与模块解析，安装不运行 npm 脚本。
const fs = require('node:fs')
const https = require('node:https')
const path = require('node:path')
const crypto = require('node:crypto')
const { gunzipSync } = require('node:zlib')
const { createRequire } = require('node:module')
const catalog = require('./plugin-store.json')
const MAX_ARCHIVE = 8 * 1024 * 1024
const MAX_EXPANDED = 24 * 1024 * 1024
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[a-zA-Z0-9.-]{1,40})?$/

function download(pkg) {
  const file = pkg.id.split('/').pop() + '-' + pkg.version + '.tgz'
  return new Promise((resolve, reject) => {
    const request = https.get({ hostname: 'registry.npmjs.org', family: 4, path: `/${pkg.id}/-/${file}`, agent: false }, response => {
      const parts = []
      let length = 0
      if (response.statusCode !== 200) { response.destroy(); reject(); return }
      response.on('data', chunk => {
        length += chunk.length
        if (length > pkg.bytes) { response.destroy(); reject() } else parts.push(chunk)
      })
      response.on('error', reject)
      response.on('aborted', reject)
      response.on('end', () => resolve(Buffer.concat(parts)))
    })
    const timer = setTimeout(() => request.destroy(new Error('PLUGIN_UPDATE_FAILED')), 45000)
    request.on('error', reject)
    request.on('close', () => clearTimeout(timer))
  })
}

function createStore(ctx, options = {}) {
  const { root, home, profile, journal, modules, fallbackModules, atomic, read, exists, manifest, fail, validName,
    protectedPackage, resolvePackage, runtimeDshVersion, loadPatches, bundlePatchFiles, preservePluginData,
    refreshState, recoverJournal, versionDirectory, recordPrevious,
    installExactNpm, reconcileRuntimePackages, linkUnresolvedRuntimeDependencies, checkNativeAddons } = ctx
  const npm = createRequire(path.join(root, 'opt/node/lib/node_modules/npm/bin/npm-cli.js'))
  const { releases, dependencies, plugins = {} } = options.catalog ?? catalog
  const indexFile = path.join(home, 'store-v1.json')
  const cache = path.join(home, 'archives')
  const invalid = () => fail('PLUGIN_CONFIG_INVALID')
  const badInput = () => fail('PLUGIN_INPUT_INVALID')
  const ids = new Set(releases.map(r => r.id))
  const isLive = row => row?.source === 'npm'
  const isAllowedLiveId = id => {
    try {
      const name = validName(id)
      return !protectedPackage(name) && !name.startsWith('@deepseek-harness/') && name !== 'dshmarket'
    } catch { return false }
  }
  const digest = data => 'sha512-' + crypto.createHash('sha512').update(data).digest('base64')
  // 管理区和版本目录必须全是真实目录；只有模块入口及宿主依赖允许为链接。
  function plain(file) {
    const relative = path.relative(root, file)
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) fail('PLUGIN_PATH_INVALID')
    let cursor = root
    for (const part of relative.split(path.sep)) {
      cursor = path.join(cursor, part)
      if (exists(cursor) && fs.lstatSync(cursor).isSymbolicLink()) fail('PLUGIN_PATH_INVALID')
    }
    return file
  }
  function release(id, version, host) {
    if (protectedPackage(validName(id)) || id.startsWith('@deepseek-harness/') || id === 'dshmarket') fail('PLUGIN_PROTECTED')
    if (typeof host !== 'string' || !VERSION.test(host) || typeof version !== 'string' || !VERSION.test(version)) badInput()
    const row = releases.find(r => r.id === id && r.version === version && r.hosts.includes(host))
    if (!row) fail('PLUGIN_ENGINE_UNSUPPORTED', id)
    return row
  }
  function packages(row) {
    return [row, ...row.dependencies.map(id => dependencies.find(p => p.id === id) ?? invalid())]
  }
  function archive(pkg) {
    if (protectedPackage(validName(pkg.id)) || !VERSION.test(pkg.version) || !Number.isSafeInteger(pkg.bytes) ||
        pkg.bytes < 1 || pkg.bytes > MAX_ARCHIVE || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity)) invalid()
    return plain(path.join(cache, Buffer.from(pkg.integrity.slice(7), 'base64').toString('hex') + '.tgz'))
  }
  function cached(pkg) {
    const file = archive(pkg)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    return stat?.isFile() && stat.size === pkg.bytes
  }
  function verified(pkg) {
    if (!cached(pkg)) return null
    const data = fs.readFileSync(archive(pkg))
    return digest(data) === pkg.integrity ? data : null
  }
  async function fetchRelease(row) {
    for (const pkg of packages(row)) {
      if (verified(pkg)) continue
      let bytes
      try { bytes = await (options.download ?? download)(pkg) } catch { fail('PLUGIN_UPDATE_FAILED', pkg.id) }
      if (!Buffer.isBuffer(bytes) || bytes.length !== pkg.bytes || digest(bytes) !== pkg.integrity) fail('PLUGIN_STORE_INTEGRITY', pkg.id)
      fs.mkdirSync(plain(cache), { recursive: true, mode: 0o700 })
      const tmp = path.join(cache, crypto.randomUUID() + '.tmp')
      try {
        fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 })
        fs.renameSync(tmp, archive(pkg))
      } finally { if (exists(tmp)) fs.unlinkSync(tmp) }
    }
  }
  // 用运行时自带的 npm 解析器，仅接受普通文件和目录；限制解压体积和文件数。
  function extract(pkg, dir) {
    const data = verified(pkg)
    if (!data) fail('PLUGIN_STORE_INTEGRITY', pkg.id)
    const tar = options.tar ?? npm('tar')
    fs.mkdirSync(plain(dir), { recursive: true, mode: 0o700 })
    let count = 0
    const stream = tar.x({ cwd: dir, strip: 1, sync: true, strict: true, preserveOwner: false, noChmod: true,
      filter: (name, entry) => {
        const parts = name.replace(/\/$/, '').split('/')
        if (++count > 4096 || name.length > 512 || parts[0] !== 'package' || parts.length < 2 || parts.length > 24 ||
            parts.some(p => !p || p === '..' || p === '.' || p === 'node_modules' || /[\\:\x00-\x1f]/.test(p)) ||
            !['File', 'Directory'].includes(entry.type) || /(?:\.node|\/binding\.gyp)$/i.test(name)) fail('PLUGIN_PATH_INVALID')
        return true
      } })
    stream.end(gunzipSync(data, { maxOutputLength: MAX_EXPANDED }))
    const m = read(plain(path.join(dir, 'package.json')))
    if (m.name !== pkg.id || m.version !== pkg.version || m.binary || m.gypfile || m.optionalDependencies ||
        ['install', 'preinstall', 'postinstall'].some(key => m.scripts?.[key])) fail('PLUGIN_STORE_INTEGRITY', pkg.id)
    return m
  }
  function validate(index) {
    if (index?.format !== 1 || typeof index.active !== 'string' || !VERSION.test(index.active) ||
        !Array.isArray(index.copies) || index.copies.length > 128) invalid()
    const keys = new Set(), selected = new Set(), transactions = new Set()
    for (const row of index.copies) {
      if (row.source !== undefined && row.source !== 'catalog' && row.source !== 'npm') invalid()
      if (isLive(row)) {
        if (!isAllowedLiveId(row.id) || typeof row.version !== 'string' || !VERSION.test(row.version) ||
            typeof row.host !== 'string' || !VERSION.test(row.host) ||
            (row.integrity !== null && (typeof row.integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(row.integrity)))) invalid()
      } else {
        const pkg = release(row.id, row.version, row.host)
        if (row.integrity !== pkg.integrity) invalid()
      }
      const key = `${row.id}:${row.host}`
      if (typeof row.transaction !== 'string' || !UUID.test(row.transaction) ||
          ['selected', 'locked', 'enabled'].some(k => typeof row[k] !== 'boolean') || row.locked && !row.selected ||
          keys.has(key + ':' + row.version) || transactions.has(row.transaction) || row.selected && selected.has(key)) invalid()
      keys.add(key + ':' + row.version)
      transactions.add(row.transaction)
      if (row.selected) selected.add(key)
    }
    return index
  }
  function index() {
    return validate(exists(plain(indexFile)) ? read(indexFile, 131072) : { format: 1, active: runtimeDshVersion(), copies: [] })
  }
  const targetOf = row => plain(path.join(home, 'versions', row.transaction, 'node_modules', row.id))
  const current = (state, id, host) => state.copies.find(c => c.id === id && c.host === host && c.selected)
  function checkPackage(row, dir, mode) {
    const pkg = read(plain(path.join(dir, 'package.json')))
    if (pkg.name !== row.id || pkg.version !== row.version) fail('PLUGIN_STORE_INTEGRITY', row.id)
    const patches = bundlePatchFiles(pkg) ?? invalid()
    for (const file of patches) {
      if (file.split('/').includes('..')) fail('PLUGIN_PATH_INVALID')
      loadPatches(plain(path.join(dir, file)))
    }
    const semver = options.semver ?? npm('semver')
    const matches = (v, range) => typeof range === 'string' && range.trim() && range.length <= 256 && semver.satisfies(v, range, { includePrerelease: true })
    const peers = Object.entries(pkg.peerDependencies ?? {})
    const ranges = pkg.engines?.dsh !== undefined ? [pkg.engines.dsh] : peers.filter(([id]) => /^@deepseek-ai\/dsh(?:-|$)/.test(id)).map(([, r]) => r)
    if (pkg.dsh?.engines?.dsh !== undefined) ranges.push(pkg.dsh.engines.dsh)
    if (!ranges.length || !ranges.every(r => matches(row.host, r)) || pkg.engines?.node && !matches(process.versions.node, pkg.engines.node)) fail('PLUGIN_ENGINE_UNSUPPORTED', row.id)
    const selected = release(row.id, row.version, row.host)
    if (selected.node && selected.node !== pkg.engines?.node) fail('PLUGIN_STORE_INTEGRITY', row.id)
    if (selected.react && selected.react !== pkg.peerDependencies?.react) fail('PLUGIN_STORE_INTEGRITY', row.id)
    const pinned = packages(selected).slice(1)
    // 只补收录时核对过的服务端导入。不可扫描插件数据猜依赖，更不能链接另一个插件的私有副本。
    const required = new Set(plugins[row.id]?.serverImports ?? [])
    const extra = []
    for (const name of required) {
      if (!/^@deepseek-ai\/(?:cordis|dsh-[a-z0-9-]+)$/.test(name)) invalid()
      extra.push([name, name === '@deepseek-ai/cordis' ? '^4.1.0' : row.host])
    }
    const local = path.resolve(dir, ...row.id.split('/').map(() => '..'))
    for (const [name, range] of [...Object.entries(pkg.dependencies ?? {}), ...peers, ...extra]) {
      validName(name)
      const dep = pinned.find(p => p.id === name)
      if (dep) {
        const m = read(plain(path.join(local, name, 'package.json')))
        if (m.name !== name || m.version !== dep.version || !matches(m.version, range)) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
        continue
      }
      if (!protectedPackage(name)) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
      if (mode === 'prepare') continue
      const source = resolvePackage(name)
      const dest = path.join(local, name)
      plain(path.dirname(dest))
      if (!source && !required.has(name) && pkg.peerDependenciesMeta?.[name]?.optional && !pkg.dependencies?.[name]) {
        if (exists(dest)) {
          if (mode === 'verify' || !fs.lstatSync(dest).isSymbolicLink()) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
          fs.unlinkSync(dest)
        }
        continue
      }
      // 只接当前宿主的实体。不得从某个旧事务或其它插件目录借用同名核心包。
      const resolved = source && source.startsWith(path.join(root, 'opt/dsh/node_modules') + path.sep) && read(path.join(source, 'package.json'))
      if (!resolved || resolved.name !== name || !matches(resolved.version, range)) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
      if (mode === 'verify') {
        if (!exists(dest) || !fs.lstatSync(dest).isSymbolicLink() || !fs.existsSync(dest) ||
            fs.realpathSync(dest) !== source) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
        continue
      }
      if (exists(dest)) {
        if (!fs.lstatSync(dest).isSymbolicLink()) fail('PLUGIN_PATH_INVALID')
        if (fs.existsSync(dest) && fs.realpathSync(dest) === source) continue
        fs.unlinkSync(dest)
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 })
      fs.symlinkSync(source, dest, 'junction')
    }
  }
  function checkLivePackage(row, dir, mode) {
    const pkg = read(plain(path.join(dir, 'package.json')))
    if (pkg.name !== row.id || pkg.version !== row.version) fail('PLUGIN_STORE_INTEGRITY', row.id)
    if (checkNativeAddons && checkNativeAddons(dir)) fail('PLUGIN_NATIVE_UNSUPPORTED', row.id)
    const patches = bundlePatchFiles(pkg) ?? invalid()
    for (const file of patches) {
      if (file.split('/').includes('..')) fail('PLUGIN_PATH_INVALID')
      loadPatches(plain(path.join(dir, file)))
    }
    const semver = options.semver ?? npm('semver')
    const matches = (v, range) => typeof range === 'string' && range.trim() && range.length <= 256 && semver.satisfies(v, range, { includePrerelease: true })
    if (pkg.engines?.node && !matches(process.versions.node, pkg.engines.node)) fail('PLUGIN_ENGINE_UNSUPPORTED', row.id)
    const peers = Object.entries(pkg.peerDependencies ?? {})
    const ranges = pkg.engines?.dsh !== undefined ? [pkg.engines.dsh] : peers.filter(([id]) => /^@deepseek-ai\/dsh(?:-|$)/.test(id)).map(([, r]) => r)
    if (pkg.dsh?.engines?.dsh !== undefined) ranges.push(pkg.dsh.engines.dsh)
    if (ranges.length && !ranges.every(r => matches(row.host, r))) fail('PLUGIN_ENGINE_UNSUPPORTED', row.id)
    if (mode === 'prepare') return
    const local = path.resolve(dir, ...row.id.split('/').map(() => '..'))
    const versionRoot = path.dirname(local)
    const hostModulesPrefix = path.join(root, 'opt/dsh/node_modules') + path.sep
    for (const [name, range] of peers) {
      if (!protectedPackage(name)) continue
      const source = resolvePackage(name)
      const dest = path.join(local, name)
      plain(path.dirname(dest))
      if (!source && pkg.peerDependenciesMeta?.[name]?.optional && !pkg.dependencies?.[name]) {
        if (exists(dest)) {
          if (mode === 'verify' || !fs.lstatSync(dest).isSymbolicLink()) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
          fs.unlinkSync(dest)
        }
        continue
      }
      const resolved = source && source.startsWith(hostModulesPrefix) && read(path.join(source, 'package.json'))
      if (!resolved || resolved.name !== name || !matches(resolved.version, range)) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
      if (mode === 'verify') {
        if (exists(dest) && (!fs.lstatSync(dest).isSymbolicLink() || !fs.existsSync(dest) || fs.realpathSync(dest) !== source)) {
          fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
        }
        continue
      }
      if (exists(dest)) {
        if (fs.lstatSync(dest).isSymbolicLink()) {
          if (fs.existsSync(dest) && fs.realpathSync(dest) === source) continue
          fs.unlinkSync(dest)
        } else {
          fs.rmSync(dest, { recursive: true, force: true })
        }
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 })
      fs.symlinkSync(source, dest, 'junction')
    }
    if (mode === 'link') {
      if (reconcileRuntimePackages) reconcileRuntimePackages(local, versionRoot)
      const stagedNames = []
      for (const item of fs.readdirSync(local)) {
        if (item === '.bin' || item.startsWith('.')) continue
        if (item.startsWith('@')) {
          for (const child of fs.readdirSync(path.join(local, item))) stagedNames.push(validName(item + '/' + child))
        } else stagedNames.push(validName(item))
      }
      if (linkUnresolvedRuntimeDependencies) linkUnresolvedRuntimeDependencies(local, stagedNames)
    } else if (mode === 'verify') {
      for (const item of fs.readdirSync(local)) {
        if (item === '.bin' || item.startsWith('.')) continue
        const entries = item.startsWith('@')
          ? fs.readdirSync(path.join(local, item)).map(c => [item + '/' + c, path.join(local, item, c)])
          : [[item, path.join(local, item)]]
        for (const [name, full] of entries) {
          if (!protectedPackage(name)) continue
          const source = resolvePackage(name)
          if (!source || !source.startsWith(hostModulesPrefix) || !fs.lstatSync(full).isSymbolicLink() ||
              !fs.existsSync(full) || fs.realpathSync(full) !== source) {
            fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
          }
        }
      }
    }
  }
  function prepare(pkg, host, previous, transaction) {
    const row = { id: pkg.id, version: pkg.version, host, transaction, integrity: pkg.integrity,
      selected: true, locked: false, enabled: previous?.enabled ?? true }
    const dir = targetOf(row)
    const local = plain(path.join(home, 'versions', row.transaction, 'node_modules'))
    for (const item of packages(pkg)) {
      const m = extract(item, path.join(local, item.id))
      if (item !== pkg && Object.keys(m.dependencies ?? {}).length) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', item.id)
    }
    checkPackage(row, dir, 'prepare')
    // 只迁移同一宿主的数据。回选历史版本时复用其原有数据，不反向覆盖旧格式。
    if (previous) preservePluginData(pkg.id, dir, targetOf(previous))
    return row
  }
  // 只改商店负责的组合包；保留官方、导入包的顺序和子插件设置。恢复记录不含完整用户配置。
  function profileRows(config, managed) {
    const order = config.value.dshMobile?.bundleOrder ?? config.names
    if (!Array.isArray(order)) invalid()
    return [...managed].map(id => ({ id, position: order.indexOf(id), enabled: config.names.includes(id) ? config.enabled.includes(id) : null }))
  }
  function writeProfile(rows) {
    const config = manifest()
    if (!Array.isArray(rows) || rows.length > 64 || new Set(rows.map(r => r.id)).size !== rows.length) invalid()
    const keep = id => !rows.some(r => r.id === id)
    const order = [...new Set([...(config.value.dshMobile?.bundleOrder ?? []), ...config.names])].filter(id => keep(id) && config.names.includes(id))
    const enabled = new Set(config.enabled.filter(keep))
    for (const row of [...rows].sort((a, b) => a.position - b.position)) {
      if ((!ids.has(row.id) && !isAllowedLiveId(row.id)) || ![null, true, false].includes(row.enabled) || !Number.isInteger(row.position) || row.position < -1 || row.position > 32) invalid()
      if (row.enabled === null) continue
      order.splice(row.position < 0 ? order.length : row.position, 0, row.id)
      if (row.enabled) enabled.add(row.id)
    }
    if (order.length > 32) invalid()
    config.value.dsh.profile.bundles = order.filter(id => enabled.has(id))
    config.value.dshMobile = { ...config.value.dshMobile, bundleOrder: order, disabledBundles: order.filter(id => !enabled.has(id)) }
    atomic(profile, config.value)
    if (!refreshState()) fail('PLUGIN_RECOVERY_FAILED')
  }
  function restore(before) {
    const state = validate(before.index)
    writeProfile(before.rows)
    atomic(plain(indexFile), state)
  }
  function capture(state, config) {
    for (const row of state.copies) {
      if (row.host === state.active && row.selected && config.names.includes(row.id)) row.enabled = config.enabled.includes(row.id)
    }
  }
  // 包级启停由旧入口写入。只同步当前宿主的索引，避免版本切换确认仍显示切换前的旧选择。
  function rememberEnabled() {
    const state = index()
    if (state.active !== runtimeDshVersion()) return
    const before = JSON.stringify(state)
    capture(state, manifest())
    if (JSON.stringify(state) !== before) atomic(plain(indexFile), state)
  }
  function linkSource(row) {
    if (!row) return null
    const dir = targetOf(row)
    return row.enabled || exists(dir) ? dir : null
  }
  function apply(before, next, adopting = null) {
    const host = runtimeDshVersion()
    next.active = host
    validate(next)
    const managed = new Set([...before.copies, ...next.copies].map(row => row.id))
    const rows = profileRows(manifest(), managed)
    const desired = []
    const entries = []
    const txn = crypto.randomUUID()
    for (const { id, position } of rows) {
      const row = current(next, id, host)
      desired.push({ id, position, enabled: row?.enabled ?? null })
      const source = linkSource(row)
      // 已停用的组合包不加载，不能因为它的依赖损坏而挡住安全启动。重新启用时必须再次复核。
      if (row?.enabled) {
        if (isLive(row)) checkLivePackage(row, source, 'link')
        else checkPackage(row, source, 'link')
      }
      // 不写入官方安装树，也不替换非托管的实体目录。旧版导入只接管已有的保留区链接。
      const matches = modules.map(base => path.join(base, id)).filter(exists)
      const target = matches[0] ?? path.join(fallbackModules, id)
      if (matches.length > 1 || ![fallbackModules, path.join(root, 'root/.dsh/profiles/web/node_modules')].includes(path.resolve(target, ...id.split('/').map(() => '..')))) fail('PLUGIN_PROTECTED', id)
      plain(path.dirname(target))
      const hadOriginal = exists(target)
      if (hadOriginal) {
        if (!fs.lstatSync(target).isSymbolicLink()) fail('PLUGIN_PROTECTED', id)
        const installed = resolvePackage(id)
        const owned = before.copies.some(c => c.id === id && installed === targetOf(c))
        if (installed && !owned && !(adopting === id && versionDirectory(id, installed))) fail('PLUGIN_PROTECTED', id)
        if (source && installed === source) continue
      } else if (!source) continue
      const backup = plain(path.join(home, 'backups', txn, String(entries.length)))
      entries.push({ target, source, backup, hadOriginal })
    }
    if (!entries.length && JSON.stringify(rows) === JSON.stringify(desired)) {
      if (JSON.stringify(before) !== JSON.stringify(next)) atomic(plain(indexFile), next)
      return
    }
    atomic(journal, { store: { index: before, rows }, entries: entries.map(e => ({ target: path.relative(root, e.target), backup: path.relative(root, e.backup), hadOriginal: e.hadOriginal })) })
    try {
      for (const entry of entries) {
        fs.mkdirSync(path.dirname(entry.target), { recursive: true, mode: 0o700 })
        fs.mkdirSync(path.dirname(entry.backup), { recursive: true, mode: 0o700 })
        if (entry.hadOriginal) fs.renameSync(entry.target, entry.backup)
        if (entry.source) fs.symlinkSync(entry.source, entry.target, 'junction')
      }
      writeProfile(desired)
      for (const id of managed) {
        const row = current(next, id, host)
        const expected = linkSource(row)
        if (resolvePackage(id) !== expected) fail('PLUGIN_LINK_UNSUPPORTED', id)
      }
      atomic(plain(indexFile), next)
      fs.unlinkSync(journal)
    } catch (error) { recoverJournal(); throw error }
    for (const e of entries) {
      try { if (e.hadOriginal) fs.unlinkSync(e.backup) } catch { /* 已提交，不改变生效结果。 */ }
    }
    try { fs.rmdirSync(path.join(home, 'backups', txn)) } catch { /* 仅清理本次空目录。 */ }
  }
  function sync() {
    const before = index()
    const next = structuredClone(before)
    capture(next, manifest())
    apply(before, next)
  }
  function summary() {
    const host = runtimeDshVersion()
    const state = index()
    capture(state, manifest())
    // 只在商店有缓存时复核，多个发行版共享的依赖只读一遍；同尺寸损坏不能显示为可离线安装。
    const checked = new Map()
    const available = pkg => {
      if (!checked.has(pkg.integrity)) checked.set(pkg.integrity, verified(pkg) !== null)
      return checked.get(pkg.integrity)
    }
    return { host, copies: state.copies.map(({ id, version, host, selected, enabled, locked, source }) => ({ id, version, host, selected, enabled, locked, source: source ?? 'catalog' })),
      downloads: releases.filter(r => packages(r).every(available)).map(({ id, version }) => ({ id, version })) }
  }
  async function action(op, id, version, host) {
    if (op === 'live-install') {
      if (!isAllowedLiveId(id)) fail('PLUGIN_PROTECTED')
      if (typeof host !== 'string' || !VERSION.test(host) || typeof version !== 'string' || !VERSION.test(version)) badInput()
      const before = index()
      const next = structuredClone(before)
      const active = runtimeDshVersion()
      if (!next.copies.length) next.active = active
      if (active !== next.active) fail('PLUGIN_RECOVERY_FAILED')
      const config = manifest()
      capture(next, config)
      let copy = next.copies.find(c => c.id === id && c.host === host && c.version === version)
      const previous = current(next, id, host)
      let created = null
      let adopting = null
      try {
        if (previous?.locked && previous !== copy) fail('PLUGIN_STORE_IN_USE', id)
        const adopt = !next.copies.some(c => c.id === id) && config.names.includes(id)
        if (adopt && host !== active) fail('PLUGIN_STORE_IN_USE', id)
        if (!copy) {
          if (next.copies.length >= 128) invalid()
          const transaction = crypto.randomUUID()
          const versions = plain(path.join(home, 'versions'))
          fs.mkdirSync(versions, { recursive: true, mode: 0o700 })
          const dir = plain(path.join(versions, transaction))
          fs.mkdirSync(dir, { mode: 0o700 })
          created = dir
          ;(options.installExactNpm ?? installExactNpm)(id, version, dir)
          copy = { id, version, host, transaction, source: 'npm', integrity: null,
            selected: true, locked: false, enabled: previous?.enabled ?? true }
          const targetDir = targetOf(copy)
          if (!exists(path.join(targetDir, 'package.json'))) fail('PLUGIN_UPDATE_FAILED', id)
          checkLivePackage(copy, targetDir, 'prepare')
          if (previous) preservePluginData(id, targetDir, targetOf(previous))
          else if (adopt) {
            const original = versionDirectory(id, resolvePackage(id))
            if (!original) fail('PLUGIN_PROTECTED', id)
            preservePluginData(id, targetDir)
            copy.enabled = config.enabled.includes(id)
            recordPrevious(id, original)
            adopting = id
          }
          next.copies.push(copy)
        } else if (host !== active) {
          if (isLive(copy)) checkLivePackage(copy, targetOf(copy), 'prepare')
          else checkPackage(copy, targetOf(copy), 'prepare')
        }
        if (previous && previous !== copy) previous.selected = false
        copy.selected = true
        if (previous) copy.enabled = previous.enabled
        if (host === active) apply(before, next, adopting)
        else atomic(plain(indexFile), validate(next))
      } catch (error) {
        if (created && !exists(journal)) {
          try { fs.rmSync(plain(created), { recursive: true }) } catch { /* 留给显式清理，保留原错误。 */ }
        }
        throw error
      }
      return
    }
    const existingLive = ['lock', 'unlock', 'unbind'].includes(op) && isAllowedLiveId(id) &&
      typeof host === 'string' && VERSION.test(host) && typeof version === 'string' && VERSION.test(version)
      ? index().copies.find(c => c.id === id && c.host === host && c.version === version && isLive(c))
      : null
    const pkg = existingLive ? null : release(id, version, host)
    if (op === 'download') return fetchRelease(pkg)
    // 切换独立 Harness 不会更换 Node。仅下载可以留给以后的 Ubuntu 运行时使用。
    if (op === 'install' && pkg.node && !(options.semver ?? npm('semver')).satisfies(process.versions.node, pkg.node, { includePrerelease: true })) {
      fail('PLUGIN_ENGINE_UNSUPPORTED', id)
    }
    const before = index()
    const next = structuredClone(before)
    const active = runtimeDshVersion()
    if (!next.copies.length) next.active = active
    if (active !== next.active) fail('PLUGIN_RECOVERY_FAILED')
    const config = manifest()
    capture(next, config)
    let copy = next.copies.find(c => c.id === id && c.host === host && c.version === version)
    const previous = current(next, id, host)
    if (op === 'remove') {
      if (next.copies.some(c => c.id === id && c.version === version && c.selected)) fail('PLUGIN_STORE_IN_USE', id)
      // 只释放无绑定的缓存；旧版数据目录仍保留，避免清理安装包时丢失用户数据。
      const file = archive(pkg)
      if (exists(file)) fs.unlinkSync(file)
      return
    }
    // 新副本独占一个事务目录。失败时只回收本次未发布且不再需要回放的目录。
    let created = null
    let adopting = null
    try {
      if (op === 'lock' || op === 'unlock') {
        if (!copy?.selected) badInput()
        copy.locked = op === 'lock'
      } else if (op === 'unbind') {
        if (!copy?.selected) badInput()
        if (copy.locked) fail('PLUGIN_STORE_IN_USE', id)
        copy.selected = false
      } else if (op === 'install') {
        if (previous?.locked && previous !== copy) fail('PLUGIN_STORE_IN_USE', id)
        const adopt = !next.copies.some(c => c.id === id) && config.names.includes(id)
        if (adopt && host !== active) fail('PLUGIN_STORE_IN_USE', id)
        if (!copy) {
          if (next.copies.length >= 128) invalid()
          await fetchRelease(pkg)
          const transaction = crypto.randomUUID()
          const versions = plain(path.join(home, 'versions'))
          fs.mkdirSync(versions, { recursive: true, mode: 0o700 })
          const dir = plain(path.join(versions, transaction))
          fs.mkdirSync(dir, { mode: 0o700 })
          created = dir
          copy = prepare(pkg, host, previous, transaction)
          if (adopt) {
            const original = versionDirectory(id, resolvePackage(id))
            if (!original) fail('PLUGIN_PROTECTED', id)
            preservePluginData(id, targetOf(copy))
            copy.enabled = config.enabled.includes(id)
            recordPrevious(id, original)
            adopting = id
          }
          next.copies.push(copy)
        } else if (host !== active) {
          // 撤回再绑定的历史版本也要复核，尚未挂载目标时只检查主包和固定依赖。
          checkPackage(copy, targetOf(copy), 'prepare')
        }
        if (previous && previous !== copy) previous.selected = false
        copy.selected = true
        if (previous) copy.enabled = previous.enabled
      } else badInput()
      // 预装其他宿主只发布索引，不碰当前的插件列表、数据和链接。
      if (host === active && (op === 'install' || op === 'unbind')) apply(before, next, adopting)
      else atomic(plain(indexFile), validate(next))
    } catch (error) {
      if (created && !exists(journal)) {
        try { fs.rmSync(plain(created), { recursive: true }) } catch { /* 留给显式清理，保留原错误。 */ }
      }
      throw error
    }
  }
  function verifyEnabled(id, mode) {
    const state = index()
    const row = current(state, id, runtimeDshVersion())
    if (!row || row.host !== state.active || resolvePackage(id) !== targetOf(row)) fail('PLUGIN_STORE_STALE')
    if (isLive(row)) checkLivePackage(row, targetOf(row), mode)
    else checkPackage(row, targetOf(row), mode)
  }
  return { index, summary, sync, action, restore, verifyEnabled, rememberEnabled }
}
module.exports = { createStore }
