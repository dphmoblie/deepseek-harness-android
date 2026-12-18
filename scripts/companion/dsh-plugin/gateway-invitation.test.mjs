import assert from 'node:assert/strict'
import { sign } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { request } from 'node:https'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createLanCertificate, loadGatewayIdentity } from './gateway/identity.mjs'
import { createLanGateway } from './gateway/lan.mjs'
import { proofText, sha256 } from './gateway/transport.mjs'

function accept(phone, invitation, ca) {
  const { device_id, public_key, agreement_key } = phone
  const { url, code, pairing_id } = invitation
  const message = proofText('dsh-companion-pair-v1', invitation.device_id, device_id, code, agreement_key, pairing_id)
  const proof = sign('sha256', message, phone.signing).toString('base64url')
  return new Promise((resolve, reject) => {
    const req = request(new URL('/v1/pair/accept', url), {
      ca, method: 'POST', agent: false, signal: AbortSignal.timeout(5000), headers: { 'Content-Type': 'application/json' },
    }, response => {
      response.once('error', reject)
      response.once('end', () => resolve(response.statusCode))
      response.resume()
    })
    req.once('error', reject)
    req.end(JSON.stringify({ code, device_id, public_key, agreement_key, proof, pairing_id }))
  })
}

test('本机邀请标识与配对凭据独立，换码、重配、过期和网关关闭时同步失效', async t => {
  const root = await realpath(tmpdir())
  const directory = await realpath(await mkdtemp(join(root, 'dsh-invitation-')))
  assert.equal(dirname(directory), root)
  t.after(() => rm(directory, { recursive: true, force: true }))
  const stateDir = join(directory, 'desktop')
  const desktop = loadGatewayIdentity(stateDir)
  const phone = loadGatewayIdentity(join(directory, 'phone'))
  const tls = createLanCertificate(desktop.tls, '127.0.0.1')
  let now = Date.now()
  const gateway = createLanGateway({ stateDir, tls, clock: () => now })
  t.after(() => gateway.close())
  await gateway.start()
  assert.equal(gateway.status().offer_id, null)
  function issue() {
    const { invitation, offer_id } = gateway.offer()
    const payload = JSON.parse(Buffer.from(invitation.split(':')[1], 'base64url').toString('utf8'))
    const status = gateway.status()
    assert.match(offer_id, /^[0-9a-f-]{36}$/u)
    assert.equal(status.offer_id, offer_id)
    assert.equal(payload.offer_id, undefined)
    for (const value of [payload.code, sha256(payload.code), payload.pairing_id, invitation]) {
      assert.equal(JSON.stringify(status).includes(value), false)
    }
    return { offer_id, payload }
  }
  const old = issue()
  const current = issue()
  assert.notEqual(current.offer_id, old.offer_id)
  assert.equal(await accept(phone, old.payload, tls.cert), 403)
  assert.equal(gateway.status().offer_id, current.offer_id)
  assert.equal(await accept(phone, current.payload, tls.cert), 200)
  assert.equal(gateway.status().offer_id, null)
  const again = issue()
  assert.equal(await accept(phone, again.payload, tls.cert), 200)
  assert.equal(gateway.status().offer_id, null)
  assert.deepEqual(gateway.peers().map(peer => peer.device_id), [phone.device_id])
  const expired = issue()
  now = expired.payload.expires_at
  assert.equal(gateway.status().offer_id, null)
  assert.equal(await accept(phone, expired.payload, tls.cert), 403)
  issue()
  await gateway.close()
  assert.equal(gateway.status().offer_id, null)
})
