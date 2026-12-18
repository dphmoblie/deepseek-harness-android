import { resolveWhaleSticker } from '../whaleStickers'
import { t } from '../i18n'
import { formatByteCount as formatBytes, formatDuration, useDownloadTelemetry } from '../downloadTelemetry'
import { WhaleAlertBadge, WhaleProgressTrack } from '../components/WhaleMascot'
import { runtimeErrorMessage } from '../ui/messages'
import { PhaseBadge } from '../ui/phase'
import { PHASE_META } from '../ui/phaseMeta'
import {
  AlertTriangle, ArrowLeft, CheckCircle2, CloudDownload, Cpu, Database, Gauge, Loader2, LockKeyhole,
  Play, Power, RefreshCw, RotateCcw, Wrench,
} from 'lucide-react'
import { OnlineRuntimeInstall, type InstallableRelease } from '../components/OnlineRuntimeInstall'
import type { PageNetworkAccess, RuntimeSource, RuntimeState } from '../platform/types'
import { runnerStatusLabel, runtimeInstalled, pageNetworkAccessLabel } from '../ui/runtimeStatus'
import { RuntimeErrorCode } from '../ui/RuntimeErrorCode'

interface EnvironmentScreenProps {
  busy: string | null
  bundledSource: boolean
  /** Harness 版本长操作进行中：启动/修复都会排在它的生命周期锁后面，必须先挡住。 */
  harnessVersionBusy: boolean
  settingsRestarting: boolean
  runtime: RuntimeState
  suggestedRelease?: InstallableRelease
  onBack: () => void
  onInstall: () => void
  onInstallOnline: (source: RuntimeSource, version: string) => void
  onReset: () => void
  onRepair: () => void
  onStart: () => void
  onStop: () => void
  onUpdate: () => void
  pageNetworkAccess?: PageNetworkAccess
}

