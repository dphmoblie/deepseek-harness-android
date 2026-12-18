import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, fstatSync, linkSync, lstatSync, openSync, readdirSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { release } from 'node:os'
import { fileURLToPath } from 'node:url'

const PROTOCOL_VERSION = 1
const DEFAULT_POLL_MS = 2_000
const MAX_LIST_ENTRIES = 200
const MAX_LIST_DEPTH = 4
const MAX_READ_BYTES = 64 * 1024
const MAX_REPORT_FILES = 50
const TEXT_EXTENSIONS = new Set(['.csv', '.ini', '.json', '.jsonl', '.log', '.md', '.patch', '.txt', '.toml', '.xml', '.yaml', '.yml'])
const INBOX_EXTENSIONS = new Set(['.csv', '.json', '.md', '.txt'])
const INBOX_ID = 'windows-inbox'
const OPERATIONS = ['device.info', 'files.list', 'files.read']
const SHA_256 = /^[a-f0-9]{64}$/u

class ClientError extends Error {
  constructor(code, message) { super(message); this.code = code }
}

function text(value, name, maxBytes = 256) {
  if (typeof value !== 'string' || value.trim() === '') throw new ClientError('INVALID_INPUT', `${name} 必须是非空文本`)
  const result = value.trim()
  if (Buffer.byteLength(result, 'utf8') > maxBytes) throw new ClientError('INVALID_INPUT', `${name} 超出长度限制`)
  return result
}

function validId(value, name) {
  const result = text(value, name, 128)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(result)) throw new ClientError('INVALID_INPUT', `${name} 格式无效`)
  return result
}

function validRelativePath(value, allowEmpty = false) {
  if (allowEmpty && (value === undefined || value === '')) return ''
  if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf8') > 240 ||
      /[\\:<>"|?*\x00-\x1f\x7f]/u.test(value) || isAbsolute(value) || value.startsWith('~') ||
      value.split('/').some(part => !part || part === '.' || part === '..' || part.trim() !== part || part.endsWith('.') ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part))) {
    throw new ClientError('PATH_INVALID', 'relativePath 必须是工作区内的规范相对路径')
  }
  return value
}

function boundedInteger(value, name, min, max, fallback) {
  const result = value === undefined ? fallback : Number(value)
  if (!Number.isInteger(result) || result < min || result > max) throw new ClientError('INVALID_INPUT', `${name} 数值无效`)
  return result
}

