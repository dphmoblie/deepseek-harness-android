import { NoviceLaunchGuide, type NoviceHelpTab } from '../components/NoviceGuide'
import { CardCornerSparkles, CardSilkBorder } from '../components/CardDecorations'
import { useCardAppearance } from '../appearance'
import { useVisualEffects } from '../visualEffects'
import { PhaseBadge } from '../ui/phase'
import { t } from '../i18n'
import { formatByteCount as formatBytes, formatDuration, useDownloadTelemetry } from '../downloadTelemetry'
import { SessionManager } from '../components/SessionManager'
import { WhaleAlertBadge, WhaleHeroBadge, WhaleProgressTrack, type WhaleMood } from '../components/WhaleMascot'
import { runtimeErrorMessage } from '../ui/messages'
import { PHASE_META } from '../ui/phaseMeta'
import { AlertTriangle, Bug, Settings2, Download, Loader2, Play, RefreshCw, Square, SquareTerminal } from 'lucide-react'
import type { KeepAliveState, RuntimeSettings, RuntimeState } from '../platform/types'
import { runnerIssue, runnerIssueMessage, runtimeInstalled, runtimeTransitioning } from '../ui/runtimeStatus'
import { RuntimeErrorCode } from '../ui/RuntimeErrorCode'

interface ConversationScreenProps {
  busy: string | null
  /** Harness 版本安装/切换还在跑：原生侧会一直持有生命周期锁，此时不能放启动请求进去排队。 */
  harnessVersionBusy: boolean
  settingsRestarting: boolean
  keepAlive: KeepAliveState
  runtime: RuntimeState
  settings: RuntimeSettings | null
  onInstall: () => void
  onLaunch: () => void
  onOpenSession: (sessionId?: string) => void
  /** 启动卡片上那一格按需求从「应用设置」换成「停止」：只管停 Harness 服务。 */
  onStop: () => void
  onOpenTerminal: () => void
  onOpenModels: () => void
  onOpenDiagnostics: () => void
  onOpenSettings: () => void
  onOpenNoviceHelp: (tab?: NoviceHelpTab) => void
  onlineUpdateAvailable: boolean
  onUpdate: () => void
}

