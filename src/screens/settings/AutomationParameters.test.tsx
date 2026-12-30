import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AccessibilityAutomationAppConfigDetail,
  AccessibilityAutomationRuleDetail,
  AccessibilityAutomationRules,
  AccessibilityAutomationRuns,
  AccessibilityAutomationState,
} from '../../platform/types'

const bridge = vi.hoisted(() => ({
  getAccessibilityAutomationRuns: vi.fn<(packageName?: string) => Promise<AccessibilityAutomationRuns>>(),
  getAccessibilityAutomationRules: vi.fn<(packageName: string) => Promise<AccessibilityAutomationRules>>(),
  getAccessibilityAutomationRule: vi.fn<(options: { packageName: string; ruleId: string }) => Promise<AccessibilityAutomationRuleDetail>>(),
  saveAccessibilityAutomationRule: vi.fn(),
  deleteAccessibilityAutomationRule: vi.fn(),
  getAccessibilityAutomationAppConfig: vi.fn<(options: { packageName: string }) => Promise<AccessibilityAutomationAppConfigDetail>>(),
  setAccessibilityAutomationAppConfig: vi.fn(),
  getAccessibilityAutomationTaskState: vi.fn(),
  listAccessibilityAutomationPackages: vi.fn(),
  listAutomationWorkflows: vi.fn(),
  getVirtualScreenRecordingState: vi.fn(),
  getAutomationWorkflowRunState: vi.fn(),
  getMaaRunState: vi.fn(),
  listMaaPackages: vi.fn(),
  cancelAccessibilityAutomationTask: vi.fn(),
  testAccessibilityAutomationRule: vi.fn(),
}))

vi.mock('../../platform/native', () => ({ runtimeBridge: bridge }))

import { AutomationParameters } from './AutomationParameters'

const accessibility: AccessibilityAutomationState = {
  enabled: true,
  whitelistEnabled: true,
  allowedPackages: ['io.deepseekharness.mobile', 'com.example.alpha', 'com.example.beta'],
  alwaysAllowedPackages: ['io.deepseekharness.mobile'],
  passwordConfigured: false,
  automationRuntime: 'running',
  serviceStatus: 'connected',
}

function rulesOf(packageName: string, ruleId = 'r1'): AccessibilityAutomationRules {
  return {
    packageName,
    allowed: true,
    corrupt: null,
    rules: [{ id: ruleId, enabled: true, selectorCount: 1, actionKind: 'click', maxActions: 1, actionCoolDownMs: 3000 }],
  }
}

function appConfigOf(packageName: string): AccessibilityAutomationAppConfigDetail {
  return {
    packageName,
    allowed: true,
    corrupt: null,
    config: { paused: false, defaultMaxActions: 1, defaultActionCoolDownMs: 3000, defaultMatchDelayMs: 0 },
  }
}

