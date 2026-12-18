/**
 * 版本管理页：运行时槽位切换（当前/上一版本/内置）、Harness 版本、数据备份、应用更新与数据恢复/残留清理的汇总入口。
 *
 * 已移除版本库（本地/在线目录）与缓存清理卡；页内所有操作通过可注入的 `bridge` 访问原生桥。
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { HarnessVersionsSection } from '../components/HarnessVersionsSection'
import { DataPreservationCard } from '../components/DataPreservationCard'
import { RuntimeResidueCard } from '../components/RuntimeResidueCard'
import { formatByteCount as formatBytes } from '../downloadTelemetry'
import type { HarnessVersionActivity } from '../harnessVersionActivity'
import { t } from '../i18n'
import { errorMessage, type NoticeTone } from '../ui/messages'
import type {
  AppUpdateState,
  AppUpdateCandidate,
  ListenerHandle,
  RuntimeBridge,
  RuntimeSessionSnapshotRestoreResult,
  RuntimeSessionSnapshotState,
  AppUpdateProgress,
  AppUpdateChannel,
  RuntimeVersionSlot,
  RuntimeState,
  RuntimePhase,
  RuntimeVersionsState,
} from '../platform/types'
import { AppUpdateSection } from './AppUpdateSection'
import { RuntimeSnapshotsSection } from './RuntimeSnapshotsSection'
import { runtimeBridge } from '../platform/native'
const SLOT_LABEL: Record<RuntimeVersionSlot, string> = {
  current: '当前使用',
  previous: '上一版本',
  bundled: '随安装包内置',
}

/** 这些阶段里运行环境正忙：切换要改名根目录并搬迁访客数据，必须先停下来。 */
const RUNTIME_VERSION_SWITCH_BLOCKED_PHASES: readonly RuntimePhase[] = [
  'preparing', 'downloading', 'verifying', 'extracting', 'running', 'stopping',
]

interface RuntimeVersionsPanelProps {
  /** 当前运行时状态：只用于判断此刻能不能切换版本。 */
  runtime: RuntimeState
  /** 版本列表与两个操作；由 App 里引用稳定的回调提供。 */
  loadVersions: () => Promise<RuntimeVersionsState>
  switchVersion: (target: string) => Promise<RuntimeVersionsState>
  deleteVersion: (target: string) => Promise<RuntimeVersionsState>
  /** 切换成功后重新读取运行时状态：已安装版本与阶段都会变。 */
  refreshRuntime: () => Promise<void>
  notify: (message: string, tone: NoticeTone) => void
  /** 其它版本区块的长操作是否正在进行；用于跨区互斥。 */
  externalBusy?: boolean
  /** 把本区块的长操作状态交给页面外层，离开页面后仍能挡住 Harness 操作。 */
  onBusyChange?: (busy: boolean) => void
}

/**
 * 运行时版本管理：当前使用的版本、保留下来的上一版本与随安装包内置版本。
 */
