import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CircleDot,
  Copy,
  Loader2,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  TriangleAlert,
  Blocks, Scan, Library, ClipboardList, History, ListChecks, ChevronRight,
} from 'lucide-react'
import { t } from '../i18n'
import type { RuntimeBridge } from '../platform/types'
import {
  AUTOMATION_WORKFLOW_LIMITS,
  assertPackageName, createBlankWorkflow, workflowCanvasSize,
  createWorkflowId,
  sanitizeWorkflowInlineText,
  type AutomationWorkflow,
  type AutomationWorkflowRunState,
  type AutomationWorkflowSummary,
  type AutomationWorkflowWriteMode,
  type VirtualScreenRecordingState,
} from '../platform/workflows'
import { ApplicationPicker } from './ApplicationPicker'
import { AutomationWorkflowEditor, WorkflowSizeField } from './AutomationWorkflowEditor'
import type { SettingsPage } from '../settingsDirectory'
import { SettingsPageRow } from '../screens/settings/SettingsPage'
import { WorkflowQueue, WorkflowReview, RecoverySession } from './WorkflowLibrary'
import { WorkflowCanvas } from './WorkflowCanvas'
import { WorkflowAssistant } from './WorkflowAssistant'
import { MaaWorkbench } from './MaaWorkbench'
import { NativeWorkflowWorkbench } from './NativeWorkflowWorkbench'
import {
  DEFAULT_MAA_FALLBACK,
  arrayBufferToBase64,
  type MaaMultiAppPolicy,
  type MaaPackageSummary,
  type MultiAppBatchItemInput,
  type MultiAppPreflightReport,
} from '../platform/maa'
import './AutomationWorkflowPanel.css'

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
  onPackagesChanged, page, onOpen, onSelectApp, rulePackages, running, paused,
  showMaaImport = false,
}: {
  bridge: RuntimeBridge
  candidatePackages: string[]
  activeVirtualScreenPackage: string | null
  selectedPackage: string
  whitelistEnabled: boolean
  allowedPackages: string[]
  onPackagesChanged?: () => void
  page: SettingsPage
  onOpen: (page: SettingsPage) => void
  onSelectApp: (pkg: string) => void
  rulePackages: string[]
  running: boolean
  paused: boolean
  showMaaImport?: boolean
}) {
  const [workflows, setWorkflows] = useState<AutomationWorkflowSummary[]>([])
  const [corruptCount, setCorruptCount] = useState(0)
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [listError, setListError] = useState<string | null>(null)
  const [recoverySessionId, setRecoverySessionId] = useState('')
  const [review, setReview] = useState<string | null>(null)
  const [canvas, setCanvas] = useState<AutomationWorkflow | null>(null)
  const [retake, setRetake] = useState<string | null>(null)
  const [assistant, setAssistant] = useState<AutomationWorkflow | null>(null)
  const pageRef = useRef(page)
  const listGeneration = useRef(0)
  const runGeneration = useRef(0)
  const recordingGeneration = useRef(0)
  const editorGeneration = useRef(0)
  const hub = page === 'automation-params'
  const create = page === 'automation-create'
  const detail = page === 'automation-app' && selectedPackage !== ''
  const library = page === 'automation-library' || (page === 'automation-app' && !detail)
  const editing = page === 'automation-editor'
  const recordingPage = page === 'automation-recorder'
  const showLibrary = library || detail

  const [recordPackage, setRecordPackage] = useState(() => activeVirtualScreenPackage ?? selectedPackage)
  const [recordName, setRecordName] = useState('')
  const [recordSize, setRecordSize] = useState(() => activeVirtualScreenPackage
    ? { screenWidth: 0, screenHeight: 0 } : { screenWidth: 1280, screenHeight: 720 })
  const [showOverlay, setShowOverlay] = useState(true)
  const [openPreview, setOpenPreview] = useState(true)
  const [recording, setRecording] = useState<VirtualScreenRecordingState | null>(null)
  const [recordingError, setRecordingError] = useState<string | null>(null)
  const [recordingBusy, setRecordingBusy] = useState(false)
  const [justFinishedId, setJustFinishedId] = useState<string | null>(null)

  const [runState, setRunState] = useState<AutomationWorkflowRunState | null>(null)
  const wasRunning = useRef(false)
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
  const [maaPackages, setMaaPackages] = useState<MaaPackageSummary[]>([])
  const [maaBusy, setMaaBusy] = useState(false)
  const [batchSelection, setBatchSelection] = useState<string[]>([])
  const [batchPolicy, setBatchPolicy] = useState<MaaMultiAppPolicy>('isolate_continue')
  const [preflight, setPreflight] = useState<MultiAppPreflightReport | null>(null)
  const maaFileRef = useRef<HTMLInputElement | null>(null)

  const mountedRef = useRef(true)
  const seenFinishedIdRef = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // 子页共享内存草稿，但页面退出后不让迟到的请求替用户跳转。
  useEffect(() => {
    if (pageRef.current !== page) {
      editorGeneration.current++
      setAssistant(null)
      setPendingWorkflowId(null)
    }
    pageRef.current = page
    const main = document.querySelector('.app-main')
    if (main) main.scrollTop = 0
    setRecoverySessionId('')
    setReview(null)
    if (!detail) setActionNotice(null)
    setConfirmDeleteId(null)
    setActionError(null)
    if (!running) setAssistant(null)
  }, [page, detail, selectedPackage, running])

  useEffect(() => {
    if (create) setRecordPackage(current => current || activeVirtualScreenPackage || selectedPackage || candidatePackages[0] || '')
  }, [activeVirtualScreenPackage, candidatePackages, create, selectedPackage])

  const loadMaaPackages = useCallback(async () => {
    try {
      const result = await bridge.listMaaPackages()
      if (mountedRef.current) setMaaPackages(result.packages)
    } catch {
      // 浏览器预览或旧宿主下保持空列表
    }
  }, [bridge])

  const loadWorkflows = useCallback(async () => {
    const generation = ++listGeneration.current
    setListStatus('loading')
    setListError(null)
    try {
      const result = await bridge.listAutomationWorkflows()
      if (!mountedRef.current || generation !== listGeneration.current) return
      setWorkflows(result.workflows)
      setCorruptCount(result.corruptCount)
      setListStatus('ready')
    } catch (error) {
      if (!mountedRef.current || generation !== listGeneration.current) return
      setListStatus('failed')
      setListError(errorText(error, t('工作流列表读取失败')))
    }
  }, [bridge])

  const pollRecording = useCallback(async () => {
    try {
      const generation = ++recordingGeneration.current
      const next = await bridge.getVirtualScreenRecordingState()
      if (!mountedRef.current || generation !== recordingGeneration.current) return
      setRecording(next)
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
      const generation = ++runGeneration.current
      const next = await bridge.getAutomationWorkflowRunState()
      if (!mountedRef.current || generation !== runGeneration.current) return
      setRunState(next)
    } catch {
      // 浏览器预览或未连接时保持安静，用户点击执行时才报明确原因。
    }
  }, [bridge])

  useEffect(() => {
    if (wasRunning.current && runState && !runState.active) void loadWorkflows()
    wasRunning.current = runState?.active === true
  }, [runState, loadWorkflows])

  useEffect(() => {
    if (showLibrary || create) {
      void loadWorkflows()
      void loadMaaPackages()
    }
    void pollRecording()
    void pollRunState()
  }, [showLibrary, create, running, loadWorkflows, loadMaaPackages, pollRecording, pollRunState])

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
    const origin = pageRef.current
    const request = ++editorGeneration.current
    try {
      const detail = await bridge.getAutomationWorkflow({ workflowId })
      if (!mountedRef.current) return
      if (pageRef.current !== origin || request !== editorGeneration.current) return
      if (detail.workflow === null || detail.workflow.id !== workflowId) {
        setActionError(t('找不到该工作流，可能已被删除'))
        return
      }
      onSelectApp(detail.workflow.packageName)
      if (cloneAsNew) {
        const now = Date.now()
        const ids = new Map(detail.workflow.steps.map(step => [step.id, createWorkflowId('step')]))
        setEditor({
          mode: 'create',
          workflow: {
            ...detail.workflow,
            id: createWorkflowId('wf'),
            name: sanitizeWorkflowInlineText(t('{0}（副本）', detail.workflow.name), AUTOMATION_WORKFLOW_LIMITS.maxNameChars),
            createdAtMs: now,
            updatedAtMs: now,
            lastRunStatus: null,
            lastRunAtMs: null,
            // 副本保留图内引用，不继承外部执行授权、全局守护职责和原流程的待审项。
            harnessCallable: false,
            isWatchdog: false,
            isHoming: false,
            pendingPatches: [],
            revision: 'r1',
            steps: detail.workflow.steps.map(step => ({
              ...step,
              id: ids.get(step.id) ?? step.id,
              nextSteps: step.nextSteps?.map(edge => ({ ...edge, stepId: ids.get(edge.stepId) ?? edge.stepId })),
              onErrorStepId: step.onErrorStepId ? ids.get(step.onErrorStepId) ?? step.onErrorStepId : null,
            })),
          },
        })
      } else {
        setEditor({ mode: 'update', workflow: detail.workflow })
        setJustFinishedId(current => (current === workflowId ? null : current))
      }
      onOpen('automation-editor')
    } catch (error) {
      if (!mountedRef.current || request !== editorGeneration.current) return
      setActionError(errorText(error, t('读取工作流详情失败')))
    } finally {
      if (mountedRef.current && request === editorGeneration.current) setPendingWorkflowId(null)
    }
  }, [bridge, onOpen, onSelectApp])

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
        ...workflowCanvasSize(recordSize),
        packageName: target,
        ...(cleanedName === '' ? {} : { workflowName: cleanedName }),
        startVirtualScreenIfNeeded: true,
        showOverlay,
        openPreview,
      })
      if (!mountedRef.current) return
      recordingGeneration.current++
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
      recordingGeneration.current++
      setRecording(result)
      seenFinishedIdRef.current = result.lastFinishedWorkflowId
      if (discard) {
        setActionNotice(t('已放弃本次副屏录制'))
      } else if (result.workflow !== null) {
        setRecordName('')
        setActionNotice(t('已保存录制工作流「{0}」（共 {1} 步），可直接细化每一步描述与 OCR 条件', result.workflow.name, result.workflow.steps.length))
        if (pageRef.current === 'automation-create') editDraft(result.workflow, 'update')
        else setJustFinishedId(result.workflow.id)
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
    const generation = editorGeneration.current
    setEditorBusy(true)
    setEditorError(null)
    setActionError(null)
    try {
      const saved = await bridge.saveAutomationWorkflow({ mode: editor.mode, workflow })
      if (!mountedRef.current) return
      setEditor(current => current === editor ? null : current)
      if (pageRef.current === 'automation-editor' && generation === editorGeneration.current) {
        onSelectApp(saved.workflow.packageName)
        onOpen('automation-app')
      }
      setActionNotice(t('工作流「{0}」已保存（{1} 步）', saved.workflow.name, saved.workflow.steps.length))
      void loadWorkflows()
      onPackagesChanged?.()
    } catch (error) {
      if (!mountedRef.current) return
      if (generation === editorGeneration.current) setEditorError(errorText(error, t('保存工作流失败')))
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
      const next = await bridge.runAutomationWorkflow({ workflowId, showOverlay: true,
        ...(recoverySessionId ? { recoverySessionId } : {}),
      })
      if (!mountedRef.current) return
      runGeneration.current++
      setRunState(next)
      setActionNotice(t('已开始自动加载并按步骤执行工作流'))
    } catch (error) {
      if (!mountedRef.current) return
      setRunError(errorText(error, t('启动工作流执行失败')))
    } finally {
      if (mountedRef.current) setRunBusy(false)
    }
  }

  const controlRun = async (verb: 'pause' | 'resume' | 'stop' | 'skip'): Promise<void> => {
    setRunBusy(true)
    setRunError(null)
    try {
      const actions = {
        pause: () => bridge.pauseAutomationWorkflow(),
        resume: () => bridge.resumeAutomationWorkflow(),
        stop: () => bridge.stopAutomationWorkflow(),
        skip: () => bridge.skipAutomationQueueCurrent(),
      }
      const next = await actions[verb]()
      if (!mountedRef.current) return
      runGeneration.current++
      setRunState(next)
    } catch (error) {
      if (!mountedRef.current) return
      setRunError(errorText(error, t('更新工作流执行状态失败')))
    } finally {
      if (mountedRef.current) setRunBusy(false)
    }
  }

  const visibleWorkflows = useMemo(() => workflows.filter(item => item.packageName === selectedPackage), [selectedPackage, workflows])
  const selectedMaaPackages = useMemo(
    () => maaPackages.filter(item => item.packageName === selectedPackage),
    [maaPackages, selectedPackage],
  )
  const groups = useMemo(
    () => [...new Set([...workflows.map(item => item.packageName), ...maaPackages.map(item => item.packageName).filter(Boolean), ...rulePackages])].sort(),
    [maaPackages, rulePackages, workflows],
  )

  const importMaaZipFile = async (file: File): Promise<void> => {
    setMaaBusy(true)
    setActionError(null)
    setActionNotice(null)
    try {
      const base64 = arrayBufferToBase64(await file.arrayBuffer())
      const summary = await bridge.importMaaPackageZip({ zipBase64: base64 })
      if (!mountedRef.current) return
      setActionNotice(t('已导入 MAA 配置包「{0}」', summary.title))
      await loadMaaPackages()
      onPackagesChanged?.()
      if (summary.packageName) {
        onSelectApp(summary.packageName)
        onOpen('automation-app')
      }
    } catch (error) {
      if (mountedRef.current) setActionError(errorText(error, t('导入 MAA 配置包失败')))
    } finally {
      if (mountedRef.current) setMaaBusy(false)
    }
  }

  const importMaaInbox = async (): Promise<void> => {
    setMaaBusy(true)
    setActionError(null)
    setActionNotice(null)
    try {
      const summary = await bridge.importMaaPackageInbox()
      if (!mountedRef.current) return
      setActionNotice(t('已从收件区导入配置包「{0}」', summary.title))
      await loadMaaPackages()
      onPackagesChanged?.()
      if (summary.packageName) {
        onSelectApp(summary.packageName)
        onOpen('automation-app')
      }
    } catch (error) {
      if (mountedRef.current) setActionError(errorText(error, t('收件区导入失败，请先通过脚本推送 maa.zip')))
    } finally {
      if (mountedRef.current) setMaaBusy(false)
    }
  }

  const buildBatchItems = (pkgs: string[]): MultiAppBatchItemInput[] =>
    pkgs.map(pkg => {
      const maa = maaPackages.find(item => item.packageName === pkg)
      if (maa) {
        return {
          packageName: pkg,
          kind: 'maa' as const,
          packageId: maa.id,
          surface: 'virtual_screen' as const,
          width: maa.state.width,
          height: maa.state.height,
        }
      }
      return { packageName: pkg, kind: 'native' as const, surface: 'virtual_screen' as const }
    })

  const runBatchPreflight = async (pkgs: string[]): Promise<void> => {
    if (pkgs.length < 2) {
      setPreflight(null)
      return
    }
    try {
      const report = await bridge.preflightMultiAppBatch({ items: buildBatchItems(pkgs) })
      if (mountedRef.current) setPreflight(report)
    } catch {
      if (mountedRef.current) setPreflight(null)
    }
  }

  const startMultiAppBatch = async (): Promise<void> => {
    setRunBusy(true)
    setActionError(null)
    try {
      const res = await bridge.runMultiAppBatch({
        items: buildBatchItems(batchSelection),
        policy: { ...DEFAULT_MAA_FALLBACK, multiAppPolicy: batchPolicy },
        showOverlay: true,
        recoverySessionId: recoverySessionId || undefined,
      })
      if (!mountedRef.current) return
      if (!res.started && res.preflight) {
        setPreflight(res.preflight)
        setActionError(t('启动前预检未通过，请先处理标记项'))
        return
      }
      setActionNotice(t('已开始多应用连续执行（共 {0} 个应用）', batchSelection.length))
    } catch (error) {
      if (mountedRef.current) setActionError(errorText(error, t('启动多应用批跑失败')))
    } finally {
      if (mountedRef.current) setRunBusy(false)
    }
  }

  function editDraft(workflow: AutomationWorkflow, mode: AutomationWorkflowWriteMode = 'create') {
    onSelectApp(workflow.packageName)
    setEditorError(null)
    setEditor({ mode, workflow })
    setAssistant(null)
    setCanvas(null)
    onOpen('automation-editor')
  }

  function begin(method: 'canvas' | 'manual' | 'ai') {
    try {
      const draft = { ...createBlankWorkflow(assertPackageName(recordPackage.trim())), ...recordSize }
      draft.name = sanitizeWorkflowInlineText(recordName, AUTOMATION_WORKFLOW_LIMITS.maxNameChars) || t('新建工作流')
      setRecordingError(null)
      if (method === 'manual') return editDraft(draft)
      draft.steps = []
      if (method === 'ai') return setAssistant(draft)
      setRetake(null)
      setCanvas(draft)
      onOpen('automation-recorder')
    } catch (error) { setRecordingError(errorText(error, t('请先选择目标应用'))) }
  }

  const runningWorkflowName = useMemo(() => {
    if (!runState?.workflowId) return null
    return workflows.find(item => item.id === runState.workflowId)?.name ?? runState.workflowId
  }, [runState?.workflowId, workflows])

  const recordPackageBlocked = whitelistEnabled && recordPackage !== '' && !allowedPackages.includes(recordPackage)
  const isRecording = recording?.active === true
  const isRunning = runState?.active === true
  const blocked = !running || paused || (whitelistEnabled && !allowedPackages.includes(selectedPackage))
  const cannotRecord = !running || recordingBusy || isRunning || recordPackageBlocked || !recordPackage.trim()
  const showUnifiedNative = detail && selectedMaaPackages.length === 0 && visibleWorkflows.length > 0
  if (page === 'automation-logs' || page === 'automation-rules') return null

  return (
    <div className="workflow-panel" data-testid="automation-workflow-panel">
      {!showUnifiedNative && runState !== null && (runState.active || (detail && runState.status !== 'idle')) && (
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

          {runState.revision && <small>{t('版本 {0}', runState.revision)}</small>}
          {runState.queueActive && (
            <p className="workflow-card-sub">
              {t('应用队列：第 {0} 项，共 {1} 项', (runState.queueCurrentIndex ?? 0) + 1, runState.queueTotal ?? 0)}
              {runState.queueHomingActive ? ` · ${t('正在归位')}` : ''}
            </p>
          )}
          {runState.waitingAi && (
            <p className="workflow-card-sub" role="status">
              {t('等待接手的节点：{0}，剩余授权步数：{1}', runState.waitingAiStepId ?? '', runState.aiStepsRemaining ?? 0)}
            </p>
          )}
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
                  <Play size={15} />{runState.waitingAi ? t('确认 AI 接手') : t('继续执行')}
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
              {runState.queueActive && (
                <button className="button button-secondary compact-button" type="button"
                  disabled={runBusy || runState.status === 'stopping'} onClick={() => { void controlRun('skip') }}>
                  {t('跳过当前工作流')}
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

          {!hub && runState.steps.length > 0 && (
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
      {hub && <div className="workflow-entries">
        {isRecording && <button type="button" className="workflow-notice-banner" onClick={() => onOpen('automation-create')}>
          <CircleDot size={16} />{t('正在录制副屏操作…')} · {t('已录 {0} 步', recording.stepCount)}<ChevronRight size={16} />
        </button>}
        <SettingsPageRow page="automation-create" icon={<Scan size={22} />} onOpen={onOpen} />
        <SettingsPageRow page="automation-library" icon={<Library size={22} />} onOpen={onOpen} />
        <SettingsPageRow page="automation-logs" icon={<ClipboardList size={20} />} onOpen={onOpen} />
      </div>}
      {create && <>
      <div className={`workflow-recorder-card${isRecording ? ' is-recording' : ''}`} data-testid="workflow-recorder-card">
        {isRecording && <strong>{t('正在录制副屏操作…')}</strong>}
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
                  value={recordPackage} maxLength={255}
                  disabled={recordingBusy}
                  aria-label={t('录制目标应用')}
                  placeholder="com.example.app"
                  onChange={event => {
                    setRecordingError(null)
                    setRecordPackage(event.target.value)
                  }}
                />
              </label>
              <WorkflowSizeField size={recordSize} change={setRecordSize} />
              <label className="field">
                <span>{t('工作流名称（可选）')}</span>
                <input
                  type="text"
                  value={recordName}
                  maxLength={AUTOMATION_WORKFLOW_LIMITS.maxNameChars}
                  disabled={recordingBusy}
                  aria-label={t('录制工作流名称')}
                  placeholder={t('例如：应用签到流程')}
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
            {!running && <p className="workflow-status-pill" role="status">{t('请先开启自动化总开关')}</p>}
            <div className="workflow-create-actions">
              <button type="button" className="button button-primary" disabled={cannotRecord} onClick={() => begin('canvas')}><Scan size={17} />{t('定格画面框选')}</button>
              <button type="button" className="button button-secondary" disabled={cannotRecord} onClick={() => begin('ai')}><Sparkles size={17} />{t('AI 探索代录')}</button>
              <button type="button" className="button button-secondary" data-testid="workflow-create-button" disabled={recordingBusy} onClick={() => begin('manual')}><Blocks size={17} />{t('手动编排')}</button>
            </div>
            {canvas && canvas.packageName === recordPackage.trim() && !retake && canvas.steps.length > 0 && <button type="button" className="button button-secondary" onClick={() => onOpen('automation-recorder')}>{t('继续录制')} · {canvas.steps.length}</button>}
            <details className="workflow-options"><summary>{t('从副屏录制操作步骤')}</summary>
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
                disabled={cannotRecord}
                onClick={() => { void startRecording() }}
              >
                {recordingBusy ? <Loader2 className="spin" size={16} /> : <CircleDot size={16} />}
                {t('开始副屏录制')}
              </button>
            </div>
            </details>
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
      {showMaaImport && (
        <div className="workflow-item-card" data-testid="maa-import-card">
          <div className="workflow-card-head">
            <div>
              <p className="workflow-card-title">{t('导入 MAA v2 配置包（ZIP）')}</p>
              <p className="workflow-card-sub">{t('支持完整 interface.json v2、嵌套参数覆写、图块/OCR/颜色识别与多任务队列')}</p>
            </div>
            <span className="workflow-chip">{t('已导入 {0}', maaPackages.length)}</span>
          </div>
          <input
            ref={maaFileRef}
            type="file"
            accept=".zip,application/zip"
            style={{ display: 'none' }}
            onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void importMaaZipFile(file)
            }}
          />
          <div className="workflow-actions-row">
            <button
              type="button"
              className="button button-secondary"
              data-testid="maa-import-zip-button"
              disabled={maaBusy}
              onClick={() => maaFileRef.current?.click()}
            >
              {maaBusy ? <Loader2 className="spin" size={16} /> : <Library size={16} />}
              {t('选择 ZIP 导入')}
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={maaBusy}
              onClick={() => { void importMaaInbox() }}
            >
              {t('从测试收件区导入')}
            </button>
          </div>
          {actionError !== null && (
            <p className="settings-note" role="alert">{actionError}</p>
          )}
          {actionNotice !== null && (
            <p className="settings-note" role="status">{actionNotice}</p>
          )}
        </div>
      )}
      <SettingsPageRow page="automation-rules" icon={<ListChecks size={19} />} onOpen={target => {
        try { onSelectApp(assertPackageName(recordPackage.trim())) } catch { onSelectApp('') }
        onOpen(target)
      }} />
      </>}
      {assistant && running && (!whitelistEnabled || allowedPackages.includes(assistant.packageName)) && (create || recordingPage) && <WorkflowAssistant bridge={bridge} draft={assistant}
        onCancel={() => setAssistant(null)} onFinish={workflow => editDraft(workflow)} />}
      {recordingPage && canvas && !assistant && <WorkflowCanvas bridge={bridge} draft={canvas} disabled={!running || isRunning || isRecording || (whitelistEnabled && !allowedPackages.includes(canvas.packageName))}
        retake={retake} onChange={setCanvas} onAssistant={setAssistant}
        onFinish={workflow => editDraft(workflow, retake ? editor?.mode : 'create')} />}
      {((recordingPage && !canvas) || (editing && !editor)) && <div className="workflow-entries">
        <SettingsPageRow page="automation-create" icon={<Scan size={20} />} onOpen={onOpen} />
        <SettingsPageRow page="automation-library" icon={<Library size={20} />} onOpen={onOpen} />
      </div>}
      {editing && editor && <AutomationWorkflowEditor key={editor.workflow.id} mode={editor.mode}
        initialWorkflow={editor.workflow} busy={editorBusy} error={editorError}
        onSave={workflow => { void saveEditorWorkflow(workflow) }}
        onRetake={(workflow, id) => { setEditor({ ...editor, workflow }); setRetake(id); setCanvas(workflow); onOpen('automation-recorder') }}
        onCancel={() => { setEditor(null); onOpen(editor.mode === 'create' ? 'automation-create' : 'automation-app') }} />}
      {showLibrary && <>
        <div className="workflow-card-head">
          <strong>{detail ? selectedPackage : groups.length > 0 ? t('全部工作流（{0}）', workflows.length) : t('按应用查看工作流、队列与规则')}</strong>
          <button className="button button-secondary compact-button" type="button" disabled={listStatus === 'loading'}
            onClick={() => { void loadWorkflows(); onPackagesChanged?.() }}><RefreshCw size={16} />{t('刷新工作流')}</button>
        </div>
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
      </>}
      {library && batchSelection.length >= 2 && (
        <div className="maa-batch-bar" data-testid="multi-app-batch-bar">
          <div className="maa-batch-order">
            <strong>{t('跨应用换屏流水线：')}</strong>
            <span>{batchSelection.join(' → ')}</span>
          </div>
          <div className="workflow-inline-grid">
            <label className="field">
              <span>{t('L3 跨应用失败策略')}</span>
              <select value={batchPolicy} onChange={e => setBatchPolicy(e.target.value as MaaMultiAppPolicy)}>
                <option value="isolate_continue">{t('隔离失败应用并继续下一个')}</option>
                <option value="pause_all">{t('暂停整条批跑队列')}</option>
                <option value="stop_all">{t('停止全部')}</option>
              </select>
            </label>
          </div>
          {preflight && preflight.issues.length > 0 && (
            <ul className="maa-log-list" role="alert">
              {preflight.issues.map((issue, idx) => (
                <li key={`${issue.packageName}-${issue.code}-${idx}`}>
                  <span className={`workflow-chip${issue.severity === 'error' ? ' is-danger' : ''}`}>
                    {issue.severity === 'error' ? t('阻断') : t('提示')}
                  </span>{' '}
                  {issue.message}
                </li>
              ))}
            </ul>
          )}
          <div className="workflow-actions-row">
            <button type="button" className="button button-secondary compact-button" onClick={() => { void runBatchPreflight(batchSelection) }}>
              {t('重新预检')}
            </button>
            <button type="button" className="button button-primary compact-button" disabled={runBusy || (preflight !== null && !preflight.ok)} onClick={() => { void startMultiAppBatch() }}>
              <Play size={15} />{t('连续执行已选 {0} 个应用', batchSelection.length)}
            </button>
            <button type="button" className="button button-secondary compact-button" onClick={() => { setBatchSelection([]); setPreflight(null) }}>
              {t('清空勾选')}
            </button>
          </div>
        </div>
      )}
      {library && groups.map(pkg => {
        const items = workflows.filter(item => item.packageName === pkg)
        const maa = maaPackages.find(item => item.packageName === pkg)
        const checked = batchSelection.includes(pkg)
        return (
          <div className="maa-task-row" key={pkg}>
            <input
              type="checkbox"
              checked={checked}
              aria-label={t('勾选批跑应用 {0}', pkg)}
              onChange={event => {
                const next = event.target.checked ? [...batchSelection, pkg] : batchSelection.filter(item => item !== pkg)
                setBatchSelection(next)
                void runBatchPreflight(next)
              }}
            />
            <button className="management-row" type="button" style={{ flex: '1 1 auto', minWidth: 0, border: 0, background: 'transparent' }} onClick={() => { onSelectApp(pkg); onOpen('automation-app') }}>
              <span className="management-icon"><Blocks size={20} /></span>
              <span className="management-copy" style={{ minWidth: 0 }}>
                <strong className="maa-app-pkg" title={pkg}>{pkg}</strong>
                <small>
                  {maa ? `MAA v${maa.version.replace(/^v/i, '')} · ${t('{0} 任务', maa.taskCount ?? 0)}` : t('全部工作流（{0}）', items.length)}
                  {rulePackages.includes(pkg) && ` · ${t('自动化规则')}`}
                </small>
              </span>
              <ChevronRight size={18} />
            </button>
          </div>
        )
      })}
      {library && listStatus === 'ready' && groups.length === 0 && <p className="settings-note" data-testid="workflow-list-empty">{t('暂无已保存的自动化')}</p>}
      {detail && <>
      {selectedMaaPackages.map(pkg => (
        <MaaWorkbench
          key={pkg.id}
          bridge={bridge}
          packageId={pkg.id}
          recoverySessionId={recoverySessionId}
          onRecoverySessionChange={setRecoverySessionId}
          blocked={blocked}
          onDeleted={() => { void loadMaaPackages(); onOpen('automation-library') }}
          onChanged={() => { void loadMaaPackages(); onPackagesChanged?.() }}
        />
      ))}
      {blocked && <p className="settings-note" role="status">{t('运行前请检查总开关、应用暂停状态与白名单。')}</p>}
      {review && <WorkflowReview bridge={bridge} workflowId={review} packageName={selectedPackage} onClose={() => setReview(null)} onChanged={() => { void loadWorkflows() }} />}
      {showUnifiedNative && (
        <NativeWorkflowWorkbench
          key={selectedPackage}
          bridge={bridge}
          packageName={selectedPackage}
          items={visibleWorkflows}
          runState={runState}
          recoverySessionId={recoverySessionId}
          onRecoverySessionChange={setRecoverySessionId}
          blocked={blocked}
          isRunning={isRunning}
          isRecording={isRecording}
          runBusy={runBusy}
          pendingWorkflowId={pendingWorkflowId}
          confirmDeleteId={confirmDeleteId}
          onRunWorkflow={id => { void runWorkflow(id) }}
          onQueueStarted={state => { runGeneration.current++; setRunState(state); setRunError(null) }}
          onOpenEditor={(id, clone) => { void openWorkflowEditor(id, clone) }}
          onOpenReview={id => setReview(id)}
          onToggleEnabled={(item, enabled) => { void toggleWorkflowEnabled(item, enabled) }}
          onRequestDelete={id => setConfirmDeleteId(id)}
          onCancelDelete={() => setConfirmDeleteId(null)}
          onConfirmDelete={id => { void deleteWorkflow(id) }}
          onPause={() => { void controlRun('pause') }}
          onResume={() => { void controlRun('resume') }}
          onStop={() => { void controlRun('stop') }}
          onSkip={() => { void controlRun('skip') }}
        />
      )}
      {selectedMaaPackages.length > 0 && visibleWorkflows.length > 0 && (
        <details className="maa-log-group" data-testid="legacy-native-workflows">
          <summary>{t('自建工作流（{0}）', visibleWorkflows.length)}</summary>
          <div className="workflow-panel" style={{ marginTop: 10 }}>
            {visibleWorkflows.some(item => item.harnessCallable && (item.hasAiRecovery ?? (item.aiRecoveryMode && item.aiRecoveryMode !== 'off'))) &&
              <RecoverySession bridge={bridge} value={recoverySessionId} onChange={setRecoverySessionId} />}
            {listStatus === 'ready' && <WorkflowQueue key={selectedPackage} recoverySessionId={recoverySessionId} bridge={bridge} items={visibleWorkflows}
              disabled={isRunning || isRecording || runBusy} blocked={blocked} onRun={state => { runGeneration.current++; setRunState(state); setRunError(null) }} />}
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
                      {item.revision && <span className="workflow-chip">{t('版本 {0}', item.revision)}</span>}
                      {item.isWatchdog && <span className="workflow-chip">{t('弹窗守护')}</span>}
                      {item.isHoming && <span className="workflow-chip">{t('公共归位流')}</span>}
                      {item.harnessCallable && <span className="workflow-chip">{t('允许 Harness 调用')}</span>}
                      <span className="workflow-chip">{item.surface === 'virtual_screen' ? t('副屏执行') : t('主屏执行')}</span>
                      <span className="workflow-chip">{t('共 {0} 步', item.stepCount)}</span>
                      <span className={`workflow-chip${item.ocrStepCount > 0 ? ' is-accent' : ''}`}>{t('OCR 步骤 {0}', item.ocrStepCount)}</span>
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
                        disabled={blocked || !item.enabled || isRecording || isRunning || runBusy || busyItem}
                        onClick={() => { void runWorkflow(item.id) }}
                      >
                        <Play size={15} />{t('执行工作流')}
                      </button>
                      <button
                        className="button button-secondary compact-button"
                        type="button"
                        aria-label={t('编排工作流 {0}', item.name)}
                        disabled={busyItem}
                        onClick={() => { void openWorkflowEditor(item.id, false) }}
                      >
                        {busyItem ? <Loader2 className="spin" size={15} /> : <Pencil size={15} />}
                        {t('编排步骤')}
                      </button>
                      <button
                        className="button button-secondary compact-button"
                        type="button"
                        aria-label={t('复制工作流 {0}', item.name)}
                        disabled={busyItem}
                        onClick={() => { void openWorkflowEditor(item.id, true) }}
                      >
                        <Copy size={15} />{t('复制工作流')}
                      </button>
                      <button type="button" className="button button-secondary compact-button" disabled={busyItem}
                        onClick={() => setReview(item.id)}><History size={15} />{t('版本与 AI 补丁')}</button>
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
          </div>
        </details>
      )}
      {selectedMaaPackages.length === 0 && visibleWorkflows.length === 0 && listStatus === 'ready' && (
        <div className="maa-panel">
          <strong>{t('未配置工作流')}</strong>
          <div className="workflow-actions-row">
            <button type="button" className="button button-secondary compact-button" onClick={() => onOpen('automation-create')}>
              {t('前往创建工作流')}
            </button>
          </div>
        </div>
      )}
      </>}
    </div>
  )
}
