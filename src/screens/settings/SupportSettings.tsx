import { readThemeMode } from '../../theme'
import { t } from '../../i18n'
import { formatByteCount as formatBytes } from '../../downloadTelemetry'
import { AutomationDisclaimer } from '../../components/AutomationDisclaimer'
import { DiagnosticLogPanel, FeedbackBundleCard, HarnessLogPanel, IncidentLogPanel } from '../../ui/logs'
import { AboutSettings } from '../AboutSettings'
import { RuntimeSelfCheckPanel } from '../RuntimeSelfCheckPanel'
import { useEffect, useState } from 'react'
import { formatRecordedAt } from '../../ui/formatTime'
import { Gauge, Loader2, RefreshCw, ScrollText, Share2, Trash2 } from 'lucide-react'
import { DeviceCapabilityCard } from '../../components/DeviceCapabilityCard'
import {
  type DiagnosticLogState, type RuntimeSettings, DIAGNOSTIC_RETENTION_MAX, DIAGNOSTIC_RETENTION_DEFAULT,
  DIAGNOSTIC_RETENTION_MIN,
} from '../../platform/types'
import type { SettingsScreenProps } from './settingsTypes'
import { SettingsPageRow } from './SettingsPage'

const FALLBACK_SETTINGS: RuntimeSettings = {
  manifestUrl: '',
  manifestSha256: '',
  keepScreenAwake: true,
  terminalFontSize: 14,
  configuredModelProviders: [],
  pageNetworkAccess: 'app',
}

const EMPTY_DIAGNOSTIC: DiagnosticLogState = {
  enabled: false,
  retentionDays: DIAGNOSTIC_RETENTION_DEFAULT,
  includeHarnessLog: true,
  harnessLogAvailable: false,
  incidentLogAvailable: false,
  fileCount: 0,
  totalBytes: 0,
  lastEntryAtMillis: 0,
}

type SupportSettingsProps = Pick<SettingsScreenProps,
  | 'loadAppVersion' | 'loadIncidentLog' | 'appLanguage' | 'currentSettings'
  | 'onOpenNoviceHelp' | 'onOpenDiagnosticsLog'
  | 'page' | 'busy' | 'diagnostic' | 'onReloadDiagnostic' | 'loadHarnessLog' | 'loadDiagnosticLog'
  | 'runtime' | 'runSelfCheck' | 'onClearDiagnostic' | 'onDiagnosticSettings' | 'onOpenDeviceShell'
  | 'onOpenRootEngine' | 'onOpenDisclaimer' | 'onOpenSubpage' | 'onShareDiagnostic'
>

