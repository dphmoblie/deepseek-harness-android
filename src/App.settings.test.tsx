import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Capacitor } from '@capacitor/core'
import { arriveAtSettingsHome } from './__tests__/appTestHarness'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachAppTest, bridge, chooseProvider, FOREGROUND_SERVICE_SETTLE_MS, notInstalledState, openSettingsPage, readyState, settings } from './__tests__/appTestHarness'
import type { ModelCatalogResult, OverlayBallState, RuntimeSettings, SettingsHarnessRestart } from './platform/types'

vi.mock('./platform/native', () => ({ runtimeBridge: bridge }))
vi.mock('./components/TerminalPanel', () => ({
  TerminalPanel: () => <div data-testid="terminal-panel" />,
}))

import { App } from './App'

/**
 * 触发一次「切到后台」：App 在页面隐藏时自动保存当前草稿。
 *
 * 页面上已经没有手动保存按钮，用例里凡是要断言载荷的地方都走这个入口 ——
 * 与用户真正会做的动作一致（离开页面或切后台）。
 */
async function pressSave(): Promise<void> {
  await act(async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await Promise.resolve()
    // 只还原状态，不再发一次 visibilitychange：否则 App 会把可见事件当成『回前台』去重读设置，
    // 用夹具里的旧值覆盖刚保存的结果（真机上原生会回已落盘值，不会出现这个问题）。
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })
}

/**
 * 设置区：悬浮球开关的运行状态复核，以及「未保存的输入必须活到保存为止」这条草稿契约。
 *
 * 从原来的单文件 `App.test.tsx` 按 view 拆出（登记册 5.6-J）。
 * 这两组共用同一套前提（进入二级页会重读设置、切页卸载的是页而不是草稿），
 * 放在一起才能一眼看出「重读」与「草稿」的相互作用。
 */
