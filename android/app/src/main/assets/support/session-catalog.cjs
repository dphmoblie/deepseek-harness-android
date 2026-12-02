'use strict'

/**
 * 会话目录「只读元数据」读取器（访客内运行，一次性输出一行 JSON）。
 *
 * 用途：给壳页「会话工作区」提供真实会话的 `id` / `title` / `updatedAt`。
 * 由原生侧 `SessionCatalog.kt` 投放到访客 `/root/.dsh-mobile/` 下、用 `/opt/node/bin/node`
 * 执行，与 `runtime-self-check.cjs`、`plugin-manager.cjs` 走同一条投递与执行通道。
 *
 * 安全边界（改动前先读 `docs/measurements/壳页会话列表接线调研.md`）：
 * - **只读**：不写盘、不改权限、不移动文件，也不解压到磁盘（全程内存流式处理）。
 * - **会话列表只回元数据**：输出对象里只有 `id`（会话目录名可逆解码）、`title`（日志里最后一条
 *   `session/title` 事件的标题，或按宿主同款规则从首条用户消息折叠出的回退标题）、
 *   `updatedAt`（会话日志的修改时间），以及分组用的 `depth` / `parentId` / `agentName`
 *   （来自日志第一行的 `delegationDepth` / `parentSession` / `agentPreset`）。
 *   **不含**会话正文、消息片段、工具输出、`cwd` 或任何路径。
 * - **回退标题只在没有标题事件时才去扫**：整份日志里一条 `session/title` 事件都没有、且日志被
 *   完整扫完（没撞上限）时，才取窗口内读到的首条用户消息折叠成回退标题；折叠结果最多 40 字节，
 *   折叠完原始文本立刻丢弃，因此正文不会随标题漏出去（`scripts/session-catalog.test.mjs` 用哨兵串钉住了这一点）。
 * - **扫描上限 `MAX_SCAN_BYTES`（1 MiB）**：每个会话最多解压读取这么多，到量立即停止读取并正常收尾；
 *   到量时仍未找到标题事件就**如实不返回标题**（界面显示「未命名会话」），绝不为了凑标题继续读。
 *   50 条 × 1 MiB 是最坏情况的解压量，换来的是「外壳读的范围尽量小」。
 * - 标题折叠规则与宿主 `@deepseek-ai/dsh-session-title` 对齐（`cleanTitleText` /
 *   `truncateTitleUtf8` / `fallbackSessionTitle`），配置取 `dsh-base` 的
 *   `fallbackMaxWords: 5`、`fallbackMaxBytes: 40`、`maxTitleBytes: 80`。
 * - **按会话筛选投递区**：独立模式只读取用户选定的会话，提取已登记产物的投递区相对路径。
 *   会话正文、产物描述、其他路径与文件内容不进入结果。
 * - **路径写死在访客内**（`/root/.dsh/sessions`）：宿主传条数上限或会话标识，无需传路径。
 *
 * 归档状态：会话是否归档由 dsh 自己的 workspace 注册表维护，落在
 * `$DSH_HOME/storages/workspace.json` 的 `global.archivedSessionIds`（纯 JSON，不压缩）。
 * 这里**只读**这个集合，给命中的会话加一个 `archived: true`；读不到、结构不对或超限时
 * 一律当作「没有任何会话归档」——归档状态读不到不该让整份会话列表失败，也不该
 * 把未知状态说成已归档（外壳据此分「未归档 / 已归档」两个分区）。
 *
 * 按会话筛选用法：node session-catalog.cjs --mailbox <会话标识>
 *
 * 会话列表用法：`node session-catalog.cjs [limit] [rootDir] [workspaceStatePath]`
 *   - `limit`   **未归档**会话的条数上限，默认 50，最大 50；归档会话另有 20 条名额
 *               （总上限 80），因此旧归档会话不会被在用的会话整批挤掉；
 *   - `rootDir` **仅供本机测试**（默认 `/root/.dsh/sessions`）；应用从不传它。
 *   - `workspaceStatePath` **仅供本机测试**（默认 `rootDir/../storages/workspace.json`）。
 *
 * 成功：stdout 一行 `{"sessions":[{id,title,updatedAt,depth,archived?,parentId?,agentName?}...],"truncated":bool}`；
 * 失败：stdout 一行 `{"error":"<受控码>"}` 且退出码为 1。
 * `truncated` 为真表示「没读全」——会话条数超过上限、本次时间预算用尽，或部分项目目录
 * 无法读取；若所有项目都无法读取则走 `error`，绝不用空列表冒充「没有会话」。
 */

const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const zlib = require('node:zlib')
const { Readable } = require('node:stream')

