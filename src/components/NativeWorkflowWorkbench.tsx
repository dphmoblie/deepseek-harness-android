import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  History,
  Loader2,
  Pencil,
  Play,
  Save,
  Trash2,
  X,
} from 'lucide-react'
import { t } from '../i18n'
import type { RuntimeBridge } from '../platform/types'
import type {
  AutomationAppQueueConfig,
  AutomationWorkflow,
  AutomationWorkflowRunState,
  AutomationWorkflowSummary,
} from '../platform/workflows'
import type {
  AutomationMonitorRunState,
  AutomationSurfaceHost,
  AutomationTaskLogEntry,
} from '../platform/automationMonitor'
import { errorMessage } from '../ui/messages'
import { AutomationMonitor } from './AutomationMonitor'
import { GroupedTaskLogs } from './GroupedTaskLogs'
import { RecoverySession } from './WorkflowLibrary'
import './AutomationWorkbench.css'

type NativeTab = 'tasks' | 'details' | 'fallback' | 'logs'

const RUN_STATUS_LABELS: Record<string, string> = {
  idle: '空闲',
  waiting_ai: '等待 AI 接手',
  running: '执行中',
  paused: '已暂停',
  stopping: '正在停止',
  completed: '已完成',
  failed: '执行失败',
  cancelled: '已取消',
}

const STEP_STATUS_LABELS: Record<string, string> = {
  running: '执行中',
  completed: '已完成',
  skipped: '已跳过',
  paused: '已暂停',
  failed: '失败',
}

const MATCHED_BY_LABELS: Record<string, string> = {
  ocr: 'OCR 识别',
  a11y: '无障碍节点',
  coordinate: '比例坐标',
  direct: '直接动作',
  template: '图块匹配',
}

const CANVAS_PRESETS: ReadonlyArray<{ key: string; label: string; width: number; height: number }> = [
  { key: '0x0', label: '跟随工作流 / 全局设置（推荐竖屏应用）', width: 0, height: 0 },
  { key: '720x1280', label: '竖屏 · 720 × 1280', width: 720, height: 1280 },
  { key: '726x1600', label: '竖屏修长 · 726 × 1600', width: 726, height: 1600 },
  { key: '1280x720', label: '横屏 · 1280 × 720', width: 1280, height: 720 },
]

function alignQueue(config: AutomationAppQueueConfig, items: AutomationWorkflowSummary[]): AutomationAppQueueConfig {
  const ids = items.map(item => item.id)
  const orderedWorkflowIds = [...new Set([...config.orderedWorkflowIds.filter(id => ids.includes(id)), ...ids])]
  const selectedWorkflowIds = orderedWorkflowIds.filter(id => config.selectedWorkflowIds.includes(id))
  const homingWorkflowId = items.some(item => item.id === config.homingWorkflowId && item.isHoming)
    ? config.homingWorkflowId
    : null
  return {
    packageName: config.packageName,
    orderedWorkflowIds,
    selectedWorkflowIds,
    homingWorkflowId,
    onFailure: config.onFailure,
    harnessCallable: config.harnessCallable,
    ...(config.preferredWidth && config.preferredHeight
      ? { preferredWidth: config.preferredWidth, preferredHeight: config.preferredHeight }
      : {}),
  }
}

function defaultQueue(packageName: string, items: AutomationWorkflowSummary[]): AutomationAppQueueConfig {
  return {
    packageName,
    orderedWorkflowIds: items.map(item => item.id),
    selectedWorkflowIds: [],
    homingWorkflowId: null,
    onFailure: 'homing_and_continue',
    harnessCallable: false,
  }
}

function sizeKey(width?: number, height?: number): string {
  if (!width || !height) return '0x0'
  return `${width}x${height}`
}

