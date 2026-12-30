import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AutomationMonitor } from './AutomationMonitor'
import { GroupedTaskLogs, MaaWorkbench } from './MaaWorkbench'
import {
  DEFAULT_MAA_FALLBACK,
  type MaaPackageDetail,
  type MaaRunHistory,
  type MaaRunHistorySummary,
} from '../platform/maa'
import type { RuntimeBridge } from '../platform/types'

function sampleDetail(): MaaPackageDetail {
  return {
    id: '0123456789abcdef0123456789abcdef',
    title: 'MR3A 示例',
    version: '1.6.4',
    description: '示例包',
    packageName: 'com.pandadastudio.ninjamustdie3',
    builtinNodeCount: 2,
    externalNodeCount: 1,
    state: {
      packageName: 'com.pandadastudio.ninjamustdie3',
      order: ['每日签到', '竞技场'],
      selected: ['每日签到'],
      values: {},
      group: '',
      preset: '',
      width: 1280,
      height: 720,
      scaleMode: 'fit',
      fallback: { ...DEFAULT_MAA_FALLBACK, failure: 'ai', harnessCallable: false },
    },
    tasks: [
      { name: '每日签到', entry: 'A', option: ['开关'] },
      { name: '竞技场', entry: 'B' },
    ],
    groups: [{ name: 'daily' }],
    presets: [{ name: '日常', task: [{ name: '每日签到', enabled: true }, { name: '竞技场', enabled: true }] }],
    options: {
      开关: { type: 'switch', default_case: 'Yes', cases: [{ name: 'Yes' }, { name: 'No' }] },
    },
    active: ['开关'],
    task: '每日签到',
    inferred: 'com.pandadastudio.ninjamustdie3',
    graph: [
      {
        id: 'A',
        recognition: 'TemplateMatch',
        action: 'Click',
        focus: '点击签到',
        next: ['[JumpBack]B'],
        interrupt: [],
        on_error: [],
        custom: null,
        externalCustom: false,
        support: 'builtin',
        sources: ['开关=Yes'],
        node: {},
      },
      {
        id: 'B',
        recognition: 'Custom',
        action: 'DoNothing',
        focus: '外部扩展',
        next: [],
        interrupt: [],
        on_error: [],
        custom: 'my_3v3_fight',
        externalCustom: true,
        support: 'external_unsupported',
        sources: [],
        node: {},
      },
    ],
  }
}

function sampleHistorySummary(detail: MaaPackageDetail): MaaRunHistorySummary {
  return {
    runId: 'run-20261227-0001',
    mode: 'single_app',
    status: 'failed',
    startedAtMs: Date.UTC(2026, 11, 27, 6, 30, 0),
    finishedAtMs: Date.UTC(2026, 11, 27, 6, 31, 0),
    packageName: detail.packageName,
    packageId: detail.id,
    taskName: '竞技场',
    taskIndex: 1,
    taskTotal: 2,
    eventCount: 4,
    errorCode: 'AUTOMATION_WORKFLOW_ACTION_FAILED',
    errorMessage: '点击超时',
    interrupted: false,
    batchTotal: 1,
    source: 'maa',
  }
}

function sampleHistoryDetail(summary: MaaRunHistorySummary): MaaRunHistory {
  return {
    ...summary,
    events: [
      { atMs: 1000, task: '竞技场', node: 'A', event: 'HIT', tier: 'L1', detail: '命中签到', score: 0.91 },
      { atMs: 1100, task: '竞技场', node: 'A', event: 'LOOP_DETECTED', tier: 'L2', detail: '循环', score: null },
      { atMs: 1200, task: '竞技场', node: 'A', event: 'ACTION_FAILED', tier: 'L2', detail: '动作重试后仍失败' },
      { atMs: 1300, task: '竞技场', node: 'B', event: 'TASK_ERROR', tier: 'L2', detail: '外部扩展不可用' },
    ],
    failures: [
      {
        index: 0,
        event: 'ACTION_FAILED',
        node: 'A',
        task: '竞技场',
        score: 0.42,
        reason: '点击后界面没有变化',
        atMs: 1200,
        frameEncrypted: true,
      },
    ],
    eventsTruncated: false,
  }
}