/** 访客内会话根目录：`$DSH_HOME/sessions`，其中 `$DSH_HOME = /root/.dsh`。 */
const DEFAULT_ROOT = '/root/.dsh/sessions'
/**
 * 未归档会话的条数上限（默认值）。
 *
 * 归档会话**单独留名额**（见 [MAX_ARCHIVED]）：只按「最近更新」取前 N 条时，旧归档会话会被
 * 在用的会话整批挤出列表，界面上「已归档」永远是空的——那不是「没有归档会话」，是没读到。
 * 两侧一起读，界面才有真实的两个档位。
 */
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 50
/** 归档会话的条数上限：同样按最近更新取，只是不占未归档的名额。 */
const MAX_ARCHIVED = 20
/** 一次最多回传多少条会话（50 条未归档 + 20 条已归档）；宿主侧的上限与之同值。 */
const MAX_SESSIONS_TOTAL = MAX_LIMIT + MAX_ARCHIVED
/** 本次扫描的总时间预算（毫秒）：用尽时带上已读到的部分返回，并由 `truncated` 说明没读全。 */
const TIME_BUDGET_MS = 3000
/**
 * 单个会话最多解压读取的字节数（1 MiB）：到量立即停止读取并正常收尾。
 * 标题事件与「首条用户消息」都只在这个窗口里找；窗口内没扫到标题事件就不返回标题（显示「未命名会话」），
 * 不会为了凑标题继续往下读——读的范围越小，越贴合「外壳不读会话正文」这条线。
 */
const MAX_SCAN_BYTES = 1024 * 1024
/** 压缩输入同样有界，给不可压缩 JSON 与帧头/校验和留出余量。 */
const MAX_COMPRESSED_BYTES = MAX_SCAN_BYTES * 4 + 128 * 1024
/** 一次只读一个会话，允许较大的窗口来覆盖长对话中的已登记产物。 */
const MAILBOX_SCAN_BYTES = 4 * 1024 * 1024
const MAILBOX_COMPRESSED_BYTES = MAILBOX_SCAN_BYTES + 128 * 1024
const MAX_MAILBOX_REFERENCES = 64
/** 输出上限（字节）：超过即失败——宁可报一次可重试的失败，也不回一份被截断的列表。 */
const MAX_OUTPUT_BYTES = 64 * 1024
/** 兜底退出：进程因未知原因卡住时也要给宿主一行 JSON，而不是让宿主等到超时。 */
const FORCE_EXIT_MS = 5000
/** 标题折叠参数：与 `dsh-base` 的 `session-title` 配置一致。 */
const MAX_TITLE_BYTES = 80
const FALLBACK_MAX_WORDS = 5
const FALLBACK_MAX_BYTES = 40
/** 首条用户消息只用于折叠标题，拼接前先按字符截断，避免把长正文留在内存里。 */
const USER_MESSAGE_MAX_CHARS = 4096
const MAX_ID_CHARS = 200
const ZSTD_MAGIC = 0xFD2FB528
/**
 * 子代理的委派深度上限：`delegationDepth` 超出 `0..8` 时按主会话（0）处理，
 * **只丢这个字段、不丢整条会话**——少列一条会话同样是在编造「没有这个会话」。
 */
const MAX_DELEGATION_DEPTH = 8
/** `agentPreset` 的真实形态是包名式标识（实测 `standard` / `cordis`），过宽就等于把任意文本带出去。 */
const AGENT_NAME = /^[A-Za-z0-9._-]{1,32}$/
/** workspace 注册表（归档集合的载体）的默认位置：`$DSH_HOME/storages/workspace.json`。 */
const WORKSPACE_STATE_FILE = 'workspace.json'
/** 归档集合的读取上限（字节与条数）：一个身份不明的超大注册表不该把整次列表拖慢。 */
const MAX_WORKSPACE_STATE_BYTES = 1024 * 1024
const MAX_ARCHIVED_IDS = 5000

/** 会话日志文件名：`session.jsonl`（旧 v0）或 `session.v<N>.jsonl`，zstd 编码再加 `.zstd`。 */
const SESSION_FILE = /^session(?:\.v([0-9]+))?\.jsonl(?:\.zstd)?$/
const SEGMENT_ESCAPE = /^[0-9A-Fa-f]{4}$/
const ID_FORBIDDEN = /[\u0000-\u001F\u007F/\\]/

