import { useState } from 'react'
import type { SettingsPage } from '../settingsDirectory'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachAppTest, bridge } from '../__tests__/appTestHarness'
import type { AutomationWorkflow, RuntimeBridge } from '../platform/types'
import { AutomationWorkflowPanel } from './AutomationWorkflowPanel'

const RECORDED_WORKFLOW: AutomationWorkflow = {
  schema: 1,
  id: 'wf-recorded-1',
  name: '副屏签到流程',
  description: '在副屏录制的操作流',
  packageName: 'com.example.shop',
  componentName: null,
  enabled: true,
  surface: 'virtual_screen',
  autoLoadOnStart: true,
  screenWidth: 1080,
  screenHeight: 2400,
  createdAtMs: 1_700_000_000_000,
  updatedAtMs: 1_700_000_000_500,
  lastRunStatus: null,
  lastRunAtMs: null,
  steps: [
    {
      id: 'step-a',
      title: '点击「我的」',
      description: '文字识别 · 录制坐标（900, 2200）',
      enabled: true,
      action: 'tap',
      locateMode: 'ocr_first',
      ocrTarget: {
        text: '我的',
        matchMode: 'exact',
        occurrence: 0,
        preferNearest: true,
        regionHint: [0.75, 0.88, 0.92, 0.96],
        offsetXRatio: 0,
        offsetYRatio: 0,
        contextAnchors: ['首页'],
      },
      selector: null,
      coordinates: {
        x: 900, y: 2200, endX: null, endY: null,
        normX: 0.83, normY: 0.91, normEndX: null, normEndY: null,
        direction: null, durationMs: null,
      },
      textInput: null,
      submitInput: false,
      waitBeforeMs: 300,
      timeoutMs: 8000,
      settleAfterMs: 500,
      retries: 1,
      optional: false,
      onFailure: 'stop',
      expectOcrText: null,
      expectOcrMatchMode: 'contains',
      recordedMeta: { capturedAtMs: 1_700_000_000_100, ocrSnippet: '我的', recognizedBy: 'ocr' },
    },
    {
      id: 'step-b',
      title: '点击「立即签到」',
      description: '文字识别 · 录制坐标（540, 820）',
      enabled: true,
      action: 'tap',
      locateMode: 'ocr_first',
      ocrTarget: {
        text: '立即签到',
        matchMode: 'exact',
        occurrence: 0,
        preferNearest: true,
        regionHint: [0.35, 0.30, 0.65, 0.38],
        offsetXRatio: 0,
        offsetYRatio: 0,
        contextAnchors: ['每日任务'],
      },
      selector: null,
      coordinates: {
        x: 540, y: 820, endX: null, endY: null,
        normX: 0.5, normY: 0.34, normEndX: null, normEndY: null,
        direction: null, durationMs: null,
      },
      textInput: null,
      submitInput: false,
      waitBeforeMs: 450,
      timeoutMs: 8000,
      settleAfterMs: 500,
      retries: 1,
      optional: false,
      onFailure: 'stop',
      expectOcrText: '签到成功',
      expectOcrMatchMode: 'contains',
      recordedMeta: { capturedAtMs: 1_700_000_000_200, ocrSnippet: '立即签到', recognizedBy: 'ocr' },
    },
  ],
}

function Panel({ start, active = true }: { start: SettingsPage; active?: boolean }) {
  const [page, setPage] = useState(start)
  const [pkg, setPkg] = useState(RECORDED_WORKFLOW.packageName)
  return <AutomationWorkflowPanel bridge={bridge as unknown as RuntimeBridge} candidatePackages={[pkg]}
    page={page} onOpen={setPage} onSelectApp={setPkg} rulePackages={[]} running paused={false}
    activeVirtualScreenPackage={active ? pkg : null} selectedPackage={pkg} whitelistEnabled allowedPackages={[pkg]} />
}

