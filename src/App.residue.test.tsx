import { fireEvent, render, screen } from '@testing-library/react'
import { arriveAtSettingsHome } from './__tests__/appTestHarness'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachAppTest, bridge, readyState } from './__tests__/appTestHarness'

vi.mock('./platform/native', () => ({ runtimeBridge: bridge }))
vi.mock('./components/TerminalPanel', () => ({ TerminalPanel: () => <div data-testid="terminal-panel" /> }))

import { App } from './App'

/**
 * 版本管理中「运行时占用与残留」详情的页面接线。
 *
 * 卡片自己渲染什么、按钮怎么确认，由 `components/RuntimeResidueCard.test.tsx` 管；这一层只钉两件事：
 * 能从版本管理打开详情卡片，而且真的调了桥。这条链路的接头（import 与渲染点）都在 `App.tsx` 里，
 * 接错了不会有别的用例发现——卡片组件测试全绿、界面看起来什么都没少。
 */
describe('版本管理：运行时占用卡片接线', () => {
  beforeEach(beforeEachAppTest)

  /** 等到设置首页就绪，再进入版本管理总览。 */
  async function openVersionsPage(): Promise<void> {
    await screen.findByRole('heading', { name: '设置' }, { timeout: 5_000 })
    fireEvent.click(await screen.findByRole('button', { name: /版本管理/ }, { timeout: 5_000 }))
    await screen.findByRole('heading', { name: '版本管理' }, { timeout: 5_000 })
  }

  async function openResiduePage(): Promise<void> {
    fireEvent.click(await screen.findByRole('button', { name: /^运行时占用与残留/ }))
    await screen.findByRole('heading', { level: 1, name: '运行时占用与残留' })
  }

  it('打开运行时占用详情后才读取残留量', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeResidue.mockResolvedValue({ count: 3, bytes: 2.5 * 1024 * 1024 * 1024, truncated: false })
    render(<App />)
    await arriveAtSettingsHome()

    expect(bridge.getRuntimeResidue).not.toHaveBeenCalled()

    await openVersionsPage()
    expect(bridge.getRuntimeResidue).not.toHaveBeenCalled()
    await openResiduePage()

    expect(await screen.findByText('可回收的残留：3 份，共 2.5 GB')).toBeVisible()
    expect(bridge.getRuntimeResidue).toHaveBeenCalledTimes(1)
  })

  it('没有残留时卡片如实说明，清理按钮不可点', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeResidue.mockResolvedValue({ count: 0, bytes: 0, truncated: false })
    render(<App />)
    await arriveAtSettingsHome()

    await openVersionsPage()
    await openResiduePage()

    expect(await screen.findByText('没有可回收的残留')).toBeVisible()
    expect(screen.getByRole('button', { name: '清理残留' })).toBeDisabled()
    expect(bridge.cleanRuntimeResidue).not.toHaveBeenCalled()
  })
})