function RuntimeVersionsPanel({
  runtime,
  loadVersions,
  switchVersion,
  deleteVersion,
  refreshRuntime,
  notify,
  externalBusy = false,
  onBusyChange,
}: RuntimeVersionsPanelProps) {
  const [versions, setVersions] = useState<RuntimeVersionsState | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [statusReadFailed, setStatusReadFailed] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    setFailed(false)
    void (async () => {
      try {
        setVersions(await loadVersions())
      } catch {
        setFailed(true)
      } finally {
        setLoading(false)
      }
    })()
  }, [loadVersions])

  useEffect(() => { load() }, [load])

  const switchTo = (target: 'previous' | 'bundled'): void => {
    if (busy !== null || externalBusy) return
    setBusy(`switch:${target}`)
    onBusyChange?.(true)
    setStatusReadFailed(false)
    void (async () => {
      try {
        setVersions(await switchVersion(target))
        setConfirmDelete(false)
        // 原生已完成切换。单独处理后续状态回读，避免把已生效的切换误报为失败。
        notify(t(target === 'previous' ? '已切换到上一版本' : '已切换到随包内置版本'), 'success')
        try {
          await refreshRuntime()
        } catch {
          setStatusReadFailed(true)
        }
      } catch (error) {
        notify(errorMessage(error), 'error')
      } finally {
        setBusy(null)
        onBusyChange?.(false)
      }
    })()
  }

  const removePrevious = (): void => {
    if (busy !== null || externalBusy) return
    setBusy('delete:previous')
    onBusyChange?.(true)
    void (async () => {
      try {
        setVersions(await deleteVersion('previous'))
        setConfirmDelete(false)
        notify(t("已删除上一版本"), 'success')
      } catch (error) {
        notify(errorMessage(error), 'error')
      } finally {
        setBusy(null)
        onBusyChange?.(false)
      }
    })()
  }

  const retryRuntimeStatus = (): void => {
    if (busy !== null || externalBusy) return
    setBusy('refresh')
    void refreshRuntime().then(() => setStatusReadFailed(false), () => undefined).finally(() => setBusy(null))
  }

  const phaseBlocked = RUNTIME_VERSION_SWITCH_BLOCKED_PHASES.includes(runtime.phase)
  const busyNow = busy !== null || externalBusy
  const canSwitch = versions?.canSwitch === true && !phaseBlocked && !busyNow
  const canDelete = versions?.canDelete === true && !busyNow
  const list = versions?.versions ?? []

  const currentSlot = list.find(v => v.active)?.slot
  const isCurrentBundled = currentSlot === 'bundled'
  const canRestoreBundled = !isCurrentBundled && list.some(info => info.slot === 'bundled')

  return (
    <section className="settings-section" aria-labelledby="runtime-versions-title">
      <div className="section-title">
        <span className="section-icon"><HardDrive size={19} /></span>
        <div>
          <h2 id="runtime-versions-title">{t("运行时版本管理")}</h2>
          <p>{t("管理当前、上一版与内置运行时。下载新版或旧版请前往「设置 → 版本管理 → Ubuntu 运行时」。")}</p>
        </div>
      </div>

      {loading && <p className="harness-log-state">{t("正在读取运行时版本…")}</p>}

      {!loading && failed && (
        <>
          <p className="harness-log-state" role="alert">{t("暂时读不到运行时版本列表")}</p>
          <div className="settings-inline-actions">
            <button className="button button-secondary" type="button" onClick={load}>
              <RefreshCw size={18} />{t("重试")}
            </button>
          </div>
        </>
      )}

      {!loading && !failed && list.length === 0 && (
        <p className="harness-log-state">{t("还没有安装运行时：安装后这里会列出当前版本与上一版本。")}</p>
      )}

      {!loading && !failed && list.length > 0 && (
        <div className="release-list version-slot-list">
          {list.map(info => {
            const parts = [info.version, info.dshVersion === undefined ? t('dsh 版本未读到') : `dsh ${info.dshVersion}`, formatBytes(info.extractedBytes)]
            return (
              <div className="release-row" key={info.slot}>
                <div className="release-copy">
                  <strong>{t(SLOT_LABEL[info.slot])}</strong>
                  <small>{parts.join(' · ')}</small>
                </div>
                {info.active && <span className="status-chip success">{t('使用中')}</span>}
                {info.slot === 'previous' && (
                  <div className="release-actions">
                    <button className="button button-secondary" type="button" aria-label={t('切换到上一版本')} onClick={() => switchTo('previous')} disabled={!canSwitch || confirmDelete}>
                      {busy === 'switch:previous' ? <Loader2 className="spin" size={16} /> : <RotateCcw size={16} />}
                      {t('切换')}
                    </button>
                    {confirmDelete ? (
                      <>
                        <button className="button button-danger" type="button" onClick={removePrevious} disabled={!canDelete}>
                          {busy === 'delete:previous' ? <Loader2 className="spin" size={16} /> : <Trash2 size={16} />}{t('确认删除')}
                        </button>
                        <button className="button button-secondary" type="button" onClick={() => setConfirmDelete(false)} disabled={busyNow}>{t('取消')}</button>
                      </>
                    ) : (
                      <button className="icon-button" type="button" aria-label={t('删除上一版本')} title={t('删除上一版本')} onClick={() => setConfirmDelete(true)} disabled={!canDelete}>
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                )}
                {info.slot === 'bundled' && canRestoreBundled && (
                  <button className="button button-secondary" type="button" aria-label={t('切换到随包内置版本')} onClick={() => switchTo('bundled')} disabled={phaseBlocked || busyNow || confirmDelete}>
                    {busy === 'switch:bundled' ? <Loader2 className="spin" size={16} /> : <RotateCcw size={16} />}
                    {t('恢复内置')}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {!loading && !failed && (
        <>
          {phaseBlocked && (versions?.canSwitch === true || canRestoreBundled) && (
            <p className="settings-note">{t("运行中不能切换版本：请先停止运行环境与 Ubuntu 终端。")}</p>
          )}
          {confirmDelete && (
            <p className="settings-note">{t("删除上一版本会永久删掉这份副本，无法撤销；当前使用的版本不受影响。")}</p>
          )}
          {versions !== null && !versions.canSwitch && !versions.canDelete && (
            <p className="settings-note">{t("暂无上一版本，安装新版后自动保留")}</p>
          )}
        </>
      )}
      {statusReadFailed && (
        <div className="settings-note" role="status">
          {t('版本已切换，暂时无法刷新运行时状态')}{' '}
          <button className="button button-quiet" type="button" onClick={retryRuntimeStatus} disabled={busyNow}>{t('刷新运行时状态')}</button>
        </div>
      )}
    </section>
  )
}

export type VersionDetailPage = 'versions-runtime' | 'versions-harness' | 'versions-snapshots' | 'versions-update' | 'versions-preservation' | 'versions-residue'

export function VersionsPage({ title, overview = false, onBack, children }: { title: string; overview?: boolean; onBack: () => void; children: ReactNode }) {
  return (
    <div className="screen versions-screen">
      <div className="screen-heading management-heading versions-heading">
        <div>
          {overview ? <p className="eyebrow">{t('设置')}</p> : (
            <button className="button button-quiet versions-back" type="button" onClick={onBack}>
              <ArrowLeft size={16} aria-hidden="true" />{t('返回版本管理')}
            </button>
          )}
          <h1>{t(title)}</h1>
        </div>
        {overview && <button className="icon-button" type="button" aria-label={t('返回设置')} title={t('返回设置')} onClick={onBack}><ArrowLeft size={19} aria-hidden="true" /></button>}
      </div>
      {children}
    </div>
  )
}

interface RuntimeVersionsScreenProps extends RuntimeVersionsPanelProps {
  page: VersionDetailPage
  title: string
  /** 运行时桥实例；默认使用原生桥，单测和预览可注入替代实现。 */
  bridge?: RuntimeBridge
  /** Harness 版本操作与最新进度由 App 持有，跨页面保留。 */
  harnessActivity: HarnessVersionActivity | null
  onHarnessActivityChange: (operation: HarnessVersionActivity['operation'] | null) => void
  /** 读取 Harness 版本列表也是长操作：增量计数交给 App，读列表期间禁用启动。 */
  onHarnessListBusyChange?: (delta: 1 | -1) => void
  runtimeBusy: boolean
  onStopHarness: () => void
  /** 三级页返回版本管理总览。 */
  onBack: () => void
  loadSnapshots: () => Promise<RuntimeSessionSnapshotState>
  createSnapshot: () => Promise<RuntimeSessionSnapshotState>
  restoreSnapshot: (id: string) => Promise<RuntimeSessionSnapshotRestoreResult>
  deleteSnapshot: (id: string) => Promise<RuntimeSessionSnapshotState>
  loadUpdate: (forceRefresh?: boolean) => Promise<AppUpdateState>
  /** 纯本地应用更新状态（不触网），用于首帧展示与离线保留频道开关。 */
  loadLocalUpdate?: () => Promise<AppUpdateState>
  /** 应用更新频道切换，只透传给 [AppUpdateSection]。 */
  setUpdateChannel: (channel: AppUpdateChannel) => Promise<AppUpdateState>
  downloadUpdate: (candidate: AppUpdateCandidate) => Promise<void>
  installUpdate: (candidate: AppUpdateCandidate) => Promise<void>
  /** 应用更新包的下载进度订阅，只透传给 [AppUpdateSection]。 */
  subscribeUpdateProgress: (listener: (event: AppUpdateProgress) => void) => Promise<ListenerHandle>
  openInstallSettings: () => Promise<void>
  reminderEnabled: boolean
  onReminderEnabledChange: (enabled: boolean) => void
  reminderStorageAvailable: boolean
}

/** 只挂载当前三级页，以免浏览某一项时触发其他页面的原生查询。 */
export function RuntimeVersionsScreen({
  page,
  title,
  bridge = runtimeBridge,
  runtime,
  harnessActivity,
  onHarnessActivityChange,
  onHarnessListBusyChange,
  runtimeBusy,
  onStopHarness,
  externalBusy,
  onBusyChange,
  loadVersions,
  switchVersion,
  deleteVersion,
  refreshRuntime,
  notify,
  onBack,
  loadSnapshots,
  createSnapshot,
  restoreSnapshot,
  deleteSnapshot,
  loadUpdate,
  loadLocalUpdate,
  setUpdateChannel,
  downloadUpdate,
  installUpdate,
  subscribeUpdateProgress,
  openInstallSettings,
  reminderEnabled,
  onReminderEnabledChange,
  reminderStorageAvailable,
}: RuntimeVersionsScreenProps) {
  const content = {
    'versions-runtime': (
      <RuntimeVersionsPanel runtime={runtime} loadVersions={loadVersions} switchVersion={switchVersion}
        deleteVersion={deleteVersion} refreshRuntime={refreshRuntime} notify={notify}
        externalBusy={externalBusy} onBusyChange={onBusyChange} />
    ),
    'versions-harness': (
      <HarnessVersionsSection bridge={bridge} runtime={runtime} refreshRuntime={refreshRuntime}
        activity={harnessActivity} onActivityChange={onHarnessActivityChange} onListBusyChange={onHarnessListBusyChange}
        runtimeBusy={runtimeBusy} onStop={onStopHarness} />
    ),
    'versions-snapshots': (
      <RuntimeSnapshotsSection loadSnapshots={loadSnapshots} createSnapshot={createSnapshot}
        restoreSnapshot={restoreSnapshot} deleteSnapshot={deleteSnapshot} notify={notify} />
    ),
    'versions-update': (
      <AppUpdateSection loadUpdate={loadUpdate} loadLocalUpdate={loadLocalUpdate} setUpdateChannel={setUpdateChannel}
        downloadUpdate={downloadUpdate} installUpdate={installUpdate} subscribeProgress={subscribeUpdateProgress}
        openInstallSettings={openInstallSettings} notify={notify} reminderEnabled={reminderEnabled}
        onReminderEnabledChange={onReminderEnabledChange} reminderStorageAvailable={reminderStorageAvailable} />
    ),
    'versions-preservation': <DataPreservationCard bridge={bridge} />,
    'versions-residue': <RuntimeResidueCard bridge={bridge} />,
  }[page]
  return <VersionsPage title={title} onBack={onBack}>
    {page === 'versions-harness' || page === 'versions-update' ? content : (
      <fieldset className="settings-model-fieldset" disabled={harnessActivity !== null || runtimeBusy || externalBusy}>
        {content}
      </fieldset>
    )}
  </VersionsPage>
}
