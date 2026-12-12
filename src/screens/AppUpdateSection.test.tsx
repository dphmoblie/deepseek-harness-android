import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppUpdateState } from '../platform/types'
import { AppUpdateSection } from './AppUpdateSection'

const local: AppUpdateState = {
  installedVersion: '0.2.0', installedVersionCode: 22, channel: 'stable', installAllowed: true,
}
const cached = { ...local, cached: true, checkedAt: 1_700_000_000_000 }
const fresh = { ...cached, cached: false }
const release = { version: '0.3.0', bytes: 4096, sha256: 'a'.repeat(64), notes: '更新说明正文' }

function updateProps() {
  return {
    loadLocalUpdate: vi.fn<() => Promise<AppUpdateState>>().mockResolvedValue(local),
    loadUpdate: vi.fn<(forceRefresh?: boolean) => Promise<AppUpdateState>>().mockResolvedValue(fresh),
    setUpdateChannel: vi.fn(),
    downloadUpdate: vi.fn().mockResolvedValue(undefined),
    installUpdate: vi.fn().mockResolvedValue(undefined),
    subscribeProgress: vi.fn().mockResolvedValue({ remove: vi.fn() }),
    openInstallSettings: vi.fn(),
    notify: vi.fn(),
    reminderEnabled: true,
    onReminderEnabledChange: vi.fn(),
    reminderStorageAvailable: true,
  }
}

function expectUnconfirmed() {
  expect(screen.queryByText('已是最新')).toBeNull()
  expect(screen.queryByText(/发布页上没有更新/)).toBeNull()
  expect(screen.queryByText(/发布信息已从网络检查/)).toBeNull()
}

describe('应用更新的本次检查与历史缓存', () => {
  afterEach(() => vi.restoreAllMocks())

  it('首次检查时缓存无更新不代表本次已确认，原生网络不可用时显示离线和上次检查时间', async () => {
    const props = updateProps()
    props.loadLocalUpdate.mockResolvedValue(cached)
    let rejectCheck!: (error: unknown) => void
    props.loadUpdate.mockReturnValue(new Promise((_, reject) => { rejectCheck = reject }))
    render(<AppUpdateSection {...props} />)

    await screen.findByText('0.2.0（22）')
    expectUnconfirmed()
    expect(screen.getByText('正在检查')).toBeVisible()
    await act(async () => {
      rejectCheck({ code: 'DOWNLOAD_NETWORK_UNAVAILABLE' })
      await Promise.resolve()
    })
    expectUnconfirmed()
    expect(screen.getByText('离线')).toBeVisible()
    expect(screen.getByText(/上次检查：/)).toBeVisible()
    expect(screen.getByRole('button', { name: '重新检查' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '下载更新' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '安装更新' })).toBeDisabled()
  })

  it('手动重查失败撤下之前的联网成功结论，重试成功才恢复，兼容不带时间戳的成功响应', async () => {
    const props = updateProps()
    props.loadUpdate.mockResolvedValueOnce(fresh).mockRejectedValueOnce(new Error('内部异常详情')).mockResolvedValueOnce(local)
    render(<AppUpdateSection {...props} />)

    expect(await screen.findByText('已是最新')).toBeVisible()
    expect(screen.getByText(/发布信息已从网络检查/)).toBeVisible()
    const retry = screen.getByRole('button', { name: '重新检查' })
    fireEvent.click(retry)
    expectUnconfirmed()
    await screen.findByRole('alert')
    expectUnconfirmed()
    expect(screen.getByText('读取失败')).toBeVisible()
    expect(screen.queryByText('离线')).toBeNull()
    expect(screen.queryByText(/内部异常详情/)).toBeNull()
    fireEvent.click(retry)
    expect(await screen.findByText('已是最新')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(props.loadUpdate.mock.calls).toEqual([[true], [true], [true]])
  })

  it('本地版本晚于远端失败返回时仍是未检查，保留离线提示和本地频道', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const props = updateProps()
    let resolveLocal!: (state: AppUpdateState) => void
    props.loadLocalUpdate.mockReturnValue(new Promise(resolve => { resolveLocal = resolve }))
    props.loadUpdate.mockRejectedValue(new Error('请求失败'))
    render(<AppUpdateSection {...props} />)

    await screen.findByRole('button', { name: '重试' })
    await act(async () => {
      resolveLocal({ ...local, channel: 'beta' })
      await Promise.resolve()
    })
    expectUnconfirmed()
    expect(screen.getByText('未检查')).toBeVisible()
    expect(screen.getByText('离线')).toBeVisible()
    expect(screen.getByRole('switch', { name: '接收测试版本' })).toBeChecked()
  })

  it('只返回缓存或带刷新失败标记时，旧时间戳都不能证明已是最新', async () => {
    const props = updateProps()
    props.loadUpdate.mockResolvedValueOnce(cached).mockResolvedValueOnce({ ...cached, refreshFailed: true })
    render(<AppUpdateSection {...props} />)

    await screen.findByText(/上次检查：/)
    expectUnconfirmed()
    expect(screen.getByText('未检查')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }))
    await screen.findByRole('alert')
    expectUnconfirmed()
    expect(screen.getByText('读取失败')).toBeVisible()
  })

  it('切换频道后刷新失败，旧频道迟到的成功响应不能覆盖当前检查结果', async () => {
    const props = updateProps()
    let resolveOld!: (state: AppUpdateState) => void
    props.loadUpdate.mockReturnValue(new Promise(resolve => { resolveOld = resolve }))
    props.setUpdateChannel.mockResolvedValue({ ...cached, channel: 'beta', refreshFailed: true })
    render(<AppUpdateSection {...props} />)

    await screen.findByText('正在检查')
    const toggle = screen.getByRole('switch', { name: '接收测试版本' })
    fireEvent.click(toggle)
    await screen.findByText('读取失败')
    await act(async () => {
      resolveOld(fresh)
      await Promise.resolve()
    })
    expectUnconfirmed()
    expect(toggle).toBeChecked()
    expect(toggle).toBeEnabled()
    expect(screen.getByText('读取失败')).toBeVisible()
    expect(props.loadUpdate).toHaveBeenCalledTimes(1)
  })

  it('重查失败后同频道候选标明来自缓存，下载和安装各自等待用户点击并只传版本与摘要', async () => {
    const props = updateProps()
    props.loadUpdate.mockResolvedValueOnce({ ...fresh, available: release }).mockRejectedValueOnce({ code: 'DOWNLOAD_NETWORK_UNAVAILABLE' })
    render(<AppUpdateSection {...props} />)

    await screen.findByText('可更新')
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('重新检查失败，仍显示上次缓存的更新信息。')
    expectUnconfirmed()
    expect(screen.getByText('离线')).toBeVisible()
    expect(screen.getByText('可更新 · 缓存')).toBeVisible()
    expect(screen.getByText('0.3.0 · 4.0 KB')).toBeVisible()
    expect(screen.getByText(release.notes)).toBeVisible()
    expect(props.downloadUpdate).not.toHaveBeenCalled()
    expect(props.installUpdate).not.toHaveBeenCalled()
    const candidate = { version: release.version, sha256: release.sha256 }
    fireEvent.click(screen.getByRole('button', { name: '下载更新' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '安装更新' })).toBeEnabled())
    expect(props.downloadUpdate.mock.calls).toEqual([[candidate]])
    expect(props.installUpdate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '安装更新' }))
    await waitFor(() => expect(props.notify).toHaveBeenCalledWith('已交给系统安装器', 'success'))
    expect(props.installUpdate.mock.calls).toEqual([[candidate]])
  })
})
