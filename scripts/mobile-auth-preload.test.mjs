import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const TOKEN = 'A'.repeat(43)
const BROWSER_TOKEN = 'B'.repeat(43)
const DSH_TOKEN = 'D'.repeat(43)
const NATIVE_DSH_TOKEN = 'E'.repeat(43)
const USERNAME = 'dsh-mobile'
const PRELOAD = fileURLToPath(new URL('./mobile-auth-preload.cjs', import.meta.url))
const CHILD_SOURCE = `
  if (process.env.DSH_MOBILE_AUTH_TOKEN !== undefined || process.env.DSH_MOBILE_BROWSER_TOKEN !== undefined ||
    process.env.NODE_OPTIONS !== undefined) {
    throw new Error('one-time authentication environment was not cleared')
  }
  const http = require('node:http')
  const server = http.createServer((_request, response) => {
    response.end(_request.url === '/' ? 'authorized' : _request.url)
  })
  server.on('upgrade', (_request, socket) => {
    socket.end('HTTP/1.1 101 Switching Protocols\\r\\nConnection: Upgrade\\r\\nUpgrade: websocket\\r\\n\\r\\n')
  })
  server.listen(0, '127.0.0.1', () => {
    const port = String(server.address().port)
    process.stdout.write(port + '\\n')
    // 干扰行：插件日志里的 token= 不能成为外置浏览器的 dsh 令牌。
    process.stderr.write('plugin debug token=' + 'C'.repeat(43) + '\\n')
    // 模拟 stdout 分片：任何单个 chunk 都不包含完整的启动令牌。
    const line = 'dsh web: http://127.0.0.1:' + port + '/?token=${DSH_TOKEN}'
    const split = line.indexOf('token=') + 'token='.length + 10
    process.stdout.write(line.slice(0, split))
    process.stdout.write(line.slice(split) + '\\n')
  })
  process.on('SIGTERM', () => server.close(() => process.exit(0)))
`

function authorizationHeader() {
  return `Basic ${Buffer.from(`${USERNAME}:${TOKEN}`, 'ascii').toString('base64')}`
}

function request(port, authorization, requestPath = '/', method = 'GET', cookie) {
  return new Promise((resolve, reject) => {
    const headers = authorization === undefined ? {} : { Authorization: authorization }
    if (cookie !== undefined) headers.Cookie = cookie
    const outgoing = http.request({ host: '127.0.0.1', port, path: requestPath, headers, method }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('end', () => resolve({
        body: Buffer.concat(chunks).toString('utf8'),
        headers: response.headers,
        status: response.statusCode,
      }))
    })
    outgoing.on('error', reject)
    outgoing.end()
  })
}

function upgrade(port, options = {}) {
  const { authorization, cookie, requestPath = '/events' } = options
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port })
    let response = ''
    socket.setEncoding('ascii')
    socket.on('connect', () => {
      const lines = []
      if (authorization !== undefined) lines.push(`Authorization: ${authorization}`)
      if (cookie !== undefined) lines.push(`Cookie: ${cookie}`)
      socket.write(
        `GET ${requestPath} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n` +
        `Connection: Upgrade\r\nUpgrade: websocket\r\n${lines.join('\r\n')}\r\n\r\n`,
      )
    })
    socket.on('data', chunk => { response += chunk })
    socket.on('end', () => resolve(response))
    socket.on('error', reject)
  })
}

