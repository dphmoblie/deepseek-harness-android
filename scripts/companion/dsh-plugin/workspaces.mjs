import { constants, lstatSync, realpathSync, renameSync, unlinkSync } from 'node:fs'
import { lstat, realpath, open, opendir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve, relative, isAbsolute, basename, dirname, join, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { assert, CompanionError, requestId, sha256 } from './rpc.mjs'

const MAX_FILE = 2 * 1024 * 1024
const CHUNK = 24 * 1024
const MAX_DIRECTORY_BYTES = 24 * 1024
const TRANSFER_IDLE_MS = 90_000
const FILE_STATS = { bigint: true }
const CLEAN_NAME = /^(?![.])(?!con(?:\.|$)|prn(?:\.|$)|aux(?:\.|$)|nul(?:\.|$)|com[1-9](?:\.|$)|lpt[1-9](?:\.|$))[^\\:<>"|?*\x00-\x1f\x7f]+$/iu
const TEXT_FILE = /\.(?:txt|md|csv|json|ya?ml|toml|xml|css|html|ts|tsx|js|jsx|mjs|py|kt|java|rs|go|c|cpp|h|log)$/iu
const SHA256 = /^[0-9a-f]{64}$/u
const MISSING_ENTRY = new Set(['ENOENT', 'ENOTDIR'])
const UNREADABLE_CANDIDATE = new Set(['EACCES', 'EPERM', 'FILE_NOT_FOUND', 'FILE_CHANGED', 'FILE_TOO_LARGE',
  'FILE_TYPE_UNSUPPORTED', 'PATH_CHANGED', 'PATH_INVALID'])

function cleanName(name) {
  return CLEAN_NAME.test(name) && name.trim() === name && !name.endsWith('.') && !/^node_modules$/iu.test(name)
}

function relativePath(path, allowRoot = false) {
  if (allowRoot && (path === '' || path === undefined)) return ''
  assert(typeof path === 'string' && Buffer.byteLength(path) <= 512 && path.isWellFormed() && path.split('/').every(cleanName),
  'PATH_INVALID', '请选择工作区内的相对路径')
  return path
}

function inside(base, path) {
  const suffix = relative(base, path)
  return suffix === '' || !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep)
}

function sameEntry(left, right) {
  return left.ino === right.ino && left.dev === right.dev
}

function sameFile(left, right) {
  return sameEntry(left, right) && left.nlink === 1n && left.size === right.size &&
    left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs
}

function decodeText(bytes) {
  assert(!bytes.includes(0), 'FILE_TYPE_UNSUPPORTED', '文件包含二进制内容')
  try {
    // 保留 UTF-8 字节顺序标记，读回原文后再次编码须与原文件摘要一致。
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new CompanionError('FILE_TYPE_UNSUPPORTED', '文件正文不是 UTF-8')
  }
}

function decodeChunk(encoded) {
  assert(typeof encoded === 'string' && /^[A-Za-z0-9_-]{1,32768}$/u.test(encoded), 'TRANSFER_INVALID', '文件块格式无效')
  const bytes = Buffer.from(encoded, 'base64url')
  assert(bytes.length > 0 && bytes.length <= CHUNK && bytes.toString('base64url') === encoded, 'TRANSFER_INVALID', '文件块编码无效')
  return bytes
}

function fileMetadata(result) {
  assert(Number.isSafeInteger(result?.size) && result.size >= 0 && result.size <= MAX_FILE &&
    typeof result.sha256 === 'string' && SHA256.test(result.sha256), 'TRANSFER_INVALID', '对端文件元信息无效')
  return { size: result.size, sha256: result.sha256 }
}

function directoryListing(result, parent) {
  assert(Array.isArray(result?.entries) && result.entries.length <= 200 && typeof result.truncated === 'boolean',
    'TRANSFER_INVALID', '对端目录信息无效')
  const entries = result.entries.map(entry => {
    const name = entry?.name
    assert(typeof name === 'string' && !name.includes('/') && cleanName(name) &&
      (entry.kind === 'directory' || entry.kind === 'file' && TEXT_FILE.test(name)) &&
      entry.path === (parent ? parent + '/' + name : name), 'TRANSFER_INVALID', '对端目录条目无效')
    return { name, kind: entry.kind, path: relativePath(entry.path) }
  })
  return { entries, truncated: result.truncated }
}

async function available(session) {
  const path = session.cwd
  assert(typeof path === 'string' && isAbsolute(path), 'WORKSPACE_UNAVAILABLE', '请先为会话选择本机工作区')
  assert(process.platform !== 'win32' || /^[a-z]:[\\/]/iu.test(path), 'WORKSPACE_UNAVAILABLE', '选择本机磁盘上的工作区')
  const root = await realpath(path).catch(() => null)
  assert(root && relative(resolve(path), root) === '' && dirname(root) !== root, 'WORKSPACE_UNAVAILABLE', '请选择具体项目目录')
  const protectedPaths = [resolve(process.env.DSH_HOME || join(homedir(), '.dsh'))]
  if (process.env.DSH_COMPANION_LAN_STATE_DIR) protectedPaths.push(resolve(process.env.DSH_COMPANION_LAN_STATE_DIR))
  if (process.platform !== 'win32') {
    protectedPaths.push('/mnt/inbox', '/mnt/outbox', '/root/.dsh-mobile', '/opt/dsh')
  }
  for (const reserved of protectedPaths) {
    const directory = await realpath(reserved).catch(() => reserved)
    assert(!inside(directory, root) && !inside(root, directory), 'WORKSPACE_UNAVAILABLE', '请选择独立于投递区和 DSH 运行数据的工作区')
  }
  const identity = await lstat(root, FILE_STATS).catch(() => null)
  assert(identity?.isDirectory(), 'WORKSPACE_UNAVAILABLE', '请选择具体项目目录')
  // 将授权绑定到实际目录，原路径下新建的同名目录需重新选择。
  const workspace_id = 'ws_' + sha256(`${identity.dev}:${identity.ino}:${root}`).slice(0, 32)
  return { workspace_id, name: basename(root), root, identity }
}

async function locate({ root, identity }, path) {
  const rootInfo = await lstat(root, FILE_STATS).catch(error => {
    if (!MISSING_ENTRY.has(error.code)) throw error
    throw new CompanionError('PATH_CHANGED', '共享工作区路径已变化')
  })
  assert(sameEntry(rootInfo, identity) && rootInfo.isDirectory() && await realpath(root) === root,
    'PATH_CHANGED', '共享工作区路径已变化')
  let current = root
  let info = rootInfo
  let parent = rootInfo
  for (const part of path.split('/').filter(Boolean)) {
    current = resolve(current, part)
    parent = info
    info = await lstat(current, FILE_STATS).catch(error => {
      if (!MISSING_ENTRY.has(error.code)) throw error
      throw new CompanionError('FILE_NOT_FOUND', '共享工作区没有这个相对路径')
    })
    assert(!info.isSymbolicLink() && (!info.isFile() || info.nlink === 1n) && await realpath(current) === current,
      'PATH_INVALID', '共享工作区内的链接不能作为文件引用')
  }
  assert(inside(root, current), 'PATH_INVALID', '文件路径超出共享工作区')
  return { path: current, info, parent }
}

async function readLocal(binding, path) {
  assert(TEXT_FILE.test(path), 'FILE_TYPE_UNSUPPORTED', '请选择支持的 UTF-8 文本文件')
  const target = await locate(binding, path)
  assert(target.info.isFile() && target.info.size <= MAX_FILE, 'FILE_TOO_LARGE', '文本文件大小超过 2 MiB 或文件类型不支持')
  const handle = await open(target.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const opened = await handle.stat(FILE_STATS)
    assert(opened.isFile() && sameFile(opened, target.info), 'PATH_CHANGED', '文件在读取时已变化')
    const buffer = Buffer.alloc(Number(opened.size))
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    const after = await locate(binding, path)
    assert(offset === buffer.length && sameFile(after.info, opened) && sameEntry(after.parent, target.parent),
      'FILE_CHANGED', '文件在读取时已变化')
    decodeText(buffer)
    return { info: opened, parent: target.parent, bytes: buffer, sha256: sha256(buffer) }
  } finally {
    await handle.close()
  }
}

export function createWorkspaces() {
  const grants = new Map()
  const pending = new Map()
  const transfers = new Map()
  const writes = new Set()
  const keyFor = (peer, session) => JSON.stringify([peer, session])

  function grant(peer, session, params) {
    const binding = grants.get(keyFor(peer, session))
    assert(binding && binding.workspace_id === params.workspace_id, 'WORKSPACE_DENIED', '会话未授权该工作区')
    return binding
  }

  function closeTransfer(id) {
    clearTimeout(transfers.get(id)?.timer)
    transfers.delete(id)
  }

  function revoke(peer, session) {
    const key = keyFor(peer, session)
    pending.delete(key)
    grants.delete(key)
    for (const [id, item] of transfers) {
      if (item.peer === peer && item.deviceSession === session) closeTransfer(id)
    }
  }

  function transferSession(peer, transferId) {
    const item = transfers.get(transferId)
    if (item && item.peer === peer && item.expires > Date.now()) return item.deviceSession
  }

  function verifyTransfer(peer, transferId, item) {
    assert(item && transfers.get(transferId) === item && transferSession(peer, transferId) === item.deviceSession &&
      grants.get(keyFor(peer, item.deviceSession)) === item.binding, 'TRANSFER_UNAVAILABLE', '传输已过期或工作区授权已变化')
  }

  function renew(item) {
    item.timer.refresh()
    item.expires = Date.now() + TRANSFER_IDLE_MS
  }

  async function findRead(peer, params, approved) {
    const primary = grant(peer, params.session_id, params)
    const primaryKey = keyFor(peer, params.session_id)
    const stillAllowed = (key, session, binding) => grants.get(key) === binding && approved(peer, session)
    assert(stillAllowed(primaryKey, params.session_id, primary), 'WORKSPACE_DENIED', '会话未授权该工作区')
    const path = relativePath(params.path)
    const matches = []
    // 逐个复用受控文本读取校验。只返回会话和工作区标识，授权变动后丢弃旧命中。
    for (const [key, binding] of [...grants]) {
      const [owner, session] = JSON.parse(key)
      if (owner !== peer || binding.workspace_id === primary.workspace_id || !stillAllowed(key, session, binding)) continue
      try {
        await readLocal(binding, path)
        matches.push({ key, session, binding })
      } catch (error) {
        if (!UNREADABLE_CANDIDATE.has(error.code)) throw error
      }
    }
    assert(stillAllowed(primaryKey, params.session_id, primary), 'WORKSPACE_DENIED', '会话的工作区授权已撤销')
    const current = matches.filter(({ key, session, binding }) => stillAllowed(key, session, binding))
    assert(current.length > 0, 'FILE_NOT_FOUND', '其他已授权工作区没有找到此文本文件')
    assert(new Set(current.map(item => item.binding.workspace_id)).size === 1,
      'FILE_AMBIGUOUS', '多个已授权工作区包含同名文件，请手动选择')
    const [{ session, binding: { workspace_id, name } }] = current
    return { session_id: session, workspace_id, name }
  }

  async function file(peer, method, params, signal) {
    signal?.throwIfAborted()
    const binding = grant(peer, params.session_id, params)
    const verifyGrant = () => {
      signal?.throwIfAborted()
      assert(grants.get(keyFor(peer, params.session_id)) === binding, 'WORKSPACE_DENIED', '会话的工作区授权已撤销')
    }
    const path = relativePath(params.path, method === 'file.list')
    if (method === 'file.list') {
      const location = await locate(binding, path)
      assert(location.info.isDirectory(), 'PATH_INVALID', '请选择目录')
      verifyGrant()
      const entries = []
      let bytes = 0
      let truncated = false
      for await (const child of await opendir(location.path)) {
        verifyGrant()
        if (!cleanName(child.name)) continue
        if (child.isDirectory() || child.isFile() && TEXT_FILE.test(child.name)) {
          const entry = { path: path ? path + '/' + child.name : child.name, name: child.name, kind: child.isDirectory() ? 'directory' : 'file' }
          if (Buffer.byteLength(entry.path) > 512) continue
          bytes += Buffer.byteLength(JSON.stringify(entry)) + 1
          if (entries.length >= 200 || bytes > MAX_DIRECTORY_BYTES) {
            truncated = true
            break
          }
          entries.push(entry)
        }
      }
      const current = await locate(binding, path)
      assert(sameEntry(location.info, current.info), 'PATH_CHANGED', '工作区目录已变化')
      verifyGrant()
      return { entries, truncated }
    }
    const original = await readLocal(binding, path)
    verifyGrant()
    const length = original.bytes.length
    if (method === 'file.stat') return { size: length, sha256: original.sha256 }
    const writing = method === 'file.write'
    if (writing) {
      assert(binding.writable, 'WORKSPACE_DENIED', '对端尚未允许修改这个工作区')
      assert(typeof params.expected_sha256 === 'string' && SHA256.test(params.expected_sha256) &&
        original.sha256 === params.expected_sha256, 'FILE_CHANGED', '请重新读取原文件')
      assert(Number.isSafeInteger(params.size) && params.size >= 0 && params.size <= MAX_FILE &&
        typeof params.sha256 === 'string' && SHA256.test(params.sha256),
        'FILE_TOO_LARGE', '传输大小或摘要无效')
    }
    for (const [id, item] of transfers) if (item.expires <= Date.now()) closeTransfer(id)
    assert(transfers.size < 24, 'TRANSFER_BUSY', '文件通道繁忙，请稍后重试')
    const id = randomUUID()
    const bytes = writing ? Buffer.alloc(params.size) : original.bytes
    const digest = writing ? params.sha256 : original.sha256
    const timer = setTimeout(() => transfers.delete(id), TRANSFER_IDLE_MS).unref()
    transfers.set(id, { peer, binding, deviceSession: params.session_id, path, writing, bytes, digest,
      expected: original.sha256, info: original.info, parent: original.parent, offset: 0, timer, expires: Date.now() + TRANSFER_IDLE_MS })
    return { transfer_id: id, size: bytes.length, sha256: digest }
  }

  async function transfer(peer, method, params, signal) {
    signal?.throwIfAborted()
    const item = transfers.get(params.transfer_id)
    verifyTransfer(peer, params.transfer_id, item)
    if (method === 'transfer.close') {
      closeTransfer(params.transfer_id)
      return {}
    }
    if (method === 'transfer.read') {
      assert(!item.writing && Number.isSafeInteger(params.offset) && params.offset >= 0 && params.offset < item.bytes.length,
        'TRANSFER_INVALID', '读取位置无效')
      renew(item)
      return { bytes: item.bytes.subarray(params.offset, params.offset + CHUNK).toString('base64url') }
    }
    assert(item.writing && item.binding.writable, 'WORKSPACE_DENIED', '工作区未授权写入')
    if (method === 'transfer.write') {
      const bytes = decodeChunk(params.bytes)
      assert(params.offset === item.offset && item.offset + bytes.length <= item.bytes.length,
        'TRANSFER_INVALID', '文件块或偏移无效')
      bytes.copy(item.bytes, item.offset)
      item.offset += bytes.length
      renew(item)
      return { offset: item.offset }
    }
    assert(method === 'transfer.commit' && item.offset === item.bytes.length && sha256(item.bytes) === item.digest,
      'TRANSFER_INVALID', '上传内容不完整或摘要不符')
    decodeText(item.bytes)
    const { root } = item.binding
    const target = resolve(root, item.path)
    assert(!writes.has(target), 'TRANSFER_BUSY', '同一文件正在更新')
    writes.add(target)
    const directory = dirname(target)
    const temp = join(directory, '.dsh-transfer-' + randomUUID())
    let staged
    try {
      const original = await readLocal(item.binding, item.path)
      signal?.throwIfAborted()
      verifyTransfer(peer, params.transfer_id, item)
      assert(original.sha256 === item.expected && sameEntry(original.info, item.info) && sameEntry(original.parent, item.parent),
        'FILE_CHANGED', '请重新读取原文件')
      const file = await open(temp, 'wx', 0o600)
      try {
        staged = await file.stat(FILE_STATS)
        verifyTransfer(peer, params.transfer_id, item)
        assert(realpathSync(directory) === directory && sameEntry(lstatSync(directory, FILE_STATS), item.parent),
          'PATH_CHANGED', '工作区目录已变化')
        await file.writeFile(item.bytes)
        await file.sync()
      } finally {
        await file.close()
      }
      const prepared = await lstat(temp, FILE_STATS)
      assert(sameEntry(prepared, staged) && prepared.size === BigInt(item.bytes.length), 'FILE_CHANGED', '上传临时文件已变化')
      const final = await readLocal(item.binding, item.path)
      // 复查到发布之间不让出事件循环，撤销与另一笔保存不能插入这段操作。
      signal?.throwIfAborted()
      verifyTransfer(peer, params.transfer_id, item)
      assert(final.sha256 === item.expected && sameEntry(final.info, item.info) && sameEntry(final.parent, item.parent) &&
        realpathSync(directory) === directory && sameFile(lstatSync(target, FILE_STATS), final.info) &&
        sameFile(lstatSync(temp, FILE_STATS), prepared), 'FILE_CHANGED', '文件或目录已变化')
      renameSync(temp, target)
      staged = undefined
      closeTransfer(params.transfer_id)
      return { size: item.bytes.length, sha256: item.digest }
    } finally {
      writes.delete(target)
      if (staged) {
        try {
          if (sameEntry(lstatSync(temp, FILE_STATS), staged)) unlinkSync(temp)
        } catch { /* 临时文件已移动时保留原始错误 */ }
      }
    }
  }

  return {
    async available(session) {
      const { workspace_id, name } = await available(session)
      return { workspaces: [{ workspace_id, name, writable: false }] }
    },
    async bind(peer, session, params, verifyPairing = () => {}) {
      const key = keyFor(peer, session.sessionId)
      const token = Symbol()
      pending.set(key, token)
      try {
        const entry = await available(session)
        assert(entry.workspace_id === params.workspace_id && typeof params.write === 'boolean', 'WORKSPACE_DENIED', '请选择此会话的本机工作区')
        verifyPairing()
        assert(pending.get(key) === token, 'WORKSPACE_DENIED', '工作区授权已撤销或更换')
        revoke(peer, session.sessionId)
        grants.set(key, { ...entry, writable: params.write })
        return {}
      } finally {
        if (pending.get(key) === token) pending.delete(key)
      }
    },
    revoke,
    revokePeer(peer) {
      for (const key of new Set([...grants.keys(), ...pending.keys()])) {
        const [owner, session] = JSON.parse(key)
        if (owner === peer) revoke(peer, session)
      }
    },
    list(peer, session) {
      const item = grants.get(keyFor(peer, session))
      return { workspaces: item ? [{ workspace_id: item.workspace_id, name: item.name, writable: item.writable }] : [] }
    },
    file, findRead, transfer, transferSession,
  }
}

export async function remoteFile(call, peer, method, params, signal) {
  const path = relativePath(params.path, method === 'file.list')
  const fileParams = { session_id: params.session_id, workspace_id: params.workspace_id, path }
  if (method === 'file.list') return directoryListing(await call(peer, method, fileParams, signal), path)
  if (method === 'file.stat') return fileMetadata(await call(peer, method, fileParams, signal))
  const writing = method === 'file.write'
  const text = params.text
  if (writing) {
    assert(typeof params.expected_sha256 === 'string' && SHA256.test(params.expected_sha256), 'FILE_CHANGED', '请重新读取原文件')
    assert(typeof text === 'string' && text === text.toWellFormed() && !text.includes('\0') && Buffer.byteLength(text) <= MAX_FILE,
      'FILE_TOO_LARGE', '请输入 2 MiB 以内的 UTF-8 正文')
  }
  const bytes = writing ? Buffer.from(text) : null
  const digest = writing ? sha256(bytes) : null
  const info = await call(peer, method, writing ? { ...fileParams, size: bytes.length, sha256: digest, expected_sha256: params.expected_sha256 } : fileParams, signal)
  const id = info?.transfer_id
  assert(typeof id === 'string' && requestId.test(id), 'TRANSFER_INVALID', '对端传输标识无效')
  const transfer = (action, args) => call(peer, 'transfer.' + action, { transfer_id: id, ...args }, signal)
  let committed = false
  try {
    fileMetadata(info)
    if (writing) {
      assert(info.sha256 === digest && info.size === bytes.length, 'TRANSFER_INVALID', '对端上传信息不一致')
      for (let offset = 0; offset < bytes.length; offset += CHUNK) {
        const part = bytes.subarray(offset, offset + CHUNK)
        const receipt = await transfer('write', { offset, bytes: part.toString('base64url') })
        assert(receipt?.offset === offset + part.length, 'TRANSFER_INVALID', '对端接收位置不一致')
      }
      const result = await transfer('commit', {})
      assert(result?.size === bytes.length && result.sha256 === digest, 'TRANSFER_INVALID', '对端保存回执与上传内容不一致')
      committed = true
      return { size: bytes.length, sha256: digest }
    }
    const chunks = []
    for (let offset = 0; offset < info.size; offset += CHUNK) {
      const result = await transfer('read', { offset })
      const part = decodeChunk(result?.bytes)
      assert(part.length === Math.min(CHUNK, info.size - offset), 'TRANSFER_INVALID', '对端返回的文件块大小不符')
      chunks.push(part)
    }
    const body = Buffer.concat(chunks)
    assert(sha256(body) === info.sha256, 'FILE_CHANGED', '文件摘要校验失败')
    return { text: decodeText(body), sha256: info.sha256, size: body.length }
  } finally {
    if (!committed) await transfer('close', {}).catch(() => {})
  }
}
