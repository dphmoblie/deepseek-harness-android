import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

// 在独立 Node 进程里跑真实同步解析链。只将固定的访客根映射到测试临时目录。
const preload = readFileSync(new URL('./mobile-auth-preload.cjs', import.meta.url), 'utf8')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mobile-cache-'))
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
  writeFileSync(join(app, 'compat.cjs'), 'module.exports = require("./data.json").value')
  writeFileSync(entry, `
    import dep from 'sample'
    import other from '../../../sample/other.js'
    import cjs from './compat.cjs'
    import { createRequire } from 'node:module'
    import assert from 'node:assert/strict'
    assert.deepEqual([dep,other,cjs], ['inner','outer',42])
    assert.equal(createRequire(import.meta.url)('./data.json').value,42)
    assert.equal(process.env.DSH_MOBILE_RESOLUTION,undefined)
    process.stdout.write('dsh web: http://127.0.0.1:3187/?token=' + 'd'.repeat(43) + '\\n')
    await import('./late.js')
    console.log(JSON.stringify(globalThis.observed))
  `)
  writeFileSync(join(app, 'late.js'), 'export default 1')
  const source = preload.replaceAll('/opt/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js', entry.replaceAll('\\', '\\\\'))
    .replaceAll('file:///opt/dsh/node_modules/', pathToFileURL(modules).href + '/')
    .replaceAll('/usr/local/lib/.dsh-module-cache-v1', cache.replaceAll('\\', '\\\\'))
  const boot = join(root, 'preload.cjs')
  writeFileSync(boot, `
    globalThis.observed = []
    require('node:module').registerHooks({resolve(source, context, next) {
      if (['sample', './late.js', './data.json', './compat.cjs'].includes(source)) globalThis.observed.push(source)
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

test('跨进程只复用相同调用方的 ESM 解析；嵌套包、CommonJS、JSON 与运行期导入保持原语义', t => {
  const { cache, secret, launch } = fixture(t)
  const first = launch('record')
  assert.equal(first.filter(x => x === 'sample').length, 2)
  const bytes = readFileSync(cache)
  assert.equal(bytes.includes(secret), false)
  assert.equal(bytes.includes('data.json'), false)
  assert.equal(bytes.includes('late.js'), false)
  assert.equal(bytes.subarray(0, 64).toString(), createHmac('sha256', secret).update('dsh-module-cache-v1\0').update(bytes.subarray(65)).digest('hex'))
  if (process.platform !== 'win32') assert.equal(statSync(cache).mode & 0o777, 0o600)
  const second = launch(digest(bytes))
  assert.equal(second.includes('sample'), false)
  assert.ok(second.includes('./late.js'))
  assert.ok(second.includes('./data.json'))
  assert.deepEqual(readFileSync(cache), bytes)
})

test('未授权、摘要不匹配、越界路径或超限均不信任访客内容', t => {
  const { cache, launch } = fixture(t)
  assert.ok(launch('not-authorized').includes('sample'))
  assert.equal(existsSync(cache), false)
  launch('record')
  const good = readFileSync(cache)
  const [version, entries] = JSON.parse(good.subarray(65).toString())
  const tampered = Buffer.concat([good.subarray(0, 65), Buffer.from(JSON.stringify([version, entries.map(([key]) => [key, 'file:///outside.js', 'module'])]))])
  for (const [data, expected] of [[tampered, digest(good)], [tampered, digest(tampered)], [Buffer.alloc(2 * 1024 * 1024 + 1), digest(good)]]) {
    writeFileSync(cache, data)
    assert.ok(launch(expected).includes('sample'))
    assert.deepEqual(readFileSync(cache), good)
  }
})