describe('悬浮球设置', () => {
  beforeEach(beforeEachAppTest)

  it('未授予系统权限时开关不可用并给出引导入口', async () => {
    // 权限未授予时不能给一个点了没反应的开关：必须禁用并给出「去开启」的入口。
    bridge.getOverlayBallState.mockResolvedValue({ enabled: false, canDrawOverlays: false, serviceActive: false })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    expect(await screen.findByText('悬浮球')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: /悬浮球/ })).toBeDisabled()
    // 「系统权限已关闭」只在设置里记着开启时才出现：这里设置是关着的，不能只因为没权限就报它。
    expect(screen.queryByText('系统权限已关闭')).not.toBeInTheDocument()

    // 文案以源码中的当前写法为准（界面润色把「去系统设置开启」改成了「前往系统设置开启」）。
    fireEvent.click(screen.getByRole('button', { name: '前往系统设置开启' }))
    await waitFor(() => expect(bridge.openOverlaySettings).toHaveBeenCalledTimes(1))
  })

  it('开启悬浮球立即独立保存，不需要离开页面', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    const toggle = screen.getByRole('switch', { name: /悬浮球/ })
    fireEvent.click(toggle)
    await waitFor(() => expect(bridge.setOverlayBallEnabled).toHaveBeenCalledWith(true))
    await waitFor(() => expect(toggle).toBeChecked())
    expect(toggle).toBeEnabled()
    expect(bridge.saveSettings).not.toHaveBeenCalled()
    await pressSave()
    expect(bridge.saveSettings).not.toHaveBeenCalled()
  })

  it('悬浮球保存失败保持原开关并允许重试', async () => {
    bridge.setOverlayBallEnabled.mockRejectedValueOnce(new Error('无法保存悬浮球设置'))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    const toggle = screen.getByRole('switch', { name: /悬浮球/ })
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(await screen.findByText('无法保存悬浮球设置')).toBeVisible()
    expect(screen.queryByText(/设备没有在预期时间内响应/)).toBeNull()
    expect(toggle).not.toBeChecked()
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle).toBeChecked())
    expect(bridge.setOverlayBallEnabled).toHaveBeenCalledTimes(2)
  })

  it('再次打开应用沿用已保存的悬浮球开关', async () => {
    const first = render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    fireEvent.click(screen.getByRole('switch', { name: /悬浮球/ }))
    await waitFor(() => expect(screen.getByRole('switch', { name: /悬浮球/ })).toBeChecked())
    first.unmount()

    bridge.getSettings.mockResolvedValue({ ...settings, overlayBallEnabled: true })
    bridge.getOverlayBallState.mockResolvedValue({ enabled: true, canDrawOverlays: true, serviceActive: true })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    expect(screen.getByRole('switch', { name: /悬浮球/ })).toBeChecked()
    expect(bridge.setOverlayBallEnabled).toHaveBeenCalledTimes(1)
  })

  it('独立保存悬浮球不会提交其它草稿，整页保存不重放开关', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    fireEvent.click(screen.getByRole('switch', { name: /后台保活 Harness/ }))
    fireEvent.click(screen.getByRole('switch', { name: /悬浮球/ }))
    await waitFor(() => expect(screen.getByRole('switch', { name: /悬浮球/ })).toBeChecked())
    expect(screen.getByRole('switch', { name: /后台保活 Harness/ })).toBeChecked()
    expect(bridge.saveSettings).not.toHaveBeenCalled()
    await pressSave()
    expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ keepRuntimeInBackground: true }))
    expect(bridge.saveSettings.mock.calls[0][0]).not.toHaveProperty('overlayBallEnabled')
  })

  it('关闭悬浮球后忽略此前启动复核的迟到失败', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<App />)
      await arriveAtSettingsHome()
      await openSettingsPage('运行与网络', '后台保活与悬浮球')
      const toggle = screen.getByRole('switch', { name: /悬浮球/ })
      fireEvent.click(toggle)
      await waitFor(() => expect(toggle).toBeChecked())

      let resolveRecheck!: (value: OverlayBallState) => void
      bridge.getOverlayBallState.mockImplementationOnce(() => new Promise<OverlayBallState>(resolve => { resolveRecheck = resolve }))
      await act(async () => { await vi.advanceTimersByTimeAsync(FOREGROUND_SERVICE_SETTLE_MS + 100) })
      expect(resolveRecheck).toBeTypeOf('function')
      fireEvent.click(toggle)
      await waitFor(() => expect(toggle).not.toBeChecked())
      await act(async () => {
        resolveRecheck({ enabled: true, canDrawOverlays: true, serviceActive: false })
        await Promise.resolve()
      })
      expect(toggle).not.toBeChecked()
      expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('开关已开启但系统权限被撤销时如实显示原因', async () => {
    // 设置里记着开启，但系统权限没了：必须把原因说出来，而不是静默失效。
    bridge.getSettings.mockResolvedValue({ ...settings, overlayBallEnabled: true })
    bridge.getOverlayBallState.mockResolvedValue({ enabled: true, canDrawOverlays: false, serviceActive: false })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    expect(await screen.findByText(/系统权限已关闭/)).toBeInTheDocument()
  })

  it('系统权限被撤销但开关已开启时，仍可在应用内把它关掉', async () => {
    // 禁用只用于防「未授权时误开」：已开状态下权限消失时必须允许关闭，
    // 否则用户只能先去系统设置重新授权，才能回来关掉这个已经失效的功能。
    bridge.getSettings.mockResolvedValue({ ...settings, overlayBallEnabled: true })
    bridge.getOverlayBallState.mockResolvedValue({ enabled: true, canDrawOverlays: false, serviceActive: false })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    const toggle = await screen.findByRole('switch', { name: /悬浮球/ })
    await waitFor(() => expect(toggle).toBeChecked())
    expect(toggle).toBeEnabled()

    fireEvent.click(toggle)
    await waitFor(() => expect(toggle).not.toBeChecked())
    expect(bridge.setOverlayBallEnabled).toHaveBeenCalledWith(false)
    expect(bridge.saveSettings).not.toHaveBeenCalled()
  })

  it('进入设置二级页时重新读取设置，避免草稿把原生侧改动覆盖回去', async () => {
    // 用户可能刚用悬浮球菜单在原生侧关掉了球：不重读设置的话，进设置页看到的是旧值，
    // 一保存就把菜单的关闭动作覆盖回去。挂载读一次、进入设置页再读一次。
    bridge.getSettings.mockResolvedValueOnce({ ...settings })
    bridge.getSettings.mockResolvedValueOnce({ ...settings, overlayBallEnabled: true })
    bridge.getOverlayBallState.mockResolvedValueOnce({ enabled: false, canDrawOverlays: true, serviceActive: false })
    bridge.getOverlayBallState.mockResolvedValue({ enabled: true, canDrawOverlays: true, serviceActive: true })
    render(<App />)
  await arriveAtSettingsHome()
    expect(bridge.getSettings).toHaveBeenCalledTimes(1)

    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    await waitFor(() => expect(bridge.getSettings).toHaveBeenCalledTimes(2))
    // 重读的结果必须真的进到开关上，而不只是多调了一次桥方法。
    await waitFor(() => expect(screen.getByRole('switch', { name: /悬浮球/ })).toBeChecked())
  })

  it('开启悬浮球但前台服务没起来时弹窗给出系统限制指引', async () => {
    // 本用例要等应用侧 1.5 秒的「前台服务宽限期复核」（App.tsx 的 recheckForegroundServiceAfterSettle）。
    // 真实等待会吃掉单条用例 5 秒预算里的一大半，登记册 5.6-J 记下的那次超时 flake 正是这一档；
    // 改成假时钟后由用例自己把时间推过宽限期，断言点不再随机器负载漂移。
    // shouldAdvanceTime 必须开着：本仓库没开 vitest globals，RTL 的 waitFor 认不出 jest 假定时器，
    // 假时钟不随真实时间前进就会把 waitFor 挂到用例超时（这也是仓库里既有假定时器用例的写法）。
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      bridge.getSettings.mockResolvedValue({ ...settings, overlayBallEnabled: true })
      bridge.setOverlayBallEnabled.mockImplementation((enabled: boolean) => Promise.resolve({ enabled, canDrawOverlays: true, serviceActive: false }))
      // 权限已授予、开关已是开启状态，但悬浮球前台服务没有运行：以原生状态为准。
      bridge.getOverlayBallState.mockResolvedValue({ enabled: true, canDrawOverlays: true, serviceActive: false })
      render(<App />)

      fireEvent.click(await screen.findByRole('button', { name: '打开应用设置' }))
      await openSettingsPage('运行与网络', '后台保活与悬浮球')

      const toggle = await screen.findByRole('switch', { name: /悬浮球/ })
      fireEvent.click(toggle)
      await waitFor(() => expect(toggle).not.toBeChecked())
      fireEvent.click(toggle)
      await waitFor(() => expect(bridge.setOverlayBallEnabled).toHaveBeenLastCalledWith(true))
      // 悬浮球前台服务同样是异步拉起的：等宽限期后按原生状态复核，确认仍未运行才弹窗。
      await act(async () => { await vi.advanceTimersByTimeAsync(FOREGROUND_SERVICE_SETTLE_MS + 100) })
      // 不是权限缺失（canDrawOverlays 为真）：按厂商后台拦截给出自启动 / 省电策略指引与跳转入口。
      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveTextContent('前台服务被系统拦截')
      expect(dialog).toHaveTextContent('悬浮球')
      expect(dialog).toHaveTextContent('自启动')
      // 悬浮球这一档同样要覆盖 ColorOS 与 OriginOS 的入口，不能只写 HyperOS 的菜名。
      expect(dialog).toHaveTextContent('ColorOS')
      expect(dialog).toHaveTextContent('OriginOS')
      fireEvent.click(screen.getByRole('button', { name: /打开应用详情页/ }))
      await waitFor(() => expect(bridge.openApplicationSettings).toHaveBeenCalledTimes(1))
    } finally {
      vi.useRealTimers()
    }
  })

  it('进入设置时先读取最新值，再允许编辑，避免迟到响应覆盖输入', async () => {
    render(<App />)
  await arriveAtSettingsHome()
    let resolveSettings!: (value: RuntimeSettings) => void
    bridge.getSettings.mockImplementationOnce(() => new Promise<RuntimeSettings>(resolve => { resolveSettings = resolve }))

    fireEvent.click(screen.getByRole('button', { name: /外观与显示/ }))
    expect(screen.getByText('正在读取设置')).toBeVisible()
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()

    await act(async () => {
      resolveSettings({ ...settings, terminalFontSize: 16 })
      await Promise.resolve()
    })
    // 「外观与显示」二级页只摆入口，字号在三级页「显示与配色」里。
    fireEvent.click(await screen.findByRole('button', { name: /显示与配色/ }))
    const slider = await screen.findByRole('slider', { name: /字号/ })
    expect(slider).toHaveValue('16')
    fireEvent.change(slider, { target: { value: '18' } })
    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ terminalFontSize: 18 })))
  })

  it('设置重读失败时允许重试且不能保存旧快照', async () => {
    render(<App />)
  await arriveAtSettingsHome()
    bridge.getSettings.mockRejectedValueOnce(new Error('read failed'))
    fireEvent.click(screen.getByRole('button', { name: /运行与网络/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取最新设置，请重试')
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('heading', { name: '运行与网络', level: 1 })).toBeVisible()
  })

  it('页内用菜单隐藏悬浮球后，保存其他草稿不会重新开启它', async () => {
    bridge.getSettings.mockResolvedValue({ ...settings, overlayBallEnabled: true })
    bridge.getOverlayBallState.mockResolvedValue({ enabled: true, canDrawOverlays: true, serviceActive: true })
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')
    const slider = screen.getByRole('slider', { name: /字号/ })
    fireEvent.change(slider, { target: { value: '19' } })

    bridge.getOverlayBallState.mockResolvedValue({ enabled: false, canDrawOverlays: true, serviceActive: false })
    await act(async () => {
      fireEvent.focus(window)
      await Promise.resolve()
    })
    expect(slider).toHaveValue('19')
    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith({ ...settings, terminalFontSize: 19 }))
  })

  it('菜单关闭后即使还没收到轮询结果，也不会提交旧的悬浮球开关值', async () => {
    bridge.getSettings.mockResolvedValue({ ...settings, overlayBallEnabled: true })
    bridge.getOverlayBallState.mockResolvedValue({ enabled: true, canDrawOverlays: true, serviceActive: true })
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    expect(screen.getByRole('switch', { name: /悬浮球/ })).toBeChecked()
    bridge.getOverlayBallState.mockResolvedValue({ enabled: false, canDrawOverlays: true, serviceActive: false })
    // 没有编辑项时不应为了“保存”而提交旧的悬浮球开关值。
    expect(bridge.saveSettings).not.toHaveBeenCalled()
  })

  it('悬浮球保存期间保持开关禁用，不受迟到读取覆盖', async () => {
    let resolveWrite!: (value: OverlayBallState) => void
    bridge.setOverlayBallEnabled.mockImplementationOnce(() => new Promise<OverlayBallState>(resolve => { resolveWrite = resolve }))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    const toggle = screen.getByRole('switch', { name: /悬浮球/ })
    let resolveRead!: (value: OverlayBallState) => void
    bridge.getOverlayBallState.mockImplementationOnce(() => new Promise<OverlayBallState>(resolve => { resolveRead = resolve }))
    await act(async () => { fireEvent.focus(window); await Promise.resolve() })
    fireEvent.click(toggle)
    expect(toggle).toBeDisabled()
    await act(async () => { resolveWrite({ enabled: true, canDrawOverlays: true, serviceActive: true }); await Promise.resolve() })
    await act(async () => { resolveRead({ enabled: false, canDrawOverlays: true, serviceActive: false }); await Promise.resolve() })
    expect(toggle).toBeChecked()
    expect(toggle).toBeEnabled()
    expect(bridge.saveSettings).not.toHaveBeenCalled()
  })

  it('悬浮球查询失败显示未知状态，重试成功后恢复权限状态', async () => {
    bridge.getSettings.mockResolvedValue({ ...settings, overlayBallEnabled: true })
    bridge.getOverlayBallState.mockRejectedValue(new Error('overlay read failed'))
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    expect(screen.getByRole('alert')).toHaveTextContent('无法读取悬浮球状态，正在重试')
    expect(screen.queryByText('系统权限已关闭')).toBeNull()
    expect(screen.queryByRole('button', { name: '前往系统设置开启' })).toBeNull()
    const toggle = screen.getByRole('switch', { name: /悬浮球/ })
    expect(toggle).toBeChecked()
    expect(toggle).toBeEnabled()

    bridge.getOverlayBallState.mockResolvedValue({ enabled: true, canDrawOverlays: true, serviceActive: true })
    await act(async () => {
      fireEvent.focus(window)
      await Promise.resolve()
    })
    expect(screen.queryByText('无法读取悬浮球状态，正在重试')).toBeNull()
    expect(screen.getByText('点按打开快捷菜单，长按呼出对话小窗')).toBeVisible()
  })

  it('保存成功后悬浮球查询失败不会误报保存失败', async () => {
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')
    bridge.getOverlayBallState.mockRejectedValue(new Error('overlay read failed'))
    fireEvent.change(screen.getByRole('slider', { name: /字号/ }), { target: { value: '20' } })
    await pressSave()
    expect(await screen.findByText('设置已保存，但部分状态暂时无法确认，请稍后重试')).toBeVisible()
    expect(screen.queryByText('overlay read failed')).toBeNull()
    expect(screen.getByRole('slider', { name: /字号/ })).toHaveValue('20')
  })

  it('保存成功后重启失败仍保留已保存设置并显示失败码', async () => {
    bridge.saveSettings.mockResolvedValueOnce({ ...settings, terminalFontSize: 20, restartErrorCode: 'HARNESS_START_FAILED' })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')
    bridge.getKeepAliveState.mockImplementationOnce(() => new Promise(() => {}))
    fireEvent.change(screen.getByRole('slider', { name: /字号/ }), { target: { value: '20' } })
    await pressSave()
    expect(await screen.findByText('设置已保存，但 Harness 重启失败（HARNESS_START_FAILED）')).toBeVisible()
    expect(screen.getByRole('slider', { name: /字号/ })).toHaveValue('20')
  })

  it('落盘后立即确认保存，慢重启的失败另行提示', async () => {
    let finishRestart!: (result: SettingsHarnessRestart) => void
    bridge.addSettingsHarnessRestartListener.mockImplementationOnce((listener: (result: SettingsHarnessRestart) => void) => {
      finishRestart = listener
      return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) })
    })
    bridge.saveSettings.mockResolvedValueOnce({ ...settings, terminalFontSize: 20, restartPending: true })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')
    fireEvent.change(screen.getByRole('slider', { name: /字号/ }), { target: { value: '20' } })
    await pressSave()
    expect(await screen.findByText('设置已保存')).toBeVisible()
    expect(screen.getByRole('slider', { name: /字号/ })).toHaveValue('20')

    act(() => finishRestart({ state: { ...readyState, phase: 'error' }, errorCode: 'HARNESS_START_TIMEOUT' }))
    expect(await screen.findByText('设置已保存，但 Harness 重启失败（HARNESS_START_TIMEOUT）')).toBeVisible()
  })

  it('重启期间保留可编辑草稿，完成后用最新值执行期间触发的保存', async () => {
    let finishRestart!: (result: SettingsHarnessRestart) => void
    bridge.addSettingsHarnessRestartListener.mockImplementationOnce((listener: (result: SettingsHarnessRestart) => void) => {
      finishRestart = listener
      return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) })
    })
    bridge.saveSettings.mockResolvedValueOnce({ ...settings, terminalFontSize: 20, restartPending: true })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')
    const slider = screen.getByRole('slider', { name: /字号/ })
    fireEvent.change(slider, { target: { value: '20' } })
    await pressSave()
    expect(await screen.findByText('设置已保存')).toBeVisible()

    expect(slider).toBeEnabled()
    fireEvent.change(slider, { target: { value: '21' } })
    await pressSave()
    fireEvent.change(slider, { target: { value: '22' } })
    expect(slider).toHaveValue('22')
    expect(bridge.saveSettings).toHaveBeenCalledTimes(1)

    act(() => finishRestart({ state: { ...readyState, phase: 'running' } }))
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledTimes(2))
    expect(bridge.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ terminalFontSize: 22 }))
  })

  it('后台保存失败时保留草稿，等用户再次触发保存', async () => {
    bridge.saveSettings.mockRejectedValueOnce(new Error('write failed'))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')
    const slider = screen.getByRole('slider', { name: /字号/ })
    fireEvent.change(slider, { target: { value: '20' } })
    await pressSave()
    expect(await screen.findByText('write failed')).toBeVisible()
    expect(bridge.saveSettings).toHaveBeenCalledTimes(1)
    expect(slider).toHaveValue('20')

    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledTimes(2))
    expect(bridge.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ terminalFontSize: 20 }))
  })

  it('重启完成事件先于保存回包时立即恢复后续保存', async () => {
    let finishRestart!: (result: SettingsHarnessRestart) => void
    let finishSave!: (result: RuntimeSettings & { restartPending: true }) => void
    bridge.addSettingsHarnessRestartListener.mockImplementationOnce((listener: (result: SettingsHarnessRestart) => void) => {
      finishRestart = listener
      return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) })
    })
    bridge.saveSettings.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve }))

    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')
    const slider = screen.getByRole('slider', { name: /字号/ })
    fireEvent.change(slider, { target: { value: '20' } })
    await pressSave()

    await act(() => {
      finishRestart({ state: { ...readyState, phase: 'running' } })
      finishSave({ ...settings, terminalFontSize: 20, restartPending: true })
      return Promise.resolve()
    })
    fireEvent.change(slider, { target: { value: '21' } })
    await pressSave()
    expect(bridge.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ terminalFontSize: 21 }))
  })

  it('主题页的字号落到整个壳子的根字号上', async () => {
    document.documentElement.style.removeProperty('--app-font-scale')
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')
    // 夹具默认字号就是基准值，挂载后应写回中性系数 1：不设置的人看到的是原来的界面。
    await waitFor(() => expect(document.documentElement.style.getPropertyValue('--app-font-scale')).toBe('1'))

    fireEvent.change(screen.getByRole('slider', { name: /字号/ }), { target: { value: '21' } })
    // 21 / 14 = 1.5：字号一动，壳子里以 rem 写的字号整体跟着变。
    await waitFor(() => expect(document.documentElement.style.getPropertyValue('--app-font-scale')).toBe('1.5'))
  })

  it('悬浮球独立保存成功不依赖后续查询', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    fireEvent.click(screen.getByRole('switch', { name: /悬浮球/ }))
    await waitFor(() => expect(screen.getByRole('switch', { name: /悬浮球/ })).toBeChecked())
    bridge.getOverlayBallState.mockRejectedValue(new Error('overlay read failed'))
    await act(async () => { fireEvent.focus(window); await Promise.resolve() })
    expect(screen.getByRole('switch', { name: /悬浮球/ })).toBeChecked()
    expect(bridge.saveSettings).not.toHaveBeenCalled()
  })

})

