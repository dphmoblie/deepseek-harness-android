import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { arriveAtSettingsHome } from './__tests__/appTestHarness'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachAppTest, bridge, FOREGROUND_SERVICE_SETTLE_MS, keepAlive, notInstalledState, openSettingsPage, readyState, runningState, settings } from './__tests__/appTestHarness'
import type { RuntimeProgress, RuntimeVersionsState } from './platform/types'

vi.mock('./platform/native', () => ({ runtimeBridge: bridge }))
vi.mock('./components/TerminalPanel', () => ({
  TerminalPanel: () => <div data-testid="terminal-panel" />,
}))

import { App } from './App'

describe('首页历史会话', () => {
  beforeEach(beforeEachAppTest)

  it('打开用户选中的历史会话', async () => {
    const sessionId = 'session-picked'
    bridge.listSessions.mockResolvedValue({
      status: 'ready',
      sessions: [{ id: sessionId, title: '上一次的对话', updatedAt: 1 }],
      truncated: false,
    })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: /上一次的对话/ }, { timeout: 5000 }))

    await waitFor(() => expect(bridge.openHarness).toHaveBeenCalledWith(sessionId))
  })
})

/**
 * 触发一次「切到后台」：页面隐藏时 App 会自动保存当前草稿。
 *
 * 页面上已经没有手动保存按钮了，用例里需要立即落盘时都走这个入口 ——
 * 与用户真正会做的动作一致（离开页面或切到后台）。
 */
