#!/usr/bin/env node
// 运行时去重检查：确认带 Symbol 的 dsh 服务包在依赖树里只有一份物理副本。
//
// 为什么必须只有一份：
//   @deepseek-ai/dsh-tools 导出 `TOOL_RUNTIME_SCHEDULER = Symbol('@deepseek-ai/dsh-tools.scheduler')`，
//   dsh 的 ToolRuntime 服务用这个 Symbol 作为 key 把调度器挂进 cordis 注册表，
//   dsh-agent-loop 再用 `ctx.tools[TOOL_RUNTIME_SCHEDULER].prepare(...)` 取回来。
//   Symbol 是**每个物理模块副本各造一个**：树里只要存在两份 dsh-tools，两边的 Symbol
//   就不相等，取到的就是 undefined，每次工具调用都会在 '.prepare' 上抛
//   `Cannot read properties of undefined (reading 'prepare')`。
//   同一个包名出现两个不同 version，或者同一 version 因为 peer 组合不同被 pnpm 拆成
//   两个虚拟store条目，都会造成两份物理副本，因此两种都要判失败。
//
// 用法：
//   node scripts/check-runtime-dedupe.mjs                    # 默认检查 scripts/runtime-profile
//   node scripts/check-runtime-dedupe.mjs /tmp/dsh-root      # 检查已构建的运行时根目录
//   node scripts/check-runtime-dedupe.mjs --list <root>      # 额外打印全部物理副本清单
//
// 退出码：0 = 每个包都恰好一份；1 = 缺包或存在重复副本。
// 仅使用 Node 内置能力，不引第三方依赖。

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

// 通过 Symbol 在 cordis 注册表里挂服务的包：任何一份多余副本都会让 Symbol 身份失配。
const GUARDED_PACKAGES = [
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-attachment',
  '@deepseek-ai/dsh-system-prompt',
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-scope',
  '@deepseek-ai/dsh-session',
  '@deepseek-ai/dsh-agent',
  '@deepseek-ai/dsh-fs',
  '@deepseek-ai/dsh-jobs',
]

const isDirectory = dir => lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === true
const directories = dir => readdirSync(dir, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)

/** 只走包目录及其 node_modules。符号链接和 Windows 联接是引用，包本体在其物理位置计数。 */
function collectCopies(root) {
  const found = new Map(GUARDED_PACKAGES.map(name => [name, []]))

  function visitPackage(modules, name) {
    const packageDir = path.join(modules, name)
    if (found.has(name)) {
      const manifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
      if (typeof manifest.version !== 'string' || !manifest.version) {
        throw new Error(`服务包缺少版本号：${packageDir}`)
      }
      found.get(name).push({ version: manifest.version, packageDir })
    }
    visitModules(path.join(packageDir, 'node_modules'))
  }

  function visitModules(modules) {
    if (!isDirectory(modules)) return
    for (const entry of directories(modules)) {
      if (entry === '.pnpm') {
        const store = path.join(modules, entry)
        for (const slot of directories(store)) {
          // node_modules 用于公共依赖，其余目录存放单个版本与 peer 组合。
          const target = path.join(store, slot)
          visitModules(slot === 'node_modules' ? target : path.join(target, 'node_modules'))
        }
      } else if (entry.startsWith('@')) {
        for (const child of directories(path.join(modules, entry))) visitPackage(modules, entry + '/' + child)
      } else if (!entry.startsWith('.')) {
        visitPackage(modules, entry)
      }
    }
  }

  visitModules(path.join(root, 'node_modules'))
  const plugins = path.join(root, 'plugins')
  if (isDirectory(plugins)) {
    for (const plugin of directories(plugins)) visitModules(path.join(plugins, plugin, 'node_modules'))
  }
  return found
}

const main = () => {
  const argv = process.argv.slice(2)
  const listAll = argv.includes('--list')
  const positional = argv.filter(arg => !arg.startsWith('--'))
  const input = path.resolve(positional[0] ?? path.join(import.meta.dirname, 'runtime-profile'))
  const modules = path.basename(input) === '.pnpm' ? path.dirname(input) : input
  const root = path.basename(modules) === 'node_modules' ? path.dirname(modules) : modules

  if (!existsSync(input)) {
    console.error(`检查目录不存在：${input}`)
    process.exit(1)
  }

  const found = collectCopies(root)
  console.log(`检查根目录：${root}`)

  const failures = []
  for (const name of GUARDED_PACKAGES) {
    const copies = found.get(name)
    const versions = [...new Set(copies.map(copy => copy.version))]
    if (copies.length === 0) {
      failures.push({ name, copies, versions })
      console.log(`  缺失  ${name}（不在本依赖树中）`)
      continue
    }
    const versionSummary = versions.map(v => v ?? '<无法读取>').join(', ')
    if (copies.length === 1) {
      console.log(`  OK    ${name}  1 份  版本 ${versionSummary}`)
      continue
    }
    failures.push({ name, copies, versions })
    console.log(`  重复! ${name}  ${copies.length} 份  版本 ${versionSummary}`)
  }

  if (failures.length > 0) {
    console.error('')
    console.error('运行时要求每个 dsh 服务包恰有一份物理副本。以下包未通过检查。')
    for (const { name, copies, versions } of failures) {
      console.error(`  ${name}：${copies.length} 份物理副本，${versions.length} 个不同版本`)
      for (const copy of copies) {
        console.error(`    - 版本 ${copy.version ?? '<无法读取>'}  ${copy.packageDir}`)
      }
    }
    process.exit(1)
  }

  if (listAll) {
    console.log('')
    console.log('=== 物理副本清单 ===')
    for (const name of GUARDED_PACKAGES) {
      for (const copy of found.get(name)) {
        console.log(`  ${name}@${copy.version ?? '<无法读取>'}  ${copy.packageDir}`)
      }
    }
  }

  console.log('')
  console.log(`通过：${GUARDED_PACKAGES.length} 个带 Symbol 的服务包各自只有一份物理副本。`)
}

main()