export function EnvironmentScreen({ busy, bundledSource, harnessVersionBusy, runtime, suggestedRelease, settingsRestarting, onBack, onInstall, onInstallOnline, onReset, onRepair, onStart, onStop, onUpdate, pageNetworkAccess }: EnvironmentScreenProps) {
  const inProgress = ['preparing', 'downloading', 'verifying', 'extracting'].includes(runtime.phase)
  const installed = runtimeInstalled(runtime)
  const repairUnavailable = ['RUNTIME_VERSION_MISSING', 'RUNTIME_SOURCE_NEEDED', 'RUNTIME_REPAIR_UNAVAILABLE', 'RUNTIME_LIBRARY_VERSION_MISSING', 'ARCHIVE_DIGEST_MISMATCH', 'MANIFEST_INVALID', 'MANIFEST_DIGEST_MISMATCH'].includes(runtime.errorCode ?? '')
  /**
   * 修复只在「运行环境已停下、且没有长操作」时出现。
   *
   * npm 安装 Harness 期间 `runtime.phase` 仍是 `ready`，但它并不是可操作的空闲态：
   * 修复与启动都会排在原生生命周期锁后面。按钮若还在，用户点下去只会等到安装结束。
   */
  const canRepair = installed && !inProgress && runtime.phase !== 'running' && runtime.phase !== 'stopping' && !harnessVersionBusy
  const progress = runtime.totalBytes > 0
    ? Math.min(100, Math.round((runtime.downloadedBytes / runtime.totalBytes) * 100))
    : 0

  const measurableProgress = ['preparing', 'downloading', 'extracting'].includes(runtime.phase) && runtime.totalBytes > 0
  // 阶段切换（下载→校验→安装）会更换字节口径，按 phase 分段计时计速。
  const downloadTelemetry = useDownloadTelemetry(runtime.downloadedBytes, runtime.totalBytes, inProgress, runtime.phase)
  // 速度/ETA 只在真有字节流的两段展示；preparing 读本地、verifying 算哈希，给速度反而误导。
  const showTransferRate = runtime.phase === 'downloading' || runtime.phase === 'extracting'
  const steps: Array<{ id: string; label: string }> = [
    { id: 'acquire', label: bundledSource ? t("读取") : t("下载") },
    { id: 'verify', label: t("校验") },
    { id: 'install', label: t("安装") },
    { id: 'ready', label: t("就绪") },
  ]
  const currentStep = installed
    ? 3
    : runtime.phase === 'preparing' || runtime.phase === 'downloading'
      ? 0
      : runtime.phase === 'verifying'
        ? 1
        : runtime.phase === 'extracting'
          ? 2
          : -1

  return (
    <div className="screen environment-screen">
      <div className="screen-heading management-heading">
        <div>
          <p className="eyebrow">{t("版本管理")}</p>
          <h1>{t("Ubuntu 运行时")}</h1>
        </div>
        <div className="heading-actions">
          <PhaseBadge phase={runtime.phase} />
          <button className="icon-button" type="button" aria-label={t("返回上一级")} title={t("返回上一级")} onClick={onBack}><ArrowLeft size={19} /></button>
        </div>
      </div>

      <section className="runtime-overview">
        <div className="runtime-title-row">
          {(() => {
            const stickerKey = inProgress ? 'think' : runtime.phase === 'error' ? 'error' : 'default'
            const resolved = resolveWhaleSticker(stickerKey)
            return (
              <span className={`runtime-logo whale-badge-frame mood-${stickerKey}${resolved.fullBleed ? ' is-full-bleed' : ''}`} aria-hidden="true">
                <img
                  key={stickerKey}
                  className={`whale-sprite-img whale-mood-swap${resolved.fullBleed ? ' is-full-bleed' : ''}`}
                  src={resolved.src}
                  alt=""
                  width={38}
                  height={38}
                  decoding="async"
                />
              </span>
            )
          })()}
          <div>
            <h2>Ubuntu 24.04</h2>
            <p>{runtime.installedVersion === undefined ? t("等待安装") : t("运行时 {0}", runtime.installedVersion)}</p>
          </div>
        </div>

        {inProgress && (
          <div className="download-progress" aria-live="polite">
            <div className="progress-copy">
              <span>{t(PHASE_META[runtime.phase].label)}</span>
              <strong>{measurableProgress ? `${progress}%` : t("处理中")}</strong>
            </div>
            <WhaleProgressTrack progress={progress} indeterminate={!measurableProgress} />
            <div className="progress-detail">
              <span>{formatBytes(runtime.downloadedBytes)}</span>
              <span>{formatBytes(runtime.totalBytes)}</span>
            </div>
            <div className="progress-detail progress-telemetry">
              <span>{t("已用 {0}", formatDuration(downloadTelemetry.elapsedMs))}</span>
              {showTransferRate && downloadTelemetry.speedBytesPerSec > 0 && (
                <span>{t("速度 {0}/秒", formatBytes(downloadTelemetry.speedBytesPerSec))}</span>
              )}
              {showTransferRate && downloadTelemetry.etaMs !== null && (
                <span>{t("剩余约 {0}", formatDuration(downloadTelemetry.etaMs))}</span>
              )}
            </div>
            {runtime.phase === 'downloading' && downloadTelemetry.stalled && (
              <div className="progress-note">{t("网络较慢，正在等待数据…")}</div>
            )}
          </div>
        )}

        <div className="install-steps" aria-label={t("安装阶段")}>
          {steps.map((step, index) => {
            const complete = installed || currentStep > index
            const active = currentStep === index && !installed
            return (
              <div className={`install-step ${complete ? 'complete' : ''} ${active ? 'active' : ''}`} key={step.id}>
                <span>{complete ? <CheckCircle2 size={17} /> : index + 1}</span>
                <small>{t(step.label)}</small>
              </div>
            )
          })}
        </div>

        <div className="runtime-actions">
          {!installed && !inProgress && (
            <button className="button button-primary" type="button" onClick={onInstall} disabled={busy !== null || harnessVersionBusy}>
              {busy === 'install' ? <Loader2 className="spin" size={18} /> : <CloudDownload size={18} />}
              {bundledSource ? t("安装内置环境") : t("下载并安装")}
            </button>
          )}
          {runtime.updateAvailable && installed && !inProgress && (
            <button className="button button-primary" type="button" onClick={onUpdate} disabled={busy !== null || harnessVersionBusy || runtime.phase === 'running'}>
              <RefreshCw size={18} />{runtime.phase === 'running' ? t("停止后更新") : t("更新运行环境")}
            </button>
          )}
          {runtime.phase === 'ready' && (
            <button className="button button-primary" type="button" onClick={onStart} disabled={busy !== null || harnessVersionBusy || settingsRestarting}>
              {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <Play size={18} fill="currentColor" />}
              {t("启动")}</button>
          )}
          {runtime.phase === 'running' && (
            <button className="button button-secondary" type="button" onClick={onStop} disabled={busy !== null || harnessVersionBusy}>
              {busy === 'stop' ? <Loader2 className="spin" size={18} /> : <Power size={18} />}
              {t("停止")}</button>
          )}
          {canRepair && (
            <button className="button button-secondary" type="button" onClick={onRepair} disabled={busy !== null || repairUnavailable}>
              <Wrench size={18} />
              {t("保留数据修复")}</button>
          )}
          {(installed || runtime.phase === 'error') && (
            <button className="button button-danger-quiet" type="button" onClick={onReset} disabled={busy !== null || harnessVersionBusy}>
              <RotateCcw size={18} />
              {t("重置环境")}</button>
          )}
        </div>
        <OnlineRuntimeInstall key={suggestedRelease?.version} mode={installed ? 'update' : 'install'} initialRelease={suggestedRelease} disabled={busy !== null || inProgress || harnessVersionBusy || settingsRestarting || runtime.phase === 'running' || runtime.phase === 'stopping' || !runtime.runnerAvailable} onInstall={onInstallOnline} />
        {harnessVersionBusy && (
          <p className="settings-note" role="status">
            <Loader2 className="spin" size={16} /> {t("版本操作正在进行，完成前不能启动、修复或重置运行环境。")}
          </p>
        )}
      </section>

      {runtime.updateAvailable && installed && (
        <div className="inline-alert warning" role="alert">
          <AlertTriangle size={19} />
          <div><strong>{t("安装包内置的运行环境有更新")}</strong><span>{t("更新会替换 Ubuntu 运行时的系统目录。你的整个用户空间 /root（会话、模型密钥、Harness 设置、附件、技能、插件、工作区文件，以及你自己在 /root 下建的目录）都会保留；旧令牌与旧脚本不会搬回，撞名没搬回的项会留在「数据保留」里可取回。")}</span></div>
        </div>
      )}

      {runtime.phase === 'error' && (
        <div className="inline-alert danger" role="alert">
          <WhaleAlertBadge sticker="error" />
          <div><strong>{installed ? t("运行环境启动失败") : t("安装未完成")}</strong><span>{runtimeErrorMessage(runtime.errorCode)}<RuntimeErrorCode code={runtime.errorCode} /></span></div>
        </div>
      )}

      <section className="detail-section" aria-labelledby="environment-details">
        <h2 id="environment-details">{t("环境详情")}</h2>
        <div className="detail-list">
          <div className="detail-row"><span><Cpu size={18} />{t("架构")}</span><strong>{t(runtime.architecture)}</strong></div>
          <div className="detail-row"><span><Database size={18} />{t("运行时大小")}</span><strong>{formatBytes(runtime.totalBytes)}</strong></div>
          <div className="detail-row"><span><Gauge size={18} />{t("运行组件")}</span><strong>{runnerStatusLabel(runtime)}</strong></div>
          <div className="detail-row"><span><LockKeyhole size={18} />{t("网络访问")}</span><strong>{t(pageNetworkAccessLabel(pageNetworkAccess))}</strong></div>
        </div>
      </section>
    </div>
  )
}
