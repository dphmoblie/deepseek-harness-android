import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { t } from '../i18n'
import type { MaaFailureFrame, MaaRunHistory, MaaRunHistorySummary } from '../platform/maa'

/** 列表与详情里的开始时间：本地时间 `YYYY-MM-DD HH:mm:ss`，无效时间不冒充事实。 */
function formatMaaHistoryTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function historyStatusLabel(status: string): string {
  switch (status) {
    case 'completed': return t('已完成')
    case 'failed': return t('已失败')
    case 'cancelled': return t('已取消')
    case 'skipped': return t('已跳过')
    case 'unverified': return t('未验证')
    case 'running': return t('运行中')
    case 'interrupted': return t('已中断')
    default: return status || t('待命')
  }
}

function statusChipClass(status: string): string {
  return status === 'failed' || status === 'interrupted' || status === 'unverified' ? 'workflow-chip is-danger' : 'workflow-chip'
}

export function MaaRunHistoryPanel({
  runs,
  listLoading,
  listLoaded,
  listError,
  selectedRunId,
  detail,
  detailLoading,
  detailError,
  failureFrame,
  failureLoadingKey,
  failureError,
  eventsSection,
  onRefresh,
  onSelectRun,
  onReplay,
  onViewFailure,
}: {
  runs: MaaRunHistorySummary[]
  listLoading: boolean
  /** 至少完成过一次列表读取；未读完前不能把空数组说成「暂无运行历史」。 */
  listLoaded: boolean
  listError: string
  selectedRunId: string | null
  detail: MaaRunHistory | null
  detailLoading: boolean
  detailError: string
  /** 当前选中运行的失败现场截图；已由父组件按 runId 过滤。 */
  failureFrame: MaaFailureFrame | null
  /** 正在请求的 `${runId}:${index}`；用于禁用重复点击。 */
  failureLoadingKey: string | null
  failureError: string
  /** 事件列表（由工作台用 GroupedTaskLogs 渲染，只传尾部）。 */
  eventsSection?: ReactNode
  onRefresh: () => void
  onSelectRun: (runId: string) => void
  onReplay: () => void
  onViewFailure: (runId: string, index: number) => void
}) {
  return (
    <div className="maa-panel maa-history" data-testid="maa-history-panel">
      <div className="workflow-card-head">
        <strong>{t('运行历史')}</strong>
        <button type="button" className="button button-secondary compact-button" disabled={listLoading} onClick={onRefresh}>
          <RefreshCw size={14} />{t('刷新历史')}
        </button>
      </div>
      {listError && <p className="settings-note" role="alert">{listError}</p>}
      {listLoading && runs.length === 0 && <p className="settings-note">{t('正在读取运行历史…')}</p>}
      {!listLoading && listLoaded && runs.length === 0 && !listError && (
        <p className="settings-note" data-testid="maa-history-empty">{t('暂无运行历史')}</p>
      )}
      {runs.length > 0 && (
        <div className="maa-history-list">
          {runs.map(run => (
            <button
              type="button"
              key={run.runId}
              data-testid={`maa-history-run-${run.runId}`}
              className={`maa-history-item${selectedRunId === run.runId ? ' is-selected' : ''}`}
              aria-pressed={selectedRunId === run.runId}
              onClick={() => onSelectRun(run.runId)}
            >
              <span className="maa-history-time auto-monitor-tabular">{formatMaaHistoryTime(run.startedAtMs)}</span>
              <span className={statusChipClass(run.status)}>{historyStatusLabel(run.status)}</span>
              <span className="maa-history-task">{run.taskName?.trim() || t('未记录任务')}</span>
              <span className="workflow-chip">{t('{0} 条事件', run.eventCount)}</span>
              {run.interrupted && run.status !== 'interrupted' && <span className="workflow-chip is-danger">{t('已中断')}</span>}
              {run.errorCode && <span className="workflow-chip is-danger">{run.errorCode}</span>}
            </button>
          ))}
        </div>
      )}
      {!selectedRunId && (
        <p className="settings-note" data-testid="maa-history-hint">{t('选择一条运行记录查看详情')}</p>
      )}
      {selectedRunId && (
        <div className="maa-history-detail" data-testid="maa-history-detail">
          {detailError && <p className="settings-note" role="alert">{detailError}</p>}
          {detailLoading && !detail && <p className="settings-note">{t('正在读取运行详情…')}</p>}
          {detail && detail.runId === selectedRunId && (
            <>
              <div className="workflow-meta-row">
                <span className={statusChipClass(detail.status)}>{historyStatusLabel(detail.status)}</span>
                <span className="auto-monitor-tabular">{formatMaaHistoryTime(detail.startedAtMs)}</span>
                {detail.taskName && <span className="workflow-chip">{detail.taskName}</span>}
                <span className="workflow-chip">{t('{0} 条事件', detail.eventCount)}</span>
                <span className="workflow-chip">{detail.runId}</span>
              </div>
              {detail.errorCode && (
                <p className="settings-note" role="alert">
                  {`${detail.errorCode}${detail.errorMessage ? ` · ${detail.errorMessage}` : ''}`}
                </p>
              )}
              <div className="workflow-actions-row">
                <button type="button" className="button button-secondary compact-button" onClick={onReplay}>
                  {t('在节点图中回放')}
                </button>
              </div>
              {eventsSection}
              <div className="workflow-card-head">
                <strong>{t('失败现场')}</strong>
              </div>
              {detail.failures.length === 0 && <p className="settings-note">{t('无失败现场记录')}</p>}
              {detail.failures.map(failure => {
                const key = `${detail.runId}:${failure.index}`
                return (
                  <div className="maa-failure-item" key={key} data-testid={`maa-failure-${failure.index}`}>
                    <div className="workflow-meta-row">
                      <strong>{`#${failure.index + 1}`}</strong>
                      {failure.event && <span className="workflow-chip is-danger">{failure.event}</span>}
                      {failure.node && <span className="workflow-chip">{failure.node}</span>}
                      {typeof failure.score === 'number' && (
                        <span className="workflow-chip">{t('评分 {0}', failure.score.toFixed(2))}</span>
                      )}
                    </div>
                    {failure.reason && <small className="settings-note">{failure.reason}</small>}
                    <div className="workflow-actions-row">
                      <button
                        type="button"
                        className="button button-secondary compact-button"
                        disabled={failureLoadingKey === key}
                        onClick={() => onViewFailure(detail.runId, failure.index)}
                      >
                        {t('查看现场')}
                      </button>
                    </div>
                  </div>
                )
              })}
              {failureError && <p className="settings-note" role="alert">{failureError}</p>}
              {failureFrame && failureFrame.runId === detail.runId && (
                <div className="maa-failure-frame">
                  <img
                    alt={t('失败现场截图')}
                    data-testid="maa-failure-frame"
                    src={`data:${failureFrame.mime};base64,${failureFrame.base64}`}
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
