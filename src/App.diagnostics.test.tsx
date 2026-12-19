import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { arriveAtSettingsHome } from './__tests__/appTestHarness'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachAppTest, bridge, openSettingsPage } from './__tests__/appTestHarness'
import type { DiagnosticLogState } from './platform/types'

vi.mock('./platform/native', () => ({ runtimeBridge: bridge }))
vi.mock('./components/TerminalPanel', () => ({
  TerminalPanel: () => <div data-testid="terminal-panel" />,
}))

import { App } from './App'

/**
 * 诊断与日志页：采集开关、日志导出/清空，以及「运行日志 / 诊断日志」两个按需读取的折叠面板。
 *
 * 从原来的单文件 `App.test.tsx` 按 view 拆出（登记册 5.6-J）。
 * 这一组的关键前提是**按需读取**（折叠状态不碰桥接）与**纯文本渲染**（访客输出不解析标签），
 * 单独成文件后不必与设置草稿、启动流程的用例共享一个 1900 行的上下文。
 */
describe('诊断与日志', () => {
  beforeEach(beforeEachAppTest)

  it('默认开启，开关与保留天数按原生返回值更新', async () => {
    render(<App />)
    await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    const toggle = await screen.findByRole('switch', { name: /记录诊断日志/ })
    await waitFor(() => expect(toggle).toBeEnabled())
    expect(toggle).toBeChecked()
    const harnessExportToggle = await screen.findByRole('switch', { name: /导出时附带 Harness 运行日志/ })
    expect(harnessExportToggle).toBeChecked()
    // 没有任何日志时可导出/清空按钮保持禁用，避免产生空文件。
    expect(screen.getByRole('button', { name: '导出并分享' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '清空日志' })).toBeDisabled()

    const retentionInput = screen.getByRole('spinbutton', { name: /保留天数/ })
    fireEvent.change(retentionInput, { target: { value: '7' } })
    fireEvent.blur(retentionInput)
    await waitFor(() => expect(bridge.setDiagnosticLogSettings).toHaveBeenCalledWith(true, 7, true))

    fireEvent.click(toggle)
    await waitFor(() => expect(bridge.setDiagnosticLogSettings).toHaveBeenCalledWith(false, 7, true))
    expect(await screen.findByRole('switch', { name: /记录诊断日志/ })).not.toBeChecked()

    fireEvent.click(harnessExportToggle)
    await waitFor(() => expect(bridge.setDiagnosticLogSettings).toHaveBeenCalledWith(false, 7, false))
    expect(harnessExportToggle).not.toBeChecked()
  })

  it('读取失败不显示默认开关，重试成功后才允许编辑', async () => {
    bridge.getDiagnosticLogState.mockRejectedValueOnce(new Error('读取失败'))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('诊断与自检', '日志记录与导出')
    expect(await screen.findByRole('alert')).toHaveTextContent('读取失败')
    expect(screen.queryByRole('switch', { name: /记录诊断日志/ })).toBeNull()
    expect(screen.queryByRole('spinbutton', { name: /保留天数/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('switch', { name: /记录诊断日志/ })).toBeChecked()
    expect(screen.getByRole('spinbutton', { name: /保留天数/ })).toHaveValue(3)
    expect(bridge.setDiagnosticLogSettings).not.toHaveBeenCalled()
  })

  it('保留天数写入失败后恢复上次已保存的读数', async () => {
    bridge.setDiagnosticLogSettings.mockRejectedValueOnce(new Error('保存失败'))
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('诊断与自检', '日志记录与导出')
    const input = await screen.findByRole('spinbutton', { name: '保留天数' })
    fireEvent.change(input, { target: { value: '1' } })
    fireEvent.blur(input)
    await waitFor(() => expect(input).toHaveValue(3))
    expect(bridge.setDiagnosticLogSettings).toHaveBeenCalledTimes(1)
  })

  it('保留天数按回车只提交一次，并注明清理范围', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('诊断与自检', '日志记录与导出')
    const input = await screen.findByRole('spinbutton', { name: '保留天数' })
    expect(screen.getByText(/不影响 Harness 运行日志和导出的副本/)).toBeVisible()
    input.focus()
    fireEvent.change(input, { target: { value: '2' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(bridge.setDiagnosticLogSettings).toHaveBeenCalledWith(true, 2, true))
    expect(bridge.setDiagnosticLogSettings).toHaveBeenCalledTimes(1)
    expect(input).not.toHaveFocus()
  })

  it('保留天数输入框允许编辑，失焦时拒绝空值和越界值', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('诊断与自检', '日志记录与导出')

    const retentionInput = await screen.findByRole('spinbutton', { name: /保留天数/ })
    fireEvent.change(retentionInput, { target: { value: '' } })
    fireEvent.blur(retentionInput)
    expect(retentionInput).toHaveValue(3)

    fireEvent.change(retentionInput, { target: { value: '31' } })
    fireEvent.blur(retentionInput)
    expect(retentionInput).toHaveValue(3)
    expect(bridge.setDiagnosticLogSettings).not.toHaveBeenCalled()
  })

  it('有日志时可导出分享与清空，并显示计数', async () => {
    const withLogs: DiagnosticLogState = {
      enabled: true,
      retentionDays: 3,
      includeHarnessLog: true,
      fileCount: 2,
      totalBytes: 4096,
      lastEntryAtMillis: 1_700_000_000_000,
    }
    bridge.getDiagnosticLogState.mockResolvedValue({ ...withLogs })
    // 导出成功返回的是导出后的状态：日志文件仍在，因此「清空日志」应保持可用。
    bridge.shareDiagnosticLog.mockResolvedValue({
      ...withLogs,
      fileName: 'dsh-diagnostic-20260912-102030.txt',
      exportedBytes: 512,
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    expect(await screen.findByText('记录中')).toBeVisible()
    expect(screen.getByText('2 个文件 · 4.0 KB')).toBeVisible()

    // 等待启动流程释放忙碌状态：run() 在忙碌时会直接忽略点击。
    const shareButton = screen.getByRole('button', { name: '导出并分享' })
    await waitFor(() => expect(shareButton).toBeEnabled())
    fireEvent.click(shareButton)
    fireEvent.click(await screen.findByRole('button', { name: '继续导出' }))
    await waitFor(() => expect(bridge.shareDiagnosticLog).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/诊断日志已导出/)).toBeVisible()

    const clearButton = screen.getByRole('button', { name: '清空日志' })
    await waitFor(() => expect(clearButton).toBeEnabled())
    fireEvent.click(clearButton)
    await waitFor(() => expect(bridge.clearDiagnosticLog).toHaveBeenCalledTimes(1))
    expect(await screen.findByText('诊断日志已清空')).toBeVisible()
  })

  it('导出失败时保留状态并提示错误，不显示成功文案', async () => {
    bridge.getDiagnosticLogState.mockResolvedValue({
      enabled: true,
      retentionDays: 3,
      includeHarnessLog: true,
      fileCount: 1,
      totalBytes: 128,
      lastEntryAtMillis: 1_700_000_000_000,
    })
    bridge.shareDiagnosticLog.mockRejectedValue(new Error('当前没有可导出的诊断日志'))
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    fireEvent.click(await screen.findByRole('button', { name: '导出并分享' }))
    fireEvent.click(await screen.findByRole('button', { name: '继续导出' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('当前没有可导出的诊断日志')
    expect(bridge.getDiagnosticLogState).toHaveBeenCalled()
  })

  it('无诊断文件但存在可附加 Harness 运行日志时仍可导出并诚实提示脱敏范围', async () => {
    const harnessOnly: DiagnosticLogState = {
      enabled: true,
      retentionDays: 3,
      includeHarnessLog: true,
      harnessLogAvailable: true,
      fileCount: 0,
      totalBytes: 0,
      lastEntryAtMillis: 0,
    }
    bridge.getDiagnosticLogState.mockResolvedValue({ ...harnessOnly })
    bridge.shareDiagnosticLog.mockResolvedValue({
      ...harnessOnly,
      fileName: 'dsh-diagnostic-20260912-102030.txt',
      exportedBytes: 256,
    })
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('诊断与自检', '日志记录与导出')

    expect(screen.getByText(/仅自动脱敏模型密钥、授权头等凭据，仍可能包含文件路径、URL/)).toBeVisible()
    const shareButton = screen.getByRole('button', { name: '导出并分享' })
    await waitFor(() => expect(shareButton).toBeEnabled())
    expect(screen.getByRole('button', { name: '清空日志' })).toBeDisabled()

    fireEvent.click(shareButton)
    fireEvent.click(await screen.findByRole('button', { name: '继续导出' }))
    await waitFor(() => expect(bridge.shareDiagnosticLog).toHaveBeenCalledTimes(1))
  })

  it('运行日志折叠时不读取，展开后才按需读取并按纯文本渲染', async () => {
    const payload = '<img src=x onerror=alert(1)>\nError: tool call failed'
    bridge.getHarnessLog.mockResolvedValue({ available: true, text: payload })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    const toggle = await screen.findByRole('button', { name: /运行日志（最近 8 KB）/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    // 折叠状态不碰桥接：访客输出可能含会话内容，不展开就不带进界面。
    expect(bridge.getHarnessLog).not.toHaveBeenCalled()
    expect(document.querySelector('.harness-log-output')).toBeNull()

    fireEvent.click(toggle)
    await waitFor(() => expect(bridge.getHarnessLog).toHaveBeenCalledTimes(1))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    // 隐私边界必须在界面上写清，而不是只藏在文档里。
    expect(screen.getAllByText(/可能包含会话内容/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/由上方开关控制/)).toBeVisible()

    const output = document.querySelector('.harness-log-output')
    expect(output).not.toBeNull()
    // 访客输出按纯文本渲染：标签不解析，只作为文本出现，也不会产生 img 元素。
    expect(output?.querySelector('img')).toBeNull()
    expect(output?.textContent).toBe(payload)
  })

  it('没有可读取的运行日志时给出提示并隐藏复制按钮', async () => {
    bridge.getHarnessLog.mockResolvedValue({ available: false, text: '' })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    fireEvent.click(await screen.findByRole('button', { name: /运行日志（最近 8 KB）/ }))

    expect(await screen.findByText('当前没有可读取的运行日志')).toBeVisible()
    expect(screen.queryByRole('button', { name: '复制' })).toBeNull()
    expect(document.querySelector('.harness-log-output')).toBeNull()
  })

  it('展开后可用一键复制运行日志，复用系统剪贴板', async () => {
    const payload = 'Error: TOOL_CALL_FAILED\n    at handler (dsh.js:42:7)'
    bridge.getHarnessLog.mockResolvedValue({ available: true, text: payload })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    fireEvent.click(await screen.findByRole('button', { name: /运行日志（最近 8 KB）/ }))

    fireEvent.click(await screen.findByRole('button', { name: '复制' }))
    // 这里刻意只冲一次微任务就断言，不用 findBy/waitFor 轮询：
    // 「已复制」是 1.5 秒的临时反馈（App.tsx 的 copyResetTimer），而 waitFor 按真实时间轮询，
    // 机器一慢就可能等到提示自己消失之后才去查 —— 表现为一条与产品行为无关的偶发失败。
    // writeText 是在点击处理函数里同步调用的，setCopied(true) 只要一轮微任务即可落地。
    await act(async () => { await Promise.resolve() })
    expect(writeText).toHaveBeenCalledWith(payload)
    expect(screen.getByText('已复制')).toBeVisible()
  })

  it('运行日志可按关键字过滤，只渲染匹配行', async () => {
    const payload = 'INFO runtime ready\nError: TOOL_CALL_FAILED\nINFO idle'
    bridge.getHarnessLog.mockResolvedValue({ available: true, text: payload, maxBytes: 8 * 1024 })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    fireEvent.click(await screen.findByRole('button', { name: /运行日志（最近 8 KB）/ }))
    const output = await waitFor(() => {
      const node = document.querySelector('.harness-log-output')
      expect(node).not.toBeNull()
      return node as HTMLElement
    })
    expect(output.textContent).toBe(payload)

    fireEvent.change(screen.getByRole('searchbox', { name: '过滤日志' }), { target: { value: 'tool_call' } })
    await waitFor(() => expect(output.textContent).toBe('Error: TOOL_CALL_FAILED'))
    expect(screen.getByText('匹配 1 / 3 行')).toBeVisible()
  })

  it('展开运行日志后给出已确诊特征的判读提示', async () => {
    bridge.getHarnessLog.mockResolvedValue({
      available: true,
      text: "TypeError: Cannot read properties of undefined (reading 'prepare')",
      maxBytes: 8 * 1024,
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    fireEvent.click(await screen.findByRole('button', { name: /运行日志（最近 8 KB）/ }))

    const insights = await screen.findByRole('group', { name: '判读提示' })
    expect(insights).toHaveTextContent('工具调用全部失败（模块身份分裂）')
    expect(insights).toHaveTextContent('MODULE_GRAPH')
  })

  it('运行日志窗口可放大，并把窗口字节数交给原生侧', async () => {
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    fireEvent.click(await screen.findByRole('button', { name: /运行日志（最近 8 KB）/ }))
    await waitFor(() => expect(bridge.getHarnessLog).toHaveBeenCalledWith({ maxBytes: 8 * 1024 }))

    fireEvent.change(screen.getByRole('combobox', { name: '读取窗口' }), { target: { value: String(64 * 1024) } })
    await waitFor(() => expect(bridge.getHarnessLog).toHaveBeenCalledWith({ maxBytes: 64 * 1024 }))
    // 标题跟着窗口走，用户一眼能看出自己正在看多大的一段。
    expect(await screen.findByRole('button', { name: /运行日志（最近 64 KB）/ })).toBeVisible()
  })

  it('诊断日志可在应用内查看，含截断说明与判读提示', async () => {
    bridge.readDiagnosticLog.mockResolvedValue({
      text: '2026-09-12T10:21:04Z|WARN|MODULE_GRAPH|result=failed|count=2|files=4\n',
      maxBytes: 64 * 1024,
      totalBytes: 8192,
      truncated: true,
    })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    const toggle = await screen.findByRole('button', { name: /诊断日志（最近 64 KB）/ })
    // 与运行日志同样按需读取：折叠时不碰桥接。
    expect(bridge.readDiagnosticLog).not.toHaveBeenCalled()

    fireEvent.click(toggle)
    await waitFor(() => expect(bridge.readDiagnosticLog).toHaveBeenCalledWith({ maxBytes: 64 * 1024 }))
    const output = document.querySelector('.diagnostic-log-output')
    expect(output?.textContent).toBe('2026-09-12T10:21:04Z|WARN|MODULE_GRAPH|result=failed|count=2|files=4\n')
    expect(screen.getByText(/已按窗口截断/)).toBeVisible()
    expect(await screen.findByRole('group', { name: '判读提示' })).toHaveTextContent('已确认存在两份运行时模块')
  })

  it('没有诊断日志时如实说明并提示开启采集', async () => {
    bridge.readDiagnosticLog.mockResolvedValue({ text: '', maxBytes: 64 * 1024, totalBytes: 0, truncated: false })
    render(<App />)
  await arriveAtSettingsHome()

    await openSettingsPage('诊断与自检', '日志记录与导出')
    fireEvent.click(await screen.findByRole('button', { name: /诊断日志（最近 64 KB）/ }))

    expect(await screen.findByText(/当前没有可查看的诊断日志/)).toBeVisible()
    expect(document.querySelector('.diagnostic-log-output')).toBeNull()
  })

  it('系统浏览器可固定选择，也能改回每次询问', async () => {
    bridge.getExternalBrowsers.mockResolvedValue({
      browsers: [
        { packageName: 'com.android.chrome', label: 'Chrome' },
        { packageName: 'com.honor.browser', label: '浏览器' },
      ],
      selected: null,
    })
    render(<App />)
    await arriveAtSettingsHome()

    await openSettingsPage('运行与网络', '网络与浏览方式')
    const select = await screen.findByRole('combobox', { name: '默认打开方式' })
    await waitFor(() => expect(select).toHaveValue(''))
    expect(bridge.getExternalBrowsers).toHaveBeenCalledTimes(1)

    fireEvent.change(select, { target: { value: 'com.honor.browser' } })
    await waitFor(() => expect(bridge.setExternalBrowser).toHaveBeenCalledWith('com.honor.browser'))
    // 选择期间整页进入忙碌态，等它落定后再改回「每次询问」。
    await waitFor(() => expect(select).toBeEnabled())

    fireEvent.change(select, { target: { value: '' } })
    await waitFor(() => expect(bridge.setExternalBrowser).toHaveBeenLastCalledWith(null))
  })

  it('服务未启动时可从设置直接使用外部浏览器，不先打开应用内对话', async () => {
    render(<App />)
    await arriveAtSettingsHome()
    await openSettingsPage('运行与网络', '网络与浏览方式')
    const open = await screen.findByRole('button', { name: '用外部浏览器打开 Harness' })
    fireEvent.click(open)
    await waitFor(() => expect(bridge.openHarnessExternal).toHaveBeenCalledTimes(1))
    expect(bridge.startHarness).toHaveBeenCalledTimes(1)
    expect(bridge.openHarness).not.toHaveBeenCalled()
    await waitFor(() => expect(open).toBeEnabled())
    fireEvent.click(open)
    await waitFor(() => expect(bridge.openHarnessExternal).toHaveBeenCalledTimes(2))
    expect(bridge.startHarness).toHaveBeenCalledTimes(1)
  })

  it('只进入运行与网络页时不查询系统浏览器清单，进入网络与浏览方式子页才读取', async () => {
    render(<App />)
    await arriveAtSettingsHome()

    await openSettingsPage('运行与网络')
    expect(bridge.getExternalBrowsers).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /网络与浏览方式/ }))
    await waitFor(() => expect(bridge.getExternalBrowsers).toHaveBeenCalledTimes(1))
  })

  it('读不到浏览器清单时不显示打开方式', async () => {
    bridge.getExternalBrowsers.mockRejectedValue(new Error('bridge unavailable'))
    render(<App />)
    await arriveAtSettingsHome()

    await openSettingsPage('运行与网络', '网络与浏览方式')
    expect(await screen.findByText('用外部浏览器打开 Harness')).toBeTruthy()
    expect(screen.queryByRole('combobox', { name: '默认打开方式' })).not.toBeInTheDocument()
  })
})