function requestUrl(server, path) {
  const url = new URL(path, text(server, 'server', 512))
  if (url.protocol === 'https:') return url
  if (url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1')) return url
  throw new ClientError('INSECURE_SERVER', '远程协同服务必须使用 HTTPS')
}

async function requestJson(server, path, token, options = {}) {
  const response = await fetch(requestUrl(server, path), {
    ...options,
    redirect: 'error',
    headers: { accept: 'application/json', ...(options.body === undefined ? {} : { 'content-type': 'application/json' }), authorization: `Bearer ${text(token, 'token', 512)}`, ...(options.headers ?? {}) },
    signal: options.signal ?? AbortSignal.timeout(15_000),
  })
  const raw = await response.text()
  let body
  try { body = raw === '' ? null : JSON.parse(raw) } catch { throw new ClientError('INVALID_RESPONSE', '协同服务返回了无效 JSON') }
  if (!response.ok) throw new ClientError(body?.error?.code ?? `HTTP_${response.status}`, body?.error?.message ?? `协同服务请求失败（${response.status}）`)
  return body
}

function jsonBody(value) { return JSON.stringify(value) }
function digest(value) { return createHash('sha256').update(value).digest('hex') }
function inside(root, candidate) {
  const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value
  const base = normalize(root)
  const value = normalize(candidate)
  return value === base || value.startsWith(base.endsWith(sep) ? base : `${base}${sep}`)
}

function sameEntry(current, previous) {
  return current.dev === previous.dev && current.ino === previous.ino
}

function createWorkspace(rootPath, workspaceId, { writable = false } = {}) {
  const root = realpathSync(text(rootPath, 'workspace'))
  const identity = lstatSync(root)
  if (!identity.isDirectory() || identity.isSymbolicLink()) throw new ClientError('WORKSPACE_INVALID', 'workspace 必须是目录')
  const id = validId(workspaceId, 'workspaceId')

  function existing(relativePath) {
    const normalized = relativePath === '' ? '' : validRelativePath(relativePath)
    let lexical = root
    for (const part of normalized ? normalized.split('/') : []) {
      lexical = join(lexical, part)
      if (!existsSync(lexical)) throw new ClientError('FILE_NOT_FOUND', '工作区内文件不存在')
      if (lstatSync(lexical).isSymbolicLink()) throw new ClientError('PATH_OUTSIDE_WORKSPACE', '工作区路径包含链接')
    }
    const actual = realpathSync(lexical)
    if (!inside(root, actual)) throw new ClientError('PATH_OUTSIDE_WORKSPACE', '路径解析后超出选定工作区')
    return { relativePath: normalized, lexical, actual }
  }

  function list(relativePath, maxDepth, maxEntries) {
    const start = existing(relativePath)
    if (!statSync(start.actual).isDirectory()) throw new ClientError('PATH_NOT_DIRECTORY', '目录列表目标必须是目录')
    const entries = []
    let truncated = false
    function visit(directory, prefix, depth) {
      if (entries.length >= maxEntries) { truncated = true; return }
      let names
      try { names = readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) } catch { throw new ClientError('WORKSPACE_READ_FAILED', '无法读取工作区目录') }
      for (const entry of names) {
        if (entries.length >= maxEntries) { truncated = true; return }
        const child = join(directory, entry.name)
        const childRelative = prefix ? `${prefix}/${entry.name}` : entry.name
        let actual
        try { validRelativePath(childRelative); actual = realpathSync(child) } catch { continue }
        if (!inside(root, actual)) continue
        let info
        try { info = lstatSync(child) } catch { continue }
        if (info.isSymbolicLink()) continue
        if (info.isDirectory()) {
          entries.push({ relativePath: childRelative, kind: 'directory' })
          if (depth < maxDepth) visit(actual, childRelative, depth + 1)
        } else if (info.isFile()) entries.push({ relativePath: childRelative, kind: 'file', size: info.size, modifiedAt: new Date(info.mtimeMs).toISOString() })
      }
    }
    visit(start.actual, start.relativePath, 0)
    return { workspaceId: id, relativePath: start.relativePath, entries, truncated }
  }

  function read(relativePath, maxBytes) {
    const target = existing(relativePath)
    const info = lstatSync(target.lexical)
    if (!info.isFile() || info.isSymbolicLink()) throw new ClientError('FILE_NOT_READABLE', '只支持读取工作区内的普通文件')
    if (!TEXT_EXTENSIONS.has(extname(target.relativePath).toLowerCase())) throw new ClientError('FILE_TYPE_UNSUPPORTED', '该文件类型不在只读白名单中')
    if (info.size > maxBytes) throw new ClientError('FILE_TOO_LARGE', `文件超过 ${maxBytes} 字节读取上限`)
    const fd = openSync(target.actual, 'r')
    let bytes
    try {
      const opened = fstatSync(fd)
      if (!opened.isFile() || !sameEntry(opened, info) || !inside(root, realpathSync(target.lexical))) {
        throw new ClientError('FILE_NOT_READABLE', '读取期间工作区文件发生变化')
      }
      const buffer = Buffer.alloc(maxBytes + 1)
      let total = 0
      while (total < buffer.length) {
        const count = readSync(fd, buffer, total, buffer.length - total, null)
        if (!count) break
        total += count
      }
      if (total > maxBytes) throw new ClientError('FILE_TOO_LARGE', '文件超过读取上限')
      bytes = buffer.subarray(0, total)
    } finally {
      closeSync(fd)
    }
    if (bytes.includes(0)) throw new ClientError('FILE_TYPE_UNSUPPORTED', '文件不是允许读取的文本')
    let content
    try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch {
      throw new ClientError('FILE_TYPE_UNSUPPORTED', '文件不是有效的 UTF-8 文本')
    }
    return { workspaceId: id, relativePath: target.relativePath, encoding: 'utf8', bytes: bytes.length, sha256: digest(bytes), content }
  }

  function report() {
    const result = list('', 2, MAX_REPORT_FILES)
    const files = result.entries.filter(entry => entry.kind === 'file' && TEXT_EXTENSIONS.has(extname(entry.relativePath).toLowerCase()))
    return { workspaceId: id, generatedAt: new Date().toISOString(), platform: process.platform, nodeVersion: process.version, workspace: { fileCount: files.length, truncated: result.truncated }, files }
  }

  function replace(relativePath, content, expectedSha256, sha256) {
    if (!writable) throw new ClientError('WORKSPACE_WRITE_DISABLED', '本机未启用共享工作区修改')
    const path = validRelativePath(relativePath)
    if (path.split('/').some(part => part.startsWith('.')) || !TEXT_EXTENSIONS.has(extname(path).toLowerCase())) {
      throw new ClientError('FILE_TYPE_UNSUPPORTED', '只能修改共享工作区中允许的普通文本文件')
    }
    if (typeof expectedSha256 !== 'string' || !SHA_256.test(expectedSha256) ||
      typeof sha256 !== 'string' || !SHA_256.test(sha256)) {
      throw new ClientError('INVALID_INPUT', '文件摘要必须是 64 位小写十六进制')
    }
    const bytes = encodeText(content)
    if (sha256 !== digest(bytes)) throw new ClientError('FILE_DIGEST_MISMATCH', '修改内容摘要不匹配')
    let temporary
    let created = false
    try {
      const currentRoot = lstatSync(root)
      if (!currentRoot.isDirectory() || currentRoot.isSymbolicLink() || !sameEntry(currentRoot, identity)) {
        throw new ClientError('WORKSPACE_INVALID', '共享工作区目录已更换')
      }
      const target = existing(path)
      const parent = dirname(target.lexical)
      const parentIdentity = lstatSync(parent)
      const original = lstatSync(target.lexical)
      // 先校验旧正文，再准备新文件。条件不满足时磁盘上的原文件保持原样。
      if (read(path, MAX_READ_BYTES).sha256 !== expectedSha256) {
        throw new ClientError('FILE_CHANGED', '工作区文件已变更，请重新读取后再修改')
      }
      temporary = join(parent, `.dsh-${randomUUID()}.tmp`)
      const fd = openSync(temporary, 'wx', original.mode & 0o777)
      created = true
      try {
        writeFileSync(fd, bytes)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      // 同一轮询进程顺序执行任务。发布前再次检查实际目录、文件身份和正文摘要。
      const latest = existing(path)
      if (!sameEntry(lstatSync(root), identity) || !sameEntry(lstatSync(parent), parentIdentity) ||
        !sameEntry(lstatSync(latest.lexical), original) || read(path, MAX_READ_BYTES).sha256 !== expectedSha256) {
        throw new ClientError('FILE_CHANGED', '工作区文件已变更，请重新读取后再修改')
      }
      renameSync(temporary, latest.lexical)
      created = false
    } catch (error) {
      if (error instanceof ClientError) throw error
      if (error.code === 'ENOENT') throw new ClientError('FILE_NOT_FOUND', '工作区内文件不存在')
      throw new ClientError('FILE_WRITE_FAILED', '无法修改工作区文件')
    } finally {
      if (created) {
        try { unlinkSync(temporary) } catch { /* 清理失败不覆盖原始结果 */ }
      }
    }
    return { workspaceId: id, relativePath: path, bytes: bytes.length, sha256 }
  }

  return { id, root, list, read, report, replace, writable }
}

function encodeText(content) {
  if (typeof content !== 'string' || content.includes('\0')) throw new ClientError('FILE_TYPE_UNSUPPORTED', '只允许写入 UTF-8 文本')
  if (Buffer.byteLength(content, 'utf8') > MAX_READ_BYTES) throw new ClientError('FILE_TOO_LARGE', '写入文件超过 64 KiB 上限')
  const bytes = Buffer.from(content, 'utf8')
  if (bytes.toString('utf8') !== content) throw new ClientError('FILE_TYPE_UNSUPPORTED', '只允许写入 UTF-8 文本')
  return bytes
}

function createInbox(path) {
  const workspace = createWorkspace(path, INBOX_ID)
  const identity = lstatSync(workspace.root)
  function write(relativePath, content, expectedSha256) {
    const name = validRelativePath(relativePath)
    if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,95}\.[A-Za-z]+$/u.test(name) ||
      name.includes('..') || !INBOX_EXTENSIONS.has(extname(name).toLowerCase())) {
      throw new ClientError('FILE_TYPE_UNSUPPORTED', '收件只接受单个 .txt、.md、.csv 或 .json 文件名')
    }
    const bytes = encodeText(content)
    const sha256 = digest(bytes)
    if (expectedSha256 !== sha256) throw new ClientError('FILE_DIGEST_MISMATCH', '写入内容摘要不匹配')
    const directory = lstatSync(workspace.root)
    if (!directory.isDirectory() || directory.isSymbolicLink() || directory.dev !== identity.dev || directory.ino !== identity.ino) {
      throw new ClientError('WORKSPACE_INVALID', '本机收件目录已更换')
    }
    const temporary = join(workspace.root, `.dsh-${randomUUID()}.tmp`)
    let created = false
    try {
      const fd = openSync(temporary, 'wx', 0o600)
      created = true
      try {
        writeFileSync(fd, bytes)
        fsyncSync(fd)
      } finally {
        closeSync(fd)
      }
      // 同卷硬链接在目标已存在时失败，发布阶段不会覆盖。
      linkSync(temporary, join(workspace.root, name))
    } catch (error) {
      if (error.code === 'EEXIST') throw new ClientError('FILE_ALREADY_EXISTS', '收件目录已有同名条目')
      throw new ClientError('FILE_WRITE_FAILED', '无法写入本机收件目录')
    } finally {
      if (created) {
        try { unlinkSync(temporary) } catch { /* 清理失败不覆盖原始结果 */ }
      }
    }
    return { workspaceId: workspace.id, relativePath: name, bytes: bytes.length, sha256 }
  }
  return { ...workspace, write }
}