// 以下四组正则与宿主 `dsh-session-title` 的 `cleanTitleText` 同序同义（去掉终端控制序列）。
const OSC_SEQUENCE = /\u001B\][\s\S]*?(?:\u0007|\u001B\\)/gu
const CSI_SEQUENCE = /\u001B\[[0-9;?]*[ -/]*[@-~]/gu
const ESCAPE_SEQUENCE = /\u001B[@-Z\\-_]/gu
const CONTROL_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu
const DIRECTIONAL_CONTROL = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu

/** 受控失败：`code` 会原样出现在 stdout 的 JSON 里，必须是固定枚举。 */
function controlledError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

/** 去掉终端控制序列、控制字符与方向性控制字符，把空白折成单空格。 */
function cleanTitleText(input) {
  if (typeof input !== 'string') return ''
  return input
    .replace(OSC_SEQUENCE, '')
    .replace(CSI_SEQUENCE, '')
    .replace(ESCAPE_SEQUENCE, '')
    .replace(CONTROL_CHARACTER, '')
    .replace(DIRECTIONAL_CONTROL, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

/** 按码点截断到 `maxBytes` 个 UTF-8 字节以内（不切断码点）。 */
function truncateTitleUtf8(input, maxBytes) {
  if (typeof input !== 'string' || input.length === 0) return ''
  let used = 0
  let result = ''
  for (const character of input) {
    const size = Buffer.byteLength(character, 'utf8')
    if (used + size > maxBytes) break
    used += size
    result += character
  }
  return result
}

/** 会话标题规范化：清洗 + 按 `maxBytes` 截断。 */
function normalizeSessionTitle(input, maxBytes) {
  return truncateTitleUtf8(cleanTitleText(input), maxBytes).trimEnd()
}

/** 回退标题：清洗后取前 `maxWords` 个词，再按 `maxBytes` 截断。 */
function fallbackSessionTitle(input, maxWords, maxBytes) {
  const words = cleanTitleText(input).split(' ').filter(Boolean).slice(0, maxWords).join(' ')
  return truncateTitleUtf8(words, maxBytes).trimEnd()
}

/**
 * 会话目录名 → 会话 id（可逆解码）。
 *
 * 编码规则来自 `@deepseek-ai/dsh-session-persistence-jsonl`：`[A-Za-z0-9._-]` 原样保留，
 * 其余码点转成 `~XXXX`（四位大写十六进制）；`.` → `~002E`。解码结果必须是像 id 的字符串，
 * 否则返回 `null`（调用方跳过该目录，不猜、不伪造）。
 */
function decodeSegment(name) {
  if (typeof name !== 'string' || name.length === 0 || name.length > MAX_ID_CHARS * 5) return null
  let decoded = ''
  let index = 0
  while (index < name.length) {
    const character = name[index]
    if (character === '~') {
      const hex = name.slice(index + 1, index + 5)
      if (!SEGMENT_ESCAPE.test(hex)) return null
      const codePoint = Number.parseInt(hex, 16)
      if (codePoint === 0 || codePoint > 0x10ffff) return null
      decoded += String.fromCodePoint(codePoint)
      index += 5
    } else {
      decoded += character
      index += 1
    }
  }
  if (decoded.length === 0 || decoded.length > MAX_ID_CHARS) return null
  if (ID_FORBIDDEN.test(decoded)) return null
  if (decoded === '.' || decoded === '..') return null
  return decoded
}

/** 会话 id 的形态约束：与目录解码同一条规则，另外不接受空白（子代理的父 id 也走这里）。 */
function isSessionIdentifier(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_CHARS) return false
  if (value.startsWith('.')) return false
  if (ID_FORBIDDEN.test(value) || /\s/.test(value)) return false
  return true
}

/** workspace 注册表的默认位置：与 `sessions/` 同级（`$DSH_HOME/storages/workspace.json`）。 */
function defaultWorkspaceStatePath(root) {
  return path.join(root, '..', 'storages', WORKSPACE_STATE_FILE)
}

/**
 * 读 dsh 的 workspace 注册表，取出归档集合。
 *
 * 任何异常（文件不存在、超大、JSON 坏、结构不对）都返回空集合：归档状态是**附加**
 * 信息，读不到时唯一的诚实表达是「一条都没被标成已归档」——外壳仍会列出全部会话，
 * 只是不分区。绝不因为注册表读不了就让整份会话列表失败。
 */
function readArchivedSessionIds(workspaceStatePath) {
  let raw
  try {
    const stats = fs.statSync(workspaceStatePath)
    if (!stats.isFile() || stats.size > MAX_WORKSPACE_STATE_BYTES) return new Set()
    raw = fs.readFileSync(workspaceStatePath)
  } catch {
    return new Set()
  }
  let document
  try {
    document = JSON.parse(raw.toString('utf8'))
  } catch {
    return new Set()
  }
  const globalSlot = document !== null && typeof document === 'object' ? document.global : null
  const archived = globalSlot !== null && typeof globalSlot === 'object' ? globalSlot.archivedSessionIds : null
  if (!Array.isArray(archived)) return new Set()
  const ids = new Set()
  for (const value of archived) {
    if (ids.size >= MAX_ARCHIVED_IDS) break
    if (isSessionIdentifier(value)) ids.add(value)
  }
  return ids
}

/**
 * 会话日志第一行（`type: "session"`）里的分组元数据。
 *
 * 实测字段：主会话 `delegationDepth: 0`；子代理 `delegationDepth: 1` + `parentSession`
 * （父会话 id）+ `agentPreset`（`standard` / `cordis`）。三个字段都**只决定怎么分组**，
 * `cwd` 照旧丢弃。任何一个字段不合法都只丢该字段：
 * - 深度越界 / 不是整数 → 0（当主会话，仍列出）；
 * - 父 id 不合规 → 没有父（界面放进「未关联子代理」，不静默隐藏）；
 * - 预设名不合规 → 不显示 `agentName`（界面退回「子代理」）。
 */
function sessionMeta(event) {
  if (event === null || typeof event !== 'object') return { depth: 0 }
  if (event.type !== undefined && event.type !== 'session') return { depth: 0 }
  const rawDepth = event.delegationDepth
  const depth = Number.isInteger(rawDepth) && rawDepth >= 0 && rawDepth <= MAX_DELEGATION_DEPTH ? rawDepth : 0
  const parent = event.parentSession
  const parentId = isSessionIdentifier(parent) ? parent : undefined
  const agent = event.agentPreset
  const agentName = typeof agent === 'string' && AGENT_NAME.test(agent) ? agent : undefined
  return { depth, parentId, agentName }
}

/** 目录项是不是「普通子目录」：跳过软链、文件与点开头的条目（含 `.sessions-trash`）。 */
function isPlainDirectory(entry) {
  if (entry === null || typeof entry !== 'object') return false
  if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) return false
  if (typeof entry.isDirectory !== 'function' || !entry.isDirectory()) return false
  const name = entry.name
  return typeof name === 'string' && name.length > 0 && name !== '.' && name !== '..' && !name.startsWith('.')
}

/**
 * 会话目录下的日志文件：一个会话在格式迁移期可能并存多个 generation，
 * 取**最高 generation**；同一 generation 同时存在压缩与未压缩时优先 `.zstd`（当前压缩方式）。
 * 返回 `{ log, updatedAt }`；没有可识别的日志文件时返回 `null`（该目录不算会话）。
 */
function sessionLog(directory) {
  let entries
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true })
  } catch {
    return null
  }
  const files = []
  for (const entry of entries) {
    if (entry === null || typeof entry.isFile !== 'function' || !entry.isFile()) continue
    const match = typeof entry.name === 'string' ? SESSION_FILE.exec(entry.name) : null
    if (match === null) continue
    const full = path.join(directory, entry.name)
    let stats
    try {
      stats = fs.lstatSync(full)
    } catch {
      continue
    }
    if (!stats.isFile()) continue
    files.push({
      full,
      generation: match[1] === undefined ? 0 : Number.parseInt(match[1], 10),
      compressed: entry.name.endsWith('.zstd'),
      modifiedAt: Number.isFinite(stats.mtimeMs) ? Math.trunc(stats.mtimeMs) : 0,
    })
  }
  if (files.length === 0) return null
  let newest = 0
  for (const file of files) {
    if (file.modifiedAt > newest) newest = file.modifiedAt
  }
  const generation = Math.max(...files.map((file) => file.generation))
  const current = files.filter((file) => file.generation === generation)
  const compressed = current.filter((file) => file.compressed)
  return { log: compressed.length > 0 ? compressed[0] : current[0], updatedAt: newest }
}

