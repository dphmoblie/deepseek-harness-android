import { useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Lock,
  Maximize2,
  Monitor,
  Pause,
  PictureInPicture2,
  Play,
  RotateCw,
  SkipForward,
  Square,
  Unlock,
} from 'lucide-react'
import { t } from '../i18n'
import type { MaaRunState, MaaSurfaceHost } from '../platform/maa'
import './AutomationMonitor.css'

function statusLabel(status: string): string {
  switch (status) {
    case 'running': return t('运行中')
    case 'paused': return t('已暂停')
    case 'waiting_ai': return t('等待 AI 接手')
    case 'stopping': return t('正在停止')
    case 'completed': return t('已完成')
    case 'failed': return t('已失败')
    case 'cancelled': return t('已取消')
    case 'skipped': return t('已跳过')
    case 'unverified': return t('未验证')
    case 'interrupted': return t('已中断')
    default: return t('待命')
  }
}

export function AutomationHubBar({
  runState,
  onOpenLibrary,
  onPause,
  onResume,
  onStop,
}: {
  runState: MaaRunState | null
  onOpenLibrary: () => void
  onPause: () => void
  onResume: () => void
  onStop: () => void
}) {
  const active = runState?.active === true
  const status = runState?.status ?? 'idle'
  const stateClass = status === 'running' ? ' is-running' : (status === 'paused' || status === 'waiting_ai') ? ' is-paused' : ''
  return (
    <div className={`auto-monitor-hub-bar${stateClass}`} data-testid="automation-hub-bar">
      <div className="auto-monitor-title">
        <span className={`auto-monitor-status-dot${status === 'running' ? ' is-running' : status === 'paused' || status === 'waiting_ai' ? ' is-paused' : status === 'failed' ? ' is-failed' : ''}`} />
        <span>
          {!active
            ? t('副屏自动化空闲')
            : `${runState.packageName ?? ''} · ${runState.taskName ?? ''}${runState.activeNode ? ` · ${runState.activeNode}` : ''}`}
        </span>
      </div>
      <div className="auto-monitor-actions">
        {active && status === 'paused' && (
          <button type="button" className="auto-monitor-btn" onClick={onResume}><Play size={13} />{t('继续')}</button>
        )}
        {active && status !== 'paused' && (
          <button type="button" className="auto-monitor-btn" onClick={onPause}><Pause size={13} />{t('暂停')}</button>
        )}
        {active && (
          <button type="button" className="auto-monitor-btn" onClick={onStop}><Square size={13} />{t('停止')}</button>
        )}
        <button type="button" className="auto-monitor-btn" onClick={onOpenLibrary}>{t('查看')}</button>
      </div>
    </div>
  )
}

