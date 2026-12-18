import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

const support = resolve(import.meta.dirname, '../android/app/src/main/assets/support')
const layout = readFileSync(resolve(support, 'harness-legacy-layout.js'), 'utf8')
const css = readFileSync(resolve(support, 'harness-legacy-layout.css'), 'utf8')
const script = `${layout}(${JSON.stringify(css)});`
const columns = '<aside><button class="v_toggle">开关</button></aside><main></main><div data-rightbar-col></div><div data-shell-overlay></div>'
const navigation = '<nav class="v_nav"><div class="v_navList"></div></nav>'

function page(t, markup, features = {}) {
  const { window } = new JSDOM(`<!doctype html><body>${markup}</body>`, { runScripts: 'outside-only' })
  t.after(() => window.close())
  window.CSS = { supports: name => Boolean(features[name]) }
  const run = () => window.eval(script)
  return { window, document: window.document, run }
}

test('新内核不写标记，不装观察器。仅缺混色时只补主题', t => {
  for (const color of [true, false]) {
    const { window, document, run } = page(t, `<div>${columns}</div>`, {
      'selector(:has(> *))': true, color, height: true,
    })
    window.MutationObserver = class { constructor() { assert.fail('无需观察布局') } }
    run()
    assert.equal(document.querySelector('[data-dsh-legacy-frame]'), null)
    assert.equal(document.documentElement.hasAttribute('data-dsh-legacy-colors'), !color)
    assert.equal(document.querySelectorAll('style').length, color ? 0 : 1)
  }
})

test('旧内核只给同层左右栏打标，重复注入不叠加，切换上游抽屉时及时撤掉', async t => {
  const { window, document, run } = page(t, `<div id="frame">${columns}</div>
    <div id="nested"><div data-shell-overlay></div><section><div data-rightbar-col></div></section></div>`)
  let observers = 0
  window.CSS = undefined
  window.MutationObserver = class extends window.MutationObserver {
    constructor(callback) { super(callback); observers++ }
  }
  run()
  run()
  assert.equal(observers, 1)
  assert.equal(document.querySelectorAll('style').length, 1)
  assert.equal(document.querySelector('style').textContent, css)
  const frame = document.getElementById('frame')
  assert.deepEqual([...document.querySelectorAll('[data-dsh-legacy-frame]')], [frame])
  frame.setAttribute('data-sidebar-drawer', '')
  frame.insertAdjacentHTML('afterbegin', '<div data-sidebar-mask></div>')
  await Promise.resolve()
  assert.equal(frame.hasAttribute('data-dsh-legacy-frame'), false)
  frame.firstElementChild.remove()
  frame.removeAttribute('data-sidebar-drawer')
  await Promise.resolve()
  assert.equal(frame.hasAttribute('data-dsh-legacy-frame'), true)
  frame.querySelector('[data-shell-overlay]').remove()
  await Promise.resolve()
  assert.equal(frame.hasAttribute('data-dsh-legacy-frame'), false)
  document.body.innerHTML = '<div id="new"><aside></aside><main></main><i data-side="sidebar"></i><i data-side="rightbar"></i></div>'
  await Promise.resolve()
  assert.equal(document.querySelector('[data-dsh-legacy-frame]').id, 'new')
})

test('设置弹窗延迟挂载和复用时同步标记，不改变确认框或外层弹窗', async t => {
  const { document, run } = page(t, '<div role="dialog" id="outer"><div class="v_overlay"><div role="dialog" id="panel"></div></div></div>')
  run()
  const panel = document.getElementById('panel')
  const overlay = panel.parentElement
  assert.equal(document.querySelector('[data-dsh-legacy-settings]'), null)
  for (const body of ['<div class="v_content"><div class="v_options"></div></div>', '<div class="v_options"></div>']) {
    panel.innerHTML = navigation + body
    await Promise.resolve()
    assert.deepEqual([...document.querySelectorAll('[data-dsh-legacy-settings]')], [panel])
    assert.ok(overlay.hasAttribute('data-dsh-legacy-settings-overlay'))
    panel.textContent = '确认操作'
    await Promise.resolve()
    assert.equal(document.querySelector('[data-dsh-legacy-settings]'), null)
    assert.equal(overlay.hasAttribute('data-dsh-legacy-settings-overlay'), false)
  }
})

test('旧布局不依赖高级选择器、混色或动态视口，右栏关闭时不能盖住会话', () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//gu, '')
  assert.doesNotMatch(rules, /:(?:has|is|where)\(|color-mix\(|^\s*inset\s*:/mu)
  assert.match(rules, /\[data-dsh-legacy-frame\]\s*\{[^}]*0px minmax\(0, 1fr\) 0px !important/u)
  assert.match(rules, /\[data-sidebar-collapsed\]\[data-rightbar-fullscreen\] > :first-child,[^{]+\{\s*display: none !important/u)
  assert.match(rules, /\[class\*='_navList'\]\s*\{[^}]*flex-direction: row !important;[^}]*overflow-x: auto/u)
  for (const line of rules.split('\n').filter(line => line.includes('_surface_'))) {
    assert.match(line, /\[data-rightbar-(?:fullscreen|collapsed='false')\]/u)
  }
})
