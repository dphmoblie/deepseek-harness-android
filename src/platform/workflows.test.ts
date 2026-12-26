import { describe, expect, it } from 'vitest'
import { createBrowserBridge } from './browser'
import { validateAccessibilityAutomationRuns } from './validation'
import {
  assertAppQueue,
  workflowCanvasSize,
  validateWorkflowStep,
  assertCropOptions,
  validateWorkflowRevisions,
  validateTemplateResult,
  validateStaticFrame,
  assertAutomationWorkflowInput,
  assertRunAutomationWorkflowOptions,
  assertStartVirtualScreenRecordingOptions,
  assertStopVirtualScreenRecordingOptions,
  createBlankWorkflow,
  sanitizeWorkflowInlineText,
  validateAccessibilityAutomationPackages,
  validateAutomationWorkflowList,
  validateAutomationWorkflowRunState,
  validateVirtualScreenRecordingState,
} from './workflows'

describe('automation workflow validators and browser bridge', () => {
  it('画布只允许完整可用的尺寸，默认不覆盖副屏设置', () => {
    expect(workflowCanvasSize({ screenWidth: 0, screenHeight: 0 })).toEqual({})
    const wide = { screenWidth: 1280, screenHeight: 720 }
    expect(assertStartVirtualScreenRecordingOptions(wide)).toEqual(wide)
    expect(() => assertStartVirtualScreenRecordingOptions({ screenWidth: 800 })).toThrow()
    expect(workflowCanvasSize({ screenWidth: 1280, screenHeight: 720 })).toEqual({ screenWidth: 1280, screenHeight: 720 })
    for (const size of [{ screenWidth: 1280 }, { screenWidth: 1600, screenHeight: 720 }, { screenWidth: 1440, screenHeight: 2560 }]) {
      expect(() => workflowCanvasSize(size)).toThrow()
    }
  })

  it('保留旧提示范围与多个候选；严格模式不接受空框、过多候选或图文复核缺字', () => {
    const step = createBlankWorkflow('com.example.reader').steps[0]
    const text = { ...step.ocrTarget!, text: '目录', regionHint: [0.2, 0.25, 0.4, 0.6] }
    expect(validateWorkflowStep({ ...step, ocrTarget: text }).ocrTarget).toEqual(text)
    const strict = { ...text, strictRegion: true, alternatives: ['首页', '列表'] }
    expect(validateWorkflowStep({ ...step, ocrTarget: strict }).ocrTarget).toEqual(strict)
    for (const bad of [{ regionHint: null }, { regionHint: [0, 0, 0, 1] }, { alternatives: [' '] },
      { alternatives: Array(16).fill('入口') }, { alternatives: ['a'.repeat(201)] }, { strictRegion: 1 }]) {
      expect(() => validateWorkflowStep({ ...step, ocrTarget: { ...strict, ...bad } })).toThrow()
    }
    expect(() => validateWorkflowStep({ ...step, action: 'stop_task', locateMode: 'ocr_only', ocrTarget: null })).toThrow()
    const combined = { ...step, locateMode: 'template_and_ocr', templateTarget: { templates: ['tpl_123456abcdef.png'] } }
    expect(() => validateWorkflowStep({ ...combined, ocrTarget: text })).toThrow()
    expect(validateWorkflowStep({ ...combined, ocrTarget: strict }).locateMode).toBe('template_and_ocr')
  })

  it('sanitizes control characters and newlines for Kotlin validation parity', () => {
    expect(sanitizeWorkflowInlineText('第一行\n第二行\t\u0007第三行', 40)).toBe('第一行 第二行 第三行')
    expect(sanitizeWorkflowInlineText('   abc   ', 2)).toBe('ab')
  })

  it('validates a complete OCR workflow and rejects invalid step configurations', () => {
    const workflow = createBlankWorkflow('com.example.shop')
    workflow.name = '每日签到'
    workflow.description = '自动加载商城并按 OCR 步骤完成签到'
    workflow.steps[0].title = '点击签到'
    workflow.steps[0].description = '通过离线 OCR 找到签到按钮后点击'
    workflow.steps[0].ocrTarget = {
      text: '每日签到',
      matchMode: 'exact',
      occurrence: 0,
      preferNearest: true,
      regionHint: [0.1, 0.2, 0.4, 0.3],
      offsetXRatio: 0,
      offsetYRatio: 0,
      contextAnchors: ['福利中心'],
    }

    const validated = assertAutomationWorkflowInput(workflow)
    expect(validated.steps[0].ocrTarget?.text).toBe('每日签到')

    expect(() => assertAutomationWorkflowInput({
      ...workflow,
      steps: [{ ...workflow.steps[0], action: 'set_text', textInput: null }],
    })).toThrow('输入文字步骤必须填写要输入的文本')

    expect(() => assertAutomationWorkflowInput({
      ...workflow,
      steps: [{ ...workflow.steps[0], action: 'ocr_assert', ocrTarget: null }],
    })).toThrow('需要填写 OCR 识别目标')
  })

  it('validates native package, workflow list, recording state, and run state payloads', () => {
    expect(validateAccessibilityAutomationPackages({
      packages: ['com.example.a', 'com.example.b'],
      rulePackages: ['com.example.a'],
      workflowPackages: ['com.example.b'],
      activeVirtualScreenPackage: 'com.example.b',
    })).toEqual({
      packages: ['com.example.a', 'com.example.b'],
      rulePackages: ['com.example.a'],
      workflowPackages: ['com.example.b'],
      activeVirtualScreenPackage: 'com.example.b',
    })

    expect(validateAutomationWorkflowList({
      workflows: [{
        id: 'wf-1',
        name: '领券流程',
        description: '完整测试',
        packageName: 'com.example.shop',
        componentName: null,
        enabled: true,
        surface: 'virtual_screen',
        autoLoadOnStart: true,
        stepCount: 3,
        ocrStepCount: 2,
        createdAtMs: 1000,
        updatedAtMs: 2000,
        lastRunStatus: 'completed',
        lastRunAtMs: 3000,
      }],
      corruptCount: 0,
    }).workflows).toHaveLength(1)

    expect(validateVirtualScreenRecordingState({
      active: true,
      recordingId: 'rec-1',
      sessionId: 'sess-1',
      packageName: 'com.example.shop',
      componentName: null,
      workflowName: '副屏工作流',
      startedAtMs: 1000,
      stepCount: 0,
      pendingOcrCount: 1,
      ocrAvailable: true,
      ocrEngine: 'mlkit_chinese',
      lastStepSummary: null,
      lastFinishedWorkflowId: null,
      steps: [],
    }).ocrEngine).toBe('mlkit_chinese')

    expect(validateAutomationWorkflowRunState({
      active: true,
      workflowId: 'wf-1',
      status: 'running',
      startedAtMs: 1000,
      finishedAtMs: null,
      startFromStepIndex: 0,
      currentStepIndex: 0,
      lastErrorCode: null,
      lastErrorMessage: null,
      steps: [{
        stepIndex: 0,
        stepId: 'step-1',
        status: 'completed',
        matchedBy: 'ocr',
        matchedText: '每日签到',
        resolvedX: 320,
        resolvedY: 640,
        errorCode: null,
      }],
    }).steps[0].matchedText).toBe('每日签到')
  })

  it('validates recording and run request options and rejects honestly in browser preview', async () => {
    expect(assertStartVirtualScreenRecordingOptions({ packageName: 'com.example.shop', showOverlay: true }))
      .toEqual({ packageName: 'com.example.shop', showOverlay: true })
    expect(assertStopVirtualScreenRecordingOptions({ save: true, workflowName: '测试流程' }))
      .toEqual({ save: true, workflowName: '测试流程' })
    expect(assertRunAutomationWorkflowOptions({ workflowId: 'wf-1', startFromStepIndex: 0 }))
      .toEqual({ workflowId: 'wf-1', startFromStepIndex: 0 })

    const bridge = createBrowserBridge()
    await expect(bridge.listAccessibilityAutomationPackages()).resolves.toEqual({
      packages: [],
      rulePackages: [],
      workflowPackages: [],
      activeVirtualScreenPackage: null,
    })
    await expect(bridge.listAutomationWorkflows()).rejects.toThrow('浏览器预览没有自动化工作流存储')
    await expect(bridge.startVirtualScreenRecording({ packageName: 'com.example.shop' }))
      .rejects.toThrow('副屏操作录制需要 Android 10 以上设备与 Shizuku')
    await expect(bridge.runAutomationWorkflow({ workflowId: 'wf-1' }))
      .rejects.toThrow('浏览器预览不支持执行自动化工作流')
  })
})

