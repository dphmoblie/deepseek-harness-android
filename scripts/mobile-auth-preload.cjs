'use strict'

const crypto = require('node:crypto')
const childProcess = require('node:child_process')
const http = require('node:http')
const fsp = require('node:fs/promises')
const path = require('node:path').posix
const { syncBuiltinESMExports } = require('node:module')
const { promisify } = require('node:util')

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const USERNAME = 'dsh-mobile'
const REALM = 'DeepSeek Harness Mobile'
const TOKEN_COOKIE = 'dsh_mobile_token'
const MOBILE_TOKEN_PARAM = 'dshMobileToken'
const DSH_LAUNCH_TOKEN_PARAM = 'token'

/*
 * dsh web 启动时会把带自己令牌的地址打到 stdout（`dsh web: http://127.0.0.1:3080/?token=…`），
 * 并在那层做二次鉴权。外置浏览器必须同时满足两层：我们的 Cookie + dsh 的令牌，
 * 否则页面只会显示 "dsh web authentication required; reopen the URL printed by dsh web."
 *
 * 正常路径由 Android 从已经校验过的启动 URL 里取出 dsh 令牌，直接放进 dsh 自己的
 * `token` 参数交接；
 * 这里仍保留 stdout/stderr 截获作为兼容回退（旧入口或没有携带该参数的地址）。回退必须
 * 按完整行匹配，不能看到任意 `token=` 就锁定：插件日志也可能打印带令牌的 URL，猜错一次
 * 就会把浏览器送到 dsh 的 401 页。按行缓冲还覆盖 stdout 分片写入。
 */
