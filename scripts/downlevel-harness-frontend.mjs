#!/usr/bin/env node
/**
 * 把官方 Harness 前端产物**语法降级**到旧 WebView 能解析的程度（派生副本，原件不动）。
 *
 * 为什么需要它：官方产物是给新版内核打的包。`scripts/webview-compat-scan.mjs` 实测当前
 * `@deepseek-ai/dsh-web-frontend` 的语法下限是 **Chromium 94**（class static block），
 * 更低的内核（Android 10 出厂 WebView 是 Chromium 74）在**解析期**就 SyntaxError：
 * 页面白屏、控制台一行都没跑，`HarnessPolyfill` 这类注入脚本没有任何机会生效。
 * 语法层只能靠转换产物解决，API 层才归 polyfill。
 *
 * 打包规则：
 * 1. **绝不改原件**。`--from` 只读；产物写进 `--to`（默认仓库根的 `dist-legacy/`）。
 *    `harness-web/scripts/build-official-frontend.mjs` 的"逐字节保留官方产物"契约因此
 *    依然成立：被降级的是另一份派生目录。
 * 2. **产物不写进 `harness-web/` 子模块**：子模块的 `.gitignore` 不归本仓库管，写进去只会让
 *    `git status` 出现 `M harness-web`。派生目录因此落在仓库根，与本仓库的 `dist/` 并列。
 * 3. **派生资源使用独立的缓存地址**。静态服务会长期缓存 `assets/`，因此入口、预加载和模块
 *    引用都使用派生的 JS 文件名。
 * 4. 两个入口从同一份重写后的模块图构建，并在客户端模块前加载 WebView API 补丁。
 *    Android 8 经典入口内置随包提供的模块，按运行期地址加载的客户端插件会收到明确的失败。
 *
 * 用法：
 *   node scripts/downlevel-harness-frontend.mjs                     # → dist-legacy
 *   node scripts/downlevel-harness-frontend.mjs --from <dir> --to <dir>
 *   node scripts/downlevel-harness-frontend.mjs --target chrome74
 *   node scripts/downlevel-harness-frontend.mjs --check             # 只报告会转换多少，不落盘
 *
 * 代价（实测，官方 0.2.1-rc.1 产物）：index 918 KB → 1.24 MB（+35%），vendor 724 KB →
 * 约 1 MB。降级后的产物仍要过一遍 `scripts/webview-compat-scan.mjs <--to 目录>` 确认
 * 语法残留为零，并在真机上验证启动/会话/目录选择三条主链路。
 */
import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import ts from 'typescript'
import { readPolyfillScript, syntaxFloor } from './webview-compat-contract.mjs'
import { assertClassicModuleSyntax, routeLegacyEntry } from './legacy-webview-entry.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_FROM = join(projectRoot, 'harness-web/dist')
const DEFAULT_TO = join(projectRoot, 'dist-legacy')
const DEFAULT_TARGET = 'chrome74'
const HARNESS_POLYFILL_SOURCE = join(projectRoot, 'android/app/src/main/java/io/deepseekharness/mobile/HarnessPolyfill.kt')
const SUPPORT = join(projectRoot, 'android/app/src/main/assets/support')
const ANDROID8_APIS = join(projectRoot, 'src/android8BrowserApis.ts')
const POLYFILL_FILE = 'dsh-webview-polyfill.js'
const STARTUP_FILE = 'dsh-webview-entry.js'
const LEGACY_BUNDLE_FILE = 'dsh-android8.js'
const LEGACY_STYLES_FILE = 'dsh-android8.css'

const HELP = `官方前端语法降级（派生产物）
  node scripts/downlevel-harness-frontend.mjs [选项]

选项：
  --from <目录>     源产物，默认 harness-web/dist（只读）
  --to <目录>       输出目录，默认 dist-legacy（仓库根，已 gitignore）
  --target <目标>   模块入口的 esbuild 目标，默认 ${DEFAULT_TARGET}，经典入口固定兼容 Chromium 58
  --check           只统计不写盘
  --quiet           只输出结论行`