function parseArgs(argv) {
  const options = { command: argv[0] ?? 'help' }
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--help' || arg === '-h') options.command = 'help'
    else if (arg.startsWith('--')) {
      const key = arg.slice(2).replaceAll('-', '_')
      const value = argv[index + 1]
      if (key === 'once' || key === 'workspace_write') { options[key] = true; continue }
      if (value === undefined || value.startsWith('--')) throw new ClientError('INVALID_INPUT', `${arg} 缺少值`)
      options[key] = value
      index += 1
    } else throw new ClientError('INVALID_INPUT', `未知参数 ${arg}`)
  }
  return options
}

function help() {
  return '用法：node scripts/companion/windows-client.mjs run --server <服务地址> --workspace <目录> --workspace-id <标识> [--workspace-write] [--inbox <独立收件目录>] [--once]\n请用 COMPANION_TOKEN 环境变量提供登记凭据。只有启用 --workspace-write 才允许修改共享工作区内的现有文本。'
}

async function register(server, registrationToken, announcement) {
  const result = await requestJson(server, '/v1/devices/register', registrationToken, {
    method: 'POST', body: jsonBody({ ...announcement, platform: 'windows', protocolVersion: PROTOCOL_VERSION }),
  })
  return { id: validId(result.device.id, 'deviceId'), token: text(result.deviceToken, 'deviceToken', 512) }
}

