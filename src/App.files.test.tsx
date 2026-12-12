import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

const original = { text: '原文', revision: 'b'.repeat(64) }

async function editPlan(text: string) {
  bridge.readManagedTextFile.mockResolvedValue(original)
  fireEvent.click(await screen.findByRole('button', { name: 'plan.md 的操作' }))
  clickButton('编辑文本')
  const editor = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: '文件内容' })
  fireEvent.change(editor, { target: { value: text } })
  return editor
}

// 等地址实际变过一次，避免把异步回退尚未开始时的文件页误认为已经恢复。
async function traverseHistory(direction: 'back' | 'forward') {
  await act(async () => {
    const traversed = new Promise<void>(resolve => window.addEventListener('hashchange', () => resolve(), { once: true }))
    window.history[direction]()
    await traversed
  })
}

async function traverseFromEditor(direction: 'back' | 'forward') {
  const origin: unknown = window.history.state
  await traverseHistory(direction)
  await waitFor(() => expect(window.location.hash).toBe('#files'))
  expect(window.history.state).toEqual(origin)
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

  it('关闭、取消、遮罩、Escape 和原生取消都先询问，继续编辑保留草稿，改回原文后直接关闭', async () => {
    render(<App />)
    await openFilesPage()
    const editor = await editPlan('未保存的内容')
    const dialog = screen.getByRole('dialog')
    editor.setSelectionRange(1, 3)
    for (const exit of [
      () => clickButton('关闭'),
      () => clickButton('取消'),
      () => fireEvent.click(dialog, { clientX: 10, clientY: 10 }),
      () => fireEvent.keyDown(editor, { key: 'Escape' }),
      () => fireEvent(dialog, new Event('cancel', { cancelable: true })),
    ]) {
      exit()
      expect(screen.getByRole('dialog', { name: '要保存对“plan.md”的修改吗？' })).toBeVisible()
      expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
      expect(screen.getByRole('button', { name: '放弃修改' })).toBeEnabled()
      clickButton('继续编辑')
      expect(editor).toBeVisible()
      expect(editor).toHaveValue('未保存的内容')
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([1, 3])
    }
    fireEvent.change(editor, { target: { value: original.text } })
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    clickButton('取消')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(bridge.writeManagedTextFile).not.toHaveBeenCalled()
  })

  it('系统返回只处理当前弹窗，再次返回继续编辑，放弃后一步回设置且没有新增历史', async () => {
    render(<App />)
    await openFilesPage()
    const length = window.history.length
    const push = vi.spyOn(window.history, 'pushState')
    try {
      const editor = await editPlan('待确认')
      await traverseFromEditor('back')
      expect(screen.getByRole('button', { name: '继续编辑' })).toBeVisible()
      await traverseFromEditor('back')
      expect(editor).toBeVisible()
      expect(editor).toHaveValue('待确认')
      await traverseFromEditor('back')
      clickButton('放弃修改')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(bridge.writeManagedTextFile).not.toHaveBeenCalled()
      expect(bridge.readManagedTextFile).toHaveBeenCalledTimes(1)
      expect(window.location.hash).toBe('#files')
      clickButton('返回')
      expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeVisible()
      expect(window.location.hash).toBe('#settings')
      expect(push).not.toHaveBeenCalled()
      expect(window.history.length).toBe(length)
    } finally {
      push.mockRestore()
    }
  })

  it('后退回文件页再编辑时，前进和后退均保护草稿，关闭后仍能前进到原来的设置记录', async () => {
    render(<App />)
    await openFilesPage()
    const nav = within(screen.getByRole('navigation', { name: '底部导航' }))
    fireEvent.click(nav.getByRole('button', { name: '设置' }))
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeVisible()
    const next: unknown = window.history.state
    const length = window.history.length
    await traverseHistory('back')
    const editor = await editPlan('前进时保留的内容')

    await traverseFromEditor('forward')
    clickButton('继续编辑')
    expect(editor).toHaveValue('前进时保留的内容')
    expect(editor).toHaveFocus()
    await traverseFromEditor('back')
    clickButton('保存')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(bridge.writeManagedTextFile).toHaveBeenCalledWith({ place: 'workspace' }, 'plan.md', '前进时保留的内容', original.revision)
    await traverseHistory('forward')
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeVisible()
    expect(window.history.state).toEqual(next)
    expect(window.history.length).toBe(length)
  })

  it('多次从底部设置重进文件页时，系统返回不误跳到更早的同名文件页', async () => {
    render(<App />)
    await openFilesPage()
    const nav = within(screen.getByRole('navigation', { name: '底部导航' }))
    fireEvent.click(nav.getByRole('button', { name: '设置' }))
    const previous: unknown = window.history.state
    fireEvent.click(await screen.findByRole('button', { name: /文件管理/ }))
    await editPlan('第二次打开')
    await traverseFromEditor('back')
    clickButton('放弃修改')
    // 两条文件记录的地址和前序视图相同，要实际后退才能发现回错了位置。
    await traverseHistory('back')
    expect(window.history.state).toEqual(previous)
    expect(await screen.findByRole('heading', { name: '设置', level: 1 })).toBeVisible()
  })

  it('确认保存允许清空文件，仍使用读取时的版本，成功后关闭并刷新目录', async () => {
    render(<App />)
    await openFilesPage()
    const editor = await editPlan('')
    expect(editor.maxLength).toBe(1024 * 1024)
    bridge.listManagedFiles.mockClear()
    clickButton('取消')
    clickButton('保存')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(bridge.writeManagedTextFile).toHaveBeenCalledWith({ place: 'workspace' }, 'plan.md', '', original.revision)
    expect(bridge.listManagedFiles).toHaveBeenCalledTimes(1)
  })

  it('写入期间连按保存和系统返回不重复提交或关窗，版本冲突后保留草稿并允许重试', async () => {
    let reject!: (reason: Error) => void
    bridge.writeManagedTextFile.mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail }))
    render(<App />)
    await openFilesPage()
    const editor = await editPlan('我的修改')
    bridge.listManagedFiles.mockClear()
    clickButton('关闭')
    const form = editor.form!
    const discard = screen.getByRole('button', { name: '放弃修改' })
    act(() => {
      clickButton('保存')
      fireEvent.submit(form)
      fireEvent.click(discard)
    })
    expect(editor).toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: '关闭' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled()
    fireEvent.keyDown(editor, { key: 'Escape' })
    await traverseFromEditor('back')
    expect(editor).toBeVisible()
    expect(bridge.writeManagedTextFile).toHaveBeenCalledTimes(1)
    const conflict = '原文件已在其他位置修改，请重新读取后再保存'
    reject(Object.assign(new Error(conflict), { code: 'FILES_CONFLICT' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(conflict)
    expect(editor).toHaveValue('我的修改')
    expect(editor).not.toHaveAttribute('readonly')
    expect(bridge.listManagedFiles).not.toHaveBeenCalled()
    expect(bridge.readManagedTextFile).toHaveBeenCalledTimes(1)
    clickButton('保存')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(bridge.writeManagedTextFile).toHaveBeenCalledTimes(2)
    expect(bridge.writeManagedTextFile).toHaveBeenLastCalledWith({ place: 'workspace' }, 'plan.md', '我的修改', original.revision)
    expect(bridge.listManagedFiles).toHaveBeenCalledTimes(1)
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
