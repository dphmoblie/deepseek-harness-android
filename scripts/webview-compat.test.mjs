import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { JSDOM } from 'jsdom'
import {
  BASELINES,
  SYNTAX_FEATURES,
  WEB_API_FEATURES,
  coverageOf,
  countUsage,
  gapsFor,
  polyfillCovers,
  readPolyfillScript,
  resolveBaseline,
  scanUsage,
  syntaxFloor,
  unsupportedAt,
} from './webview-compat-contract.mjs'
import { downlevelCode, downlevelUntilStable } from './downlevel-harness-frontend.mjs'
import { routeLegacyEntry } from './legacy-webview-entry.mjs'
import { adaptUploadWorker, adaptWelcomeNotice, patchServer } from './downlevel-runtime-web-clients.mjs'

const appRoot = resolve(import.meta.dirname, '..')
const harnessScript = readPolyfillScript(
  readFileSync(
    resolve(appRoot, 'android/app/src/main/java/io/deepseekharness/mobile/HarnessPolyfill.kt'),
    'utf8',
  ),
)
const shellSource = readFileSync(resolve(appRoot, 'src/legacyGlobals.ts'), 'utf8')

/** 每条特性一份「最小使用样例」，用来验证 usage 正则确实能命中真实调用形态。 */
const SAMPLES = {
  'array-at': 'const last = list.at(-1)',
  'object-hasown': "Object.hasOwn(options, 'verbose')",
  'string-replaceall': "text.replaceAll('a', 'b')",
  'promise-allsettled': 'Promise.allSettled(tasks)',
  'promise-any': 'Promise.any(tasks)',
  'aggregate-error': 'throw new AggregateError(errors, "boom")',
  'array-findlast': 'list.findLast(item => item.ok)',
  'array-copy-methods': 'groups.toSorted(compare)',
  'promise-withresolvers': 'const { promise, resolve } = Promise.withResolvers()',
  'url-canparse': "URL.canParse(input, base)",
  'url-parse': 'URL.parse(address)',
  'abortsignal-any': 'AbortSignal.any([first, second])',
  'abortsignal-timeout': 'AbortSignal.timeout(5000)',
  'abortsignal-reason': 'signal.throwIfAborted()',
  'structured-clone': 'const copy = structuredClone(state)',
  'structured-clone-other': 'structuredClone(buffer, { transfer: [buffer] })',
  weakref: 'const ref = new WeakRef(target)',
  globalthis: 'globalThis.fetch(url)',
  'queue-microtask': 'queueMicrotask(flush)',
  'resize-observer': 'new ResizeObserver(onResize)',
  'intersection-observer': 'new IntersectionObserver(onIntersect)',
  'blob-text': 'await blob.text()',
  'element-replacechildren': 'element.replaceChildren(...nodes)',
  'object-fromentries': 'Object.fromEntries(entries)',
  'array-flat': 'list.flatMap(step)',
  'string-matchall': 'text.matchAll(pattern)',
  'crypto-randomuuid': 'const id = crypto.randomUUID()',
  'navigator-clipboard': 'await navigator.clipboard.writeText(text)',
  'file-system-access': 'await showDirectoryPicker()',
  'intl-segmenter': 'new Intl.Segmenter(locale)',
  'string-wellformed': 'text.toWellFormed()',
  'object-groupby': 'Object.groupBy(list, key)',
  'view-transition': 'document.startViewTransition(update)',
  popover: 'element.showPopover()',
}

test('特性表里的每一条都有一个能命中的最小样例', () => {
  assert.equal(Object.keys(SAMPLES).length, WEB_API_FEATURES.length, '样例数与特性数不一致：新增条目要补样例')
  for (const feature of WEB_API_FEATURES) {
    const sample = SAMPLES[feature.id]
    assert.equal(typeof sample, 'string', `${feature.id} 缺少样例`)
    assert.ok(countUsage(feature, sample) > 0, `${feature.id} 的 usage 正则命中不了样例：${sample}`)
  }
})