describe('mobile Harness authentication preload', () => {
  let child
  let port

  before(async () => {
    child = spawn(process.execPath, ['-e', CHILD_SOURCE], {
      env: {
        ...process.env,
        DSH_MOBILE_AUTH_TOKEN: TOKEN,
        DSH_MOBILE_BROWSER_TOKEN: BROWSER_TOKEN,
        NODE_OPTIONS: `--require=${PRELOAD}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const line = await new Promise((resolve, reject) => {
      let output = ''
      child.stdout.setEncoding('ascii')
      child.stdout.on('data', chunk => {
        output += chunk
        if (output.includes('\n')) resolve(output.slice(0, output.indexOf('\n')))
      })
      child.once('error', reject)
      child.once('exit', code => reject(new Error(`authentication fixture exited with ${code}`)))
    })
    port = Number(line)
    assert.ok(Number.isInteger(port) && port > 0)
  })

  after(async () => {
    if (child === undefined || child.exitCode !== null) return
    child.kill('SIGTERM')
    await new Promise(resolve => child.once('exit', resolve))
  })

  it('challenges unauthenticated HTTP and accepts the exact credential', async () => {
    const denied = await request(port)
    assert.equal(denied.status, 401)
    assert.equal(denied.body, '')
    assert.equal(
      denied.headers['www-authenticate'],
      'Basic realm="DeepSeek Harness Mobile", charset="UTF-8"',
    )

    const accepted = await request(port, authorizationHeader())
    assert.equal(accepted.status, 200)
    assert.equal(accepted.body, 'authorized')
  })

  it('lets the exact OAuth callback reach Harness without app Basic Auth', async () => {
    const callback = await request(port, undefined, '/oauth/callback?code=oauth-code&state=oauth-state')
    assert.equal(callback.status, 200)
    assert.equal(callback.body, '/oauth/callback?code=oauth-code&state=oauth-state')

    for (const path of [
      '/oauth/callback/',
      '/oauth/callbacks?code=oauth-code',
      '/oauth/callback/extra',
      '/other/../oauth/callback',
      '/oauth/./callback',
      '/oauth\\callback',
      '/oauth/%63allback',
      '/oauth%2fcallback',
      '//attacker.invalid/oauth/callback?code=oauth-code&state=oauth-state',
      'http://attacker.invalid/oauth/callback?code=oauth-code&state=oauth-state',
    ]) {
      const lookalike = await request(port, undefined, path)
      assert.equal(lookalike.status, 401, path)
    }
  })

  it('does not exempt non-GET callbacks or WebSocket upgrades', async () => {
    for (const method of ['HEAD', 'POST', 'OPTIONS', 'PUT', 'DELETE']) {
      const callback = await request(port, undefined, '/oauth/callback?code=oauth-code&state=oauth-state', method)
      assert.equal(callback.status, 401, method)
    }
    assert.match(
      await upgrade(port, { requestPath: '/oauth/callback?code=oauth-code&state=oauth-state' }),
      /^HTTP\/1\.1 401 Unauthorized/,
    )
  })

  it('guards WebSocket upgrades with the same credential', async () => {
    assert.match(await upgrade(port), /^HTTP\/1\.1 401 Unauthorized/)
    assert.match(await upgrade(port, { authorization: authorizationHeader() }), /^HTTP\/1\.1 101 Switching Protocols/)
  })

  it('accepts the token cookie on upgrades but keeps HTTP Basic-only', async () => {
    // 正确 Cookie：upgrade 放行（WebView 场景）；HTTP 请求不认 Cookie，仍 401
    assert.match(
      await upgrade(port, { cookie: `dsh_mobile_token=${TOKEN}` }),
      /^HTTP\/1\.1 101 Switching Protocols/,
    )
    const httpWithCookie = await new Promise((resolve, reject) => {
      const outgoing = http.get(
        { host: '127.0.0.1', port, path: '/', headers: { Cookie: `dsh_mobile_token=${TOKEN}` } },
        response => { response.resume(); resolve(response.statusCode) },
      )
      outgoing.on('error', reject)
    })
    assert.equal(httpWithCookie, 401)

    // 错误 Cookie 一律拒绝，即使真 token 同时出现在其他同名 cookie 之后
    assert.match(
      await upgrade(port, { cookie: `dsh_mobile_token=${'B'.repeat(43)}` }),
      /^HTTP\/1\.1 401 Unauthorized/,
    )
    assert.match(
      await upgrade(port, { cookie: `dsh_mobile_token=${'B'.repeat(43)}; dsh_mobile_token=${TOKEN}` }),
      /^HTTP\/1\.1 101 Switching Protocols/,
    )
    // 非法格式（长度不符/含不允许字符）拒绝而非崩溃
    assert.match(
      await upgrade(port, { cookie: 'dsh_mobile_token=short' }),
      /^HTTP\/1\.1 401 Unauthorized/,
    )
  })

  it('hands dsh its launch token, then turns the query token into a browser cookie', async () => {
    const handoff = await request(port, undefined, `/?dshMobileToken=${BROWSER_TOKEN}`)
    assert.equal(handoff.status, 302)
    // 绝对地址：部分浏览器不认相对 Location（实测「地址栏跳了、页面不加载」）。
    assert.equal(handoff.headers.location, `http://127.0.0.1:${port}/__dsh/browser/continue?token=${DSH_TOKEN}`)
    // 应用交接参数必须删除，且不能经 Referer 外泄。
    assert.doesNotMatch(handoff.headers.location, /dshMobileToken/u)
    assert.equal(handoff.headers['referrer-policy'], 'no-referrer')
    // 只种浏览器专用那一枚，而且不带分钟数：有效性由令牌本身（每次启动重生成）决定。
    assert.deepEqual(handoff.headers['set-cookie'], [
      `dsh_browser_session=${BROWSER_TOKEN}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`,
    ])
    // Cookie 拿到后 HTTP 与 WS 都放行，能力与 WebView 内一致。
    assert.equal((await request(port, undefined, '/', 'GET', `dsh_browser_session=${BROWSER_TOKEN}`)).status, 200)
    assert.match(
      await upgrade(port, { cookie: `dsh_browser_session=${BROWSER_TOKEN}` }),
      /^HTTP\/1\.1 101 Switching Protocols/,
    )
    // Basic 密码不能拿来交接：两者是两枚不同的令牌。
    assert.equal((await request(port, undefined, `/?dshMobileToken=${TOKEN}`)).status, 403)
    // 交接只认根路径，避免误吃 dsh 自己的 token 查询参数。
    assert.equal((await request(port, undefined, `/api?dshMobileToken=${BROWSER_TOKEN}`)).status, 401)
  })

  it('uses the app-provided dsh launch token instead of guessing from stdout', async () => {
    const handoff = await request(
      port,
      undefined,
      `/?dshMobileToken=${BROWSER_TOKEN}&token=${NATIVE_DSH_TOKEN}`,
    )
    assert.equal(handoff.status, 302)
    assert.equal(handoff.headers.location, `http://127.0.0.1:${port}/__dsh/browser/continue?token=${NATIVE_DSH_TOKEN}`)
    assert.doesNotMatch(handoff.headers.location, /dshMobileToken/u)
    assert.equal((handoff.headers.location.match(/[?&]token=/gu) ?? []).length, 1)
  })

  it('同站中间页保留会话片段，拒绝无凭据、重复参数和任意跳转', async () => {
    const first = await request(port, undefined, `/?dshMobileToken=${BROWSER_TOKEN}&token=${NATIVE_DSH_TOKEN}&next=bad`)
    const next = new URL(first.headers.location)
    const path = next.pathname + next.search
    const cookie = first.headers['set-cookie'][0].split(';')[0]
    assert.equal((await request(port, undefined, `/?dshMobileToken=${BROWSER_TOKEN}&dshMobileToken=${BROWSER_TOKEN}`)).status, 403)
    const denied = await request(port, undefined, path)
    assert.equal(denied.status, 403)
    assert.match(denied.body, /Cookie/u)
    assert.equal(denied.headers['www-authenticate'], undefined)
    assert.equal((await request(port, undefined, path, 'GET', `dsh_browser_session=${TOKEN}`)).status, 403)
    assert.equal((await request(port, undefined, path + '&next=bad', 'GET', cookie)).status, 403)
    const page = await request(port, undefined, path, 'GET', cookie)
    assert.equal(page.status, 200)
    assert.equal(page.headers['referrer-policy'], 'no-referrer')
    assert.equal(page.headers['cache-control'], 'no-store')
    for (const secret of [BROWSER_TOKEN, NATIVE_DSH_TOKEN]) assert.ok(!page.body.includes(secret))
    const script = /<script>([^<]+)<\/script>/u.exec(page.body)[1]
    const hash = createHash('sha256').update(script).digest('base64')
    assert.ok(page.headers['content-security-policy'].includes(`'sha256-${hash}'`))
    let target
    const hashPart = '#dshMobileSession=session-test'
    runInNewContext(script, { location: { search: next.search, hash: hashPart, replace: url => { target = url } } })
    assert.equal(target, `/?token=${NATIVE_DSH_TOKEN}${hashPart}`)
  })

  it('rejects malformed or duplicate dsh handoff tokens with an actionable page', async () => {
    for (const suffix of [
      'token=short',
      `token=${NATIVE_DSH_TOKEN}&token=${NATIVE_DSH_TOKEN}`,
    ]) {
      const invalid = await request(port, undefined, `/?dshMobileToken=${BROWSER_TOKEN}&${suffix}`)
      assert.equal(invalid.status, 403, suffix)
      assert.equal(invalid.headers.location, undefined, suffix)
      assert.match(invalid.body, /交接参数无效/u)
      assert.equal(invalid.headers['www-authenticate'], undefined, suffix)
    }
  })

  it('does not redirect to the dsh auth page when no launch token is available', async () => {
    const source = `
      const http = require('node:http')
      const server = http.createServer((_request, response) => response.end('unexpected'))
      server.listen(0, '127.0.0.1', () => process.stdout.write(String(server.address().port) + '\\n'))
      process.on('SIGTERM', () => server.close(() => process.exit(0)))
    `
    const fallback = spawn(process.execPath, ['-e', source], {
      env: {
        ...process.env,
        DSH_MOBILE_AUTH_TOKEN: TOKEN,
        DSH_MOBILE_BROWSER_TOKEN: BROWSER_TOKEN,
        NODE_OPTIONS: `--require=${PRELOAD}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    try {
      const line = await new Promise((resolve, reject) => {
        let output = ''
        fallback.stdout.setEncoding('ascii')
        fallback.stdout.on('data', chunk => {
          output += chunk
          if (output.includes('\n')) resolve(output.slice(0, output.indexOf('\n')))
        })
        fallback.once('error', reject)
        fallback.once('exit', code => reject(new Error(`no-token fixture exited with ${code}`)))
      })
      const unavailable = await request(Number(line), undefined, `/?dshMobileToken=${BROWSER_TOKEN}`)
      assert.equal(unavailable.status, 503)
      assert.equal(unavailable.headers.location, undefined)
      assert.equal(unavailable.headers['www-authenticate'], undefined)
      assert.match(unavailable.body, /鉴权入口尚未就绪/u)
      assert.match(unavailable.body, /重新打开/u)
    } finally {
      if (fallback.exitCode === null) {
        fallback.kill('SIGTERM')
        await new Promise(resolve => fallback.once('exit', resolve))
      }
    }
  })

  it('tells a stale browser session to reopen instead of prompting for Basic', async () => {
    const stale = await request(port, undefined, '/', 'GET', `dsh_browser_session=${'C'.repeat(43)}`)
    assert.equal(stale.status, 403)
    assert.match(stale.body, /请回到应用里重新打开/u)
    assert.equal(stale.headers['www-authenticate'], undefined)
  })
})

describe('mobile DSH publication fallback', () => {
  let fixtureDirectory
  let failurePreload
  const uuid = '01234567-89ab-4cde-8f01-23456789abcd'
  const digest = 'ab'.repeat(32)
  const attachments = '/root/.dsh/attachments/v1'
  const session = {
    source: '/root/.dsh/sessions/project/session/session.v3.jsonl.zstd.0123456789ab.tmp',
    target: '/root/.dsh/sessions/project/session/session.v3.jsonl.zstd',
  }
  const workspace = name => ({
    source: `/root/project/.${name}.123.${uuid}.tmpdir/${name}.tmp`, target: `/root/project/${name}`,
  })

  before(async () => {
    fixtureDirectory = await mkdtemp(join(tmpdir(), 'dsh-mobile-link-'))
    failurePreload = join(fixtureDirectory, 'force-link-failure.cjs')
    await writeFile(failurePreload, `
      'use strict'
      const fixture = JSON.parse(process.env.DSH_MOBILE_LINK_TEST)
      global.publisherCalls = 0
      const fsp = require('node:fs/promises')
      fsp.link = async () => {
        if (fixture.linkCode === null) return
        const error = new Error('forced Android PRoot hard-link failure')
        error.code = fixture.linkCode
        throw error
      }
      require('node:child_process').execFile = (file, args, options, callback) => {
        global.publisherCalls++
        const valid = file === '/opt/python/bin/python3' &&
          args[0] === '-I' && args[1] === '/usr/local/lib/dsh-mobile-session-publish.py' &&
          args[2] === fixture.source && args[3] === fixture.target && args.length === 4 &&
          options.timeout === 60000 && options.maxBuffer === 4096 && options.windowsHide === true
        if (!valid) {
          const error = new Error('invalid publisher invocation')
          error.code = 5
          callback(error, '', '')
          return
        }
        if (fixture.helperCode || fixture.timeout) {
          const error = new Error('private subprocess output must not escape')
          error.code = fixture.helperCode
          error.killed = fixture.timeout
          callback(error, '', '')
        } else {
          callback(null, '', '')
        }
      }
    `, { mode: 0o600 })
  })

  after(async () => {
    if (fixtureDirectory !== undefined) await rm(fixtureDirectory, { recursive: true, force: true })
  })

  async function runFallback(fixture = {}) {
    const input = { ...session, linkCode: 'EACCES', ...fixture }
    const childSource = `
      (async () => {
        const { link } = await import('node:fs/promises')
        const fixture = JSON.parse(process.env.DSH_MOBILE_LINK_TEST)
        let result = 'published'
        try {
          await link(fixture.source, fixture.target)
        } catch (error) {
          if (error.message.includes('private subprocess')) throw error
          result = error.code
        }
        process.stdout.write(JSON.stringify({ result, calls: global.publisherCalls }))
      })().catch(() => process.exit(2))
    `
    const child = spawn(process.execPath, ['-e', childSource], {
      env: {
        ...process.env,
        DSH_MOBILE_AUTH_TOKEN: TOKEN,
        DSH_MOBILE_LINK_TEST: JSON.stringify(input),
        NODE_OPTIONS: `--require=${failurePreload} --require=${PRELOAD}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const stdout = []
    const stderr = []
    child.stdout.on('data', chunk => stdout.push(chunk))
    child.stderr.on('data', chunk => stderr.push(chunk))
    const exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', resolve)
    })
    assert.equal(exitCode, 0, Buffer.concat(stderr).toString('utf8'))
    return JSON.parse(Buffer.concat(stdout).toString('utf8'))
  }

  it('uses the bounded no-replace publisher after a PRoot permission failure', async () => {
    assert.deepEqual(await runFallback(), { result: 'published', calls: 1 })
  })

  it('preserves EEXIST when another writer published first', async () => {
    assert.deepEqual(await runFallback({ helperCode: 17 }), { result: 'EEXIST', calls: 1 })
  })

  for (const bucket of ['objects', 'file-objects', 'request-images']) {
    it(`publishes staged attachment ${bucket} through the ESM link import`, async () => {
      assert.deepEqual(await runFallback({ source: `${attachments}/tmp/${uuid}`, target: `${attachments}/${bucket}/ab/${digest}` }),
        { result: 'published', calls: 1 })
    })
  }
  it('publishes immutable file aliases with names passed as literal arguments', async () => {
    assert.deepEqual(await runFallback({ source: `${attachments}/file-objects/ab/${digest}`,
      target: `${attachments}/files/ab/${digest}/报告 $() ' name.txt` }), { result: 'published', calls: 1 })
  })
  it('publishes new workspace files, including Unicode and shell metacharacters', async () => {
    assert.deepEqual(await runFallback(workspace("报告 $() ' name.txt")), { result: 'published', calls: 1 })
  })
  for (const linkCode of ['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK', 'EXDEV']) {
    it(`allows the bounded fallback for ${linkCode}`, async () => {
      assert.deepEqual(await runFallback({ ...workspace('new.txt'), linkCode }), { result: 'published', calls: 1 })
    })
  }
  for (const linkCode of [null, 'EEXIST', 'ENOENT', 'ENOSPC', 'EIO', 'EROFS']) {
    it(`does not invoke a fallback after ${linkCode ?? 'successful link'}`, async () => {
      assert.deepEqual(await runFallback({ linkCode }), { result: linkCode ?? 'published', calls: 0 })
    })
  }
  for (const [helperCode, result] of [[28, 'ENOSPC'], [38, 'ENOSYS'], [40, 'ELOOP'], [13, 'EACCES'], [999, 'EIO']]) {
    it(`returns controlled ${result} without leaking helper output`, async () => {
      assert.deepEqual(await runFallback({ helperCode }), { result, calls: 1 })
    })
  }
  it('reports helper timeout without a second lossy fallback', async () => {
    assert.deepEqual(await runFallback({ timeout: true }), { result: 'ETIMEDOUT', calls: 1 })
  })
  const invalid = [
    { source: '/root/a', target: '/root/b' },
    { ...workspace('new.txt'), target: '/root/elsewhere/new.txt' },
    { ...workspace('new.txt'), source: workspace('new.txt').source.replace('.123.', '.bad.') },
    { source: `${attachments}/tmp/${uuid}`, target: `${attachments}/objects/cd/${digest}` },
    { source: `${attachments}/file-objects/ab/${digest}`, target: `${attachments}/files/cd/${'cd'.repeat(32)}/a` },
    { ...session, source: session.source.replace('/project/', '/../') },
    { ...session, target: `${session.target}\n` },
    { ...session, source: session.source.replace('/project/', '//project/') },
    { ...workspace('a'.repeat(256)) },
    { ...workspace('界'.repeat(90)) },
    { ...session, source: null },
  ]
  invalid.forEach((fixture, index) => {
    it(`leaves unsupported or malformed publication ${index + 1} untouched`, async () => {
      assert.deepEqual(await runFallback(fixture), { result: 'EACCES', calls: 0 })
    })
  })
})