/** 收集候选会话（只列目录 + 取 mtime，不读日志内容）。 */
function collectCandidates(root, sessionId = undefined, deadline = Infinity) {
  let projectEntries
  try {
    projectEntries = fs.readdirSync(root, { withFileTypes: true })
  } catch (error) {
    // 目录不存在 = 这台设备上还没有任何会话（dsh 懒创建 `sessions/`），不是「读不到」。
    if (error !== null && typeof error === 'object' && error.code === 'ENOENT') {
      return { candidates: [], unreadable: 0, missing: true }
    }
    throw error
  }
  const candidates = []
  let unreadable = 0
  for (const projectEntry of projectEntries) {
    if (Date.now() > deadline) throw controlledError('SESSION_CATALOG_TIMEOUT')
    if (!isPlainDirectory(projectEntry)) continue
    const projectPath = path.join(root, projectEntry.name)
    let sessionEntries
    try {
      sessionEntries = fs.readdirSync(projectPath, { withFileTypes: true })
    } catch {
      unreadable += 1
      continue
    }
    for (const sessionEntry of sessionEntries) {
      if (Date.now() > deadline) throw controlledError('SESSION_CATALOG_TIMEOUT')
      if (!isPlainDirectory(sessionEntry)) continue
      const id = decodeSegment(sessionEntry.name)
      if (id === null || (sessionId !== undefined && id !== sessionId)) continue
      const session = sessionLog(path.join(projectPath, sessionEntry.name))
      if (session === null) continue
      candidates.push({ id, log: session.log, updatedAt: session.updatedAt })
    }
  }
  return { candidates, unreadable, missing: false }
}

/** 从一条 `user/message` 事件里取出纯文本；只认 `source.kind === 'user'` 的用户输入。 */
function userMessageText(event) {
  const data = event.data
  if (data === null || typeof data !== 'object') return null
  const source = data.source
  if (source === null || typeof source !== 'object' || source.kind !== 'user') return null
  if (!Array.isArray(data.content)) return null
  let text = ''
  for (const block of data.content) {
    if (block === null || typeof block !== 'object') continue
    if (block.type !== 'text' || typeof block.text !== 'string') continue
    text += (text === '' ? '' : '\n') + block.text.slice(0, USER_MESSAGE_MAX_CHARS)
    if (text.length >= USER_MESSAGE_MAX_CHARS) break
  }
  return text
}

