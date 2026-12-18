import { useEffect, useState } from 'react'
import { ArrowLeft, QrCode } from 'lucide-react'
import { nativeCompanion } from '../platform/native'
import { t } from '../i18n'

interface GatewayStatus {
  mode: 'lan' | 'relay'
  relay_url?: string
  keep_alive: boolean
  peers: Array<{ device_id: string; name?: string; online?: boolean }>
}

function statusOf(value: unknown): GatewayStatus {
  if (!value || typeof value !== 'object') throw new Error('COMPANION_INVALID_RESPONSE')
  const status = value as GatewayStatus
  if (status.mode !== 'lan' && status.mode !== 'relay' || !Array.isArray(status.peers) ||
      typeof status.keep_alive !== 'boolean' ||
      status.peers.some(peer => !peer || typeof peer.device_id !== 'string' || !/^dev_[A-Za-z0-9_-]{43}$/.test(peer.device_id))) {
    throw new Error('COMPANION_INVALID_RESPONSE')
  }
  return status
}

export function CompanionGatewayPanel({ onBack }: { onBack: () => void }) {
  const [status, setStatus] = useState<GatewayStatus>()
  const [invitation, setInvitation] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revoke, setRevoke] = useState('')
  const gateway = nativeCompanion

  useEffect(() => {
    if (!gateway) return
    let active = true
    gateway.gatewayStatus().then(value => {
      const next = statusOf(value)
      if (!active) return
      setStatus(next)
      setEndpoint(typeof next.relay_url === 'string' ? next.relay_url : '')
    }).catch(() => { if (active) setError(t('无法读取协同状态')) })
    return () => { active = false }
  }, [gateway])

  async function run(operation: () => Promise<unknown>, failure: string) {
    setBusy(true)
    setError('')
    try {
      setStatus(statusOf(await operation()))
    } catch (cause) {
      const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined
      if (code !== 'COMPANION_SCAN_CANCELLED') setError(t(failure))
    } finally {
      setBusy(false)
    }
  }

  if (!gateway) return null
  return (
    <div className="screen companion-screen">
      <div className="screen-heading management-heading">
        <div><h1>{t('设备协同')}</h1></div>
        <button className="icon-button" type="button" aria-label={t('返回')} onClick={onBack}><ArrowLeft size={19} /></button>
      </div>
      <section className="settings-section companion-card">
        <div className="companion-heading">
          <div><h2>{t('配对电脑')}</h2><p>{t('在电脑 DSH 的「设备协同」里生成配对二维码。')}</p></div>
        </div>
        <div className="button-row">
          <button className="button button-primary" type="button" disabled={busy}
            onClick={() => void run(() => gateway.scanGateway(), '扫码配对失败，请检查局域网并更新二维码')}>
            <QrCode size={17} />{t('扫描配对二维码')}
          </button>
        </div>
        <details>
          <summary>{t('粘贴配对邀请')}</summary>
          <label className="companion-label" htmlFor="companion-invitation">{t('一次性邀请')}</label>
          <input id="companion-invitation" className="companion-input" type="password" autoComplete="off" maxLength={4096}
            value={invitation} onChange={event => setInvitation(event.target.value)} disabled={busy} />
          <button className="button button-secondary" type="button" disabled={busy || !invitation.trim()}
            onClick={() => void run(async () => {
              const result = await gateway.pairGateway(invitation.trim())
              setInvitation('')
              return result
            }, '配对失败，请检查局域网并更新邀请')}>{t('配对电脑')}</button>
        </details>
        {status?.peers.map(peer => (
          <div className="companion-device" key={peer.device_id}>
            <div><strong>{typeof peer.name === 'string' ? peer.name.slice(0, 120) : t('电脑')}</strong>
              <span className="companion-device-id">{peer.device_id}</span></div>
            {revoke === peer.device_id
              ? <button className="button button-secondary" type="button" disabled={busy}
                onClick={() => void run(async () => {
                  const result = await gateway.revokeGateway(peer.device_id)
                  setRevoke('')
                  return result
                }, '解除配对失败')}>{t('确认解除配对')}</button>
              : <button className="button button-secondary" type="button" disabled={busy}
                onClick={() => setRevoke(peer.device_id)}>{t('解除配对')}</button>}
          </div>
        ))}
      </section>
      <section className="settings-section companion-card">
        <div className="companion-heading"><div><h2>{t('连接线路')}</h2>
          <p>{status?.mode === 'relay' ? t('公网 HTTPS 中转') : t('局域网直连')}</p></div>
          <button className="button button-secondary" type="button" disabled={busy}
            onClick={() => void run(() => gateway.gatewayStatus(), '无法读取协同状态')}>{t('刷新')}</button>
        </div>
        <div className="button-row">
          <button className="button button-secondary" type="button" disabled={busy || status?.mode === 'lan'}
            onClick={() => void run(() => gateway.setGatewayMode('lan'), '切换协同线路失败')}>{t('使用局域网')}</button>
        </div>
        <details open={status?.mode === 'relay' || undefined}>
          <summary>{t('公网 HTTPS 中转')}</summary>
          <label className="companion-label" htmlFor="companion-relay">{t('中转服务地址')}</label>
          <input id="companion-relay" className="companion-input" type="url" inputMode="url" autoCapitalize="none"
            maxLength={240} value={endpoint} onChange={event => setEndpoint(event.target.value)} disabled={busy} placeholder="https://" />
          <button className="button button-secondary" type="button" disabled={busy || !status?.peers.length || !endpoint.trim()}
            onClick={() => void run(() => gateway.setGatewayMode('relay', endpoint.trim()), '切换协同线路失败')}>{t('使用公网中转')}</button>
        </details>
        <label className="companion-label"><input type="checkbox" checked={status?.keep_alive === true}
          disabled={busy || !status?.peers.length} onChange={event => {
            const enabled = event.target.checked
            void run(() => gateway.setGatewayKeepAlive(enabled), '更改后台保活失败')
          }} /> {t('协同后台保活')}</label>
        {error && <p className="inline-error" role="alert">{error}</p>}
      </section>
      <p className="companion-empty">{t('配对后，在 DSH 侧栏的「设备协同」里打开共享会话和工作区。')}</p>
    </div>
  )
}