export function AutomationMonitor({
  packageName,
  width,
  height,
  host,
  runState,
  onSwitchHost,
  onToggleOrientation,
  onPause,
  onResume,
  onStop,
  onSkip,
  dimsHint,
  controlTestIds,
  resumeLabel,
  skipLabel,
  controlDisabled = false,
}: {
  packageName: string
  width: number
  height: number
  host: MaaSurfaceHost
  runState: MaaRunState | null
  onSwitchHost: (next: MaaSurfaceHost) => void
  onToggleOrientation: () => void
  onPause: () => void
  onResume: () => void
  onStop: () => void
  onSkip?: () => void
  dimsHint?: string
  controlTestIds?: { pause?: string; resume?: string; stop?: string; skip?: string }
  resumeLabel?: string
  skipLabel?: string
  controlDisabled?: boolean
}) {
  const [collapsed, setCollapsed] = useState(false)
  const isPortrait = height > width
  const active = runState?.active === true
  const status = runState?.status ?? 'idle'
  const hit = runState?.lastHit
  const ratioPct = width > 0 && height > 0 ? (height / width) * 100 : 56.25
  const taskTotal = typeof runState?.taskTotal === 'number' && runState.taskTotal > 0 ? runState.taskTotal : 0
  const taskCurrent = taskTotal > 0 ? Math.min(taskTotal, (runState?.taskIndex ?? 0) + 1) : 0
  const progressRatio = taskTotal > 0 ? taskCurrent / taskTotal : 0
  const showOverlaySvg = active && hit !== null && hit !== undefined
  const waitAttempts = typeof runState?.waitAttempts === 'number' && runState.waitAttempts > 0 ? runState.waitAttempts : 0
  const waitAttempt = typeof runState?.waitAttempt === 'number' ? runState.waitAttempt : 0
  const waitElapsedMs = typeof runState?.waitElapsedMs === 'number' ? runState.waitElapsedMs : null
  const waitRemainingMs = typeof runState?.waitRemainingMs === 'number' ? runState.waitRemainingMs : null
  const waitState = waitAttempts > 0 && waitElapsedMs !== null
    ? { elapsed: waitElapsedMs, remaining: waitRemainingMs, attempt: waitAttempt, attempts: waitAttempts }
    : null
  const waitSeconds = (ms: number) => (Math.max(0, ms) / 1000).toFixed(1)
  // 候选节点只展示前 5 个非空名字；空串/空白是原生占位，不当成候选。
  const candidates = (runState?.candidates ?? [])
    .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
    .slice(0, 5)

  return (
    <section className="auto-monitor" aria-label={t('副屏实时预览')} data-testid="automation-monitor">
      <div className="auto-monitor-head">
        <div className="auto-monitor-title">
          <span className={`auto-monitor-status-dot${status === 'running' ? ' is-running' : status === 'paused' || status === 'waiting_ai' ? ' is-paused' : status === 'failed' ? ' is-failed' : ''}`} />
          <span className="auto-monitor-dims">{`${width}×${height}`}</span>
          {dimsHint && <span className="workflow-chip">{dimsHint}</span>}
          {active && taskTotal > 0 && (
            <span className="workflow-chip is-accent auto-monitor-tabular">{t('任务 {0}/{1}', taskCurrent, taskTotal)}</span>
          )}
          {waitState && (
            <span className="workflow-chip is-accent auto-monitor-tabular" data-testid="automation-wait-label">
              {t('已等待 {0}s', waitSeconds(waitState.elapsed))}
              {waitState.remaining !== null && ` · ${t('剩余 {0}s', waitSeconds(waitState.remaining))}`}
              {` · ${t('第 {0}/{1} 次', waitState.attempt, waitState.attempts)}`}
            </span>
          )}
          {runState?.fallbackTier && <span className="workflow-chip is-danger">{runState.fallbackTier}</span>}
        </div>
        <div className="auto-monitor-actions">
          <button type="button" className="auto-monitor-btn" onClick={onToggleOrientation} title={t('切换横竖屏')}>
            <RotateCw size={13} />{isPortrait ? t('竖屏') : t('横屏')}
          </button>
          <button type="button" className={`auto-monitor-btn${host === 'overlay' ? ' is-active' : ''}`} onClick={() => onSwitchHost(host === 'overlay' ? 'inline' : 'overlay')}>
            <Monitor size={13} />{t('小窗')}
          </button>
          <button type="button" className={`auto-monitor-btn${host === 'fullscreen' ? ' is-active' : ''}`} onClick={() => onSwitchHost('fullscreen')}>
            <Maximize2 size={13} />{t('全屏')}
          </button>
          <button type="button" className={`auto-monitor-btn${host === 'pip' ? ' is-active' : ''}`} onClick={() => onSwitchHost('pip')}>
            <PictureInPicture2 size={13} />{t('画中画')}
          </button>
          <button type="button" className="auto-monitor-btn" onClick={() => setCollapsed(v => !v)} aria-expanded={!collapsed}>
            {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          </button>
        </div>
      </div>

      {active && taskTotal > 0 && (
        <div className="auto-monitor-progress" role="progressbar" aria-valuemin={0} aria-valuemax={taskTotal} aria-valuenow={taskCurrent}>
          <div className="auto-monitor-progress-fill" style={{ transform: `scaleX(${progressRatio})` }} />
        </div>
      )}

      {!collapsed && host !== 'inline' && (
        <div className="auto-monitor-handoff" role="status">
          <span>{t('画面已交接至 {0}，页内抽帧已暂停以节省资源', host === 'pip' ? t('画中画') : host === 'overlay' ? t('副屏悬浮小窗') : t('原生全屏预览'))}</span>
          <button type="button" className="auto-monitor-btn is-active" onClick={() => onSwitchHost('inline')}>{t('收回页内')}</button>
        </div>
      )}

      {!collapsed && host === 'inline' && (
        <div className="auto-monitor-stage">
          <div className={isPortrait ? 'auto-monitor-portrait-wrap' : undefined}>
          <div className={`auto-monitor-ratio-box${isPortrait ? ' is-portrait' : ''}`} style={isPortrait ? undefined : { paddingBottom: `${Math.min(100, Math.max(35, ratioPct))}%` }}>
            <div className="auto-monitor-canvas">
              <strong className="auto-monitor-pkg">{packageName || t('未选择目标应用')}</strong>
              <span className="auto-monitor-sub">
                {active ? (runState?.focus || runState?.activeNode || t('运行中')) : t('执行时将在副屏实时同步 ROI 框、命中框与点击涟漪')}
              </span>
            </div>
            {showOverlaySvg && (
              <svg className="auto-monitor-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {hit.roi && (
                  <rect
                    x={hit.roi[0] * 100}
                    y={hit.roi[1] * 100}
                    width={Math.max(0, (hit.roi[2] - hit.roi[0]) * 100)}
                    height={Math.max(0, (hit.roi[3] - hit.roi[1]) * 100)}
                    fill="none"
                    stroke="#3b82f6"
                    strokeWidth="0.8"
                    strokeDasharray="2 1.5"
                  />
                )}
                {hit.box && (
                  <rect
                    x={hit.box[0] * 100}
                    y={hit.box[1] * 100}
                    width={Math.max(0, (hit.box[2] - hit.box[0]) * 100)}
                    height={Math.max(0, (hit.box[3] - hit.box[1]) * 100)}
                    fill="rgba(34, 197, 94, 0.16)"
                    stroke="#22c55e"
                    strokeWidth="0.9"
                  />
                )}
                {hit.click && (
                  <circle
                    cx={hit.click[0] * 100}
                    cy={hit.click[1] * 100}
                    r="3"
                    fill="rgba(129, 199, 132, 0.35)"
                    stroke="#81c784"
                    strokeWidth="0.8"
                  />
                )}
              </svg>
            )}
            <span className="auto-monitor-badge">
              {active ? `${runState?.taskName ?? ''}${runState?.activeNode ? ` · ${runState.activeNode}` : ''}` : statusLabel(status)}
            </span>
            <span className={`auto-monitor-lock${runState?.touchLocked ? ' is-locked' : ' is-unlocked'}`}>
              {runState?.touchLocked ? <><Lock size={11} />{t('运行锁定')}</> : <><Unlock size={11} />{t('可手动')}</>}
            </span>
          </div>
          </div>
        </div>
      )}

      {active && (
        <div className="auto-monitor-controls">
          {status === 'paused' ? (
            <button
              type="button"
              className="auto-monitor-btn is-active"
              data-testid={controlTestIds?.resume}
              disabled={controlDisabled}
              onClick={onResume}
            >
              <Play size={13} />{resumeLabel ?? t('继续')}
            </button>
          ) : (
            <button
              type="button"
              className="auto-monitor-btn"
              data-testid={controlTestIds?.pause}
              disabled={controlDisabled}
              onClick={onPause}
            >
              <Pause size={13} />{t('暂停')}
            </button>
          )}
          {onSkip && (
            <button
              type="button"
              className="auto-monitor-btn"
              data-testid={controlTestIds?.skip}
              disabled={controlDisabled || status === 'stopping'}
              onClick={onSkip}
            >
              <SkipForward size={13} />{skipLabel ?? t('跳过当前')}
            </button>
          )}
          <button
            type="button"
            className="auto-monitor-btn is-danger"
            data-testid={controlTestIds?.stop}
            disabled={controlDisabled}
            onClick={onStop}
          >
            <Square size={13} />{t('停止')}
          </button>
        </div>
      )}

      {hit && (
        <div className="auto-monitor-meta auto-monitor-tabular">
          {!active && <span className="auto-monitor-meta-tag">{t('上次命中')}</span>}
          {hit.algorithm && <span>{hit.algorithm}</span>}
          {typeof hit.score === 'number' && <span>{t('得分 {0}', hit.score.toFixed(2))}</span>}
          {hit.actualWidth && hit.actualHeight && (
            <span>{`${hit.referenceWidth ?? width}×${hit.referenceHeight ?? height} → ${hit.actualWidth}×${hit.actualHeight} (${hit.scaleMode ?? 'fit'})`}</span>
          )}
          {active && typeof runState?.jumpBackDepth === 'number' && runState.jumpBackDepth > 0 && (
            <span>{t('回跳深度 {0}', runState.jumpBackDepth)}</span>
          )}
        </div>
      )}

      {candidates.length > 0 && (
        <div className="auto-monitor-meta auto-monitor-tabular" data-testid="automation-candidates">
          <span className="auto-monitor-meta-tag">{t('候选节点')}</span>
          {candidates.map((name, index) => (
            <span className="workflow-chip" key={`${name}-${index}`}>{name}</span>
          ))}
        </div>
      )}
    </section>
  )
}