/**
 * 返回首个完整 Zstd 帧的结束位置，null 表示还需输入。
 * Harness 每次追加都独立压缩，Node 的流解码器却只读首帧，因此必须逐帧定位并解压。
 */
function zstdFrameEnd(buffer) {
  if (buffer.length < 5) return null
  if (buffer.readUInt32LE(0) !== ZSTD_MAGIC) throw controlledError('SESSION_CATALOG_ZSTD_INVALID')
  let offset = 4
  const descriptor = buffer[offset++]
  if ((descriptor & 0x18) !== 0) throw controlledError('SESSION_CATALOG_ZSTD_INVALID')
  const singleSegment = (descriptor & 0x20) !== 0
  const checksum = (descriptor & 0x04) !== 0
  const dictionaryBytes = [0, 1, 2, 4][descriptor & 0x03]
  const sizeFlag = descriptor >>> 6
  const contentSizeBytes = sizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << sizeFlag
  const headerBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
  if (buffer.length - offset < headerBytes) return null
  offset += headerBytes
  for (;;) {
    if (buffer.length - offset < 3) return null
    const block = buffer.readUIntLE(offset, 3)
    offset += 3
    const last = (block & 1) !== 0
    const type = (block >>> 1) & 3
    if (type === 3) throw controlledError('SESSION_CATALOG_ZSTD_INVALID')
    const payloadBytes = type === 1 ? 1 : block >>> 3
    if (buffer.length - offset < payloadBytes) return null
    offset += payloadBytes
    if (last) break
  }
  if (checksum) {
    if (buffer.length - offset < 4) return null
    offset += 4
  }
  return offset
}

/** 逐帧流式解压，不依赖 Node 的私有解码接口。 */
async function* zstdFrames(input, deadline, scan) {
  let pending = Buffer.alloc(0)
  for await (const chunk of input) {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk])
    for (;;) {
      if (Date.now() > deadline) { scan.exhausted = true; return }
      const end = zstdFrameEnd(pending)
      if (end === null) break
      const frame = pending.subarray(0, end)
      const decoder = zlib.createZstdDecompress()
      const encoded = Readable.from([frame])
      encoded.pipe(decoder)
      try {
        for await (const plain of decoder) yield plain
      } catch {
        throw controlledError('SESSION_CATALOG_ZSTD_INVALID')
      } finally {
        encoded.destroy()
        decoder.destroy()
      }
      pending = pending.subarray(end)
    }
  }
  if (pending.length !== 0) throw controlledError('SESSION_CATALOG_ZSTD_INVALID')
}

/** 安全校验点：压缩输入、解压输出和截止时间都在流边界收口，长单行也不能绕过预算。 */
async function* boundedLog(log, deadline, scan, hooks, maxScanBytes = MAX_SCAN_BYTES, maxCompressedBytes = MAX_COMPRESSED_BYTES) {
  const limit = log.compressed ? maxCompressedBytes : maxScanBytes
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)
  const input = fs.createReadStream(log.full, { flags, highWaterMark: 128 * 1024, end: limit - 1 })
  let produced = 0
  try {
    const decoded = log.compressed ? zstdFrames(input, deadline, scan) : input
    for await (const chunk of decoded) {
      if (Date.now() > deadline) { scan.exhausted = true; return }
      const remaining = maxScanBytes - produced
      const plain = chunk.subarray(0, remaining)
      produced += plain.length
      yield plain
      if (produced >= maxScanBytes) { scan.exhausted = true; return }
    }
    if (input.bytesRead >= limit) scan.exhausted = true
  } finally {
    input.destroy()
    if (hooks !== null && typeof hooks.onInputRead === 'function') hooks.onInputRead(input.bytesRead)
  }
}

/**
 * 扫描一份会话日志，取出标题与分组元数据。
 *
 * 标题口径与宿主一致：**最后一条 `session/title` 事件**（`foldSessionTitle` 取 `findLast`）。
 * 回退标题只在**一条标题事件都没有、并且日志被完整扫完**时才折叠：取窗口内读到的首条用户消息，
 * 按 `dsh-base` 的配置折叠成最多 5 个词 / 40 字节。两者都取不到时标题为空串（界面显示「未命名会话」）
 * ——不编造、也不用 cwd 冒充标题。
 *
 * 分组元数据取自**日志第一行**（`type: "session"`，见 {@link sessionMeta}）：它本来就要被扫到，
 * 因此不额外多读一次文件；拿不到（旧日志、坏行）时按主会话处理。
 *
 * 读取量受 `MAX_SCAN_BYTES` 与总时间预算双重约束：到量立即停止读取并正常收尾；**到量时仍未找到
 * 标题事件就不返回标题**，不会继续读下去凑一个。用户消息的正文（`data.content`）只有在确认
 * 「没有标题事件」之后才会被解析——有标题事件时永远不碰正文分支。
 *
 * `hooks` 仅供单测观察扫描行为（运行时从不传，默认零开销）：
 * - `onScanned(bytes)`：每读完一行报告一次累计解压字节数；
 * - `onInputRead(bytes)`：关闭输入流时报告实际读取字节数（压缩日志按压缩量统计）；
 * - `onContentParsed()`：真正去解析用户消息正文时调用一次（有标题事件时永不调用）。
 */
