import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

// 在独立 Node 进程里跑真实同步解析链。只将固定的访客根映射到测试临时目录。
const preload = readFileSync(new URL('./mobile-auth-preload.cjs', import.meta.url), 'utf8')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
function fixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mobile-cache-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const modules = join(root, 'node_modules')
  const app = join(modules, '@deepseek-ai', 'dsh', 'lib')
  const entry = join(app, 'bin.js')
  const dir = join(modules, 'sample')
  const nested = join(app, 'node_modules', 'sample')
  const cache = join(root, 'cache')
  const secret = randomBytes(32).toString('base64url')
  for (const path of [app, dir, nested]) {
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'package.json'), JSON.stringify({ name: path === app ? 'application' : 'sample', type: 'module', exports: './index.js' }))
  }
  writeFileSync(join(dir, 'index.js'), 'export default "outer"')
  writeFileSync(join(nested, 'index.js'), 'export default "inner"')
  writeFileSync(join(dir, 'other.js'), 'import value from "sample"; export default value')
  writeFileSync(join(app, 'data.json'), '{"value":42}')
  writeFileSync(join(app, 'helper.cjs'), 'module.exports = { tag: "cjs-ok" }')
  writeFileSync(join(app, 'compat.cjs'), 'const h = require("./helper.cjs"); module.exports = { value: require("./data.json").value, tag: h.tag }')
  writeFileSync(entry, `
    import dep from 'sample'
    import other from '../../../sample/other.js'
    import cjs from './compat.cjs'
    import { existsSync, readFileSync, realpathSync } from 'node:fs'
    import { createRequire } from 'node:module'
    import assert from 'node:assert/strict'
    // 模拟 dsh-app-boot 在预载之后叠挂外层 _resolveFilename：就绪卸载启动缓存时不得覆盖该外层钩子。
    const Mod = createRequire(import.meta.url)('node:module')
    let outerCjsCalls = 0
    const prevResolve = Mod._resolveFilename
    function outerResolve(req, parent, isMain, opts) {
      outerCjsCalls++
      return prevResolve.call(this, req, parent, isMain, opts)
    }
    Mod._resolveFilename = outerResolve
    assert.deepEqual([dep,other,cjs.value,cjs.tag], ['inner','outer',42,'cjs-ok'])
    assert.equal(createRequire(import.meta.url)('./data.json').value,42)
    assert.equal(process.env.DSH_MOBILE_RESOLUTION,undefined)
    const samplePkg = ${JSON.stringify(join(dir, 'package.json'))}
    assert.equal(existsSync(samplePkg), true)
    assert.equal(existsSync(samplePkg), true)
    assert.equal(JSON.parse(readFileSync(samplePkg, 'utf8')).name, 'sample')
    assert.equal(JSON.parse(readFileSync(samplePkg, 'utf8')).name, 'sample')
    const rp = realpathSync.native(${JSON.stringify(dir)})
    assert.equal(realpathSync(${JSON.stringify(dir)}), rp)
    const hooksActiveBeforeReady = {
      cjs: globalThis.cjsResolvedCount,
      rp: globalThis.rpCount,
      pkg: globalThis.pkgReadCount,
    }
    // 验证 stderr 无换行碎片不会污染 stdout 的 dsh web 鉴权行捕获与缓存收口。
    process.stderr.write('partial-stderr-without-newline ')
    process.stdout.write('dsh web: http://127.0.0.1:3187/?token=' + 'd'.repeat(43) + '\\n')
    assert.equal(Mod._resolveFilename, outerResolve)
    const beforeLateOuter = outerCjsCalls
    assert.equal(createRequire(import.meta.url).resolve('./helper.cjs').endsWith('helper.cjs'), true)
    assert.ok(outerCjsCalls > beforeLateOuter)
    await import('./late.js')
    // 服务就绪信号后所有启动期加速钩子必须已恢复原状。
    assert.equal(JSON.parse(readFileSync(samplePkg, 'utf8')).name, 'sample')
    assert.equal(realpathSync.native(${JSON.stringify(dir)}), rp)
    console.log(JSON.stringify({
      observed: globalThis.observed,
      beforeReady: hooksActiveBeforeReady,
      afterReady: {
        cjs: globalThis.cjsResolvedCount,
        rp: globalThis.rpCount,
        pkg: globalThis.pkgReadCount,
      },
    }))
  `)
  writeFileSync(join(app, 'late.js'), 'export default 1')
  const source = preload.replaceAll('/opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js', entry.replaceAll('\\', '\\\\'))
    .replaceAll('file:///opt/dsh/node_modules/', pathToFileURL(modules).href + '/')
    .replaceAll('/usr/local/lib/.dsh-module-cache-v1', cache.replaceAll('\\', '\\\\'))
  const boot = join(root, 'preload.cjs')
  writeFileSync(boot, `
    globalThis.observed = []
    globalThis.cjsResolvedCount = 0
    globalThis.rpCount = 0
    globalThis.pkgReadCount = 0
    const Mod = require('node:module')
    const fs = require('node:fs')
    const origCjs = Mod._resolveFilename
    Mod._resolveFilename = function (req, parent, isMain, opts) {
      if (req === './helper.cjs') globalThis.cjsResolvedCount++
      return origCjs.call(this, req, parent, isMain, opts)
    }
    const origRp = fs.realpathSync
    const origRpNative = origRp.native
    const countedRp = function (p, o) { if (String(p).endsWith('sample')) globalThis.rpCount++; return origRp(p, o) }
    countedRp.native = function (p, o) { if (String(p).endsWith('sample')) globalThis.rpCount++; return origRpNative(p, o) }
    fs.realpathSync = countedRp
    const origRead = fs.readFileSync
    fs.readFileSync = function (p, o) { if (String(p).endsWith('sample' + require('node:path').sep + 'package.json')) globalThis.pkgReadCount++; return origRead(p, o) }
    Mod.syncBuiltinESMExports()
    Mod.registerHooks({resolve(source, context, next) {
      if (['sample', '../../../sample/other.js', './late.js', './data.json', './compat.cjs'].includes(source)) globalThis.observed.push(source)
      return next(source, context)
    }})
  ` + source)
  function launch(mode) {
    const out = execFileSync(process.execPath, ['--require', boot, entry, 'web'], {
      encoding: 'utf8', env: { ...process.env, DSH_MOBILE_RESOLUTION: mode, DSH_MOBILE_AUTH_TOKEN: secret },
    })
    return JSON.parse(out.trim().split('\n').at(-1))
  }
  return { cache, secret, launch }
}

