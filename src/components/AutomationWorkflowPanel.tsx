import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CircleDot,
  Copy,
  Loader2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  TriangleAlert,
  Workflow,
} from 'lucide-react'
import { t } from '../i18n'
import type { RuntimeBridge } from '../platform/types'
import {
  AUTOMATION_WORKFLOW_LIMITS,
  createBlankWorkflow,
  createWorkflowId,
  sanitizeWorkflowInlineText,
  type AutomationWorkflow,
  type AutomationWorkflowRunState,
  type AutomationWorkflowSummary,
  type AutomationWorkflowWriteMode,
  type VirtualScreenRecordingState,
} from '../platform/workflows'
import { ApplicationPicker } from './ApplicationPicker'
import { AutomationWorkflowEditor } from './AutomationWorkflowEditor'
import './AutomationWorkflowPanel.css'

const RUN_STATUS_LABELS: Record<string, string> = {
  idle: '空闲',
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
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim() !== '') return error.message.trim()
  return fallback
}

export function AutomationWorkflowPanel({
  bridge,
  candidatePackages,
  activeVirtualScreenPackage,
  selectedPackage,
  whitelistEnabled,
  allowedPackages,
  onPackagesChanged,
}: {
  bridge: RuntimeBridge
  candidatePackages: string[]
  activeVirtualScreenPackage: string | null
  selectedPackage: string
  whitelistEnabled: boolean
  allowedPackages: string[]
  onPackagesChanged?: () => void
}) {
  const [workflows, setWorkflows] = useState<AutomationWorkflowSummary[]>([])
  const [corruptCount, setCorruptCount] = useState(0)
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [listError, setListError] = useState<string | null>(null)
  const [filterBySelected, setFilterBySelected] = useState(false)

  const [recordPackage, setRecordPackage] = useState(() => activeVirtualScreenPackage ?? selectedPackage)
  const [recordName, setRecordName] = useState('')
  const [showOverlay, setShowOverlay] = useState(true)
  const [openPreview, setOpenPreview] = useState(true)
  const [recording, setRecording] = useState<VirtualScreenRecordingState | null>(null)
  const [recordingError, setRecordingError] = useState<string | null>(null)
  const [recordingBusy, setRecordingBusy] = useState(false)
  const [justFinishedId, setJustFinishedId] = useState<string | null>(null)

  const [runState, setRunState] = useState<AutomationWorkflowRunState | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const [runBusy, setRunBusy] = useState(false)

  const [editor, setEditor] = useState<{
    mode: AutomationWorkflowWriteMode
    workflow: AutomationWorkflow
  } | null>(null)
  const [editorBusy, setEditorBusy] = useState(false)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const [pendingWorkflowId, setPendingWorkflowId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const mountedRef = useRef(true)
  const seenFinishedIdRef = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // 若用户还没手选录制目标，优先同步当前副屏应用或当前规则选中应用。
  useEffect(() => {
    if (recordPackage !== '') return
    const next = activeVirtualScreenPackage ?? selectedPackage ?? candidatePackages[0] ?? ''
    if (next !== '') setRecordPackage(next)
  }, [activeVirtualScreenPackage, candidatePackages, recordPackage, selectedPackage])

  const loadWorkflows = useCallback(async () => {
    setListStatus('loading')
    setListError(null)
    try {
      const result = await bridge.listAutomationWorkflows()
      if (!mountedRef.current) return
      setWorkflows(result.workflows)
      setCorruptCount(result.corruptCount)
      setListStatus('ready')
    } catch (error) {
      if (!mountedRef.current) return
      setListStatus('failed')
      setListError(errorText(error, t('工作流列表读取失败')))
    }
  }, [bridge])

  const pollRecording = useCallback(async () => {
    try {
      const next = await bridge.getVirtualScreenRecordingState()
      if (!mountedRef.current) return
      setRecording(next)
      setRecordingError(null)
      if (seenFinishedIdRef.current === undefined) {
        seenFinishedIdRef.current = next.lastFinishedWorkflowId
      } else if (
        next.lastFinishedWorkflowId !== null &&
        next.lastFinishedWorkflowId !== seenFinishedIdRef.current
      ) {
        seenFinishedIdRef.current = next.lastFinishedWorkflowId
        setJustFinishedId(next.lastFinishedWorkflowId)
        void loadWorkflows()
        onPackagesChanged?.()
      }
    } catch {
      // 浏览器预览或未支持设备上忽略后台状态轮询错误，避免反复告警。
    }
  }, [bridge, loadWorkflows, onPackagesChanged])

  const pollRunState = useCallback(async () => {
    try {
      const next = await bridge.getAutomationWorkflowRunState()
      if (!mountedRef.current) return
      setRunState(previous => {
        if (previous?.active && !next.active) {
          void loadWorkflows()
        }
        return next
      })
    } catch {
      // 浏览器预览或未连接时保持安静，用户点击执行时才报明确原因。
    }
  }, [bridge, loadWorkflows])

  useEffect(() => {
    void loadWorkflows()
    void pollRecording()
    void pollRunState()
  }, [loadWorkflows, pollRecording, pollRunState])

  // 录制期间持续轮询步骤与 OCR 富化进度；从原生副屏页面返回时也自动同步一次。
  useEffect(() => {
    const onForeground = (): void => {
      if (document.visibilityState !== 'hidden') {
        void pollRecording()
        void pollRunState()
      }
    }
    window.addEventListener('focus', onForeground)
    document.addEventListener('visibilitychange', onForeground)
    return () => {
      window.removeEventListener('focus', onForeground)
      document.removeEventListener('visibilitychange', onForeground)
    }
  }, [pollRecording, pollRunState])

  useEffect(() => {
    if (!recording?.active) return
    const timer = window.setInterval(() => {
      void pollRecording()
    }, 1200)
    return () => window.clearInterval(timer)
  }, [pollRecording, recording?.active])

  useEffect(() => {
    if (!runState?.active) return
    const timer = window.setInterval(() => {
      void pollRunState()
    }, 800)
    return () => window.clearInterval(timer)
  }, [pollRunState, runState?.active])

  const openWorkflowEditor = useCallback(async (workflowId: string, cloneAsNew = false) => {
    setActionError(null)
    setActionNotice(null)
    setEditorError(null)
    setPendingWorkflowId(workflowId)
    try {
      const detail = await bridge.getAutomationWorkflow({ workflowId })
      if (!mountedRef.current) return
      if (detail.workflow === null) {
        setActionError(t('找不到该工作流，可能已被删除'))
        return
      }
      if (cloneAsNew) {
        const now = Date.now()
        setEditor({
          mode: 'create',
          workflow: {
            ...detail.workflow,
            id: createWorkflowId('wf'),
            name: sanitizeWorkflowInlineText(`${detail.workflow.name} (副本)`, AUTOMATION_WORKFLOW_LIMITS.maxNameChars),
            createdAtMs: now,
            updatedAtMs: now,
            lastRunStatus: null,
            lastRunAtMs: null,
            steps: detail.workflow.steps.map(step => ({ ...step, id: createWorkflowId('step') })),
          },
        })
      } else {
        setEditor({ mode: 'update', workflow: detail.workflow })
        setJustFinishedId(current => (current === workflowId ? null : current))
      }
    } catch (error) {
      if (!mountedRef.current) return
      setActionError(errorText(error, t('读取工作流详情失败')))
    } finally {
      if (mountedRef.current) setPendingWorkflowId(null)
    }
  }, [bridge])

  const startRecording = async (): Promise<void> => {
    const target = recordPackage.trim()
    if (target === '') {
      setRecordingError(t('请先选择或输入要在副屏录制的目标应用包名'))
      return
    }
    setRecordingBusy(true)
    setRecordingError(null)
    setActionError(null)
    setActionNotice(null)
    try {
      const cleanedName = sanitizeWorkflowInlineText(recordName, AUTOMATION_WORKFLOW_LIMITS.maxNameChars)
      const next = await bridge.startVirtualScreenRecording({
        packageName: target,
        ...(cleanedName === '' ? {} : { workflowName: cleanedName }),
        startVirtualScreenIfNeeded: true,
        showOverlay,
        openPreview,
      })
      if (!mountedRef.current) return
      setRecording(next)
      setActionNotice(t('已开始副屏录制，请在副屏画面中依次操作目标应用，完成后点击停止录制'))
    } catch (error) {
      if (!mountedRef.current) return
      setRecordingError(errorText(error, t('启动副屏录制失败')))
    } finally {
      if (mountedRef.current) setRecordingBusy(false)
    }
  }

  const stopRecording = async (discard: boolean): Promise<void> => {
    setRecordingBusy(true)
    setRecordingError(null)
    setActionError(null)
    setActionNotice(null)
    try {
      const cleanedName = sanitizeWorkflowInlineText(recordName, AUTOMATION_WORKFLOW_LIMITS.maxNameChars)
      const result = await bridge.stopVirtualScreenRecording({
        save: !discard,
        discard,
        ...(cleanedName === '' ? {} : { workflowName: cleanedName }),
      })
      if (!mountedRef.current) return
      setRecording(result)
      seenFinishedIdRef.current = result.lastFinishedWorkflowId
      if (discard) {
        setActionNotice(t('已放弃本次副屏录制'))
      } else if (result.workflow !== null) {
        setRecordName('')
        setActionNotice(t('已保存录制工作流「{0}」（共 {1} 步），可直接细化每一步描述与 OCR 条件', result.workflow.name, result.workflow.steps.length))
        setEditor({ mode: 'update', workflow: result.workflow })
        void loadWorkflows()
        onPackagesChanged?.()
      } else {
        setActionNotice(t('本次录制未采集到有效操作步骤，未生成工作流'))
      }
    } catch (error) {
      if (!mountedRef.current) return
      setRecordingError(errorText(error, t('停止副屏录制失败')))
    } finally {
      if (mountedRef.current) setRecordingBusy(false)
    }
  }

  const saveEditorWorkflow = async (workflow: AutomationWorkflow): Promise<void> => {
    if (editor === null) return
    setEditorBusy(true)
    setEditorError(null)
    setActionError(null)
    try {
      const saved = await bridge.saveAutomationWorkflow({ mode: editor.mode, workflow })
      if (!mountedRef.current) return
      setEditor(null)
      setActionNotice(t('工作流「{0}」已保存（{1} 步）', saved.workflow.name, saved.workflow.steps.length))
      void loadWorkflows()
      onPackagesChanged?.()
    } catch (error) {
      if (!mountedRef.current) return
      setEditorError(errorText(error, t('保存工作流失败')))
    } finally {
      if (mountedRef.current) setEditorBusy(false)
    }
  }

  const toggleWorkflowEnabled = async (summary: AutomationWorkflowSummary, enabled: boolean): Promise<void> => {
    setActionError(null)
    setActionNotice(null)
    setPendingWorkflowId(summary.id)
    try {
      const detail = await bridge.getAutomationWorkflow({ workflowId: summary.id })
      if (!mountedRef.current) return
      if (detail.workflow === null) {
        setActionError(t('找不到该工作流，可能已被删除'))
        return
      }
      await bridge.saveAutomationWorkflow({
        mode: 'update',
        workflow: { ...detail.workflow, enabled, updatedAtMs: Date.now() },
      })
      if (!mountedRef.current) return
      setActionNotice(enabled ? t('工作流已启用') : t('工作流已停用'))
      void loadWorkflows()
    } catch (error) {
      if (!mountedRef.current) return
      setActionError(errorText(error, t('更新工作流启用状态失败')))
    } finally {
      if (mountedRef.current) setPendingWorkflowId(null)
    }
  }

  const deleteWorkflow = async (workflowId: string): Promise<void> => {
    setActionError(null)
    setActionNotice(null)
    setPendingWorkflowId(workflowId)
    try {
      await bridge.deleteAutomationWorkflow({ workflowId })
      if (!mountedRef.current) return
      setConfirmDeleteId(null)
      if (editor?.workflow.id === workflowId) setEditor(null)
      setActionNotice(t('工作流已删除'))
      void loadWorkflows()
      onPackagesChanged?.()
    } catch (error) {
      if (!mountedRef.current) return
      setActionError(errorText(error, t('删除工作流失败')))
    } finally {
      if (mountedRef.current) setPendingWorkflowId(null)
    }
  }

  const runWorkflow = async (workflowId: string): Promise<void> => {
    setRunBusy(true)
    setRunError(null)
    setActionError(null)
    setActionNotice(null)
    try {
      const next = await bridge.runAutomationWorkflow({ workflowId, showOverlay: true })
      if (!mountedRef.current) return
      setRunState(next)
      setActionNotice(t('已开始自动加载并按步骤执行工作流'))
    } catch (error) {
      if (!mountedRef.current) return
      setRunError(errorText(error, t('启动工作流执行失败')))
    } finally {
      if (mountedRef.current) setRunBusy(false)
    }
  }

  const controlRun = async (verb: 'pause' | 'resume' | 'stop'): Promise<void> => {
    setRunBusy(true)
    setRunError(null)
    try {
      const next = verb === 'pause'
        ? await bridge.pauseAutomationWorkflow()
        : verb === 'resume'
          ? await bridge.resumeAutomationWorkflow()
          : await bridge.stopAutomationWorkflow()
      if (!mountedRef.current) return
      setRunState(next)
    } catch (error) {
      if (!mountedRef.current) return
      setRunError(errorText(error, t('更新工作流执行状态失败')))
    } finally {
      if (mountedRef.current) setRunBusy(false)
    }
  }

  const visibleWorkflows = useMemo(() => {
    if (!filterBySelected || selectedPackage === '') return workflows
    return workflows.filter(item => item.packageName === selectedPackage)
  }, [filterBySelected, selectedPackage, workflows])

  const runningWorkflowName = useMemo(() => {
    if (!runState?.workflowId) return null
    return workflows.find(item => item.id === runState.workflowId)?.name ?? runState.workflowId
  }, [runState?.workflowId, workflows])

  const recordPackageBlocked = whitelistEnabled && recordPackage !== '' && !allowedPackages.includes(recordPackage)
  const isRecording = recording?.active === true
  const isRunning = runState?.active === true

  return (
    <div className="settings-subsection workflow-panel" aria-labelledby="automation-workflows-heading" data-testid="automation-workflow-panel">
      <div className="section-title section-title-action">
        <span className="section-icon"><Workflow size={19} /></span>
        <div>
          <h3 id="automation-workflows-heading">{t('副屏录制与工作流编排')}</h3>
          <p>{t('在副屏录制每一步操作并通过离线 OCR 识别复刻，支持自由调整步骤与自动加载回放')}</p>
        </div>
        <button
          className="button button-secondary compact-button"
          type="button"
          disabled={listStatus === 'loading'}
          onClick={() => {
            void loadWorkflows()
            void pollRecording()
            void pollRunState()
          }}
        >
          {listStatus === 'loading' ? <Loader2 className="spin" size={16} /> : <RefreshCw size={16} />}
          {t('刷新工作流')}
        </button>
        <button
          className="button button-secondary compact-button"
          type="button"
          data-testid="workflow-create-button"
          disabled={editor !== null}
          onClick={() => {
            setEditorError(null)
            setEditor({
              mode: 'create',
              workflow: createBlankWorkflow(recordPackage || selectedPackage || candidatePackages[0] || ''),
            })
          }}
        >
          <Plus size={16} />{t('新建工作流')}
        </button>
      </div>

      {/* 副屏录制控制卡 */}
      <div className={`workflow-recorder-card${isRecording ? ' is-recording' : ''}`} data-testid="workflow-recorder-card">
        <div className="workflow-card-head">
          <div>
            <p className="workflow-card-title">
              {isRecording ? t('正在录制副屏操作…') : t('从副屏录制操作步骤')}
            </p>
            <p className="workflow-card-sub">
              {isRecording
                ? t('离线中文 OCR 正在识别每一步点击的文字与区域；完成后可自由修改每步描述与顺序。')
                : t('选择目标应用后启动副屏录制，你在副屏上的点击、长按、滑动、输入与返回会按步骤完整记录下来。')}
            </p>
          </div>
          <span className={`workflow-chip${isRecording ? ' is-accent' : ''}`}>
            {isRecording
              ? t('已录 {0} 步', recording.stepCount)
              : t('离线中文 OCR 就绪')}
          </span>
        </div>

        {!isRecording && (
          <>
            {candidatePackages.length > 0 && (
              <div className="workflow-pills">
                {candidatePackages.map(pkg => (
                  <button
                    key={pkg}
                    type="button"
                    className="button button-secondary compact-button"
                    aria-label={t('选择录制目标 {0}', pkg)}
                    aria-pressed={recordPackage === pkg}
                    disabled={recordingBusy}
                    onClick={() => {
                      setRecordingError(null)
                      setRecordPackage(pkg)
                    }}
                  >
                    {pkg}
                  </button>
                ))}
              </div>
            )}
            <div className="workflow-inline-grid">
              <label className="field">
                <span>{t('录制目标应用')}</span>
                <input
                  type="text"
                  value={recordPackage}
                  disabled={recordingBusy}
                  aria-label={t('录制目标应用')}
                  placeholder="com.example.app"
                  onChange={event => {
                    setRecordingError(null)
                    setRecordPackage(event.target.value)
                  }}
                />
              </label>
              <label className="field">
                <span>{t('工作流名称（可选）')}</span>
                <input
                  type="text"
                  value={recordName}
                  maxLength={AUTOMATION_WORKFLOW_LIMITS.maxNameChars}
                  disabled={recordingBusy}
                  aria-label={t('录制工作流名称')}
                  placeholder={t('例如：领券签到流程')}
                  onChange={event => setRecordName(event.target.value)}
                />
              </label>
            </div>
            <ApplicationPicker
              bridge={bridge}
              selected={recordPackage ? [recordPackage] : []}
              disabled={recordingBusy}
              onChange={packages => {
                const picked = packages[packages.length - 1] ?? ''
                if (picked !== '') {
                  setRecordingError(null)
                  setRecordPackage(picked)
                }
              }}
            />
            {recordPackageBlocked && (
              <p className="settings-note" role="status">
                {t('提示：{0} 当前不在无障碍白名单中；开启白名单限制时录制与回放会被拒绝，请先添加到白名单或关闭白名单限制。', recordPackage)}
              </p>
            )}
            <div className="workflow-check-row">
              <label>
                <input
                  type="checkbox"
                  checked={showOverlay}
                  disabled={recordingBusy}
                  onChange={event => setShowOverlay(event.target.checked)}
                />
                <span>{t('同时显示副屏悬浮小窗')}</span>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={openPreview}
                  disabled={recordingBusy}
                  onChange={event => setOpenPreview(event.target.checked)}
                />
                <span>{t('打开副屏原生预览页')}</span>
              </label>
            </div>
            <div className="workflow-actions-row">
              <button
                className="button"
                type="button"
                data-testid="workflow-start-recording"
                disabled={recordingBusy || isRunning}
                onClick={() => { void startRecording() }}
              >
                {recordingBusy ? <Loader2 className="spin" size={16} /> : <CircleDot size={16} />}
                {t('开始副屏录制')}
              </button>
            </div>
          </>
        )}

        {isRecording && recording !== null && (
          <>
            <div className="workflow-meta-row">
              <span>{t('目标应用：{0}', recording.packageName ?? '')}</span>
              <span>·</span>
              <span>{t('已采集 {0} 步', recording.stepCount)}</span>
              {recording.pendingOcrCount > 0 && (
                <>
                  <span>·</span>
                  <span>{t('OCR 识别中：{0} 步', recording.pendingOcrCount)}</span>
                </>
              )}
              {recording.lastStepSummary !== null && recording.lastStepSummary !== '' && (
                <>
                  <span>·</span>
                  <span>{t('最近一步：{0}', recording.lastStepSummary)}</span>
                </>
              )}
            </div>
            {recording.steps.length > 0 && (
              <ol className="workflow-trace-list" data-testid="workflow-recording-steps">
                {recording.steps.map((step, index) => (
                  <li className="workflow-trace-item" key={step.id}>
                    <strong>#{index + 1}</strong>
                    <span>{step.title}</span>
                    {step.ocrTarget !== null && (
                      <span className="workflow-chip is-accent">OCR: {step.ocrTarget.text}</span>
                    )}
                  </li>
                ))}
              </ol>
            )}
            <div className="workflow-actions-row">
              <button
                className="button"
                type="button"
                data-testid="workflow-stop-recording"
                disabled={recordingBusy}
                onClick={() => { void stopRecording(false) }}
              >
                {recordingBusy ? <Loader2 className="spin" size={16} /> : <Square size={16} />}
                {t('停止录制并编排')}
              </button>
              <button
                className="button button-secondary"
                type="button"
                disabled={recordingBusy}
                onClick={() => { void stopRecording(true) }}
              >
                {t('放弃本次录制')}
              </button>
            </div>
          </>
        )}

        {recordingError !== null && (
          <p className="settings-note" role="alert" data-testid="workflow-recording-error">{recordingError}</p>
        )}
      </div>

      {justFinishedId !== null && editor === null && (
        <div className="workflow-notice-banner" role="status" data-testid="workflow-native-finished-banner">
          <span>{t('已在副屏完成录制并生成工作流，可立即调整每一步描述与 OCR 识别规则。')}</span>
          <button
            className="button button-secondary compact-button"
            type="button"
            onClick={() => { void openWorkflowEditor(justFinishedId) }}
          >
            <Pencil size={15} />{t('立即编排步骤')}
          </button>
        </div>
      )}

      {/* 实时执行追踪面板 */}
      {runState !== null && runState.status !== 'idle' && (
        <div className="workflow-run-card" data-testid="workflow-run-card">
          <div className="workflow-card-head">
            <div>
              <p className="workflow-card-title">
                {t('工作流执行：{0}', runningWorkflowName ?? t('未命名工作流'))}
              </p>
              <p className="workflow-card-sub">
                {t('状态：{0}', t(RUN_STATUS_LABELS[runState.status] ?? runState.status))}
                {runState.currentStepIndex !== null ? ` · ${t('当前第 {0} 步', runState.currentStepIndex + 1)}` : ''}
              </p>
            </div>
            <span className={`workflow-chip${runState.status === 'failed' ? ' is-danger' : ' is-accent'}`}>
              {t(RUN_STATUS_LABELS[runState.status] ?? runState.status)}
            </span>
          </div>

          {runState.active && (
            <div className="workflow-actions-row">
              {runState.status === 'paused' ? (
                <button
                  className="button compact-button"
                  type="button"
                  data-testid="workflow-run-resume"
                  disabled={runBusy}
                  onClick={() => { void controlRun('resume') }}
                >
                  <Play size={15} />{t('继续执行')}
                </button>
              ) : (
                <button
                  className="button button-secondary compact-button"
                  type="button"
                  data-testid="workflow-run-pause"
                  disabled={runBusy}
                  onClick={() => { void controlRun('pause') }}
                >
                  <Pause size={15} />{t('暂停执行')}
                </button>
              )}
              <button
                className="button button-secondary compact-button"
                type="button"
                data-testid="workflow-run-stop"
                disabled={runBusy}
                onClick={() => { void controlRun('stop') }}
              >
                <Square size={15} />{t('停止执行')}
              </button>
            </div>
          )}

          {(runState.lastErrorMessage !== null || runState.lastErrorCode !== null) && (
            <p className="settings-note" role="alert" data-testid="workflow-run-error-detail">
              {runState.lastErrorMessage ?? runState.lastErrorCode}
              {runState.lastErrorCode !== null && runState.lastErrorMessage !== null ? `（${runState.lastErrorCode}）` : ''}
            </p>
          )}

          {runState.steps.length > 0 && (
            <ul className="workflow-trace-list" data-testid="workflow-run-trace">
              {runState.steps.map(step => (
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
        </div>
      )}

      {runError !== null && (
        <p className="settings-note" role="alert" data-testid="workflow-run-error">{runError}</p>
      )}
      {actionError !== null && (
        <p className="settings-note" role="alert" data-testid="workflow-action-error">{actionError}</p>
      )}
      {actionNotice !== null && (
        <p className="settings-note" role="status" data-testid="workflow-action-notice">{actionNotice}</p>
      )}

      {/* 工作流步骤可视化编排器 */}
      {editor !== null && (
        <AutomationWorkflowEditor
          key={`wf-editor-${editor.mode}-${editor.workflow.id}`}
          bridge={bridge}
          mode={editor.mode}
          initialWorkflow={editor.workflow}
          busy={editorBusy}
          error={editorError}
          onSave={workflow => { void saveEditorWorkflow(workflow) }}
          onCancel={() => {
            setEditor(null)
            setEditorError(null)
          }}
        />
      )}

      {/* 工作流列表 */}
      {selectedPackage !== '' && workflows.length > 0 && (
        <div className="workflow-actions-row">
          <button
            type="button"
            className="button button-secondary compact-button"
            aria-pressed={!filterBySelected}
            onClick={() => setFilterBySelected(false)}
          >
            {t('全部工作流（{0}）', workflows.length)}
          </button>
          <button
            type="button"
            className="button button-secondary compact-button"
            aria-pressed={filterBySelected}
            onClick={() => setFilterBySelected(true)}
          >
            {t('仅看 {0}', selectedPackage)}
          </button>
        </div>
      )}

      {corruptCount > 0 && (
        <p className="settings-note" role="alert">
          <TriangleAlert size={14} /> {t('检测到 {0} 条损坏的工作流记录，已跳过显示。', corruptCount)}
        </p>
      )}

      {listStatus === 'loading' && workflows.length === 0 && (
        <p className="settings-note" role="status">{t('正在读取工作流列表…')}</p>
      )}

      {listStatus === 'failed' && (
        <p className="settings-note" role="alert" data-testid="workflow-list-error">
          {t('工作流读取失败：{0}', listError ?? t('请稍后重试'))}
        </p>
      )}

      {listStatus === 'ready' && visibleWorkflows.length === 0 && (
        <p className="settings-note" role="status" data-testid="workflow-list-empty">
          {t('还没有已保存的自动化工作流。点上方「开始副屏录制」或「新建工作流」即可创建。')}
        </p>
      )}

      {visibleWorkflows.length > 0 && (
        <ul className="workflow-list" data-testid="workflow-list">
          {visibleWorkflows.map(item => {
            const busyItem = pendingWorkflowId === item.id
            return (
              <li className="workflow-item-card" key={item.id} data-testid={`workflow-item-${item.id}`}>
                <div className="workflow-card-head">
                  <div>
                    <p className="workflow-card-title">{item.name}</p>
                    {item.description !== '' && <p className="workflow-card-sub">{item.description}</p>}
                  </div>
                  <label className="workflow-chip">
                    <input
                      type="checkbox"
                      role="switch"
                      checked={item.enabled}
                      disabled={busyItem || isRunning}
                      aria-label={t('启用工作流 {0}', item.name)}
                      onChange={event => { void toggleWorkflowEnabled(item, event.target.checked) }}
                    />
                    <span>{item.enabled ? t('已启用') : t('已停用')}</span>
                  </label>
                </div>

                <div className="workflow-meta-row">
                  <span className="workflow-chip">{item.packageName}</span>
                  <span className="workflow-chip">{item.surface === 'virtual_screen' ? t('副屏执行') : t('主屏执行')}</span>
                  <span className="workflow-chip">{t('共 {0} 步', item.stepCount)}</span>
                  <span className="workflow-chip is-accent">{t('OCR 步骤 {0}', item.ocrStepCount)}</span>
                  {item.autoLoadOnStart && <span className="workflow-chip">{t('自动加载应用')}</span>}
                  {item.lastRunStatus !== null && (
                    <span className={`workflow-chip${item.lastRunStatus === 'failed' ? ' is-danger' : ''}`}>
                      {t('上次：{0}', t(RUN_STATUS_LABELS[item.lastRunStatus] ?? item.lastRunStatus))}
                    </span>
                  )}
                </div>

                <div className="workflow-actions-row">
                  <button
                    className="button compact-button"
                    type="button"
                    data-testid={`workflow-run-${item.id}`}
                    disabled={!item.enabled || isRecording || isRunning || runBusy || busyItem}
                    onClick={() => { void runWorkflow(item.id) }}
                  >
                    <Play size={15} />{t('执行工作流')}
                  </button>
                  <button
                    className="button button-secondary compact-button"
                    type="button"
                    aria-label={t('编排工作流 {0}', item.name)}
                    disabled={busyItem || editor !== null}
                    onClick={() => { void openWorkflowEditor(item.id, false) }}
                  >
                    {busyItem ? <Loader2 className="spin" size={15} /> : <Pencil size={15} />}
                    {t('编排步骤')}
                  </button>
                  <button
                    className="button button-secondary compact-button"
                    type="button"
                    aria-label={t('复制工作流 {0}', item.name)}
                    disabled={busyItem || editor !== null}
                    onClick={() => { void openWorkflowEditor(item.id, true) }}
                  >
                    <Copy size={15} />{t('复制工作流')}
                  </button>
                  <button
                    className="button button-secondary compact-button"
                    type="button"
                    aria-label={t('删除工作流 {0}', item.name)}
                    disabled={busyItem || isRunning}
                    onClick={() => setConfirmDeleteId(item.id)}
                  >
                    <Trash2 size={15} />{t('删除工作流')}
                  </button>
                </div>

                {confirmDeleteId === item.id && (
                  <div className="automation-rule-delete-confirm" data-testid="workflow-delete-confirm">
                    <p role="alert">
                      {t('确认删除工作流「{0}」？所有步骤与 OCR 配置将被永久移除。', item.name)}
                    </p>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      disabled={busyItem}
                      onClick={() => { void deleteWorkflow(item.id) }}
                    >
                      <Trash2 size={15} />{t('确认删除工作流')}
                    </button>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      disabled={busyItem}
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      {t('取消删除')}
                    </button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