describe('AutomationParameters 并发与切包一致性', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    bridge.listAccessibilityAutomationPackages.mockResolvedValue({
      packages: [], rulePackages: [], workflowPackages: [], activeVirtualScreenPackage: null,
    })
    bridge.listAutomationWorkflows.mockResolvedValue({ workflows: [], corruptCount: 0 })
    bridge.getVirtualScreenRecordingState.mockResolvedValue({ active: false, lastFinishedWorkflowId: null })
    bridge.getAutomationWorkflowRunState.mockResolvedValue({ active: false, status: 'idle' })
    bridge.getMaaRunState.mockResolvedValue({ active: false, mode: 'single_task', status: 'idle', touchLocked: false, batch: [], logs: [] })
    bridge.listMaaPackages.mockResolvedValue({ packages: [] })
    bridge.getAccessibilityAutomationTaskState.mockResolvedValue({ active: false })
    bridge.getAccessibilityAutomationRuns.mockResolvedValue({ connected: true, limit: 50, dropped: 0, runs: [], blocked: [] })
    bridge.getAccessibilityAutomationRules.mockImplementation(pkg => Promise.resolve(rulesOf(pkg)))
    bridge.getAccessibilityAutomationAppConfig.mockImplementation(({ packageName }) => Promise.resolve(appConfigOf(packageName)))
  })

  it('并发刷新运行记录时，晚到的旧失败或旧快照不会覆盖最新结果', async () => {
    let rejectFirst!: (reason: unknown) => void
    const first = new Promise<AccessibilityAutomationRuns>((_resolve, reject) => { rejectFirst = reject })
    bridge.getAccessibilityAutomationRuns
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce({
        connected: true,
        limit: 50,
        dropped: 0,
        runs: [{ atMs: 5000, ruleId: 'latest-rule', action: 'click', code: 'MATCHED', message: '已匹配', performed: true, degraded: false, ok: true }],
        blocked: [],
      })

    const { rerender } = render(
      <AutomationParameters page="automation-logs" onOpenSubpage={vi.fn()}
        busy={null}
        accessibility={accessibility}
        onOpenAccessibilitySettings={vi.fn()}
        onSetAccessibilityRuntime={vi.fn().mockResolvedValue(undefined)}
        onSetAutomationRuleEnabled={vi.fn().mockResolvedValue(undefined)}
      />,
    )

    // 触发第二轮刷新（例如状态变化触发重读）并先完成。
    rerender(
      <AutomationParameters page="automation-logs" onOpenSubpage={vi.fn()}
        busy={null}
        accessibility={{ ...accessibility, automationRuntime: 'paused' }}
        onOpenAccessibilitySettings={vi.fn()}
        onSetAccessibilityRuntime={vi.fn().mockResolvedValue(undefined)}
        onSetAutomationRuleEnabled={vi.fn().mockResolvedValue(undefined)}
      />,
    )
    expect(await screen.findByText('latest-rule')).toBeVisible()

    // 第一轮旧请求晚到失败：不能覆盖新记录，也不能把状态改成读取失败。
    await act(async () => {
      rejectFirst(new Error('旧请求超时'))
      await first.catch(() => {})
    })
    expect(screen.getByText('latest-rule')).toBeVisible()
    expect(screen.queryByText('运行记录读取失败，请稍后重试')).toBeNull()
  })

  it('编辑读回返回错配应用时拒绝打开表单并报错，且切换应用后清空上一应用的报错', async () => {
    bridge.getAccessibilityAutomationRule.mockResolvedValueOnce({
      packageName: 'com.example.beta',
      ruleId: 'r1',
      allowed: true,
      rule: {
        packageName: 'com.example.beta',
        id: 'r1',
        enabled: true,
        allowActivities: [],
        denyActivities: [],
        matchDelayMs: 0,
        maxActions: 1,
        actionCoolDownMs: 3000,
        resetOn: 'activity',
        selectors: [{ text: '继续' }],
        action: { type: 'click' },
      },
    })

    render(
      <AutomationParameters page="automation-rules" onOpenSubpage={vi.fn()}
        busy={null}
        accessibility={accessibility}
        onOpenAccessibilitySettings={vi.fn()}
        onSetAccessibilityRuntime={vi.fn().mockResolvedValue(undefined)}
        onSetAutomationRuleEnabled={vi.fn().mockResolvedValue(undefined)}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: '编辑规则 r1' }))
    expect(await screen.findByTestId('automation-rule-write-error')).toHaveTextContent('规则返回的应用与请求不一致')
    expect(screen.queryByTestId('automation-rule-form')).toBeNull()

    // 切换到另一个应用后，前一个应用的规则报错应当清除。
    fireEvent.click(screen.getByRole('button', { name: 'com.example.beta' }))
    await waitFor(() => expect(bridge.getAccessibilityAutomationRules).toHaveBeenCalledWith('com.example.beta'))
    expect(screen.queryByTestId('automation-rule-write-error')).toBeNull()
  })
})
