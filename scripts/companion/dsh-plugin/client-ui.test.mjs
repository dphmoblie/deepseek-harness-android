import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Script } from 'node:vm'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { pairQrPng } from './gateway/pair-qr.mjs'

const client = new Script(await readFile(new URL('./client-ui.mjs', import.meta.url), 'utf8'))
const invitation = 'dsh-companion:' + 'a'.repeat(720)
const qr = pairQrPng(invitation)

async function mount(t, { platform = 'windows', tracked = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 })
  const dom = new JSDOM('<div id="root"></div>')
  const { window } = dom
  const { document } = window
  globalThis.window = window
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const root = createRoot(document.querySelector('#root'))
  const calls = []
  const pending = new Map()
  const peers = []
  const status = { platform, online: true, can_offer: true, ...(tracked && { offer_id: null }) }
  const offer = { invitation, expires_at: Date.now() + 5_000, qr_png: qr, ...(tracked && { offer_id: randomUUID() }) }
  let panel
  let dispose
  t.after(async () => {
    await act(() => root.unmount())
    dispose?.()
    window.close()
    delete globalThis.window
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  })

  // 用真实 React 面板与 DSH 插槽入口，模拟宿主的 RPC 回执和浏览器顶层对话框。
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
  window.HTMLDialogElement.prototype.close = function () { this.open = false }
  window.__ModuleLoader__ = { load({ factory }) {
    factory(() => React).apply({
      effect(fn) { dispose = fn() },
      slots: {
        inject(name, install) { if (name === 'main') install().next() },
        register(slot, component) { panel = React.createElement(component, slot.inject()) },
      },
      connection: { rpc: { async call(_path, _route, { args: { method } }, signal) {
        calls.push(method)
        if (tracked && method === 'gateway.pair.offer') status.offer_id = offer.offer_id
        const results = {
          'gateway.status': { ...status },
          'gateway.peers': { peers: peers.slice() }, 'gateway.pair.offer': { ...offer },
        }
        // 返回请求发出时的快照，模拟已取消请求仍迟到的宿主。
        const wait = pending.get(method)
        if (wait) {
          pending.delete(method)
          wait.signal = signal
          await wait.promise
        }
        return { ok: true, value: { ok: true, result: results[method] } }
      } } },
    })
  } }
  client.runInNewContext({ window, document, Date, setTimeout, clearTimeout, AbortController })
  await act(async () => root.render(panel))
  const button = label => [...document.querySelectorAll('button')].find(item => item.textContent === label)
  return {
    document, calls, peers, offer, status, button,
    defer(method) {
      const wait = Promise.withResolvers()
      pending.set(method, wait)
      return wait
    },
    click: label => act(async () => button(label).click()),
    tick: ms => act(async () => t.mock.timers.tick(ms)),
  }
}

test('生成配对邀请直接显示原图，关闭重开不换码，到期清理对话框和邀请', async t => {
  const { document, click, calls, tick, button } = await mount(t)
  await click('生成配对邀请')
  const image = () => document.querySelector('dialog[open] img')
  assert.ok(image()?.src === qr)
  assert.equal(document.querySelector('input[type=password]').value, invitation)
  await click('关闭')
  assert.equal(image(), null)
  await click('显示配对二维码')
  assert.ok(image()?.src === qr)
  assert.equal(calls.filter(name => name === 'gateway.pair.offer').length, 1)
  await tick(5_000)
  assert.equal(document.querySelector('dialog, img, input[type=password]'), null)
  assert.equal(button('显示配对二维码'), undefined)
  assert.equal(button('复制邀请'), undefined)
  assert.match(document.body.textContent, /邀请已过期/u)
  const count = calls.length
  await tick(4_000)
  assert.equal(calls.length, count)
})

test('配对码优先展示原图，按可用窗口整模块缩放，不受窄侧栏限制', async t => {
  const { document, click } = await mount(t)
  const window = document.defaultView
  document.querySelector('.dsh-companion-page').style.width = '240px'
  await click('生成配对邀请')
  const image = document.querySelector('dialog[open] img')
  Object.defineProperty(image, 'naturalWidth', { value: 452 })
  image.dispatchEvent(new window.Event('load'))
  assert.equal(image.style.width, '452px')
  window.innerWidth = 640
  window.innerHeight = 480
  window.dispatchEvent(new window.Event('resize'))
  assert.equal(image.style.width, '339px')
  window.innerWidth = 320
  window.dispatchEvent(new window.Event('resize'))
  assert.equal(image.style.width, '320px')
})

