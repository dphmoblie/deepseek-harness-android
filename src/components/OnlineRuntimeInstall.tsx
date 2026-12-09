import { useState } from 'react'
import { t } from '../i18n'
import { runtimeBridge } from '../platform/native'
import type { RuntimeReleaseEntry, RuntimeSource } from '../platform/types'
import { errorMessage } from '../ui/messages'

export type InstallableRelease = RuntimeReleaseEntry & RuntimeSource

interface OnlineRuntimeInstallProps {
  disabled: boolean
  mode?: 'install' | 'update'
  initialRelease?: InstallableRelease
  onInstall: (source: RuntimeSource, version: string) => void
}

export function OnlineRuntimeInstall({ disabled, mode = 'install', initialRelease, onInstall }: OnlineRuntimeInstallProps) {
  const [releases, setReleases] = useState<InstallableRelease[] | null>(initialRelease ? [initialRelease] : null)
  const [selectedVersion, setSelectedVersion] = useState(initialRelease?.version ?? '')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const { entries } = await runtimeBridge.listRuntimeReleases()
      const available = entries.filter((entry): entry is InstallableRelease =>
        entry.version !== initialRelease?.version && entry.manifestUrl !== undefined && entry.manifestSha256 !== undefined,
      )
      if (initialRelease) available.unshift(initialRelease)
      setReleases(available)
      setSelectedVersion(previous => available.some(entry => entry.version === previous) ? previous : available[0]?.version ?? '')
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setLoading(false)
    }
  }

  const selected = releases?.find(release => release.version === selectedVersion)
  return (
    <div className="field">
      {mode === 'update' && <p className="settings-note">{t('从在线版本中选择运行环境，更新前会自动备份数据。')}</p>}
      {releases !== null && releases.length > 0 && (
        <>
          <label className="field">
            <span>{t('在线可用版本')}</span>
            <select value={selectedVersion} onChange={event => setSelectedVersion(event.target.value)} disabled={disabled || loading}>
              {releases.map(release => <option key={release.version} value={release.version}>{release.version}</option>)}
            </select>
          </label>
          <button className="button button-primary" type="button" disabled={disabled || loading || selected === undefined} onClick={() => {
            if (selected === undefined) return
            const { manifestUrl, manifestSha256, version } = selected
            onInstall({ manifestUrl, manifestSha256 }, version)
          }}>{mode === 'update' ? t('下载并更新运行环境') : t('下载并安装')}</button>
        </>
      )}
      {loading && <p className="onboarding-status" role="status">{t('正在检查可用版本…')}</p>}
      {error !== null && <p className="onboarding-status" role="alert">{error}</p>}
      {releases?.length === 0 && error === null && !loading && <p className="onboarding-status" role="status">{t('当前无可用更新版本。')}</p>}
      <button className="button button-secondary" type="button" disabled={disabled || loading} onClick={() => { void load() }}>
        {releases === null && error === null
          ? (mode === 'update' ? t('仅更新运行环境') : t('安装失败？去在线下载其它版本'))
          : t('刷新可用版本')}
      </button>
    </div>
  )
}