let finishModuleCache
let dshToken = null
const DSH_TOKEN_LINE = /^dsh web: http:\/\/127\.0\.0\.1:[1-9][0-9]{3,4}\/\?token=([A-Za-z0-9_-]{43})(?: \(LAN: [^)\r\n]*\))?$/u
// stdout 与 stderr 各自独立按行缓冲，避免 stderr 无换行碎片拼接到 stdout 的 dsh web 鉴权行前。
const createTokenCapturer = () => {
  let pendingOutput = ''
  return chunk => {
    if (dshToken !== null) {
      pendingOutput = ''
      return
    }
    const text = typeof chunk === 'string'
      ? chunk
      : Buffer.isBuffer(chunk)
        ? chunk.toString('utf8')
        : chunk instanceof Uint8Array
          ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString('utf8')
          : ''
    if (text.length === 0) return
    pendingOutput += text
    while (true) {
      const index = pendingOutput.indexOf('\n')
      if (index < 0) break
      const line = pendingOutput.slice(0, index).replace(/\r$/u, '')
      pendingOutput = pendingOutput.slice(index + 1)
      const match = DSH_TOKEN_LINE.exec(line)
      if (match) {
        dshToken = match[1]
        const finish = finishModuleCache
        finishModuleCache = undefined
        try { finish?.() } catch { /* 缓存可丢弃，不能阻止输出鉴权入口。 */ }
        pendingOutput = ''
        return
      }
    }
    // 不换行的异常输出也不能无限增长；只保留足够匹配一行启动信息的尾部。
    if (pendingOutput.length > 8192) pendingOutput = pendingOutput.slice(-8192)
  }
}
const captureStdoutToken = createTokenCapturer()
const captureStderrToken = createTokenCapturer()
const writeOriginal = process.stdout.write.bind(process.stdout)
process.stdout.write = function (chunk, encoding, callback) {
  captureStdoutToken(chunk)
  return writeOriginal(chunk, encoding, callback)
}
const writeErrorOriginal = process.stderr.write.bind(process.stderr)
process.stderr.write = function (chunk, encoding, callback) {
  captureStderrToken(chunk)
  return writeErrorOriginal(chunk, encoding, callback)
}
const BROWSER_COOKIE = 'dsh_browser_session'
const SESSION_PUBLISHER = '/opt/python/bin/python3'
const SESSION_PUBLISHER_SCRIPT = '/usr/local/lib/dsh-mobile-session-publish.py'
const SESSION_TARGET_PATTERN = /^\/root\/\.dsh\/sessions\/[^/]{1,255}\/[^/]{1,255}\/session(?:\.v[0-9]+)?\.jsonl(?:\.zstd)?$/
const SESSION_STAGE_PATTERN = /^session\.[A-Za-z0-9._-]{1,192}\.tmp$/
const ATTACHMENT_ROOT = '/root/.dsh/attachments/v1/'
const UUID_PATTERN = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const ATTACHMENT_STAGE_PATTERN = new RegExp(`^tmp/${UUID_PATTERN}$`)
const OBJECT_PATTERN = /^(objects|file-objects|request-images)\/([a-f0-9]{2})\/([a-f0-9]{64})$/
const ALIAS_PATTERN = /^files\/([a-f0-9]{2})\/([a-f0-9]{64})\/[^/]+$/
const FILE_STAGE_SUFFIX = new RegExp(`^[0-9]{1,10}\\.${UUID_PATTERN}\\.tmpdir$`)
const LINK_FALLBACK_CODES = new Set(['EACCES', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK', 'EXDEV'])
// The helper returns Linux errno values, including when tests run on another host OS.
const PUBLISH_ERRORS = { 1: 'EPERM', 2: 'ENOENT', 5: 'EIO', 13: 'EACCES', 17: 'EEXIST', 18: 'EXDEV',
  20: 'ENOTDIR', 22: 'EINVAL', 27: 'EFBIG', 28: 'ENOSPC', 30: 'EROFS', 38: 'ENOSYS', 40: 'ELOOP', 95: 'ENOTSUP' }
const token = process.env.DSH_MOBILE_AUTH_TOKEN
const browserToken = process.env.DSH_MOBILE_BROWSER_TOKEN

if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
  throw new Error('mobile Harness authentication is unavailable')
}
const expectedToken = Buffer.from(token, 'ascii')
/**
 * 外置浏览器用的本机凭据。
 *
 * 与 Basic 密码**分开**：Basic 密码是 WebView 侧的，外置浏览器只需要这一枚。两者都是
 * 每次启动重新生成、随进程消失；分成两枚只是为了不把 Basic 密码写进浏览器地址栏。
 *
 * 这里不再加"一次性/次数/分钟数"之类的限制：回环地址本身就决定了这条 URL 出了设备
 * 就作废，能利用它的只有同机应用，而门已经挡住了没有令牌的同机应用。外置浏览器被当作
 * 完整的 DSH 客户端使用，风险和桌面端打开 http://127.0.0.1 是同一量级，由用户自行
 * 判断他点开的链接与网站。
 */
const expectedBrowserToken = typeof browserToken === 'string' && TOKEN_PATTERN.test(browserToken)
  ? Buffer.from(browserToken, 'ascii')
  : null
const expected = Buffer.from(
  `Basic ${Buffer.from(`${USERNAME}:${token}`, 'ascii').toString('base64')}`,
  'ascii',
)

function canonicalPath(value) {
  return typeof value === 'string' && value.startsWith('/') && Buffer.byteLength(value) <= 4096 &&
    !/[\x00-\x1f\x7f]/u.test(value) && value.slice(1).split('/').every(part =>
      part !== '' && part !== '.' && part !== '..' && Buffer.byteLength(part) <= 255)
}

// 安全校验点：仅匹配锁定版本 DSH 的三种发布布局；任意 link 调用不改变语义。
// Python 再次校验路径，并以不跟随符号链接的目录句柄执行，不经过 Shell。
function isDshPublication(source, target) {
  if (!canonicalPath(source) || !canonicalPath(target) || source === target) return false
  if (path.dirname(source) === path.dirname(target) && SESSION_STAGE_PATTERN.test(path.basename(source)) &&
    SESSION_TARGET_PATTERN.test(target)) return true
  if (source.startsWith(ATTACHMENT_ROOT) && target.startsWith(ATTACHMENT_ROOT)) {
    const from = source.slice(ATTACHMENT_ROOT.length)
    const to = target.slice(ATTACHMENT_ROOT.length)
    const object = OBJECT_PATTERN.exec(to)
    if (ATTACHMENT_STAGE_PATTERN.test(from) && object && object[2] === object[3].slice(0, 2)) return true
    const original = OBJECT_PATTERN.exec(from)
    const alias = ALIAS_PATTERN.exec(to)
    return original?.[1] === 'file-objects' && alias !== null && original[2] === original[3].slice(0, 2) &&
      alias[1] === original[2] && alias[2] === original[3]
  }
  const staging = path.dirname(source)
  const prefix = `.${path.basename(target)}.`
  return path.dirname(staging) === path.dirname(target) && path.basename(source) === `${path.basename(target)}.tmp` &&
    path.basename(staging).startsWith(prefix) && FILE_STAGE_SUFFIX.test(path.basename(staging).slice(prefix.length))
}

// PRoot may reject hard links. Session publication retains its existing rename
// path; attachments/new files use a synced private copy followed by no-replace
// rename, preserving the source and never exposing a partially copied target.
// syncBuiltinESMExports updates DSH's named fs/promises import.
const execFile = promisify(childProcess.execFile)
const originalLink = fsp.link.bind(fsp)
fsp.link = async (source, target) => {
  try {
    return await originalLink(source, target)
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined
    if (!LINK_FALLBACK_CODES.has(code) || !isDshPublication(source, target)) throw error
    try {
      await execFile(SESSION_PUBLISHER, ['-I', SESSION_PUBLISHER_SCRIPT, source, target], {
        timeout: 60_000,
        maxBuffer: 4096,
        windowsHide: true,
      })
    } catch (publishError) {
      // Only return a controlled errno; subprocess output may contain private paths.
      const failure = new Error('mobile file publication failed')
      failure.code = publishError?.killed ? 'ETIMEDOUT' : PUBLISH_ERRORS[publishError?.code] ?? 'EIO'
      throw failure
    }
  }
}
syncBuiltinESMExports()

delete process.env.DSH_MOBILE_AUTH_TOKEN
delete process.env.DSH_MOBILE_BROWSER_TOKEN
delete process.env.NODE_OPTIONS

function isAuthorized(request) {
  const header = request.headers.authorization
  if (typeof header !== 'string' || header.length !== expected.length) return false
  const actual = Buffer.from(header, 'ascii')
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
}

function hasValidBrowserCookie(request) {
  if (expectedBrowserToken === null) return false
  const header = request.headers.cookie
  if (typeof header !== 'string') return false
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0 || part.slice(0, index).trim() !== BROWSER_COOKIE) continue
    const value = part.slice(index + 1).trim()
    if (!TOKEN_PATTERN.test(value)) continue
    const actual = Buffer.from(value, 'ascii')
    if (actual.length === expectedBrowserToken.length &&
      crypto.timingSafeEqual(actual, expectedBrowserToken)) return true
  }
  return false
}