/**
 * 未保存的输入（典型是刚输入的 API Key）必须活到用户保存为止。
 *
 * 设置首页与五个二级页是不同组件，草稿原先存在页内、切页即随卸载消失；
 * 而重读设置又会用落盘值整体覆盖草稿 —— 两条路都会让用户「输入完做点别的，数据就没了」。
 */
describe('设置草稿与未保存的输入', () => {
  beforeEach(beforeEachAppTest)

  /**
   * 从设置页逐层退回设置首页；屏幕内返回按钮走历史回退，视图切换在 popstate 之后生效。
   *
   * 三级页（「主题」下的「字号与配色」之类）要退两次：先回二级页、再回首页。
   * 每退一层都以「一级标题换掉了」为信号，否则连点两下会和 popstate 的渲染打架。
   */
  async function backToSettingsHome(): Promise<void> {
    for (let depth = 0; depth < 3; depth += 1) {
      const heading = screen.getByRole('heading', { level: 1 })
      if (heading.textContent === '设置') return
      fireEvent.click(await screen.findByRole('button', { name: /返回上一级|返回设置/ }))
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).not.toBe(heading.textContent))
    }
    await screen.findByRole('heading', { name: '设置' })
  }

  it('区分 Harness 网页凭据与应用凭据，网页凭据不会显示为可由管理端清除', async () => {
    bridge.getSettings.mockResolvedValue({
      ...settings,
      configuredModelProviders: [],
      harnessConfiguredModelProviders: ['openai'],
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('模型与密钥')
    await chooseProvider('OpenAI')

    expect(screen.getByLabelText(/OpenAI API Key/)).toHaveAttribute('placeholder', '已在 Harness 中配置，留空保持不变')
    expect(screen.queryByRole('button', { name: '清除密钥' })).toBeNull()
  })

  it('模型供应商页提供 DeepSeek 账号登录入口，不要求先填 API Key', async () => {
    bridge.getSettings.mockResolvedValue({
      ...settings,
      configuredModelProviders: [],
      deepSeekAccountConfigured: false,
    })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.click(screen.getByRole('button', { name: '登录 DeepSeek 账号' }))
    await waitFor(() => expect(bridge.openHarness).toHaveBeenCalledTimes(1))
  })

  it.each([
    { name: '未安装', runtime: notInstalledState },
    { name: '正在安装', runtime: { ...readyState, phase: 'extracting' as const } },
    { name: '正在停止', runtime: { ...readyState, phase: 'stopping' as const } },
  ])('$name 时模型页不允许启动账号登录或绕过凭据入口', async ({ runtime }) => {
    bridge.getState.mockResolvedValue(runtime)
    bridge.getSettings.mockResolvedValue({ ...settings, configuredModelProviders: [] })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    const login = screen.getByRole('button', { name: '登录 DeepSeek 账号' })
    const bypass = screen.getByRole('button', { name: '已在 Harness 内配置，直接进入' })
    expect(login).toBeDisabled()
    expect(bypass).toBeDisabled()
    fireEvent.click(login)
    fireEvent.click(bypass)
    expect(bridge.startHarness).not.toHaveBeenCalled()
    expect(bridge.openHarness).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  /**
   * 「离开这一页就保存」不应有可见副作用。
   *
   * 用户没有点保存就去了别的页：写盘由后台完成，回来后输入框必须还能编辑、值也还在。
   * 一旦离开页面时把草稿连同密钥一起丢掉，用户看到的就是「什么都还没做，输入没了」。
   */
  it('离开页面触发的保存不禁用输入框，回来后刚输入的密钥还在', async () => {
    bridge.getSettings.mockResolvedValue({ ...settings, overlayBallEnabled: false })
    bridge.getOverlayBallState.mockResolvedValue({ enabled: false, canDrawOverlays: true, serviceActive: false })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    const keyInput = screen.getByLabelText(/DeepSeek API Key/)
    fireEvent.change(keyInput, { target: { value: 'unit-test-pending-key' } })
    // 输入期间一次都不落盘。
    expect(bridge.saveSettings).not.toHaveBeenCalled()

    // 切到别的设置页：这一次离开会替用户保存。
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      providerApiKeys: { deepseek: 'unit-test-pending-key' },
    })))

    await openSettingsPage('模型与密钥')
    const back = screen.getByLabelText(/DeepSeek API Key/)
    expect(back).toBeEnabled()
    expect(back).toHaveValue('unit-test-pending-key')
  })

  it('切到后台触发的保存不禁用编辑，也不清空刚输入的密钥', async () => {
    let resolveSave!: (value: RuntimeSettings) => void
    const custom = {
      id: 'custom-1', name: 'Gateway', api: 'openai-completions' as const, baseUrl: 'https://gateway.example.invalid/v1',
      models: [{ id: 'local-model', name: 'Local Model', contextWindow: 131072, maxTokens: 8192 }],
    }
    bridge.getSettings.mockResolvedValue({ ...settings, customModelProviders: [custom] })
    bridge.saveSettings.mockImplementationOnce(() => new Promise<RuntimeSettings>(resolve => { resolveSave = resolve }))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: 'unit-test-save-key' } })
    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledTimes(1), { timeout: 2000 })

    // 后台保存在途：输入控件必须仍可编辑，刚输入的字符也不能被清掉。
    expect(screen.getByLabelText(/DeepSeek API Key/)).toBeEnabled()
    expect(screen.getByLabelText(/DeepSeek API Key/)).toHaveValue('unit-test-save-key')
    expect(screen.getByLabelText(/Gateway API Key/)).toBeEnabled()
    expect(screen.getByLabelText('供应商名称')).toBeEnabled()

    await act(async () => { resolveSave({ ...settings, customModelProviders: [custom] }); await Promise.resolve() })
    await waitFor(() => expect(screen.getByLabelText(/DeepSeek API Key/)).toBeEnabled())
    expect(screen.getByLabelText(/Gateway API Key/)).toBeEnabled()
  })

  it('旧保存完成后补写忙碌期间离页的最新草稿', async () => {
    let resolveFirst!: (value: RuntimeSettings) => void
    bridge.saveSettings.mockImplementationOnce(() => new Promise<RuntimeSettings>(resolve => { resolveFirst = resolve }))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')

    fireEvent.change(screen.getByRole('slider', { name: /字号/ }), { target: { value: '18' } })
    await backToSettingsHome()
    expect(bridge.saveSettings).toHaveBeenCalledTimes(1)
    expect(bridge.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ terminalFontSize: 18 }))

    await openSettingsPage('外观与显示', '显示与配色')
    fireEvent.change(screen.getByRole('slider', { name: /字号/ }), { target: { value: '20' } })
    await backToSettingsHome()
    expect(bridge.saveSettings).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveFirst({ ...settings, terminalFontSize: 18 })
      await Promise.resolve()
    })
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ terminalFontSize: 20 })))
    expect(bridge.saveSettings).toHaveBeenCalledTimes(2)
  })

  it('模型页只列已配置的供应商，未配置的模板在「添加其他供应商」三级页里', async () => {
    bridge.getSettings.mockResolvedValue({
      ...settings,
      configuredModelProviders: ['deepseek'],
      harnessConfiguredModelProviders: ['openai'],
    })
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    // 二级页：只有已配置的两家。七家全列出来正是用户报的「一屏全是未配置」。
    const list = screen.getByRole('list', { name: '已配置的供应商' })
    const row = (name: string): HTMLElement => within(list).getByText(name).closest('.provider-status-row') as HTMLElement
    expect(row('DeepSeek')).toHaveTextContent('已配置')
    expect(row('OpenAI')).toHaveTextContent('已在 Harness 中配置')
    expect(within(list).queryByText('Anthropic')).toBeNull()
    expect(within(list).getAllByRole('button')).toHaveLength(2)
    expect(within(list).getByRole('button', { name: /^DeepSeek / })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('combobox', { name: '供应商' })).not.toBeInTheDocument()

    // 三级页：没配置的模板集中在这里；点一家就回到模型页并展开它的密钥输入框。
    fireEvent.click(screen.getByRole('button', { name: /添加内置供应商/ }))
    const addList = await screen.findByRole('list', { name: '可添加的供应商' })
    expect(within(addList).queryByText('DeepSeek')).toBeNull()
    expect(within(addList).queryByText('OpenAI')).toBeNull()
    expect(within(addList).getAllByRole('button')).toHaveLength(6)
    fireEvent.click(within(addList).getByRole('button', { name: /^Anthropic / }))

    expect(await screen.findByLabelText(/Anthropic API Key/)).toBeVisible()
    // 刚挑中的那家还没配置，但它必须留在页面上可编辑。
    expect(await screen.findByRole('heading', { name: '模型与密钥' })).toBeVisible()
    expect(bridge.saveSettings).not.toHaveBeenCalled()
  })

  it.each([false, true])('未保存草稿时刷新账号状态（原状态 %s），保留密钥输入', async (signedIn) => {
    bridge.getSettings.mockResolvedValue({ ...settings, deepSeekAccountConfigured: signedIn })
    bridge.saveSettings.mockImplementation(() => new Promise<RuntimeSettings>(() => {}))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: 'unit-test-unsaved-key' } })
    bridge.getSettings.mockResolvedValue({ ...settings, deepSeekAccountConfigured: !signedIn })
    fireEvent.focus(window)

    await screen.findByRole('button', { name: signedIn ? '登录 DeepSeek 账号' : '打开 Harness 管理账号' })
    expect(screen.getByLabelText(/DeepSeek API Key/)).toHaveValue('unit-test-unsaved-key')
  })

  it('前台刷新会更新 Harness 网页凭据状态，同时保留未保存的密钥草稿', async () => {
    bridge.getSettings.mockResolvedValue({
      ...settings,
      harnessConfiguredModelProviders: [],
    })
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    await chooseProvider('Anthropic')
    fireEvent.change(screen.getByLabelText(/Anthropic API Key/), { target: { value: 'unit-test-anthropic-key' } })
    await chooseProvider('OpenAI')
    expect(screen.getByLabelText(/OpenAI API Key/)).toHaveAttribute('placeholder', '输入 API Key')

    bridge.getSettings.mockResolvedValue({
      ...settings,
      harnessConfiguredModelProviders: ['openai'],
    })
    fireEvent.focus(window)

    await waitFor(() => expect(screen.getByLabelText(/OpenAI API Key/))
      .toHaveAttribute('placeholder', '已在 Harness 中配置，留空保持不变'))
    await chooseProvider('Anthropic')
    expect(screen.getByLabelText(/Anthropic API Key/)).toHaveValue('unit-test-anthropic-key')
  })

  it('前台重读设置只刷新只读状态，不清空正在编辑的密钥', async () => {
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    await chooseProvider('OpenAI')
    fireEvent.change(screen.getByLabelText(/OpenAI API Key/), { target: { value: 'unit-test-openai-key' } })
    await pressSave()
    // 保存已经落盘：此刻草稿不再算「未保存」，后台刷新会走「干净草稿」那一支。
    await screen.findByText('设置已保存')

    // 回到前台（输入法弹起/收起也会引起窗口 focus 变化）重读设置：
    // 只该刷新只读的「已配置」状态，不能重建用户眼前这份草稿。
    bridge.getSettings.mockResolvedValue({ ...settings, harnessConfiguredModelProviders: ['openai'] })
    fireEvent.focus(window)

    await waitFor(() => expect(screen.getByLabelText(/OpenAI API Key/))
      .toHaveAttribute('placeholder', '已在 Harness 中配置，留空保持不变'))
    expect(screen.getByLabelText(/OpenAI API Key/)).toHaveValue('unit-test-openai-key')
  })

  it('已落盘的密钥不会在下一次离开页面时重复提交', async () => {
    bridge.getSettings.mockResolvedValue({ ...settings, overlayBallEnabled: false })
    bridge.getOverlayBallState.mockResolvedValue({ enabled: false, canDrawOverlays: true, serviceActive: false })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    await chooseProvider('OpenAI')
    fireEvent.change(screen.getByLabelText(/OpenAI API Key/), { target: { value: 'unit-test-openai-key' } })
    // 离开这一页：后台保存带上 openai 的密钥，并把它记为「已落盘」。
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ providerApiKeys: { openai: 'unit-test-openai-key' } })))
    await openSettingsPage('模型与密钥')

    // 再改一个凭据：这一轮只该带新的那一份，已落盘的 openai 不该被重传一遍。
    fireEvent.click(screen.getByRole('button', { name: /^DeepSeek / }))
    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: 'unit-test-deepseek-key' } })
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    await waitFor(() => expect(bridge.saveSettings.mock.calls.at(-1)?.[0])
      .toEqual(expect.objectContaining({ providerApiKeys: { deepseek: 'unit-test-deepseek-key' } })))
  })

  it('未保存的 API Key 在设置区内切页后仍然保留，并能随保存一起提交', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('模型与密钥')
    await chooseProvider('OpenAI')
    fireEvent.change(screen.getByLabelText(/OpenAI API Key/), { target: { value: 'unit-test-openai-key' } })
    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ providerApiKeys: { openai: 'unit-test-openai-key' } })))

    // 用户去别的设置页看一眼再回来：刚输入的密钥与正在编辑的供应商都必须还在。
    await backToSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')
    await backToSettingsHome()
    await openSettingsPage('模型与密钥')

    expect(screen.getByRole('button', { name: /^OpenAI / })).toHaveAttribute('aria-pressed', 'true')
    // 切页回来，本次会话输入过的密钥还在草稿里：框里是原文，下面一行掩码让人确认填进去了。
    expect(screen.getByLabelText(/OpenAI API Key/)).toHaveValue('unit-test-openai-key')
    expect(screen.getByText('已输入 unit-****-key')).toBeInTheDocument()
    // 刚刚提交过这份密钥：页面按「已配置」提示留空保持不变，而不是再让人以为一次都没填过。
    expect(screen.getByLabelText(/OpenAI API Key/)).toHaveAttribute('placeholder', '已配置，留空保持不变')

    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      ...settings,
      providerApiKeys: { openai: 'unit-test-openai-key' },
    })))
  })

  it('后台重读设置不会覆盖未保存的输入', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('外观与显示', '显示与配色')
    // 写盘一律挂起：切页时的自动保存不会结算，草稿因此始终是「脏」的 ——
    // 这样下面看到的 18 只能来自草稿，而不是恰好已经落盘。
    bridge.saveSettings.mockImplementation(() => new Promise<RuntimeSettings>(() => {}))
    fireEvent.change(screen.getByRole('slider', { name: /字号/ }), { target: { value: '18' } })

    // 进入每个设置二级页都会重读设置；这里让重读带回一个不同的落盘值（22）。
    bridge.getSettings.mockResolvedValue({ ...settings, terminalFontSize: 22 })
    await backToSettingsHome()
    await openSettingsPage('模型与密钥')
    await backToSettingsHome()
    await openSettingsPage('外观与显示', '显示与配色')

    // 重读照旧发生，但草稿是「脏」的：用户输到一半的值优先。
    expect(await screen.findByRole('slider', { name: /字号/ })).toHaveValue('18')
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ terminalFontSize: 18 }),
    ))
  })

  it('保存成功后密钥留在输入框里，重新进入页面也保留本次会话的输入', async () => {
    render(<App />)
  await arriveAtSettingsHome()
    // 原生侧只回传落盘后的设置：凭据字段不回显（真实桥接同样会把它剥掉）。
    bridge.saveSettings.mockImplementationOnce(() =>
      Promise.resolve({ ...settings, configuredModelProviders: ['openai'] }))

    await openSettingsPage('模型与密钥')
    await chooseProvider('OpenAI')
    fireEvent.change(screen.getByLabelText(/OpenAI API Key/), { target: { value: 'unit-test-openai-key' } })
    await pressSave()
    expect(await screen.findByText('设置已保存')).toBeVisible()

    // 「不回显」指的是重新进入页面时以落盘值为准，不是「打完字 0.8 秒就把输入框清空」：
    // 清空会把用户正在键入的内容吞掉，也让他分不清是保存成功还是输入丢了。
    const keyInput = screen.getByLabelText(/OpenAI API Key/)
    expect(keyInput).toHaveValue('unit-test-openai-key')
    expect(keyInput).toHaveAttribute('placeholder', '已配置，留空保持不变')

    // 保存完成后，同一份密钥不会因为再次渲染而重复提交。
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledTimes(1))

    // 重新进入本页：落盘字段按落盘值重建，本次会话输入过的密钥保留（界面上只显示掩码）。
    await backToSettingsHome()
    await openSettingsPage('模型与密钥')
    await chooseProvider('OpenAI')
    expect(screen.getByLabelText(/OpenAI API Key/)).toHaveValue('unit-test-openai-key')
    expect(screen.getByText('已输入 unit-****-key')).toBeInTheDocument()
  })

  it('离开设置区不再丢弃未保存的输入，回来仍是草稿里的值', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    // 写盘一直挂着不结算：这样「回来还在」只能来自草稿，而不是恰好已经落盘。
    bridge.saveSettings.mockImplementation(() => new Promise<RuntimeSettings>(() => {}))

    await openSettingsPage('外观与显示', '显示与配色')
    fireEvent.change(screen.getByRole('slider', { name: /字号/ }), { target: { value: '18' } })

    // 拿到对话页：它不属于设置区，草稿要活到进程结束，不能再在这里丢掉。
    const nav = document.querySelector('.bottom-navigation')
    if (!(nav instanceof HTMLElement)) throw new Error('底栏没有渲染出来')
    fireEvent.click(within(nav).getByRole('button', { name: '首页' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: '设置', level: 1 })).not.toBeInTheDocument())

    await openSettingsPage('外观与显示', '显示与配色')
    expect(await screen.findByRole('slider', { name: /字号/ })).toHaveValue('18')
  })

  it('底部按钮直接添加自定义供应商，字段与密钥在切页后同样保留', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('模型与密钥')
    const add = screen.getByRole('button', { name: '添加自定义供应商' })
    const section = screen.getByRole('region', { name: '模型供应商' })
    expect(section.lastElementChild?.lastElementChild).toBe(add)
    expect(screen.queryByLabelText('供应商名称')).not.toBeInTheDocument()
    fireEvent.click(add)
    expect(section.lastElementChild?.lastElementChild).toBe(add)
    fireEvent.change(screen.getByLabelText('供应商名称'), { target: { value: '本地网关' } })
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://gateway.example.invalid/v1' } })
    fireEvent.change(screen.getByLabelText(/本地网关 API Key/), { target: { value: 'sk-custom-gateway' } })
    // 必填的模型字段：表单本身会拦住缺项的提交，这两项属于同一个草稿。
    fireEvent.change(screen.getByLabelText('模型 ID'), { target: { value: 'local-model' } })
    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: 'Local Model' } })

    // 让切页触发的每一次后台保存都悬着：字段与密钥必须在页面重建后依然活下来。
    let resolveSave!: (value: RuntimeSettings) => void
    bridge.saveSettings.mockImplementation(() => new Promise<RuntimeSettings>(resolve => { resolveSave = resolve }))

    await backToSettingsHome()
    await openSettingsPage('运行与网络')
    await backToSettingsHome()
    await openSettingsPage('模型与密钥')

    expect(screen.queryByRole('combobox', { name: '供应商' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('供应商名称')).toHaveValue('本地网关')
    expect(screen.getByLabelText('Base URL')).toHaveValue('https://gateway.example.invalid/v1')
    // 保存还没结算就切了页：草稿仍在内存里，密钥输入因此保留。
    // 保存成功后的清空行为由「保存成功后草稿与落盘值重新同步」那条用例覆盖。
    // 掩码那一行也在这个 <label> 里，按前缀匹配才不会因为多了「已输入 …」而认不出来。
    expect(screen.getByLabelText(/本地网关 API Key/)).toHaveValue('sk-custom-gateway')

    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      customModelProviders: [
        expect.objectContaining({ id: 'custom-1', name: '本地网关', baseUrl: 'https://gateway.example.invalid/v1' }),
      ],
      customProviderApiKeys: { 'custom-1': 'sk-custom-gateway' },
    })))
    await act(async () => { resolveSave({
      ...settings,
      customModelProviders: [{ id: 'custom-1', name: '本地网关', api: 'openai-completions', baseUrl: 'https://gateway.example.invalid/v1', models: [{ id: 'local-model', name: 'Local Model', contextWindow: 131072, maxTokens: 8192 }] }],
      configuredCustomModelProviders: ['custom-1'],
    }); await Promise.resolve() })
  })

  it('进入模型页即可编辑已有自定义供应商，切换内置供应商不会隐藏自定义配置', async () => {
    bridge.getSettings.mockResolvedValue({
      ...settings,
      customModelProviders: [{
        id: 'custom-1', name: '本地网关', api: 'openai-completions', baseUrl: 'https://gateway.example.invalid/v1',
        models: [{ id: 'local-model', name: 'Local Model', contextWindow: 131072, maxTokens: 8192 }],
      }],
      configuredCustomModelProviders: ['custom-1'],
    })
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    expect(screen.getByLabelText('供应商名称')).toHaveValue('本地网关')
    expect(screen.getByLabelText(/本地网关 API Key/)).toHaveValue('')
    expect(screen.getByLabelText(/本地网关 API Key/)).toHaveAttribute('placeholder', '已配置，留空保持不变')
    await chooseProvider('OpenAI')
    expect(screen.getByLabelText(/OpenAI API Key/)).toBeVisible()
    expect(screen.getByLabelText('供应商名称')).toHaveValue('本地网关')
    expect(bridge.saveSettings).not.toHaveBeenCalled()
  })
})