async function flushOnHide(): Promise<void> {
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
 * 运行时与后台：「运行与后台」页承载的三件事。
 *
 *  1. 后台保持（前台服务、通知权限、进程被回收后的重新连接）；
 *  2. 运行时自检（按需触发、结论码到文案的映射、修复后自动复检）；
 *  3. 空闲自行停止的提示与「上次停止」记录。
 *
 * 从原来的单文件 `App.test.tsx` 按 view 拆出（登记册 5.6-J）。
 * 这一组里有全仓库唯一一处「必须真实等待应用侧定时器」的用例（前台服务宽限期复核），
 * 单独成文件后，它的超时预算不再与另外 80 条用例共享。
 */
describe('后台保持与恢复', () => {
  beforeEach(beforeEachAppTest)

  it('默认关闭后台保持，开启时申请通知权限并按当前值保存', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    const toggle = await screen.findByRole('switch', { name: /后台保活 Harness/ })
    expect(toggle).not.toBeChecked()
    expect(bridge.requestNotificationPermission).not.toHaveBeenCalled()

    fireEvent.click(toggle)
    expect(toggle).toBeChecked()
    await waitFor(() => expect(bridge.requestNotificationPermission).toHaveBeenCalledTimes(1))

    // 输入期间不落盘：离开这一页或切到后台才写。
    await flushOnHide()
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith({ ...settings, keepRuntimeInBackground: true }))
  })

  it('「打开应用时预启动服务」默认关闭；开启后保存并在当次会话就预启动', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    // 预启动与「后台保持」同属后台行为，开关在三级页「后台保持」里。
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    const toggle = await screen.findByRole('switch', { name: /打开应用时预启动服务/ })
    expect(toggle).not.toBeChecked()
    // 默认关闭时开机不会预启动：与「不自动打开对话」是同一条底线。
    expect(bridge.startHarness).not.toHaveBeenCalled()

    fireEvent.click(toggle)
    expect(toggle).toBeChecked()
    // 输入期间不落盘：切到后台才写。
    await flushOnHide()

    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith({ ...settings, prewarmHarness: true }))
    // 开启的当次会话也立即生效：设置回来之后才允许预启动。
    await waitFor(() => expect(bridge.startHarness).toHaveBeenCalledTimes(1))
    // 预启动只拉起服务，绝不替用户打开对话页。
    expect(bridge.openHarness).not.toHaveBeenCalled()
  })

  it('关掉自动启动后，设置晚于运行时就绪回来也不会启动 Harness', async () => {
    /*
     * 线上那条「关掉了仍然自动启动」：启动时运行时的状态往往比设置先到，
     * 旧判据写成「设置非空且关着才返回」，于是 `settings === null` 时形同放行。
     * 这里把设置读取挂起，先让运行时就绪、把待处理的微任务跑干净，再放设置回来，
     * 断言全程没有一次启动。
     */
    let releaseSettings: (value: typeof settings) => void = () => { /* 用例结束前必定被赋值 */ }
    bridge.getSettings.mockImplementation(() => new Promise(resolve => { releaseSettings = resolve }))
    bridge.getState.mockResolvedValue({ ...readyState })
    render(<App />)

    // 运行环境已就绪（读数到位、启动链路可以跑了），但设置还没回来。
    await waitFor(() => expect(bridge.getState).toHaveBeenCalled())
    await act(async () => { await Promise.resolve() })
    expect(bridge.openHarness).not.toHaveBeenCalled()

    act(() => { releaseSettings({ ...settings}) })
    await act(async () => { await Promise.resolve() })
    expect(bridge.openHarness).not.toHaveBeenCalled()
    expect(bridge.startHarness).not.toHaveBeenCalled()
  })

  it('通知权限被拒时弹窗指引开启通知，且不谎称缺权限就起不来服务', async () => {
    // 不自动启动：停在主视图手动进设置，避免与启动流程抢忙碌状态。
    bridge.getSettings.mockResolvedValue({ ...settings})
    bridge.requestNotificationPermission.mockResolvedValue({ granted: false, supported: true })
    bridge.getKeepAliveState.mockResolvedValue({ ...keepAlive, notificationPermission: 'prompt' })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: '打开应用设置' }))
    await openSettingsPage('运行与网络', '后台保活与悬浮球')

    const toggle = await screen.findByRole('switch', { name: /后台保活 Harness/ })
    fireEvent.click(toggle)
    await waitFor(() => expect(bridge.requestNotificationPermission).toHaveBeenCalledTimes(1))

    // 被拒后必须弹出可操作的指引（标题 + 一键跳转通知设置），而不是只闪一条会消失的 toast。
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('后台保持的通知权限未开启')
    expect(dialog).toHaveTextContent('服务仍能启动')
    // 旧文案写成「通知权限被关闭时后台保持无法启动」，与实现相反：Android 13+ 上缺
    // POST_NOTIFICATIONS 只隐藏常驻通知，前台服务身份照旧成立（见 ForegroundServices.kt
    // 的启动顺序与 HarnessKeepAliveService.startForegroundCompat()）。这里锁住这一点，
    // 免得文案再退回「没权限就起不来」。
    expect(dialog).not.toHaveTextContent('后台保持无法启动')
    fireEvent.click(screen.getByRole('button', { name: /前往开启通知/ }))
    await waitFor(() => expect(bridge.openNotificationSettings).toHaveBeenCalledTimes(1))
    // 状态行仍按原生回传如实显示未授予。
    expect(screen.getByText('未授予')).toBeVisible()
  })

  it('开启后台保持但前台服务没起来时弹窗给出后台限制指引', async () => {
    // 本用例要等应用侧 1.5 秒的「前台服务宽限期复核」（App.tsx 的 recheckForegroundServiceAfterSettle）：
    // 保存后立刻读原生状态只会看到「尚未生效」，必须等宽限期过去再复核一次。
    // 原先用真实计时器等它，单条用例实测 1.77 秒，占满 5 秒默认超时的三分之一还多——
    // 这正是登记册 5.6-J 记下的那次超时 flake。改成假时钟后由用例自己把时间推过宽限期，
    // 断言点不再随机器负载漂移，也不会真的睡掉 1.5 秒。
    // shouldAdvanceTime 必须开着：本仓库没开 vitest globals，RTL 的 waitFor 认不出假定时器，
    // 假时钟不随真实时间前进会把 waitFor 挂到用例超时。
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      bridge.getSettings.mockResolvedValue({ ...settings, keepRuntimeInBackground: true })
      // 通知权限已授予、开关已是开启状态，但前台服务没有进入前台：以原生状态为准。
      // 通知不是这一档的原因——界面必须把它识别为厂商后台拦截，而不是再让用户去开通知。
      bridge.getKeepAliveState.mockResolvedValue({
        ...keepAlive,
        keepRuntimeInBackground: true,
        foregroundServiceActive: false,
        notificationPermission: 'granted',
      })
      render(<App />)

      fireEvent.click(await screen.findByRole('button', { name: '打开应用设置' }))
      await openSettingsPage('运行与网络', '后台保活与悬浮球')

      // 开关变更本身不落盘：离开页面 / 切到后台才写，并触发前台服务复核。
      const toggle = await screen.findByRole('switch', { name: /后台保活 Harness/ })
      fireEvent.click(toggle)
      fireEvent.click(toggle)
      // 勾选「后台保持」会顺带申请通知权限，那次操作在假时钟下要推一下才会让出忙碌锁。
      await act(async () => { await vi.advanceTimersByTimeAsync(50) })
      await flushOnHide()

      await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith({
        ...settings,
        keepRuntimeInBackground: true,
      }))
      // 前台服务是异步拉起的：把假时钟推过宽限期，让应用按原生状态复核。
      await act(async () => { await vi.advanceTimersByTimeAsync(FOREGROUND_SERVICE_SETTLE_MS + 100) })
      // 复核仍为未运行：弹出「被系统拦截」指引，给出自启动 / 省电策略排查步骤与应用详情页入口。
      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveTextContent('前台服务被系统拦截')
      expect(dialog).toHaveTextContent('后台保持')
      expect(dialog).toHaveTextContent('自启动')
      // 指引不能只写小米：ColorOS、OriginOS 的入口各不相同，三家都要点名，用户才找得到。
      expect(dialog).toHaveTextContent('ColorOS')
      expect(dialog).toHaveTextContent('OriginOS')
      fireEvent.click(screen.getByRole('button', { name: /打开应用详情页/ }))
      await waitFor(() => expect(bridge.openApplicationSettings).toHaveBeenCalledTimes(1))
    } finally {
      vi.useRealTimers()
    }
  })

  it('显示前台服务、通知权限与设备 Shell 辅助状态', async () => {
    bridge.getKeepAliveState.mockResolvedValue({
      ...keepAlive,
      keepRuntimeInBackground: true,
      foregroundServiceActive: true,
      notificationPermission: 'prompt',
      deviceShellReady: true,
      lastIntent: 'running',
      lastPhase: 'running',
      lastUpdatedAtMillis: 1_700_000_000_000,
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    expect(await screen.findByText('前台服务运行中')).toBeVisible()
    expect(screen.getByText('未授予')).toBeVisible()
    // 设备 Shell 辅助只反映 Shizuku 授权状态，不代表保活能力。
    expect(screen.getByRole('button', { name: '申请通知权限' })).toBeVisible()
  })

  it('Android 16+ 实况动态通知未获授权时显示状态与设置入口', async () => {
    bridge.getKeepAliveState.mockResolvedValue({
      ...keepAlive,
      notificationPermission: 'granted',
      promotedNotificationPermission: 'prompt',
    })
    render(<App />)
    await arriveAtSettingsHome()

    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    expect(await screen.findByText('实时动态通知')).toBeVisible()
    expect(screen.getByText('未授予')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '开启实时动态' }))
    await waitFor(() => expect(bridge.openPromotedNotificationSettings).toHaveBeenCalledTimes(1))
  })

  it('进程被系统回收后提示重新连接并可通过同一入口重启', async () => {
    bridge.getKeepAliveState.mockResolvedValue({
      ...keepAlive,
      keepRuntimeInBackground: true,
      reconnectRequired: true,
      lastIntent: 'running',
      lastPhase: 'running',
    })
    bridge.getSettings.mockResolvedValue({ ...settings})
    render(<App />)

    expect(await screen.findByText('需要重新连接')).toBeVisible()
    // 未伪装成已恢复：残留会话不会被当作运行中，仍需用户显式重新连接。
    expect(bridge.startHarness).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '重新连接' }))
    await waitFor(() => expect(bridge.startHarness).toHaveBeenCalledTimes(1))
  })
})

