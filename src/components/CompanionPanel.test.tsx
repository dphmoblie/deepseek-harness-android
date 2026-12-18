import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as CompanionClient from '../companion/client'
import type { CompanionDevice, CompanionSession, CompanionTask } from '../companion/types'
import { CompanionPanel } from './CompanionPanel'

const client = vi.hoisted(() => ({
  defaultEndpoint: 'http://127.0.0.1:8787',
  connect: vi.fn(),
  disconnect: vi.fn(),
  status: vi.fn(),
  keepAlive: vi.fn(),
  devices: vi.fn(),
  sessions: vi.fn(),
  createSession: vi.fn(),
  addSessionMembers: vi.fn(),
  sessionSnapshot: vi.fn(),
  task: vi.fn(),
  createTask: vi.fn(),
}))

vi.mock('../companion/client', async importOriginal => ({
  ...await importOriginal<typeof CompanionClient>(),
  companion: client,
  companionFileDigest: () => Promise.resolve('e'.repeat(64)),
  newCompanionRequestId: () => 'ui-test',
}))

const connection = { endpoint: 'https://companion.example.test', deviceId: 'phone-local' }
const session: CompanionSession = {
  id: 'ses-test', title: '测试会话', creatorId: 'phone-local', memberDeviceIds: ['phone-local'],
}
const done: CompanionTask = { id: 'task-1', operation: 'files.read', status: 'succeeded', targetDeviceId: 'pc-1' }

function device(id: string, platform: string, name: string, workspaceIds: string[]): CompanionDevice {
  return { id, platform, name, online: true, workspaceIds, capabilities: ['device.info', 'files.list', 'files.read'] }
}

function inbox(id: string, name = '同名电脑'): CompanionDevice {
  const target = device(id, 'windows', name, ['windows-inbox'])
  target.capabilities.push('files.write')
  return target
}

function showReadResult(recipients: CompanionDevice[]) {
  client.devices.mockResolvedValue(recipients)
  client.sessionSnapshot.mockResolvedValue({ session, tasks: [done] })
  client.task.mockResolvedValue({ ...done, result: { content: '待发送报告', sha256: 'a'.repeat(64), relativePath: 'reports/report.txt' } })
  return render(<CompanionPanel onBack={vi.fn()} />)
}

function deviceOptions(label: string) {
  return Array.from(screen.getByLabelText<HTMLSelectElement>(label).options).slice(1)
}