// 外部应用唤起后先落在同站文档上，再发起 DSH 登录。这样不依赖跨站重定向链携带
// DSH 的 SameSite=Strict 会话，也不放宽其属性。脚本固定，不把地址或令牌插入 HTML。
const BROWSER_CONTINUE = '/__dsh/browser/continue'
const CONTINUE_SCRIPT = "location.replace('/' + location.search + location.hash)"
const CONTINUE_HASH = crypto.createHash('sha256').update(CONTINUE_SCRIPT).digest('base64')
function continueBrowserLogin(request, response, query) {
  if (!hasValidBrowserCookie(request) || !/^token=[A-Za-z0-9_-]{43}$/u.test(query)) {
    browserNotice(response, 403, '未收到本次浏览器会话。请允许本机网站使用 Cookie，再回到应用的“网络与浏览方式”重新打开。')
    return
  }
  const body = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DeepSeek Harness</title><script>${CONTINUE_SCRIPT}</script><noscript>请启用 JavaScript 后重新打开 Harness。</noscript>`
  response.writeHead(200, {
    'Cache-Control': 'no-store',
    'Content-Type': 'text/html; charset=utf-8',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': `default-src 'none'; script-src 'sha256-${CONTINUE_HASH}'; base-uri 'none'; frame-ancestors 'none'`,
    'Content-Length': Buffer.byteLength(body),
  })
  response.end(body)
}

/** 交接只接受回环监听端口上的指定入口，普通 DSH 登录、API 与 WebView 不经过中间页。 */
function browserHandoff(request, response) {
  if (request.method !== 'GET' || typeof request.url !== 'string') return false
  const queryStart = request.url.indexOf('?')
  if (queryStart < 0) return false
  const pathname = request.url.slice(0, queryStart)
  if (pathname !== '/' && pathname !== '/__dsh/browser' && pathname !== BROWSER_CONTINUE) return false
  const query = request.url.slice(queryStart + 1)
  const params = new URLSearchParams(query)
  // 参数名必须与 dsh 自己的 ?token= 区分开：dsh web 启动时也会打开带 ?token= 的地址，
  // 抢同一个名字会把它的正常引导当成我们的交接，令牌不匹配就 403（实测「端口打不开/令牌无效」）。
  if (pathname !== BROWSER_CONTINUE && !params.has(MOBILE_TOKEN_PARAM)) return false
  const host = `127.0.0.1:${request.socket.localPort}`
  if (request.headers.host !== host || query.length > 256) {
    browserNotice(response, 403, '浏览器入口无效，请回到应用重新打开。')
    return true
  }
  if (pathname === BROWSER_CONTINUE) {
    continueBrowserLogin(request, response, query)
    return true
  }
  const supplied = params.get(MOBILE_TOKEN_PARAM) ?? ''
  const actual = Buffer.from(supplied, 'ascii')
  const accepted = params.getAll(MOBILE_TOKEN_PARAM).length === 1 && TOKEN_PATTERN.test(supplied) &&
    expectedBrowserToken !== null && actual.length === expectedBrowserToken.length &&
    crypto.timingSafeEqual(actual, expectedBrowserToken)
  if (!accepted) {
    browserNotice(response, 403, '令牌已失效（运行环境重启过，或这个地址是上一次打开留下的）。请回到应用：设置 → 运行与网络 → 网络与浏览方式 → 用外部浏览器打开 Harness，重新获取一个地址。')
    return true
  }
  const suppliedDshTokens = params.getAll(DSH_LAUNCH_TOKEN_PARAM)
  const suppliedDshToken = suppliedDshTokens[0] ?? null
  // dsh 的令牌由 App 从已校验的启动 URL 中提取。允许缺失以兼容旧入口（再回退到 stdout
  // 截获）；一旦出现就必须恰好一次且形态正确。重复 token 会让 App 校验的值和真正交给
  // dsh 的值不一致，直接拒绝。
  if (suppliedDshTokens.length > 1 ||
    (suppliedDshToken !== null && !TOKEN_PATTERN.test(suppliedDshToken))) {
    browserNotice(response, 403, '外部浏览器交接参数无效。请回到应用里重新打开 Harness。')
    return true
  }
  const redirectDshToken = suppliedDshToken ?? dshToken
  /*
   * 没有 dsh 令牌时不能继续 302：浏览器虽然能通过我们的门，却必然落在 dsh 自己的 401 页。
   * 宁可在这里给出可重试的明确提示，也不要把用户送进一个看起来像登录失败的页面。
   */
  if (redirectDshToken === null) {
    browserNotice(response, 503, 'Harness 鉴权入口尚未就绪。请回到应用后重新打开外置浏览器。')
    return true
  }
  // 绝对地址只使用本机实际端口，不反射 Host、额外查询参数或外部跳转目标。
  const location = `http://${host}${BROWSER_CONTINUE}?token=${redirectDshToken}`
  response.writeHead(302, {
    'Cache-Control': 'no-store',
    // 两枚令牌都在原始地址里；跳转链不应把它们带进 Referer。
    'Referrer-Policy': 'no-referrer',
    Location: location,
    /*
     * 与运行周期同寿：运行环境一停，令牌换了，这枚 Cookie 自然失效。
     * Max-Age 只用来让浏览器别把它当会话 Cookie 丢掉，真正决定有效性的还是令牌本身。
     */
    'Set-Cookie': `${BROWSER_COOKIE}=${browserToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`,
    'Content-Length': '0',
  })
  response.end()
  return true
}