/**
 * 运行时自检：不需要 bash 也能判断运行时断在哪一环。
 *
 * 自检面板与日志面板遵循同一条按需原则——进页面不自动跑，只有用户点了才调用；
 * 界面只渲染受控枚举（检查项、状态、结论码）映射出来的文案。
 */
describe('运行时自检', () => {
  beforeEach(beforeEachAppTest)

  it('沙箱探测失败时如实显示失败，不冒充会话权限', async () => {
    bridge.runRuntimeSelfCheck.mockResolvedValue({
      operation: 'check', availableBytes: 147 * 1024 ** 3, dshVersion: '0.1.5-rc.2',
      checks: [{ id: 'sandbox_probe', status: 'fail', code: 'PROBE_UNUSABLE' }],
    })
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(screen.getByRole('button', { name: '运行自检' }))
    // 自检要等一次桥调用，结果区块是异步出现的。
    expect(await screen.findByRole('group', { name: '自检结果' })).toHaveTextContent('失败')
    expect(screen.getByText(/自检会单独测试 Landlock 能力/)).toBeVisible()
  })

  it.each([
    { id: 'sandbox_exec', status: 'fail', code: 'EXEC_LAUNCHER_FAILED' },
    { id: 'pty_sandbox', status: 'fail', code: 'PTY_EXIT_EARLY' },
  ])('单独的 $id 失败不推出 Landlock 不可用', async item => {
    bridge.runRuntimeSelfCheck.mockResolvedValue({
      operation: 'check', availableBytes: 1024 ** 3, dshVersion: null,
      checks: [{ id: 'sandbox_probe', status: 'ok' }, item],
    })
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(screen.getByRole('button', { name: '运行自检' }))
    await screen.findByRole('group', { name: '自检结果' })
    expect(screen.queryByText('本机 Landlock 沙箱不可用')).toBeNull()
  })

  it('修复后的复检失败不显示旧结果，也不丢失已经完成的修复统计', async () => {
    bridge.runRuntimeSelfCheck
      .mockResolvedValueOnce({ operation: 'check', availableBytes: 1024 ** 3, dshVersion: null,
        checks: [{ id: 'rg', status: 'warn', code: 'RG_NOT_EXECUTABLE' }] })
      .mockResolvedValueOnce({ operation: 'repair', availableBytes: 1024 ** 3, repaired: 1, candidates: 3 })
      .mockRejectedValueOnce(new Error('SELF_CHECK_FAILED'))
    render(<App />)
  await arriveAtSettingsHome()
    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(screen.getByRole('button', { name: '运行自检' }))
    fireEvent.click(await screen.findByRole('button', { name: '修复运行时权限' }))
    expect(await screen.findByText('自检未完成，请稍后重试')).toBeVisible()
    expect(screen.getByText('已修复 1 项（检查 3 项）')).toBeVisible()
    expect(screen.queryByRole('group', { name: '自检结果' })).toBeNull()
    expect(screen.queryByText('修复未完成，请稍后重试')).toBeNull()
  })

  it('进入页面不自动自检，点「运行自检」才按需调用', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    expect(await screen.findByRole('heading', { name: '运行时自检' })).toBeVisible()
    // 这句说明必须在界面上讲清「为什么不用 bash 也能查」。
    expect(screen.getByText(/不需要 bash 也能判断运行时哪一环断了/)).toBeVisible()
    expect(bridge.runRuntimeSelfCheck).not.toHaveBeenCalled()
    expect(screen.getByText('尚未自检')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '运行自检' }))

    await waitFor(() => expect(bridge.runRuntimeSelfCheck).toHaveBeenCalledWith('check'))
    expect(await screen.findByText('全部 2 项检查通过')).toBeVisible()
  })

  it('逐项显示结论与下一步，正常项默认折叠，先突出断掉的那一环', async () => {
    bridge.runRuntimeSelfCheck.mockResolvedValue({
      operation: 'check',
      availableBytes: 4 * 1024 * 1024 * 1024,
      dshVersion: null,
      checks: [
        { id: 'shell', status: 'ok' },
        { id: 'sandbox_launcher', status: 'fail', code: 'LAUNCHER_NOT_EXECUTABLE' },
        { id: 'rg', status: 'warn', code: 'RG_NOT_EXECUTABLE' },
      ],
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(await screen.findByRole('button', { name: '运行自检' }))

    const results = await screen.findByRole('group', { name: '自检结果' })
    expect(results).toHaveTextContent('沙箱启动器 landlock-run')
    expect(results).toHaveTextContent('沙箱启动器没有执行位，任何被沙箱包裹的命令都无法启动')
    expect(results).toHaveTextContent('下一步：点「修复运行时权限」即可修好，不需要重新下载运行时')
    expect(results).toHaveTextContent('ripgrep 没有执行位，grep / glob 工具会失败')
    // 状态徽章如实区分 fail 与 warn，不把「注意」显示成「失败」。
    expect(results).toHaveTextContent('失败')
    expect(results).toHaveTextContent('注意')

    // 正常项默认收起：一眼看到的是断点，而不是一串「正常」。
    expect(screen.queryByText('Shell 环境（bash）')).toBeNull()
    const toggle = screen.getByRole('button', { name: '正常项（1）' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(await screen.findByText('Shell 环境（bash）')).toBeVisible()
    expect(screen.getByRole('button', { name: '收起正常项（1）' })).toBeVisible()
  })

  it('只在权限位或目录缺失这类可修的结论码上提供修复入口', async () => {
    bridge.runRuntimeSelfCheck.mockResolvedValue({
      operation: 'check',
      availableBytes: 4 * 1024 * 1024 * 1024,
      dshVersion: null,
      checks: [{ id: 'sandbox_probe', status: 'fail', code: 'PROBE_UNUSABLE' }],
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(await screen.findByRole('button', { name: '运行自检' }))
    await screen.findByRole('group', { name: '自检结果' })

    // 内核不支持 Landlock 或启动器探测拿不到结果，都不是权限问题：给一个点了也没用的修复按钮等于骗用户。
    expect(screen.getByText('沙箱探测判定为不可用（内核不支持 Landlock，或启动器无法完成探测）')).toBeVisible()
    expect(screen.queryByRole('button', { name: '修复运行时权限' })).toBeNull()
  })

  it('沙箱三项失败时先给跨项汇总：说清 bash 工具为何起不来，并给出可执行指引', async () => {
    // 真机自检的沙箱三项：探测不可用、真实执行在启动器层失败、被沙箱包裹的 PTY 秒退。
    bridge.runRuntimeSelfCheck.mockResolvedValue({
      operation: 'check',
      availableBytes: 4 * 1024 * 1024 * 1024,
      dshVersion: '0.1.5-rc.2',
      checks: [
        { id: 'sandbox_launcher', status: 'ok' },
        { id: 'sandbox_probe', status: 'fail', code: 'PROBE_UNUSABLE' },
        { id: 'sandbox_exec', status: 'fail', code: 'EXEC_LAUNCHER_FAILED' },
        { id: 'pty_sandbox', status: 'fail', code: 'PTY_EXIT_EARLY' },
      ],
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(await screen.findByRole('button', { name: '运行自检' }))
    await screen.findByRole('group', { name: '自检结果' })

    const summary = screen.getByText('本机 Landlock 沙箱不可用').closest('[role="alert"]')
    expect(summary).not.toBeNull()
    // 因果链要落到用户真正看到的那条报错上，并给出「怎么继续用」的动作，而不是只列三个失败码。
    expect(summary).toHaveTextContent('要求沙箱的会话无法执行命令')
    expect(summary).toHaveTextContent('/permission danger-full-access')
    // 关掉沙箱是显式的能力降级：必须如实说明代价，不能写成「已修复」。
    expect(summary).toHaveTextContent('关闭 dsh 文件系统沙箱和命令审批')
    expect(summary).toHaveTextContent('Android 应用沙箱仍在')

    // 汇总排在逐项列表之前：先读因果，再读每一项的细节。
    const pageText = document.body.textContent ?? ''
    expect(pageText.indexOf('本机 Landlock 沙箱不可用')).toBeGreaterThanOrEqual(0)
    expect(pageText.indexOf('本机 Landlock 沙箱不可用')).toBeLessThan(pageText.indexOf('沙箱探测判定为不可用'))
  })

  it('沙箱相关项全部正常时不给跨项汇总提示', async () => {
    bridge.runRuntimeSelfCheck.mockResolvedValue({
      operation: 'check',
      availableBytes: 4 * 1024 * 1024 * 1024,
      dshVersion: '0.1.5-rc.2',
      checks: [
        { id: 'sandbox_launcher', status: 'ok' },
        { id: 'sandbox_probe', status: 'ok' },
        { id: 'sandbox_exec', status: 'ok' },
        { id: 'pty_sandbox', status: 'ok' },
      ],
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(await screen.findByRole('button', { name: '运行自检' }))

    expect(await screen.findByText('全部 4 项检查通过')).toBeVisible()
    expect(screen.queryByText('本机 Landlock 沙箱不可用')).toBeNull()
  })

  it('只有裸 PTY 失败或只支持部分 Landlock 能力时，不说成「沙箱后端不可用」', async () => {
    // 裸 pty 上的 PTY_EXIT_EARLY 说明断在 PTY 层；PROBE_PARTIAL 是「一般仍可用」。
    // 两者都不是「本机 Landlock 沙箱不可用」，汇总提示不能出现。
    bridge.runRuntimeSelfCheck.mockResolvedValue({
      operation: 'check',
      availableBytes: 4 * 1024 * 1024 * 1024,
      dshVersion: null,
      checks: [
        { id: 'sandbox_probe', status: 'warn', code: 'PROBE_PARTIAL' },
        { id: 'pty', status: 'fail', code: 'PTY_EXIT_EARLY' },
      ],
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(await screen.findByRole('button', { name: '运行自检' }))
    await screen.findByRole('group', { name: '自检结果' })

    expect(screen.queryByText('本机 Landlock 沙箱不可用')).toBeNull()
    expect(screen.getByText('PTY 子进程在就绪前退出——与 dsh bash 工具报的是同一现象')).toBeVisible()
    expect(screen.getByText('内核只支持部分 Landlock 能力（老 ABI）')).toBeVisible()
  })

  it('启动器缺失时如实显示跳过项，不提供无法恢复程序的权限修复入口', async () => {
    // 启动器不存在时后三项没有可测的前提，原生侧报「跳过」：界面不能把它显示成
    // 「内核不支持 Landlock」这类未经验证的结论，四行共用同一条原因与下一步。
    bridge.runRuntimeSelfCheck.mockResolvedValue({
      operation: 'check',
      availableBytes: 4 * 1024 * 1024 * 1024,
      dshVersion: null,
      checks: [
        { id: 'sandbox_launcher', status: 'fail', code: 'LAUNCHER_MISSING' },
        { id: 'sandbox_probe', status: 'skipped', code: 'LAUNCHER_MISSING' },
        { id: 'sandbox_exec', status: 'skipped', code: 'LAUNCHER_MISSING' },
        { id: 'pty_sandbox', status: 'skipped', code: 'LAUNCHER_MISSING' },
      ],
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(await screen.findByRole('button', { name: '运行自检' }))

    const results = await screen.findByRole('group', { name: '自检结果' })
    expect(results).toHaveTextContent('找不到沙箱启动器 landlock-run')
    expect(results).toHaveTextContent('重新安装或更新运行环境；修复权限不能恢复缺失的程序')
    expect(results).toHaveTextContent('失败')
    expect(results).toHaveTextContent('跳过')
    expect(results).not.toHaveTextContent('内核不支持 Landlock')
    // 缺少程序不能靠 chmod 恢复，不提供无效的权限修复入口。
    expect(screen.queryByRole('button', { name: '修复运行时权限' })).toBeNull()
  })

  it('修复成功后自动复检，更新结果并保留修复统计', async () => {
    bridge.runRuntimeSelfCheck
      .mockResolvedValueOnce({
        operation: 'check',
        availableBytes: 4 * 1024 * 1024 * 1024,
        dshVersion: '0.1.5-rc.2',
        checks: [
          { id: 'attachments', status: 'fail', code: 'ATTACHMENTS_MISSING' },
          { id: 'pty_sandbox', status: 'fail', code: 'PTY_EXIT_EARLY' },
        ],
      })
      .mockResolvedValueOnce({
        operation: 'repair',
        availableBytes: 4 * 1024 * 1024 * 1024,
        repaired: 1,
        candidates: 2,
      })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(await screen.findByRole('button', { name: '运行自检' }))
    await screen.findByText('附件目录不存在，截图等附件无法落盘')

    fireEvent.click(screen.getByRole('button', { name: '修复运行时权限' }))

    await waitFor(() => expect(bridge.runRuntimeSelfCheck).toHaveBeenCalledWith('repair'))
    expect(await screen.findByText('已修复 1 项（检查 2 项）')).toBeVisible()
    expect(screen.getByText('权限修复只补执行位和附件目录；修复后自动复检，不能安装内核沙箱能力。')).toBeVisible()
    expect(await screen.findByText('全部 2 项检查通过')).toBeVisible()
    expect(bridge.runRuntimeSelfCheck).toHaveBeenNthCalledWith(1, 'check')
    expect(bridge.runRuntimeSelfCheck).toHaveBeenNthCalledWith(2, 'repair')
    expect(bridge.runRuntimeSelfCheck).toHaveBeenNthCalledWith(3, 'check')
  })

  it('显示运行时版本、dsh 版本与插件入口提示，不为插件数量调用插件桥接', async () => {
    bridge.runRuntimeSelfCheck.mockResolvedValue({
      operation: 'check',
      availableBytes: 300 * 1024 * 1024,
      dshVersion: '0.1.5-rc.2',
      checks: [{ id: 'shell', status: 'ok' }],
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    // 版本一行不依赖自检：进页面就能看到已安装的运行时版本。
    expect(await screen.findByText('运行时版本')).toBeVisible()
    expect(screen.getByText('2026.08.17')).toBeVisible()
    // dsh 版本与系统 WebView 版本都只有跑过自检才有值：未跑时两行都显示同一个占位。
    expect(screen.getAllByText('运行自检后显示')).toHaveLength(2)
    expect(screen.getByText('已安装插件列表见「插件管理」')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '运行自检' }))

    expect(await screen.findByText('0.1.5-rc.2')).toBeVisible()
    expect(screen.getByText('300 MB')).toBeVisible()
    // 低于 512 MB：安装、解压与会话保存都可能失败，必须说出来。
    expect(await screen.findByText('可用空间不足')).toBeVisible()
    expect(screen.getByText(/设备可用空间低于 512 MB/)).toBeVisible()
    // 插件列表入口只是一行提示：为显示数量去进访客调用插件目录是重操作，不该发生。
    expect(bridge.managePlugins).not.toHaveBeenCalled()
  })

  it('自检失败时如实提示，不把上一次的结果继续挂在界面上', async () => {
    bridge.runRuntimeSelfCheck
      .mockResolvedValueOnce({
        operation: 'check',
        availableBytes: 4 * 1024 * 1024 * 1024,
        dshVersion: null,
        checks: [{ id: 'shell', status: 'ok' }],
      })
      .mockRejectedValueOnce(new Error('SELF_CHECK_FAILED'))
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    fireEvent.click(screen.getByRole('button', { name: '运行自检' }))
    expect(await screen.findByText('全部 1 项检查通过')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '运行自检' }))

    expect(await screen.findByText('自检未完成，请稍后重试')).toBeVisible()
    // 要么显示本次真实结果，要么明确说读不到：旧结果不能冒充新结果。
    expect(screen.queryByText('全部 1 项检查通过')).toBeNull()
  })
})

/**
 * 空闲自动停止：运行环境会被 dsh 自己在空闲后停掉，随后又被自动拉起，
 * 端口与临时凭据都会变。没有提示时，用户会把它当成崩溃。
 */
describe('空闲自行停止', () => {
  beforeEach(beforeEachAppTest)

  /** 捕获原生侧推送阶段变化的监听器；应用只把这种实时信号当作「刚才还在运行」。 */
  function captureProgressListener(): (event: RuntimeProgress) => void {
    let listener: ((event: RuntimeProgress) => void) | undefined
    bridge.addRuntimeProgressListener.mockImplementationOnce((next: (event: RuntimeProgress) => void) => {
      listener = next
      return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) })
    })
    return event => listener?.(event)
  }

  it('运行中自行停止时给出一次性提示，并在「上次停止」里留下记录', async () => {
    const emitProgress = captureProgressListener()
    bridge.getState.mockResolvedValueOnce({ ...runningState })
    // 停留在主视图：本用例要看的是提示本身，不掺启动流程。
    bridge.getSettings.mockResolvedValue({ ...settings})
    render(<App />)
    await waitFor(() => expect(bridge.getState).toHaveBeenCalled())

    act(() => {
      emitProgress({ phase: 'ready', downloadedBytes: readyState.totalBytes, totalBytes: readyState.totalBytes })
    })

    expect(await screen.findByText('运行环境已自行停止（可能是空闲自动停止）；点「打开 Harness」会重新启动，旧会话需要重新连接。')).toBeVisible()
    expect(bridge.startHarness).not.toHaveBeenCalled()

    // 事后也能查到这次停止是谁发起的，而不是只看到「已就绪」。
    fireEvent.click(screen.getByRole('button', { name: '打开应用设置' }))
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    expect(await screen.findByText('自行停止（可能空闲自动停止）')).toBeVisible()
  })

  it('用户自己点停止时不提示自行停止，只记入「上次停止」', async () => {
    const emitProgress = captureProgressListener()
    bridge.getState.mockResolvedValueOnce({ ...runningState })
    bridge.getSettings.mockResolvedValue({ ...settings})
    render(<App />)
    await waitFor(() => expect(bridge.getState).toHaveBeenCalled())

    // 停止键在主屏启动卡片上：设置首页已不再单列 Harness 服务行。
    fireEvent.click(await screen.findByRole('button', { name: '停止' }))
    await waitFor(() => expect(bridge.stopRuntime).toHaveBeenCalledTimes(1))

    // 原生侧随后也推了一次阶段变化：用户主动停止不该被算成「自行停止」。
    act(() => {
      emitProgress({ phase: 'ready', downloadedBytes: readyState.totalBytes, totalBytes: readyState.totalBytes })
    })

    expect(screen.queryByText(/已自行停止/)).toBeNull()
    // 显式停止成功后视图自动落到设置首页，直接进「后台」页查停止记录。
    await screen.findByRole('heading', { name: '设置' })
    await openSettingsPage('运行与网络', '后台保活与悬浮球')
    expect(await screen.findByText('用户停止')).toBeVisible()
  })

  it('没有观察到「运行中」时，阶段变化不提示自行停止', async () => {
    const emitProgress = captureProgressListener()
    bridge.getState.mockResolvedValueOnce({ ...notInstalledState })
    render(<App />)
    await waitFor(() => expect(bridge.getState).toHaveBeenCalled())

    act(() => {
      emitProgress({ phase: 'ready', downloadedBytes: readyState.totalBytes, totalBytes: readyState.totalBytes })
    })

    expect(screen.queryByText(/已自行停止/)).toBeNull()
  })
})

describe('运行时版本管理', () => {
  beforeEach(beforeEachAppTest)

  const runtimeId = 'ubuntu-24.04-arm64-deepseek-harness'

  /**
   * 从设置首页进入「版本管理」，再打开「运行时版本」详情。
   */
  async function openVersionsPage(): Promise<void> {
    await screen.findByRole('heading', { name: '设置' }, { timeout: 5_000 })
    fireEvent.click(await screen.findByRole('button', { name: /版本管理/ }, { timeout: 5_000 }))
    await screen.findByRole('heading', { name: '版本管理' }, { timeout: 5_000 })
    fireEvent.click(await screen.findByRole('button', { name: /^运行时版本/ }))
    await screen.findByRole('heading', { level: 1, name: '运行时版本' })
  }

  /** 常见的三槽状态：当前 0.1.5-rc.2、上一版本 0.1.7-rc.2、内置版本未解压。 */
  const threeSlots: RuntimeVersionsState = {
    versions: [
      { slot: 'current', version: '2026.08.17', dshVersion: '0.1.5-rc.2', runtimeId, extractedBytes: 640 * 1024 * 1024, active: true },
      { slot: 'previous', version: '2026.09.01', dshVersion: '0.1.7-rc.2', runtimeId, extractedBytes: 660 * 1024 * 1024, active: false },
      { slot: 'bundled', version: '2026.09.15', runtimeId, extractedBytes: 672 * 1024 * 1024, active: false },
    ],
    canSwitch: true,
    canDelete: true,
  }

  it('列出当前、上一版本与内置版本，并显示各自的 dsh 版本', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeVersions.mockResolvedValue(threeSlots)
    render(<App />)
  await arriveAtSettingsHome()

    await openVersionsPage()

    expect(await screen.findByRole('heading', { name: '运行时版本管理' })).toBeVisible()
    expect(screen.getByText('当前使用')).toBeVisible()
    expect(screen.getByText('上一版本')).toBeVisible()
    expect(screen.getByText('随安装包内置')).toBeVisible()
    // 每行都带 dsh 版本：这决定访客里跑的是哪一版 dsh，是版本管理要回答的核心问题。
    expect(screen.getByText(/2026\.09\.01 · dsh 0\.1\.7-rc\.2 · 660 MB/)).toBeVisible()
    // 内置版本还没解压，读不到 dsh 版本就如实说「未读到」，不能编一个。
    expect(screen.getByText(/2026\.09\.15 · dsh 版本未读到/)).toBeVisible()
    expect(bridge.getRuntimeVersions).toHaveBeenCalledTimes(1)
  })

  it('运行中不给切换版本，说明要先停止运行环境', async () => {
    bridge.getState.mockResolvedValue({ ...runningState })
    bridge.getRuntimeVersions.mockResolvedValue(threeSlots)
    render(<App />)
  await arriveAtSettingsHome()

    await openVersionsPage()

    expect(await screen.findByText('运行中不能切换版本：请先停止运行环境与 Ubuntu 终端。')).toBeVisible()
    expect(screen.getByRole('button', { name: '切换到上一版本' })).toBeDisabled()
  })

  it('切换上一版本后重新读运行时状态，界面不沿用旧的已安装版本', async () => {
    // 切换版本的前提是运行环境已停下：应用启动时会自动拉起一次，这里让它停在 ready，
    // 否则按钮会因为「运行中」而按设计禁用，用例就测不到真正的切换路径。
    bridge.startHarness.mockResolvedValue({ ...readyState })
    bridge.getState
      .mockResolvedValueOnce({ ...readyState })
      .mockResolvedValue({ ...readyState, installedVersion: '2026.09.01' })
    bridge.getRuntimeVersions.mockResolvedValue(threeSlots)
    bridge.switchRuntimeVersion.mockResolvedValue({
      versions: [
        { slot: 'current', version: '2026.09.01', dshVersion: '0.1.7-rc.2', runtimeId, extractedBytes: 660 * 1024 * 1024, active: true },
        { slot: 'previous', version: '2026.08.17', dshVersion: '0.1.5-rc.2', runtimeId, extractedBytes: 640 * 1024 * 1024, active: false },
      ],
      canSwitch: true,
      canDelete: true,
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openVersionsPage()
    fireEvent.click(await screen.findByRole('button', { name: '切换到上一版本' }))

    expect(await screen.findByText('已切换到上一版本')).toBeVisible()
    expect(bridge.switchRuntimeVersion).toHaveBeenCalledWith('previous')
    // 切换后「当前使用」换了人：状态里那一行必须重读，不能沿用旧值。
    expect(bridge.getState).toHaveBeenCalledTimes(2)
    // 重读的效果要看得见：回设置首页再进「诊断与日志」，已安装版本那一行已经换成新版本。
    fireEvent.click(screen.getByRole('button', { name: '返回版本管理' }))
    await screen.findByRole('heading', { level: 1, name: '版本管理' })
    fireEvent.click(screen.getByRole('button', { name: '返回设置' }))
    await screen.findByRole('heading', { name: '设置' }, { timeout: 5_000 })
    await openSettingsPage('诊断与自检', '环境自检与设备能力')
    expect(await screen.findByText('2026.09.01')).toBeVisible()
  })

  it('切换失败时如实提示，并保留原来的版本列表', async () => {
    // 同上：停在 ready 才走得到切换这条路径。
    bridge.startHarness.mockResolvedValue({ ...readyState })
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeVersions.mockResolvedValue(threeSlots)
    bridge.switchRuntimeVersion.mockRejectedValue(new Error('请先停止 Harness 和 Ubuntu 终端'))
    render(<App />)
  await arriveAtSettingsHome()

    await openVersionsPage()
    fireEvent.click(await screen.findByRole('button', { name: '切换到上一版本' }))

    expect(await screen.findByText('请先停止 Harness 和 Ubuntu 终端')).toBeVisible()
    expect(screen.queryByText('已切换到上一版本')).toBeNull()
    // 失败不该把界面清空：原来的三槽仍然在，按钮还是可点的状态。
    expect(screen.getByText(/2026\.09\.01 · dsh 0\.1\.7-rc\.2/)).toBeVisible()
    expect(screen.getByRole('button', { name: '切换到上一版本' })).toBeEnabled()
  })

  it('切换成功但刷新状态失败时保留新版本列表，并允许单独重试刷新', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeVersions.mockResolvedValue(threeSlots)
    bridge.switchRuntimeVersion.mockResolvedValue({
      ...threeSlots,
      versions: [
        { ...threeSlots.versions[1], slot: 'current', active: true },
        { ...threeSlots.versions[0], slot: 'previous', active: false },
        threeSlots.versions[2],
      ],
    })
    render(<App />)
    await arriveAtSettingsHome()
    await openVersionsPage()
    bridge.getState.mockRejectedValueOnce(new Error('状态读取超时'))
    fireEvent.click(await screen.findByRole('button', { name: '切换到上一版本' }))

    const panel = within(screen.getByRole('region', { name: '运行时版本管理' }))
    const warning = await panel.findByText('版本已切换，暂时无法刷新运行时状态')
    expect(warning).toBeVisible()
    expect(screen.queryByText('状态读取超时')).not.toBeInTheDocument()
    // 上一版操作换到了原先的当前版本行，证明页面采用了原生切换结果。
    const previousRow = screen.getByRole('button', { name: '切换到上一版本' }).closest('.release-row')
    expect(previousRow).toHaveTextContent('2026.08.17')

    bridge.getState.mockResolvedValue({ ...readyState, installedVersion: '2026.09.01' })
    const stateReads = bridge.getState.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '刷新运行时状态' }))

    await waitFor(() => expect(warning).not.toBeInTheDocument())
    expect(bridge.getState).toHaveBeenCalledTimes(stateReads + 1)
    expect(bridge.switchRuntimeVersion).toHaveBeenCalledTimes(1)
  })

  it('删除上一版本要先确认，确认后只删这份副本', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeVersions.mockResolvedValue(threeSlots)
    bridge.deleteRuntimeVersion.mockResolvedValue({
      versions: [threeSlots.versions[0], threeSlots.versions[2]],
      canSwitch: false,
      canDelete: false,
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openVersionsPage()
    fireEvent.click(await screen.findByRole('button', { name: '删除上一版本' }))

    // 一次点击只进入确认：磁盘上的副本不能因为点错就没了。
    expect(bridge.deleteRuntimeVersion).not.toHaveBeenCalled()
    expect(screen.getByText('删除上一版本会永久删掉这份副本，无法撤销；当前使用的版本不受影响。')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))

    expect(await screen.findByText('已删除上一版本')).toBeVisible()
    expect(bridge.deleteRuntimeVersion).toHaveBeenCalledWith('previous')
    // 删完就没有上一版本了，说明下次安装后才会自动保留。
    expect(screen.queryByRole('button', { name: '切换到上一版本' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '删除上一版本' })).not.toBeInTheDocument()
    expect(screen.queryByText('上一版本')).toBeNull()
    expect(screen.getByText('暂无上一版本，安装新版后自动保留')).toBeVisible()
  })

  it('读不到版本列表时给出重试入口，不谎报「没有安装运行时」', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeVersions.mockRejectedValue(new Error('RUNTIME_CLOSED'))
    render(<App />)
  await arriveAtSettingsHome()

    await openVersionsPage()

    expect(await screen.findByText('暂时读不到运行时版本列表')).toBeVisible()
    expect(screen.queryByText('还没有安装运行时：安装后这里会列出当前版本与上一版本。')).toBeNull()

    bridge.getRuntimeVersions.mockResolvedValue(threeSlots)
    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByText(/2026\.09\.01 · dsh 0\.1\.7-rc\.2/)).toBeVisible()
    expect(screen.queryByText('暂时读不到运行时版本列表')).toBeNull()
  })
})

/**
 * 原生只在开始停机时推送 `stopping` 事件。最终阶段由首页停机请求的返回值写回外壳，
 * 插件页据此恢复编辑权限。
 */
describe('插件页与外壳导航', () => {
  beforeEach(beforeEachAppTest)

  it('从插件页前往首页停止后，顶部阶段徽章和插件编辑权限同步更新', async () => {
    let listener: ((event: RuntimeProgress) => void) | undefined
    let finishStop: (state: typeof readyState) => void = () => {}
    bridge.addRuntimeProgressListener.mockImplementationOnce((next: (event: RuntimeProgress) => void) => {
      listener = next
      return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) })
    })
    bridge.getState.mockResolvedValue({ ...runningState })
    bridge.managePlugins.mockResolvedValue({ plugins: [] })
    bridge.stopRuntime.mockImplementationOnce(() => new Promise(resolve => { finishStop = resolve }))
    render(<App />)
    await waitFor(() => expect(listener).toBeDefined())

    fireEvent.click(await screen.findByRole('button', { name: '插件' }))
    expect(screen.getByRole('button', { name: '导入插件' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '前往首页停止' }))
    expect(bridge.stopRuntime).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: '停止' }))
    await waitFor(() => expect(bridge.stopRuntime).toHaveBeenCalledOnce())

    // 模拟真机只发送停机开始事件，在请求返回时补上最终阶段。
    act(() => listener?.({ phase: 'stopping', downloadedBytes: 0, totalBytes: 0 }))
    expect((await screen.findAllByText('正在停止')).length).toBeGreaterThan(0)

    await act(async () => {
      finishStop({ ...readyState })
      await bridge.stopRuntime.mock.results[0].value
    })
    await waitFor(() => expect(screen.queryByText('正在停止')).toBeNull())
    expect(await screen.findByText('运行环境已停止')).toBeVisible()
    fireEvent.click(await screen.findByRole('button', { name: '首页' }))
    expect((await screen.findAllByText('已就绪')).length).toBeGreaterThan(0)
    fireEvent.click(await screen.findByRole('button', { name: '插件' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '导入插件' })).toBeEnabled())
  })

  it('进入导入页后仍选中插件入口，返回时保留搜索词', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.managePlugins.mockResolvedValue({ plugins: [] })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: '插件' }))
    const nav = within(screen.getByRole('navigation', { name: '底部导航' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '导入插件' })).toBeEnabled())
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索插件' }), { target: { value: 'example-plugin' } })
    fireEvent.click(screen.getByRole('button', { name: '导入插件' }))
    expect(await screen.findByRole('heading', { name: '导入插件' })).toBeInTheDocument()
    expect(nav.getByRole('button', { name: '插件' })).toHaveAttribute('aria-current', 'page')
    expect(nav.getAllByRole('button', { current: 'page' })).toHaveLength(1)
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回插件管理' }))
    expect(await screen.findByRole('searchbox', { name: '搜索插件' })).toHaveValue('example-plugin')
    expect(bridge.managePlugins.mock.calls).toEqual([[{ operation: 'list' }]])
  })
})

