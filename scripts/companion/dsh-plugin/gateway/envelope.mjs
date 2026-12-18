import { createCipheriv, createDecipheriv, diffieHellman, hkdfSync, randomBytes } from 'node:crypto'
import { base64url, deviceId, exact, frameBytes, GatewayError, laneLimits, proofText, readPublicKey, sha256 } from './transport.mjs'

export const relayFrameLimit = lane => Math.ceil(laneLimits(lane).frameBytes * 4 / 3) + 1024
const REPLAY_MS = 15 * 60_000
const CLOCK_SKEW_MS = 60_000
export const REPLAY_WINDOW_MS = REPLAY_MS + CLOCK_SKEW_MS

export function validateEnvelope(input, lane) {
  const envelope = exact(input, ['v', 'src_device_id', 'dst_device_id', 'message_id', 'key_id', 'nonce', 'ciphertext'])
  if (envelope.v !== 1 || deviceId(envelope.src_device_id) === deviceId(envelope.dst_device_id)) throw new GatewayError('INVALID_ENVELOPE')
  base64url(envelope.message_id, 18)
  base64url(envelope.key_id, 32)
  base64url(envelope.nonce, 12)
  base64url(envelope.ciphertext, 17, laneLimits(lane).frameBytes + 16)
  const bytes = Buffer.byteLength(JSON.stringify(envelope))
  if (bytes > relayFrameLimit(lane)) throw new GatewayError('FRAME_TOO_LARGE', 413)
  return bytes
}

function directionalKey(identity, peer, source, destination) {
  if (!peer.agreement_key) throw new GatewayError('PEER_KEY_REQUIRED', 409)
  const sender = identity.device_id === source ? identity : peer
  const receiver = identity.device_id === destination ? identity : peer
  const context = peer.pairing_id === undefined ? [] : [peer.pairing_id]
  if (context.length) base64url(peer.pairing_id, 32)
  const secret = diffieHellman({ privateKey: identity.agreement, publicKey: readPublicKey(peer.agreement_key) })
  try {
    // 新配对换用独立方向密钥。旧设备没有配对标识，按原协议派生直到重新扫码。
    return { key: Buffer.from(hkdfSync('sha256', secret, Buffer.from('dsh-companion-e2ee-v1'), proofText(source, destination, ...context), 32)),
      id: sha256(proofText(sender.agreement_key, receiver.agreement_key, ...context)) }
  } finally {
    secret.fill(0)
  }
}

function authenticatedFields(envelope, lane) {
  return proofText(envelope.v, envelope.src_device_id, envelope.dst_device_id, envelope.message_id, envelope.key_id, lane)
}

export function newMessageId(peer, now = Date.now()) {
  // 两条线路共用帧标识，切网补投时接收端可直接匹配已确认回执。
  const bytes = randomBytes(18)
  if (peer.pairing_id) bytes.writeUIntBE(now, 0, 6)
  return bytes.toString('base64url')
}

export function sealEnvelope(identity, peer, lane, body, now = Date.now(), messageId = newMessageId(peer, now)) {
  frameBytes(body, lane)
  const source = identity.device_id
  const destination = peer.device_id
  const nonce = randomBytes(12)
  const { key, id } = directionalKey(identity, peer, source, destination)
  const envelope = { v: 1, src_device_id: source, dst_device_id: destination, message_id: messageId,
    key_id: id, nonce: nonce.toString('base64url') }
  try {
    // 线路和路由字段参与认证，业务 JSON 仅在收发端解密。
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(authenticatedFields(envelope, lane))
    envelope.ciphertext = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url')
    return envelope
  } finally {
    key.fill(0)
  }
}

export function openEnvelope(identity, peer, lane, envelope, now = Date.now()) {
  validateEnvelope(envelope, lane)
  if (envelope.src_device_id !== peer.device_id || envelope.dst_device_id !== identity.device_id) throw new GatewayError('INVALID_ENVELOPE', 403)
  if (peer.pairing_id) {
    const issuedAt = Buffer.from(envelope.message_id, 'base64url').readUIntBE(0, 6)
    if (issuedAt > now + CLOCK_SKEW_MS || issuedAt <= now - REPLAY_MS) throw new GatewayError('INVALID_ENVELOPE', 403)
  }
  const { key, id } = directionalKey(identity, peer, peer.device_id, identity.device_id)
  try {
    if (id !== envelope.key_id) throw new GatewayError('INVALID_ENVELOPE', 403)
    const bytes = Buffer.from(envelope.ciphertext, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.nonce, 'base64url'))
    decipher.setAAD(authenticatedFields(envelope, lane))
    decipher.setAuthTag(bytes.subarray(-16))
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(
      Buffer.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()]),
    ))
    frameBytes(body, lane)
    return body
  } catch {
    throw new GatewayError('INVALID_ENVELOPE', 403)
  } finally {
    key.fill(0)
  }
}