/** 浏览器带了一枚失效的 Cookie：给一段可读提示，不去弹没人能填的 Basic 框。 */
function browserNotice(response, status, message) {
  const body = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DeepSeek Harness</title><p style="font:16px/1.6 system-ui,sans-serif;padding:24px;max-width:32em">${message}</p>`
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'text/html; charset=utf-8',
    'Referrer-Policy': 'no-referrer',
    'Content-Length': Buffer.byteLength(body),
  })
  response.end(body)
}

/** 请求里是否带着浏览器会话 Cookie（不管它是否仍然有效）。 */
function hasBrowserCookie(request) {
  const header = request.headers.cookie
  if (typeof header !== 'string') return false
  return header.split(';').some(part => part.slice(0, part.indexOf('=')).trim() === BROWSER_COOKIE)
}

// DeepSeek account login completes in the Harness server itself.  The external
// browser cannot know the per-launch Basic Auth token, so only the provider's
// exact GET callback is allowed through this app-level gate.  The Harness
// provider still validates state, code, method, and replay protection.
function isOAuthCallback(request) {
  return request.method === 'GET' && typeof request.url === 'string' &&
    request.url.split('?', 1)[0] === '/oauth/callback'
}

// Android WebView 的 WS 握手 401 不触发 onReceivedHttpAuthRequest，Basic 挑战
// 对 WebSocket 无效；因此 upgrade 额外接受 HttpOnly Cookie 承载的同一 token
//（由 HarnessActivity 在加载前注入，JS 不可读）。遍历全部同名 cookie，任一
// 匹配即通过，防止 JS 伪造同名 cookie 挤占真 token 造成拒绝服务。
function hasValidCookieToken(request) {
  const header = request.headers.cookie
  if (typeof header !== 'string') return false
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const name = part.slice(0, index).trim()
    // 两枚 Cookie 各认各自的令牌：WebView 用 Basic 同款那一枚，外置浏览器用浏览器专用那一枚。
    const expectedValue = name === TOKEN_COOKIE
      ? expectedToken
      : name === BROWSER_COOKIE ? expectedBrowserToken : null
    if (expectedValue === null) continue
    const value = part.slice(index + 1).trim()
    if (!TOKEN_PATTERN.test(value)) continue
    const actual = Buffer.from(value, 'ascii')
    if (actual.length === expectedValue.length && crypto.timingSafeEqual(actual, expectedValue)) return true
  }
  return false
}

function rejectRequest(response) {
  response.writeHead(401, {
    'Cache-Control': 'no-store',
    'Content-Length': '0',
    'WWW-Authenticate': `Basic realm="${REALM}", charset="UTF-8"`,
  })
  response.end()
}

function rejectUpgrade(socket) {
  socket.end(
    `HTTP/1.1 401 Unauthorized\r\n` +
    `Connection: close\r\n` +
    `Content-Length: 0\r\n` +
    `WWW-Authenticate: Basic realm="${REALM}"\r\n\r\n`,
  )
}

// Enforce authentication before any Harness route or WebSocket listener runs.
// HTTP 请求仅接受 Basic 凭据；WS upgrade 额外接受 Cookie token（WebView 场景）。
const originalEmit = http.Server.prototype.emit
http.Server.prototype.emit = function authenticatedEmit(event, ...args) {
  const request = args[0]
  if (event === 'request' && browserHandoff(request, args[1])) return true
  if (event === 'request' && !isAuthorized(request) && !hasValidBrowserCookie(request) && !isOAuthCallback(request)) {
    // 带着浏览器 Cookie 却不是当前这枚（运行环境重启过）：给可读提示，而不是 Basic 弹窗。
    if (typeof request.headers.authorization !== 'string' && hasBrowserCookie(request)) {
      browserNotice(args[1], 403, '这次浏览器会话已经失效（运行环境重启过）。请回到应用里重新打开。')
      return true
    }
    rejectRequest(args[1])
    return true
  }
  if (event === 'upgrade' && !isAuthorized(request) && !hasValidCookieToken(request)) {
    rejectUpgrade(args[1])
    return true
  }
  return Reflect.apply(originalEmit, this, [event, ...args])
}

/**
 * 仅在宿主批准的本机服务启动期间复用解析结果，绝不缓存源码或导出对象。
 * 位于 dsh 后装的钩子下游：上游拒绝、改写和权限判断仍照常执行。首个服务就绪信号后卸载。
 */
function startResolutionCache(mode, secret) {
  const Module = require('node:module')
  const { registerHooks, isBuiltin } = Module
  if (typeof registerHooks !== 'function' || !require('node:worker_threads').isMainThread ||
      process.argv[1] !== '/opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js' || !process.argv.includes('web')) return
  const fs = require('node:fs')
  const { fileURLToPath } = require('node:url')
  const name = '/usr/local/lib/.dsh-module-cache-v1'
  const prefix = 'file:///opt/dsh/node_modules/'
  const rootDir = fileURLToPath(prefix)
  const limit = 2 * 1024 * 1024
  const maxEntries = 8192
  const digest = /^[a-f0-9]{64}$/u
  const isSafeRel = rel => rel.length > 0 && rel.length < 1024 &&
    /^[a-zA-Z0-9_@+./\\-]+$/u.test(rel) && !/(?:^|[/\\])\.{1,2}(?:[/\\]|$)/u.test(rel)
  const moduleFile = url => typeof url === 'string' && url.length < 1024 && url.startsWith(prefix) &&
    /^[a-zA-Z0-9_@+./-]+\.m?js$/u.test(url.slice(prefix.length)) &&
    !/\/(?:\.{0,2})\//u.test(url.slice(prefix.length - 1))
  const moduleNodePath = value => typeof value === 'string' && value.startsWith(rootDir) &&
    isSafeRel(value.slice(rootDir.length))
  const cjsFile = value => moduleNodePath(value) && /\.(?:c|m)?js$/u.test(value)
  const isPkgJson = value => moduleNodePath(value) && (value.endsWith('/package.json') || value.endsWith('\\package.json'))
  const validSource = source => typeof source === 'string' && source.length <= 256 &&
    /^(?:\.\/|(?:\.\.\/){1,8}|@[a-zA-Z0-9_-]+\/)?[a-zA-Z0-9_][a-zA-Z0-9._-]*(?:\/[a-zA-Z0-9_][a-zA-Z0-9._-]*)*$/u.test(source) && !isBuiltin(source)
  // ESM、CJS 与 /opt/dsh/node_modules 下的只读 realpath 均受同一宿主目录指纹与单次令牌保护；
  // JSON 与原生 .node 扩展始终交回 Node。
  const table = new Map()
  const cjsTable = new Map()
  const realpathTable = new Map()
  function restore() {
    if (!digest.test(mode)) return false
    let fd
    try {
      fd = fs.openSync(name, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
      const stat = fs.fstatSync(fd)
      if (!stat.isFile() || stat.size <= 65 || stat.size > limit || stat.nlink !== 1) return false
      const bytes = Buffer.alloc(stat.size)
      if (fs.readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length ||
          crypto.createHash('sha256').update(bytes).digest('hex') !== mode) return false
      const parsed = JSON.parse(bytes.toString('utf8', 65))
      if (!Array.isArray(parsed) || (parsed.length !== 2 && parsed.length !== 4)) return false
      const [version, entries, cjsEntries = [], rpEntries = []] = parsed
      if (version !== process.versions.node || !Array.isArray(entries) || entries.length > maxEntries ||
          !Array.isArray(cjsEntries) || cjsEntries.length > maxEntries ||
          !Array.isArray(rpEntries) || rpEntries.length > maxEntries) return false
      for (const [key, url, format] of entries) {
        if (typeof key !== 'string' || key.length > 1500 || !moduleFile(url) || format !== 'module') return false
        table.set(key, { url, format, shortCircuit: true })
      }
      for (const [key, resolved] of cjsEntries) {
        if (typeof key !== 'string' || key.length > 1500 || !cjsFile(resolved)) return false
        cjsTable.set(key, resolved)
      }
      for (const [src, resolved] of rpEntries) {
        if (!moduleNodePath(src) || !moduleNodePath(resolved)) return false
        realpathTable.set(src, resolved)
      }
      return table.size !== 0 || cjsTable.size !== 0
    } catch { return false } finally { if (fd !== undefined) fs.closeSync(fd) }
  }
  const replay = restore()
  if (!replay) {
    table.clear()
    cjsTable.clear()
    realpathTable.clear()
  }
  let size = 0
  const hook = registerHooks({
    resolve(source, context, nextResolve) {
      const parent = context.parentURL
      if (!moduleFile(parent) || !validSource(source) ||
          (context.importAttributes && Object.keys(context.importAttributes).length !== 0)) return nextResolve(source, context)
      // 严格区分导入方式、条件、调用方真实 URL 及相对路径，不重定向同名的嵌套依赖。
      const conditions = Array.from(context.conditions)
      if (conditions.length > 8 || !conditions.includes('import') ||
          conditions.some(c => !['node', 'import', 'node-addons', 'module-sync'].includes(c))) {
        return nextResolve(source, context)
      }
      const key = `${parent}\n${source}\n${conditions.join(',')}`
      if (replay) return table.get(key) || nextResolve(source, context)
      const result = nextResolve(source, context)
      if (table.size < maxEntries && size < limit && !table.has(key) && moduleFile(result.url) &&
          result.format === 'module' && !result.importAttributes) {
        size += key.length + result.url.length + 32
        table.set(key, [key, result.url, result.format])
      }
      return result
    },
  })
  let active = true
  const origResolveFilename = Module._resolveFilename
  const hostPath = require('node:path')
  const defaultPathsMemo = new Map()
  const hasCustomParentPaths = parent => {
    if (!Array.isArray(parent.paths)) return false
    const dir = hostPath.dirname(parent.filename)
    let expected = defaultPathsMemo.get(dir)
    if (expected === undefined) {
      expected = Module._nodeModulePaths(dir)
      if (defaultPathsMemo.size < 4096) defaultPathsMemo.set(dir, expected)
    }
    if (parent.paths.length !== expected.length) return true
    for (let i = 0; i < expected.length; i += 1) {
      if (parent.paths[i] !== expected[i]) return true
    }
    return false
  }
  const cjsConditionsKey = options => {
    if (options === undefined || options === null) return ''
    if (typeof options !== 'object') return null
    for (const k of Object.keys(options)) {
      if (k !== 'conditions') return null
    }
    const conds = options.conditions
    if (conds === undefined) return ''
    if (typeof conds[Symbol.iterator] !== 'function') return null
    const list = []
    for (const c of conds) {
      if (typeof c !== 'string' || c.length > 32 || !/^[a-zA-Z0-9._-]+$/u.test(c) || list.length >= 12) return null
      list.push(c)
    }
    list.sort()
    return list.join(',')
  }
  function cachedResolveFilename(request, parent, isMain, options) {
    // 区分 options.conditions，并在含 paths/其他选项或 dsh-app-boot 自定义 parent.paths 时旁路缓存。
    const condKey = cjsConditionsKey(options)
    if (!active || isMain || condKey === null ||
        !parent || typeof parent.filename !== 'string' || !cjsFile(parent.filename) || !validSource(request) ||
        hasCustomParentPaths(parent)) {
      return origResolveFilename.call(this, request, parent, isMain, options)
    }
    const key = `${parent.filename}\n${request}\n${condKey}`
    if (replay) {
      const hit = cjsTable.get(key)
      if (hit !== undefined) return hit
      return origResolveFilename.call(this, request, parent, isMain, options)
    }
    const resolved = origResolveFilename.call(this, request, parent, isMain, options)
    if (cjsTable.size < maxEntries && size < limit && !cjsTable.has(key) && cjsFile(resolved)) {
      size += key.length + resolved.length + 16
      cjsTable.set(key, [key, resolved])
    }
    return resolved
  }
  Module._resolveFilename = cachedResolveFilename
  const origRealpathSync = fs.realpathSync
  const origRealpathNative = origRealpathSync.native
  const origExistsSync = fs.existsSync
  const origReadFileSync = fs.readFileSync
  const existsMemo = new Map()
  const pkgReadMemo = new Map()
  const isUtf8Opts = options => options === undefined || options === 'utf8' || options === 'utf-8'
  const wrapRealpath = fn => function cachedRealpath(p, options) {
    if (!active || !isUtf8Opts(options) || !moduleNodePath(p)) return fn(p, options)
    const hit = realpathTable.get(p)
    if (hit !== undefined) return replay ? hit : hit[1]
    const resolved = fn(p, options)
    if (!replay && realpathTable.size < maxEntries && size < limit && moduleNodePath(resolved)) {
      size += p.length + resolved.length + 16
      realpathTable.set(p, [p, resolved])
    }
    return resolved
  }
  const wrappedRealpath = wrapRealpath(origRealpathSync)
  wrappedRealpath.native = wrapRealpath(origRealpathNative)
  function cachedExistsSync(p) {
    if (!active || !moduleNodePath(p)) return origExistsSync(p)
    const hit = existsMemo.get(p)
    if (hit !== undefined) return hit
    const result = origExistsSync(p)
    if (existsMemo.size < 16384) existsMemo.set(p, result)
    return result
  }
  function cachedReadFileSync(p, options) {
    if (!active) return origReadFileSync(p, options)
    const utf8Only = options === 'utf8' || options === 'utf-8' ||
      (options !== null && typeof options === 'object' && !Array.isArray(options) &&
        (options.encoding === 'utf8' || options.encoding === 'utf-8') && options.flag === undefined)
    if (!utf8Only || !isPkgJson(p)) return origReadFileSync(p, options)
    const hit = pkgReadMemo.get(p)
    if (hit !== undefined) return hit
    const content = origReadFileSync(p, options)
    if (typeof content === 'string' && content.length <= 65536 && pkgReadMemo.size < 4096) {
      pkgReadMemo.set(p, content)
    }
    return content
  }
  fs.realpathSync = wrappedRealpath
  fs.existsSync = cachedExistsSync
  fs.readFileSync = cachedReadFileSync
  syncBuiltinESMExports()
  return () => {
    active = false
    hook.deregister()
    // 若 dsh-app-boot 在本预载之后叠挂了外层 _resolveFilename，不得覆盖外层钩子；
    // 本层已由 active=false 旁路直通 origResolveFilename。
    if (Module._resolveFilename === cachedResolveFilename) Module._resolveFilename = origResolveFilename
    if (fs.realpathSync === wrappedRealpath) fs.realpathSync = origRealpathSync
    if (fs.existsSync === cachedExistsSync) fs.existsSync = origExistsSync
    if (fs.readFileSync === cachedReadFileSync) fs.readFileSync = origReadFileSync
    syncBuiltinESMExports()
    existsMemo.clear()
    pkgReadMemo.clear()
    defaultPathsMemo.clear()
    if (replay || (table.size === 0 && cjsTable.size === 0)) {
      table.clear()
      cjsTable.clear()
      realpathTable.clear()
      return
    }
    const payload = JSON.stringify([
      process.versions.node,
      [...table.values()],
      [...cjsTable.values()],
      [...realpathTable.values()],
    ])
    table.clear()
    cjsTable.clear()
    realpathTable.clear()
    if (Buffer.byteLength(payload) + 65 > limit) return
    // 用每次启动独有的凭据证明来源；宿主仅在鉴权和稳定性检查通过后才认可摘要。
    const mac = crypto.createHmac('sha256', secret).update('dsh-module-cache-v1\0').update(payload).digest('hex')
    const tmp = `${name}.${crypto.randomBytes(12).toString('hex')}`
    const fd = fs.openSync(tmp, 'wx', 0o600)
    try {
      try { fs.writeFileSync(fd, `${mac}\n${payload}`); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
      fs.renameSync(tmp, name)
    } finally { try { fs.unlinkSync(tmp) } catch { /* 原子改名成功后临时文件已不存在。 */ } }
  }
}

const cacheMode = process.env.DSH_MOBILE_RESOLUTION
delete process.env.DSH_MOBILE_RESOLUTION
if (cacheMode === 'record' || /^[a-f0-9]{64}$/u.test(cacheMode || '')) {
  try {
    finishModuleCache = startResolutionCache(cacheMode, token)
    // 兜底卸载：即使启动日志异常导致未捕获鉴权行，也不让启动期 fs/Module 钩子无限期驻留。
    setTimeout(() => {
      const finish = finishModuleCache
      finishModuleCache = undefined
      try { finish?.() } catch { /* 兜底收口不得影响主进程。 */ }
    }, 120_000).unref()
  } catch { /* 旧版运行时保持原解析路径。 */ }
}
