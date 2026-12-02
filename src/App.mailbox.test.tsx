import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { availableMailbox, beforeEachAppTest, bridge, openFilesPage, openSettingsPage, storageAccess, unavailableMailbox } from './__tests__/appTestHarness'
import type { MailboxImportResult } from './platform/types'

vi.mock('./platform/native', () => ({ runtimeBridge: bridge }))
vi.mock('./components/TerminalPanel', () => ({ TerminalPanel: () => <div data-testid="terminal-panel" /> }))
import { App } from './App'

const tar = (name: string) => ({ name, kind: 'file', bytes: 4096 })
const mailboxListing = (entries: ReturnType<typeof tar>[]) => ({ root: 'inbox', entries, truncated: false })
const showMailbox = async () => {
  render(<App />)
  await openFilesPage()
  fireEvent.click(screen.getByRole('button', { name: '投递区' }))
}

describe('文件管理投递区', () => {
  beforeEach(beforeEachAppTest)

  it('缺 Android 授权时显示引导，工作区仍能读取', async () => {
    await showMailbox()
    expect(await screen.findByText('需要授予「所有文件访问」')).toBeVisible()
    expect(screen.getByRole('button', { name: '去系统设置授权' })).toBeEnabled()
    expect(bridge.listManagedFiles).toHaveBeenCalledWith({ place: 'workspace' }, undefined)
    expect(bridge.importMailbox).not.toHaveBeenCalled()
    expect(bridge.exportMailbox).not.toHaveBeenCalled()
  })

  it('系统没有所有文件访问时显示控制台上传方式', async () => {
    bridge.getMailboxState.mockResolvedValue({ ...unavailableMailbox, supported: false, availability: 'unsupported' })
    bridge.getStorageAccessState.mockResolvedValue({ ...storageAccess, allFilesSupported: false })
    await showMailbox()
    expect(await screen.findByText(/可通过控制台上传/)).toBeVisible()
    expect(screen.queryByRole('button', { name: '去系统设置授权' })).toBeNull()
  })

  it('从系统授权页只收到焦点事件时，立即读取投递区并允许搬运', async () => {
    await showMailbox()
    fireEvent.click(await screen.findByRole('button', { name: '去系统设置授权' }))
    await waitFor(() => expect(bridge.openAllFilesAccessSettings).toHaveBeenCalledOnce())
    expect(screen.queryByRole('button', { name: '导入' })).toBeNull()
    bridge.getMailboxDirectory.mockClear()

    bridge.getMailboxState.mockResolvedValue(availableMailbox)
    bridge.getStorageAccessState.mockResolvedValue({ ...storageAccess, allFilesGranted: true })
    bridge.getMailboxDirectory.mockResolvedValue(mailboxListing([tar('workspace.tar')]))
    fireEvent.focus(window)

    expect(await screen.findByRole('button', { name: '导入' })).toBeEnabled()
    expect(bridge.getMailboxDirectory).toHaveBeenCalledWith('inbox', undefined)
    fireEvent.click(screen.getByRole('button', { name: '添加' }))
    expect(screen.getByRole('button', { name: /^把工作区导出到这里/ })).toBeEnabled()
  })

  it('归档超过通用看门狗时防止重复搬运，离开再回来仍可查看迟到结果', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      bridge.getMailboxState.mockResolvedValue(availableMailbox)
      bridge.getStorageAccessState.mockResolvedValue({ ...storageAccess, allFilesGranted: true })
      bridge.getMailboxDirectory.mockResolvedValue(mailboxListing([tar('workspace.tar')]))
      let finishImport!: (result: MailboxImportResult) => void
      bridge.importMailbox.mockImplementationOnce(() => new Promise<MailboxImportResult>(resolve => { finishImport = resolve }))

      await showMailbox()
      fireEvent.click(await screen.findByRole('button', { name: '导入' }))
      await act(async () => { await vi.advanceTimersByTimeAsync(46_000) })
      expect(screen.getByText('导入中…')).toBeVisible()
      fireEvent.click(screen.getByRole('button', { name: '返回' }))
      await screen.findByRole('heading', { name: '设置', level: 1 })
      await openFilesPage()
      fireEvent.click(screen.getByRole('button', { name: '投递区' }))

      expect(screen.getByText('导入中…')).toBeVisible()
      const importing = await screen.findByRole('button', { name: '导入' })
      expect(importing).toBeDisabled()
      fireEvent.click(importing)
      fireEvent.click(screen.getByRole('button', { name: '添加' }))
      const addDialog = screen.getByRole('dialog', { name: '添加到收件箱' })
      const exporting = within(addDialog).getByRole('button', { name: /^把工作区导出到这里/ })
      expect(exporting).toBeDisabled()
      fireEvent.click(exporting)
      expect(bridge.importMailbox).toHaveBeenCalledTimes(1)
      expect(bridge.exportMailbox).not.toHaveBeenCalled()

      await act(() => {
        finishImport({
          entryCount: 1, fileCount: 1, directoryCount: 0, symlinkCount: 0, hardlinkCount: 0,
          bytes: 1024, tarName: 'late-workspace.tar', tarBytes: 2048, verified: false,
          ignoredFiles: 0, target: 'mailbox-import',
        })
        return Promise.resolve()
      })
      expect(await screen.findByText(/归档已导入工作区 · late-workspace\.tar/)).toBeVisible()
      expect(exporting).toBeEnabled()
      fireEvent.click(within(addDialog).getByRole('button', { name: '关闭' }))
      expect(await screen.findByRole('button', { name: '导入' })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('归档期间手动保存立即提示忙碌，离页后等归档完成再保存草稿', async () => {
    bridge.getMailboxState.mockResolvedValue(availableMailbox)
    bridge.getStorageAccessState.mockResolvedValue({ ...storageAccess, allFilesGranted: true })
    let finishImport!: (result: MailboxImportResult) => void
    bridge.importMailbox.mockImplementationOnce(() => new Promise<MailboxImportResult>(resolve => { finishImport = resolve }))
    bridge.getMailboxDirectory.mockResolvedValue(mailboxListing([tar('workspace.tar')]))
    await showMailbox()
    fireEvent.click(await screen.findByRole('button', { name: '导入' }))
    fireEvent.click(screen.getByRole('button', { name: '返回' }))
    await openSettingsPage('模型与密钥')

    const key = screen.getByLabelText(/DeepSeek API Key/)
    fireEvent.change(key, { target: { value: 'unit-test-archive-draft' } })
    fireEvent.click(screen.getByRole('button', { name: '保存密钥' }))
    expect(await screen.findByText('运行环境或 Harness 版本操作正在进行，请完成后再试。')).toBeVisible()
    expect(key).toHaveValue('unit-test-archive-draft')
    expect(bridge.saveSettings).not.toHaveBeenCalled()
    await openSettingsPage('外观与显示', '显示与配色')
    expect(bridge.saveSettings).not.toHaveBeenCalled()

    await act(async () => {
      finishImport({
        entryCount: 1,
        fileCount: 1,
        directoryCount: 0,
        symlinkCount: 0,
        hardlinkCount: 0,
        bytes: 1024,
        tarName: 'workspace.tar',
        tarBytes: 2048,
        verified: false,
        ignoredFiles: 0,
        target: 'mailbox-import',
      })
      await Promise.resolve()
    })
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledTimes(1))
    expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      providerApiKeys: { deepseek: 'unit-test-archive-draft' },
    }))
  })

  it('同目录有两个 tar 时，导入实际点选的文件，原生收到归档名', async () => {
    bridge.getMailboxState.mockResolvedValue(availableMailbox)
    bridge.getMailboxDirectory.mockResolvedValue({ root: 'inbox', entries: [tar('first.tar'), tar('second.tar')], truncated: false })
    bridge.importMailbox.mockResolvedValue({ tarName: 'second.tar', verified: false })
    await showMailbox()
    await screen.findByText('second.tar')
    expect(bridge.importMailbox).not.toHaveBeenCalled()
    const row = screen.getByText('second.tar').closest('li')
    if (!row) throw new Error('缺少归档所在行')
    fireEvent.click(within(row).getByRole('button', { name: '导入' }))
    await waitFor(() => expect(bridge.importMailbox).toHaveBeenCalledWith({ root: 'inbox', archiveName: 'second.tar' }))
    expect(await screen.findByText(/second\.tar · 未附带清单/)).toBeVisible()
  })

  it('按会话保留仍存在的文件和通向它的目录，清除后显示全部', async () => {
    bridge.getMailboxState.mockResolvedValue(availableMailbox)
    const entries = [tar('match.tar'), tar('other.tar'), { name: 'team', kind: 'directory', bytes: 0 }]
    bridge.getMailboxDirectory.mockResolvedValue({ root: 'inbox', entries, truncated: false })
    bridge.listManagedFiles.mockImplementation((root: { place: string }) =>
      Promise.resolve({ entries: root.place === 'inbox' ? entries : [], truncated: false }))
    bridge.listSessions.mockResolvedValue({ status: 'ready', sessions: [{ id: 'session-a', title: '任务 A', updatedAt: 1, depth: 0 }], truncated: false })
    bridge.listMailboxSessionFiles.mockResolvedValue({
      references: [{ root: 'inbox', path: 'match.tar' }, { root: 'inbox', path: 'missing.tar' }, { root: 'inbox', path: 'team/result.tar' }, { root: 'outbox', path: 'other.tar' }],
      truncated: false,
    })
    await showMailbox()
    await screen.findByText('other.tar')
    expect(bridge.listMailboxSessionFiles).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '按会话筛选' }))
    const select = await screen.findByRole('combobox', { name: '选择会话' })
    fireEvent.change(select, { target: { value: 'session-a' } })
    await waitFor(() => expect(screen.queryByText('other.tar')).toBeNull())
    expect(await screen.findByText('match.tar')).toBeVisible()
    expect(screen.getByText('team')).toBeVisible()
    expect(screen.queryByText('missing.tar')).toBeNull()
    expect(bridge.listMailboxSessionFiles).toHaveBeenCalledWith('session-a')
    fireEvent.change(select, { target: { value: '' } })
    expect(await screen.findByText('other.tar')).toBeVisible()
  })

  it('发件箱子目录的导出实际落到当前路径', async () => {
    bridge.getMailboxState.mockResolvedValue(availableMailbox)
    bridge.getMailboxDirectory.mockImplementation((root: string, path?: string) => Promise.resolve({
      root, path, entries: path ? [] : [{ name: 'archives', kind: 'directory', bytes: 0 }], truncated: false,
    }))
    bridge.exportMailbox.mockResolvedValue({ exportDirectoryName: 'dsh-workspace-new' })
    await showMailbox()
    fireEvent.click(await screen.findByRole('button', { name: '发件箱' }))
    fireEvent.click(await screen.findByRole('button', { name: /^archives 目录$/ }))
    await waitFor(() => expect(bridge.getMailboxDirectory).toHaveBeenCalledWith('outbox', 'archives'))
    fireEvent.click(await screen.findByRole('button', { name: '添加' }))
    fireEvent.click(screen.getByRole('button', { name: /^把工作区导出到这里/ }))
    await waitFor(() => expect(bridge.exportMailbox).toHaveBeenCalledWith(undefined, 'archives', { root: 'outbox' }))
    expect(await screen.findByText(/dsh-workspace-new/)).toBeVisible()
  })
})
