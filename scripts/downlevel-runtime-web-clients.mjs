#!/usr/bin/env node
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { lstat, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import { transformWithEsbuild } from 'vite'
import { assertClassicModuleSyntax } from './legacy-webview-entry.mjs'

const HOST = '@deepseek-ai/dsh-host-webserver'
const BOOTSTRAP = '@deepseek-ai/dsh-client-modules'
const SESSION_CONTROLLER = '@deepseek-ai/dsh-api-session-controller'
const FILE_UPLOAD = '@deepseek-ai/dsh-client-file-upload'
const SETTINGS_MODELS = '@deepseek-ai/dsh-client-ui-settings-models'
const TARGET = 'chrome58'
const EARLY_SCRIPT = '<script data-dsh-webview-early src="./dsh-webview-polyfill.js"></script>'
const READY_CALL = '(globalThis.__DSH_BOOT_READY__ ??= Promise.withResolvers()).resolve()'
const LEGACY_READY = `(function () {
  var ready = window.__DSH_BOOT_READY__;
  if (ready == null) {
    var resolveReady, rejectReady;
    var promise = new Promise(function (resolve, reject) { resolveReady = resolve; rejectReady = reject; });
    ready = window.__DSH_BOOT_READY__ = { promise: promise, resolve: resolveReady, reject: rejectReady };
  }
  ready.resolve();
}())`
const HEAD_INSERT = 'out = open === null ? `${head}${out}` : splice(out, open.index + open[0].length, head);'
const HEAD_INSERT_COMPAT = `if (open === null) {
      out = \`${'${head}'}${'${out}'}\`;
    } else {
      const start = open.index + open[0].length;
      const earlyScript = ${JSON.stringify(EARLY_SCRIPT)};
      const insertAt = out.startsWith(earlyScript, start) ? start + earlyScript.length : start;
      out = splice(out, insertAt, head);
    }`
const CLASSIC_WRAPPER = '// 已按 Chromium 58 语法构建，作用域与同一响应中的其他客户端文件隔离。\n'
const INCREMENT_FORK_NUMBER = `function dshIncrementForkNumber(text) {
  var digits = text.replace(/^0+(?=\\d)/, '').split('');
  var index = digits.length - 1;
  while (index >= 0 && digits[index] === '9') {
    digits[index] = '0';
    index -= 1;
  }
  if (index < 0) digits.unshift('1');
  else digits[index] = String(Number(digits[index]) + 1);
  return digits.join('');
}\n`

async function entries(dir) {
  // 跳过物理依赖树中的符号链接，包括指向工作区其他目录的联接。
  const info = await lstat(dir).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!info?.isDirectory() || info.isSymbolicLink()) return []
  const children = await readdir(dir, { withFileTypes: true })
  return children.filter(child => child.isDirectory() && !child.isSymbolicLink())
}

async function* packageDirectories(nodeModules) {
  for (const child of await entries(nodeModules)) {
    const path = join(nodeModules, child.name)
    if (child.name === '.pnpm') {
      for (const physical of await entries(path)) {
        if (!physical.name.startsWith('.')) yield* packageDirectories(join(path, physical.name, 'node_modules'))
      }
    } else if (!child.name.startsWith('.')) {
      const packages = child.name.startsWith('@')
        ? (await entries(path)).map(scoped => join(path, scoped.name))
        : [path]
      for (const pkg of packages) {
        yield pkg
        yield* packageDirectories(join(pkg, 'node_modules'))
      }
    }
  }
}

