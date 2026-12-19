import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEachAppTest, bridge, openSettingsPage } from './__tests__/appTestHarness'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./platform/native', () => ({ runtimeBridge: bridge }))
vi.mock('./components/TerminalPanel', () => ({
  TerminalPanel: () => <div data-testid="terminal-panel" />,
}))

import { App } from './App'

/** 校验总控、创作、成品与记录的页面边界，以及按钮和边缘手势的逐级返回。 */
describe('自动化设置：多级导航与分流', () => {
  beforeEach(beforeEachAppTest)

  afterEach(() => {
    vi.restoreAllMocks()
  })

  async function openAutomation(sub?: string): Promise<void> {
    render(<App />)
    await openSettingsPage('自动化', sub)
  }

  it('自动化二级页只给出三个入口，不在这里展开控件', async () => {
    await openAutomation()
    expect(screen.getByRole('button', { name: /无障碍与白名单/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /目标应用副屏/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /运行控制与规则/ })).toBeVisible()
    // 入口页不直接摆控件：总开关、白名单这些都在各自的三级页里。
    expect(screen.queryByRole('heading', { name: '自动化总开关' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '副屏状态' })).toBeNull()
    expect(screen.queryByRole('button', { name: '保存白名单' })).toBeNull()
  })

  it('总控只保留开关、服务状态与分流入口，进入记录页才读台账', async () => {
    await openAutomation('运行控制与规则')
    expect(await screen.findByRole('heading', { name: '自动化总开关' })).toBeVisible()
    expect(screen.queryByTestId('workflow-recorder-card')).toBeNull()
    expect(screen.queryByRole('heading', { name: '自动化规则' })).toBeNull()
    expect(bridge.getAccessibilityAutomationRuns).not.toHaveBeenCalled()
    expect(bridge.getAccessibilityAutomationRules).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /会话运行记录与任务台账/ }))
    expect(await screen.findByRole('heading', { name: '本次会话的运行记录' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: '自动化总开关' })).toBeNull()
  })

  it('创作与成品库独立，库只列有成品的应用，按钮与右滑沿父链返回', async () => {
    bridge.listAccessibilityAutomationPackages.mockResolvedValue({ packages: ['com.example.other'], rulePackages: ['com.example.app'], workflowPackages: [], activeVirtualScreenPackage: null })
    await openAutomation('运行控制与规则')
    fireEvent.click(screen.getByRole('button', { name: /已保存的应用自动化/ }))
    expect(screen.queryByTestId('workflow-recorder-card')).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: /com.example.app/ }))
    expect(screen.getByRole('heading', { name: '应用自动化详情' })).toBeVisible()
    expect(screen.queryByText('com.example.other')).toBeNull()
    fireEvent.touchStart(window, { touches: [{ clientX: 10, clientY: 100 }] })
    fireEvent.touchEnd(window, { changedTouches: [{ clientX: 130, clientY: 104 }] })
    expect(await screen.findByRole('heading', { name: '已保存的应用自动化' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    fireEvent.click(await screen.findByRole('button', { name: /新建 \/ 录制工作流/ }))
    expect(await screen.findByTestId('workflow-recorder-card')).toBeVisible()
    expect(screen.queryByTestId('workflow-list')).toBeNull()
  })

  it('手动编排和重新框选按真实来源返回，保留节点调整且不会进入空的成品详情', async () => {
    await openAutomation('运行控制与规则')
    fireEvent.click(screen.getByRole('button', { name: /新建 \/ 录制工作流/ }))
    fireEvent.change(await screen.findByLabelText('录制目标应用'), { target: { value: 'com.example.app' } })
    fireEvent.click(screen.getByRole('button', { name: '手动编排' }))
    fireEvent.change(await screen.findByLabelText('步骤 1 标题'), { target: { value: '查找首页' } })
    fireEvent.click(screen.getByRole('button', { name: '重新框选识别区域' }))
    expect(await screen.findByRole('heading', { name: '副屏画布' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    expect(await screen.findByLabelText('步骤 1 标题')).toHaveValue('查找首页')
    fireEvent.touchStart(window, { touches: [{ clientX: 6, clientY: 120 }] })
    fireEvent.touchEnd(window, { changedTouches: [{ clientX: 150, clientY: 122 }] })
    expect(await screen.findByRole('heading', { name: '新建 / 录制工作流' })).toBeVisible()
    expect(bridge.saveAutomationWorkflow).not.toHaveBeenCalled()
  })

  it('无障碍与白名单页放服务说明、白名单与验证密码', async () => {
    await openAutomation('无障碍与白名单')
    expect(await screen.findByRole('heading', { name: '无障碍应用自动化' })).toBeVisible()
    expect(screen.getByRole('switch', { name: '启用无障碍白名单限制' })).toBeVisible()
    expect(screen.getByRole('button', { name: '保存白名单' })).toBeVisible()
    expect(screen.getByRole('heading', { name: '白名单验证密码' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: '自动化总开关' })).toBeNull()
  })

  it('目标应用副屏页放副屏状态', async () => {
    await openAutomation('目标应用副屏')
    expect(await screen.findByRole('heading', { name: '副屏状态' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: '自动化总开关' })).toBeNull()
  })

  it('三级页的返回键回到自动化二级页', async () => {
    await openAutomation('无障碍与白名单')
    await screen.findByRole('heading', { name: '无障碍应用自动化' })
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    expect(await screen.findByRole('heading', { name: '自动化', level: 1 })).toBeVisible()
    expect(screen.queryByRole('heading', { name: '无障碍应用自动化' })).toBeNull()
  })
})
