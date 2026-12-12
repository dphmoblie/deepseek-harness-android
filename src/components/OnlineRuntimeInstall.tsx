import { useCallback, useEffect, useRef, useState } from 'react'
import { CloudDownload, List, RefreshCw } from 'lucide-react'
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
  const [partial, setPartial] = useState(false)
  const requested = useRef(false)

  const load = useCallback(async () => {
    requested.current = true
    setLoading(true)
    setError(null)
    try {
      const { entries, partial } = await runtimeBridge.listRuntimeReleases()
      const available = entries.filter((entry): entry is InstallableRelease =>
        entry.version !== initialRelease?.version && entry.manifestUrl !== undefined && entry.manifestSha256 !== undefined,
      )
      if (initialRelease) available.unshift(initialRelease)
      setReleases(available)
      setPartial(partial === true)
      setSelectedVersion(previous => available.some(entry => entry.version === previous) ? previous : available[0]?.version ?? '')
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setLoading(false)
    }
  }, [initialRelease])

  // 首页推荐只是一条预选项。进入可更新的环境页才查完整目录，首次安装只在用户点选后联网。
  useEffect(() => {
    if (mode === 'update' && !disabled && !requested.current) void load()
  }, [disabled, load, mode])

  const selected = releases?.find(release => release.version === selectedVersion)
  const firstRequest = releases === null && error === null && !loading
  return (
    <div className="field">
      {mode === 'update' && <p className="settings-note">{t('可重新下载旧版运行时，安装前会自动备份数据。')}</p>}
      {releases !== null && releases.length > 0 && (
        <>
          <label className="field">
            <span>{t('在线可用版本')}{!loading && <small aria-hidden="true"> ({releases.length})</small>}</span>
            <select value={selectedVersion} onChange={event => setSelectedVersion(event.target.value)} disabled={disabled || loading}>
              {releases.map(release => <option key={release.version} value={release.version}>{release.version}</option>)}
            </select>
          </label>
          <button className="button button-primary" type="button" disabled={disabled || selected === undefined || (loading && selected !== initialRelease)} onClick={() => {
            if (selected === undefined) return
            const { manifestUrl, manifestSha256, version } = selected
            onInstall({ manifestUrl, manifestSha256 }, version)
          }}><CloudDownload size={18} />{mode === 'update' ? t('下载并更新运行环境') : t('下载并安装')}</button>
        </>
      )}
      {loading && <p className="onboarding-status" role="status">{t('正在检查可用版本…')}</p>}
      {error !== null && <p className="onboarding-status" role="alert">{error}</p>}
      {partial && error === null && !loading && <p className="onboarding-status" role="status">{t('部分版本未能加载，可刷新重试。')}</p>}
      {releases?.length === 0 && error === null && !loading && <p className="onboarding-status" role="status">{t('当前没有可下载的运行时版本。')}</p>}
      <button className="button button-secondary" type="button" disabled={disabled || loading} onClick={() => { void load() }}>
        {firstRequest ? <><List size={18} />{t('选择在线版本（含旧版）')}</> : <><RefreshCw size={18} />{t('刷新可用版本')}</>}
      </button>
    </div>
  )
}