async function packageFile(packageDirectory, source) {
  // 安全边界：包只可声明包内真实文件。物理路径必须与词法路径一致，父目录也不能经过链接。
  if (typeof source !== 'string' || !/^\.\/(?:[\w.-]+\/)*[\w.-]+$/u.test(source)) {
    throw new Error('运行时客户端文件必须声明为包内相对路径')
  }
  const path = resolve(packageDirectory, source)
  const local = relative(packageDirectory, path)
  if (!local || isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`)) {
    throw new Error('运行时客户端文件越出包目录')
  }
  const info = await lstat(path)
  if (!info.isFile() || await realpath(path) !== path) throw new Error('运行时客户端文件必须是包内真实文件')
  return { path, mode: info.mode & 0o777 }
}

function replaceOnce(source, before, after, label) {
  const start = source.indexOf(before)
  if (start < 0 || source.indexOf(before, start + before.length) >= 0) {
    throw new Error(`Harness 服务器启动模板已变更，无法适配 ${label}`)
  }
  return source.slice(0, start) + after + source.slice(start + before.length)
}

export function patchServer(source) {
  // 若已处理，验证两个替换均在，允许发布流程重新执行此步骤。
  const ready = LEGACY_READY.replaceAll('\n', ' ')
  if (source.includes(ready) && source.includes(HEAD_INSERT_COMPAT)) return source
  return replaceOnce(replaceOnce(source, READY_CALL, ready, '启动完成信号'),
    HEAD_INSERT, HEAD_INSERT_COMPAT, '早期补丁顺序')
}

function adaptForkNumber(source) {
  if (!/\bBigInt\((?:ascii|fullWidth)\[2\]\)\s*\+\s*1n\b/u.test(source)) return source
  // 会话分叉编号的取值仍是任意长度的非负整数，保留 BigInt 原有的精度和前导零处理。
  return INCREMENT_FORK_NUMBER + source.replace(/\bBigInt\((ascii|fullWidth)\[2\]\)\s*\+\s*1n\b/gu,
    (_, group) => `dshIncrementForkNumber(${group}[2])`)
}

export function adaptUploadWorker(source) {
  // 文件上传把函数本体序列化到独立线程。展开属性的转换辅助函数在那个线程不可见。
  // 发布包同时存在带缩进与紧凑格式。允许引号和空白变化，仍要求进度字段和条件逐一匹配。
  const before = /\bscope\.postMessage\(\{\s*kind:\s*(["'\x60])progress\1,\s*loaded:\s*progress\.loaded,\s*\.\.\.progress\.lengthComputable\s*\?\s*\{\s*total:\s*progress\.total\s*\}\s*:\s*\{\s*\}\s*,?\s*\}\);?/gu
  if ([...source.matchAll(before)].length !== 1) {
    throw new Error('Harness 上传线程的进度代码已变更，需重新核对兼容转换')
  }
  return source.replace(before, `const update = { kind: "progress", loaded: progress.loaded };
          if (progress.lengthComputable) update.total = progress.total;
          scope.postMessage(update);`)
}

const welcomeSave = readFileSync(new URL(
  '../android/app/src/main/assets/support/harness-welcome-save.js', import.meta.url,
), 'utf8').trim()

/** 仅替换确认写入；成功仍交给原有逻辑回读确认版本。兼容已转换过语法的旧客户端。 */
export function adaptWelcomeNotice(source) {
  if (source.includes('dshSaveWelcomeNotice.call(this)')) return source
  const save = /try\s*\{\s*await this\.scope\.set\(WELCOME_NOTICE_ACK_FIELD,\s*WELCOME_NOTICE_VERSION\);?\s*\}\s*/u
  // 上一版转换已处理抛错但没有超时，仅兼容其明确的错误分支，不吞掉上游新增逻辑。
  const previousCatch = /catch\s*\(error\)\s*\{\s*this\.store\.update\(\(?state\)?\s*=>\s*\{\s*state\.status\s*=\s*"error";\s*state\.error\s*=\s*"welcome_save_failed";\s*\}\);\s*return false;\s*\}\s*/u
  const cleanup = /finally\s*\{\s*this\.saving\s*=\s*false;?\s*\}/u
  const before = new RegExp(`${save.source}(?:${previousCatch.source})?${cleanup.source}`, 'gu')
  if ([...source.matchAll(before)].length !== 1) {
    throw new Error('Harness 预览版确认流程已变更，需重新核对兼容转换')
  }
  return source.replace(before, () => `${welcomeSave}\nif (!await dshSaveWelcomeNotice.call(this)) return false;`)
}

async function lowerClient(source, path, packageName) {
  if (source.startsWith(CLASSIC_WRAPPER)) {
    // 已转换过语法的旧产物也要补一次，重复构建不再改写。
    if (packageName === SETTINGS_MODELS) {
      source = adaptWelcomeNotice(source)
    }
    new Script(source, { filename: path })
    assertClassicModuleSyntax(source)
    return source
  }
  if (!source.includes('window.__ModuleLoader__.load(')) {
    throw new Error('运行时客户端没有声明浏览器模块注册')
  }
  let input = source
  if (packageName === SESSION_CONTROLLER) input = adaptForkNumber(input)
  if (packageName === FILE_UPLOAD) input = adaptUploadWorker(input)
  if (packageName === SETTINGS_MODELS) input = adaptWelcomeNotice(input)
  // 先验证输入，避免 esbuild 把不可用的 import() 变成浏览器也无法执行的 require()。
  assertClassicModuleSyntax(input)
  const { code, warnings } = await transformWithEsbuild(input, path, { loader: 'js', target: TARGET })
  if (warnings.length) throw new Error(warnings[0].text)
  // 服务端可能把多个客户端文件合并成一个响应，转换器的辅助函数不能共享顶层变量。
  const wrapped = `${CLASSIC_WRAPPER}(function () {\n${code}\n})();\n`
  new Script(wrapped, { filename: path })
  return wrapped
}

async function replaceFile({ path, mode, output }) {
  // pnpm 安装的原文件可能是缓存的硬链接。原子换成新文件，避免写回缓存。
  const temporary = join(dirname(path), `.dsh-web-client-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, output, { flag: 'wx', mode })
    await rename(temporary, path)
  } finally {
    await unlink(temporary).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
  }
}

