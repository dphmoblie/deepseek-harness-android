import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachAppTest, bridge } from '../__tests__/appTestHarness'
import type { RuntimeBridge } from '../platform/types'
import { createBlankWorkflow, createBlankWorkflowStep, type AutomationWorkflow } from '../platform/workflows'
import { AutomationWorkflowEditor } from './AutomationWorkflowEditor'
import { WorkflowAssistant } from './WorkflowAssistant'
import { WorkflowCanvas } from './WorkflowCanvas'
import { WorkflowQueue, WorkflowReview } from './WorkflowLibrary'
import { adjustRect, defaultOcrTarget } from './workflowDraft'

const runtime = bridge as unknown as RuntimeBridge
const packageName = 'com.example.app'
const frame = { packageName, sessionId: 'screen-1', width: 400, height: 800, timestampMs: 20, imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=' }
const templateName = 'tpl_123456abcdef.png'
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

function Canvas({ finish }: { finish: (workflow: AutomationWorkflow) => void }) {
  const [draft, set] = useState<AutomationWorkflow>(() => ({ ...createBlankWorkflow(packageName), steps: [] }))
  return <WorkflowCanvas bridge={runtime} draft={draft} disabled={false} retake={null} onChange={set} onFinish={finish} onAssistant={vi.fn()} />
}

function edit(workflow: AutomationWorkflow) {
  const save = vi.fn<(workflow: AutomationWorkflow) => void>()
  const { container } = render(<form><AutomationWorkflowEditor mode="create" initialWorkflow={workflow} busy={false}
    error={null} onSave={save} onCancel={vi.fn()} onRetake={vi.fn()} /></form>)
  expect(container.querySelectorAll('form')).toHaveLength(1)
  return save
}

describe('工作流创作与审核', () => {
  beforeEach(beforeEachAppTest)
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('移动时保持尺寸，拖角固定对角，不翻转或越出原帧', () => {
    expect(adjustRect([2, 4, 20, 40], 'move', -50, 90, 80, 100)).toEqual([0, 64, 18, 100])
    expect(adjustRect([2, 4, 20, 40], 'ne', -60, 60, 80, 100)).toEqual([2, 39, 3, 40])
    expect(adjustRect([2, 4, 20, 40], 'sw', 4, 2, 80, 100)).toEqual([6, 4, 20, 42])
  })

  it('选择横屏后保留框选限制和多候选，旧录制不自动启用严格区域', () => {
    const flow = createBlankWorkflow(packageName)
    flow.steps[0].ocrTarget = { ...defaultOcrTarget('目录'), regionHint: [0, 0, 0.4, 0.6] }
    const save = edit(flow)
    const strict = screen.getByLabelText('仅在框选区域识别，未命中不回退点击')
    expect(strict).not.toBeChecked()
    fireEvent.click(strict)
    change('工作流副屏画布', '0')
    change('其他候选文字（每行一个，任一命中）', '列表\n首页\n')
    click('保存工作流')
    expect(save.mock.calls[0][0]).toMatchObject({ screenWidth: 1280, screenHeight: 720,
      steps: [{ ocrTarget: { strictRegion: true, text: '目录', alternatives: ['列表', '首页'] } }] })
  })

  it('画布把本次尺寸和严格区域一起送给单步，不从副屏设置猜测方向', async () => {
    const wide = { ...frame, width: 1280, height: 720 }
    bridge.captureVirtualScreenStaticFrame.mockResolvedValue(wide)
    bridge.stepVirtualScreenCanvasAction.mockResolvedValue({ performed: true })
    const draft = { ...createBlankWorkflow(packageName), screenWidth: 1280, screenHeight: 720, steps: [] }
    render(<WorkflowCanvas bridge={runtime} draft={draft} disabled={false} retake={null} onChange={vi.fn()} onFinish={vi.fn()} onAssistant={vi.fn()} />)
    await screen.findByTestId('workflow-frame')
    expect(bridge.captureVirtualScreenStaticFrame).toHaveBeenCalledWith({ packageName, startIfNeeded: true, screenWidth: 1280, screenHeight: 720 })
    change('定位方式', 'ocr_only')
    change('OCR 识别文字', '目录')
    change('其他候选文字（每行一个，任一命中）', '首页\n列表')
    click('记录并执行此步')
    await waitFor(() => expect(bridge.stepVirtualScreenCanvasAction).toHaveBeenCalledOnce())
    expect(bridge.stepVirtualScreenCanvasAction.mock.calls[0][0]).toMatchObject({ screenWidth: 1280, screenHeight: 720,
      step: { ocrTarget: { strictRegion: true, alternatives: ['首页', '列表'], regionHint: [0.2, 316 / 720, 0.8, 404 / 720] } } })
  })

  it('图文复核缺少文字时不裁图或执行，补全后将同一区域与识别条件传给单步', async () => {
    bridge.captureVirtualScreenStaticFrame.mockResolvedValue(frame)
    bridge.cropVirtualScreenTemplate.mockResolvedValue({ templateName, greenMask: false, verified: true, previewDataUrl: frame.imageDataUrl })
    bridge.stepVirtualScreenCanvasAction.mockResolvedValue({ performed: true })
    render(<Canvas finish={vi.fn()} />)
    await screen.findByTestId('workflow-frame')
    change('定位方式', 'template_and_ocr')
    click('记录并执行此步')
    await screen.findByText('请填写 OCR 识别文字')
    expect(bridge.cropVirtualScreenTemplate).not.toHaveBeenCalled()
    expect(bridge.stepVirtualScreenCanvasAction).not.toHaveBeenCalled()
    change('OCR 识别文字', '0')
    change('OCR 匹配方式', 'exact')
    click('记录并执行此步')
    await waitFor(() => expect(bridge.stepVirtualScreenCanvasAction).toHaveBeenCalledOnce())
    expect(bridge.stepVirtualScreenCanvasAction.mock.calls[0][0]).toMatchObject({ screenWidth: 400, screenHeight: 800,
      step: { locateMode: 'template_and_ocr', templateTarget: { templates: [templateName] },
        ocrTarget: { strictRegion: true, text: '0', matchMode: 'exact', regionHint: [0.2, 0.44, 0.8, 0.56] } } })
  })

  it('数字允许暂时清空和逐位输入，提交时拦截越界，重填文字不丢锚点', () => {
    const flow = createBlankWorkflow(packageName)
    flow.steps[0].ocrTarget = { ...defaultOcrTarget('入口'), contextAnchors: ['首页'] }
    flow.steps.push({ ...createBlankWorkflowStep(1), action: 'stop_task', id: 'finish' })
    const save = edit(flow)
    const timeout = '等待目标超时（毫秒）'
    change(timeout, '')
    fireEvent.blur(screen.getByLabelText(timeout))
    click('保存工作流')
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByLabelText(timeout)).toHaveValue('')
    for (const v of ['2', '20', '200', '2000']) {
      change(timeout, v)
      expect(screen.getByLabelText(timeout)).toHaveValue(v)
    }
    fireEvent.blur(screen.getByLabelText(timeout))
    change('步骤 1 OCR 识别文字', '')
    change('步骤 1 OCR 识别文字', '新入口')
    change('添加候选分支', 'finish')
    fireEvent.click(screen.getByLabelText('执行后回跳'))
    change('节点超时接手', 'manual')
    change('节点 AI 最多操作步数', '2')
    click('保存工作流')
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][0].steps[0]).toMatchObject({ timeoutMs: 2000, ocrTarget: { text: '新入口', contextAnchors: ['首页'] },
      aiRecoveryMode: 'manual', aiMaxSteps: 2, nextSteps: [{ stepId: 'finish', jumpBack: true }] })
  })

  it('滑动改方向时同时废弃像素终点和相对终点', () => {
    const flow = createBlankWorkflow(packageName)
    Object.assign(flow.steps[0], { action: 'swipe', coordinates: { x: 2, y: 1, endX: 50, endY: 3,
      normX: 0.1, normY: 0.2, normEndX: 0.7, normEndY: 0.3, durationMs: 500, direction: null } })
    const save = edit(flow)
    change('步骤 1 滑动方向', 'down')
    click('保存工作流')
    expect(save.mock.calls[0][0].steps[0].coordinates).toMatchObject({ direction: 'down', endX: null, endY: null, normEndX: null, normEndY: null })
  })

  it('缺少识别目标时不能保存空点击，切到固定坐标时使用显示的中心点', () => {
    const save = edit(createBlankWorkflow(packageName))
    click('保存工作流')
    expect(save).not.toHaveBeenCalled()
    change('步骤 1 定位方式', 'coordinate')
    click('保存工作流')
    expect(save.mock.calls[0][0].steps[0].coordinates).toMatchObject({ normX: 0.5, normY: 0.5 })
  })

  it('动作成功后即保留步骤，下一帧失败不重复执行；草稿不携带画面', async () => {
    vi.stubGlobal('PointerEvent', MouseEvent)
    bridge.captureVirtualScreenStaticFrame.mockResolvedValueOnce(frame).mockRejectedValueOnce(new Error('下一帧失败'))
    bridge.cropVirtualScreenTemplate.mockResolvedValue({ templateName, greenMask: true, verified: true, previewDataUrl: frame.imageDataUrl })
    bridge.stepVirtualScreenCanvasAction.mockResolvedValue({ performed: true })
    const finish = vi.fn<(workflow: AutomationWorkflow) => void>()
    const { container } = render(<Canvas finish={finish} />)
    await screen.findByTestId('workflow-frame')
    click('→')
    const mask = container.querySelector<SVGSVGElement>('.workflow-mask')!
    vi.spyOn(mask, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 200))
    fireEvent.pointerDown(mask, { clientX: 50, clientY: 70, buttons: 1 })
    expect(mask.querySelector('rect')).toHaveAttribute('fill', '#00FF00')
    click('记录并执行此步')
    await screen.findByText('下一帧失败')
    expect(bridge.cropVirtualScreenTemplate.mock.calls[0][0]).toMatchObject({ cropRect: [81, 352, 321, 448], verifyMatch: true })
    expect((bridge.cropVirtualScreenTemplate.mock.calls[0][0] as Parameters<RuntimeBridge['cropVirtualScreenTemplate']>[0]).greenMaskRects).toHaveLength(1)
    expect(bridge.stepVirtualScreenCanvasAction).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'screen-1', captureNextFrame: false }))
    expect(screen.queryByText('记录并执行此步')).toBeNull()
    click('完成录制并编排')
    expect(bridge.stepVirtualScreenCanvasAction).toHaveBeenCalledOnce()
    const draft = finish.mock.calls[0][0]
    expect(draft.steps).toHaveLength(1)
    expect(draft.steps[0].templateTarget).toMatchObject({ templates: [templateName], greenMask: true })
    expect(JSON.stringify(draft)).not.toContain('data:image')
  })

  it('穿透手势只操作当前副屏，不生成节点或裁剪模板', async () => {
    vi.stubGlobal('PointerEvent', MouseEvent)
    bridge.captureVirtualScreenStaticFrame.mockResolvedValue(frame)
    bridge.stepVirtualScreenCanvasAction.mockResolvedValue({ performed: true })
    render(<Canvas finish={vi.fn()} />)
    const image = await screen.findByTestId('workflow-frame')
    vi.spyOn(screen.getByAltText('副屏静态帧'), 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 400))
    click('穿透操作副屏（不记录）')
    fireEvent.pointerDown(image, { clientX: 40, clientY: 120, button: 0 })
    fireEvent.pointerUp(image, { clientX: 40, clientY: 120, button: 0 })
    await waitFor(() => expect(bridge.captureVirtualScreenStaticFrame).toHaveBeenCalledTimes(2))
    expect((bridge.stepVirtualScreenCanvasAction.mock.calls[0][0] as Parameters<RuntimeBridge['stepVirtualScreenCanvasAction']>[0]).step).toMatchObject({ action: 'tap', coordinates: { normX: 0.2, normY: 0.3 } })
    expect(bridge.cropVirtualScreenTemplate).not.toHaveBeenCalled()
    expect(screen.getByText('已录 0 步')).toBeVisible()
    expect(screen.getByText('完成录制并编排')).toBeDisabled()
  })

  it('队列只保存当前应用，执行遵守勾选顺序、归位设置与禁用状态', async () => {
    const items = ['入口', '下一项', '返回首页'].map((name, i) => ({ ...createBlankWorkflow(packageName), id: `flow-${i}`, name,
      stepCount: 1, ocrStepCount: 0, isHoming: i === 2 }))
    const onRun = vi.fn()
    const show = (blocked: boolean) => <WorkflowQueue bridge={runtime} items={items} disabled={false} blocked={blocked} onRun={onRun} />
    const { rerender } = render(show(true))
    fireEvent.click(await screen.findByLabelText('入口'))
    fireEvent.click(screen.getByLabelText('下一项'))
    click('上移 下一项')
    change('公共归位流', 'flow-2')
    change('失败策略', 'pause_queue')
    expect(screen.getByText('保存并执行队列')).toBeDisabled()
    rerender(show(false))
    click('保存并执行队列')
    await waitFor(() => expect(onRun).toHaveBeenCalledOnce())
    expect(bridge.saveAutomationAppQueue).toHaveBeenCalledWith({ config: { packageName, orderedWorkflowIds: ['flow-1', 'flow-0', 'flow-2'],
      selectedWorkflowIds: ['flow-1', 'flow-0'], homingWorkflowId: 'flow-2', onFailure: 'pause_queue', harnessCallable: false } })
    expect(bridge.runAutomationAppQueue).toHaveBeenCalledWith({ packageName, showOverlay: true })
  })

  it.each(['合入补丁', '丢弃补丁', '回退到 r1', '仅撤回补丁 r2'])('%s 必须二次确认才写入', async label => {
    const workflow = createBlankWorkflow(packageName)
    workflow.revision = 'r2'
    workflow.pendingPatches = [{ patchId: 'candidate', stepId: workflow.steps[0].id, summary: '更新入口', createdAtMs: 1, candidateOcrText: '首页' }]
    bridge.getAutomationWorkflow.mockResolvedValue({ workflow })
    bridge.listAutomationWorkflowRevisions.mockResolvedValue({ revisions: ['r1', 'r2'].map((revision, i) => ({ revision, createdAtMs: i,
      author: i ? 'ai_patch' : 'user', summary: '已保存', changedStepIds: [] })) })
    const changed = vi.fn()
    const write = label.startsWith('回退') ? bridge.rollbackAutomationWorkflowRevision : label.startsWith('仅撤回')
      ? bridge.revertAutomationWorkflowPatch : bridge.resolveAutomationWorkflowPatch
    write.mockResolvedValue({ workflow })
    render(<WorkflowReview bridge={runtime} workflowId={workflow.id} packageName={packageName} onClose={vi.fn()} onChanged={changed} />)
    fireEvent.click(await screen.findByRole('button', { name: label }))
    expect(write).not.toHaveBeenCalled()
    click('取消'); click(label); click('确认')
    await waitFor(() => expect(changed).toHaveBeenCalledOnce())
    expect(write).toHaveBeenCalledOnce()
    if (label === '合入补丁' || label === '丢弃补丁') expect(write.mock.calls[0][0]).toMatchObject({ action: label === '合入补丁' ? 'merge' : 'discard' })
  })

  it.each([true, false])('代录只委托所选主会话，取回或撤销都不直接写成品：取回=%s', async take => {
    const draft = createBlankWorkflow(packageName)
    const finish = vi.fn<(workflow: AutomationWorkflow) => void>()
    const state = { id: 'draft-1', status: 'accepted', steps: [{ ...createBlankWorkflowStep(1), action: 'wait' }] }
    bridge.listSessions.mockResolvedValue({ status: 'ready', sessions: [{ id: 'main', title: '主会话' }, { id: 'sub', title: '子会话', depth: 1 }] })
    bridge.captureVirtualScreenStaticFrame.mockResolvedValue(frame)
    bridge.automationWorkflowDraft.mockResolvedValue(state)
    const { unmount } = render(<WorkflowAssistant bridge={runtime} draft={draft} onFinish={finish} onCancel={vi.fn()} />)
    await screen.findByText('主会话')
    expect(screen.queryByText('子会话')).toBeNull()
    change('接收会话', 'main'); change('录制目标', '返回首页')
    click('确认委托代录')
    await screen.findByText('已发送到所选会话')
    expect(bridge.automationWorkflowDraft).toHaveBeenCalledWith({ op: 'start', sessionId: 'main', screenId: 'screen-1', packageName, goal: '返回首页', limit: 59 })
    if (take) {
      click('取回草稿并编排')
      await waitFor(() => expect(finish).toHaveBeenCalledOnce())
      expect(finish.mock.calls[0][0].steps).toHaveLength(2)
    }
    unmount()
    expect(bridge.automationWorkflowDraft).toHaveBeenLastCalledWith({ op: take ? 'finish' : 'cancel', id: state.id })
    expect(bridge.saveAutomationWorkflow).not.toHaveBeenCalled()
  })
})