/**
 * 外观入口的**接线**验证（登记册 5.4）。
 *
 * `AppearanceSettings` 自身的规则由 `src/components/AppearanceSettings.test.tsx` 与
 * `src/theme.test.ts` 覆盖；这里只钉住「它确实被挂进了应用」以及「选完真的落到 DOM 上」——
 * 组件写得再对，没挂上去用户就看不到，而那种情况类型检查与组件测试都不会报错。
 */
describe('外观设置接线', () => {
  beforeEach(beforeEachAppTest)

  afterEach(() => {
    // 主题是全局 DOM 状态：不清掉会污染同文件后续用例的首屏外观。
    delete document.documentElement.dataset.theme
  })

  it('设置里能看到「界面主题」，且选择深色后立刻落到根元素上', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('外观与显示', '显示与配色')
    const section = await screen.findByRole('region', { name: /界面主题/ })
    expect(section).toBeInTheDocument()
    // 三个选项都要在（渲染成 radiogroup 里的 radio），否则用户无法「跟着系统走」。
    for (const label of ['跟随系统', '浅色', '深色']) {
      expect(within(section).getByRole('radio', { name: new RegExp(label) })).toBeInTheDocument()
    }

    fireEvent.click(within(section).getByRole('radio', { name: /深色/ }))
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe('dark'))
    // 持久化也要落：否则下次打开又回到默认。
    expect(window.localStorage.getItem('dsh-mobile-theme-v1')).toBe('dark')
  })

  it('安卓主题设置能读回并切换应用方向，与界面主题的选项分开', async () => {
    const native = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
    window.localStorage.setItem('dsh-mobile-permissions-v1', '1')
    bridge.getAppOrientation.mockResolvedValue('portrait')
    try {
      render(<App />)
      await arriveAtSettingsHome()
      await openSettingsPage('外观与显示', '显示与配色')
      const group = await screen.findByRole('radiogroup', { name: '应用方向' })
      await waitFor(() => expect(within(group).getByRole('radio', { name: '竖屏' })).toBeChecked())
      fireEvent.click(within(group).getByRole('radio', { name: '横屏' }))
      await waitFor(() => expect(within(group).getByRole('radio', { name: '横屏' })).toBeChecked())
      expect(bridge.setAppOrientation).toHaveBeenCalledOnce()
      expect(bridge.setAppOrientation).toHaveBeenCalledWith('landscape')
      expect(within(screen.getByRole('region', { name: '界面主题' })).getByRole('radio', { name: '跟随系统' })).toBeChecked()
    } finally {
      native.mockRestore()
    }
  })

  it('安卓显示设置能切换底部导航栏并读回原生保存值', async () => {
    const native = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true)
    window.localStorage.setItem('dsh-mobile-permissions-v1', '1')
    bridge.setNavigationBarHidden.mockRejectedValueOnce(new Error('save failed'))
    try {
      render(<App />)
      await arriveAtSettingsHome()
      await openSettingsPage('外观与显示', '显示与配色')
      const toggle = await screen.findByRole('switch', { name: '隐藏底部导航栏' })
      await waitFor(() => expect(toggle).toBeEnabled())
      expect(toggle).not.toBeChecked()

      fireEvent.click(toggle)
      expect(await screen.findByText('无法保存导航栏设置，请重试。')).toBeVisible()
      expect(toggle).not.toBeChecked()

      fireEvent.click(toggle)
      await waitFor(() => expect(toggle).toBeChecked())
      expect(bridge.setNavigationBarHidden).toHaveBeenNthCalledWith(2, true)

      fireEvent.click(toggle)
      await waitFor(() => expect(toggle).not.toBeChecked())
      expect(bridge.setNavigationBarHidden).toHaveBeenNthCalledWith(3, false)
    } finally {
      native.mockRestore()
    }
  })

  it('「外观与显示」将语言并入主题与显示卡，并按三级页拆分为显示配色、背景卡片与对话页同步', async () => {
    render(<App />)
    await arriveAtSettingsHome()

    await openSettingsPage('外观与显示')
    expect(await screen.findByLabelText('语言')).toBeVisible()
    expect(screen.getByRole('button', { name: /显示与配色/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /背景与卡片/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /对话页外观同步/ })).toBeVisible()
    // 二级页不再直接摆三级控件：字号滑杆和背景卡片都不该在这里。
    expect(screen.queryByRole('slider', { name: /字号/ })).toBeNull()
    expect(screen.queryByText('应用背景与卡片')).toBeNull()

    await openSettingsPage('外观与显示', '显示与配色')
    expect(await screen.findByRole('region', { name: /界面主题/ })).toBeVisible()
    expect(screen.getByRole('slider', { name: /字号/ })).toBeVisible()
    expect(screen.queryByText('应用背景与卡片')).toBeNull()
    expect(screen.queryByText('同步到 Harness 对话页')).toBeNull()

    await openSettingsPage('外观与显示', '背景与卡片')
    expect(await screen.findByText('应用背景与卡片')).toBeVisible()
    expect(screen.queryByRole('slider', { name: /字号/ })).toBeNull()
    expect(screen.queryByText('同步到 Harness 对话页')).toBeNull()

    await openSettingsPage('外观与显示', '对话页外观同步')
    // 合并后同一页里既有主题（透明度 + 同步/恢复），也有背景（勾选 + 选文件）。
    expect(await screen.findByRole('slider', { name: /按钮与输入框不透明度/ })).toBeVisible()
    expect(screen.getByRole('button', { name: '同步当前主题到对话页' })).toBeVisible()
    expect(screen.getByRole('button', { name: '恢复对话页默认主题' })).toBeVisible()
    expect(screen.getByRole('checkbox', { name: '同时同步背景' })).toBeVisible()
    expect(screen.getByRole('button', { name: '选择背景文件' })).toBeVisible()
    expect(screen.queryByText('应用背景与卡片')).toBeNull()
    expect(screen.queryByRole('region', { name: /界面主题/ })).toBeNull()
  })
})

