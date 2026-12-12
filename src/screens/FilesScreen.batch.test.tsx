import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ManagedDirectory, RuntimeBridge } from '../platform/types'
import { FilesScreen } from './FilesScreen'

const { list, mutate } = vi.hoisted(() => ({
  list: vi.fn<RuntimeBridge['listManagedFiles']>(),
  mutate: vi.fn<RuntimeBridge['mutateManagedFiles']>(),
}))
vi.mock('../platform/native', () => ({ runtimeBridge: { listManagedFiles: list, mutateManagedFiles: mutate } }))

const files = ['甲.txt', '乙.txt', '丙.txt'].map(name => ({ name, kind: 'file' as const, bytes: 12 }))
const folder = (name: string) => ({ name, kind: 'directory' as const, bytes: 0 })
const page = (entries: ManagedDirectory['entries'], path?: string, nextCursor?: string): ManagedDirectory =>
  ({ entries, path, truncated: Boolean(nextCursor), nextCursor })
const workspace = { place: 'workspace' }

function props(mount = '文档'): ComponentProps<typeof FilesScreen> {
  const guestPath = '/mnt/user/1'
  const path = '/storage/emulated/0/' + mount
  return {
    archiveTransfer: null, busy: null, mailbox: null, mailboxReadFailed: false, mailboxDirectory: null,
    mailboxDirectoryReadFailed: false, lastMailboxImport: null, lastMailboxExport: null, storageAccess: null,
    filesRoot: { kind: 'storage', path, guestPath }, storageDirsReadFailed: false, storageDirectoryReadFailed: false,
    storageDirectory: { guestPath, entries: files, truncated: false },
    storageDirs: {
      supported: true, granted: true, active: true, level: 'T2', count: 1, maxDirectories: 8,
      entries: [{ index: 1, guestPath, path, displayName: mount, available: true, availability: 'available', level: 'T2' }],
    },
    onAddStorageDirectory: vi.fn(), onRemoveStorageDirectory: vi.fn(), onImportMailbox: vi.fn(), onExportMailbox: vi.fn(),
    onOpenAllFilesAccess: vi.fn(), onRefreshMailbox: vi.fn(), onSelectFilesRoot: vi.fn(), onOpenFilesDirectory: vi.fn(),
    onExternalFileAction: vi.fn(), onBack: vi.fn(),
  }
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

async function selectAll() {
  fireEvent.click(await screen.findByRole('button', { name: '选择' }))
  click('全选')
}

async function transfer(action: '复制' | '移动') {
  fireEvent.click(await screen.findByRole('button', { name: '资料 目录' }))
  await selectAll()
  click(action)
  fireEvent.click(await screen.findByRole('button', { name: '目标' }))
  await waitFor(() => expect(screen.getByRole('button', { name: '确定' })).toBeEnabled())
  click('确定')
}

async function retryButton() {
  const button = await screen.findByRole('button', { name: '仅重试失败项' })
  await waitFor(() => expect(button).toBeEnabled())
  return button
}

describe('文件管理多选', () => {
  beforeEach(() => {
    list.mockReset().mockImplementation((_root, path) => Promise.resolve(page(
      path === '资料' ? files : path ? [] : [folder('资料'), folder('目标')], path)))
    mutate.mockReset().mockResolvedValue(undefined)
  })

  it('复制按原生返回逐项结算，失败仍继续，多轮重试不重复成功项或泄露异常', async () => {
    let finish!: () => void
    mutate.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
      .mockRejectedValueOnce({ code: 'FILES_TARGET_EXISTS' })
      .mockRejectedValueOnce(new Error('不展示的内部异常'))
    render(<FilesScreen {...props()} />)
    await transfer('复制')
    const meter = screen.getByRole('progressbar', { name: '复制' })
    expect(meter).toHaveAttribute('aria-valuenow', '0')
    expect(meter).toHaveAttribute('aria-valuemax', '3')
    fireEvent.keyDown(meter, { key: 'Escape' })
    expect(screen.getByRole('button', { name: '关闭' })).toBeDisabled()
    expect(mutate).toHaveBeenCalledTimes(1)
    finish()
    const retry = await retryButton()
    const result = screen.getByRole('dialog', { name: '复制' })
    expect(result).toHaveTextContent('已处理 3/3 项，成功 1 项，失败 2 项')
    expect(result).toHaveTextContent('目标位置已有同名项目')
    expect(result).toHaveTextContent('操作失败，请稍后重试')
    expect(result).not.toHaveTextContent('不展示的内部异常')
    expect(result).not.toHaveTextContent('甲.txt')
    mutate.mockResolvedValueOnce(undefined).mockRejectedValueOnce({ code: 'FILES_NO_SPACE' })
    act(() => {
      fireEvent.click(retry)
      fireEvent.click(retry)
    })
    await retryButton()
    expect(result).toHaveTextContent('成功 2 项，失败 1 项')
    expect(result).toHaveTextContent('存储空间不足')
    expect(result).not.toHaveTextContent('乙.txt')
    click('仅重试失败项')
    expect(await screen.findByText('已处理 3/3 项，成功 3 项，失败 0 项')).toBeVisible()
    expect(screen.queryByRole('button', { name: '仅重试失败项' })).toBeNull()
    expect(mutate.mock.calls).toEqual([0, 1, 2, 1, 2, 2].map(index =>
      [workspace, 'copy', '资料/' + files[index].name, '目标/' + files[index].name]))
    click('完成')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('移动失败计入已处理数，目标目录响应过期时不重试写入', async () => {
    let finish!: () => void
    mutate.mockRejectedValueOnce({ code: 'FILES_ACTION_FAILED' })
      .mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    render(<FilesScreen {...props()} />)
    await transfer('移动')
    expect(await screen.findByText('已处理 1/3 项，成功 0 项，失败 1 项')).toBeVisible()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
    expect(mutate).toHaveBeenCalledTimes(2)
    finish()
    const retry = await retryButton()
    list.mockResolvedValueOnce(page([], '其它目录'))
    fireEvent.click(retry)
    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取目录，请重试')
    expect(screen.getByRole('dialog')).toHaveTextContent('操作失败，请稍后重试')
    expect(list).toHaveBeenLastCalledWith(workspace, '目标')
    expect(mutate).toHaveBeenCalledTimes(3)
    expect(mutate).toHaveBeenLastCalledWith(workspace, 'move', '资料/丙.txt', '目标/丙.txt')
    fireEvent.click(await retryButton())
    expect(await screen.findByText('已处理 3/3 项，成功 3 项，失败 0 项')).toBeVisible()
    expect(mutate).toHaveBeenLastCalledWith(workspace, 'move', '资料/甲.txt', '目标/甲.txt')
    expect(mutate).toHaveBeenCalledTimes(4)
  })

  it('删除重试只确认失败项，取消保留结果，确认后跳过大小变化的同名文件', async () => {
    list.mockResolvedValue(page(files))
    mutate.mockRejectedValueOnce({ code: 'FILES_ACTION_FAILED' }).mockResolvedValueOnce(undefined).mockRejectedValueOnce({})
    render(<FilesScreen {...props()} />)
    await selectAll()
    click('删除')
    expect(mutate).not.toHaveBeenCalled()
    click('删除 3 个项目')
    fireEvent.click(await retryButton())
    const confirm = screen.getByRole('dialog', { name: '删除 2 个项目？' })
    expect(confirm).toHaveTextContent('删除不可撤销')
    expect(confirm).toHaveTextContent('甲.txt')
    expect(confirm).toHaveTextContent('丙.txt')
    expect(confirm).not.toHaveTextContent('乙.txt')
    click('取消')
    fireEvent.click(await retryButton())
    expect(mutate).toHaveBeenCalledTimes(3)
    list.mockResolvedValue(page([{ ...files[0], bytes: 99 }, files[2]]))
    click('删除 2 个项目')
    expect(await screen.findByText('文件或目录已变化，请重新选择。')).toBeVisible()
    expect(screen.getByRole('dialog')).toHaveTextContent('成功 2 项，失败 1 项')
    expect(mutate).toHaveBeenCalledTimes(4)
    expect(mutate).toHaveBeenLastCalledWith(workspace, 'delete', '丙.txt', undefined)
    expect(screen.queryByRole('button', { name: '仅重试失败项' })).toBeNull()
  })

  it('重试核对后续分页中的源文件，不重做已移动的首项', async () => {
    list.mockImplementation((_root, path, cursor) => Promise.resolve(path === '资料'
      ? cursor ? page([files[1]], path) : page([files[0]], path, '1:甲.txt')
      : page(path ? [] : [folder('资料')], path)))
    mutate.mockResolvedValueOnce(undefined).mockRejectedValueOnce({})
    render(<FilesScreen {...props()} />)
    fireEvent.click(await screen.findByRole('button', { name: '资料 目录' }))
    fireEvent.click(await screen.findByRole('button', { name: '加载更多' }))
    await screen.findByText('乙.txt')
    await selectAll()
    click('移动')
    await waitFor(() => expect(screen.getByRole('button', { name: '确定' })).toBeEnabled())
    click('确定')
    fireEvent.click(await retryButton())
    expect(await screen.findByText('已处理 2/2 项，成功 2 项，失败 0 项')).toBeVisible()
    expect(mutate.mock.calls).toEqual([0, 1, 1].map(index => [workspace, 'move', '资料/' + files[index].name, files[index].name]))
  })

  it('已选目录、自身子目录、越界名称与尚未返回的目录均不能作为目标', async () => {
    const entries = [folder('资料'), folder('../越界'), files[0], folder('目标')]
    list.mockResolvedValue(page(entries))
    render(<FilesScreen {...props()} />)
    fireEvent.click(await screen.findByRole('button', { name: '选择' }))
    click('资料 目录')
    fireEvent.click(screen.getByRole('button', { name: /^甲.txt / }))
    click('复制')
    const dialog = within(screen.getByRole('dialog'))
    expect(await dialog.findByRole('button', { name: '资料' })).toBeDisabled()
    expect(dialog.getByRole('button', { name: '../越界' })).toBeDisabled()
    expect(dialog.getByRole('button', { name: '确定' })).toBeDisabled()
    let loaded!: (value: ManagedDirectory) => void
    list.mockReturnValueOnce(new Promise(resolve => { loaded = resolve }))
    click('目标')
    const submit = dialog.getByRole<HTMLButtonElement>('button', { name: '确定' })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.form!)
    loaded(page([], '资料/子目录'))
    expect(await dialog.findByRole('alert')).toHaveTextContent('无法读取目录，请重试')
    expect(submit).toBeDisabled()
    expect(mutate).not.toHaveBeenCalled()
  })

  it('共享目录换绑时停止后续删除，迟到结果不刷新同号新挂载', async () => {
    const initial = props()
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    mutate.mockReturnValueOnce(pending)
    const view = render(<FilesScreen {...initial} />)
    click('共享目录')
    await selectAll()
    click('删除')
    expect(screen.getByRole('dialog')).toHaveTextContent('会删除手机上的原文件，无法撤销。')
    click('删除 3 个项目')
    expect(mutate).toHaveBeenCalledWith({ place: 'shared', guestPath: '/mnt/user/1' }, 'delete', '甲.txt', undefined)
    view.rerender(<FilesScreen {...props('另一个挂载')} />)
    await act(async () => {
      finish()
      await pending
    })
    expect(mutate).toHaveBeenCalledTimes(1)
    expect(initial.onOpenFilesDirectory).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('拒绝越界和多段源名称，只允许重试合法的失败项', async () => {
    list.mockResolvedValue(page([{ ...files[0], name: '../越界' }, { ...files[1], name: '子目录/文件' }, files[2]]))
    mutate.mockRejectedValueOnce({ code: 'FILES_NO_SPACE' })
    render(<FilesScreen {...props()} />)
    await selectAll()
    click('删除')
    click('删除 3 个项目')
    const retry = await retryButton()
    expect(screen.getAllByText('文件路径无效')).toHaveLength(2)
    expect(mutate.mock.calls).toEqual([[workspace, 'delete', '丙.txt', undefined]])
    fireEvent.click(retry)
    expect(screen.getByRole('dialog', { name: '删除 1 个项目？' })).toHaveTextContent('丙.txt')
    click('删除 1 个项目')
    expect(await screen.findByText('已处理 3/3 项，成功 1 项，失败 2 项')).toBeVisible()
    expect(mutate).toHaveBeenCalledTimes(2)
    expect(mutate).toHaveBeenLastCalledWith(workspace, 'delete', '丙.txt', undefined)
  })

  it('删除重试确认后离页，迟到的核验结果不能再触发写入', async () => {
    list.mockResolvedValue(page(files))
    mutate.mockRejectedValueOnce({})
    const view = render(<FilesScreen {...props()} />)
    await selectAll()
    click('删除')
    click('删除 3 个项目')
    fireEvent.click(await retryButton())
    let finish!: (result: ManagedDirectory) => void
    const pending = new Promise<ManagedDirectory>(resolve => { finish = resolve })
    list.mockReturnValueOnce(pending)
    click('删除 1 个项目')
    expect(screen.getByRole('progressbar')).toBeVisible()
    view.unmount()
    await act(async () => {
      finish(page(files))
      await pending
    })
    expect(mutate).toHaveBeenCalledTimes(3)
  })

  it('分页游标没有前进时中止核验，不把缺页当作文件消失，也不重放部分删除', async () => {
    list.mockResolvedValue(page(files))
    mutate.mockRejectedValue({ code: 'FILES_NO_SPACE' })
    render(<FilesScreen {...props()} />)
    await selectAll()
    click('删除')
    click('删除 3 个项目')
    fireEvent.click(await retryButton())
    list.mockClear().mockResolvedValueOnce(page([files[0]], undefined, '1:甲.txt'))
      .mockResolvedValueOnce({ ...page([], undefined, '1:甲.txt'), truncated: false })
    click('删除 3 个项目')
    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取目录，请重试')
    expect(screen.getByRole('dialog')).toHaveTextContent('成功 0 项，失败 3 项')
    expect(list).toHaveBeenCalledTimes(2)
    expect(mutate).toHaveBeenCalledTimes(3)
  })
})