function parseArgs(argv) {
  const options = { from: DEFAULT_FROM, to: DEFAULT_TO, target: DEFAULT_TARGET, check: false, quiet: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--from') { options.from = resolve(argv[index + 1]); index += 1 }
    else if (arg === '--to') { options.to = resolve(argv[index + 1]); index += 1 }
    else if (arg === '--target') { options.target = argv[index + 1]; index += 1 }
    else if (arg === '--check') options.check = true
    else if (arg === '--quiet') options.quiet = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`未知参数 ${arg}`)
  }
  return options
}

/**
 * 降级一段 JS 代码。单独导出是为了让测试能直接跑一个合成样本，不必依赖真实产物。
 *
 * `format` 默认 `esm`：官方入口是 `<script type="module">`，保持模块格式，`import`/`export`
 * 与动态 `import()` 的 specifier 都会原样保留（esbuild 的 transform 不改模块解析）。
 */
export async function downlevelCode(code, filename, target = DEFAULT_TARGET, format = 'esm') {
  const { transformWithEsbuild } = await import('vite')
  const result = await transformWithEsbuild(code, filename, { target, loader: 'js', format, sourcemap: false })
  return result
}

/**
 * 反复降级到不动点。
 *
 * 单趟不一定够：esbuild 为某些语法生成的替身（例如类私有成员降级后的 helper）本身还会被
 * 下一趟继续改写，vendor 包实测要两趟。判据是"这一趟有没有改动"——transform 幂等，输出与
 * 输入逐字节相同就说明没有可降的语法了。
 */
export async function downlevelUntilStable(code, filename, target) {
  let current = code
  let passes = 0
  for (let round = 0; round < 4; round += 1) {
    const result = await downlevelCode(current, filename, target)
    if (result.code === current) return { code: current, passes, warnings: result.warnings ?? [] }
    current = result.code
    passes += 1
  }
  return { code: current, passes, warnings: [], unstable: true }
}

/**
 * 将派生产物中的静态模块和已知的动态模块打成经典脚本。
 * import.meta.url 仍指向各模块原始的同源资源位置，例如语言包旁的静态资源。
 */
