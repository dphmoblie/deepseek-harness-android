import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AutomationMonitor } from './AutomationMonitor'
import { GroupedTaskLogs } from './GroupedTaskLogs'

describe('AutomationMonitor & GroupedTaskLogs', () => {
  it('shows handoff banner when not inline and lets user reclaim inline preview', () => {
    const onSwitchHost = vi.fn()
    render(
      <AutomationMonitor
        packageName="com.example.app"
        width={1280}
        height={720}
        host="pip"
        runState={{ active: true, mode: 'single_app', status: 'running', touchLocked: true, logs: [] }}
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

  it('shows progress controls outside stage and filters alert logs', () => {
    render(
      <AutomationMonitor
        packageName="com.example.app"
        width={720}
        height={1280}
        host="inline"
        runState={{
          active: true,
          mode: 'single_app',
          status: 'running',
          touchLocked: true,
          taskIndex: 1,
          taskTotal: 5,
          taskName: '每日巡检',
          activeNode: '第 2 步',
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
          { atMs: 1, task: '签到', node: '步骤 1', event: 'COMPLETED', tier: '', detail: 'ok', score: 0.96 },
          { atMs: 2, task: '巡检', node: '步骤 2', event: 'STEP_FAILED', tier: 'L1', detail: 'timeout' },
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '只看异常' }))
    expect(screen.queryByText(/签到 \(1\)/)).toBeNull()
    expect(screen.getByText(/巡检 \(1\)/)).toBeTruthy()
  })
})