describe('设备协同面板', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    client.status.mockResolvedValue(connection)
    client.disconnect.mockResolvedValue(undefined)
    client.keepAlive.mockResolvedValue(undefined)
    client.devices.mockResolvedValue([
      device('foreign-browser', 'browser', '另一个浏览器', []),
      device('phone-local', 'android', '本机手机', ['phone-workspace']),
      device('pc-1', 'windows', '我的电脑', ['project']),
    ])
    client.sessions.mockResolvedValue([session])
    client.sessionSnapshot.mockResolvedValue({ session, tasks: [] })
    client.addSessionMembers.mockResolvedValue({ ...session, memberDeviceIds: ['phone-local', 'pc-1'] })
    client.createTask.mockResolvedValue(done)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('绑定返回的当前设备身份，按工作区定位执行设备并只加入一次成员', async () => {
    render(<CompanionPanel onBack={vi.fn()} />)
    await screen.findByText('已连接')
    expect(screen.getByLabelText('服务地址')).toHaveValue(connection.endpoint)
    expect(screen.getByText('手机 · 此设备')).toBeVisible()

    fireEvent.change(screen.getByLabelText('操作'), { target: { value: 'files.read' } })
    fireEvent.change(screen.getByLabelText('工作区'), { target: { value: 'project' } })
    fireEvent.change(screen.getByLabelText('相对路径'), { target: { value: 'report.txt' } })
    expect(screen.getByLabelText('执行设备')).toHaveDisplayValue(/我的电脑 · 电脑/)
    const run = screen.getByRole('button', { name: '运行协同任务' })
    fireEvent.click(run)
    await waitFor(() => expect(client.createTask).toHaveBeenCalledWith({
      requestId: 'ui-test', sourceDeviceId: 'phone-local', sessionId: 'ses-test',
      targetDeviceId: 'pc-1', operation: 'files.read', payload: { workspaceId: 'project', relativePath: 'report.txt' },
    }))
    expect(client.addSessionMembers).toHaveBeenCalledWith('ses-test', ['pc-1'])
    expect(client.addSessionMembers).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(run).toBeEnabled())
    fireEvent.click(run)
    await waitFor(() => expect(client.createTask).toHaveBeenCalledTimes(2))
    expect(client.addSessionMembers).toHaveBeenCalledTimes(1)
  })

  it('同名工作区绑定多个设备时等待选择，发起任务后使用所选标识', async () => {
    client.devices.mockResolvedValue([
      device('pc-1', 'windows', '同名电脑', ['project']),
      device('pc-2', 'windows', '同名电脑', ['project']),
    ])
    client.addSessionMembers.mockResolvedValue({ ...session, memberDeviceIds: ['phone-local', 'pc-2'] })
    render(<CompanionPanel onBack={vi.fn()} />)
    await screen.findByText('已连接')

    fireEvent.change(screen.getByLabelText('操作'), { target: { value: 'files.list' } })
    expect(screen.getByLabelText('工作区')).toHaveValue('project')
    expect(screen.getByRole('button', { name: '运行协同任务' })).toBeDisabled()
    const [first, second] = deviceOptions('执行设备')
    expect(first.text).not.toBe(second.text)
    fireEvent.change(screen.getByLabelText('执行设备'), { target: { value: second.value } })
    fireEvent.click(screen.getByRole('button', { name: '运行协同任务' }))
    await waitFor(() => expect(client.createTask).toHaveBeenCalledWith(expect.objectContaining({
      operation: 'files.list', targetDeviceId: 'pc-2',
    })))
  })

  it('重新打开面板恢复已完成任务及其文件内容，刷新失败时隐藏原始错误', async () => {
    client.sessionSnapshot.mockResolvedValue({ session, tasks: [done] })
    client.task.mockResolvedValue({ ...done, result: { content: '已同步的报告', relativePath: 'report.txt' } })
    render(<CompanionPanel onBack={vi.fn()} />)
    await screen.findByText('已同步的报告')

    client.devices.mockRejectedValueOnce(new Error('服务返回的敏感调试信息'))
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    await screen.findByText('未连接')
    expect(screen.getByRole('alert')).toHaveTextContent('刷新协同状态失败')
    expect(screen.queryByText('服务返回的敏感调试信息')).toBeNull()
    expect(screen.getByRole('button', { name: '运行协同任务' })).toBeDisabled()
  })

  it('从读取结果发送文件到手机收件区并保留原摘要', async () => {
    const shared = { ...session, memberDeviceIds: ['phone-local', 'pc-1'] }
    const phone = device('phone-local', 'android', '本机手机', ['android-private'])
    phone.capabilities.push('files.write')
    const content = '中文报告'
    const sha256 = 'f'.repeat(64)
    client.devices.mockResolvedValue([phone, device('pc-1', 'windows', '我的电脑', ['project'])])
    client.sessions.mockResolvedValue([shared])
    client.sessionSnapshot.mockResolvedValue({ session: shared, tasks: [done] })
    client.task.mockResolvedValue({ ...done, result: { content, sha256, relativePath: 'reports/report.txt' } })
    render(<CompanionPanel onBack={vi.fn()} />)
    await screen.findByText(content)
    expect(screen.getByLabelText('发送到收件区')).toHaveDisplayValue(/本机手机 · 手机/)
    expect(screen.getByRole('button', { name: '发送文件' })).toHaveAccessibleDescription(/^请确认收件设备：#[A-F0-9]{8} · 本机手机 · 手机收件区$/)
    fireEvent.click(screen.getByRole('button', { name: '发送文件' }))
    await waitFor(() => expect(client.createTask).toHaveBeenCalledWith({
      requestId: 'ui-test', sourceDeviceId: 'phone-local', sessionId: 'ses-test',
      targetDeviceId: 'phone-local', operation: 'files.write',
      payload: { workspaceId: 'android-private', relativePath: 'report.txt', content, sha256 },
    }))
    expect(client.addSessionMembers).not.toHaveBeenCalled()
  })

  it('同名收件设备在成员、执行和收件列表共用短码，刷新重排后仍向确认的设备发送', async () => {
    const first = inbox('dev_00112233aaaaaaaaaaaaaaaa44556677')
    const second = inbox('dev_00112233bbbbbbbbbbbbbbbb44556677')
    const { container } = showReadResult([first, second])
    const select = await screen.findByLabelText('发送到收件区')
    const send = screen.getByRole('button', { name: '发送文件' })
    expect(send).toBeDisabled()
    const codes = deviceOptions('发送到收件区').map(option => option.value)
    expect(new Set(codes).size).toBe(2)
    for (const label of ['选择要加入会话的设备', '执行设备', '发送到收件区']) {
      expect(deviceOptions(label).map(option => option.text)).toEqual(codes.map(code => `${code} · 同名电脑 · 电脑`))
    }
    for (const target of [first, second]) expect(container.innerHTML).not.toContain(target.id)
    fireEvent.change(select, { target: { value: codes[1] } })
    const preview = `请确认收件设备：${codes[1]} · 同名电脑 · 电脑收件区`
    expect(screen.getByText(preview)).toBeVisible()
    expect(send).toHaveAccessibleDescription(preview)

    client.devices.mockResolvedValue([second, first])
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    await waitFor(() => expect(send).toBeEnabled())
    expect(deviceOptions('发送到收件区').map(option => option.value)).toEqual([codes[1], codes[0]])
    expect(select).toHaveValue(codes[1])
    expect(send).toHaveAccessibleDescription(preview)
    expect(client.addSessionMembers).not.toHaveBeenCalled()
    fireEvent.click(send)
    await waitFor(() => expect(client.createTask).toHaveBeenCalledWith(expect.objectContaining({
      targetDeviceId: second.id, operation: 'files.write',
      payload: { workspaceId: 'windows-inbox', relativePath: 'report.txt', content: '待发送报告', sha256: 'a'.repeat(64) },
    })))
    expect(client.addSessionMembers).toHaveBeenCalledWith(session.id, [second.id])
  })

  it('未编辑时默认目标被轮询替换，执行和收件均须重新选择，即使只剩一台', async () => {
    vi.useFakeTimers()
    const original = inbox('pc-2')
    const replacement = inbox('pc-3')
    showReadResult([original])
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    const send = screen.getByRole('button', { name: '发送文件' })
    const run = screen.getByRole('button', { name: '运行协同任务' })
    expect(send).toBeEnabled()
    expect(run).toBeEnabled()
    client.devices.mockResolvedValue([replacement])
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(screen.getByText('原收件设备已不可用，请重新选择。')).toBeVisible()
    expect(screen.getByText('原执行设备已不可用，请重新选择。')).toBeVisible()
    expect(screen.queryByText(/请确认收件设备/)).toBeNull()
    for (const label of ['执行设备', '发送到收件区']) {
      expect(screen.getByLabelText(label)).toHaveValue('')
      expect(screen.getByLabelText(label)).toBeEnabled()
    }
    expect(send).toBeDisabled()
    expect(run).toBeDisabled()
    fireEvent.click(send)
    fireEvent.click(run)
    expect(client.createTask).not.toHaveBeenCalled()
    expect(client.addSessionMembers).not.toHaveBeenCalled()

    const [option] = deviceOptions('发送到收件区')
    fireEvent.change(screen.getByLabelText('发送到收件区'), { target: { value: option.value } })
    expect(send).toHaveAccessibleDescription(`请确认收件设备：${option.value} · 同名电脑 · 电脑收件区`)
    expect(run).toBeDisabled()
    fireEvent.click(send)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(client.createTask).toHaveBeenCalledWith(expect.objectContaining({ targetDeviceId: replacement.id, operation: 'files.write' }))
  })

  it('手动刷新时已选收件设备失去写入能力，候选清空再恢复也不改发，保留文件名', async () => {
    const original = inbox('pc-2')
    const other = inbox('pc-3')
    showReadResult([original, other])
    const select = await screen.findByLabelText('发送到收件区')
    const [chosen, remaining] = deviceOptions('发送到收件区')
    fireEvent.change(select, { target: { value: chosen.value } })
    fireEvent.change(screen.getByLabelText('收件文件名'), { target: { value: 'draft.txt' } })
    const send = screen.getByRole('button', { name: '发送文件' })
    const reload = screen.getByRole('button', { name: '刷新' })
    const readOnly = { ...original, capabilities: ['files.read'] }
    client.devices.mockResolvedValue([readOnly])
    fireEvent.click(reload)
    await screen.findByText('原收件设备已不可用，请重新选择。')
    expect(select).toBeDisabled()
    expect(send).toBeDisabled()

    client.devices.mockResolvedValue([readOnly, other])
    fireEvent.click(reload)
    await waitFor(() => expect(select).toBeEnabled())
    expect(select).toHaveValue('')
    expect(send).toBeDisabled()
    expect(screen.getByLabelText('收件文件名')).toHaveValue('draft.txt')
    expect(client.createTask).not.toHaveBeenCalled()
    fireEvent.change(select, { target: { value: remaining.value } })
    expect(send).toHaveAccessibleDescription(`请确认收件设备：${remaining.value} · 同名电脑 · 电脑收件区`)
    fireEvent.click(send)
    await waitFor(() => expect(client.createTask).toHaveBeenCalledWith(expect.objectContaining({
      targetDeviceId: other.id, operation: 'files.write',
      payload: { workspaceId: 'windows-inbox', relativePath: 'draft.txt', content: '待发送报告', sha256: 'a'.repeat(64) },
    })))
  })

  it('原会话消失时不把旧文件带到另一会话的默认收件设备', async () => {
    showReadResult([inbox('pc-2')])
    await screen.findByText('待发送报告')
    fireEvent.change(screen.getByLabelText('收件文件名'), { target: { value: 'draft.txt' } })
    const next = { ...session, id: 'ses-next', title: '另一会话' }
    client.sessions.mockResolvedValue([next])
    client.devices.mockResolvedValue([inbox('pc-3')])
    client.sessionSnapshot.mockResolvedValue({ session: next, tasks: [] })
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    await screen.findByText('原会话已不可用，请重新选择。')
    expect(screen.getByLabelText('会话')).toHaveValue('')
    expect(screen.queryByText('待发送报告')).toBeNull()
    expect(screen.queryByRole('button', { name: '发送文件' })).toBeNull()
    expect(client.sessionSnapshot).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByLabelText('会话'), { target: { value: next.id } })
    await waitFor(() => expect(client.sessionSnapshot).toHaveBeenLastCalledWith(next.id, { limit: 1 }))
    expect(screen.queryByText('待发送报告')).toBeNull()
    expect(client.createTask).not.toHaveBeenCalled()
  })

  it('设备名含路径、凭据或自身标识时只以短码和平台核对目标', async () => {
    const targets = [inbox('pc-2', 'C:\\private\\reports'), inbox('pc-3', 'Bearer 示例值'), inbox('pc-4', '电脑 pc-4')]
    const { container } = showReadResult(targets)
    const select = await screen.findByLabelText('发送到收件区')
    for (const target of targets) expect(container.innerHTML).not.toContain(target.name)
    for (const option of deviceOptions('发送到收件区')) {
      expect(option.text).toMatch(/^#[A-F0-9]{8} · 电脑$/)
      fireEvent.change(select, { target: { value: option.value } })
      expect(screen.getByRole('status')).toHaveTextContent(`请确认收件设备：${option.value} · 电脑收件区`)
    }
    expect(client.createTask).not.toHaveBeenCalled()
  })

  it('服务短暂不可达时自动恢复连接并继续显示会话任务', async () => {
    vi.useFakeTimers()
    client.devices.mockRejectedValueOnce(new Error('COMPANION_NETWORK_UNAVAILABLE'))
    client.sessionSnapshot.mockResolvedValue({ session, tasks: [done] })
    client.task.mockResolvedValue({ ...done, result: { content: '重连后的报告' } })
    render(<CompanionPanel onBack={vi.fn()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByText('协同服务暂时不可达')).toBeVisible()
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
    expect(screen.getByText('已连接')).toBeVisible()
    expect(screen.getByText('重连后的报告')).toBeVisible()
  })

  it('切换服务失败后显示恢复连接的实际地址和切换错误', async () => {
    vi.useFakeTimers()
    const newEndpoint = 'https://unreachable.example.test'
    client.connect.mockRejectedValue(new Error('COMPANION_NETWORK_UNAVAILABLE'))
    render(<CompanionPanel onBack={vi.fn()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })

    fireEvent.change(screen.getByLabelText('服务地址'), { target: { value: newEndpoint } })
    fireEvent.click(screen.getByRole('button', { name: '连接并读取设备' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByText('未连接')).toBeVisible()

    await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
    expect(screen.getByText('已连接')).toBeVisible()
    expect(screen.getByLabelText('服务地址')).toHaveValue(newEndpoint)
    expect(screen.getByText(`当前连接地址 ${connection.endpoint}`)).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent('协同服务暂时不可达')
  })

  it('设备和会话尚在恢复时禁用断开，恢复后可以正常断开', async () => {
    const phone = device('phone-local', 'android', '本机手机', [])
    let finish!: (devices: CompanionDevice[]) => void
    client.devices.mockReturnValue(new Promise<CompanionDevice[]>(resolve => { finish = resolve }))
    render(<CompanionPanel onBack={vi.fn()} />)

    const disconnect = await screen.findByRole('button', { name: '断开协同连接' })
    expect(disconnect).toBeDisabled()
    fireEvent.click(disconnect)
    expect(client.disconnect).not.toHaveBeenCalled()

    await act(() => Promise.resolve().then(() => finish([phone])))
    expect(disconnect).toBeEnabled()
    fireEvent.click(disconnect)
    await screen.findByText('未连接')
    expect(client.disconnect).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(phone.name)).toBeNull()
  })

  it('轮询得到另一条读取任务时发送草稿仍绑定原来的文件', async () => {
    vi.useFakeTimers()
    const shared = { ...session, memberDeviceIds: ['phone-local', 'pc-1'] }
    const phone = device('phone-local', 'android', '本机手机', ['android-private'])
    phone.capabilities.push('files.write')
    const content = '原报告'
    const sha256 = 'a'.repeat(64)
    const newer = { ...done, id: 'task-2', createdAt: '2026-12-09T00:00:05.000Z' }
    client.devices.mockResolvedValue([phone, device('pc-1', 'windows', '我的电脑', ['project'])])
    client.sessions.mockResolvedValue([shared])
    client.sessionSnapshot.mockResolvedValue({ session: shared, tasks: [done] })
    client.task.mockResolvedValue({ ...done, result: { content, sha256, relativePath: 'reports/original.txt' } })
    render(<CompanionPanel onBack={vi.fn()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByText(content)).toBeVisible()
    fireEvent.change(screen.getByLabelText('收件文件名'), { target: { value: 'received.txt' } })

    client.sessionSnapshot.mockResolvedValue({ session: shared, tasks: [newer] })
    client.task.mockResolvedValue({ ...newer, result: { content: '新报告', sha256: 'b'.repeat(64), relativePath: 'reports/new.txt' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
    expect(client.sessionSnapshot).toHaveBeenLastCalledWith(shared.id, { limit: 1 })
    expect(client.task).toHaveBeenLastCalledWith(newer.id)
    expect(screen.getByText(content)).toBeVisible()
    expect(screen.queryByText('新报告')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '发送文件' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(client.createTask).toHaveBeenCalledWith(expect.objectContaining({
      targetDeviceId: phone.id,
      payload: { workspaceId: 'android-private', relativePath: 'received.txt', content, sha256 },
    }))
  })

  it('接力只请求获准会话的原执行端，并在续发后显示同会话回复', async () => {
    const handoff: CompanionSession = { id: 'ses-handoff', title: '电脑上的对话', handoff: true, creatorId: 'pc-1', memberDeviceIds: ['pc-1', 'phone-local'] }
    client.sessions.mockResolvedValue([session, handoff, { ...handoff, id: 'ses-other', title: '其他设备会话', memberDeviceIds: ['pc-1', 'other'] }])
    const snapshot = (text: string): CompanionTask => ({ ...done, operation: 'dsh.snapshot', result: { turnState: 'idle', messages: [{ role: 'assistant', text }] } })
    client.createTask.mockResolvedValueOnce(snapshot('过往对话记录'))
      .mockResolvedValueOnce({ ...done, operation: 'dsh.prompt', result: { accepted: true } })
      .mockResolvedValueOnce(snapshot('同一会话的新回复'))
    render(<CompanionPanel onBack={vi.fn()} />)

    await screen.findByText('过往对话记录')
    expect(screen.queryByText('其他设备会话')).toBeNull()
    expect(client.createTask).toHaveBeenCalledWith({ requestId: 'ui-test', sourceDeviceId: 'phone-local', sessionId: 'ses-handoff',
      targetDeviceId: 'pc-1', operation: 'dsh.snapshot' })
    const composer = screen.getByLabelText('继续对话')
    const send = screen.getByRole('button', { name: '发送到运行设备' })
    fireEvent.change(composer, { target: { value: '/help' } })
    expect(send).toBeDisabled()
    fireEvent.change(composer, { target: { value: '继续刚才的讨论' } })
    fireEvent.click(send)

    expect(await screen.findByText('同一会话的新回复')).toBeVisible()
    expect(client.createTask).toHaveBeenCalledWith({ requestId: 'ui-test', sourceDeviceId: 'phone-local', sessionId: 'ses-handoff',
      targetDeviceId: 'pc-1', operation: 'dsh.prompt', payload: { text: '继续刚才的讨论' } })
  })

  it('按读取回执绑定原设备和摘要，收到文件冲突后保留编辑草稿', async () => {
    const owner = device('pc-1', 'windows', '我的电脑', ['project'])
    owner.capabilities.push('files.replace')
    const shared = { ...session, memberDeviceIds: ['phone-local', 'pc-1'] }
    const sha256 = 'a'.repeat(64)
    const replaced: CompanionTask = { ...done, id: 'replace-1', requestId: 'ui-test', operation: 'files.replace', status: 'failed', error: { code: 'FILE_CHANGED', message: '冲突' } }
    client.devices.mockResolvedValue([owner])
    client.sessions.mockResolvedValue([shared])
    client.sessionSnapshot.mockResolvedValue({ session: shared, tasks: [done] })
    client.task.mockResolvedValue({ ...done, result: { content: '原文', workspaceId: 'project', relativePath: 'test.txt', sha256 } })
    client.createTask.mockImplementationOnce(() => {
      client.sessionSnapshot.mockResolvedValue({ session: shared, tasks: [replaced] })
      client.task.mockResolvedValue(replaced)
      return Promise.resolve(replaced)
    })
    render(<CompanionPanel onBack={vi.fn()} />)

    fireEvent.click(await screen.findByRole('button', { name: '编辑原文件' }))
    const editor = screen.getByLabelText('编辑原文件 · test.txt')
    expect(editor).toHaveValue('原文')
    fireEvent.change(editor, { target: { value: '保留我的草稿' } })
    const save = screen.getByRole('button', { name: '保存修改' })
    fireEvent.click(save)
    expect(await screen.findByText('原文件已变更。草稿仍在，请重新读取后合并修改。')).toBeVisible()
    expect(editor).toHaveValue('保留我的草稿')
    expect(save).toBeDisabled()
    expect(client.createTask).toHaveBeenCalledWith({ requestId: 'ui-test', sourceDeviceId: 'phone-local', sessionId: 'ses-test',
      targetDeviceId: 'pc-1', operation: 'files.replace', payload: { workspaceId: 'project', relativePath: 'test.txt',
        content: '保留我的草稿', sha256: 'e'.repeat(64), expectedSha256: sha256 } })
  })
})
