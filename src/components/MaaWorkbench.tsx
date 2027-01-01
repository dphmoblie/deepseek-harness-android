import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Copy, Play, RefreshCw, RotateCcw, Save, ShieldAlert, Trash2, X } from 'lucide-react'
import { t } from '../i18n'
import type { RuntimeBridge } from '../platform/types'
import {
  DEFAULT_MAA_FALLBACK,
  checkInputOptionValue,
  collectMaaHistoryNodes,
  edgeTargetName,
  hasNodeOverride,
  type AutomationTaskLogEntry,
  type MaaFailureFrame,
  type MaaFallbackPolicy,
  type MaaGraphNode,
  type MaaHistoryNodeMark,
  type MaaOptionSpec,
  type MaaPackageDetail,
  type MaaPackageState,
  type MaaRunHistory,
  type MaaRunHistorySummary,
  type MaaRunState,
  type MaaSurfaceHost,
  type VirtualScreenConflict,
} from '../platform/maa'
import { AutomationMonitor } from './AutomationMonitor'
import { MaaRunHistoryPanel } from './MaaRunHistoryPanel'
import { RecoverySession } from './WorkflowLibrary'
import './MaaWorkbench.css'

type WorkbenchTab = 'tasks' | 'options' | 'nodes' | 'fallback' | 'logs' | 'history'
type NodeFilter = 'all' | 'override' | 'external' | 'TemplateMatch' | 'OCR' | 'ColorMatch' | 'history'

const MAA_HISTORY_LIMIT = 30
const MAA_HISTORY_EVENT_RENDER_LIMIT = 300

function isAlertLogEntry(entry: AutomationTaskLogEntry): boolean {
  if (entry.tier && entry.tier !== 'INFO') return true
  return /FAIL|ERROR|STAGNANT|TIMEOUT|EXTERNAL/i.test(entry.event)
}

export function GroupedTaskLogs({
  logs,
  onNodeClick,
  groupByNode = false,
  entryLimit = 40,
}: {
  logs: AutomationTaskLogEntry[]
  onNodeClick?: (node: string) => void
  /** 历史详情里在任务分组内再按节点分组；生产日志保持原来的扁平行。 */
  groupByNode?: boolean
  /** 每组最多渲染的尾部条数；实时日志沿用 40，历史回放由调用方放宽。 */
  entryLimit?: number
}) {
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

  const renderEntry = (entry: AutomationTaskLogEntry, idx: number) => (
    <li key={`${entry.atMs}-${idx}`} className={isAlertLogEntry(entry) ? 'is-warn' : undefined}>
      {entry.tier && <span className="workflow-chip is-danger">{entry.tier}</span>}{' '}
      <strong>{entry.event}</strong>{' '}
      {entry.node && (onNodeClick
        ? <button type="button" className="maa-node-link" onClick={() => onNodeClick(entry.node)}>{entry.node}</button>
        : <span>{entry.node}</span>)}{' '}
      {typeof entry.score === 'number' && <span>({entry.score.toFixed(2)})</span>}{' '}
      {entry.detail && <span>{entry.detail}</span>}
    </li>
  )

  const renderEntries = (entries: AutomationTaskLogEntry[]) => (
    <ul className="maa-log-list">
      {entries.slice(-Math.max(1, entryLimit)).map(renderEntry)}
    </ul>
  )

  return (
    <div className="maa-panel" data-testid="grouped-task-logs">
      <div className="workflow-card-head">
        <strong>{t('按任务分组执行日志')}</strong>
        <div className="workflow-actions-row">
          <input
            type="search"
            className="maa-search-input"
            value={filter}
            placeholder={t('筛选任务或节点')}
            aria-label={t('筛选任务或节点')}
            onChange={event => setFilter(event.target.value)}
          />
          <button
            type="button"
            className={`maa-tab${onlyAlerts ? ' is-active' : ''}`}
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
          <details className="maa-log-group" key={task} open>
            <summary className="maa-log-summary">
              <span>{`${task} (${entries.length})`}</span>
              {alertCount > 0 && <span className="workflow-chip is-danger">{alertCount}</span>}
            </summary>
            {groupByNode
              ? (() => {
                const byNode = new Map<string, AutomationTaskLogEntry[]>()
                for (const entry of entries) {
                  const key = entry.node?.trim() || t('未分组')
                  const list = byNode.get(key)
                  if (list) list.push(entry)
                  else byNode.set(key, [entry])
                }
                return [...byNode.entries()].map(([node, nodeEntries]) => (
                  <details className="maa-log-node-group" key={node} open>
                    <summary className="maa-log-summary">{`${node} (${nodeEntries.length})`}</summary>
                    {renderEntries(nodeEntries)}
                  </details>
                ))
              })()
              : renderEntries(entries)}
          </details>
        )
      })}
    </div>
  )
}