async function readSession(log, deadline, hooks = null) {
  if (log.compressed && typeof zlib.createZstdDecompress !== 'function') {
    throw controlledError('SESSION_CATALOG_ZSTD_UNSUPPORTED')
  }
  const scan = { exhausted: false }
  const source = Readable.from(boundedLog(log, deadline, scan, hooks), { objectMode: false })
  const lines = readline.createInterface({ input: source, crlfDelay: Infinity })
  let consumed = 0
  let lastTitle = null
  let fallbackLine = null
  // 分组元数据来自**日志第一行**（`type: "session"`）：它本来就要被读，所以不额外多读一次文件。
  let meta = null
  // true 表示撞到扫描上限或时间预算，日志**没**读完：此时不允许再折叠回退标题。
  try {
    for await (const line of lines) {
      consumed += Buffer.byteLength(line, 'utf8') + 1
      if (hooks !== null && typeof hooks.onScanned === 'function') hooks.onScanned(consumed)
      // 先用子串粗筛，绝大多数行（工具输出等）连 JSON.parse 都不需要。
      if (meta === null && line.includes('"delegationDepth"')) {
        const header = parseEvent(line)
        if (header !== null) meta = sessionMeta(header)
      }
      if (line.includes('"session/title"')) {
        const event = parseEvent(line)
        const data = event !== null && event.type === 'session/title' ? event.data : null
        if (data !== null && typeof data === 'object' && typeof data.title === 'string') {
          lastTitle = data.title
        }
      } else if (lastTitle === null && fallbackLine === null && line.includes('"user/message"')) {
        // 只留下这一行的原文；正文解析推迟到「确认没有标题事件」之后（见下方）。
        fallbackLine = line
      }
      if (consumed >= MAX_SCAN_BYTES || Date.now() > deadline) {
        scan.exhausted = true
        break
      }
    }
  } catch {
    // 日志仍在追加或尾帧损坏时保留已读到的标题，但不能把不完整扫描当作无标题来折叠正文。
    scan.exhausted = true
  } finally {
    lines.close()
    source.destroy()
  }
  const detail = meta === null ? { depth: 0 } : meta
  const normalized = lastTitle === null ? '' : normalizeSessionTitle(lastTitle, MAX_TITLE_BYTES)
  if (normalized !== '') return { ...detail, title: normalized }
  // 撞上限（或预算用尽）仍未找到标题事件：如实不返回标题，绝不继续读下去凑一个。
  if (scan.exhausted || fallbackLine === null) return { ...detail, title: '' }
  const event = parseEvent(fallbackLine)
  if (event === null || event.type !== 'user/message') return { ...detail, title: '' }
  if (hooks !== null && typeof hooks.onContentParsed === 'function') hooks.onContentParsed()
  const text = userMessageText(event)
  if (text === null) return { ...detail, title: '' }
  return { ...detail, title: fallbackSessionTitle(text, FALLBACK_MAX_WORDS, FALLBACK_MAX_BYTES) }
}

/** 单行 JSON → 事件对象；解析失败或不是对象时返回 `null`（坏行跳过，不让整次读取失败）。 */
function parseEvent(line) {
  if (typeof line !== 'string' || line.length === 0 || line.charCodeAt(0) !== 0x7b) return null
  try {
    const event = JSON.parse(line)
    return event !== null && typeof event === 'object' ? event : null
  } catch {
    return null
  }
}

/** 最近更新在前；同一时间按 id 升序，保证同一次读取的排序稳定（便于比对与单测）。 */
function byRecency(left, right) {
  return (right.updatedAt - left.updatedAt) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
}

/**
 * 主流程：列目录 → 按最近更新排序 → **未归档取 `limit` 条、归档取 [MAX_ARCHIVED] 条** →
 * 两组共用扫描截止时间 → 合并回最近更新顺序。`hooks` 仅供单测观察（见 `readSession`）。
 */