export function SupportSettings({
  loadAppVersion, loadIncidentLog, appLanguage, currentSettings, onOpenNoviceHelp, onOpenDiagnosticsLog,
  page, busy, diagnostic: diagnosticState, onReloadDiagnostic, loadHarnessLog, loadDiagnosticLog, runtime,
  runSelfCheck, onClearDiagnostic, onDiagnosticSettings, onOpenDeviceShell, onOpenRootEngine,
  onOpenDisclaimer, onOpenSubpage, onShareDiagnostic,
}: SupportSettingsProps) {
  const [showDisclaimer, setShowDisclaimer] = useState(false)

  const diagnostic = diagnosticState ?? EMPTY_DIAGNOSTIC
  const [confirmDiagnosticExport, setConfirmDiagnosticExport] = useState(false)

  /** 诊断日志保留天数的输入草稿；允许编辑中暂时为空，失焦/回车时再提交。 */
  const [diagnosticRetentionDraft, setDiagnosticRetentionDraft] = useState(String(diagnostic.retentionDays))

  useEffect(() => {
    setDiagnosticRetentionDraft(String(diagnostic.retentionDays))
  }, [diagnostic.retentionDays])

  const commitDiagnosticRetention = (): void => {
    const raw = diagnosticRetentionDraft.trim()
    const retentionDays = Number(raw)
    if (!/^\d+$/u.test(raw) || !Number.isInteger(retentionDays)
      || retentionDays < DIAGNOSTIC_RETENTION_MIN || retentionDays > DIAGNOSTIC_RETENTION_MAX) {
      setDiagnosticRetentionDraft(String(diagnostic.retentionDays))
      return
    }
    if (retentionDays !== diagnostic.retentionDays) {
      void onDiagnosticSettings(diagnostic.enabled, retentionDays, diagnostic.includeHarnessLog).then(saved => {
        if (!saved) setDiagnosticRetentionDraft(String(diagnostic.retentionDays))
      })
    }
  }

  return (
    <>
      {showDisclaimer && <AutomationDisclaimer mode="read" onCancel={() => setShowDisclaimer(false)} />}
      {page === 'diagnostics' && (
        <div className="settings-subsection" aria-labelledby="diagnostics-subpages">
          <div className="section-title">
            <span className="section-icon"><ScrollText size={19} /></span>
            <div><h3 id="diagnostics-subpages">{t("诊断与自检")}</h3><p>{t("排查运行问题、导出日志与检测设备能力")}</p></div>
          </div>
          <SettingsPageRow icon={<ScrollText size={20} />} page="diagnostics-log" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<Gauge size={20} />} page="diagnostics-capability" onOpen={onOpenSubpage} />
        </div>
      )}
      {page === 'diagnostics-log' && (
        <>
          <FeedbackBundleCard
            loadAppVersion={loadAppVersion}
            language={appLanguage}
            theme={readThemeMode()}
            runtime={runtime}
            settings={currentSettings ?? FALLBACK_SETTINGS}
            diagnostic={diagnostic}
            loadIncidentLog={loadIncidentLog}
            loadDiagnosticLog={loadDiagnosticLog}
            loadHarnessLog={loadHarnessLog}
            onOpenNoviceHelp={() => onOpenNoviceHelp('troubleshoot')}
          />
          {diagnosticState == null ? (
            <section className="settings-section" aria-label={t('诊断日志')}>
              {diagnosticState === null ? <>
                <p role="alert">{t('读取失败')}</p>
                <button type="button" className="button button-secondary" onClick={onReloadDiagnostic}><RefreshCw size={16} />{t('重试')}</button>
              </> : <p role="status">{t('正在读取诊断日志…')}</p>}
            </section>
          ) : <section className="settings-section" aria-labelledby="diagnostic-settings">
            <div className="section-title section-title-action">
              <span className="section-icon"><ScrollText size={19} /></span>
              <div><h2 id="diagnostic-settings">{t("诊断日志")}</h2><p>{t("记录内部状态码与计数，仅保存在本机")}</p></div>
              <span className={`status-chip ${diagnostic.enabled ? 'success' : ''}`}>
                {diagnostic.enabled ? t("记录中") : t("已关闭")}
              </span>
            </div>
            <label className="toggle-row">
              <span>
                <strong>{t("记录诊断日志")}</strong>
                <small>{t("仅保存在本机，用于排查启动、网络与服务异常")}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={diagnostic.enabled}
                disabled={busy !== null}
                onChange={event => void onDiagnosticSettings(event.target.checked, diagnostic.retentionDays, diagnostic.includeHarnessLog)}
              />
            </label>
            <label className="toggle-row">
              <span>
                <strong>{t("导出时附带 Harness 运行日志")}</strong>
                <small>{t("会自动隐藏密钥与令牌，但仍可能包含文件路径、网址或对话内容")}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={diagnostic.includeHarnessLog}
                disabled={busy !== null}
                onChange={event => void onDiagnosticSettings(diagnostic.enabled, diagnostic.retentionDays, event.target.checked)}
              />
            </label>
            <label className="field">
              <span>{t("保留天数")}</span>
              <input
                type="number"
                inputMode="numeric"
                min={DIAGNOSTIC_RETENTION_MIN}
                max={DIAGNOSTIC_RETENTION_MAX}
                step={1}
                value={diagnosticRetentionDraft}
                aria-label={t("保留天数")}
                disabled={busy !== null}
                onChange={event => setDiagnosticRetentionDraft(event.target.value)}
                onBlur={commitDiagnosticRetention}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    event.currentTarget.blur()
                  }
                }}
              />
              <small className="field-help">{t("范围 {0} 到 {1} 天", DIAGNOSTIC_RETENTION_MIN, DIAGNOSTIC_RETENTION_MAX)}</small>
              <small className="field-help">{t('仅保留 UTC 当天和此前指定天数的诊断日志。保存后立即尝试清理过期记录，不影响 Harness 运行日志和导出的副本。')}</small>
            </label>
            <div className="settings-status-list">
              <div className="settings-status-row">
                <span>{t("日志文件")}</span>
                <strong>{t("{0} 个文件 · {1}", diagnostic.fileCount, formatBytes(diagnostic.totalBytes))}</strong>
              </div>
              <div className="settings-status-row">
                <span>{t("最近记录")}</span>
                <strong>{formatRecordedAt(diagnostic.lastEntryAtMillis) || t("从未记录")}</strong>
              </div>
            </div>
            <p className="settings-note">
              {diagnostic.includeHarnessLog
                ? t("仅自动脱敏模型密钥、授权头等凭据，仍可能包含文件路径、URL 与会话内容；本地存放到期自动清理。")
                : t("仅含内部状态码与计数，不含路径、URL 或凭据，到期自动清理。")}
            </p>
            <div className="settings-inline-actions">
              <button className="button button-secondary" type="button" onClick={() => diagnostic.includeHarnessLog ? setConfirmDiagnosticExport(true) : onShareDiagnostic()} disabled={busy !== null || (diagnostic.fileCount === 0 && diagnostic.incidentLogAvailable !== true && !(diagnostic.includeHarnessLog && diagnostic.harnessLogAvailable === true))}>
                {busy === 'diagnostic-share' ? <Loader2 className="spin" size={18} /> : <Share2 size={18} />}{t("导出并分享")}</button>
              <button className="button button-danger-quiet" type="button" onClick={onClearDiagnostic} disabled={busy !== null || (diagnostic.fileCount === 0 && diagnostic.incidentLogAvailable !== true)}>
                {busy === 'diagnostic-clear' ? <Loader2 className="spin" size={18} /> : <Trash2 size={18} />}{t("清空日志")}</button>
            </div>
            {confirmDiagnosticExport && <div role="alertdialog" aria-labelledby="diagnostic-export-confirm">
              <p className="settings-note" id="diagnostic-export-confirm"><strong>{t("确认导出包含运行日志的诊断文件？")}</strong> {t("运行日志仅自动脱敏凭据，仍可能包含文件路径、URL、会话内容、工具参数或代码片段。")}</p>
              <button className="button button-primary" type="button" onClick={() => { setConfirmDiagnosticExport(false); onShareDiagnostic() }} disabled={busy !== null}>{t("继续导出")}</button>
              <button className="button button-secondary" type="button" onClick={() => setConfirmDiagnosticExport(false)} disabled={busy !== null}>{t("取消导出")}</button>
            </div>}
          </section>}
          {/* 前端与会话异常、诊断时间线与运行日志全部支持按需展开与自动中文判读。 */}
          <IncidentLogPanel loadIncidentLog={loadIncidentLog} />
          <DiagnosticLogPanel loadDiagnosticLog={loadDiagnosticLog} />
          <HarnessLogPanel loadHarnessLog={loadHarnessLog} />
        </>
      )}
      {page === 'diagnostics-capability' && (
        <>
          <RuntimeSelfCheckPanel runSelfCheck={runSelfCheck} runtime={runtime} />
          {/* 设备能力清单：纯只读检测与指路；Shizuku 与 Root 的写操作统一放在「设备控制」。 */}
          <DeviceCapabilityCard onOpenDeviceShell={onOpenDeviceShell} onOpenRootEngine={onOpenRootEngine} />
        </>
      )}
      {page === 'about' && (
        <AboutSettings
          runtime={runtime}
          onOpenDisclaimer={onOpenDisclaimer}
          onOpenDiagnostics={onOpenDiagnosticsLog}
          onOpenAutomationDisclaimer={() => setShowDisclaimer(true)}
        />
      )}
    </>
  )
}