test('配对成功后收起二维码，刷新已配对列表并停止轮询', async t => {
  const { document, peers, calls, click, tick } = await mount(t)
  peers.push({ device_id: 'dev_old', name: '已配对设备' })
  await click('生成配对邀请')
  await tick(2_000)
  assert.ok(document.querySelector('dialog[open]'))
  peers.push({ device_id: 'dev_new', name: '新手机' })
  await tick(2_000)
  assert.equal(document.querySelector('dialog, img, input[type=password]'), null)
  assert.match(document.body.textContent, /新手机/u)
  const count = calls.length
  await tick(5_000)
  assert.equal(calls.length, count)
  assert.doesNotMatch(document.body.textContent, /邀请已过期/u)
})

test('同一手机重配时根据邀请状态收起二维码、刷新设备、停止轮询', async t => {
  const { document, calls, click, peers, status, tick, button } = await mount(t, { tracked: true })
  peers.push({ device_id: 'dev_old', name: '原名称' })
  await click('刷新连接')
  const count = calls.length
  await click('生成配对邀请')
  await tick(2_000)
  assert.equal(calls.slice(count).includes('gateway.peers'), false)
  assert.ok(document.querySelector('dialog[open]'))
  assert.match(document.body.textContent, /原名称/u)
  peers[0] = { device_id: 'dev_old', name: '重配后的手机' }
  status.offer_id = null
  await tick(2_000)
  assert.equal(document.querySelector('dialog, img, input[type=password]'), null)
  assert.equal(button('复制邀请'), undefined)
  assert.match(document.body.textContent, /重配后的手机/u)
  const stopped = calls.length
  await tick(5_000)
  assert.equal(calls.length, stopped)
})

test('其他窗口换码后，手动刷新或切回页面立即丢弃已收起的旧邀请', async t => {
  const { document, click, button, status, offer } = await mount(t, { tracked: true })
  for (const refresh of ['手动', '切回']) {
    offer.offer_id = randomUUID()
    await click('生成配对邀请')
    await click('关闭')
    assert.ok(button('显示配对二维码'))
    status.offer_id = randomUUID()
    if (refresh === '手动') await click('刷新连接')
    else await act(async () => document.dispatchEvent(new window.Event('visibilitychange')))
    assert.equal(document.querySelector('dialog, img, input[type=password]'), null)
    assert.equal(button('显示配对二维码'), undefined)
    assert.equal(button('复制邀请'), undefined)
  }
})

test('重新发码会取消旧轮询，迟到的失效回执不会清除新邀请', async t => {
  const { button, click, defer, document, offer, status, tick } = await mount(t, { tracked: true })
  await click('生成配对邀请')
  await click('关闭')
  status.offer_id = null
  const wait = defer('gateway.status')
  await tick(2_000)
  assert.equal(wait.signal.aborted, false)
  offer.offer_id = randomUUID()
  offer.invitation += 'b'
  offer.expires_at = Date.now() + 5_000
  await click('生成配对邀请')
  assert.equal(wait.signal.aborted, true)
  await act(async () => wait.resolve())
  await tick(3_000)
  assert.equal(document.querySelector('input[type=password]').value, offer.invitation)
  assert.ok(button('复制邀请'))
  await tick(2_000)
  assert.match(document.body.textContent, /邀请已过期/u)
})

test('离开配对页会取消旧版宿主的在途设备查询，迟到后不再生成邀请', async t => {
  const { calls, click, defer, document, tick } = await mount(t)
  const wait = defer('gateway.peers')
  await click('生成配对邀请')
  await click('会话')
  assert.equal(wait.signal.aborted, true)
  await act(async () => wait.resolve())
  await click('设备')
  await tick(5_000)
  assert.equal(calls.includes('gateway.pair.offer'), false)
  assert.equal(document.querySelector('dialog, img, input[type=password]'), null)
})

test('新版宿主返回无效邀请标识时拒绝展示和复制', async t => {
  const { button, click, document, offer } = await mount(t, { tracked: true })
  offer.offer_id = 'invalid'
  await click('生成配对邀请')
  assert.ok(document.querySelector('[role=alert]'))
  assert.equal(document.querySelector('dialog, img, input[type=password]'), null)
  assert.equal(button('复制邀请'), undefined)
})

test('拒绝过期邀请并隔离非本地图片，保留手动复制有效邀请的入口', async t => {
  const { document, offer, click, button } = await mount(t)
  offer.expires_at = Date.now() - 1
  await click('生成配对邀请')
  assert.equal(document.querySelector('dialog, img, input[type=password]'), null)
  assert.ok(document.querySelector('[role=alert]'))
  offer.expires_at = Date.now() + 2_000
  offer.qr_png = 'https://example.invalid/qr.png'
  await click('生成配对邀请')
  assert.equal(document.querySelector('dialog, img'), null)
  assert.ok(button('复制邀请'))
})

test('安卓共用面板只显示原生扫码指引', async t => {
  const { button, document } = await mount(t, { platform: 'android' })
  assert.equal(button('生成配对邀请'), undefined)
  assert.equal(document.querySelector('dialog, img'), null)
  assert.match(document.body.textContent, /在安卓应用.*扫码/u)
})
