import { readFile } from 'node:fs/promises'
import { createOpaqueRelay } from './dsh-plugin/gateway/relay.mjs'

function relayConfiguration() {
  const { DSH_COMPANION_RELAY_TLS_KEY: key, DSH_COMPANION_RELAY_TLS_CERT: cert,
    DSH_COMPANION_RELAY_PEERS: peers, DSH_COMPANION_RELAY_HOST: host = '127.0.0.1',
    DSH_COMPANION_RELAY_PORT: port = '8788' } = process.env
  if (!key || !cert || !peers || !/^\d{1,5}$/u.test(port)) throw new Error('INVALID_RELAY_CONFIGURATION')
  return { key, cert, peers, host, port: Number(port) }
}

async function main() {
  const config = relayConfiguration()
  const [key, cert, peers] = await Promise.all([readFile(config.key), readFile(config.cert), readFile(config.peers, 'utf8')])
  const configuredPeers = JSON.parse(peers)
  const relay = createOpaqueRelay({ host: config.host, port: config.port, tls: { key, cert }, peers: configuredPeers })
  const { port } = await relay.start()
  console.log(`设备协同中转已通过 HTTPS 监听 ${port}`)
  try {
    await new Promise(resolve => {
      process.once('SIGINT', resolve)
      process.once('SIGTERM', resolve)
    })
  } finally {
    await relay.close()
  }
}

try { await main() } catch {
  console.error('设备协同中转启动失败，请检查 HTTPS 证书、监听地址和设备允许列表配置')
  process.exitCode = 1
}