test('跨进程复用 ESM(含上级相对路径)、CJS 与 realpath 解析，就绪后恢复全部原始钩子', t => {
  const { cache, secret, launch } = fixture(t)
  const first = launch('record')
  assert.equal(first.observed.filter(x => x === 'sample').length, 2)
  assert.equal(first.observed.includes('../../../sample/other.js'), true)
  assert.equal(first.beforeReady.cjs, 1)
  // 启动窗口内同路径 package.json 与 realpath 只落一次真实系统调用；就绪后钩子恢复并再次触盘。
  assert.equal(first.beforeReady.pkg, 1)
  assert.equal(first.beforeReady.rp, 1)
  assert.equal(first.afterReady.pkg, 2)
  assert.equal(first.afterReady.rp, 2)
  const bytes = readFileSync(cache)
  assert.equal(bytes.includes(secret), false)
  assert.equal(bytes.includes('data.json'), false)
  assert.equal(bytes.includes('late.js'), false)
  assert.equal(bytes.subarray(0, 64).toString(), createHmac('sha256', secret).update('dsh-module-cache-v1\0').update(bytes.subarray(65)).digest('hex'))
  if (process.platform !== 'win32') assert.equal(statSync(cache).mode & 0o777, 0o600)
  const second = launch(digest(bytes))
  assert.equal(second.observed.includes('sample'), false)
  assert.equal(second.observed.includes('../../../sample/other.js'), false)
  assert.equal(second.beforeReady.cjs, 0)
  assert.equal(second.beforeReady.rp, 0)
  assert.equal(second.afterReady.rp, 1)
  assert.ok(second.observed.includes('./late.js'))
  assert.ok(second.observed.includes('./data.json'))
  assert.deepEqual(readFileSync(cache), bytes)
})

test('未授权、摘要不匹配、越界路径或超限均不信任访客内容', t => {
  const { cache, launch } = fixture(t)
  assert.ok(launch('not-authorized').observed.includes('sample'))
  assert.equal(existsSync(cache), false)
  launch('record')
  const good = readFileSync(cache)
  const [version, entries, cjsEntries, rpEntries] = JSON.parse(good.subarray(65).toString())
  const tamperedEsm = Buffer.concat([good.subarray(0, 65), Buffer.from(JSON.stringify([version, entries.map(([key]) => [key, 'file:///outside.js', 'module']), cjsEntries, rpEntries]))])
  const tamperedCjs = Buffer.concat([good.subarray(0, 65), Buffer.from(JSON.stringify([version, entries, cjsEntries.map(([key]) => [key, '/outside/bad.js']), rpEntries]))])
  const tamperedRp = Buffer.concat([good.subarray(0, 65), Buffer.from(JSON.stringify([version, entries, cjsEntries, rpEntries.map(([src]) => [src, '/outside/dir'])]))])
  for (const [data, expected] of [
    [tamperedEsm, digest(good)],
    [tamperedEsm, digest(tamperedEsm)],
    [tamperedCjs, digest(tamperedCjs)],
    [tamperedRp, digest(tamperedRp)],
    [Buffer.alloc(2 * 1024 * 1024 + 1), digest(good)],
  ]) {
    writeFileSync(cache, data)
    assert.ok(launch(expected).observed.includes('sample'))
    assert.deepEqual(readFileSync(cache), good)
  }
})