test('usage 正则不会被产物里的同形片段骗到（SVG id / hex 颜色 / 正则字面量）', () => {
  const noise = [
    '<path fill="url(#__DSH_CODE_ICON_INSTANCE__a)" d="M63.895 94.303c27.433 37.3" />',
    'oO = { title: "npm", hex: "FC5531", guidelines: "https://brand.netflix.com/en/assets/logos" }',
    'var pattern = /^\\s*(?:(?:[-+]?\\d+M)|(?:[-+]?\\d+(?:[.,]\\d+)?S))??$/',
  ].join('\n')
  for (const feature of WEB_API_FEATURES) {
    assert.equal(countUsage(feature, noise), 0, `${feature.id} 把噪声当成使用`)
  }
})

test('syntaxFloor 认得出 class static block，也不把 url(#id) 当私有成员', () => {
  const floor = syntaxFloor('class A { static { this.x = 1 } }')
  assert.equal(floor.floor, 94)
  assert.ok(floor.hits.some(hit => hit.feature.id === 'class-static-block'))
  assert.equal(syntaxFloor('<path fill="url(#a)"/><stop color="#fff"/>').floor, 0)
})

test('resolveBaseline 支持别名、数字，未知名称直接报错', () => {
  assert.equal(resolveBaseline('android10-stock'), BASELINES['android10-stock'])
  assert.equal(resolveBaseline('94'), 94)
  assert.equal(resolveBaseline(undefined), BASELINES['android10-stock'])
  assert.throws(() => resolveBaseline('nope'), /未知基线/u)
})

test('scanUsage 只统计命中项，unsupportedAt 按基线切分', () => {
  const hits = scanUsage('Object.hasOwn(a, "b"); groups.toSorted(fn); list.at(0)')
  assert.equal(hits.get('object-hasown'), 1)
  assert.equal(hits.get('array-copy-methods'), 1)
  assert.equal(hits.get('array-at'), 1)
  assert.equal(hits.get('weakref'), undefined)
  assert.ok(unsupportedAt(74).every(feature => feature.need > 74))
  assert.equal(unsupportedAt(BASELINES.modern).length, 0)
})

test('覆盖来源分开记：注入脚本、外壳垫片、或没有', () => {
  const hasOwn = WEB_API_FEATURES.find(feature => feature.id === 'object-hasown')
  const weakref = WEB_API_FEATURES.find(feature => feature.id === 'weakref')
  assert.equal(coverageOf(hasOwn, { harness: harnessScript }), 'harness')
  assert.equal(coverageOf(hasOwn, { shell: shellSource }), 'shell')
  assert.equal(coverageOf(hasOwn, {}), null)
  // 补不了的条目永远不算覆盖，哪怕文本里恰好出现了同名字样。
  assert.equal(coverageOf(weakref, { harness: 'WeakRef', shell: 'WeakRef' }), null)
  assert.equal(polyfillCovers(hasOwn, harnessScript), true)
  assert.equal(polyfillCovers(hasOwn, ''), false)
  const clones = scanUsage('structuredClone(ops); structuredClone(buffer, { transfer: [buffer] })')
  assert.deepEqual(gapsFor({ hits: clones, baseline: 94, harness: harnessScript })
    .map(gap => [gap.feature.id, gap.count, gap.covered]), [
    ['structured-clone', 1, 'harness'], ['structured-clone-other', 1, null],
  ])
})

test('android10 基线上，凡是要补的条目都至少有一个守卫（防止加了条目忘了补）', () => {
  const missing = WEB_API_FEATURES.filter(
    feature =>
      feature.polyfillable !== false &&
      feature.need > BASELINES['android10-stock'] &&
      typeof feature.guard !== 'string' &&
      typeof feature.shellGuard !== 'string',
  ).map(feature => feature.id)
  assert.deepEqual(missing, [], '这些条目声明可补，但两个 realm 都没有守卫')
  const unexplained = WEB_API_FEATURES.filter(
    feature => feature.polyfillable === false && (feature.guard != null || typeof feature.reason !== 'string'),
  ).map(feature => feature.id)
  assert.deepEqual(unexplained, [], '标了补不了就必须写 reason，且不能有守卫')
})

test('gapsFor 按基线排序，并把三种覆盖状态区分开', () => {
  const hits = scanUsage('Object.hasOwn(a, "b"); groups.toSorted(fn); new WeakRef(target)')
  const gaps = gapsFor({ hits, baseline: 74, harness: harnessScript, shell: shellSource })
  assert.deepEqual(
    gaps.map(gap => [gap.feature.id, gap.covered]),
    [
      ['array-copy-methods', 'harness'],
      ['object-hasown', 'harness'],
      ['weakref', null],
    ],
  )
  assert.equal(gapsFor({ hits, baseline: 200, harness: harnessScript }).length, 0)
})