describe('AutomationWorkflowPanel', () => {
  beforeEach(beforeEachAppTest)
  afterEach(() => vi.restoreAllMocks())

  it('无现有副屏时新建画布优先横屏，选择竖屏仅对这次录制生效', async () => {
    bridge.startVirtualScreenRecording.mockRejectedValueOnce(new Error('测试结束'))
    render(<Panel start="automation-create" active={false} />)
    const size = await screen.findByLabelText('工作流副屏画布')
    expect(screen.queryByTestId('maa-import-card')).toBeNull()
    expect(size).toHaveDisplayValue('横屏 · 1280 × 720')
    fireEvent.change(size, { target: { value: '1' } })
    fireEvent.click(screen.getByText('从副屏录制操作步骤'))
    fireEvent.click(screen.getByTestId('workflow-start-recording'))
    await waitFor(() => expect(bridge.startVirtualScreenRecording).toHaveBeenCalledWith(expect.objectContaining({ screenWidth: 726, screenHeight: 1600 })))
  })

  it('人工接手明确显示授权步数，队列可以跳过当前项', async () => {
    const paused = { active: true, workflowId: 'read', status: 'paused', steps: [], currentStepIndex: 0,
      queueActive: true, queueTotal: 3, queueCurrentIndex: 1, waitingAi: true, waitingAiStepId: 'home', aiStepsRemaining: 2 }
    bridge.getAutomationWorkflowRunState.mockResolvedValue(paused)
    bridge.resumeAutomationWorkflow.mockResolvedValue({ ...paused, status: 'waiting_ai' })
    render(<Panel start="automation-params" />)
    const resume = await screen.findByRole('button', { name: '确认 AI 接手' })
    expect(screen.getByTestId('workflow-run-card')).toHaveTextContent('剩余授权步数：2')
    fireEvent.click(resume)
    await waitFor(() => expect(bridge.resumeAutomationWorkflow).toHaveBeenCalledOnce())
    fireEvent.click(await screen.findByRole('button', { name: '跳过当前工作流' }))
    await waitFor(() => expect(bridge.skipAutomationQueueCurrent).toHaveBeenCalledOnce())
  })

  it('支持从副屏录制、停止后自动打开编排、自由修改步骤描述与顺序并保存', async () => {
    bridge.startVirtualScreenRecording.mockResolvedValueOnce({
      active: true,
      recordingId: 'wf-recorded-1',
      sessionId: 'vs-1',
      packageName: 'com.example.shop',
      componentName: null,
      workflowName: '副屏签到流程',
      startedAtMs: 1_700_000_000_000,
      stepCount: 2,
      pendingOcrCount: 0,
      ocrAvailable: true,
      ocrEngine: 'mlkit_chinese',
      lastStepSummary: '点击「立即签到」',
      lastFinishedWorkflowId: null,
      steps: RECORDED_WORKFLOW.steps,
    })
    bridge.stopVirtualScreenRecording.mockResolvedValueOnce({
      active: false,
      recordingId: null,
      sessionId: null,
      packageName: null,
      componentName: null,
      workflowName: null,
      startedAtMs: null,
      stepCount: 0,
      pendingOcrCount: 0,
      ocrAvailable: true,
      ocrEngine: 'mlkit_chinese',
      lastStepSummary: null,
      lastFinishedWorkflowId: RECORDED_WORKFLOW.id,
      steps: [],
      workflow: RECORDED_WORKFLOW,
      saved: true,
    })
    bridge.saveAutomationWorkflow.mockImplementationOnce(({ workflow }: { workflow: AutomationWorkflow }) =>
      Promise.resolve({ workflow }))

    render(<Panel start="automation-create" />)

    fireEvent.change(await screen.findByLabelText('录制工作流名称'), { target: { value: '副屏签到流程' } })
    fireEvent.click(screen.getByText('从副屏录制操作步骤'))
    fireEvent.click(screen.getByTestId('workflow-start-recording'))

    await waitFor(() => expect(bridge.startVirtualScreenRecording).toHaveBeenCalledWith({
      packageName: 'com.example.shop',
      workflowName: '副屏签到流程',
      startVirtualScreenIfNeeded: true,
      showOverlay: true,
      openPreview: true,
    }))
    expect(await screen.findByTestId('workflow-recording-steps')).toHaveTextContent('OCR: 立即签到')

    fireEvent.click(screen.getByTestId('workflow-stop-recording'))
    expect(await screen.findByTestId('automation-workflow-editor')).toBeInTheDocument()

    // 自由编辑整体描述、步骤 1 描述与 OCR 目标文字，并调换步骤顺序
    fireEvent.change(screen.getByLabelText('工作流整体描述'), { target: { value: '自动打开商城副屏并完成每日签到' } })
    fireEvent.change(screen.getByLabelText('步骤 1 详细描述'), { target: { value: '进入个人中心入口\n准备点击签到按钮' } })
    fireEvent.change(screen.getByLabelText('步骤 1 OCR 识别文字'), { target: { value: '个人中心' } })
    fireEvent.click(screen.getByRole('button', { name: '下移步骤 1' }))

    fireEvent.click(screen.getByTestId('workflow-editor-save'))
    await waitFor(() => expect(bridge.saveAutomationWorkflow).toHaveBeenCalledTimes(1))
    const savedCall = bridge.saveAutomationWorkflow.mock.calls[0][0] as { mode: string; workflow: AutomationWorkflow }
    expect(savedCall.mode).toBe('update')
    expect(savedCall.workflow.description).toBe('自动打开商城副屏并完成每日签到')
    // 下移后原步骤 2 成为第 1 步，原步骤 1 成为第 2 步且换行已清洗为单空格
    expect(savedCall.workflow.steps[0].id).toBe('step-b')
    expect(savedCall.workflow.steps[1].id).toBe('step-a')
    expect(savedCall.workflow.steps[1].description).toBe('进入个人中心入口 准备点击签到按钮')
    expect(savedCall.workflow.steps[1].ocrTarget?.text).toBe('个人中心')
  })

  it('执行已保存工作流时自动加载并展示每一步 OCR 识别命中详情与暂停/继续/停止控制', async () => {
    bridge.listAutomationWorkflows.mockResolvedValue({
      workflows: [{
        id: RECORDED_WORKFLOW.id,
        name: RECORDED_WORKFLOW.name,
        description: RECORDED_WORKFLOW.description,
        packageName: RECORDED_WORKFLOW.packageName,
        componentName: null,
        enabled: true,
        surface: 'virtual_screen',
        autoLoadOnStart: true,
        stepCount: 2,
        ocrStepCount: 2,
        createdAtMs: 1_700_000_000_000,
        updatedAtMs: 1_700_000_000_500,
        lastRunStatus: null,
        lastRunAtMs: null,
      }],
      corruptCount: 0,
    })
    bridge.runAutomationWorkflow.mockResolvedValueOnce({
      active: true,
      workflowId: RECORDED_WORKFLOW.id,
      status: 'running',
      startedAtMs: 1_700_000_010_000,
      finishedAtMs: null,
      startFromStepIndex: 0,
      currentStepIndex: 1,
      lastErrorCode: null,
      lastErrorMessage: null,
      steps: [
        {
          stepIndex: 0,
          stepId: 'step-a',
          status: 'completed',
          matchedBy: 'ocr',
          matchedText: '我的',
          resolvedX: 900,
          resolvedY: 2200,
          errorCode: null,
        },
        {
          stepIndex: 1,
          stepId: 'step-b',
          status: 'running',
          matchedBy: null,
          matchedText: null,
          resolvedX: null,
          resolvedY: null,
          errorCode: null,
        },
      ],
    })
    bridge.pauseAutomationWorkflow.mockResolvedValueOnce({
      active: true,
      workflowId: RECORDED_WORKFLOW.id,
      status: 'paused',
      startedAtMs: 1_700_000_010_000,
      finishedAtMs: null,
      startFromStepIndex: 0,
      currentStepIndex: 1,
      lastErrorCode: null,
      lastErrorMessage: null,
      steps: [],
    })
    bridge.stopAutomationWorkflow.mockResolvedValueOnce({
      active: false,
      workflowId: RECORDED_WORKFLOW.id,
      status: 'cancelled',
      startedAtMs: 1_700_000_010_000,
      finishedAtMs: 1_700_000_012_000,
      startFromStepIndex: 0,
      currentStepIndex: 1,
      lastErrorCode: null,
      lastErrorMessage: null,
      steps: [],
    })

    render(<Panel start="automation-app" />)

    const item = await screen.findByTestId(`workflow-item-${RECORDED_WORKFLOW.id}`)
    expect(item).toHaveTextContent('副屏签到流程')
    expect(item).toHaveTextContent('OCR 步骤 2')

    fireEvent.click(within(item).getByTestId(`workflow-run-${RECORDED_WORKFLOW.id}`))
    await waitFor(() => expect(bridge.runAutomationWorkflow).toHaveBeenCalledWith({
      workflowId: RECORDED_WORKFLOW.id,
      showOverlay: true,
    }))

    const trace = await screen.findByTestId('workflow-run-trace')
    expect(trace).toHaveTextContent('OCR 识别')
    expect(trace).toHaveTextContent('命中：我的')
    expect(trace).toHaveTextContent('(900, 2200)')

    fireEvent.click(screen.getByTestId('workflow-run-pause'))
    await waitFor(() => expect(bridge.pauseAutomationWorkflow).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('workflow-run-resume')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('workflow-run-stop'))
    await waitFor(() => expect(bridge.stopAutomationWorkflow).toHaveBeenCalledTimes(1))
  })

  it('原生工作流应用默认以竖屏统一工作台展示，支持切换横竖屏并保存每应用默认画布', async () => {
    bridge.listAutomationWorkflows.mockResolvedValue({
      workflows: [{
        id: RECORDED_WORKFLOW.id,
        name: '中国移动签到',
        description: '竖屏应用签到',
        packageName: RECORDED_WORKFLOW.packageName,
        componentName: null,
        enabled: true,
        surface: 'virtual_screen',
        autoLoadOnStart: true,
        stepCount: 2,
        ocrStepCount: 2,
        createdAtMs: 1_700_000_000_000,
        updatedAtMs: 1_700_000_000_500,
        lastRunStatus: null,
        lastRunAtMs: null,
      }],
      corruptCount: 0,
    })

    render(<Panel start="automation-app" />)
    const workbench = await screen.findByTestId('native-workflow-workbench')
    expect(workbench).toHaveTextContent('720×1280')
    expect(workbench).toHaveTextContent('默认竖屏')

    fireEvent.click(screen.getByRole('button', { name: '竖屏' }))
    expect(workbench).toHaveTextContent('1280×720')

    fireEvent.click(screen.getByRole('tab', { name: '兜底与 AI' }))
    expect(screen.getByLabelText('应用默认副屏尺寸')).toHaveValue('1280x720')
    fireEvent.click(screen.getByRole('button', { name: '保存配置' }))

    await waitFor(() => expect(bridge.saveAutomationAppQueue).toHaveBeenCalledOnce())
    const savedQueue = bridge.saveAutomationAppQueue.mock.calls[0][0] as {
      config: { packageName: string; preferredWidth?: number; preferredHeight?: number }
    }
    expect(savedQueue.config).toMatchObject({
      packageName: RECORDED_WORKFLOW.packageName,
      preferredWidth: 1280,
      preferredHeight: 720,
    })
  })

  it('同时存在 MAA 配置包与历史自建工作流时主界面展示 MAA 工作台并折叠自建工作流', async () => {
    const pkgId = '0123456789abcdef0123456789abcdef'
    bridge.listMaaPackages.mockResolvedValue({
      packages: [{
        id: pkgId,
        title: 'MR3A 测试包',
        version: '1.6.4',
        description: '',
        packageName: RECORDED_WORKFLOW.packageName,
        taskCount: 1,
        builtinNodeCount: 1,
        externalNodeCount: 0,
        state: {
          packageName: RECORDED_WORKFLOW.packageName,
          order: ['每日签到'],
          selected: ['每日签到'],
          values: {},
          group: '',
          preset: '',
          width: 1280,
          height: 720,
          scaleMode: 'fit',
          fallback: {
            retries: 1,
            watchdogEnabled: true,
            external: 'skip',
            failure: 'ai',
            homingOnSkip: true,
            restartOnce: true,
            multiAppPolicy: 'isolate_continue',
            aiMaxSteps: 3,
            harnessCallable: true,
          },
        },
      }],
    })
    bridge.getMaaPackageDetail.mockResolvedValue({
      id: pkgId,
      title: 'MR3A 测试包',
      version: '1.6.4',
      description: '',
      packageName: RECORDED_WORKFLOW.packageName,
      builtinNodeCount: 1,
      externalNodeCount: 0,
      state: {
        packageName: RECORDED_WORKFLOW.packageName,
        order: ['每日签到'],
        selected: ['每日签到'],
        values: {},
        group: '',
        preset: '',
        width: 1280,
        height: 720,
        scaleMode: 'fit',
        fallback: {
          retries: 1,
          watchdogEnabled: true,
          external: 'skip',
          failure: 'ai',
          homingOnSkip: true,
          restartOnce: true,
          multiAppPolicy: 'isolate_continue',
          aiMaxSteps: 3,
          harnessCallable: true,
        },
      },
      tasks: [{ name: '每日签到', entry: 'A' }],
      groups: [],
      presets: [],
      options: {},
      active: [],
      task: '每日签到',
      inferred: RECORDED_WORKFLOW.packageName,
      graph: [],
    })
    bridge.listSessions.mockResolvedValue({ status: 'ready', sessions: [{ id: 'main', title: '主会话' }] })
    bridge.listAutomationWorkflows.mockResolvedValue({
      workflows: [{
        id: RECORDED_WORKFLOW.id,
        name: '旧自建流程',
        description: '',
        packageName: RECORDED_WORKFLOW.packageName,
        componentName: null,
        enabled: true,
        surface: 'virtual_screen',
        autoLoadOnStart: true,
        stepCount: 1,
        ocrStepCount: 0,
        createdAtMs: 1_700_000_000_000,
        updatedAtMs: 1_700_000_000_500,
        lastRunStatus: null,
        lastRunAtMs: null,
      }],
      corruptCount: 0,
    })

    render(<Panel start="automation-app" />)
    expect(await screen.findByTestId('maa-workbench')).toBeInTheDocument()
    const legacy = await screen.findByTestId('legacy-native-workflows')
    expect(legacy).not.toHaveAttribute('open')
    expect(legacy).toHaveTextContent('自建工作流（1）')
    fireEvent.click(screen.getByRole('tab', { name: '兜底' }))
    expect(await screen.findByLabelText(/接收会话/)).toBeInTheDocument()
  })
})
