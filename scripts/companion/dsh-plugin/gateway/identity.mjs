import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, X509Certificate } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { isIP } from 'node:net'
import { dirname, join } from 'node:path'
import { GatewayError, readPublicKey, sha256 } from './transport.mjs'

const keyPem = key => key.export({ type: 'pkcs8', format: 'pem' })
const publicText = key => createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64url')
const generateKey = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey
const DPAPI_SCOPE = '[Security.Cryptography.DataProtectionScope]::CurrentUser'

function windowsProtect(value, action) {
  const operation = action === 'protect' ? 'Protect' : 'Unprotect'
  const windows = process.env.SystemRoot || 'C:\\Windows'
  const program = join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  // 使用系统固定入口与固定脚本，私钥和配对数据仅从标准输入传入。
  const script = `Add-Type -AssemblyName System.Security; $data=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${operation}($data,$null,${DPAPI_SCOPE})))`
  const input = Buffer.from(value).toString('base64')
  const result = spawnSync(program, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { input, encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 128 * 1024 })
  if (result.status !== 0 || !/^[A-Za-z0-9+/=]+$/u.test(result.stdout ?? '')) throw new GatewayError('GATEWAY_STORAGE_UNAVAILABLE', 503)
  return Buffer.from(result.stdout, 'base64')
}

function encodeJson(value) {
  const plaintext = JSON.stringify(value)
  if (process.platform !== 'win32') return plaintext
  return JSON.stringify({ dpapi: windowsProtect(plaintext, 'protect').toString('base64') })
}

export function loadJson(path, fallback) {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'))
    if (process.platform !== 'win32' || typeof value.dpapi !== 'string') return value
    return JSON.parse(windowsProtect(Buffer.from(value.dpapi, 'base64'), 'unprotect').toString('utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return fallback
    throw error
  }
}

export function saveJson(path, value) {
  const pending = `${path}.${randomBytes(8).toString('hex')}.tmp`
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  try {
    writeFileSync(pending, encodeJson(value), { flag: 'wx', mode: 0o600, flush: true })
    renameSync(pending, path)
  } finally {
    try { unlinkSync(pending) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}

export function loadGatewayIdentity(stateDir) {
  const path = join(stateDir, 'identity.json')
  let credentials = loadJson(path, undefined)
  if (!credentials) {
    credentials = { signing: keyPem(generateKey()), agreement: keyPem(generateKey()), tls: keyPem(generateKey()) }
    mkdirSync(stateDir, { recursive: true, mode: 0o700 })
    try { writeFileSync(path, encodeJson(credentials), { flag: 'wx', mode: 0o600, flush: true }) } catch (error) {
      if (error.code !== 'EEXIST') throw error
      credentials = loadJson(path)
    }
  }
  const signing = createPrivateKey(credentials.signing)
  const agreement = createPrivateKey(credentials.agreement)
  const tls = createPrivateKey(credentials.tls)
  const signingPublic = publicText(signing)
  const agreementPublic = publicText(agreement)
  for (const publicKey of [signingPublic, agreementPublic, publicText(tls)]) readPublicKey(publicKey)
  return { device_id: `dev_${sha256(Buffer.from(signingPublic, 'base64url'))}`, public_key: signingPublic, agreement_key: agreementPublic, signing, agreement, tls }
}

export function hostName(value) {
  if (typeof value !== 'string' || value.length > 253 || !value || (isIP(value) !== 4 &&
      !/^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/u.test(value))) {
    throw new GatewayError('INVALID_HOST')
  }
  return value.toLowerCase()
}

function der(tag, ...values) {
  const contents = Buffer.concat(values)
  if (contents.length < 128) return Buffer.concat([Buffer.from([tag, contents.length]), contents])
  if (contents.length < 256) return Buffer.concat([Buffer.from([tag, 0x81, contents.length]), contents])
  return Buffer.concat([Buffer.from([tag, 0x82, contents.length >> 8, contents.length & 255]), contents])
}

const sequence = (...values) => der(0x30, ...values)
const oid = value => der(0x06, Buffer.from(value, 'hex'))
const ecSignatureAlgorithm = sequence(oid('2a8648ce3d040302'))

function utcTime(time) {
  const stamp = new Date(time).toISOString().slice(2, 19).replace(/[^0-9]/gu, '') + 'Z'
  return der(0x17, Buffer.from(stamp, 'ascii'))
}

function pemCertificate(bytes) {
  const body = bytes.toString('base64').match(/.{1,64}/gu).join('\n')
  return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`
}

export function createLanCertificate(tlsKey, address, clock = Date.now) {
  const host = hostName(address)
  const publicKey = createPublicKey(tlsKey).export({ type: 'spki', format: 'der' })
  const ip = isIP(host) === 4
  const subject = sequence(der(0x31, sequence(oid('550403'), der(0x0c, Buffer.from('DSH Companion')))))
  const subjectAltName = sequence(oid('551d11'), der(0x04,
    sequence(ip ? der(0x87, Buffer.from(host.split('.').map(Number))) : der(0x82, Buffer.from(host, 'ascii')))))
  const serverAuth = sequence(oid('551d25'), der(0x04, sequence(oid('2b06010505070301'))))
  const serial = randomBytes(16)
  serial[0] = (serial[0] & 0x7f) || 1
  const now = clock()
  // 证书仅用于本地扫码绑定的 HTTPS。独立 TLS 公钥指纹跨地址和证书更新保持一致。
  const signed = sequence(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), ecSignatureAlgorithm, subject,
    sequence(utcTime(now - 5 * 60_000), utcTime(now + 180 * 86_400_000)), subject, publicKey,
    der(0xa3, sequence(subjectAltName, serverAuth)))
  const signature = sign('sha256', signed, tlsKey)
  return { key: keyPem(tlsKey), cert: pemCertificate(sequence(signed, ecSignatureAlgorithm, der(0x03, Buffer.from([0]), signature))) }
}

export function certificatePin(cert) {
  return sha256(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' }))
}