async function buildCatalog(limit, root, hooks = null, workspaceStatePath = defaultWorkspaceStatePath(root)) {
  const started = Date.now()
  const deadline = started + TIME_BUDGET_MS
  // 归档集合在读任何会话日志之前取一次：它只有几百个 id，读失败也不影响列会话。
  const archivedIds = readArchivedSessionIds(workspaceStatePath)
  const { candidates, unreadable, missing } = collectCandidates(root)
  if (missing) return { sessions: [], truncated: false }
  if (candidates.length === 0 && unreadable > 0) {
    // 有目录却一个都读不了：这是「读不到」，不是「没有会话」。
    throw controlledError('SESSION_CATALOG_UNREADABLE')
  }
  candidates.sort(byRecency)
  // 归档会话单独留名额：只按「最近更新」截前 N 条时，旧归档会话会被在用的会话整批挤掉，
  // 界面上的「已归档」因此永远是空的。两侧各取各的，再合回最近更新顺序。
  const unarchived = candidates.filter((candidate) => !archivedIds.has(candidate.id)).slice(0, limit)
  const archived = candidates.filter((candidate) => archivedIds.has(candidate.id)).slice(0, MAX_ARCHIVED)
  // 有项目目录无法读取时，返回的候选列表只是可见子集，必须显式告诉调用方存在遗漏。
  const selectedCount = unarchived.length + archived.length
  let truncated = candidates.length > selectedCount || unreadable > 0
  const sessions = []

  async function scan(group) {
    for (const candidate of group) {
      if (Date.now() > deadline) break
      let detail = { depth: 0, title: '' }
      try {
        detail = await readSession(candidate.log, deadline, hooks)
      } catch (error) {
        if (error !== null && typeof error === 'object' && error.code === 'SESSION_CATALOG_ZSTD_UNSUPPORTED') throw error
        // 单个会话读不动（权限、损坏）：仍然列出它的 id 与时间，只是没有标题、按主会话处理。
      }
      const session = { id: candidate.id, title: detail.title, updatedAt: candidate.updatedAt, depth: detail.depth }
      // 归档状态来自 dsh 的 workspace 注册表；只有真的在归档集合里才写这个键。
      if (archivedIds.has(candidate.id)) session.archived = true
      // 可选字段只在真实存在时出现：界面据此区分「子代理」与「没有父的子代理」。
      if (detail.parentId !== undefined) session.parentId = detail.parentId
      if (detail.agentName !== undefined) session.agentName = detail.agentName
      sessions.push(session)
      if (Date.now() > deadline) truncated = true
    }
  }

  // 每组同时最多读一份日志，避免一组把另一组的读取挡到截止时间之后。
  await Promise.all([scan(unarchived), scan(archived)])
  return {
    sessions: sessions.sort(byRecency),
    truncated: truncated || sessions.length < selectedCount,
  }
}

/**
 * 只接受已登记产物提供的两个固定挂载点及其规范相对路径。
 * 不解析提示词、工具指令或内容片段，避免同名文件和任意字符串被误认为投递。
 */
function mailboxReference(rawPath) {
  if (typeof rawPath !== 'string' || /[\\\u0000\r\n]/u.test(rawPath)) return null
  const match = /^\/mnt\/(inbox|outbox)\//u.exec(rawPath)
  if (match === null) return null
  const [, root] = match
  const relative = rawPath.slice(match[0].length)
  // 与宿主 RuntimeMailboxPolicy 保持相同的路径长度、层数和分段规则。
  if (relative.length > 240) return null
  const segments = relative.split('/')
  if (segments.length > 32 || segments.some(segment => segment === '' || segment === '.' || segment === '..')) return null
  return { root, path: relative }
}

/** JSONL 以 LF 分行，保留 JSON 字符串内合法的 Unicode 分隔字符。 */
async function* mailboxLogLines(input, scan) {
  const source = Readable.from(input, { objectMode: false }).setEncoding('utf8')
  let pending = ''
  try {
    for await (const chunk of source) {
      const text = pending + chunk
      let start = 0
      let end = text.indexOf('\n', pending.length)
      while (end !== -1) {
        yield text.slice(start, end)
        start = end + 1
        end = text.indexOf('\n', start)
      }
      pending = text.slice(start)
    }
    if (pending !== '' && !scan.exhausted) yield pending
  } finally {
    source.destroy()
  }
}