/**
 * 运行与网络 / 设备控制二级页只列入口，具体控件放在各自三级页，
 * 避免不同类型选项堆在同一屏。
 */
describe('运行与网络及设备控制入口', () => {
  beforeEach(beforeEachAppTest)

  it('运行与网络二级页提供助理入口，只在进入助理页时查询角色', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('运行与网络')
    expect(await screen.findByRole('heading', { name: '运行与网络', level: 1 })).toBeVisible()
    expect(screen.getByRole('button', { name: /后台保活与悬浮球/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /网络与浏览方式/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /系统智能助理/ })).toBeEnabled()
    expect(bridge.getSystemAssistantState).not.toHaveBeenCalled()
  })

  it('跳转不代表授权，系统设置返回后读取实际状态，支持进入悬浮球设置', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '系统智能助理')
    expect(await screen.findByText('未设为默认')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '前往系统设置选择助理' }))
    await waitFor(() => expect(bridge.openSystemAssistantSettings).toHaveBeenCalledOnce())
    expect(screen.getByText('未设为默认')).toBeVisible()
    bridge.getSystemAssistantState.mockResolvedValue('default')
    fireEvent(window, new Event('focus'))
    expect(await screen.findByText('已设为默认')).toBeVisible()
    expect(screen.getByRole('button', { name: '更改默认助理' })).toBeEnabled()
    bridge.getSystemAssistantState.mockResolvedValue('other')
    fireEvent(document, new Event('visibilitychange'))
    expect(await screen.findByText('未设为默认')).toBeVisible()
    expect(bridge.setOverlayBallEnabled).not.toHaveBeenCalled()
    expect(bridge.startHarness).not.toHaveBeenCalled()
    expect(bridge.openHarness).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /后台保活与悬浮球/ }))
    expect(await screen.findByRole('heading', { name: '后台保活与悬浮球', level: 1 })).toBeVisible()
  })

  it('设备控制两个入口分别进入 Shizuku 与 Root 通道三级页', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('设备控制')
    fireEvent.click(screen.getByRole('button', { name: /Shizuku 与设备 Shell/ }))
    expect(await screen.findByRole('heading', { name: 'Shizuku 与设备 Shell', level: 1 })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    expect(await screen.findByRole('heading', { name: '设备控制', level: 1 })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /Root 通道与电源/ }))
    expect(await screen.findByRole('heading', { name: 'Root 通道与电源', level: 1 })).toBeVisible()
  })

  it('悬浮球开启后切页不重复整页保存', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    const toggle = screen.getByRole('switch', { name: /悬浮球/ })
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle).toBeChecked())
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    expect(bridge.setOverlayBallEnabled).toHaveBeenCalledWith(true)
    expect(bridge.saveSettings).not.toHaveBeenCalled()
  })

  it('切到后台保存成功后提示设置已保存', async () => {
    bridge.getOverlayBallState.mockResolvedValue({ enabled: false, canDrawOverlays: true, serviceActive: false })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')

    fireEvent.click(await screen.findByRole('switch', { name: /悬浮球/ }))
    await pressSave()
    expect(await screen.findByText('设置已保存')).toBeVisible()
  })

  it('模型与密钥页的保存按钮立即写盘，不用离开页面', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: 'unit-test-inline-save' } })
    fireEvent.click(screen.getByRole('button', { name: '保存密钥' }))

    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      providerApiKeys: { deepseek: 'unit-test-inline-save' },
    })))
    // 保存成功后仍停在这一页，输入框没有被禁用（是否清空沿用既有草稿规则）。
    expect(screen.getByLabelText(/DeepSeek API Key/)).toBeEnabled()
    expect(screen.getByRole('heading', { name: '模型与密钥' })).toBeVisible()
  })

  it('没有密钥改动时「保存密钥」禁用', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')
    expect(await screen.findByRole('button', { name: '保存密钥' })).toBeDisabled()
  })

  it('保存密钥成功后显示已保存提示', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')
    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: 'unit-test-saved' } })
    const row = within(screen.getByRole('list', { name: '已配置的供应商' })).getByRole('button', { name: /DeepSeek/ })
    expect(row).toHaveTextContent('待保存')
    fireEvent.click(screen.getByRole('button', { name: '保存密钥' }))
    expect(await screen.findByText('已保存')).toBeVisible()
    expect(row).toHaveTextContent('已配置')
    expect(row).not.toHaveTextContent('待保存')
    const input = screen.getByLabelText(/DeepSeek API Key/)
    expect(input).toHaveValue('unit-test-saved')
    fireEvent.change(input, { target: { value: 'unit-test-edited' } })
    expect(row).toHaveTextContent('待保存')
    expect(screen.getByRole('button', { name: '保存密钥' })).toBeEnabled()
    fireEvent.change(input, { target: { value: 'unit-test-saved' } })
    expect(row).toHaveTextContent('已配置')
    expect(screen.getByRole('button', { name: '保存密钥' })).toBeDisabled()
  })

  it('保存密钥失败时提示可重试且不清空输入', async () => {
    bridge.saveSettings.mockRejectedValueOnce(new Error('write failed'))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')
    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: 'unit-test-keep' } })
    fireEvent.click(screen.getByRole('button', { name: '保存密钥' }))
    expect(await screen.findByText('保存失败，请重试')).toBeVisible()
    expect(within(screen.getByRole('list', { name: '已配置的供应商' })).getByRole('button', { name: /DeepSeek/ })).toHaveTextContent('待保存')
    expect(screen.getByLabelText(/DeepSeek API Key/)).toHaveValue('unit-test-keep')
    expect(screen.getByRole('button', { name: '保存密钥' })).toBeEnabled()
  })

  it('保存失败或仍在途时不谎称已保存', async () => {
    let resolveSave!: (value: RuntimeSettings) => void
    bridge.saveSettings.mockImplementationOnce(() => new Promise<RuntimeSettings>(resolve => { resolveSave = resolve }))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '后台保活与悬浮球')

    fireEvent.click(await screen.findByRole('switch', { name: /打开应用时预启动服务/ }))
    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledTimes(1), { timeout: 2000 })
    // 在途时页面不出现任何「已保存」/「设置已保存」字样。
    expect(screen.queryByText('设置已保存')).not.toBeInTheDocument()

    await act(async () => {
      resolveSave({ ...settings, prewarmHarness: true })
      await Promise.resolve()
    })
    expect(await screen.findByText('设置已保存')).toBeVisible()
  })

  it('保存响应迟到时不会覆盖保存期间产生的新草稿', async () => {
    let resolveSave!: (value: RuntimeSettings) => void
    bridge.saveSettings.mockImplementationOnce(() => new Promise<RuntimeSettings>(resolve => { resolveSave = resolve }))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    const key = screen.getByLabelText(/DeepSeek API Key/)
    fireEvent.change(key, { target: { value: 'first-key' } })
    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledTimes(1), { timeout: 2500 })

    // The active save disables credential editing; a newer draft can still be
    // created by another settings control while the native response is pending.
    await openSettingsPage('外观与显示', '显示与配色')
    fireEvent.change(await screen.findByRole('slider', { name: /字号/ }), { target: { value: '18' } })
    // 新草稿自己的那次保存也挂起：本用例只关心「第一次保存迟到」时草稿的命运，
    // 若让它照常落盘，草稿就不再是「未保存」，落盘后的重建本来就会清空密钥框。
    bridge.saveSettings.mockImplementation(() => new Promise<RuntimeSettings>(() => {}))
    await act(async () => {
      resolveSave({ ...settings, configuredModelProviders: ['deepseek'] })
      await Promise.resolve()
    })

    await openSettingsPage('模型与密钥')
    expect(screen.getByLabelText(/DeepSeek API Key/)).toHaveValue('first-key')
  })
})