function OptionField({
  id,
  spec,
  value,
  onChange,
}: {
  id: string
  spec: MaaOptionSpec
  value: unknown
  onChange: (next: unknown) => void
}) {
  const kind = spec.type ?? 'select'
  if (kind === 'input') {
    const obj = (typeof value === 'object' && value !== null && !Array.isArray(value))
      ? (value as Record<string, string>) : {}
    return (
      <div className="maa-node-card">
        <strong>{spec.label || id}</strong>
        {spec.description && <small className="settings-note">{spec.description}</small>}
        {(spec.inputs ?? []).map(inp => {
          const cur = obj[inp.name] ?? inp.default ?? ''
          const err = checkInputOptionValue(inp, cur)
          return (
            <label className="field" key={inp.name}>
              <span>{inp.label || inp.name}</span>
              <input
                type="text"
                value={cur}
                onChange={e => onChange({ ...obj, [inp.name]: e.target.value })}
              />
              {err && <small role="alert">{err}</small>}
            </label>
          )
        })}
      </div>
    )
  }
  const cases = spec.cases ?? []
  if (kind === 'checkbox') {
    const list = Array.isArray(value) ? value.map(String) : Array.isArray(spec.default_case) ? spec.default_case.map(String) : []
    return (
      <div className="maa-node-card">
        <strong>{spec.label || id}</strong>
        {spec.description && <small className="settings-note">{spec.description}</small>}
        <div className="workflow-check-row">
          {cases.map(item => (
            <label key={item.name}>
              <input
                type="checkbox"
                checked={list.includes(item.name)}
                onChange={e => onChange(e.target.checked ? [...list, item.name] : list.filter(x => x !== item.name))}
              />
              <span>{item.label || item.name}</span>
            </label>
          ))}
        </div>
      </div>
    )
  }
  const selected = typeof value === 'string'
    ? value
    : typeof spec.default_case === 'string'
      ? spec.default_case
      : (cases[0]?.name ?? '')
  return (
    <label className="field">
      <span>{spec.label || id}</span>
      <select value={selected} onChange={e => onChange(e.target.value)}>
        {cases.map(item => (
          <option key={item.name} value={item.name}>{item.label || item.name}</option>
        ))}
      </select>
      {spec.description && <small className="settings-note">{spec.description}</small>}
    </label>
  )
}

