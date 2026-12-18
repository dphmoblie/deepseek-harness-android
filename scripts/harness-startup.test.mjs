import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'

const dir = new URL('../android/app/src/main/java/io/deepseekharness/mobile/', import.meta.url)
function script(name) {
  const src = readFileSync(new URL(`${name}.kt`, dir), 'utf8')
  const match = /const val SCRIPT(?:\s*:\s*String)?\s*=\s*"""([\s\S]*?)"""/u.exec(src)
  assert.ok(match)
  return match[1]
}
const diagnostics = script('HarnessDiagnostics')
const readiness = script('HarnessInputReadiness')
const local = 'http://127.0.0.1:3187/'
const mux = 'ws://127.0.0.1:3187/api/remote.mux'

function fixture(t, url = local) {
  const { window } = new JSDOM('<div data-phase="hero"><div data-composer-input role="textbox"></div></div>', {
    url, runScripts: 'outside-only', pretendToBeVisual: true,
  })
  t.after(() => window.close())
  const pending = new Map()
  window.setTimeout = (fn, delay) => { pending.set(fn, delay); return fn }
  window.clearTimeout = fn => pending.delete(fn)
  class Socket extends window.EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSING = 2
    readyState = 0
    closes = 0
    constructor(url) { super(); this.url = url }
    close() { this.closes++; this.readyState = 3; this.dispatchEvent(new window.Event('close')) }
  }
  window.WebSocket = Socket
  window.eval(diagnostics)
  window.eval(diagnostics)
  return { window, pending, fire() { for (const callback of [...pending.keys()]) callback() } }
}

for (const state of [0, 1]) {
  test(`本机首次连接未收到任何帧时只回收一次，状态 ${state}`, t => {
    const { window, pending, fire } = fixture(t)
    const first = new window.WebSocket(mux)
    first.readyState = state
    if (state) first.dispatchEvent(new window.Event('open'))
    let retry
    first.addEventListener('close', () => { retry = new window.WebSocket(mux) })
    assert.deepEqual([...pending.values()], [3500])
    fire()
    assert.equal(first.closes, 1)
    assert.equal(pending.size, 0)
    fire()
    assert.equal(retry.closes, 0)
  })
}

test('已打开但无首帧且对端不回复关闭时，立即通知官方传输层失败，重试连接不再干预', t => {
  const { window, pending, fire } = fixture(t)
  const first = new window.WebSocket(mux)
  first.readyState = window.WebSocket.OPEN
  first.close = () => { first.readyState = window.WebSocket.CLOSING }
  const retries = []
  first.addEventListener('error', () => { retries.push(new window.WebSocket(mux)) })
  fire()
  assert.equal(retries.length, 1)
  assert.equal(pending.size, 0)
  first.dispatchEvent(new window.Event('close'))
  fire()
  assert.equal(retries.length, 1)
  assert.equal(retries[0].closes, 0)
})

test('已收帧、切后台、离开页面或已关闭时撤销监测，不重启连接', t => {
  for (const type of ['message', 'visibilitychange', 'pagehide', 'close']) {
    const { window, pending, fire } = fixture(t)
    const ws = new window.WebSocket(mux)
    ws.readyState = 1
    const target = type === 'pagehide' ? window : type === 'visibilitychange' ? window.document : ws
    target.dispatchEvent(new window.Event(type))
    assert.equal(pending.size, 0)
    fire()
    assert.equal(ws.closes, 0)
  }
})

test('只拦截前台同源的精确本机连接，外部和其他端点不受影响', t => {
  for (const url of [local, 'https://example.invalid/']) {
    const { window, pending, fire } = fixture(t, url)
    const addresses = [mux + '?other', mux + '/nested', mux.replace('3187', '3188'), mux.replace('ws:', 'wss:')]
    if (url !== local) addresses.push(mux)
    for (const address of addresses) assert.equal(new window.WebSocket(address).closes, 0)
    Object.defineProperty(window.document, 'visibilityState', { value: 'hidden' })
    const hidden = new window.WebSocket(mux)
    assert.equal(pending.size, 0)
    fire()
    assert.equal(hidden.closes, 0)
  }
})

test('输入框需要真实编辑能力且命中区域未被遮挡，探测不改变焦点、草稿或工作区限制', t => {
  const { window } = fixture(t)
  const { document } = window
  const n = document.querySelector('[data-composer-input]')
  n.textContent = '未发送的草稿'
  n.getBoundingClientRect = () => ({ width: 90, height: 20, left: 5, top: 5 })
  document.elementFromPoint = () => n
  Object.defineProperty(n, 'isContentEditable', { get: () => n.getAttribute('contenteditable') === 'true' })
  assert.equal(window.eval(readiness), false)
  n.setAttribute('contenteditable', 'true')
  assert.equal(window.eval(readiness), true)
  n.parentElement.setAttribute('inert', '')
  assert.equal(window.eval(readiness), false)
  n.parentElement.removeAttribute('inert')
  n.setAttribute('aria-disabled', 'true')
  assert.equal(window.eval(readiness), false)
  n.removeAttribute('aria-disabled')
  document.elementFromPoint = () => document.body
  assert.equal(window.eval(readiness), false)
  assert.equal(n.textContent, '未发送的草稿')
  assert.equal(document.activeElement, document.body)
})