function bridgeFor(detail: MaaPackageDetail, overrides: Record<string, unknown> = {}): RuntimeBridge {
  return {
    getMaaPackageDetail: vi.fn().mockResolvedValue(detail),
    saveMaaPackageState: vi.fn().mockResolvedValue(detail),
    getMaaRunState: vi.fn().mockResolvedValue({ active: false, mode: 'single_task', status: 'idle', touchLocked: false, batch: [], logs: [] }),
    setVirtualScreenSurfaceHost: vi.fn().mockResolvedValue({ host: 'inline', pauseInlinePreview: false, overlayVisible: false }),
    deleteMaaPackage: vi.fn().mockResolvedValue({ deleted: true }),
    pauseMaaAutomation: vi.fn(),
    resumeMaaAutomation: vi.fn(),
    stopMaaAutomation: vi.fn(),
    skipMaaAutomation: vi.fn(),
    listMaaRunHistory: vi.fn().mockResolvedValue({ runs: [] }),
    getMaaRunHistory: vi.fn().mockRejectedValue(new Error('没有可读取的运行历史')),
    getMaaFailureFrame: vi.fn().mockRejectedValue(new Error('没有失败现场截图')),
    listSessions: vi.fn().mockResolvedValue({ status: 'ready', sessions: [] }),
    ...overrides,
  } as unknown as RuntimeBridge
}

function renderWorkbench(bridge: RuntimeBridge, detail: MaaPackageDetail) {
  return render(
    <MaaWorkbench
      bridge={bridge}
      packageId={detail.id}
      recoverySessionId=""
      blocked={false}
      onDeleted={vi.fn()}
      onChanged={vi.fn()}
    />,
  )
}

