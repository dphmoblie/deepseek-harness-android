import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

const script = path.join(import.meta.dirname, 'check-runtime-dedupe.mjs')
const guarded = ['tools', 'llm', 'attachment', 'system-prompt', 'base', 'scope', 'session', 'agent', 'fs', 'jobs']

function addPackage(modules, name) {
  const pkg = path.join(modules, '@deepseek-ai', 'dsh-' + name)
  mkdirSync(pkg, { recursive: true })
  writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-' + name, version: '1.0.0' }))
  return pkg
}

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-dedupe-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function scan(input) {
  return spawnSync(process.execPath, [script, '--list', input], { encoding: 'utf8' })
}

test('isolated 安装按虚拟条目内的包本体计数，引用同一包的链接只算一次', t => {
  const root = fixture(t)
  const store = path.join(root, 'node_modules', '.pnpm')
  for (const [index, name] of guarded.entries()) {
    const pkg = addPackage(path.join(store, 'slot-' + index, 'node_modules'), name)
    const scope = path.join(root, 'node_modules', '@deepseek-ai')
    mkdirSync(scope, { recursive: true })
    symlinkSync(pkg, path.join(scope, 'dsh-' + name), 'junction')
  }
  const ok = scan(store)
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  addPackage(path.join(store, 'same-version-other-peer', 'node_modules'), 'tools')
  const duplicate = scan(root)
  assert.equal(duplicate.status, 1)
  assert.match(duplicate.stderr, /dsh-tools：2 份物理副本/)
})

test('hoisted 安装同时核对根、包的嵌套依赖与移动插件工作区', t => {
  const root = fixture(t)
  const modules = path.join(root, 'node_modules')
  // hoisted 安装仍可能保留 .pnpm 元数据目录。
  mkdirSync(path.join(modules, '.pnpm'), { recursive: true })
  for (const name of guarded) addPackage(modules, name)
  const ok = scan(modules)
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  addPackage(path.join(modules, '@vendor', 'wrapper', 'node_modules'), 'tools')
  addPackage(path.join(root, 'plugins', 'dsh-mobile-shizuku', 'node_modules'), 'scope')
  const duplicate = scan(modules)
  assert.equal(duplicate.status, 1)
  assert.match(duplicate.stderr, /dsh-tools：2 份物理副本/)
  assert.match(duplicate.stderr, /dsh-scope：2 份物理副本/)
})

test('缺少受检服务包时退出失败', t => {
  const root = fixture(t)
  for (const name of guarded.slice(1)) addPackage(path.join(root, 'node_modules'), name)
  const missing = scan(root)
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /dsh-tools：0 份物理副本/)
})
