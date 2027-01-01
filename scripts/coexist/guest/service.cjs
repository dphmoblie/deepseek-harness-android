// 串口仅在应用内部传递已验证的会话，不打印 DSH 原始输出或带令牌地址。
const { spawn, spawnSync } = require('node:child_process')
const { createRequire } = require('node:module')
const { createServer, connect } = require('node:net')
const { readFileSync, mkdirSync, mkdtempSync, existsSync, rmdirSync, unlinkSync } = require('node:fs')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const profile = createRequire('/seed/.dsh/profiles/probe.cjs')
const host = '127.0.0.1'
const port = 3189
const url = `http://${host}:${port}/`
let relay, child, stopping = false

// 调用与官方工具相同的提供方；不接受任意命令、不将失败降级为无限制执行。
async function check() {
  assert.equal(process.getuid(), 1000)
  const status = readFileSync('/proc/self/status', 'utf8')
  assert.match(status, /^CapEff:\s+0+$/m)
  assert.match(status, /^NoNewPrivs:\s+1$/m)
  const { Context } = profile('@deepseek-ai/cordis')
  const ctx = new Context()
  // 所有负例也必须落在本次新建的空白目录内，不能碰到用户同名文件。
  const base = mkdtempSync('/root/.coexist-')
  const dir = base + '/work'
  mkdirSync(dir)
  try {
    await ctx.plugin(profile('@deepseek-ai/dsh-sandbox-local').default, {})
    for (const [mode, cmd, rc] of [['read-only', 'printf OK', 0], ['read-only', 'printf x > denied', 1],
      ['workspace-write', 'printf y > allowed', 0], ['workspace-write', 'printf z > ../outside', 1]]) {
      const rule = await ctx.sandbox.confine(['/bin/bash', '-c', cmd], { mode, workspaceRoot: dir })
      assert.equal(rule.enforcement, 'full')
      assert.equal(rule.argv[0], 'bwrap')
      const result = spawnSync(rule.argv[0], rule.argv.slice(1), { cwd: dir, timeout: 20000, encoding: 'utf8' })
      assert.equal(result.status, rc)
      if (cmd === 'printf OK') assert.equal(result.stdout, 'OK')
    }
    assert(!existsSync(dir + '/denied') && !existsSync(base + '/outside'))
    assert.equal(readFileSync(dir + '/allowed', 'utf8'), 'y')
    unlinkSync(dir + '/allowed')
    rmdirSync(dir)
    rmdirSync(base)
    console.log('COEX_SANDBOX')
    await ctx.plugin(profile('@deepseek-ai/dsh-subprocess-local').default)
    await ctx.plugin(profile('@deepseek-ai/dsh-bash-local').default, {})
    const proc = await ctx.shell.execute(ctx.shell.resolve({ command: 'printf DSH_OK', timeoutMs: 20000 }))
    const result = await proc.result()
    assert.equal(result.exitCode, 0)
    assert.equal(result.stdout.text, 'DSH_OK')
    console.log('COEX_SHELL')
    await new Promise((resolve, reject) => {
      const p = profile('node-pty').spawn('/bin/bash', ['-c', 'test -t 0 && test -t 1'])
      const guard = setTimeout(() => { p.kill(); reject(new Error()) }, 20000)
      p.onExit(e => { clearTimeout(guard); if (e.exitCode === 0 && !e.signal) resolve(); else reject(new Error()) })
    })
    console.log('COEX_PTY')
  } finally { await ctx.fiber.dispose() }
}

function stop(ok) {
  if (stopping) return
  stopping = true
  clearTimeout(deadline)
  relay?.close()
  if (child?.exitCode === null) child.kill('SIGTERM')
  else process.exit(1)
  child.once('exit', code => process.exit(ok && code === 0 ? 0 : 1))
  setTimeout(() => { child.kill('SIGKILL'); process.exit(1) }, 20000).unref()
}
const deadline = setTimeout(() => stop(false), 300000)
process.stdin.setEncoding('utf8')
require('node:readline').createInterface({ input: process.stdin, terminal: false }).on('line', s => {
  if (s === 'STOP') stop(true)
})

async function ready(token) {
  const get = (path, headers = {}) => fetch(url + path, { redirect: 'manual', headers, signal: AbortSignal.timeout(15000) })
  assert.equal((await get('')).status, 401)
  const auth = await get('?token=' + token)
  assert.equal(auth.status, 303)
  const cookie = auth.headers.getSetCookie()[0].split(';')[0]
  assert.match(cookie, /^dsh-auth-[\w-]{43}=v1\.[\w-]{30,1024}\.[\w-]{43}$/)
  const page = await get('', { Cookie: cookie })
  assert.equal(page.status, 200)
  assert.match(await page.text(), /<html/i)
  if (stopping) return
  // 透明转发 TCP，保留官方的 Host、Origin、认证与 WebSocket。目的地址不可配置。
  relay = createServer(socket => {
    const upstream = connect(port, host)
    const close = () => { socket.destroy(); upstream.destroy() }
    for (const endpoint of [socket, upstream]) endpoint.on('error', close).on('close', close)
    socket.pipe(upstream).pipe(socket)
  })
  relay.maxConnections = 48
  relay.listen(port, '10.0.2.15')
  await once(relay, 'listening')
  clearTimeout(deadline)
  if (!stopping) process.stdout.write('COEX_SESSION ' + cookie + '\n')
}

async function main() {
  await check()
  console.log('COEX_SPAWN')
  child = spawn('/usr/local/bin/dsh', ['web', '--host', host, '--port', String(port), '--no-open'],
    { stdio: ['ignore', 'pipe', 'pipe'] })
  child.on('error', () => stop(false))
  child.on('exit', () => { if (!stopping) process.exit(1) })
  let found = false
  for (const stream of [child.stdout, child.stderr]) {
    let buffer = ''
    stream.on('data', chunk => {
      if (found || stopping) return
      buffer = (buffer + chunk.toString()).slice(-24000)
      const match = buffer.match(/dsh web: http:\/\/127\.0\.0\.1:3189\/\?token=([A-Za-z0-9_-]{43})/)
      if (!match) return
      found = true
      buffer = ''
      ready(match[1]).catch(() => stop(false))
    })
  }
}
main().catch(() => stop(false))
