import { describe, expect, it } from 'vitest'
import { createBrowserBridge } from './browser'
import {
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
