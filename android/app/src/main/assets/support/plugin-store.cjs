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
    refreshState, recoverJournal, lockQuiet, linkUnresolvedRuntimeDependencies, versionDirectory, recordPrevious } = ctx
  const npm = createRequire(path.join(root, 'opt/node/lib/node_modules/npm/bin/npm-cli.js'))
  const { releases, dependencies } = options.catalog ?? catalog
  const indexFile = path.join(home, 'store-v1.json')
  const cache = path.join(home, 'archives')
  const invalid = () => fail('PLUGIN_CONFIG_INVALID')
  const badInput = () => fail('PLUGIN_INPUT_INVALID')
  const ids = new Set(releases.map(r => r.id))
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
    if (protectedPackage(validName(id))) fail('PLUGIN_PROTECTED')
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
        !Array.isArray(index.copies) || index.copies.length > 64) invalid()
    const keys = new Set(), selected = new Set(), transactions = new Set()
    for (const row of index.copies) {
      const pkg = release(row.id, row.version, row.host)
      const key = `${row.id}:${row.host}`
      if (row.integrity !== pkg.integrity || typeof row.transaction !== 'string' || !UUID.test(row.transaction) ||
          ['selected', 'locked', 'enabled'].some(k => typeof row[k] !== 'boolean') || row.locked && !row.selected ||
          keys.has(key + ':' + row.version) || transactions.has(row.transaction) || row.selected && selected.has(key)) invalid()
      keys.add(key + ':' + row.version)
      transactions.add(row.transaction)
      if (row.selected) selected.add(key)
    }
    return index
  }
  function index() {
    return validate(exists(plain(indexFile)) ? read(indexFile, 65536) : { format: 1, active: runtimeDshVersion(), copies: [] })
  }
  const targetOf = row => plain(path.join(home, 'versions', row.transaction, 'node_modules', row.id))
  const current = (state, id, host) => state.copies.find(c => c.id === id && c.host === host && c.selected)
  function checkPackage(row, dir, active) {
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
    const pinned = packages(release(row.id, row.version, row.host)).slice(1)
    const local = path.resolve(dir, ...row.id.split('/').map(() => '..'))
    for (const [name, range] of [...Object.entries(pkg.dependencies ?? {}), ...peers]) {
      validName(name)
      const dep = pinned.find(p => p.id === name)
      if (dep) {
        const m = read(plain(path.join(local, name, 'package.json')))
        if (m.name !== name || m.version !== dep.version || !matches(m.version, range)) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
        continue
      }
      if (!protectedPackage(name)) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
      if (!active) continue
      const source = resolvePackage(name)
      const dest = path.join(local, name)
      plain(path.dirname(dest))
      if (!source && pkg.peerDependenciesMeta?.[name]?.optional && !pkg.dependencies?.[name]) {
        if (exists(dest) && fs.lstatSync(dest).isSymbolicLink()) fs.unlinkSync(dest)
        continue
      }
      if (!source || !matches(read(path.join(source, 'package.json')).version, range)) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', name)
      if (exists(dest)) {
        if (!fs.lstatSync(dest).isSymbolicLink()) fail('PLUGIN_PATH_INVALID')
        if (fs.existsSync(dest) && fs.realpathSync(dest) === source) continue
        fs.unlinkSync(dest)
      }
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 })
      fs.symlinkSync(source, dest, 'junction')
    }
    if (active) linkUnresolvedRuntimeDependencies(local, [row.id, ...pinned.map(p => p.id)])
  }
  function prepare(pkg, host, previous) {
    const row = { id: pkg.id, version: pkg.version, host, transaction: crypto.randomUUID(), integrity: pkg.integrity,
      selected: true, locked: false, enabled: previous?.enabled ?? true }
    const dir = targetOf(row)
    const local = plain(path.join(home, 'versions', row.transaction, 'node_modules'))
    for (const item of packages(pkg)) {
      const m = extract(item, path.join(local, item.id))
      if (item !== pkg && Object.keys(m.dependencies ?? {}).length) fail('PLUGIN_DEPENDENCY_UNSUPPORTED', item.id)
    }
    checkPackage(row, dir, false)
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
  function writeProfile(rows, { rollback = false } = {}) {
    const config = manifest()
    if (!Array.isArray(rows) || rows.length > ids.size || new Set(rows.map(r => r.id)).size !== rows.length) invalid()
    const keep = id => !rows.some(r => r.id === id)
    const order = [...new Set([...(config.value.dshMobile?.bundleOrder ?? []), ...config.names])].filter(id => keep(id) && config.names.includes(id))
    const enabled = new Set(config.enabled.filter(keep))
    for (const row of [...rows].sort((a, b) => a.position - b.position)) {
      if (!ids.has(row.id) || ![null, true, false].includes(row.enabled) || !Number.isInteger(row.position) || row.position < -1 || row.position > 32) invalid()
      if (row.enabled === null) continue
      order.splice(row.position < 0 ? order.length : row.position, 0, row.id)
      if (row.enabled) enabled.add(row.id)
    }
    if (order.length > 32) invalid()
    config.value.dsh.profile.bundles = order.filter(id => enabled.has(id))
    config.value.dshMobile = { ...config.value.dshMobile, bundleOrder: order, disabledBundles: order.filter(id => !enabled.has(id)) }
    atomic(profile, config.value)
    if (rollback) {
      // 回滚阶段 state-snapshot 令牌可能尚未经 restoreState 对齐，不能在此抛错导致 transaction.json 死锁。
      try { refreshState() } catch {}
    } else if (!refreshState()) {
      fail('PLUGIN_RECOVERY_FAILED')
    }
  }
  function restore(before) {
    const state = validate(before.index)
    writeProfile(before.rows, { rollback: true })
    if (before.hadIndex === false) {
      if (exists(indexFile)) fs.unlinkSync(plain(indexFile))
    } else {
      atomic(plain(indexFile), state)
    }
  }
  function capture(state, config) {
    for (const row of state.copies) {
      if (row.host === state.active && row.selected && config.names.includes(row.id)) row.enabled = config.enabled.includes(row.id)
    }
  }
  function apply(before, next) {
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
      const source = row && targetOf(row)
      if (row) checkPackage(row, source, true)
      // 不写入官方安装树，也不替换非托管的实体目录。旧版导入只接管已有的保留区链接。
      const matches = modules.map(base => path.join(base, id)).filter(exists)
      const target = matches[0] ?? path.join(fallbackModules, id)
      if (matches.length > 1 || ![fallbackModules, path.join(root, 'root/.dsh/profiles/web/node_modules')].includes(path.resolve(target, ...id.split('/').map(() => '..')))) fail('PLUGIN_PROTECTED', id)
      plain(path.dirname(target))
      const hadOriginal = exists(target)
      if (hadOriginal) {
        if (!fs.lstatSync(target).isSymbolicLink()) fail('PLUGIN_PROTECTED', id)
        const installed = resolvePackage(id)
        if (installed && !versionDirectory(id, installed)) fail('PLUGIN_PROTECTED', id)
        if (installed === source) continue
      } else if (!row) continue
      const backup = plain(path.join(home, 'backups', txn, String(entries.length)))
      entries.push({ target, source, backup, hadOriginal })
    }
    if (!entries.length && JSON.stringify(rows) === JSON.stringify(desired)) {
      if (JSON.stringify(before) !== JSON.stringify(next)) atomic(plain(indexFile), next)
      return lockQuiet()
    }
    atomic(journal, { store: { index: before, rows, hadIndex: exists(indexFile) }, entries: entries.map(e => ({ target: path.relative(root, e.target), backup: path.relative(root, e.backup), hadOriginal: e.hadOriginal })) })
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
        if (resolvePackage(id) !== (row ? targetOf(row) : null)) fail('PLUGIN_LINK_UNSUPPORTED', id)
      }
      atomic(plain(indexFile), next)
      fs.unlinkSync(journal)
    } catch (error) { recoverJournal(); throw error }
    for (const e of entries) {
      try { if (e.hadOriginal) fs.unlinkSync(e.backup) } catch { /* 已提交，不改变生效结果。 */ }
    }
    try { fs.rmdirSync(path.join(home, 'backups', txn)) } catch { /* 仅清理本次空目录。 */ }
    return lockQuiet()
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
    return { host, copies: state.copies.map(({ id, version, host, selected, enabled, locked }) => ({ id, version, host, selected, enabled, locked })),
      downloads: releases.filter(r => packages(r).every(cached)).map(({ id, version }) => ({ id, version })) }
  }
  async function action(op, id, version, host) {
    const pkg = release(id, version, host)
    if (op === 'download') return fetchRelease(pkg)
    const before = index()
    const next = structuredClone(before)
    const active = runtimeDshVersion()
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
    let createdTxn = null
    let adoptOriginal = null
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
      if (adopt) {
        adoptOriginal = versionDirectory(id, resolvePackage(id))
        if (!adoptOriginal) fail('PLUGIN_PROTECTED', id)
      }
      if (!copy) {
        if (next.copies.length >= 64) invalid()
        await fetchRelease(pkg)
        try {
          copy = prepare(pkg, host, previous)
          createdTxn = copy.transaction
          if (adopt) {
            preservePluginData(id, targetOf(copy))
            copy.enabled = config.enabled.includes(id)
          }
        } catch (error) {
          if (createdTxn) {
            try { fs.rmSync(path.join(home, 'versions', createdTxn), { recursive: true, force: true }) } catch {}
          }
          throw error
        }
        next.copies.push(copy)
      }
      if (previous && previous !== copy) previous.selected = false
      copy.selected = true
      if (previous) copy.enabled = previous.enabled
      else if (!adopt) copy.enabled = true
    } else badInput()
    // 预装其他宿主只发布索引，不碰当前的插件列表、数据和链接。
    try {
      if (host === active) {
        const lock = apply(before, next)
        if (adoptOriginal) {
          try { recordPrevious(id, adoptOriginal) } catch {}
        }
        return lock
      }
      atomic(plain(indexFile), validate(next))
      return lockQuiet()
    } catch (error) {
      if (createdTxn && !exists(journal)) {
        try { fs.rmSync(path.join(home, 'versions', createdTxn), { recursive: true, force: true }) } catch {}
      }
      throw error
    }
  }
  return { index, summary, sync, action, restore }
}
module.exports = { createStore }
