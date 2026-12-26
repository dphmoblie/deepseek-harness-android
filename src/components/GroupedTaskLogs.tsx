import { useMemo, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { t } from '../i18n'
import type { AutomationTaskLogEntry } from '../platform/automationMonitor'
import './AutomationWorkbench.css'

function isAlertLogEntry(entry: AutomationTaskLogEntry): boolean {
  if (entry.tier && entry.tier !== 'INFO') return true
  return /FAIL|ERROR|STAGNANT|TIMEOUT|EXTERNAL/i.test(entry.event)
}

export function GroupedTaskLogs({ logs }: { logs: AutomationTaskLogEntry[] }) {
  const [filter, setFilter] = useState('')
  const [onlyAlerts, setOnlyAlerts] = useState(false)
  const [copied, setCopied] = useState(false)
  const grouped = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const map = new Map<string, AutomationTaskLogEntry[]>()
    for (const entry of logs) {
      if (onlyAlerts && !isAlertLogEntry(entry)) continue
      if (q && !`${entry.task} ${entry.node} ${entry.event} ${entry.detail}`.toLowerCase().includes(q)) continue
      const key = entry.task || t('未分组')
      const list = map.get(key)
      if (list) list.push(entry)
      else map.set(key, [entry])
    }
    return [...map.entries()]
  }, [filter, logs, onlyAlerts])

  const copyAll = () => {
    const text = logs.map(item => `[${item.tier || 'INFO'}] ${item.task} / ${item.node} ${item.event} ${item.detail}`).join('\n')
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    }).catch(() => undefined)
  }

  return (
    <div className="workbench-panel" data-testid="grouped-task-logs">
      <div className="workflow-card-head">
        <strong>{t('按任务分组执行日志')}</strong>
        <div className="workflow-actions-row">
          <input
            type="search"
            className="workbench-search-input"
            value={filter}
            placeholder={t('筛选任务或节点')}
            aria-label={t('筛选任务或节点')}
            onChange={event => setFilter(event.target.value)}
          />
          <button
            type="button"
            className={`workbench-tab${onlyAlerts ? ' is-active' : ''}`}
            aria-pressed={onlyAlerts}
            onClick={() => setOnlyAlerts(v => !v)}
          >
            {t('只看异常')}
          </button>
          <button type="button" className="button button-secondary compact-button" disabled={logs.length === 0} onClick={copyAll}>
            {copied ? <Check size={14} /> : <Copy size={14} />}{copied ? t('已复制') : t('复制日志')}
          </button>
        </div>
      </div>
      {grouped.length === 0 && <p className="settings-note">{t('暂无执行日志')}</p>}
      {grouped.map(([task, entries]) => {
        const alertCount = entries.filter(isAlertLogEntry).length
        return (
          <details className="workbench-log-group" key={task} open>
            <summary className="workbench-log-summary">
              <span>{`${task} (${entries.length})`}</span>
              {alertCount > 0 && <span className="workflow-chip is-danger">{alertCount}</span>}
            </summary>
            <ul className="workbench-log-list">
              {entries.slice(-40).map((entry, idx) => (
                <li key={`${entry.atMs}-${idx}`} className={isAlertLogEntry(entry) ? 'is-warn' : undefined}>
                  {entry.tier && <span className="workflow-chip is-danger">{entry.tier}</span>}{' '}
                  <strong>{entry.event}</strong>{' '}
                  {entry.node && <span>{entry.node}</span>}{' '}
                  {typeof entry.score === 'number' && <span>({entry.score.toFixed(2)})</span>}{' '}
                  {entry.detail && <span>{entry.detail}</span>}
                </li>
              ))}
            </ul>
          </details>
        )
      })}
    </div>
  )
}