test('语法特征表的 need 单调可解释（每条都有 id/说明/正则）', () => {
  for (const feature of SYNTAX_FEATURES) {
    assert.equal(typeof feature.id, 'string')
    assert.ok(feature.syntax.length > 0)
    assert.ok(feature.need >= 40 && feature.need <= 140)
    assert.ok(countUsage(feature, 'var a = 1;') === 0, `${feature.id} 在普通代码上误报`)
  }
})

test('降级脚本能把可选链/空值合并/逻辑赋值/static block 都降掉，并收敛到不动点', async () => {
  const source = `
    const value = config?.items ?? []
    let flag = false
    flag ||= value.length > 0
    class Registry {
      #entries = new Map()
      static { Registry.shared = new Registry() }
      has(key) { return this.#entries.has(key) }
    }
    export { value, flag, Registry }
  `
  const lowered = await downlevelUntilStable(source, 'sample.js', 'chrome74')
  assert.doesNotMatch(lowered.code, /\?\.[A-Za-z_$(\[]/u)
  assert.doesNotMatch(lowered.code, /\?\?=|\|\|=/u)
  assert.doesNotMatch(lowered.code, /static\s*\{/u)
  assert.doesNotMatch(lowered.code, /\bthis\.#[A-Za-z_$]/u)
  // 单趟不一定够（私有成员降级出的替身本身还会被下一趟改写），判据是收敛到的那个不动点。
  const again = await downlevelCode(lowered.code, 'sample.js', 'chrome74', 'esm')
  assert.equal(again.code, lowered.code, '降级必须收敛（判定"降级到位"就靠这一点）')
})

test('Harness 双入口共享重写后的模块图和缓存地址', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-webview-'))
  try {
    const source = join(directory, 'source')
    const output = join(directory, 'output')
    const entry = '<script type="module" src="./assets/entry.js"></script>'
    const preload = '<link rel="modulepreload" href="/assets/chunks/vendor.js">'
    const index = `<!doctype html><html><head>${entry}${preload}</head></html>`
    mkdirSync(join(source, 'assets/chunks'), { recursive: true })
    writeFileSync(join(source, 'index.html'), index)
    writeFileSync(join(source, 'package.json'), '{"type":"module"}')
    writeFileSync(join(source, 'assets/entry.js'), `
      import { first } from './chunks/vendor.js'
      export const preloads = ['./chunks/vendor.js', './chunks/dynamic.js', 'https://example.com/assets/entry.js']
      export const getValue = () => import('./chunks/dynamic.js').then(module => first + module.value)
      if (typeof window !== 'undefined') {
        window.result = {
          ready: Object.fromEntries([['ready', true]]).ready,
          mainUrl: import.meta.url,
          loadLanguage: () => import('./chunks/dynamic.js').then(module => module.url),
          loadClientPlugin: name => import(name),
          getValue,
        }
      }
    `)
    const vendor = join(source, 'assets/chunks/vendor.js')
    writeFileSync(vendor, 'export const first = [1]?.at(0)')
    writeFileSync(join(source, 'assets/chunks/dynamic.js'), `
      export { first as value } from '../chunks/vendor.js'
      export const url = import.meta.url
    `)

    const args = [
      resolve(appRoot, 'scripts/downlevel-harness-frontend.mjs'), '--from', source, '--to', output, '--quiet',
    ]
    execFileSync(process.execPath, args)
    const derived = readFileSync(join(output, 'index.html'), 'utf8')
    const startupCode = readFileSync(join(output, 'dsh-webview-entry.js'), 'utf8')
    const bootstrap = derived.indexOf('<head><script data-dsh-webview-early src="./dsh-webview-polyfill.js"></script>')
    const route = derived.indexOf('<script defer src="./dsh-webview-entry.js"></script>')
    assert.ok(bootstrap >= 0 && bootstrap < route)
    assert.ok(!derived.includes(entry))
    // 模块能力和 CSS 能力独立。实际派生入口在两类内核上都要先挂手机布局，再加载对应脚本。
    for (const hasModules of [false, true]) {
      const { window } = new JSDOM('<!doctype html><div role="dialog"><nav><div class="v_navList"></div></nav></div>', {
        runScripts: 'outside-only',
      })
      try {
        window.CSS = { supports: () => false }
        window.ResizeObserver = class {}
        window.structuredClone = hasModules ? structuredClone : undefined
        window.eval(startupCode)
        assert.ok(window.document.querySelector('[data-dsh-legacy-settings]'))
        const [style, ...entries] = window.document.head.querySelectorAll('style, script')
        assert.equal(style.id, 'dsh-legacy-layout')
        assert.equal(entries.length, 1)
        assert.equal(entries[0].type, hasModules ? 'module' : '')
      } finally {
        window.close()
      }
    }
    const [modern] = runStartup(startupCode, true)
    // 有模块能力但也没有原生克隆、性能标记的内核仍须取得经典入口的 core-js。
    assert.equal(runStartup(startupCode, true, false).at(-1).src, './dsh-android8.js')
    const entryPath = modern.src.slice(2)
    assert.match(entryPath, /^assets\/entry-legacy-[a-f0-9]+\.js$/u)
    const vendorPath = derived.match(/href="\/(assets\/chunks\/vendor-legacy-[a-f0-9]+\.js)"/u)?.[1]
    assert.ok(vendorPath)
    assert.equal(existsSync(join(output, 'assets/entry.js')), false)
    assert.equal(existsSync(join(output, 'assets/chunks/vendor.js')), false)
    const module = await import(pathToFileURL(join(output, entryPath)).href)
    assert.equal(await module.getValue(), 2)
    assert.equal(new URL(module.preloads[0], `https://example.com/${entryPath}`).pathname, '/' + vendorPath)
    const dynamicPath = new URL(module.preloads[1], `https://example.com/${entryPath}`).pathname.slice(1)
    assert.match(dynamicPath, /assets\/chunks\/dynamic-legacy-[a-f0-9]+\.js/u)
    assert.equal(existsSync(join(output, dynamicPath)), true)
    assert.equal(module.preloads[2], 'https://example.com/assets/entry.js')
    assert.equal(readFileSync(join(output, 'dsh-webview-polyfill.js'), 'utf8'), harnessScript)
    assert.equal(readFileSync(join(source, 'index.html'), 'utf8'), index)

    const sandbox = {
      Blob,
      URL,
      navigator: {},
      document: {
        createElement: () => ({}),
        currentScript: { src: 'https://localhost/harness/dsh-android8.js', tagName: 'SCRIPT' },
        baseURI: 'https://localhost/harness/',
      },
      ResizeObserver() {},
    }
    sandbox.window = sandbox
    runInNewContext('Object.fromEntries = undefined', sandbox)
    const classic = readFileSync(join(output, 'dsh-android8.js'), 'utf8')
    runInNewContext(classic, sandbox)
    assert.equal(sandbox.result.ready, true)
    assert.equal(runInNewContext('structuredClone([{ path: ["welcomeNoticeVersion"] }])[0].path[0]', sandbox), 'welcomeNoticeVersion')
    assert.equal(sandbox.result.mainUrl, `https://localhost/harness/${entryPath}`)
    assert.equal(await sandbox.result.loadLanguage(), `https://localhost/harness/${dynamicPath}`)
    assert.equal(await sandbox.result.getValue(), 2)
    await assert.rejects(sandbox.result.loadClientPlugin('./other.js'), /无法加载未随应用打包的客户端模块/u)

    execFileSync(process.execPath, args)
    assert.equal(readFileSync(join(output, 'index.html'), 'utf8'), derived)
    assert.equal(readFileSync(join(output, 'dsh-webview-entry.js'), 'utf8'), startupCode)
    writeFileSync(vendor, 'export const first = [2]?.at(0)')
    execFileSync(process.execPath, args)
    const [updated] = runStartup(readFileSync(join(output, 'dsh-webview-entry.js'), 'utf8'), true)
    assert.notEqual(updated.src, modern.src)
    assert.equal(existsSync(join(output, entryPath)), false)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('旧 WebView 引导只加载所选入口，旧分支可另载样式', () => {
  const index = '<script type="module" crossorigin src="./assets/entry.js"></script>'
  const options = {
    startupPath: './startup.js',
    legacyPath: './assets/legacy.js',
    legacyStylesPath: './assets/legacy.css',
  }
  const { startupCode } = routeLegacyEntry(index, options)
  const modern = runStartup(startupCode, true)
  assert.deepEqual(modern, [{
    tag: 'script',
    type: 'module',
    crossOrigin: 'anonymous',
    src: './assets/entry.js',
  }])
  assert.deepEqual(runStartup(startupCode, false), [
    { tag: 'link', rel: 'stylesheet', href: './assets/legacy.css' },
    { tag: 'script', src: './assets/legacy.js' },
  ])
  assert.throws(() => routeLegacyEntry(index, { ...options, legacyPath: '//other/entry.js' }), /同源/u)
  assert.throws(() => routeLegacyEntry(index + index, options), /有且只有一个/u)
})

function runStartup(code, modern, canClone = true) {
  const elements = []
  runInNewContext(code, {
    window: { ResizeObserver: modern ? function ResizeObserver() {} : undefined, structuredClone: canClone ? structuredClone : undefined },
    document: {
      createElement: tag => ({ tag }),
      head: { appendChild: element => elements.push(element) },
    },
  })
  return elements
}

test('浅层安装中的嵌套 Web 客户端同样经过兼容转换', t => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-nested-web-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const modules = join(root, 'node_modules')
  const server = join(modules, '@deepseek-ai', 'dsh-host-webserver')
  mkdirSync(join(server, 'lib'), { recursive: true })
  writeFileSync(join(server, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-host-webserver' }))
  writeFileSync(join(server, 'lib/index.js'), [
    '(globalThis.__DSH_BOOT_READY__ ??= Promise.withResolvers()).resolve()',
    'out = open === null ? `${head}${out}` : splice(out, open.index + open[0].length, head);',
  ].join('\n'))

  const client = join(server, 'node_modules', '@deepseek-ai', 'dsh-client-modules')
  mkdirSync(client, { recursive: true })
  writeFileSync(join(client, 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh-client-modules', dsh: { client: { platform: 'web' } }, exports: { './client': './client.js' },
  }))
  writeFileSync(join(client, 'client.js'), 'window.__ModuleLoader__.load(() => window.settings?.value)')
  const script = join(appRoot, 'scripts/downlevel-runtime-web-clients.mjs')
  execFileSync(process.execPath, [script, root])
  assert.doesNotMatch(readFileSync(join(client, 'client.js'), 'utf8'), /\?\./u)
  assert.match(execFileSync(process.execPath, [script, '--check', root], { encoding: 'utf8' }), /0 项待更新/u)
})

test('Harness 服务器在早期补丁执行后插入客户端，并可用旧 Promise 发布启动状态', async () => {
  const source = [
    'const READY_MARKUP = "<script>(globalThis.__DSH_BOOT_READY__ ??= Promise.withResolvers()).resolve()</script>";',
    'const splice = (html, at, markup) => html.slice(0, at) + markup + html.slice(at);',
    'function renderIndexInjections(html, head) {',
    '  const open = /<head(?:\\s[^>]*)?>/i.exec(html);',
    '  let out = html;',
    '  out = open === null ? `${head}${out}` : splice(out, open.index + open[0].length, head);',
    '  return out + READY_MARKUP;',
    '}',
  ].join('\n')
  const patched = patchServer(source)
  assert.equal(patchServer(patched), patched)
  assert.throws(() => patchServer(source.replace('??=', '||=')), /启动完成信号/u)
  const render = runInNewContext(patched + '\nrenderIndexInjections')
  const early = '<script data-dsh-webview-early src="./dsh-webview-polyfill.js"></script>'
  const injected = '<script src="./bootstrap.js"></script>'
  const served = render(`<head>${early}</head>`, injected)
  assert.ok(served.startsWith(`<head>${early}${injected}</head>`))
  assert.ok(render('<head></head>', injected).startsWith(`<head>${injected}</head>`))
  const script = served.match(/<script>([^<]+)<\/script>/u)[1]
  const realm = { window: {} }
  runInNewContext('Promise.withResolvers = undefined', realm)
  runInNewContext(script, realm)
  await realm.window.__DSH_BOOT_READY__.promise
  const initial = realm.window.__DSH_BOOT_READY__
  runInNewContext(script, realm)
  assert.equal(realm.window.__DSH_BOOT_READY__, initial)
})

test('预览版确认同步抛错或异步失败后可重试，只有回读确认成功才完成', async () => {
  const save = 'await this.scope.set(WELCOME_NOTICE_ACK_FIELD, WELCOME_NOTICE_VERSION)'
  const envelope = `try{${save}}finally{this.saving=false}`
  const source = `
    const WELCOME_NOTICE_ACK_FIELD = 'welcomeNoticeVersion', WELCOME_NOTICE_VERSION = 'v1';
    async function acknowledge() {
      this.saving = true;
      this.store.update(state => { state.status = 'saving'; state.error = null });
      ${envelope}
      this.derive();
      return this.store.getSnapshot().acknowledged;
    }
  `
  const previous = `try { ${save}; } catch (error) {
    this.store.update((state) => { state.status = "error"; state.error = "welcome_save_failed"; });
    return false;
  } finally { this.saving = false; }`
  for (const input of [source, source.replace(envelope, `try {\n  ${save};\n} finally { this.saving = false; }`),
    source.replace(envelope, previous)]) {
    const adapted = adaptWelcomeNotice(input)
    assert.equal(adaptWelcomeNotice(adapted), adapted)
    let deadline
    const acknowledge = runInNewContext(adapted + '\nacknowledge', {
      setTimeout(fn, delay) { assert.equal(delay, 15000); deadline = fn; return 1 },
      clearTimeout() { deadline = undefined },
    })
    const state = { acknowledged: false }
    let saved = false
    const target = {
      store: { update: fn => fn(state), getSnapshot: () => state },
      scope: {},
      derive() { state.acknowledged = saved },
    }
    for (const fail of [() => { throw new Error('私有详情') }, () => Promise.reject(new Error('私有详情'))]) {
      target.scope.set = fail
      assert.equal(await acknowledge.call(target), false)
      assert.equal(target.saving, false)
      assert.equal(state.status, 'error')
      assert.equal(state.error, 'welcome_save_failed')
      assert.equal(state.acknowledged, false)
    }
    target.scope.set = () => new Promise(() => {})
    const pending = acknowledge.call(target)
    assert.equal(state.status, 'saving')
    deadline()
    assert.equal(await pending, false)
    assert.equal(target.saving, false)
    assert.equal(state.status, 'error')
    assert.equal(deadline, undefined)
    target.scope.set = () => true
    assert.equal(await acknowledge.call(target), false)
    target.scope.set = (key, value) => { saved = key === 'welcomeNoticeVersion' && value === 'v1' }
    assert.equal(await acknowledge.call(target), true)
    assert.equal(state.error, null)
  }
  assert.throws(() => adaptWelcomeNotice(source.replace('this.scope.set', 'other.set')), /重新核对/u)
  assert.throws(() => adaptWelcomeNotice(source + source), /重新核对/u)
})

test('降级后的上传线程独立执行时仍可回传文件进度', async () => {
  const progressCalls = [
    `scope.postMessage({
      kind: "progress",
      loaded: progress.loaded,
      ...progress.lengthComputable ? { total: progress.total } : {}
    });`,
    'scope.postMessage({kind:`progress`,loaded:progress.loaded,...progress.lengthComputable?{total:progress.total}:{}})',
  ]
  const { transformWithEsbuild } = await import('vite')
  for (const call of progressCalls) {
    const source = `
      function fileUploadWorker(scope, progress) { ${call} }
      globalThis.workerSource = fileUploadWorker.toString();
    `
    const { code } = await transformWithEsbuild(adaptUploadWorker(source), 'upload-client.js', { target: 'chrome58' })
    const client = {}
    runInNewContext(code, client)
    const upload = runInNewContext('(' + client.workerSource + ')')
    const snapshots = []
    const scope = { postMessage: message => snapshots.push({ ...message }) }
    upload(scope, { loaded: 3, total: 9, lengthComputable: true })
    upload(scope, { loaded: 4, total: 9, lengthComputable: false })
    assert.deepEqual(snapshots, [
      { kind: 'progress', loaded: 3, total: 9 },
      { kind: 'progress', loaded: 4 },
    ])
  }
  const [call] = progressCalls
  assert.throws(() => adaptUploadWorker(call.replace('progress.total', 'progress.size')), /需重新核对兼容转换/u)
  assert.throws(() => adaptUploadWorker(call + call), /需重新核对兼容转换/u)
})