/**
 * 第三方供应商这块，「报错信息一直显示」与「密钥输入被清空」是两条独立的现象：
 * 前者来自只看落盘状态的警告 + 不随输入失效的测试结果，后者来自整页表单被回车提交。
 */
describe('第三方供应商的输入体验', () => {
  beforeEach(beforeEachAppTest)

  it('重建已删除的自定义供应商后，可以重新保存同一个密钥', async () => {
    const custom = {
      id: 'custom-1', name: 'Gateway', api: 'openai-completions' as const, baseUrl: 'https://gateway.example.invalid/v1',
      models: [{ id: 'local-model', name: 'Local Model', contextWindow: 131072, maxTokens: 8192 }],
    }
    const key = 'unit-test-gateway-key'
    bridge.getSettings.mockResolvedValue({ ...settings, customModelProviders: [custom], configuredCustomModelProviders: [] })
    bridge.saveSettings
      .mockResolvedValueOnce({ ...settings, customModelProviders: [custom], configuredCustomModelProviders: [custom.id] })
      .mockResolvedValueOnce({ ...settings, customModelProviders: [], configuredCustomModelProviders: [] })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.change(screen.getByLabelText('Gateway API Key'), { target: { value: key } })
    await pressSave()
    await screen.findByText('设置已保存')
    expect(bridge.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ customProviderApiKeys: { [custom.id]: key } }))

    fireEvent.click(screen.getByRole('button', { name: '删除供应商' }))
    await pressSave()
    expect(bridge.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ customModelProviders: [] }))

    fireEvent.click(screen.getByRole('button', { name: '添加自定义供应商' }))
    fireEvent.change(screen.getByLabelText('供应商名称'), { target: { value: custom.name } })
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: custom.baseUrl } })
    fireEvent.change(screen.getByLabelText('模型 ID'), { target: { value: custom.models[0].id } })
    fireEvent.change(screen.getByLabelText('模型名称'), { target: { value: custom.models[0].name } })
    fireEvent.change(screen.getByLabelText('Gateway API Key'), { target: { value: key } })
    await pressSave()
    expect(bridge.saveSettings).toHaveBeenCalledTimes(3)
    expect(bridge.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ customProviderApiKeys: { [custom.id]: key } }))
  })

  it('草稿里已有凭据时警告让位，单行输入里的回车也不当保存', async () => {
    bridge.getSettings.mockResolvedValue({ ...settings, configuredModelProviders: [] })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    // 落盘状态里确实没有任何凭据，这条警告本身是对的。
    expect(await screen.findByText('还没有可用的模型凭据')).toBeVisible()

    // 开始填第三方供应商：草稿本身就是要保存的凭据，警告不能让正在输入的人以为已经报错。
    fireEvent.click(screen.getByRole('button', { name: '添加自定义供应商' }))
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://gateway.example.invalid/v1' } })
    expect(screen.getByText('还没有可用的模型凭据')).toBeVisible()

    const key = screen.getByLabelText(/custom-1 API Key/)
    fireEvent.change(key, { target: { value: 'sk-third-party' } })
    expect(key).toHaveValue('sk-third-party')
    await waitFor(() => expect(screen.queryByText('还没有可用的模型凭据')).toBeNull())

    // Android 输入法的完成键就是回车。这里必须被吃掉：否则整页表单提交，WebView 会
    // 弹出字段校验气泡，并再走一次前台保存把刚输入的密钥按落盘值清空。
    expect(fireEvent.keyDown(key, { key: 'Enter' })).toBe(false)
    expect(key).toHaveValue('sk-third-party')
  })
})