export function NativeWorkflowWorkbench({
  bridge,
  packageName,
  items,
  runState,
  recoverySessionId,
  onRecoverySessionChange,
  blocked,
  isRunning,
  isRecording,
  runBusy,
  pendingWorkflowId,
  confirmDeleteId,
  onRunWorkflow,
  onQueueStarted,
  onOpenEditor,
  onOpenReview,
  onToggleEnabled,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onPause,
  onResume,
  onStop,
  onSkip,
}: {
  bridge: RuntimeBridge
  packageName: string
  items: AutomationWorkflowSummary[]
  runState: AutomationWorkflowRunState | null
  recoverySessionId: string
  onRecoverySessionChange: (next: string) => void
  blocked: boolean
  isRunning: boolean
  isRecording: boolean
  runBusy: boolean
  pendingWorkflowId: string | null
  confirmDeleteId: string | null
  onRunWorkflow: (workflowId: string) => void
  onQueueStarted: (state: AutomationWorkflowRunState) => void
  onOpenEditor: (workflowId: string, cloneAsNew: boolean) => void
  onOpenReview: (workflowId: string) => void
  onToggleEnabled: (item: AutomationWorkflowSummary, enabled: boolean) => void
  onRequestDelete: (workflowId: string) => void
  onCancelDelete: () => void
  onConfirmDelete: (workflowId: string) => void
  onPause: () => void
  onResume: () => void
  onStop: () => void
  onSkip: () => void
}) {
  const [savedConfig, setSavedConfig] = useState<AutomationAppQueueConfig>(() => defaultQueue(packageName, items))
  const [draftConfig, setDraftConfig] = useState<AutomationAppQueueConfig>(() => defaultQueue(packageName, items))
  const [activeId, setActiveId] = useState<string>(() => items[0]?.id ?? '')
  const [tab, setTab] = useState<NativeTab>('tasks')
  const [host, setHost] = useState<AutomationSurfaceHost>('inline')
  const [detailFlow, setDetailFlow] = useState<AutomationWorkflow | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 3500)
    return () => window.clearTimeout(timer)
  }, [message])

  useEffect(() => {
    let live = true
    void bridge.getAutomationAppQueue({ packageName }).then(({ config }) => {
      if (!live) return
      if (config.packageName !== packageName) throw new Error(t('队列应用不一致'))
      setSavedConfig(config)
      setDraftConfig(config)
    }).catch(reason => {
      if (live) setError(errorMessage(reason))
    })
    return () => { live = false }
  }, [bridge, packageName])

  const effectiveActiveId = useMemo(() => {
    if (items.some(item => item.id === activeId)) return activeId
    return items[0]?.id ?? ''
  }, [activeId, items])

  useEffect(() => {
    if (!effectiveActiveId) return
    let live = true
    setDetailLoading(true)
    void bridge.getAutomationWorkflow({ workflowId: effectiveActiveId }).then(res => {
      if (!live) return
      setDetailFlow(res.workflow && res.workflow.id === effectiveActiveId ? res.workflow : null)
    }).catch(() => {
      if (live) setDetailFlow(null)
    }).finally(() => {
      if (live) setDetailLoading(false)
    })
    return () => { live = false }
  }, [bridge, effectiveActiveId])

  const alignedSaved = useMemo(() => alignQueue(savedConfig, items), [items, savedConfig])
  const draft = useMemo(() => alignQueue(draftConfig, items), [draftConfig, items])
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(alignedSaved), [alignedSaved, draft])

  const itemMap = useMemo(() => new Map(items.map(item => [item.id, item])), [items])
  const activeItem = itemMap.get(effectiveActiveId) ?? items[0] ?? null
  const enabledCount = useMemo(() => items.filter(item => item.enabled).length, [items])
  const totalOcrSteps = useMemo(() => items.reduce((sum, item) => sum + item.ocrStepCount, 0), [items])

  const appRunState = useMemo(() => {
    if (!runState) return null
    const belongsToApp = runState.queuePackageName === packageName ||
      (runState.workflowId !== null && itemMap.has(runState.workflowId)) ||
      (runState.active && runState.queueActive === true)
    return belongsToApp ? runState : null
  }, [itemMap, packageName, runState])

  const runningWorkflowName = useMemo(() => {
    if (!appRunState?.workflowId) return null
    return itemMap.get(appRunState.workflowId)?.name ?? appRunState.workflowId
  }, [appRunState?.workflowId, itemMap])

  const monitorRunState = useMemo<AutomationMonitorRunState | null>(() => {
    if (!appRunState) return null
    const latestStep = appRunState.steps[appRunState.steps.length - 1]
    const focus = appRunState.waitingAi
      ? t('等待接手的节点：{0}，剩余授权步数：{1}', appRunState.waitingAiStepId ?? '', appRunState.aiStepsRemaining ?? 0)
      : appRunState.queueHomingActive
        ? t('正在归位')
        : latestStep
          ? `${t('步骤 {0}', latestStep.stepIndex + 1)} · ${latestStep.matchedText || t(STEP_STATUS_LABELS[latestStep.status] ?? latestStep.status)}`
          : undefined
    return {
      active: appRunState.active,
      mode: appRunState.queueActive ? 'single_app' : 'single_task',
      status: appRunState.status,
      packageName,
      taskName: runningWorkflowName ?? activeItem?.name ?? packageName,
      activeNode: appRunState.currentStepIndex !== null
        ? t('第 {0} 步', appRunState.currentStepIndex + 1)
        : (appRunState.waitingAiStepId ?? undefined),
      focus,
      taskIndex: appRunState.queueActive ? appRunState.queueCurrentIndex : undefined,
      taskTotal: appRunState.queueActive ? appRunState.queueTotal : undefined,
      touchLocked: appRunState.active && appRunState.status === 'running',
      fallbackTier: appRunState.waitingAi ? 'L2 AI' : undefined,
      lastHit: latestStep?.matchedBy
        ? { algorithm: t(MATCHED_BY_LABELS[latestStep.matchedBy] ?? latestStep.matchedBy) }
        : undefined,
      logs: [],
    }
  }, [activeItem?.name, appRunState, packageName, runningWorkflowName])

  const taskLogs = useMemo<AutomationTaskLogEntry[]>(() => {
    if (!appRunState || appRunState.steps.length === 0) return []
    const task = runningWorkflowName ?? appRunState.workflowId ?? packageName
    return appRunState.steps.map(step => ({
      atMs: (appRunState.startedAtMs ?? 0) + step.stepIndex,
      task,
      node: `${t('步骤 {0}', step.stepIndex + 1)} · ${step.stepId}`,
      event: step.status === 'failed' ? 'STEP_FAILED' : step.status.toUpperCase(),
      tier: step.status === 'failed' ? 'L1' : '',
      detail: [
        step.matchedBy ? t(MATCHED_BY_LABELS[step.matchedBy] ?? step.matchedBy) : '',
        step.matchedText ? t('命中：{0}', step.matchedText) : '',
        step.resolvedX !== null && step.resolvedY !== null ? `(${step.resolvedX}, ${step.resolvedY})` : '',
        step.errorCode ?? '',
      ].filter(Boolean).join(' · '),
    }))
  }, [appRunState, packageName, runningWorkflowName])

  const hasExplicitPreferred = Boolean(draft.preferredWidth && draft.preferredHeight)
  const recordedW = detailFlow?.id === effectiveActiveId && detailFlow.screenWidth > 0 ? detailFlow.screenWidth : 0
  const recordedH = detailFlow?.id === effectiveActiveId && detailFlow.screenHeight > 0 ? detailFlow.screenHeight : 0
  const monitorWidth = hasExplicitPreferred ? draft.preferredWidth! : (recordedW > 0 ? recordedW : 720)
  const monitorHeight = hasExplicitPreferred ? draft.preferredHeight! : (recordedH > 0 ? recordedH : 1280)
  const dimsHint = !hasExplicitPreferred && recordedW === 0 ? t('默认竖屏') : undefined

  const updateDraft = (patch: Partial<AutomationAppQueueConfig>) => {
    setError('')
    setMessage('')
    setDraftConfig(prev => {
      const base = alignQueue(prev, items)
      const next: AutomationAppQueueConfig = { ...base, ...patch }
      if (!next.preferredWidth || !next.preferredHeight) {
        delete next.preferredWidth
        delete next.preferredHeight
      }
      return next
    })
  }

  const moveItem = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= draft.orderedWorkflowIds.length) return
    const next = [...draft.orderedWorkflowIds]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    updateDraft({ orderedWorkflowIds: next })
  }

  const toggleOrientation = () => {
    if (monitorHeight > monitorWidth) {
      updateDraft({ preferredWidth: 1280, preferredHeight: 720 })
    } else {
      updateDraft({ preferredWidth: 720, preferredHeight: 1280 })
    }
  }

  const switchHost = async (next: AutomationSurfaceHost) => {
    try {
      const res = await bridge.setVirtualScreenSurfaceHost({ host: next })
      if (mounted.current) setHost(res.host)
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason))
    }
  }

  const saveQueue = async (run: boolean) => {
    if (busy || isRunning || isRecording || runBusy || (run && blocked)) return
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const selectedFlows = [...draft.selectedWorkflowIds, ...(draft.homingWorkflowId ? [draft.homingWorkflowId] : [])]
        .map(id => itemMap.get(id))
        .filter((item): item is AutomationWorkflowSummary => item !== undefined)
      if (selectedFlows.length > 0 && selectedFlows.some(item => !item.enabled || item.surface !== selectedFlows[0].surface)) {
        throw new Error(t('请选择已启用且执行画面相同的工作流'))
      }
      if (draft.harnessCallable && selectedFlows.some(item => !item.harnessCallable)) {
        throw new Error(t('请先逐条允许 Harness 调用'))
      }
      const result = await bridge.saveAutomationAppQueue({ config: draft })
      if (!mounted.current) return
      if (result.config.packageName !== packageName) throw new Error(t('队列应用不一致'))
      setSavedConfig(result.config)
      setDraftConfig(result.config)
      if (run) {
        const nextRun = await bridge.runAutomationAppQueue({
          packageName,
          showOverlay: true,
          ...(draft.harnessCallable && recoverySessionId ? { recoverySessionId } : {}),
        })
        if (!mounted.current) return
        setHost('overlay')
        onQueueStarted(nextRun)
        setMessage(t('已开始单应用连续执行'))
      } else {
        setMessage(t('队列已保存'))
      }
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const aiEnabled = draft.harnessCallable || items.some(
    item => item.harnessCallable || item.hasAiRecovery || (item.aiRecoveryMode && item.aiRecoveryMode !== 'off'),
  )
  const canvasSelectValue = sizeKey(draft.preferredWidth, draft.preferredHeight)
  const hasCustomCanvas = !CANVAS_PRESETS.some(preset => preset.key === canvasSelectValue)
  const busyActiveItem = activeItem !== null && pendingWorkflowId === activeItem.id

  return (
    <div className="automation-workbench" data-testid="native-workflow-workbench">
      <div className="workflow-card-head">
        <div>
          <div className="auto-monitor-title">
            <strong>{t('自建工作流工作台')}</strong>
            {dirty && <span className="workflow-chip is-accent">{t('未保存')}</span>}
          </div>
          <small className="settings-note">
            {`${t('全部工作流（{0}）', items.length)} · ${enabledCount} ${t('已启用')} · ${t('OCR 步骤 {0}', totalOcrSteps)}`}
          </small>
        </div>
        <div className="workflow-actions-row">
          <button
            type="button"
            className={`button ${dirty ? 'button-primary' : 'button-secondary'} compact-button`}
            disabled={busy || isRunning || isRecording || runBusy}
            onClick={() => { void saveQueue(false) }}
          >
            <Save size={14} />{t('保存')}
          </button>
        </div>
      </div>

      <div className="workbench-split">
        <div className="workbench-split-monitor">
          <AutomationMonitor
            packageName={packageName}
            width={monitorWidth}
            height={monitorHeight}
            dimsHint={dimsHint}
            host={host}
            runState={monitorRunState}
            onSwitchHost={next => { void switchHost(next) }}
            onToggleOrientation={toggleOrientation}
            onPause={onPause}
            onResume={onResume}
            onStop={onStop}
            onSkip={appRunState?.queueActive ? onSkip : undefined}
            controlDisabled={runBusy}
            controlTestIds={{
              pause: 'workflow-run-pause',
              resume: 'workflow-run-resume',
              stop: 'workflow-run-stop',
            }}
            resumeLabel={appRunState?.waitingAi ? t('确认 AI 接手') : t('继续执行')}
            skipLabel={t('跳过当前工作流')}
          />

          <div className="workbench-run-bar">
            <button
              type="button"
              className="button button-secondary compact-button"
              disabled={blocked || !activeItem || !activeItem.enabled || isRecording || isRunning || runBusy || busy}
              title={activeItem ? t('试跑：{0}', activeItem.name) : undefined}
              onClick={() => { if (activeItem) onRunWorkflow(activeItem.id) }}
            >
              <Play size={14} />{t('单条试跑')}
            </button>
            <button
              type="button"
              className="button button-primary compact-button"
              disabled={blocked || isRecording || isRunning || runBusy || busy || draft.selectedWorkflowIds.length === 0}
              onClick={() => { void saveQueue(true) }}
            >
              <Play size={14} />{t('单应用执行 ({0})', draft.selectedWorkflowIds.length)}
            </button>
          </div>

          {appRunState?.waitingAi && (
            <p className="settings-note" role="status" style={{ marginTop: 8 }}>
              {t('等待接手的节点：{0}，剩余授权步数：{1}', appRunState.waitingAiStepId ?? '', appRunState.aiStepsRemaining ?? 0)}
            </p>
          )}

          {appRunState && (appRunState.lastErrorMessage !== null || appRunState.lastErrorCode !== null) && (
            <p className="settings-note" role="alert" data-testid="workflow-run-error-detail" style={{ marginTop: 8 }}>
              {appRunState.lastErrorMessage ?? appRunState.lastErrorCode}
              {appRunState.lastErrorCode !== null && appRunState.lastErrorMessage !== null ? `（${appRunState.lastErrorCode}）` : ''}
            </p>
          )}

          {appRunState && appRunState.steps.length > 0 && (
            <ul className="workflow-trace-list" data-testid="workflow-run-trace" style={{ marginTop: 8 }}>
              {appRunState.steps.map(step => (
                <li className="workflow-trace-item" key={`${step.stepIndex}-${step.stepId}`}>
                  <strong>{t('步骤 {0}', step.stepIndex + 1)}</strong>
                  <span className={`workflow-chip${step.status === 'failed' ? ' is-danger' : ''}`}>
                    {t(STEP_STATUS_LABELS[step.status] ?? step.status)}
                  </span>
                  {step.matchedBy !== null && (
                    <span className="workflow-chip is-accent">
                      {t(MATCHED_BY_LABELS[step.matchedBy] ?? step.matchedBy)}
                    </span>
                  )}
                  {step.matchedText !== null && step.matchedText !== '' && (
                    <span>{t('命中：{0}', step.matchedText)}</span>
                  )}
                  {step.resolvedX !== null && step.resolvedY !== null && (
                    <span>({step.resolvedX}, {step.resolvedY})</span>
                  )}
                  {step.errorCode !== null && <span>{step.errorCode}</span>}
                </li>
              ))}
            </ul>
          )}

          {(error || message) && (
            <div className={`workbench-feedback ${error ? 'is-error' : 'is-success'}`} role={error ? 'alert' : 'status'} style={{ marginTop: 8 }}>
              <span>{error || message}</span>
              <button type="button" className="icon-button" aria-label={t('关闭提示')} onClick={() => { setError(''); setMessage('') }}>
                <X size={14} />
              </button>
            </div>
          )}
        </div>

        <div className="workbench-split-body">
          <div className="workbench-tabs" role="tablist" aria-label={t('工作台视图')}>
            {([
              ['tasks', t('任务链')],
              ['details', t('步骤与编辑')],
              ['fallback', t('兜底与 AI')],
              ['logs', t('日志')],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`workbench-tab${tab === key ? ' is-active' : ''}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="workbench-split-body-cols" style={{ marginTop: 8 }}>
            {(tab === 'tasks' || (typeof window !== 'undefined' && window.innerWidth >= 960)) && (
              <div className="workbench-panel" data-testid="workflow-list">
                <div className="workbench-task-toolbar">
                  <span>{t('已选 {0} / {1}', draft.selectedWorkflowIds.length, draft.orderedWorkflowIds.length)}</span>
                  <div className="auto-monitor-actions">
                    <button
                      type="button"
                      className="auto-monitor-btn"
                      onClick={() => updateDraft({
                        selectedWorkflowIds: draft.orderedWorkflowIds.filter(id => itemMap.get(id)?.enabled),
                      })}
                    >
                      {t('全选')}
                    </button>
                    <button
                      type="button"
                      className="auto-monitor-btn"
                      disabled={draft.selectedWorkflowIds.length === 0}
                      onClick={() => updateDraft({ selectedWorkflowIds: [] })}
                    >
                      {t('清空')}
                    </button>
                  </div>
                </div>
                {draft.orderedWorkflowIds.map((id, index) => {
                  const item = itemMap.get(id)
                  if (!item) return null
                  const checked = draft.selectedWorkflowIds.includes(id)
                  const isRunningItem = isRunning && runState?.workflowId === id
                  const busyItem = pendingWorkflowId === id
                  return (
                    <div
                      key={id}
                      data-testid={`workflow-item-${id}`}
                      className={`workbench-task-row native-task-row${effectiveActiveId === id ? ' is-selected' : ''}${isRunningItem ? ' is-running' : ''}`}
                    >
                      <div className="workbench-task-name">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!item.enabled && !checked}
                          aria-label={t('勾选工作流 {0}', item.name)}
                          onChange={e => updateDraft({
                            selectedWorkflowIds: e.target.checked
                              ? [...draft.selectedWorkflowIds, id]
                              : draft.selectedWorkflowIds.filter(k => k !== id),
                          })}
                        />
                        {isRunningItem && <span className="auto-monitor-status-dot is-running" aria-hidden="true" />}
                        <button
                          type="button"
                          aria-current={effectiveActiveId === id ? 'true' : undefined}
                          onClick={() => setActiveId(id)}
                        >
                          {item.name}
                        </button>
                      </div>
                      <div className="native-task-foot">
                        <div className="workflow-meta-row">
                          <span className="workflow-chip">{t('共 {0} 步', item.stepCount)}</span>
                          <span className={`workflow-chip${item.ocrStepCount > 0 ? ' is-accent' : ''}`}>
                            {t('OCR 步骤 {0}', item.ocrStepCount)}
                          </span>
                          {!item.enabled && <span className="workflow-chip">{t('已停用')}</span>}
                          {item.isHoming && <span className="workflow-chip">{t('公共归位流')}</span>}
                          {item.harnessCallable && <span className="workflow-chip">{t('允许 Harness 调用')}</span>}
                        </div>
                        <div className="native-task-actions">
                          <button
                            type="button"
                            className="auto-monitor-btn"
                            data-testid={`workflow-run-${id}`}
                            aria-label={t('执行工作流 {0}', item.name)}
                            disabled={blocked || !item.enabled || isRecording || isRunning || runBusy || busyItem}
                            onClick={() => onRunWorkflow(id)}
                          >
                            <Play size={13} />
                          </button>
                          <button
                            type="button"
                            className="auto-monitor-btn"
                            aria-label={t('编排工作流 {0}', item.name)}
                            disabled={busyItem}
                            onClick={() => onOpenEditor(id, false)}
                          >
                            {busyItem ? <Loader2 className="spin" size={13} /> : <Pencil size={13} />}
                          </button>
                          <button
                            type="button"
                            className="auto-monitor-btn"
                            disabled={index <= 0}
                            aria-label={t('上移 {0}', item.name)}
                            onClick={() => moveItem(index, -1)}
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            className="auto-monitor-btn"
                            disabled={index >= draft.orderedWorkflowIds.length - 1}
                            aria-label={t('下移 {0}', item.name)}
                            onClick={() => moveItem(index, 1)}
                          >
                            <ArrowDown size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <div>
              {tab === 'details' && activeItem && (
                <div className="workbench-panel">
                  <div className="workflow-card-head">
                    <div>
                      <p className="workflow-card-title">{activeItem.name}</p>
                      {activeItem.description !== '' && <p className="workflow-card-sub">{activeItem.description}</p>}
                    </div>
                    <label className="workflow-chip">
                      <input
                        type="checkbox"
                        role="switch"
                        checked={activeItem.enabled}
                        disabled={busyActiveItem || isRunning}
                        aria-label={t('启用工作流 {0}', activeItem.name)}
                        onChange={event => onToggleEnabled(activeItem, event.target.checked)}
                      />
                      <span>{activeItem.enabled ? t('已启用') : t('已停用')}</span>
                    </label>
                  </div>

                  <div className="workflow-meta-row">
                    {activeItem.revision && <span className="workflow-chip">{t('版本 {0}', activeItem.revision)}</span>}
                    {activeItem.isWatchdog && <span className="workflow-chip">{t('弹窗守护')}</span>}
                    {activeItem.isHoming && <span className="workflow-chip">{t('公共归位流')}</span>}
                    {activeItem.harnessCallable && <span className="workflow-chip">{t('允许 Harness 调用')}</span>}
                    <span className="workflow-chip">{activeItem.surface === 'virtual_screen' ? t('副屏执行') : t('主屏执行')}</span>
                    <span className="workflow-chip">{t('共 {0} 步', activeItem.stepCount)}</span>
                    <span className={`workflow-chip${activeItem.ocrStepCount > 0 ? ' is-accent' : ''}`}>
                      {t('OCR 步骤 {0}', activeItem.ocrStepCount)}
                    </span>
                    {activeItem.autoLoadOnStart && <span className="workflow-chip">{t('自动加载应用')}</span>}
                    {activeItem.lastRunStatus !== null && (
                      <span className={`workflow-chip${activeItem.lastRunStatus === 'failed' ? ' is-danger' : ''}`}>
                        {t('上次：{0}', t(RUN_STATUS_LABELS[activeItem.lastRunStatus] ?? activeItem.lastRunStatus))}
                      </span>
                    )}
                  </div>

                  <div className="workflow-actions-row">
                    <button
                      className="button compact-button"
                      type="button"
                      disabled={blocked || !activeItem.enabled || isRecording || isRunning || runBusy || busyActiveItem}
                      onClick={() => onRunWorkflow(activeItem.id)}
                    >
                      <Play size={15} />{t('执行工作流')}
                    </button>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      disabled={busyActiveItem}
                      onClick={() => onOpenEditor(activeItem.id, false)}
                    >
                      {busyActiveItem ? <Loader2 className="spin" size={15} /> : <Pencil size={15} />}
                      {t('编排步骤')}
                    </button>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      aria-label={t('复制工作流 {0}', activeItem.name)}
                      disabled={busyActiveItem}
                      onClick={() => onOpenEditor(activeItem.id, true)}
                    >
                      <Copy size={15} />{t('复制工作流')}
                    </button>
                    <button
                      type="button"
                      className="button button-secondary compact-button"
                      disabled={busyActiveItem}
                      onClick={() => onOpenReview(activeItem.id)}
                    >
                      <History size={15} />{t('版本与 AI 补丁')}
                    </button>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      aria-label={t('删除工作流 {0}', activeItem.name)}
                      disabled={busyActiveItem || isRunning}
                      onClick={() => onRequestDelete(activeItem.id)}
                    >
                      <Trash2 size={15} />{t('删除工作流')}
                    </button>
                  </div>

                  {confirmDeleteId === activeItem.id && (
                    <div className="automation-rule-delete-confirm" data-testid="workflow-delete-confirm">
                      <p role="alert">
                        {t('确认删除工作流「{0}」？所有步骤与 OCR 配置将被永久移除。', activeItem.name)}
                      </p>
                      <button
                        className="button button-secondary compact-button"
                        type="button"
                        disabled={busyActiveItem}
                        onClick={() => onConfirmDelete(activeItem.id)}
                      >
                        <Trash2 size={15} />{t('确认删除工作流')}
                      </button>
                      <button
                        className="button button-secondary compact-button"
                        type="button"
                        disabled={busyActiveItem}
                        onClick={onCancelDelete}
                      >
                        {t('取消删除')}
                      </button>
                    </div>
                  )}

                  {detailLoading && <p className="settings-note">{t('正在读取工作流步骤…')}</p>}
                  {!detailLoading && detailFlow && detailFlow.id === activeItem.id && detailFlow.steps.map((step, idx) => (
                    <div className="workbench-node-card" key={step.id}>
                      <div className="workflow-card-head">
                        <strong>{`#${idx + 1} ${step.title}`}</strong>
                        <div className="workflow-meta-row">
                          <span className="workflow-chip is-accent">{step.locateMode}</span>
                          <span className="workflow-chip">{step.action}</span>
                          {!step.enabled && <span className="workflow-chip">{t('已停用')}</span>}
                        </div>
                      </div>
                      {step.description && <small className="settings-note">{step.description}</small>}
                      {step.ocrTarget?.text && <small className="settings-note">{`OCR: ${step.ocrTarget.text}`}</small>}
                    </div>
                  ))}
                </div>
              )}

              {tab === 'fallback' && (
                <div className="workbench-panel">
                  <div className="workflow-inline-grid">
                    <label className="field">
                      <span>{t('应用默认副屏尺寸')}</span>
                      <select
                        value={canvasSelectValue}
                        onChange={e => {
                          const [w, h] = e.target.value.split('x').map(Number)
                          updateDraft({ preferredWidth: w || 0, preferredHeight: h || 0 })
                        }}
                      >
                        {CANVAS_PRESETS.map(preset => (
                          <option key={preset.key} value={preset.key}>{t(preset.label)}</option>
                        ))}
                        {hasCustomCanvas && (
                          <option value={canvasSelectValue}>{`${draft.preferredWidth} × ${draft.preferredHeight}`}</option>
                        )}
                      </select>
                    </label>
                    <label className="field">
                      <span>{t('公共归位流')}</span>
                      <select
                        value={draft.homingWorkflowId ?? ''}
                        onChange={e => updateDraft({ homingWorkflowId: e.target.value || null })}
                      >
                        <option value="">{t('不归位')}</option>
                        {items.filter(item => item.isHoming && item.enabled).map(item => (
                          <option key={item.id} value={item.id}>{item.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>{t('失败策略')}</span>
                      <select
                        value={draft.onFailure}
                        onChange={e => updateDraft({ onFailure: e.target.value as AutomationAppQueueConfig['onFailure'] })}
                      >
                        <option value="homing_and_continue">{t('按需归位并继续')}</option>
                        <option value="pause_queue">{t('暂停队列')}</option>
                        <option value="stop_queue">{t('停止队列')}</option>
                      </select>
                    </label>
                  </div>
                  <div className="workflow-check-row">
                    <label>
                      <input
                        type="checkbox"
                        checked={draft.harnessCallable}
                        onChange={e => updateDraft({ harnessCallable: e.target.checked })}
                      />
                      {t('允许 Harness 调用队列')}
                    </label>
                  </div>
                  {aiEnabled ? (
                    <RecoverySession bridge={bridge} value={recoverySessionId} onChange={onRecoverySessionChange} />
                  ) : (
                    <p className="settings-note">
                      {t('当前尚未给队列或单条工作流开启 AI 接手，勾选「允许 Harness 调用队列」或在步骤编排中启用超时接手后可在此绑定接收会话。')}
                    </p>
                  )}
                  <div className="workflow-actions-row">
                    <button
                      type="button"
                      className="button button-primary compact-button"
                      disabled={busy || isRunning || isRecording || runBusy}
                      onClick={() => { void saveQueue(false) }}
                    >
                      <Save size={14} />{t('保存配置')}
                    </button>
                  </div>
                </div>
              )}

              {tab === 'logs' && <GroupedTaskLogs logs={taskLogs} />}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
