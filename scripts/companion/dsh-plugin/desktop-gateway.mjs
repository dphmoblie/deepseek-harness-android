import { homedir } from 'node:os'
import { join } from 'node:path'
import { loadJson, saveJson } from './gateway/identity.mjs'
import { createLanGateway, localLanAddresses } from './gateway/lan.mjs'
import { pairQrPng } from './gateway/pair-qr.mjs'
import { relayOrigin } from './gateway/relay-client.mjs'
import { assert, CompanionError } from './rpc.mjs'

const LOOPBACK = '127.0.0.1'
const LAN_RETRY_MS = 3000

export function createDesktopGateway({ stateDir = process.env.DSH_COMPANION_LAN_STATE_DIR ||
  join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'companion-gateway') } = {}) {
  const preferencePath = join(stateDir, 'routes.json')
  const gateway = createLanGateway({ stateDir })
  let preferences = {}
  let lanError
  let retryLan
  let relayError
  let closed = false
  try {
    const stored = loadJson(preferencePath, {})
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new Error()
    preferences = stored
  } catch {
    lanError = 'GATEWAY_STORAGE_UNAVAILABLE'
  }
  const savedHost = process.env.DSH_COMPANION_LAN_HOST || preferences.lan_host || LOOPBACK
  const savedPort = Number(process.env.DSH_COMPANION_LAN_PORT || preferences.lan_port || 0)
  let selectedHost = savedHost

  function store(update) {
    const next = { ...preferences, ...update }
    try { saveJson(preferencePath, next) } catch {
      throw new CompanionError('GATEWAY_STORAGE_UNAVAILABLE', '暂时无法保存电脑协同线路')
    }
    preferences = next
  }

  function validHost(host) {
    return host === LOOPBACK || localLanAddresses().includes(host)
  }

  async function restoreLan() {
    // 插件可能先于网卡启动。只恢复原地址和端口，手动切换网卡后旧重试立即作废。
    if (closed || selectedHost !== savedHost || gateway.status().url) return
    if (!validHost(savedHost)) lanError = 'LAN_ADDRESS_UNAVAILABLE'
    else {
      try {
        await gateway.start(savedHost, savedPort)
        if (lanError !== 'GATEWAY_STORAGE_UNAVAILABLE') lanError = undefined
        return
      } catch (error) {
        lanError = 'LAN_START_FAILED'
        if (error.code !== 'EADDRINUSE' && error.code !== 'EADDRNOTAVAIL') return
      }
    }
    if (closed) return
    retryLan = setTimeout(() => {
      void change(restoreLan).catch(() => {})
    }, LAN_RETRY_MS)
    retryLan.unref()
  }

  const ready = Promise.all([
    restoreLan(),
    (async () => {
      if (!preferences.relay_url) return
      try { await gateway.configureRelay(relayOrigin(preferences.relay_url), { background: true }) } catch { relayError = 'INVALID_RELAY_ENDPOINT' }
    })(),
  ])
  let changes = ready

  function change(action) {
    const work = changes.then(() => {
      assert(!closed, 'GATEWAY_UNAVAILABLE', '电脑协同插件已停止')
      return action()
    })
    changes = work.catch(() => {})
    return work
  }

  async function bind(host) {
    assert(validHost(host), 'INVALID_LAN_CONFIGURATION', '请选择电脑实际接入手机所在局域网的网卡')
    const port = Number(process.env.DSH_COMPANION_LAN_PORT || preferences.lan_port || 0)
    try {
      const result = await gateway.start(host, port, actualPort => store({ lan_host: host, lan_port: actualPort }))
      clearTimeout(retryLan)
      selectedHost = host
      lanError = undefined
      return result
    } catch (error) {
      lanError = error instanceof CompanionError ? error.code : 'LAN_START_FAILED'
      if (error instanceof CompanionError) throw error
      throw new CompanionError(lanError, '无法启动局域网协同，请检查网卡状态及端口占用')
    }
  }

  async function status() {
    await ready
    const current = gateway.status()
    const interfaces = localLanAddresses()
    return { ...current, platform: 'windows', online: current.state === 'ready', lan_host: selectedHost, interfaces,
      can_offer: interfaces.includes(selectedHost) || interfaces.length === 1,
      can_configure_lan: true, can_configure_relay: true,
      ...(lanError && { lan_error: lanError }), ...(relayError && { relay_error: relayError }) }
  }

  return {
    status,
    interfaces: localLanAddresses,
    startLan: host => change(() => bind(host)),
    offer: () => change(async () => {
      const interfaces = localLanAddresses()
      const host = interfaces.includes(selectedHost) ? selectedHost : interfaces.length === 1 ? interfaces[0] : undefined
      assert(host, 'LAN_ADDRESS_REQUIRED', '请先选择手机能访问的电脑局域网地址')
      await bind(host)
      const offer = gateway.offer()
      return { ...offer, qr_png: pairQrPng(offer.invitation) }
    }),
    peers: gateway.peers,
    pairingGeneration: gateway.pairingGeneration,
    onPeerChange: gateway.onPeerChange,
    revoke: gateway.revoke,
    relayRegistration: gateway.relayRegistration,
    configureRelay: endpoint => change(async () => {
      let address = null
      if (endpoint !== null) {
        try { address = relayOrigin(endpoint) } catch {
          throw new CompanionError('INVALID_RELAY_ENDPOINT', '请输入 HTTPS 中转服务地址')
        }
      }
      try {
        await gateway.configureRelay(address, { beforeCommit: () => store({ relay_url: address }) })
        relayError = undefined
      } catch (error) {
        if (error instanceof CompanionError) throw error
        throw new CompanionError('RELAY_CONNECTION_FAILED', '无法连接中转服务，请检查服务证书和设备登记状态')
      }
      return status()
    }),
    send: gateway.send,
    receive: gateway.receive,
    async close() {
      closed = true
      clearTimeout(retryLan)
      await changes
      await gateway.close()
    },
  }
}