/**
 * 缺少本机运行组件（真机反馈）。
 *
 * 现象：首页写着「缺少本机运行组件 / 请安装支持当前 arm64 设备的新版应用。」，卡片写着
 * 「安装未完成」+ 一句通用的「运行环境操作失败，请重试…」，而**「重试安装」是灰的**：
 * 卡片让用户重试，按钮却因为同一个原因不响应，用户拿不到任何能执行的动作。
 *
 * 成因是两件完全不同的事被合成了一句文案：
 *  - 设备首选 ABI 不是 arm64-v8a —— 换安装包毫无用处，只能换设备；
 *  - APK 的 nativeLibraryDir 里缺 libdsh_proot.so / libdsh_proot_loader.so —— 必须换官方安装包。
 * 原生 `runnerAvailable()` 只回一个布尔，但前端手上已经有 `architecture`，足以分开。
 * 这里锁住修好后的契约：原因分开说、按钮可点、点击不会发起注定被拒绝的安装。
 */
describe('缺少本机运行组件', () => {
  beforeEach(beforeEachAppTest)

  const ABI_MISMATCH_MESSAGE = '这台设备的首选 CPU 架构是 armeabi-v7a，内置 PRoot 运行器只有 arm64-v8a 版本；换装新版应用不会改变这一点。'
  const MISSING_RUNNER_MESSAGE = '这个安装包里没有可用的 PRoot 运行器（libdsh_proot.so / libdsh_proot_loader.so 缺失或不可读）。请安装官方发布的 arm64 安装包。'

  it('设备架构不是 arm64 时如实说明换装应用无用，并从按钮上给出这条说明', async () => {
    bridge.getState.mockResolvedValue({
      phase: 'error',
      architecture: 'armeabi-v7a',
      updateAvailable: false,
      downloadedBytes: 0,
      totalBytes: 0,
      runnerAvailable: false,
      errorCode: 'RUNNER_UNAVAILABLE',
    })
    render(<App />)

    expect(await screen.findByText('缺少本机运行组件')).toBeVisible()
    expect(screen.getByText(ABI_MISMATCH_MESSAGE)).toBeVisible()

    const retry = screen.getByRole('button', { name: /重试安装/ })
    // 死按钮就是真机上的死局：卡片说「请重试」，按钮却点不动，也就没有任何一处会解释原因。
    expect(retry).toBeEnabled()

    fireEvent.click(retry)
    // 卡片 + 提示条各一条：同一句话从现在起有两个可见来源，用户点得动也读得到。
    await waitFor(() => expect(screen.getAllByText(ABI_MISMATCH_MESSAGE).length).toBeGreaterThanOrEqual(2))
    // 原生侧第一件事就是拒绝（RuntimeInstaller 的前置检查），不该发起这次注定失败的安装。
    expect(bridge.install).not.toHaveBeenCalled()
  })

  it('架构是 arm64 但安装包缺运行器时指向安装包本身', async () => {
    bridge.getState.mockResolvedValue({
      phase: 'error',
      architecture: 'arm64-v8a',
      updateAvailable: false,
      downloadedBytes: 0,
      totalBytes: 0,
      runnerAvailable: false,
      errorCode: 'RUNNER_UNAVAILABLE',
    })
    render(<App />)

    expect(await screen.findByText(MISSING_RUNNER_MESSAGE)).toBeVisible()
    // 架构正常时不能把责任推给设备架构。
    expect(screen.queryByText(ABI_MISMATCH_MESSAGE)).toBeNull()
    expect(screen.getByRole('button', { name: /重试安装/ })).toBeEnabled()
  })

  it('运行组件可用时不再显示这条提示', async () => {
    bridge.getState.mockResolvedValue({ ...notInstalledState })
    render(<App />)

    expect(await screen.findByRole('button', { name: '安装运行环境' })).toBeEnabled()
    expect(screen.queryByText('缺少本机运行组件')).toBeNull()
  })
})
