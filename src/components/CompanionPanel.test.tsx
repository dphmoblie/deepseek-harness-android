import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CompanionDevice, CompanionSession, CompanionTask } from '../companion/types'
import { CompanionPanel } from './CompanionPanel'

const client = vi.hoisted(() => ({
  defaultEndpoint: 'http://127.0.0.1:8787',
  connect: vi.fn(),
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

vi.mock('../companion/client', () => ({
  companion: client,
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

describe('设备协同面板', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    client.status.mockResolvedValue(connection)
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
    expect(screen.getByLabelText('执行设备')).toHaveValue('pc-1')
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
    fireEvent.change(screen.getByLabelText('执行设备'), { target: { value: 'pc-2' } })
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
    expect(screen.getByLabelText('发送到收件区')).toHaveValue('phone-local')
    fireEvent.click(screen.getByRole('button', { name: '发送文件' }))
    await waitFor(() => expect(client.createTask).toHaveBeenCalledWith({
      requestId: 'ui-test', sourceDeviceId: 'phone-local', sessionId: 'ses-test',
      targetDeviceId: 'phone-local', operation: 'files.write',
      payload: { workspaceId: 'android-private', relativePath: 'report.txt', content, sha256 },
    }))
    expect(client.addSessionMembers).not.toHaveBeenCalled()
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
})