describe('工作流图、修订、队列与画布协议', () => {
  const packageName = 'com.example.reader'
  const templateName = 'tpl_123456abcdef.png'
  const step = { id: 'entry', title: '首页入口', action: 'do_nothing', locateMode: 'template_only',
    templateTarget: { templates: [templateName], greenMask: true }, nextSteps: [{ stepId: 'done', jumpBack: false }] }
  const done = { id: 'done', title: '返回首页', action: 'stop_task' }
  const flow = { schema: 1, id: 'read', name: '返回首页归位流', packageName, steps: [step, done] }

  it('旧结构自动补齐安全默认值，图和候选补丁可以往返', () => {
    const old = assertAutomationWorkflowInput({ ...flow, steps: [{ id: 'wait', title: '等待', action: 'wait' }] })
    expect(old).toMatchObject({ revision: 'r1', harnessCallable: false, isWatchdog: false, isHoming: false,
      aiRecoveryMode: 'off', aiMaxSteps: 3, aiSavePatch: false, pendingPatches: [] })
    expect(old.steps[0]).toMatchObject({ nextSteps: [], maxHits: 1, waitFreezesMs: 0, templateTarget: null, onErrorStepId: null })
    const candidate = { patchId: 'patch', stepId: 'entry', summary: '更新首页入口', createdAtMs: 100,
      candidateTemplate: { templateName, width: 8, height: 10, greenMask: true }, candidateRoi: [0, 0, 1, 1] }
    const normalized = assertAutomationWorkflowInput({ ...flow, pendingPatches: [candidate], aiRecoveryMode: 'manual' })
    expect(normalized.steps[0].templateTarget).toEqual({ ...step.templateTarget, roi: null, threshold: 0.82 })
    expect(assertAutomationWorkflowInput(normalized)).toEqual(normalized)
    expect(normalized.pendingPatches).toEqual([candidate])
  })

  it('拒收悬空节点、异常模板名、空区域和越界参数', () => {
    for (const override of [{ maxHits: 100 }, { waitFreezesMs: -1 }, { onErrorStepId: 'missing' },
      { nextSteps: [{ stepId: 'unknown', jumpBack: true }] }, { templateTarget: { templates: ['../image.png'] } },
      { templateTarget: { templates: [] } }, { templateTarget: { ...step.templateTarget, roi: [0, 0, 0, 1] } },
      { templateTarget: { ...step.templateTarget, threshold: 1 } }]) {
      expect(() => assertAutomationWorkflowInput({ ...flow, steps: [{ ...step, ...override }, done] })).toThrow()
    }
    for (const override of [{ revision: 'r0' }, { aiMaxSteps: 11 }, { aiRecoveryMode: 'unknown' }, { harnessCallable: 'true' }]) {
      expect(() => assertAutomationWorkflowInput({ ...flow, ...override })).toThrow()
    }
  })

  it('队列只接收有序列表中的唯一项，保留修订来源及下游锚点', () => {
    const queue = { packageName, orderedWorkflowIds: ['read', 'home'], selectedWorkflowIds: ['home'] }
    expect(assertAppQueue(queue)).toMatchObject({ harnessCallable: false, onFailure: 'homing_and_continue' })
    expect(assertAppQueue(queue)).not.toHaveProperty('preferredWidth')
    expect(assertAppQueue({ ...queue, preferredWidth: 720, preferredHeight: 1280 }))
      .toMatchObject({ preferredWidth: 720, preferredHeight: 1280 })
    expect(assertAppQueue({ ...queue, preferredWidth: 0, preferredHeight: 0 })).not.toHaveProperty('preferredWidth')
    expect(() => assertAppQueue({ ...queue, preferredWidth: 720, preferredHeight: 0 })).toThrow()
    expect(() => assertAppQueue({ ...queue, preferredWidth: 200, preferredHeight: 400 })).toThrow()
    expect(() => assertAppQueue({ ...queue, preferredWidth: 2560, preferredHeight: 2560 })).toThrow()
    expect(() => assertAppQueue({ ...queue, selectedWorkflowIds: ['other'] })).toThrow()
    expect(() => assertAppQueue({ ...queue, selectedWorkflowIds: ['read', 'read'] })).toThrow()
    const revisions = [{ revision: 'r2', parentRevision: 'r1', createdAtMs: 200, author: 'ai_patch', summary: '更新入口', changedStepIds: ['entry'] }]
    expect(validateWorkflowRevisions({ revisions })).toEqual({ revisions })
    const state = { active: true, status: 'waiting_ai', revision: 'r2', workflowId: 'read', steps: [], waitingAi: true,
      waitingAiStepId: 'entry', waitingAiAnchorIds: ['done'], queueActive: true, queuePackageName: packageName, queueCurrentIndex: 1, queueTotal: 2 }
    expect(validateAutomationWorkflowRunState(state)).toMatchObject(state)
  })

  it('画布支持归一化与像素区域，拒绝非图片数据及无来源裁剪', async () => {
    const imageDataUrl = 'data:image/png;base64,iVBORw0KGgo='
    const request = { imageDataUrl, cropRect: [5, 4, 30, 20], greenMaskRects: [[0, 0, 0.5, 0.5]], verifyMatch: true }
    expect(assertCropOptions(request)).toEqual(request)
    expect(() => assertCropOptions({ ...request, imageDataUrl: 'data:text/plain;base64,QQ==' })).toThrow()
    expect(() => assertCropOptions({ cropRect: [0, 0, 1, 1] })).toThrow()
    expect(validateStaticFrame({ sessionId: 'preview', packageName, imageDataUrl, width: 40, height: 60, timestampMs: 20 }).width).toBe(40)
    expect(validateTemplateResult({ templateName, width: 25, height: 16, previewDataUrl: imageDataUrl, verified: true }).verified).toBe(true)
    const bridge = createBrowserBridge()
    await expect(bridge.getAutomationAppQueue({ packageName })).rejects.toThrow('浏览器预览不支持')
    await expect(bridge.captureVirtualScreenStaticFrame({ packageName })).rejects.toThrow('浏览器预览不支持')
  })

  it('开机时钟可缺省，禁止负数和分数时间', () => {
    const old = { connected: true, runs: [], blocked: [], dropped: 0, limit: 20 }
    expect(validateAccessibilityAutomationRuns(old)).toEqual(old)
    expect(validateAccessibilityAutomationRuns({ ...old, nowElapsedMs: 123 }).nowElapsedMs).toBe(123)
    for (const nowElapsedMs of [-1, 1.5, null]) expect(() => validateAccessibilityAutomationRuns({ ...old, nowElapsedMs })).toThrow()
  })
})