function deviceInfo(workspace, inbox) {
  return { platform: 'windows', osRelease: release(), workspaceIds: inbox ? [workspace.id, inbox.id] : [workspace.id] }
}

async function claimAndExecuteTask(server, token, deviceId, workspace, inbox, task) {
  const taskId = validId(task.id, 'taskId')
  if (task.targetDeviceId !== deviceId) return
  const endpoint = `/v1/tasks/${taskId}`
  try {
    const claimed = await requestJson(server, endpoint + '/claim', token, { method: 'POST', body: jsonBody({ deviceId }) })
    if (claimed.task?.id !== taskId || claimed.task?.targetDeviceId !== deviceId || claimed.task?.status !== 'running') return
    task = claimed.task
  } catch {
    return
  }
  let completion
  try {
    const payload = task.payload && typeof task.payload === 'object' ? task.payload : {}
    const selected = payload.workspaceId === workspace.id ? workspace : inbox?.id === payload.workspaceId ? inbox : null
    let result
    if (task.operation === 'device.info') {
      if (Object.keys(payload).length > 0) throw new ClientError('INVALID_INPUT', 'device.info 不接受参数')
      result = deviceInfo(workspace, inbox)
    } else {
      if (!selected) throw new ClientError('WORKSPACE_MISMATCH', '任务工作区与本机选定工作区不一致')
      if (task.operation === 'files.list') result = selected.list(validRelativePath(payload.relativePath, true), 2, MAX_LIST_ENTRIES)
      else if (task.operation === 'files.read') result = selected.read(payload.relativePath, MAX_READ_BYTES)
      else if (task.operation === 'files.write' && selected === inbox) result = inbox.write(payload.relativePath, payload.content, payload.sha256)
      else if (task.operation === 'files.replace' && selected === workspace) result = workspace.replace(payload.relativePath, payload.content, payload.expectedSha256, payload.sha256)
      else throw new ClientError('UNSUPPORTED_OPERATION', 'Windows 伴随端不支持该操作')
    }
    completion = { deviceId, ok: true, result }
  } catch (error) {
    completion = { deviceId, ok: false, error: { code: error instanceof ClientError ? error.code : 'CLIENT_ERROR', message: error instanceof ClientError ? error.message : '伴随端处理失败' } }
  }
  return { endpoint: endpoint + '/complete', completion }
}