/**
 * 「自动获取上游模型」：内置供应商拉到列表后自动选最靠前的一个，用户仍可改。
 *
 * 这份值只是本机记录（应用没有把模型写进 Harness 的通道），因此这里同时钉住两点：
 * 它会随设置一起落盘，界面也把边界说清楚。
 */
describe('内置供应商获取上游模型', () => {
  beforeEach(beforeEachAppTest)

  it('设置页读取未结束时，前台刷新可以接替并结束加载', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    let resolvePageRead!: (value: RuntimeSettings) => void
    bridge.getSettings.mockImplementationOnce(() => new Promise(resolve => { resolvePageRead = resolve }))
    bridge.getSettings.mockResolvedValueOnce({ ...settings, defaultModels: { deepseek: 'refreshed-model' } })
    fireEvent.click(screen.getByRole('button', { name: /模型与密钥/ }))
    expect(screen.getByText('正在读取设置')).toBeVisible()

    fireEvent.focus(window)
    const model = await screen.findByLabelText('默认模型')
    expect(model).toHaveValue('refreshed-model')

    await act(async () => { resolvePageRead(settings); await Promise.resolve() })
    expect(model).toHaveValue('refreshed-model')
  })

  it('离开并重新进入模型页后，旧目录响应不能覆盖当前草稿', async () => {
    let resolveCatalog!: (result: ModelCatalogResult) => void
    bridge.listModelCatalog.mockImplementationOnce(() => new Promise(resolve => { resolveCatalog = resolve }))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')
    fireEvent.click(screen.getByRole('button', { name: '获取模型' }))

    fireEvent.click(screen.getByRole('button', { name: '返回设置' }))
    await screen.findByRole('heading', { name: '设置' })
    await openSettingsPage('模型与密钥')
    fireEvent.change(screen.getByLabelText('默认模型'), { target: { value: 'model-picked-by-user' } })

    await act(async () => {
      resolveCatalog({ ok: true, status: 200, latencyMs: 10, message: '已获取 1 个模型 (10ms)', models: [{ id: 'stale-model', name: 'Stale Model' }] })
      await Promise.resolve()
    })
    await pressSave()
    expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ defaultModels: { deepseek: 'model-picked-by-user' } }))
  })

  it('获取模型响应迟到时不会覆盖期间修改的密钥或默认模型', async () => {
    let resolveCatalog!: (result: ModelCatalogResult) => void
    bridge.listModelCatalog.mockImplementationOnce(() => new Promise<ModelCatalogResult>(resolve => { resolveCatalog = resolve }))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.click(screen.getByRole('button', { name: '获取模型' }))
    const modelInput = await screen.findByLabelText('默认模型')
    fireEvent.change(modelInput, { target: { value: 'model-picked-by-user' } })
    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: 'new-key' } })

    resolveCatalog({ ok: true, status: 200, latencyMs: 10, message: '已获取 1 个模型 (10ms)', models: [{ id: 'stale-model', name: 'Stale Model' }] })
    await act(async () => { await Promise.resolve() })

    expect(modelInput).toHaveValue('model-picked-by-user')
    expect(screen.queryByText('Stale Model')).toBeNull()
    expect(screen.getByRole('button', { name: '获取模型' })).toBeEnabled()
  })

  it('测试连接响应迟到时不会覆盖期间修改的密钥', async () => {
    let resolveConnectivity!: (result: { ok: boolean; status: number; latencyMs: number; message: string }) => void
    bridge.testModelConnectivity.mockImplementationOnce(() => new Promise(resolve => { resolveConnectivity = resolve }))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: 'new-key' } })
    resolveConnectivity({ ok: true, status: 200, latencyMs: 10, message: '旧密钥连接成功' })
    await act(async () => { await Promise.resolve() })

    expect(screen.queryByText('旧密钥连接成功')).toBeNull()
    expect(screen.getByRole('button', { name: '测试连接' })).toBeEnabled()
  })

  it('获取模型响应迟到时不会覆盖期间新增的自定义供应商', async () => {
    let resolveCatalog!: (result: ModelCatalogResult) => void
    bridge.listModelCatalog.mockImplementationOnce(() => new Promise<ModelCatalogResult>(resolve => { resolveCatalog = resolve }))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.click(screen.getByRole('button', { name: '获取模型' }))
    fireEvent.click(screen.getByRole('button', { name: '添加自定义供应商' }))
    fireEvent.change(screen.getByLabelText('供应商名称'), { target: { value: '保留网关' } })
    resolveCatalog({ ok: true, status: 200, latencyMs: 10, message: '已获取 1 个模型 (10ms)', models: [{ id: 'upstream-first', name: 'Upstream First' }] })

    expect(await screen.findByLabelText('供应商名称')).toHaveValue('保留网关')
    expect(screen.getByLabelText('默认模型')).toHaveValue('upstream-first')
  })

  it('获取模型后自动填入最靠前的一个，可以点列表或直接改，并随保存落盘', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.click(screen.getByRole('button', { name: '获取模型' }))
    await waitFor(() => expect(bridge.listModelCatalog).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'deepseek' })))

    const input = await screen.findByLabelText('默认模型')
    // 上游第一条自动成为默认模型，不需要用户再点一次。
    await waitFor(() => expect(input).toHaveValue('upstream-first'))

    // 默认只展开最靠前的一条；其余要点「显示全部」才看得见。
    expect(screen.queryByText('Upstream Second')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^显示全部 \d+ 个$/ }))

    // 点上游列表里的第二条：改选为它。
    fireEvent.click(await screen.findByText('Upstream Second'))
    expect(input).toHaveValue('upstream-second')

    // 也可以当成普通输入框手填。
    fireEvent.change(input, { target: { value: 'deepseek-chat' } })
    expect(input).toHaveValue('deepseek-chat')

    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      defaultModels: { deepseek: 'deepseek-chat' },
    })))
  })

  it('上游没有返回可用模型时保留原值，只显示失败原因', async () => {
    bridge.getSettings.mockResolvedValue({ ...settings, defaultModels: { deepseek: 'deepseek-chat' } })
    bridge.listModelCatalog.mockResolvedValue({
      ok: false, status: 401, latencyMs: 60, message: '401 密钥无效或未授权 (60ms)', models: [],
    })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.click(screen.getByRole('button', { name: '获取模型' }))
    expect(await screen.findByText('401 密钥无效或未授权 (60ms)')).toBeVisible()
    // 一次网络失败不能把用户已经记住的模型清掉。
    expect(screen.getByLabelText('默认模型')).toHaveValue('deepseek-chat')
  })

  it('「默认模型」只是本机记录，界面把边界写出来', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')
    expect(screen.getByText(/实际对话模型请在 Harness 内切换/)).toBeVisible()
  })
})