async function buildLegacyBundle(root, modulePath) {
  const { build, normalizePath } = await import('vite')
  const entry = resolve(root, modulePath.replace(/^\//u, ''))
  if (!isInside(root, entry) || !entry.endsWith('.js') || !existsSync(entry)) {
    throw new Error('Harness 模块入口不是派生目录中的 JavaScript 文件')
  }
  // 安全边界：仅从已校验的派生目录绑定入口。已知动态导入由 Rollup 内联，
  // 运行期地址由经典分支明确拒绝，避免通过其他脚本加载能力改变原有信任边界。
  const syntheticEntry = '\0dsh-android8-entry'
  const bundleDirectory = dirname(join(root, LEGACY_BUNDLE_FILE))
  const imports = new Map([
    ['dsh:android8-apis', ANDROID8_APIS],
    ['dsh:harness-polyfill', join(root, POLYFILL_FILE)],
    ['dsh:harness-entry', entry],
  ])
  const plugin = {
    name: 'dsh-harness-android8',
    resolveId(id) {
      return id === syntheticEntry ? id : imports.get(id)
    },
    load(id) {
      if (id === syntheticEntry) {
        return [...imports.keys()].map(path => `import ${JSON.stringify(path)}`).join('\n')
      }
    },
    resolveImportMeta(property, { moduleId }) {
      const source = normalizePath(moduleId)
      if (property !== 'url' || !source.startsWith(`${normalizePath(root)}/`)) return null
      const moduleUrl = normalizePath(relative(bundleDirectory, source))
      return `new URL(${JSON.stringify(moduleUrl)}, dshLegacyBundleUrl).href`
    },
    renderDynamicImport() {
      // 已内联的模块由 Rollup 直接生成 Promise。其余导入到此处，保留参数求值但拒绝加载。
      return {
        left: "(function () { return Promise.reject(new Error('当前 WebView 无法加载未随应用打包的客户端模块')) })(",
        right: ')',
      }
    },
    generateBundle(_, files) {
      for (const file of Object.values(files)) {
        if (file.type !== 'chunk') continue
        if (file.imports.length || file.dynamicImports.length) {
          throw new Error('Harness 经典脚本存在外部模块依赖')
        }
        assertClassicModuleSyntax(file.code)
      }
    },
  }
  const result = await build({
    configFile: false,
    root: projectRoot,
    publicDir: false,
    logLevel: 'silent',
    plugins: [plugin],
    build: {
      write: false,
      target: 'chrome58',
      minify: 'esbuild',
      modulePreload: false,
      rollupOptions: {
        input: syntheticEntry,
        onwarn(warning, warn) {
          if (warning.code === 'UNRESOLVED_IMPORT' || warning.code === 'UNRESOLVED_ENTRY') {
            throw new Error(warning.message)
          }
          warn(warning)
        },
        output: {
          format: 'iife',
          inlineDynamicImports: true,
          entryFileNames: LEGACY_BUNDLE_FILE,
          intro: 'var dshLegacyBundleUrl = document.currentScript.src;',
        },
      },
    },
  })
  const chunks = result.output.filter(file => file.type === 'chunk')
  if (chunks.length !== 1 || chunks[0].fileName !== LEGACY_BUNDLE_FILE) {
    throw new Error('Harness 经典入口未生成单一脚本')
  }
  const { code } = chunks[0]
  // 经典脚本解析检查会拦截残余的静态 import/export 和 import.meta。
  new Script(code, { filename: LEGACY_BUNDLE_FILE })
  return code
}

/** 递归列出 `.js`（跳过 `.map`）。 */
async function collect(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.js'))
    .map(entry => join(entry.parentPath, entry.name))
    .sort()
}

function isInside(parent, child) {
  const base = parent.endsWith(sep) ? parent : parent + sep
  return child === parent || child.startsWith(base)
}

function assetReference(value, from, names) {
  if (!/^(?:\.{1,2}\/|\/[^/]|assets\/)/u.test(value)) return value
  const [path] = value.split(/[?#]/u, 1)
  const resolved = path.startsWith('/') ? path.slice(1) : posix.join(posix.dirname(from), path)
  const target = names.get(resolved) ?? (path.startsWith('assets/') ? names.get(path) : undefined)
  if (target === undefined) return value
  return path.slice(0, path.lastIndexOf('/') + 1) + posix.basename(target) + value.slice(path.length)
}

function scriptReferenceParts(code, path, names) {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest)
  const parts = []
  let offset = 0
  function visit(node) {
    // 导入、转导出、Vite 依赖数组和 new URL() 都可能以字面量引用资产。
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const reference = assetReference(node.text, path, names)
      if (reference !== node.text) {
        parts.push(code.slice(offset, node.getStart(source)), [reference])
        offset = node.end
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  parts.push(code.slice(offset))
  return parts
}

function prepareLegacyAssets(scripts) {
  // 对带占位符的模块图计算摘要，让缓存地址随依赖变化，同时避免摘要互相引用。
  const placeholder = '@legacy-hash@'
  const names = new Map()
  for (const path of scripts.keys()) {
    if (path.startsWith('assets/')) names.set(path, path.slice(0, -3) + '-legacy-' + placeholder + '.js')
  }
  const pending = new Map()
  const digest = createHash('sha256')
  for (const [path, code] of scripts) {
    const parts = scriptReferenceParts(code, path, names)
    pending.set(path, parts)
    digest.update(JSON.stringify([path, parts]))
  }
  const suffix = digest.digest('hex').slice(0, 16)
  const finishName = name => name.replace('-legacy-' + placeholder + '.js', '-legacy-' + suffix + '.js')
  for (const [path, name] of names) names.set(path, finishName(name))
  for (const [path, parts] of pending) {
    scripts.set(path, parts.map(part => typeof part === 'string' ? part : JSON.stringify(finishName(part[0]))).join(''))
  }
  return names
}

async function main() {
  let options
  try {
    options = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    console.error(HELP)
    process.exit(2)
  }
  if (options.help) {
    console.log(HELP)
    return
  }
  if (!existsSync(options.from)) {
    console.error(`源目录不存在：${options.from}`)
    console.error('先构建官方前端（cd harness-web && pnpm build）。')
    process.exit(2)
  }
  if (isInside(options.from, options.to)) {
    console.error(`输出目录不能落在源目录里：${options.to}`)
    process.exit(2)
  }

  const sourceFiles = await collect(options.from)
  if (sourceFiles.length === 0) {
    console.error(`源目录里没有 JS 产物：${options.from}`)
    process.exit(2)
  }
  const before = { bytes: 0, floor: 0, hits: new Map() }
  for (const file of sourceFiles) {
    const text = await readFile(file, 'utf8')
    before.bytes += (await stat(file)).size
    const syntax = syntaxFloor(text)
    if (syntax.floor > before.floor) before.floor = syntax.floor
    for (const hit of syntax.hits) {
      const known = before.hits.get(hit.feature.id)
      before.hits.set(hit.feature.id, { feature: hit.feature, count: (known?.count ?? 0) + hit.count })
    }
  }

  if (options.check) {
    console.log(
      `[check] ${sourceFiles.length} 个 JS，${formatBytes(before.bytes)}；` +
        `源产物语法下限 Chromium ${before.floor}，目标 ${options.target}；未写盘。`,
    )
    return
  }

  await rm(options.to, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  await mkdir(dirname(options.to), { recursive: true })
  await cp(options.from, options.to, { recursive: true })

  let afterBytes = 0
  let afterFloor = 0
  const remaining = new Map()
  const failures = []
  const unstable = []
  const multiPass = []
  const scripts = new Map()
  for (const file of sourceFiles) {
    const path = relative(options.from, file).split(sep).join('/')
    const text = await readFile(file, 'utf8')
    try {
      const result = await downlevelUntilStable(text, file, options.target)
      scripts.set(path, result.code)
      afterBytes += Buffer.byteLength(result.code)
      if (result.passes > 1) multiPass.push({ file, passes: result.passes })
      const syntax = syntaxFloor(result.code)
      if (syntax.floor > afterFloor) afterFloor = syntax.floor
      for (const hit of syntax.hits) {
        const known = remaining.get(hit.feature.id)
        remaining.set(hit.feature.id, { feature: hit.feature, count: (known?.count ?? 0) + hit.count })
      }
      /*
       * 判据不是数残留 token（压缩代码里 `??`/`?.` 的同形片段可能出现在字符串或正则字面量
       * 里，数不干净），而是「降级到不动点」：见 downlevelUntilStable。
       */
      if (result.unstable === true) unstable.push(file)
      for (const warning of result.warnings) {
        if (warning.text.includes(options.target)) failures.push(`${file}: ${warning.text}`)
      }
    } catch (error) {
      failures.push(`${file}: ${error.message}`)
    }
  }

  if (failures.length > 0) {
    console.error(`降级失败 ${failures.length} 处：`)
    for (const failure of failures.slice(0, 10)) console.error(`  - ${failure}`)
    process.exit(1)
  }

  const names = prepareLegacyAssets(scripts)
  for (const [path, code] of scripts) {
    const target = names.get(path) ?? path
    await writeFile(join(options.to, target), code, { flag: target === path ? 'w' : 'wx' })
    if (target !== path) await rm(join(options.to, path))
  }

  const indexPath = join(options.to, 'index.html')
  const indexHtml = (await readFile(indexPath, 'utf8')).replace(
    /(\s(?:src|href)\s*=\s*)(["'])([^"']+)\2/giu,
    (attribute, prefix, quote, value) => prefix + quote + assetReference(value, 'index.html', names) + quote,
  )
  const head = /<head\b[^>]*>/iu
  if (!head.test(indexHtml)) throw new Error('派生前端缺少 <head>，无法在启动前加载 WebView 补丁')
  const { html, modulePath, startupCode } = routeLegacyEntry(indexHtml, {
    startupPath: `./${STARTUP_FILE}`,
    legacyPath: `./${LEGACY_BUNDLE_FILE}`,
    legacyStylesPath: `./${LEGACY_STYLES_FILE}`,
    // 设置表单需要同步克隆。早期注入仍未补齐的内核走带有 core-js 的经典入口。
    requireStructuredClone: true,
  })
  const polyfill = readPolyfillScript(await readFile(HARNESS_POLYFILL_SOURCE, 'utf8'))
  await writeFile(join(options.to, POLYFILL_FILE), polyfill, 'utf8')
  const legacyCode = await buildLegacyBundle(options.to, modulePath)
  await writeFile(join(options.to, LEGACY_BUNDLE_FILE), legacyCode, 'utf8')
  await cp(join(projectRoot, 'scripts', LEGACY_STYLES_FILE), join(options.to, LEGACY_STYLES_FILE))
  // 能运行模块的内核也可能缺少布局选择器。两个入口共用 APK 的补丁，布局失败不能阻断启动。
  const layout = await readFile(join(SUPPORT, 'harness-legacy-layout.js'), 'utf8')
  const css = await readFile(join(SUPPORT, 'harness-legacy-layout.css'), 'utf8')
  const startup = `try { ${layout}(${JSON.stringify(css)}); } catch (error) {}\n${startupCode}`
  new Script(startup, { filename: STARTUP_FILE })
  await writeFile(join(options.to, STARTUP_FILE), startup, 'utf8')
  await writeFile(indexPath, html.replace(head, match =>
    `${match}<script data-dsh-webview-early src="./${POLYFILL_FILE}"></script>`,
  ), 'utf8')

  if (!options.quiet) {
    console.log(`源：${options.from}（${sourceFiles.length} 个 JS，${formatBytes(before.bytes)}）`)
    console.log(`输出：${options.to}（模块 ${formatBytes(afterBytes)}，经典脚本 ${formatBytes(Buffer.byteLength(legacyCode))}）`)
    console.log(`体积变化：+${formatBytes(Math.max(0, afterBytes - before.bytes))}`)
    if (before.hits.size > 0) {
      console.log('源产物语法残留：')
      for (const { feature, count } of sortByNeed(before.hits)) {
        console.log(`  ${feature.syntax}（需 Chromium ${feature.need}）命中 ${count}`)
      }
    }
  }
  console.log(
    `降级完成：源产物语法下限 Chromium ${before.floor}；输出已到 ${options.target} 的不动点` +
      (remaining.size > 0 ? `（残余字样最高需求 ${afterFloor}，见下）` : '（无残余字样）'),
  )
  if (remaining.size > 0) {
    console.log('仍能数到的语法字样（多为字符串/正则里的同形片段；以「第二遍转换是否改动」为准）：')
    for (const { feature, count } of sortByNeed(remaining)) {
      console.log(`  ${feature.syntax}（需 Chromium ${feature.need}）命中 ${count}`)
    }
  }
  if (unstable.length > 0) {
    console.log(`未降级到位 ${unstable.length} 个文件（4 趟转换后仍在改动）：`)
    for (const file of unstable.slice(0, 10)) console.log(`  - ${file}`)
    process.exitCode = 1
  }
  if (multiPass.length > 0 && !options.quiet) {
    console.log(`需要多趟转换的文件 ${multiPass.length} 个（正常现象，esbuild 的替身本身就还能再降）：`)
    for (const entry of multiPass.slice(0, 5)) console.log(`  - ${entry.file}（${entry.passes} 趟）`)
  }
  console.log('下一步：node scripts/webview-compat-scan.mjs --baseline android10-stock ' + options.to)
}

function sortByNeed(map) {
  return [...map.values()].sort((left, right) => right.feature.need - left.feature.need)
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
