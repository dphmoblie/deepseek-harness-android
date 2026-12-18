import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { Script } from 'node:vm'
import { transformWithEsbuild } from 'vite'
import { assertClassicModuleSyntax } from '../legacy-webview-entry.mjs'
import { syntaxFloor } from '../webview-compat-contract.mjs'

const destination = process.argv[2]
if (!destination) throw new Error('请提供安卓协同面板的输出路径')

const source = new URL('./dsh-plugin/client-ui.mjs', import.meta.url)
const client = await readFile(source, 'utf8')
const registration = /(__ModuleLoader__\.load\(\{\s*id: )'@deepseek-harness\/dsh-companion'/u
if (!registration.test(client)) throw new Error('找不到协同面板的模块注册标识')

// 保留单一面板源，移动端仅替换模块注册标识并降级到安卓经典入口的语法基线。
const input = client.replace(registration, "$1'@deepseek-harness/dsh-mobile-shizuku'")
const { code } = await transformWithEsbuild(input, 'companion-client.js', {
  target: 'chrome58', loader: 'js', sourcemap: false,
})
new Script(code, { filename: 'companion-client.js' })
assertClassicModuleSyntax(code)
const { hits } = syntaxFloor(code, 58)
const incompatible = hits.filter(({ feature }) => feature.need > 58)
if (incompatible.length > 0) {
  throw new Error(`安卓协同面板含旧 WebView 不支持的语法：${incompatible.map(({ feature }) => feature.id).join('、')}`)
}

const output = resolve(destination)
await mkdir(dirname(output), { recursive: true })
await writeFile(output, code, 'utf8')