describe('页面网络访问', () => {
  beforeEach(beforeEachAppTest)

  it('默认只连本机；选「全部网络连接」后按新档位保存', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '网络与浏览方式')

    const group = await screen.findByRole('radiogroup', { name: '网络访问' })
    expect(within(group).getAllByRole('radio')).toHaveLength(4)
    // 默认档位等同于引入设置前的行为：页面只能连本机。
    expect(screen.getByRole('radio', { name: /仅本应用内/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /全部网络连接/ })).not.toBeChecked()

    fireEvent.click(screen.getByRole('radio', { name: /全部网络连接/ }))
    expect(screen.getByRole('radio', { name: /全部网络连接/ })).toBeChecked()
    // 输入期间不落盘：与其它设置页相同，离开页面或切后台才写。
    expect(bridge.saveSettings).not.toHaveBeenCalled()

    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ pageNetworkAccess: 'all' }),
    ))
  })

  it('可仅开放 HTTPS，保存时不升级为全部网络连接', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '网络与浏览方式')
    const secure = await screen.findByRole('radio', { name: /允许 HTTPS 连接/ })
    fireEvent.click(secure)
    expect(secure).toBeChecked()
    expect(screen.getByRole('radio', { name: /允许 HTTP 连接/ })).not.toBeChecked()
    expect(screen.getByText('额外允许 HTTPS 资源，不开放明文 HTTP')).toBeVisible()
    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ pageNetworkAccess: 'https' })))
  })

  it.each(['http', 'https'] as const)('已存档位 %s 会回显，改别的设置时不会被顺手打回默认', async pageNetworkAccess => {
    bridge.getSettings.mockResolvedValue({ ...settings, pageNetworkAccess })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '网络与浏览方式')

    expect(await screen.findByRole('radio', { name: pageNetworkAccess === 'https' ? /允许 HTTPS 连接/ : /允许 HTTP 连接/ })).toBeChecked()

    // 换到另一页改一个不相关的开关：设置区共享同一份草稿，保存时档位必须原样带上。
    await openSettingsPage('外观与显示', '显示与配色')
    fireEvent.click(await screen.findByRole('switch', { name: /保持屏幕常亮/ }))
    await pressSave()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      pageNetworkAccess,
      keepScreenAwake: false,
    })))
  })
})