/** 读取一个已选会话的结构化产物位置，实际存在性由宿主投递目录判定。 */
async function buildMailboxReferences(sessionId, root = DEFAULT_ROOT) {
  if (!isSessionIdentifier(sessionId)) throw controlledError('SESSION_CATALOG_MAILBOX_ID_INVALID')
  const deadline = Date.now() + TIME_BUDGET_MS
  const { candidates, unreadable } = collectCandidates(root, sessionId, deadline)
  if (candidates.length === 0) {
    throw controlledError(unreadable > 0 ? 'SESSION_CATALOG_UNREADABLE' : 'SESSION_CATALOG_MAILBOX_SESSION_NOT_FOUND')
  }
  if (candidates.length > 1 || unreadable > 0) throw controlledError('SESSION_CATALOG_UNREADABLE')

  const log = candidates[0].log
  if (log.compressed && typeof zlib.createZstdDecompress !== 'function') {
    throw controlledError('SESSION_CATALOG_ZSTD_UNSUPPORTED')
  }
  const scan = { exhausted: false }
  const input = boundedLog(log, deadline, scan, null, MAILBOX_SCAN_BYTES, MAILBOX_COMPRESSED_BYTES)
  const references = new Map()
  let foundHeader = false
  let damagedLine = false
  try {
    for await (const line of mailboxLogLines(input, scan)) {
      if (Date.now() > deadline) { scan.exhausted = true; break }
      if (!foundHeader) {
        const header = parseEvent(line)
        if (header?.type !== 'session' || header.id !== sessionId) {
          throw controlledError('SESSION_CATALOG_UNREADABLE')
        }
        foundHeader = true
        continue
      }
      if (!line.includes('deliverables/presented')) continue
      const event = parseEvent(line)
      if (event === null) {
        damagedLine = true
        continue
      }
      if (event.type !== 'deliverables/presented' || !Array.isArray(event.data?.files)) continue
      for (const file of event.data.files) {
        const reference = mailboxReference(file?.path)
        if (reference === null) continue
        const key = reference.root + '/' + reference.path
        if (references.has(key)) continue
        if (references.size === MAX_MAILBOX_REFERENCES) {
          return { references: Array.from(references.values()), truncated: true }
        }
        references.set(key, reference)
      }
    }
  } catch (error) {
    // 正被追加的最后一帧可能不完整，保留已读取的有效记录并标记截断。
    if (error?.code !== 'SESSION_CATALOG_ZSTD_INVALID' || !foundHeader) throw error
    scan.exhausted = true
  }
  if (!foundHeader) {
    throw controlledError(scan.exhausted ? 'SESSION_CATALOG_TIMEOUT' : 'SESSION_CATALOG_UNREADABLE')
  }
  return { references: Array.from(references.values()), truncated: scan.exhausted || damagedLine }
}

/** 参数解析：条数上限夹到 `[1, MAX_LIMIT]`，根目录必须是绝对路径（应用从不传它）。 */
function parseArguments(argv) {
  const rawLimit = Number.parseInt(argv[2] ?? '', 10)
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), MAX_LIMIT) : DEFAULT_LIMIT
  const rawRoot = argv[3]
  if (rawRoot === undefined) {
    return { limit, root: DEFAULT_ROOT, workspaceStatePath: defaultWorkspaceStatePath(DEFAULT_ROOT) }
  }
  if (typeof rawRoot !== 'string' || rawRoot.length === 0 || rawRoot.includes('\u0000') || !path.isAbsolute(rawRoot)) {
    throw controlledError('SESSION_CATALOG_ROOT_INVALID')
  }
  // 第三个参数只给单测用：指向「和 sessions/ 同级」的 workspace 注册表。
  const rawWorkspaceState = argv[4]
  if (rawWorkspaceState === undefined) {
    return { limit, root: rawRoot, workspaceStatePath: defaultWorkspaceStatePath(rawRoot) }
  }
  if (
    typeof rawWorkspaceState !== 'string' || rawWorkspaceState.length === 0 ||
    rawWorkspaceState.includes('\u0000') || !path.isAbsolute(rawWorkspaceState)
  ) {
    throw controlledError('SESSION_CATALOG_ROOT_INVALID')
  }
  return { limit, root: rawRoot, workspaceStatePath: rawWorkspaceState }
}

/**
 * 输出一行 JSON 并定好退出码；`setTimeout` 兜底保证进程一定退出，
 * 返回值只用于单测（正常路径下进程会先结束）。
 */
function output(payload, code) {
  const text = JSON.stringify(payload)
  if (Buffer.byteLength(text, 'utf8') > MAX_OUTPUT_BYTES) {
    output({ error: 'SESSION_CATALOG_OUTPUT_TOO_LARGE' }, 1)
    return
  }
  const force = setTimeout(() => process.exit(code), FORCE_EXIT_MS)
  force.unref()
  process.stdout.write(text + '\n', () => process.exit(code))
}

async function main(argv) {
  if (argv[2] === '--mailbox') {
    output(await buildMailboxReferences(argv[3]), 0)
    return
  }
  const { limit, root, workspaceStatePath } = parseArguments(argv)
  const catalog = await buildCatalog(limit, root, null, workspaceStatePath)
  output(catalog, 0)
}

if (require.main === module) {
  main(process.argv).catch((error) => {
    const code = error !== null && typeof error === 'object' && typeof error.code === 'string' && /^SESSION_CATALOG_[A-Z_]+$/.test(error.code)
      ? error.code
      : 'SESSION_CATALOG_FAILED'
    output({ error: code }, 1)
  })
}

module.exports = { MAX_SCAN_BYTES, MAX_COMPRESSED_BYTES, MAX_ARCHIVED, MAX_SESSIONS_TOTAL, buildCatalog, buildMailboxReferences, cleanTitleText, decodeSegment, fallbackSessionTitle, normalizeSessionTitle, parseArguments, readArchivedSessionIds, truncateTitleUtf8 }