export function MaaWorkbench({
  bridge,
  packageId,
  recoverySessionId,
  onRecoverySessionChange,
  blocked,
  onDeleted,
  onChanged,
}: {
  bridge: RuntimeBridge
  packageId: string
  recoverySessionId: string
  onRecoverySessionChange?: (next: string) => void
  blocked: boolean
  onDeleted: () => void
  onChanged: () => void
}) {
  const [detail, setDetail] = useState<MaaPackageDetail | null>(null)
  const [draft, setDraft] = useState<MaaPackageState | null>(null)
  const [activeTask, setActiveTask] = useState('')
  const [tab, setTab] = useState<WorkbenchTab>('tasks')
  const [nodeSearch, setNodeSearch] = useState('')
  const [nodeFilter, setNodeFilter] = useState<NodeFilter>('all')
  const [focusNode, setFocusNode] = useState<string | null>(null)
  const [host, setHost] = useState<MaaSurfaceHost>('inline')
  const [runState, setRunState] = useState<MaaRunState | null>(null)
  const [conflict, setConflict] = useState<{ data: VirtualScreenConflict; mode: 'single_task' | 'single_app'; task?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const nodeRefs = useRef(new Map<string, HTMLDivElement>())
  const [historyRuns, setHistoryRuns] = useState<MaaRunHistorySummary[]>([])
  const [historyListLoading, setHistoryListLoading] = useState(false)
  const [historyListLoaded, setHistoryListLoaded] = useState(false)
  const [historyListError, setHistoryListError] = useState('')
  const [historySelectedRunId, setHistorySelectedRunId] = useState<string | null>(null)
  const [historyDetail, setHistoryDetail] = useState<MaaRunHistory | null>(null)
  const [historyDetailLoading, setHistoryDetailLoading] = useState(false)
  const [historyDetailError, setHistoryDetailError] = useState('')
  const [historyReplay, setHistoryReplay] = useState<{ runId: string; marks: Map<string, MaaHistoryNodeMark> } | null>(null)
  const [failureFrame, setFailureFrame] = useState<MaaFailureFrame | null>(null)
  const [failureLoadingKey, setFailureLoadingKey] = useState<string | null>(null)
  const [failureError, setFailureError] = useState('')
  const historyListRequestRef = useRef(0)
  const historyDetailRequestRef = useRef(0)
  const failureRequestRef = useRef(0)
  const runActiveRef = useRef(false)

  const loadHistory = useCallback(async () => {
    const request = historyListRequestRef.current + 1
    historyListRequestRef.current = request
    setHistoryListLoading(true)
    setHistoryListError('')
    try {
      const result = await bridge.listMaaRunHistory({ packageId, limit: MAA_HISTORY_LIMIT })
      if (historyListRequestRef.current !== request) return
      // 原生已按 packageId 过滤；再按同一标识兜底，缺 packageId 的旧记录不冒充当前包的运行。
      setHistoryRuns(result.runs.filter(run => run.packageId === packageId))
      setHistoryListLoaded(true)
    } catch (reason) {
      if (historyListRequestRef.current !== request) return
      setHistoryListError(reason instanceof Error ? reason.message : t('读取运行历史失败'))
    } finally {
      if (historyListRequestRef.current === request) setHistoryListLoading(false)
    }
  }, [bridge, packageId])

  const selectHistoryRun = useCallback((runId: string) => {
    const request = historyDetailRequestRef.current + 1
    historyDetailRequestRef.current = request
    failureRequestRef.current += 1
    setHistorySelectedRunId(runId)
    setHistoryDetail(null)
    setHistoryDetailError('')
    setHistoryDetailLoading(true)
    setFailureFrame(null)
    setFailureError('')
    setFailureLoadingKey(null)
    void bridge.getMaaRunHistory({ runId }).then(result => {
      if (historyDetailRequestRef.current !== request) return
      if (result.runId !== runId) {
        setHistoryDetailError(t('读取运行详情失败'))
        return
      }
      setHistoryDetail(result)
    }, reason => {
      if (historyDetailRequestRef.current !== request) return
      setHistoryDetailError(reason instanceof Error ? reason.message : t('读取运行详情失败'))
    }).finally(() => {
      if (historyDetailRequestRef.current === request) setHistoryDetailLoading(false)
    })
  }, [bridge])

  const viewFailureFrame = useCallback(async (runId: string, index: number) => {
    const key = `${runId}:${index}`
    const request = failureRequestRef.current + 1
    failureRequestRef.current = request
    setFailureLoadingKey(key)
    setFailureFrame(null)
    setFailureError('')
    try {
      const frame = await bridge.getMaaFailureFrame({ runId, index })
      if (failureRequestRef.current !== request) return
      setFailureFrame(frame)
    } catch (reason) {
      if (failureRequestRef.current !== request) return
      setFailureError(reason instanceof Error ? reason.message : t('读取失败现场失败'))
    } finally {
      if (failureRequestRef.current === request) setFailureLoadingKey(null)
    }
  }, [bridge])

  const replayHistory = useCallback(() => {
    if (!historyDetail) return
    const marks = collectMaaHistoryNodes(historyDetail.events)
    setHistoryReplay({ runId: historyDetail.runId, marks })
    setNodeSearch('')
    setNodeFilter('all')
    setTab('nodes')
    setMessage(t('已载入 {0} 个节点的历史回放', marks.size))
  }, [historyDetail])

  const openNodeFromHistory = useCallback((target: string) => {
    const id = target.trim()
    if (!id) return
    setNodeSearch('')
    setNodeFilter('all')
    setTab('nodes')
    setFocusNode(id)
  }, [])

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 3500)
    return () => window.clearTimeout(timer)
  }, [message])

  useEffect(() => {
    if (!focusNode || tab !== 'nodes') return
    nodeRefs.current.get(focusNode)?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [focusNode, tab])

  const load = useCallback(async (task?: string, nextDraft?: MaaPackageState) => {
    try {
      const result = await bridge.getMaaPackageDetail({ packageId, task, ...(nextDraft ? { state: nextDraft } : {}) })
      setDetail(result)
      if (!nextDraft) setDraft({ ...result.state, fallback: { ...DEFAULT_MAA_FALLBACK, ...result.state.fallback } })
      setActiveTask(result.task)
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('读取配置包失败'))
    }
  }, [bridge, packageId])

  useEffect(() => {
    void load()
  }, [load])

  const pollRun = useCallback(async () => {
    try {
      const state = await bridge.getMaaRunState()
      setRunState(state)
    } catch {
      // 浏览器预览环境静默跳过
    }
  }, [bridge])

  useEffect(() => {
    void pollRun()
    const timer = window.setInterval(() => {
      void pollRun()
    }, runState?.active ? 800 : 2500)
    return () => window.clearInterval(timer)
  }, [pollRun, runState?.active])

  useEffect(() => {
    // 切换配置包：丢弃上一个包的运行历史、详情、回放与失败现场，并让在途请求失效。
    historyListRequestRef.current += 1
    historyDetailRequestRef.current += 1
    failureRequestRef.current += 1
    setHistoryRuns([])
    setHistoryListError('')
    setHistoryListLoading(false)
    setHistoryListLoaded(false)
    setHistorySelectedRunId(null)
    setHistoryDetail(null)
    setHistoryDetailError('')
    setHistoryDetailLoading(false)
    setHistoryReplay(null)
    setFailureFrame(null)
    setFailureError('')
    setFailureLoadingKey(null)
  }, [packageId])

  useEffect(() => {
    if (tab !== 'history') return
    void loadHistory()
  }, [tab, loadHistory])

  useEffect(() => {
    // 运行从 active 变为 inactive 即视为结束，刷新一次历史列表。
    const activeNow = runState?.active === true
    const wasActive = runActiveRef.current
    runActiveRef.current = activeNow
    if (wasActive && !activeNow) void loadHistory()
  }, [runState?.active, loadHistory])

  const dirty = useMemo(() => {
    if (!detail || !draft) return false
    const baseline: MaaPackageState = { ...detail.state, fallback: { ...DEFAULT_MAA_FALLBACK, ...detail.state.fallback } }
    return JSON.stringify(draft) !== JSON.stringify(baseline)
  }, [detail, draft])

  const filteredNodes = useMemo(() => {
    const graph = detail?.graph ?? []
    const q = nodeSearch.trim().toLowerCase()
    const marks = historyReplay?.marks
    return graph.filter((node: MaaGraphNode) => {
      if (nodeFilter === 'history' && !marks?.get(node.id)?.count) return false
      if (nodeFilter === 'override' && !hasNodeOverride(node)) return false
      if (nodeFilter === 'external' && !node.externalCustom) return false
      if (nodeFilter !== 'all' && nodeFilter !== 'override' && nodeFilter !== 'external' && nodeFilter !== 'history'
        && node.recognition !== nodeFilter) return false
      if (q && !`${node.id} ${node.focus} ${node.recognition} ${node.action} ${node.custom ?? ''}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [detail?.graph, historyReplay?.marks, nodeFilter, nodeSearch])

  const saveState = async (reset = false) => {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try {
      await bridge.saveMaaPackageState({ packageId, reset, state: reset ? undefined : draft ?? undefined })
      await load(activeTask)
      setMessage(reset ? t('已重置为默认配置') : t('配置已保存'))
      onChanged()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('保存配置失败'))
    } finally { setBusy(false) }
  }

  const run = async (mode: 'single_task' | 'single_app', forceSwitch = false) => {
    if (busy || blocked) return
    setBusy(true); setError(''); setMessage('')
    try {
      if (draft && !forceSwitch) {
        await bridge.saveMaaPackageState({ packageId, state: draft })
      }
      const res = await bridge.runMaaTask({
        packageId,
        mode,
        task: mode === 'single_task' ? activeTask : undefined,
        showOverlay: true,
        forceSwitch,
        recoverySessionId: recoverySessionId || undefined,
      })
      if (!res.started && res.conflict) {
        setConflict({ data: res.conflict, mode, task: activeTask })
        return
      }
      setConflict(null)
      setRunState(res.state)
      setHost('overlay')
      setMessage(mode === 'single_task' ? t('已开始单任务试跑') : t('已开始单应用连续执行'))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('启动执行失败'))
    } finally { setBusy(false) }
  }

  const switchHost = async (next: MaaSurfaceHost) => {
    try {
      const res = await bridge.setVirtualScreenSurfaceHost({ host: next })
      setHost(res.host)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('切换显示方式失败'))
    }
  }

  if (!detail || !draft) {
    return error ? <p className="settings-note" role="alert">{error}</p> : <p className="settings-note">{t('正在读取配置包…')}</p>
  }

  const visibleTasks = draft.order.filter(name => {
    if (!draft.group) return true
    const entry = detail.tasks.find(item => item.name === name)
    if (!entry?.group) return true
    const groups = Array.isArray(entry.group) ? entry.group : [entry.group]
    return groups.includes(draft.group)
  })
  const fallback: MaaFallbackPolicy = { ...DEFAULT_MAA_FALLBACK, ...draft.fallback }
  const setFallback = (patch: Partial<MaaFallbackPolicy>) => setDraft({ ...draft, fallback: { ...fallback, ...patch } })
  const aiNotReady = (fallback.failure === 'ai' || fallback.external === 'ai') && (!fallback.harnessCallable || !recoverySessionId)

  const applyPreset = (presetName: string) => {
    const preset = detail.presets.find(p => p.name === presetName)
    if (!preset) {
      setDraft({ ...draft, preset: '' })
      return
    }
    const enabledNames = new Set((preset.task ?? []).filter(x => x.enabled !== false).map(x => x.name))
    const nextValues = { ...draft.values }
    for (const item of preset.task ?? []) {
      if (item.option) nextValues[item.name] = { ...(nextValues[item.name] ?? {}), ...item.option }
    }
    setDraft({
      ...draft,
      preset: presetName,
      selected: draft.order.filter(name => enabledNames.has(name)),
      values: nextValues,
    })
  }

  const moveTask = (index: number, delta: number) => {
    const next = [...draft.order]
    const target = index + delta
    if (target < 0 || target >= next.length) return
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    setDraft({ ...draft, order: next })
  }

  const normalizedVersion = detail.version.replace(/^v/i, '')
  const showVersionSuffix = normalizedVersion !== '' && !detail.title.toLowerCase().includes(`v${normalizedVersion.toLowerCase()}`)
  const isRunActive = runState?.active === true
  const visibleSelectedCount = visibleTasks.filter(name => draft.selected.includes(name)).length
  const hasNodeFilter = nodeSearch.trim() !== '' || nodeFilter !== 'all'

  const jumpToNode = (targetId: string) => {
    if (!filteredNodes.some(n => n.id === targetId)) {
      setNodeSearch('')
      setNodeFilter('all')
    }
    setFocusNode(targetId)
  }

  // 历史详情只渲染尾部一批事件；完整事件仍留在详情对象里用于节点回放统计。
  const historyEvents = historyDetail?.events ?? []
  const historyEventTail = historyEvents.length > MAA_HISTORY_EVENT_RENDER_LIMIT
    ? historyEvents.slice(-MAA_HISTORY_EVENT_RENDER_LIMIT)
    : historyEvents
  const historyEventsSection = historyDetail ? (
    <>
      {historyEventTail.length < historyDetail.eventCount && (
        <p className="settings-note">
          {t('仅显示最近 {0} 条事件（共 {1} 条）', historyEventTail.length, historyDetail.eventCount)}
        </p>
      )}
      <GroupedTaskLogs
        logs={historyEventTail}
        groupByNode
        entryLimit={MAA_HISTORY_EVENT_RENDER_LIMIT}
        onNodeClick={openNodeFromHistory}
      />
    </>
  ) : null

  return (
    <div className="maa-workbench" data-testid="maa-workbench">
      {conflict && (
        <div className="dialog-backdrop" role="presentation">
          <div className="dialog" role="dialog" aria-modal="true" aria-label={t('副屏占用确认')}>
            <h3>{t('副屏正被其他应用占用')}</h3>
            <p className="settings-note">
              {t('当前副屏运行 {0}（{1}×{2}），目标应用为 {3}。是否结束旧副屏并切换执行？',
                conflict.data.occupyingPackage, conflict.data.width, conflict.data.height, conflict.data.requestedPackage)}
            </p>
            <div className="workflow-actions-row">
              <button type="button" className="button button-primary" onClick={() => { void run(conflict.mode, true) }}>{t('结束旧副屏并切换执行')}</button>
              <button type="button" className="button button-secondary" onClick={() => setConflict(null)}>{t('取消')}</button>
            </div>
          </div>
        </div>
      )}

      <div className="workflow-card-head">
        <div>
          <div className="auto-monitor-title">
            <strong>{detail.title}</strong>
            {dirty && <span className="workflow-chip is-accent">{t('未保存')}</span>}
          </div>
          <small className="settings-note">
            {`${showVersionSuffix ? `v${normalizedVersion} · ` : ''}${detail.tasks.length} ${t('任务')} · ${detail.builtinNodeCount ?? 0} ${t('内置原语')} · ${detail.externalNodeCount ?? 0} ${t('外部扩展')}`}
          </small>
        </div>
        <div className="workflow-actions-row">
          <button type="button" className={`button ${dirty ? 'button-primary' : 'button-secondary'} compact-button`} disabled={busy} onClick={() => { void saveState(false) }}>
            <Save size={14} />{t('保存')}
          </button>
          <button type="button" className="button button-secondary compact-button" disabled={busy} onClick={() => { void saveState(true) }}>
            <RotateCcw size={14} />{t('重置')}
          </button>
          <button type="button" className="button button-secondary compact-button" disabled={busy} onClick={() => { void bridge.deleteMaaPackage({ packageId }).then(onDeleted).catch(e => setError(String(e))) }}>
            <Trash2 size={14} />{t('删除包')}
          </button>
        </div>
      </div>

      <div className="maa-split">
        <div className="maa-split-monitor">
          <AutomationMonitor
            packageName={draft.packageName}
            width={draft.width}
            height={draft.height}
            host={host}
            runState={runState}
            onSwitchHost={next => { void switchHost(next) }}
            onToggleOrientation={() => setDraft({ ...draft, width: draft.height, height: draft.width })}
            onPause={() => { void bridge.pauseMaaAutomation().then(setRunState) }}
            onResume={() => { void bridge.resumeMaaAutomation().then(setRunState) }}
            onStop={() => { void bridge.stopMaaAutomation().then(setRunState) }}
            onSkip={() => { void bridge.skipMaaAutomation().then(setRunState) }}
          />
          <div className="maa-run-bar">
            <button
              type="button"
              className="button button-secondary compact-button"
              disabled={busy || blocked || isRunActive || !activeTask}
              title={activeTask ? t('试跑：{0}', activeTask) : undefined}
              onClick={() => { void run('single_task') }}
            >
              <Play size={14} />{t('单任务试跑')}
            </button>
            <button
              type="button"
              className="button button-primary compact-button"
              disabled={busy || blocked || isRunActive || draft.selected.length === 0}
              onClick={() => { void run('single_app') }}
            >
              <Play size={14} />{t('单应用执行 ({0})', draft.selected.length)}
            </button>
          </div>
          {(error || message) && (
            <div className={`maa-feedback ${error ? 'is-error' : 'is-success'}`} role={error ? 'alert' : 'status'} style={{ marginTop: 8 }}>
              <span>{error || message}</span>
              <button type="button" className="icon-button" aria-label={t('关闭提示')} onClick={() => { setError(''); setMessage('') }}>
                <X size={14} />
              </button>
            </div>
          )}
        </div>

        <div className="maa-split-body">
          <div className="maa-tabs" role="tablist" aria-label={t('工作台视图')}>
            {([
              ['tasks', t('任务链')],
              ['options', t('参数配置')],
              ['nodes', t('节点过程')],
              ['fallback', t('兜底')],
              ['logs', t('日志')],
              ['history', t('历史')],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`maa-tab${tab === key ? ' is-active' : ''}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="maa-split-body-cols" style={{ marginTop: 8 }}>
            {(tab === 'tasks' || (typeof window !== 'undefined' && window.innerWidth >= 960)) && (
              <div className="maa-panel">
                <div className="workflow-inline-grid">
                  {detail.groups.length > 0 && (
                    <label className="field">
                      <span>{t('分组')}</span>
                      <select value={draft.group} onChange={e => setDraft({ ...draft, group: e.target.value })}>
                        <option value="">{t('全部分组')}</option>
                        {detail.groups.map(g => <option key={g.name} value={g.name}>{g.label || g.name}</option>)}
                      </select>
                    </label>
                  )}
                  {detail.presets.length > 0 && (
                    <label className="field">
                      <span>{t('方案预设')}</span>
                      <select value={draft.preset} onChange={e => applyPreset(e.target.value)}>
                        <option value="">{t('自定义')}</option>
                        {detail.presets.map(p => <option key={p.name} value={p.name}>{p.label || p.name}</option>)}
                      </select>
                    </label>
                  )}
                </div>
                <div className="maa-task-toolbar">
                  <span>{t('已选 {0} / {1}', visibleSelectedCount, visibleTasks.length)}</span>
                  <div className="auto-monitor-actions">
                    <button
                      type="button"
                      className="auto-monitor-btn"
                      onClick={() => setDraft({
                        ...draft,
                        preset: '',
                        selected: [...new Set([...draft.selected, ...visibleTasks])],
                      })}
                    >
                      {t('全选')}
                    </button>
                    <button
                      type="button"
                      className="auto-monitor-btn"
                      disabled={visibleSelectedCount === 0}
                      onClick={() => setDraft({
                        ...draft,
                        preset: '',
                        selected: draft.selected.filter(name => !visibleTasks.includes(name)),
                      })}
                    >
                      {t('清空')}
                    </button>
                  </div>
                </div>
                {visibleTasks.map(name => {
                  const fullIdx = draft.order.indexOf(name)
                  const checked = draft.selected.includes(name)
                  const isRunningTask = isRunActive && runState?.taskName === name
                  return (
                    <div className={`maa-task-row${activeTask === name ? ' is-selected' : ''}${isRunningTask ? ' is-running' : ''}`} key={name}>
                      <div className="maa-task-name">
                        <input
                          type="checkbox"
                          checked={checked}
                          aria-label={t('勾选任务 {0}', name)}
                          onChange={e => setDraft({
                            ...draft,
                            preset: '',
                            selected: e.target.checked ? [...draft.selected, name] : draft.selected.filter(x => x !== name),
                          })}
                        />
                        {isRunningTask && <span className="auto-monitor-status-dot is-running" aria-hidden="true" />}
                        <button type="button" aria-current={activeTask === name ? 'true' : undefined} onClick={() => { setActiveTask(name); void load(name, draft) }}>{name}</button>
                      </div>
                      <div className="auto-monitor-actions">
                        <button type="button" className="icon-button" disabled={fullIdx <= 0} aria-label={t('上移 {0}', name)} onClick={() => moveTask(fullIdx, -1)}><ArrowUp size={14} /></button>
                        <button type="button" className="icon-button" disabled={fullIdx >= draft.order.length - 1} aria-label={t('下移 {0}', name)} onClick={() => moveTask(fullIdx, 1)}><ArrowDown size={14} /></button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <div>
              {tab === 'options' && (
                <div className="maa-panel">
                  <div className="workflow-inline-grid">
                    <label className="field">
                      <span>{t('目标应用包名')}</span>
                      <input type="text" value={draft.packageName} onChange={e => setDraft({ ...draft, packageName: e.target.value })} />
                    </label>
                    <label className="field">
                      <span>{t('跨分辨率适配')}</span>
                      <select value={draft.scaleMode} onChange={e => setDraft({ ...draft, scaleMode: e.target.value as MaaPackageState['scaleMode'] })}>
                        <option value="fit">{t('等比适配（推荐）')}</option>
                        <option value="normalized">{t('比例拉伸')}</option>
                        <option value="strict">{t('严格像素一致')}</option>
                      </select>
                    </label>
                  </div>
                  <div className="workflow-card-head">
                    <strong>{`${activeTask} · ${t('联动参数')}`}</strong>
                    <button type="button" className="button button-secondary compact-button" onClick={() => { void load(activeTask, draft) }}>
                      <RefreshCw size={14} />{t('重算节点')}
                    </button>
                  </div>
                  {detail.active.length === 0 && <p className="settings-note">{t('当前任务无额外参数')}</p>}
                  {detail.active.map(optionId => {
                    const spec = detail.options[optionId]
                    if (!spec) return null
                    const taskValues = draft.values[activeTask] ?? {}
                    return (
                      <OptionField
                        key={`${activeTask}-${optionId}`}
                        id={optionId}
                        spec={spec}
                        value={taskValues[optionId]}
                        onChange={nextVal => {
                          const nextDraft: MaaPackageState = {
                            ...draft,
                            values: {
                              ...draft.values,
                              [activeTask]: { ...taskValues, [optionId]: nextVal },
                            },
                          }
                          setDraft(nextDraft)
                          void load(activeTask, nextDraft)
                        }}
                      />
                    )
                  })}
                </div>
              )}

              {tab === 'nodes' && (
                <div className="maa-panel">
                  <div className="workflow-inline-grid">
                    <input
                      type="search"
                      className="maa-search-input"
                      value={nodeSearch}
                      placeholder={t('搜索节点名或提示')}
                      aria-label={t('搜索节点名或提示')}
                      onChange={e => setNodeSearch(e.target.value)}
                    />
                    <select value={nodeFilter} aria-label={t('筛选节点类型')} onChange={e => setNodeFilter(e.target.value as typeof nodeFilter)}>
                      <option value="all">{t('全部节点 ({0})', detail.graph.length)}</option>
                      <option value="override">{t('仅已覆写')}</option>
                      <option value="external">{t('仅外部扩展')}</option>
                      <option value="history">{t('仅历史命中')}</option>
                      <option value="TemplateMatch">TemplateMatch</option>
                      <option value="OCR">OCR</option>
                      <option value="ColorMatch">ColorMatch</option>
                    </select>
                  </div>
                  <div className="maa-task-toolbar">
                    <span>{t('显示 {0} / {1}', filteredNodes.length, detail.graph.length)}</span>
                    {hasNodeFilter && (
                      <button type="button" className="auto-monitor-btn" onClick={() => { setNodeSearch(''); setNodeFilter('all') }}>
                        {t('重置筛选')}
                      </button>
                    )}
                  </div>
                  {historyReplay && (
                    <div className="maa-batch-bar" data-testid="maa-history-replay-banner">
                      <div className="maa-batch-order">
                        <span className="workflow-chip is-accent">{t('正在回放历史运行：{0}', historyReplay.runId)}</span>
                      </div>
                      <div className="workflow-actions-row">
                        <button
                          type="button"
                          className={`maa-tab${nodeFilter === 'history' ? ' is-active' : ''}`}
                          aria-pressed={nodeFilter === 'history'}
                          onClick={() => setNodeFilter(v => v === 'history' ? 'all' : 'history')}
                        >
                          {t('只看历史命中')}
                        </button>
                        <button
                          type="button"
                          className="auto-monitor-btn"
                          onClick={() => {
                            setHistoryReplay(null)
                            setNodeFilter(v => v === 'history' ? 'all' : v)
                          }}
                        >
                          {t('退出回放')}
                        </button>
                      </div>
                    </div>
                  )}
                  {filteredNodes.length === 0 && <p className="settings-note">{t('无匹配节点')}</p>}
                  {filteredNodes.slice(0, 120).map(node => {
                    const isLive = runState?.activeNode === node.id || focusNode === node.id
                    const historyMark = historyReplay?.marks.get(node.id)
                    const historyCount = historyMark?.count ?? 0
                    const historyFailed = historyMark?.failed ?? 0
                    const historyLooped = historyMark?.looped ?? 0
                    return (
                      <div
                        ref={el => {
                          if (el) nodeRefs.current.set(node.id, el)
                          else nodeRefs.current.delete(node.id)
                        }}
                        className={`maa-node-card${isLive ? ' is-live' : ''}${historyCount > 0 ? ' is-history' : ''}${hasNodeOverride(node) ? ' is-overridden' : ''}${node.externalCustom ? ' is-external' : ''}`}
                        key={node.id}
                        data-testid={`maa-node-card-${node.id}`}
                        data-history-count={historyCount > 0 ? historyCount : undefined}
                      >
                        <div className="workflow-card-head">
                          <strong>{node.id}</strong>
                          <div className="workflow-meta-row">
                            <span className="workflow-chip is-accent">{node.recognition}</span>
                            <span className="workflow-chip">{node.action}</span>
                            {hasNodeOverride(node) && <span className="workflow-chip">{t('已覆写')}</span>}
                            {node.externalCustom && <span className="workflow-chip is-danger">{t('外部扩展')}</span>}
                            {historyCount > 0 && <span className="workflow-chip is-accent">{t('历史 ×{0}', historyCount)}</span>}
                            {historyFailed > 0 && <span className="workflow-chip is-danger">{t('失败 ×{0}', historyFailed)}</span>}
                            {historyLooped > 0 && <span className="workflow-chip is-danger">{t('循环 ×{0}', historyLooped)}</span>}
                          </div>
                        </div>
                        {node.focus && <small className="settings-note">{node.focus}</small>}
                        <div className="maa-edge-row">
                          {node.next.map(edge => (
                            <button type="button" key={`n-${edge}`} className={`maa-edge-chip${edge.startsWith('[JumpBack]') ? ' is-jump' : ''}`} onClick={() => jumpToNode(edgeTargetName(edge))}>
                              {edge}
                            </button>
                          ))}
                          {node.on_error.map(edge => (
                            <button type="button" key={`e-${edge}`} className="maa-edge-chip is-error" onClick={() => jumpToNode(edgeTargetName(edge))}>
                              {`err: ${edge}`}
                            </button>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {tab === 'fallback' && (
                <div className="maa-panel">
                  <div className="workflow-inline-grid">
                    <label className="field">
                      <span>{t('L1 节点重试次数')}</span>
                      <input type="number" min={0} max={5} value={fallback.retries} onChange={e => setFallback({ retries: Math.min(5, Math.max(0, Number(e.target.value) || 0)) })} />
                    </label>
                    <label className="field">
                      <span>{t('L2 外部 Python 扩展策略')}</span>
                      <select value={fallback.external} onChange={e => setFallback({ external: e.target.value as MaaFallbackPolicy['external'] })}>
                        <option value="skip">{t('跳过并记日志（默认）')}</option>
                        <option value="pause">{t('暂停人工处理')}</option>
                        <option value="ai">{t('转交 AI 限步接手')}</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>{t('L2 关键节点失败策略')}</span>
                      <select value={fallback.failure} onChange={e => setFallback({ failure: e.target.value as MaaFallbackPolicy['failure'] })}>
                        <option value="pause">{t('暂停人工处理（推荐）')}</option>
                        <option value="ai">{t('转交 AI 限步接手')}</option>
                        <option value="skip_with_homing">{t('先归位再跳过当前任务')}</option>
                        <option value="restart">{t('L3 重启应用一次')}</option>
                        <option value="stop">{t('停止全部')}</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>{t('L3 多应用失败策略')}</span>
                      <select value={fallback.multiAppPolicy} onChange={e => setFallback({ multiAppPolicy: e.target.value as MaaFallbackPolicy['multiAppPolicy'] })}>
                        <option value="isolate_continue">{t('隔离失败应用并继续下一个')}</option>
                        <option value="pause_all">{t('暂停整条批跑队列')}</option>
                        <option value="stop_all">{t('停止全部')}</option>
                      </select>
                    </label>
                  </div>
                  <div className="workflow-check-row">
                    <label><input type="checkbox" checked={fallback.watchdogEnabled} onChange={e => setFallback({ watchdogEnabled: e.target.checked })} />{t('启用弹窗守护重扫')}</label>
                    <label><input type="checkbox" checked={fallback.homingOnSkip} onChange={e => setFallback({ homingOnSkip: e.target.checked })} />{t('跳过前强制归位')}</label>
                    <label><input type="checkbox" checked={fallback.restartOnce} onChange={e => setFallback({ restartOnce: e.target.checked })} />{t('闪退最多重启 1 次')}</label>
                    <label><input type="checkbox" checked={fallback.harnessCallable} onChange={e => setFallback({ harnessCallable: e.target.checked })} />{t('允许 AI 接手')}</label>
                  </div>
                  {onRecoverySessionChange && (fallback.harnessCallable || fallback.failure === 'ai' || fallback.external === 'ai') && (
                    <RecoverySession bridge={bridge} value={recoverySessionId} onChange={onRecoverySessionChange} />
                  )}
                  {aiNotReady && (
                    <p className="settings-note" role="alert">
                      <ShieldAlert size={14} /> {t('当前未同时满足「允许 AI 接手 + 绑定接收会话」，触发时将自动安全降级为人工暂停。')}
                    </p>
                  )}
                  <p className="settings-note">
                    {t('L4 系统硬闸门（锁屏、Shizuku/无障碍断连、敏感页面、急停）始终强制挂起，不可跳过或被 AI 绕过。')}
                  </p>
                </div>
              )}

              {tab === 'logs' && <GroupedTaskLogs logs={runState?.logs ?? []} />}
              {tab === 'history' && (
                <MaaRunHistoryPanel
                  runs={historyRuns}
                  listLoading={historyListLoading}
                  listLoaded={historyListLoaded}
                  listError={historyListError}
                  selectedRunId={historySelectedRunId}
                  detail={historyDetail}
                  detailLoading={historyDetailLoading}
                  detailError={historyDetailError}
                  failureFrame={historySelectedRunId !== null && failureFrame?.runId === historySelectedRunId ? failureFrame : null}
                  failureLoadingKey={failureLoadingKey}
                  failureError={failureError}
                  eventsSection={historyEventsSection}
                  onRefresh={() => { void loadHistory() }}
                  onSelectRun={selectHistoryRun}
                  onReplay={replayHistory}
                  onViewFailure={(runId, index) => { void viewFailureFrame(runId, index) }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