async function run(options, workspace, inbox, { signal, onReady } = {}) {
  const server = text(options.server ?? process.env.COMPANION_SERVER, 'server', 512)
  const registrationToken = text(options.registration_token ?? process.env.COMPANION_TOKEN, 'registration-token', 512)
  const name = text(options.name ?? process.env.COMPANION_DEVICE_NAME ?? 'Windows 伴随端', 'name', 120)
  const announcement = {
    name, capabilities: [...OPERATIONS, ...(inbox ? ['files.write'] : []), ...(workspace.writable ? ['files.replace'] : [])],
    workspaceIds: inbox ? [workspace.id, inbox.id] : [workspace.id],
  }
  const device = await register(server, registrationToken, announcement)
  onReady?.(device.id)
  const pollMs = boundedInteger(options.poll_ms, 'poll-ms', 50, 30_000, DEFAULT_POLL_MS)
  let pending
  const submitCompletion = async () => {
    try {
      await requestJson(server, pending.endpoint, device.token, { method: 'POST', body: jsonBody(pending.completion) })
    } catch (error) {
      if (!['TASK_RESULT_CONFLICT', 'TASK_NOT_RUNNING', 'TASK_NOT_FOUND'].includes(error.code)) throw error
    }
    pending = undefined
  }
  while (!signal?.aborted) {
    try {
      if (pending) await submitCompletion()
      const result = await requestJson(server, `/v1/devices/${device.id}/tasks/next?limit=10`, device.token)
      for (const task of result.tasks ?? []) {
        pending = await claimAndExecuteTask(server, device.token, device.id, workspace, inbox, task)
        // 回执丢失时重试原回执，不再操作本地文件。
        if (pending) await submitCompletion()
      }
    } catch (error) {
      if (options.once || error.code === 'UNAUTHENTICATED') throw error
    }
    if (options.once) return { deviceId: device.id, stopped: 'once' }
    await new Promise(resolveWait => setTimeout(resolveWait, pollMs))
  }
  return { deviceId: device.id, stopped: 'requested' }
}

async function main(argv, lifecycle) {
  const options = parseArgs(argv)
  if (options.command === 'help') return help()
  const workspace = createWorkspace(
    text(options.workspace ?? process.env.COMPANION_WORKSPACE, 'workspace'),
    validId(options.workspace_id ?? process.env.COMPANION_WORKSPACE_ID, 'workspaceId'),
    { writable: options.workspace_write === true },
  )
  if (options.command === 'report') {
    const report = JSON.stringify(workspace.report(), null, 2)
    if (options.output) { const output = resolve(text(options.output, 'output', 512)); writeFileSync(output, `${report}\n`, { encoding: 'utf8', flag: 'wx' }); return { output, workspaceId: workspace.id } }
    return report
  }
  if (options.command === 'run') {
    const inboxPath = options.inbox ?? process.env.COMPANION_INBOX
    const inbox = inboxPath ? createInbox(inboxPath) : null
    if (workspace.id === INBOX_ID || (inbox && (inside(workspace.root, inbox.root) || inside(inbox.root, workspace.root)))) {
      throw new ClientError('WORKSPACE_INVALID', '收件目录须与工作区分离，windows-inbox 专用于收件')
    }
    return run(options, workspace, inbox, lifecycle)
  }
  throw new ClientError('INVALID_INPUT', `未知命令 ${options.command}`)
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : ''
const modulePath = resolve(fileURLToPath(import.meta.url))
if (invokedPath.toLowerCase() === modulePath.toLowerCase()) {
  try {
    const result = await main(process.argv.slice(2), { onReady: () => process.stdout.write('Windows 伴随端已连接\n') })
    process.stdout.write(`${typeof result === 'string' ? result : JSON.stringify({ ok: true, ...result })}\n`)
  } catch (error) {
    process.stderr.write(`${error instanceof ClientError ? error.code : 'CLIENT_ERROR'}: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}

export { ClientError, createInbox, createWorkspace, main, parseArgs }
