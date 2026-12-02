import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { availableMailbox, beforeEachAppTest, bridge, openFilesPage, storageAccess, unavailableMailbox } from './__tests__/appTestHarness'
import type { ManagedDirectory, StorageDirsState } from './platform/types'

vi.mock('./platform/native', () => ({ runtimeBridge: bridge }))
vi.mock('./components/TerminalPanel', () => ({ TerminalPanel: () => <div data-testid="terminal-panel" /> }))
import { App } from './App'

const directory = { name: 'notes', kind: 'directory', bytes: 0 } as const
const file = { name: 'plan.md', kind: 'file', bytes: 2048 } as const
const shared = {
  index: 1, path: '/storage/emulated/0/Documents/Notes', displayName: 'Documents/Notes',
  guestPath: '/mnt/user/1', availability: 'available', level: 'T2', available: true,
} as const
const snapshot = (entries: ManagedDirectory['entries'], path?: string) => ({ entries, path, truncated: false })
const directories: StorageDirsState = {
  entries: [shared], count: 1, maxDirectories: 8, supported: true, granted: true, level: 'T2', active: true,
}

function clickButton(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}

describe('文件管理', () => {
  beforeEach(() => {
    beforeEachAppTest()
    bridge.getMailboxState.mockResolvedValue(availableMailbox)
    bridge.getStorageAccessState.mockResolvedValue({ ...storageAccess, allFilesGranted: true })
    bridge.getStorageDirs.mockResolvedValue(directories)
    bridge.listManagedFiles.mockResolvedValue(snapshot([directory, file]))
    bridge.getMailboxDirectory.mockResolvedValue({ ...snapshot([file]), root: 'inbox' })
    bridge.getStorageDirectory.mockResolvedValue({ ...snapshot([directory, file]), guestPath: shared.guestPath })
  })

  it('先打开工作区，另外两个入口与它同级，可以返回设置', async () => {
    render(<App />)
    await openFilesPage()
    expect(await screen.findByText('plan.md')).toBeVisible()
    const tabs = within(screen.getByRole('navigation', { name: '文件位置' }))
    expect(tabs.getByRole('button', { name: '工作区' })).toHaveAttribute('aria-pressed', 'true')
    expect(tabs.getByRole('button', { name: '投递区' })).toBeVisible()
    expect(tabs.getByRole('button', { name: '共享目录' })).toBeVisible()
    expect(within(screen.getByRole('navigation', { name: '当前路径' })).getByRole('button', { name: '/root' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '为什么' })).toBeNull()
    clickButton('返回')
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeVisible()
  })

  it('系统区使用同一套菜单，只有一次删除确认，确认前无原生写入', async () => {
    render(<App />)
    await openFilesPage()
    clickButton('文件位置')
    clickButton('/opt/dsh')
    expect(await screen.findByRole('heading', { name: '/opt/dsh' })).toBeVisible()
    expect(screen.queryByRole('button', { name: '为什么' })).toBeNull()
    await screen.findByText('plan.md')
    expect(screen.getByRole('button', { name: '新建' })).toBeEnabled()
    clickButton('plan.md 的操作')
    const menu = screen.getByRole('dialog', { name: 'plan.md' })
    for (const name of [/打开/, /分享/, /重命名/, /移动到/]) expect(within(menu).getByRole('button', { name })).toBeEnabled()
    fireEvent.click(within(menu).getByRole('button', { name: /^删除/ }))
    const confirm = screen.getByRole('dialog', { name: '删除 1 个项目？' })
    expect(confirm).toHaveTextContent('删除不可撤销')
    expect(bridge.mutateManagedFiles).not.toHaveBeenCalled()
    fireEvent.click(within(confirm).getByRole('button', { name: '删除 1 个项目' }))
    await waitFor(() => expect(bridge.mutateManagedFiles).toHaveBeenCalledWith({ place: 'dsh' }, 'delete', 'plan.md', undefined))
  })

  it('共享目录新建文件落在所选挂载点，原生不接收宿主路径', async () => {
    render(<App />)
    await openFilesPage()
    clickButton('共享目录')
    await screen.findByText('plan.md')
    fireEvent.click(await screen.findByRole('button', { name: '新建' }))
    clickButton(/^新建文件 /)
    fireEvent.change(screen.getByRole('textbox', { name: '名称' }), { target: { value: 'draft.md' } })
    clickButton('确定')
    await waitFor(() => expect(bridge.mutateManagedFiles).toHaveBeenCalledWith({ place: 'shared', guestPath: '/mnt/user/1' }, 'file', 'draft.md'))
  })

  it('按面包屑浏览并通过目录清单返回所选挂载点', async () => {
    bridge.getStorageDirectory.mockImplementation((_guestPath: string, path?: string) =>
      Promise.resolve({ ...snapshot(path ? [file] : [directory], path), guestPath: shared.guestPath }))
    render(<App />)
    await openFilesPage()
    clickButton('共享目录')
    fireEvent.click(await screen.findByRole('button', { name: /^notes 目录$/ }))
    await waitFor(() => expect(bridge.getStorageDirectory).toHaveBeenCalledWith('/mnt/user/1', 'notes'))
    expect(await screen.findByText('plan.md')).toBeVisible()
    clickButton('目录 1')
    clickButton(/^Documents\/Notes/)
    expect(await screen.findByRole('button', { name: /^notes 目录$/ })).toBeVisible()
  })

  it('重新授予文件访问权限后恢复原来的共享目录和子目录', async () => {
    const backup = { ...directory, name: 'backup' }
    const archive = { ...file, name: 'archive.tar' }
    bridge.getStorageDirectory.mockImplementation((guestPath: string, path?: string) =>
      Promise.resolve({ ...snapshot(path ? [archive] : [backup], path), guestPath }))
    render(<App />)
    await openFilesPage()
    clickButton('共享目录')
    fireEvent.click(await screen.findByRole('button', { name: 'backup 目录' }))
    expect(await screen.findByRole('button', { name: '导入' })).toBeEnabled()

    bridge.getMailboxState.mockResolvedValue(unavailableMailbox)
    bridge.getStorageAccessState.mockResolvedValue(storageAccess)
    bridge.getStorageDirs.mockResolvedValue({ ...directories, granted: false, entries: [
      { ...shared, available: false, availability: 'needsPermission', level: 'T0' },
    ] })
    fireEvent.focus(window)
    expect(await screen.findByText('需要授予「所有文件访问」')).toBeVisible()
    expect(screen.queryByRole('button', { name: '导入' })).toBeNull()
    bridge.getStorageDirectory.mockClear()

    bridge.getMailboxState.mockResolvedValue(availableMailbox)
    bridge.getStorageAccessState.mockResolvedValue({ ...storageAccess, allFilesGranted: true })
    bridge.getStorageDirs.mockResolvedValue(directories)
    fireEvent.focus(window)
    expect(await screen.findByText('archive.tar')).toBeVisible()
    expect(bridge.getStorageDirectory).toHaveBeenCalledWith('/mnt/user/1', 'backup')
    expect(screen.getByRole('button', { name: '导入' })).toBeEnabled()
  })

  it('多选分享走一个系统分享请求，文件夹也可以选', async () => {
    render(<App />)
    await openFilesPage()
    fireEvent.click(await screen.findByRole('button', { name: '选择' }))
    clickButton('全选')
    fireEvent.click(screen.getByRole('button', { name: '分享' }))
    await waitFor(() => expect(bridge.managedFileAction).toHaveBeenCalledWith({ place: 'workspace' }, 'share', ['notes', 'plan.md']))
  })

  it('分页后能编辑 /root 下的隐藏目录文件，并且保存时使用原始版本', async () => {
    bridge.listManagedFiles.mockResolvedValueOnce({ ...snapshot([file]), truncated: true, nextCursor: '1:plan.md' })
      .mockResolvedValueOnce(snapshot([{ name: '.dsh', kind: 'directory', bytes: 0 }]))
      .mockResolvedValue(snapshot([{ name: 'settings.yml', kind: 'file', bytes: 8 }], '.dsh'))
    bridge.readManagedTextFile.mockResolvedValue({ text: 'value: 1', revision: 'a'.repeat(64) })
    render(<App />)
    await openFilesPage()
    fireEvent.click(await screen.findByRole('button', { name: '加载更多' }))
    fireEvent.click(await screen.findByRole('button', { name: '.dsh 目录' }))
    fireEvent.click(await screen.findByRole('button', { name: 'settings.yml 的操作' }))
    clickButton('编辑文本')
    const editor = await screen.findByRole('textbox', { name: '文件内容' })
    expect(editor).toHaveValue('value: 1')
    fireEvent.change(editor, { target: { value: 'value: 2' } })
    clickButton('保存')
    await waitFor(() => expect(bridge.writeManagedTextFile).toHaveBeenCalledWith({ place: 'workspace' }, '.dsh/settings.yml', 'value: 2', 'a'.repeat(64)))
  })

  it('删除投递区文件先说明会删除手机原件', async () => {
    render(<App />)
    await openFilesPage()
    clickButton('投递区')
    fireEvent.click(await screen.findByRole('button', { name: 'plan.md 的操作' }))
    clickButton(/^删除 不能撤销/)
    expect(screen.getByRole('dialog')).toHaveTextContent('会删除手机上的原文件，无法撤销。')
    clickButton('取消')
    expect(bridge.mutateManagedFiles).not.toHaveBeenCalled()
  })
})