describe('AutomationMonitor & MaaWorkbench', () => {
  it('shows handoff banner when not inline and lets user reclaim inline preview', () => {
    const onSwitchHost = vi.fn()
    render(
      <AutomationMonitor
        packageName="com.example.game"
        width={1280}
        height={720}
        host="pip"
        runState={{ active: true, mode: 'single_app', status: 'running', touchLocked: true, batch: [], logs: [] }}
        onSwitchHost={onSwitchHost}
        onToggleOrientation={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onStop={vi.fn()}
      />,
    )
    expect(screen.getByText(/画面已交接至/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '收回页内' }))
    expect(onSwitchHost).toHaveBeenCalledWith('inline')
  })

  it('renders MaaWorkbench tasks, fallback AI downgrade alert, conflict modal and grouped logs', async () => {
    const detail = sampleDetail()
    const bridge = {
      getMaaPackageDetail: vi.fn().mockResolvedValue(detail),
      saveMaaPackageState: vi.fn().mockResolvedValue(detail),
      runMaaTask: vi.fn().mockResolvedValue({
        started: false,
        conflict: {
          occupyingPackage: 'com.other.app',
          width: 726,
          height: 1600,
          requestedPackage: detail.packageName,
        },
        state: { active: false, mode: 'single_task', status: 'idle', touchLocked: false, batch: [], logs: [] },
      }),
      getMaaRunState: vi.fn().mockResolvedValue({ active: false, mode: 'single_task', status: 'idle', touchLocked: false, batch: [], logs: [] }),
      setVirtualScreenSurfaceHost: vi.fn().mockResolvedValue({ host: 'overlay', pauseInlinePreview: true, overlayVisible: true }),
      deleteMaaPackage: vi.fn().mockResolvedValue({ deleted: true }),
      pauseMaaAutomation: vi.fn(),
      resumeMaaAutomation: vi.fn(),
      stopMaaAutomation: vi.fn(),
      skipMaaAutomation: vi.fn(),
      listMaaRunHistory: vi.fn().mockResolvedValue({ runs: [] }),
      getMaaRunHistory: vi.fn().mockRejectedValue(new Error('没有可读取的运行历史')),
      getMaaFailureFrame: vi.fn().mockRejectedValue(new Error('没有失败现场截图')),
    } as unknown as RuntimeBridge

    render(
      <MaaWorkbench
        bridge={bridge}
        packageId={detail.id}
        recoverySessionId=""
        blocked={false}
        onDeleted={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('MR3A 示例')).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: '兜底' }))
    expect(screen.getByText(/自动安全降级为人工暂停/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '单任务试跑' }))
    await waitFor(() => expect(screen.getByText('副屏正被其他应用占用')).toBeTruthy())

    render(<GroupedTaskLogs logs={[{ atMs: 1, task: '每日签到', node: 'A', event: 'HIT', tier: 'L1', detail: 'ok', score: 0.96 }]} />)
    expect(screen.getByText(/每日签到 \(1\)/)).toBeTruthy()
  })

  it('shows progress controls outside stage, dirty badge, select/clear, and alert log filter', () => {
    render(
      <AutomationMonitor
        packageName="com.example.game"
        width={1280}
        height={720}
        host="inline"
        runState={{
          active: true,
          mode: 'single_app',
          status: 'running',
          touchLocked: true,
          taskIndex: 1,
          taskTotal: 5,
          taskName: '通灵巡逻',
          activeNode: 'A',
          batch: [],
          logs: [],
        }}
        onSwitchHost={vi.fn()}
        onToggleOrientation={vi.fn()}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onSkip={vi.fn()}
      />,
    )
    expect(screen.getByText('任务 2/5')).toBeTruthy()
    expect(screen.getByRole('button', { name: '跳过当前' })).toBeTruthy()

    render(
      <GroupedTaskLogs
        logs={[
          { atMs: 1, task: '签到', node: 'A', event: 'HIT', tier: '', detail: 'ok', score: 0.96 },
          { atMs: 2, task: '悬赏', node: 'B', event: 'JUMPBACK_STAGNANT', tier: 'L1', detail: 'loop' },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '只看异常' }))
    expect(screen.queryByText(/签到 \(1\)/)).toBeNull()
    expect(screen.getByText(/悬赏 \(1\)/)).toBeTruthy()
  })

  it('renders RecoverySession inside fallback tab when onRecoverySessionChange is provided', async () => {
    const detail = sampleDetail()
    const onRecoverySessionChange = vi.fn()
    const bridge = {
      getMaaPackageDetail: vi.fn().mockResolvedValue(detail),
      saveMaaPackageState: vi.fn().mockResolvedValue(detail),
      getMaaRunState: vi.fn().mockResolvedValue({ active: false, mode: 'single_task', status: 'idle', touchLocked: false, batch: [], logs: [] }),
      listSessions: vi.fn().mockResolvedValue({ status: 'ready', sessions: [{ id: 'sess-main', title: '主会话' }] }),
      listMaaRunHistory: vi.fn().mockResolvedValue({ runs: [] }),
      getMaaRunHistory: vi.fn().mockRejectedValue(new Error('没有可读取的运行历史')),
      getMaaFailureFrame: vi.fn().mockRejectedValue(new Error('没有失败现场截图')),
    } as unknown as RuntimeBridge

    render(
      <MaaWorkbench
        bridge={bridge}
        packageId={detail.id}
        recoverySessionId=""
        onRecoverySessionChange={onRecoverySessionChange}
        blocked={false}
        onDeleted={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('MR3A 示例')).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: '兜底' }))
    const select = await screen.findByLabelText(/接收会话/)
    fireEvent.change(select, { target: { value: 'sess-main' } })
    expect(onRecoverySessionChange).toHaveBeenCalledWith('sess-main')
  })

  it('shows wait progress, candidates and the new statuses in AutomationMonitor', () => {
    const base = {
      active: true,
      mode: 'single_app' as const,
      status: 'running',
      touchLocked: true,
      batch: [],
      logs: [],
      waitElapsedMs: 2000,
      waitRemainingMs: 3000,
      waitAttempt: 1,
      waitAttempts: 3,
      waitTimeoutMs: 5000,
      candidates: ['A', '', '  ', 'B', 'C', 'D', 'E', 'F'],
    }
    const props = {
      packageName: 'com.example.game',
      width: 1280,
      height: 720,
      host: 'inline' as const,
      onSwitchHost: vi.fn(),
      onToggleOrientation: vi.fn(),
      onPause: vi.fn(),
      onResume: vi.fn(),
      onStop: vi.fn(),
    }
    const view = render(<AutomationMonitor {...props} runState={base} />)
    const wait = screen.getByTestId('automation-wait-label')
    expect(wait.textContent).toContain('已等待 2.0s')
    expect(wait.textContent).toContain('剩余 3.0s')
    expect(wait.textContent).toContain('第 1/3 次')
    const candidates = screen.getByTestId('automation-candidates')
    for (const name of ['A', 'B', 'C', 'D', 'E']) expect(within(candidates).getByText(name)).toBeTruthy()
    expect(within(candidates).queryByText('F')).toBeNull()
    expect(candidates.querySelectorAll('.workflow-chip')).toHaveLength(5)

    // 非 active 时状态徽标走 statusLabel；覆盖历史状态新增的三个词条。
    for (const [status, label] of [['skipped', '已跳过'], ['unverified', '未验证'], ['interrupted', '已中断']] as const) {
      view.rerender(
        <AutomationMonitor
          {...props}
          runState={{ active: false, mode: 'single_app', status, touchLocked: false, batch: [], logs: [] }}
        />,
      )
      expect(screen.getByText(label)).toBeTruthy()
    }
  })

  it('loads run history for the package, renders details and loads the failure frame', async () => {
    const detail = sampleDetail()
    const summary = sampleHistorySummary(detail)
    const history = sampleHistoryDetail(summary)
    const other: MaaRunHistorySummary = {
      ...summary,
      runId: 'run-other-package-0002',
      packageId: 'ffffffffffffffffffffffffffffffff',
      taskName: '其他包任务',
      status: 'completed',
      eventCount: 1,
      errorCode: null,
    }
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const bridge = bridgeFor(detail, {
      listMaaRunHistory: vi.fn().mockResolvedValue({ runs: [summary, other] }),
      getMaaRunHistory: vi.fn().mockResolvedValue(history),
      getMaaFailureFrame: vi.fn().mockResolvedValue({ runId: summary.runId, index: 0, mime: 'image/jpeg', base64: 'aGVsbG8=' }),
    })
    renderWorkbench(bridge, detail)
    await waitFor(() => expect(screen.getByText('MR3A 示例')).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: '历史' }))
    await waitFor(() => expect(bridge.listMaaRunHistory).toHaveBeenCalledWith({ packageId: detail.id, limit: 30 }))
    const panel = screen.getByTestId('maa-history-panel')
    const item = await within(panel).findByTestId(`maa-history-run-${summary.runId}`)
    // 同一 packageId 过滤：其他包的运行不出现。
    expect(within(panel).queryByText('其他包任务')).toBeNull()
    expect(within(item).getByText('已失败')).toBeTruthy()
    expect(within(item).getByText('竞技场')).toBeTruthy()
    expect(within(item).getByText('4 条事件')).toBeTruthy()
    expect(within(item).getByText('AUTOMATION_WORKFLOW_ACTION_FAILED')).toBeTruthy()
    expect(item.textContent).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/)

    fireEvent.click(item)
    await waitFor(() => expect(bridge.getMaaRunHistory).toHaveBeenCalledWith({ runId: summary.runId }))
    // 事件按任务/节点分组：A 节点 3 条、B 节点 1 条。
    expect(await within(panel).findByText('A (3)')).toBeTruthy()
    expect(within(panel).getByText('B (1)')).toBeTruthy()
    expect(within(panel).getByText('LOOP_DETECTED')).toBeTruthy()
    expect(within(panel).getByText('评分 0.42')).toBeTruthy()
    expect(within(panel).getByText('点击后界面没有变化')).toBeTruthy()

    fireEvent.click(within(panel).getByRole('button', { name: '查看现场' }))
    await waitFor(() => expect(bridge.getMaaFailureFrame).toHaveBeenCalledWith({ runId: summary.runId, index: 0 }))
    const frame = await within(panel).findByTestId('maa-failure-frame')
    expect(frame.getAttribute('alt')).toBe('失败现场截图')
    expect(frame.getAttribute('src')).toBe('data:image/jpeg;base64,aGVsbG8=')
    // Base64 只进 img.src，不应出现在 console 输出里。
    expect(logSpy.mock.calls.flat().join(' ')).not.toContain('aGVsbG8=')
    logSpy.mockRestore()
  })

  it('shows an empty hint when the package has no run history', async () => {
    const detail = sampleDetail()
    const bridge = bridgeFor(detail)
    renderWorkbench(bridge, detail)
    await waitFor(() => expect(screen.getByText('MR3A 示例')).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: '历史' }))
    const empty = await screen.findByTestId('maa-history-empty')
    expect(empty.textContent).toBe('暂无运行历史')
    expect(bridge.listMaaRunHistory).toHaveBeenCalledWith({ packageId: detail.id, limit: 30 })
  })

  it('replays history node counts on node cards and focuses nodes from events', async () => {
    const detail = sampleDetail()
    const summary = sampleHistorySummary(detail)
    const bridge = bridgeFor(detail, {
      listMaaRunHistory: vi.fn().mockResolvedValue({ runs: [summary] }),
      getMaaRunHistory: vi.fn().mockResolvedValue(sampleHistoryDetail(summary)),
    })
    renderWorkbench(bridge, detail)
    await waitFor(() => expect(screen.getByText('MR3A 示例')).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: '历史' }))
    const panel = await screen.findByTestId('maa-history-panel')
    fireEvent.click(await within(panel).findByTestId(`maa-history-run-${summary.runId}`))
    await within(panel).findByRole('button', { name: '在节点图中回放' })
    fireEvent.click(within(panel).getByRole('button', { name: '在节点图中回放' }))
    expect(await screen.findByTestId('maa-history-replay-banner')).toBeTruthy()
    expect(screen.getByRole('tab', { name: '节点过程' }).getAttribute('aria-selected')).toBe('true')
    const cardA = screen.getByTestId('maa-node-card-A')
    expect(cardA.className).toContain('is-history')
    expect(cardA.getAttribute('data-history-count')).toBe('3')
    expect(within(cardA).getByText('历史 ×3')).toBeTruthy()
    expect(within(cardA).getByText('失败 ×1')).toBeTruthy()
    expect(within(cardA).getByText('循环 ×1')).toBeTruthy()
    expect(within(screen.getByTestId('maa-node-card-B')).getByText('历史 ×1')).toBeTruthy()

    // 回到历史详情，点击事件里的节点名 → 跳回节点页并聚焦该节点。
    fireEvent.click(screen.getByRole('tab', { name: '历史' }))
    const again = screen.getByTestId('maa-history-panel')
    fireEvent.click(within(again).getAllByRole('button', { name: 'A' })[0])
    await waitFor(() => expect(screen.getByRole('tab', { name: '节点过程' }).getAttribute('aria-selected')).toBe('true'))
    await waitFor(() => expect(screen.getByTestId('maa-node-card-A').className).toContain('is-live'))
  })
})