async function main(args) {
  const check = args.includes('--check')
  const positional = args.filter(arg => arg !== '--check')
  if (positional.length !== 1 || positional[0].startsWith('-')) {
    throw new Error('用法：node scripts/downlevel-runtime-web-clients.mjs [--check] <运行时准备目录>')
  }

  const root = await realpath(resolve(positional[0]))
  const files = new Map()
  let clients = 0
  let servers = 0
  let bootstrapFound = false
  for await (const dir of packageDirectories(join(root, 'node_modules'))) {
    const { path: manifestPath } = await packageFile(dir, './package.json')
    const pkg = JSON.parse(await readFile(manifestPath, 'utf8'))
    const isServer = pkg.name === HOST
    const isClient = pkg.dsh?.client?.platform === 'web'
    if (!isServer && !isClient) continue
    const exported = pkg.exports?.['./client']
    const source = isServer ? './lib/index.js' : (typeof exported === 'string' ? exported : exported?.default)
    if (typeof source !== 'string' || !source.endsWith('.js')) {
      throw new Error(`${pkg.name} 缺少运行时客户端 JavaScript 入口`)
    }
    const file = await packageFile(dir, source)
    if (files.has(file.path)) continue
    const original = await readFile(file.path, 'utf8')
    try {
      const output = isServer ? patchServer(original) : await lowerClient(original, file.path, pkg.name)
      files.set(file.path, { ...file, output, changed: original !== output })
    } catch (error) {
      throw new Error(`${pkg.name} 客户端兼容转换失败：${error.message}`, { cause: error })
    }
    if (isServer) servers += 1
    else clients += 1
    if (pkg.name === BOOTSTRAP) bootstrapFound = true
  }
  if (!clients || !servers || !bootstrapFound) throw new Error('运行时依赖树缺少 Web 服务器或浏览器启动客户端')
  const changes = [...files.values()].filter(file => file.changed)
  if (!check) {
    for (const file of changes) await replaceFile(file)
  }
  console.log(`WebView 兼容转换：${clients} 个客户端、${servers} 个服务器模板，${changes.length} 项${check ? '待更新（只读检查）' : '已更新'}`)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
