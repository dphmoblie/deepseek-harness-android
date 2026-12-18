import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { beforeEachAppTest, bridge } from '../__tests__/appTestHarness'
import { createBrowserBridge } from '../platform/browser'
import { SystemAssistantSettings } from './SystemAssistantSettings'

vi.mock('../platform/native', () => ({ runtimeBridge: bridge }))

beforeEach(beforeEachAppTest)

const props = { running: true, overlay: { enabled: true, canDrawOverlays: true, serviceActive: true }, onOpenOverlay: vi.fn() }

it('不支持角色时仍可尝试系统设置，失败给出手动路径且不显示原始错误', async () => {
  bridge.getSystemAssistantState.mockResolvedValue('unavailable')
  bridge.openSystemAssistantSettings.mockRejectedValue(new Error('私有信息'))
  render(<SystemAssistantSettings {...props} />)
  expect(await screen.findByText('系统未提供助理角色')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '前往系统设置选择助理' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('请在系统设置中搜索')
  expect(screen.queryByText(/私有信息/)).toBeNull()
})

it('角色读取失败或过期时不误报已设为默认，也不覆盖较新的读数', async () => {
  let resolveOld!: (status: string) => void
  const oldRead = new Promise<string>(resolve => { resolveOld = resolve })
  bridge.getSystemAssistantState.mockReturnValueOnce(oldRead)
  bridge.getSystemAssistantState.mockRejectedValueOnce(new Error('不可访问'))
  render(<SystemAssistantSettings {...props} />)
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  expect(await screen.findByText('暂时无法确认')).toBeVisible()
  await act(async () => {
    resolveOld('default')
    await oldRead
  })
  expect(screen.queryByText('已设为默认')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  expect(await screen.findByText('未设为默认')).toBeVisible()
})

it('浏览器预览不模拟授权，不提供无效系统跳转', async () => {
  bridge.getSystemAssistantState.mockImplementation(createBrowserBridge().getSystemAssistantState)
  render(<SystemAssistantSettings {...props} />)
  expect(await screen.findByText('仅限安卓设备')).toBeVisible()
  expect(screen.queryByRole('button', { name: /选择助理|更改默认助理/ })).toBeNull()
})

it('用户手动切回默认助理并回到前台时，状态切为已设为默认并清除旧跳转错误', async () => {
  bridge.getSystemAssistantState.mockResolvedValueOnce('other').mockResolvedValueOnce('default')
  bridge.openSystemAssistantSettings.mockRejectedValueOnce(new Error('no chooser'))
  render(<SystemAssistantSettings {...props} />)
  expect(await screen.findByText('未设为默认')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '前往系统设置选择助理' }))
  expect(await screen.findByRole('alert')).toBeVisible()

  fireEvent(window, new Event('focus'))
  expect(await screen.findByText('已设为默认')).toBeVisible()
  expect(screen.getByRole('button', { name: '更改默认助理' })).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('按运行与悬浮球状态如实展示入口标签，点击跳转到悬浮球设置', async () => {
  bridge.getSystemAssistantState.mockResolvedValue('default')
  const onOpenOverlay = vi.fn()
  const { rerender } = render(
    <SystemAssistantSettings running={false} overlay={null} onOpenOverlay={onOpenOverlay} />,
  )
  expect(await screen.findByText('已设为默认')).toBeVisible()
  expect(screen.getByText('未运行')).toBeVisible()
  expect(screen.getByRole('button', { name: /后台保活与悬浮球/ })).toHaveTextContent('暂时无法确认')

  rerender(
    <SystemAssistantSettings
      running={true}
      overlay={{ enabled: false, canDrawOverlays: true, serviceActive: false }}
      onOpenOverlay={onOpenOverlay}
    />,
  )
  expect(screen.getByRole('button', { name: /后台保活与悬浮球/ })).toHaveTextContent('未开启')

  rerender(
    <SystemAssistantSettings
      running={true}
      overlay={{ enabled: true, canDrawOverlays: false, serviceActive: false }}
      onOpenOverlay={onOpenOverlay}
    />,
  )
  expect(screen.getByRole('button', { name: /后台保活与悬浮球/ })).toHaveTextContent('未运行')

  fireEvent.click(screen.getByRole('button', { name: /后台保活与悬浮球/ }))
  expect(onOpenOverlay).toHaveBeenCalledTimes(1)
})