export function ConversationScreen({ busy, harnessVersionBusy, keepAlive, runtime, settings, settingsRestarting, onInstall, onLaunch, onOpenSession, onStop, onOpenTerminal, onOpenModels, onOpenDiagnostics, onOpenSettings, onOpenNoviceHelp, onlineUpdateAvailable, onUpdate }: ConversationScreenProps) {
  const cardAppearance = useCardAppearance()
  const richEffects = useVisualEffects() === 'rich'
  const installed = runtimeInstalled(runtime)
  const transitioning = runtimeTransitioning(runtime)
  const updateAvailable = installed && (runtime.updateAvailable || onlineUpdateAvailable) && !transitioning
  const progress = runtime.totalBytes > 0
    ? Math.min(100, Math.round((runtime.downloadedBytes / runtime.totalBytes) * 100))
    : 0
  // 门屏是「用户最容易怀疑卡死」的地方：阶段切换会重置字节口径，以 phase 作为分段键。
  const downloadTelemetry = useDownloadTelemetry(runtime.downloadedBytes, runtime.totalBytes, transitioning, runtime.phase)
  // 自动启动已移除，开机后空闲停在门屏才是常态。若空闲也沿用「正在打开」，
  // 用户会以为界面卡在启动流程里；只有用户真的点了「打开对话」才该说「正在…」。
  const launchingHarness = busy === 'launch'
  // 「已就绪」与「已在运行」要分开说：服务已经跑起来时再讲「打开时才启动」是错的，
  // 而这句话恰恰是用户判断「点了以后要不要等」的依据。
  const serviceRunning = runtime.phase === 'running'
  // 停止要几秒，期间打开按钮是禁用的：此时还写「点击「打开对话」开始」，用户点了没反应。
  const stoppingHarness = busy === 'stop'
  // Harness 版本安装/切换与启动共用原生生命周期锁：期间启动请求不再排队（原生会直接拒绝），
  // 界面也必须提前禁用，否则用户只会看到一条「操作正在进行」的错误。
  const versionBusy = harnessVersionBusy
  const whaleMood: WhaleMood = busy === 'launch' || transitioning || versionBusy || settingsRestarting
    ? 'busy'
    : runtime.phase === 'error'
      ? 'error'
      : serviceRunning
        ? 'running'
        : installed
          ? 'ready'
          : 'idle'

  return (
    <div className="screen conversation-gate">
      <div className="screen-heading home-heading">
        <div>
          <p className="eyebrow">{t("Harness 对话")}</p>
          <h1>{versionBusy ? t("正在处理版本") : runtime.phase === 'error' ? t("运行环境出现问题") : installed ? (launchingHarness ? t("正在进入对话") : stoppingHarness ? t("正在停止运行环境") : t("对话已就绪")) : t("准备运行环境")}</h1>
        </div>
        <div className="header-actions">
          <PhaseBadge phase={runtime.phase} />
          <button className="icon-button header-settings" type="button" aria-label={t("打开应用设置")} title={t("应用设置")} onClick={onOpenSettings}>
            <Settings2 size={19} />
          </button>
        </div>
      </div>

      <section className="launch-panel" data-phase={whaleMood}>
        <span className="launch-panel-sheen" aria-hidden="true" />
        {richEffects && cardAppearance.borderEffect === 'silk' && <CardSilkBorder radius={20} />}
        {richEffects && cardAppearance.borderSparkles && <CardCornerSparkles />}
        <WhaleHeroBadge mood={whaleMood} />
        <div className="launch-copy">
          <h2>
            {settingsRestarting
              ? t("正在重启 Harness")
              : versionBusy
              ? t("版本操作进行中")
              : runtime.phase === 'error'
              ? installed
                ? t("运行环境启动失败")
                : t("安装未完成")
              : transitioning
              ? t(PHASE_META[runtime.phase].label)
              : installed
                ? launchingHarness
                  ? t("正在打开 Harness 对话")
                  : stoppingHarness
                    ? t("正在停止本机服务")
                    : serviceRunning
                      ? t("点击「打开对话」进入对话")
                      : t("点击「打开对话」开始")
                : t("首次使用需要准备运行环境")}
          </h2>
          {!settingsRestarting && <p>
            {versionBusy
              ? t("版本操作完成后才能打开对话，请等待当前操作结束。")
              : runtime.phase === 'error'
              ? <>{runtimeErrorMessage(runtime.errorCode)}<RuntimeErrorCode code={runtime.errorCode} /></>
              : transitioning
              ? `${formatBytes(runtime.downloadedBytes)} / ${formatBytes(runtime.totalBytes)}`
              : installed
                ? launchingHarness
                  ? t("正在启动本机服务并进入对话…")
                  : stoppingHarness
                    ? t("停止完成后即可重新打开对话。")
                    : serviceRunning
                      ? t("本机服务正在运行，打开后即可继续对话。")
                      : t("打开对话时才会启动本机服务。")
                : t("安装时会校验运行时完整性；从网络下载的，中断后可以继续。")}
          </p>}
        </div>

        {transitioning && (
          <div className="download-progress gate-progress" aria-live="polite">
            <div className="progress-copy"><span>{t(PHASE_META[runtime.phase].label)}</span><strong>{runtime.totalBytes > 0 ? `${progress}%` : t("处理中")}</strong></div>
            <WhaleProgressTrack progress={progress} indeterminate={runtime.totalBytes <= 0} />
            <div className="progress-detail progress-telemetry">
              <span>{t("已用 {0}", formatDuration(downloadTelemetry.elapsedMs))}</span>
              {downloadTelemetry.speedBytesPerSec > 0 && (
                <span>{t("速度 {0}/秒", formatBytes(downloadTelemetry.speedBytesPerSec))}</span>
              )}
              {downloadTelemetry.etaMs !== null && (
                <span>{t("剩余约 {0}", formatDuration(downloadTelemetry.etaMs))}</span>
              )}
            </div>
            {runtime.phase === 'downloading' && downloadTelemetry.stalled && (
              <div className="progress-note">{t("网络较慢，正在等待数据…")}</div>
            )}
          </div>
        )}

        <div className="launch-actions">
          {/*
            运行组件不可用时**不禁用**这几个按钮：禁用后界面只剩一句提示，用户点不动任何东西，
            也拿不到原因（真机反馈：卡片说「请重试」，按钮却是灰的）。改成可点，由
            requestRuntimeInstall()/repairRuntime() 的守卫当场按原因说明为什么装不了。
          */}
          {!installed && !transitioning && (
            <button className="button button-primary button-cta-glow" type="button" onClick={onInstall} disabled={busy !== null || versionBusy}>
              {busy === 'install' ? <Loader2 className="spin" size={18} /> : <Download size={18} />}
              {runtime.phase === 'error' ? t("重试安装") : t("安装运行环境")}
            </button>
          )}
          {updateAvailable && (
            <button className="button button-primary button-cta-glow" type="button" onClick={onUpdate} disabled={busy !== null || versionBusy || settingsRestarting || runtime.phase === 'running' || runtime.phase === 'stopping'}>
              {busy === 'runtime-update-check'
                ? <><Loader2 className="spin" size={18} />{t("正在检查可用版本…")}</>
                : <><RefreshCw size={18} />{t("更新运行环境")}</>}</button>
          )}
          {installed && !transitioning && busy !== 'launch' && (
            <button className="button button-primary button-cta-glow" type="button" onClick={() => onLaunch()} disabled={busy !== null || versionBusy || settingsRestarting}>
              <Play size={18} fill="currentColor" />{t("打开对话")}</button>
          )}
          {runtime.phase === 'error' && installed && (
            <>
              <button className="button button-secondary" type="button" onClick={onOpenTerminal} disabled={busy !== null || versionBusy}>
                <SquareTerminal size={18} />{t("打开终端排查")}</button>
              <button className="button button-secondary" type="button" onClick={onOpenDiagnostics} disabled={busy !== null || versionBusy}>
                <Bug size={18} />{t("查看日志与反馈")}</button>
            </>
          )}
          {/* 这一格是「停止 Harness 服务」：应用设置入口在顶部图标与底部导航里都有，
              不必占着启动卡片的重心；没在跑的时候不摆一个按不动的停止键。 */}
          {runtime.phase === 'running' && (
            <button className="button button-secondary" type="button" onClick={onStop} disabled={busy !== null || versionBusy}>
              <Square size={18} />{t("停止")}</button>
          )}
        </div>
      </section>

      {keepAlive.reconnectRequired && !transitioning && (
        <div className="inline-alert warning" role="alert">
          <WhaleAlertBadge sticker="error" />
          <div>
            <strong>{t("需要重新连接")}</strong>
            <span>{t("应用进程已被系统结束，当前连接已失效。请重新连接以启动 Harness。")}</span>
          </div>
          <button className="button button-primary compact-button" type="button" onClick={() => onLaunch()} disabled={busy !== null || versionBusy || settingsRestarting || !installed}>
            {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("重新连接")}
          </button>
        </div>
      )}

      {/* 两种原因的下一步不同，所以这里不能再用一条合并文案；详见 runnerIssue()。 */}
      {runnerIssue(runtime) !== null && (
        <div className="inline-alert warning" role="alert">
          <AlertTriangle size={19} />
          <div><strong>{t("缺少本机运行组件")}</strong><span>{runnerIssueMessage(runtime)}</span></div>
        </div>
      )}
      {!transitioning && (
        <NoviceLaunchGuide
          runtime={runtime}
          settings={settings}
          firstUseCompleted={serviceRunning}
          onOpenModels={onOpenModels}
          onOpenDiagnostics={onOpenDiagnostics}
          onOpenHelp={onOpenNoviceHelp}
        />
      )}
      {installed && !transitioning && <SessionManager embedded disabled={busy !== null || versionBusy || settingsRestarting} onBack={() => undefined} onOpenHarness={onOpenSession} />}
    </div>
  )
}
