import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { arriveAtSettingsHome } from './__tests__/appTestHarness'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachAppTest, bridge, openSettingsPage, readyState, runningState } from './__tests__/appTestHarness'
import { APP_UPDATE_REMINDER_ENABLED_KEY } from './appUpdateReminder'
import type { HarnessProgress, HarnessVersionsState } from './platform/harnessVersions'
import type { RuntimeProgress, RuntimeReleaseList, RuntimeSessionSnapshotState } from './platform/types'

vi.mock('./platform/native', () => ({ runtimeBridge: bridge }))
vi.mock('./components/TerminalPanel', () => ({
  TerminalPanel: () => <div data-testid="terminal-panel" />,
}))

import { App } from './App'

/**
 * 版本管理的入口、详情页及跨页面操作状态。
 */

const snapshotId = 'snap-1700000001000-00000002'

const oneSnapshot: RuntimeSessionSnapshotState = {
  maxSnapshots: 3,
  maxBytes: 512 * 1024 * 1024,
  totalBytes: 4096,
  snapshots: [{
    id: snapshotId,
    createdAt: '2026-09-15T10:20:30Z',
    bytes: 4096,
    fileCount: 2,
    runtimeVersion: '2026.08.17',
    dshVersion: '0.1.5-rc.2',
  }],
}

/**
 * 进「版本管理」二级页：等启动链把视图推到设置首页，再点进去。
 *
 * 两步都用有界等待（同 `openSettingsPage` 的理由）：`findBy*` 默认只等 1 s，
 * 全量并行跑时这条链路会越过 1 s，失败信息还会伪装成「入口不存在」。
 */
async function openVersionsPage(detail?: string): Promise<void> {
  render(<App />)
  await arriveAtSettingsHome()
  await screen.findByRole('heading', { name: '设置' }, { timeout: 5_000 })
  fireEvent.click(await screen.findByRole('button', { name: /版本管理/ }, { timeout: 5_000 }))
  await screen.findByRole('heading', { level: 1, name: '版本管理' }, { timeout: 5_000 })
  if (detail !== undefined) await openVersionsDetail(detail)
}

async function openVersionsDetail(name: string): Promise<void> {
  const entry = await screen.findByText(name, { selector: 'button strong', exact: true }, { timeout: 5_000 })
  fireEvent.click(entry)
  await screen.findByRole('heading', { level: 1, name }, { timeout: 5_000 })
}

async function backToVersionsPage(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: '返回版本管理' }))
  await screen.findByRole('heading', { level: 1, name: '版本管理' }, { timeout: 5_000 })
}

describe('版本管理：安装前的自动备份结论', () => {
  beforeEach(beforeEachAppTest)

  /** 走到「点确认更新」那一步：后面的断言都只关心备份结论怎么显示。 */
  async function confirmInstall(autoSnapshot: unknown): Promise<void> {
    // 有可用更新时启动链不会自动进对话（`App.tsx:5807`），启动页上直接有「更新运行环境」。
    bridge.getState.mockResolvedValue({ ...readyState, updateAvailable: true })
    bridge.install.mockResolvedValue({ autoSnapshot })
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: '更新运行环境' }))
    fireEvent.click(await screen.findByRole('button', { name: '确认更新' }))
  }

  it('备份成功时报出快照标识', async () => {
    await confirmInstall({ status: 'created', snapshotId })

    expect(await screen.findByText(`运行环境已更新 · 安装前已自动备份数据（${snapshotId}）`)).toBeVisible()
  })

  it('淘汰了旧备份要说清淘汰了几份', async () => {
    await confirmInstall({ status: 'created', snapshotId, evictedIds: ['snap-a', 'snap-b'] })

    expect(await screen.findByText(`运行环境已更新 · 安装前已自动备份数据（${snapshotId}）；为满足保留限制，已删除 2 份旧备份。`)).toBeVisible()
  })

  it('没有会话可备份时用原生给的原因，不报成失败', async () => {
    await confirmInstall({ status: 'skipped', code: 'RUNTIME_SNAPSHOT_EMPTY', message: '当前没有可备份的会话数据，未生成快照' })

    expect(await screen.findByText('运行环境已更新 · 当前没有可备份的会话数据，未生成快照')).toBeVisible()
  })

  it('备份真的失败要单独报错，但安装本身仍算成功', async () => {
    await confirmInstall({ status: 'failed', code: 'RUNTIME_SNAPSHOT_FAILED', message: '磁盘空间不足' })

    expect(await screen.findByText('运行环境已更新 · 自动数据备份失败：磁盘空间不足')).toBeVisible()
    expect(bridge.install).toHaveBeenCalledTimes(1)
  })

  it('旧版原生桥不回 autoSnapshot 时不多说一句', async () => {
    bridge.getState.mockResolvedValue({ ...readyState, updateAvailable: true })
    bridge.install.mockResolvedValue({})
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: '更新运行环境' }))
    fireEvent.click(await screen.findByRole('button', { name: '确认更新' }))

    await waitFor(() => expect(bridge.install).toHaveBeenCalled())
    expect(screen.queryByText(/自动备份数据/)).toBeNull()
  })

  it('在一条通知中显示修复成功及自动备份失败', async () => {
    bridge.repairRuntime.mockResolvedValue({ autoSnapshot: { status: 'failed', message: '磁盘空间不足' } })
    render(<App />)
    await arriveAtSettingsHome()
    fireEvent.click(screen.getByRole('button', { name: /版本管理/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Ubuntu 运行时/ }))
    fireEvent.click(await screen.findByRole('button', { name: '保留数据修复' }))
    fireEvent.click(screen.getByRole('button', { name: '开始修复' }))

    expect(await screen.findByText('运行环境修复完成 · 修复前自动备份失败：磁盘空间不足')).toBeVisible()
  })
})

describe('Ubuntu 运行时：独立在线更新', () => {
  beforeEach(beforeEachAppTest)

  const source = {
    manifestUrl: 'https://github.com/dphmoblie/deepseek-harness-android/releases/download/v0.4.7/runtime-manifest.json',
    manifestSha256: 'a'.repeat(64),
  }

  const onlineRelease = {
    version: '0.4.8-mobile-759',
    manifestUrl: 'https://github.com/dphmoblie/deepseek-harness-android/releases/download/v0.4.8-mobile-759/runtime-manifest.json',
    manifestSha256: 'b'.repeat(64),
  }

  it('首页只查推荐，进入下载页自动列出三个旧版，确认后用所选旧版的清单安装', async () => {
    const history = ['0.4.8', '0.4.6', '0.3.7'].map((version, index) => ({
      version,
      manifestUrl: `https://github.com/dphmoblie/deepseek-harness-android/releases/download/v${version}/runtime-manifest.json`,
      manifestSha256: String(index).repeat(64),
    }))
    const { version, ...onlineSource } = history[2]
    bridge.getState.mockResolvedValue({ ...readyState, installedVersion: '0.4.6' })
    bridge.install.mockResolvedValue({ autoSnapshot: { status: 'created', snapshotId } })
    bridge.listRuntimeReleases.mockResolvedValue({ entries: history })
    let resolveCheck!: (releases: RuntimeReleaseList) => void
    bridge.checkRuntimeUpdate.mockReturnValueOnce(new Promise<RuntimeReleaseList>(resolve => { resolveCheck = resolve }))

    render(<App />)
    expect(await screen.findByRole('button', { name: '打开对话' })).toBeEnabled()
    await waitFor(() => expect(bridge.checkRuntimeUpdate).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: '更新运行环境' })).toBeNull()

    act(() => { resolveCheck({ entries: [onlineRelease] }) })
    const update = await screen.findByRole('button', { name: '更新运行环境' })
    expect(screen.queryByRole('dialog', { name: '更新 Ubuntu 运行环境' })).toBeNull()
    expect(bridge.install).not.toHaveBeenCalled()
    expect(bridge.listRuntimeReleases).not.toHaveBeenCalled()
    fireEvent.click(update)

    expect(await screen.findByRole('heading', { level: 1, name: 'Ubuntu 运行时' })).toBeVisible()
    expect(bridge.getAppUpdateState).toHaveBeenCalledWith(true)
    expect(screen.queryByRole('dialog', { name: '更新 Ubuntu 运行环境' })).toBeNull()
    const versions = await screen.findByRole('combobox', { name: '在线可用版本' })
    expect(await screen.findByRole('option', { name: version })).toBeVisible()
    expect(bridge.listRuntimeReleases).toHaveBeenCalledTimes(1)
    expect(within(versions).getAllByRole('option').map(item => item.textContent))
      .toEqual([onlineRelease.version, ...history.map(item => item.version)])
    expect(versions).toHaveValue(onlineRelease.version)
    fireEvent.change(versions, { target: { value: version } })
    fireEvent.click(screen.getByRole('button', { name: '刷新可用版本' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '刷新可用版本' })).toBeEnabled())
    expect(versions).toHaveValue(version)
    fireEvent.click(screen.getByRole('button', { name: '下载并更新运行环境' }))

    const dialog = screen.getByRole('dialog', { name: '更新 Ubuntu 运行环境' })
    expect(dialog).toHaveTextContent(`即将安装运行时 ${version}`)
    expect(bridge.install).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '确认更新' }))

    await waitFor(() => expect(bridge.install).toHaveBeenCalledWith(onlineSource))
    expect(bridge.install).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(`运行环境已更新 · 安装前已自动备份数据（${snapshotId}）`)).toBeVisible()
    expect(bridge.downloadAppUpdate).not.toHaveBeenCalled()
    expect(bridge.startHarness).not.toHaveBeenCalled()
  })

  it('关闭每日提醒时也先引导更新启动器', async () => {
    bridge.getState.mockResolvedValue({ ...readyState, installedVersion: '0.4.8' })
    bridge.checkRuntimeUpdate.mockResolvedValue({ entries: [onlineRelease] })
    bridge.getAppUpdateState.mockResolvedValue({
      installedVersion: '0.4.8',
      installedVersionCode: 42,
      channel: 'stable',
      installAllowed: true,
      available: { version: '0.4.9', bytes: 4096, sha256: 'b'.repeat(64), notes: '' },
    })
    render(<App />)

    const update = await screen.findByRole('button', { name: '更新运行环境' })
    expect(bridge.getAppUpdateState).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: '发现应用新版本' })).toBeNull()
    fireEvent.click(update)

    expect(await screen.findByRole('heading', { level: 1, name: '应用更新' })).toBeVisible()
    expect(await screen.findByText('0.4.9 · 4.0 KB')).toBeVisible()
    expect(bridge.getAppUpdateState).toHaveBeenCalledWith(true)
    expect(bridge.listRuntimeReleases).not.toHaveBeenCalled()
    expect(bridge.downloadAppUpdate).not.toHaveBeenCalled()
    expect(bridge.installAppUpdate).not.toHaveBeenCalled()
    expect(bridge.install).not.toHaveBeenCalled()
  })

  it('应用更新状态暂时查不到时仍可选中首页清单，刷新同名版本不会换掉清单', async () => {
    bridge.checkRuntimeUpdate.mockResolvedValue({ entries: [onlineRelease] })
    bridge.getAppUpdateState.mockRejectedValue(new Error('offline'))
    bridge.getAppUpdateLocalState.mockRejectedValue(new Error('unavailable'))
    const alternativeVersion = '0.4.7'
    bridge.listRuntimeReleases.mockRejectedValueOnce(new Error('目录暂不可用')).mockResolvedValue({ entries: [
      { version: onlineRelease.version, ...source },
      { version: alternativeVersion, ...source },
    ] })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: '更新运行环境' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Ubuntu 运行时' })).toBeVisible()
    const versions = screen.getByRole('combobox', { name: '在线可用版本' })
    expect(versions).toHaveValue(onlineRelease.version)
    expect(await screen.findByText('目录暂不可用')).toBeVisible()
    expect(screen.getByRole('button', { name: '下载并更新运行环境' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '刷新可用版本' }))
    expect(await screen.findByRole('option', { name: alternativeVersion })).toBeVisible()
    expect(versions).toHaveValue(onlineRelease.version)
    expect(screen.getAllByRole('option', { name: onlineRelease.version })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: '下载并更新运行环境' }))
    const dialog = await screen.findByRole('dialog', { name: '更新 Ubuntu 运行环境' })
    expect(dialog).toHaveTextContent(`即将安装运行时 ${onlineRelease.version}`)
    expect(bridge.install).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: '确认更新' }))
    await waitFor(() => expect(bridge.install).toHaveBeenCalledWith({
      manifestUrl: onlineRelease.manifestUrl,
      manifestSha256: onlineRelease.manifestSha256,
    }))
  })

  it('历史目录仍在加载时可以确认首页已校验的推荐版本，不重复请求', async () => {
    bridge.checkRuntimeUpdate.mockResolvedValue({ entries: [onlineRelease] })
    let finish!: (list: RuntimeReleaseList) => void
    bridge.listRuntimeReleases.mockReturnValueOnce(new Promise<RuntimeReleaseList>(resolve => { finish = resolve }))
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: '更新运行环境' }))
    expect(await screen.findByRole('button', { name: '刷新可用版本' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '下载并更新运行环境' }))
    const dialog = await screen.findByRole('dialog', { name: '更新 Ubuntu 运行环境' })
    act(() => { finish({ entries: [{ version: '0.4.7', ...source }] }) })
    await waitFor(() => expect(screen.getByRole('button', { name: '刷新可用版本', hidden: true })).toBeEnabled())
    expect(dialog).toHaveTextContent(`即将安装运行时 ${onlineRelease.version}`)
    expect(bridge.listRuntimeReleases).toHaveBeenCalledTimes(1)
    expect(bridge.install).not.toHaveBeenCalled()
  })

  it('部分清单失败时仍能选择已校验的旧版，刷新补齐后保留选择', async () => {
    bridge.listRuntimeReleases.mockResolvedValueOnce({ partial: true, entries: [{ version: '0.4.7', ...source }] })
      .mockResolvedValueOnce({ entries: [onlineRelease, { version: '0.4.7', ...source }] })
    render(<App />)
    await openSettingsPage('版本管理', 'Ubuntu 运行时')
    const versions = await screen.findByRole('combobox', { name: '在线可用版本' })
    expect(versions).toHaveValue('0.4.7')
    expect(screen.getByText('部分版本未能加载，可刷新重试。')).toBeVisible()
    expect(screen.getByRole('button', { name: '下载并更新运行环境' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '刷新可用版本' }))
    expect(await screen.findByRole('option', { name: onlineRelease.version })).toBeVisible()
    expect(screen.queryByText('部分版本未能加载，可刷新重试。')).toBeNull()
    expect(versions).toHaveValue('0.4.7')
  })

  it('首页在线检查失败时仍可打开对话，恢复联网后重试', async () => {
    bridge.checkRuntimeUpdate.mockRejectedValueOnce(new Error('offline'))
    bridge.checkRuntimeUpdate.mockResolvedValue({ entries: [onlineRelease] })
    render(<App />)

    await waitFor(() => expect(bridge.checkRuntimeUpdate).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: '打开对话' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: '更新运行环境' })).toBeNull()
    expect(screen.queryByText('offline')).toBeNull()
    expect(bridge.install).not.toHaveBeenCalled()

    fireEvent(window, new Event('online'))
    expect(await screen.findByRole('button', { name: '更新运行环境' })).toBeEnabled()
    expect(bridge.checkRuntimeUpdate).toHaveBeenCalledTimes(2)
  })

  it('首页优先保留安装包内置更新入口', async () => {
    bridge.getState.mockResolvedValue({ ...readyState, updateAvailable: true })
    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: '更新运行环境' }))

    expect(await screen.findByRole('dialog', { name: '更新 Ubuntu 运行环境' })).toBeVisible()
    expect(bridge.checkRuntimeUpdate).not.toHaveBeenCalled()
    expect(bridge.getAppUpdateState).not.toHaveBeenCalled()
    expect(bridge.install).not.toHaveBeenCalled()
  })

  async function openRuntimeUpdate(): Promise<void> {
    bridge.listRuntimeReleases.mockResolvedValue({ entries: [
      { version: '0.4.8' },
      { version: '0.4.7', ...source },
    ] })
    render(<App />)
    await openSettingsPage('版本管理', 'Ubuntu 运行时')
    await screen.findByRole('combobox', { name: '在线可用版本' })
    expect(bridge.listRuntimeReleases).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '下载并更新运行环境' }))
  }

  it('已安装后可独立选择在线运行时，确认后带校验清单更新并显示备份结论', async () => {
    bridge.getState.mockResolvedValue({ ...readyState, updateAvailable: false })
    bridge.install.mockResolvedValue({ autoSnapshot: { status: 'created', snapshotId } })

    await openRuntimeUpdate()

    expect(screen.queryByRole('option', { name: '0.4.8' })).toBeNull()
    const dialog = within(screen.getByRole('dialog', { name: '更新 Ubuntu 运行环境' }))
    expect(dialog.getByText(/即将安装运行时 0\.4\.7/)).toBeVisible()
    expect(dialog.getByText(/开始前会自动创建一个不含附件的数据备份/)).toBeVisible()
    expect(bridge.install).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: '暂不更新' }))
    expect(screen.queryByRole('dialog', { name: '更新 Ubuntu 运行环境' })).toBeNull()
    expect(bridge.install).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '下载并更新运行环境' }))
    fireEvent.click(screen.getByRole('button', { name: '确认更新' }))

    await waitFor(() => expect(bridge.install).toHaveBeenCalledWith(source))
    expect(await screen.findByText(`运行环境已更新 · 安装前已自动备份数据（${snapshotId}）`)).toBeVisible()
    expect(bridge.downloadAppUpdate).not.toHaveBeenCalled()
    expect(bridge.installAppUpdate).not.toHaveBeenCalled()
    expect(bridge.startHarness).not.toHaveBeenCalled()
  })

  it.each(['running', 'stopping', 'downloading'] as const)('%s 时禁用独立在线更新入口', async phase => {
    bridge.getState.mockResolvedValue({ ...readyState, phase })
    render(<App />)
    await openSettingsPage('版本管理', 'Ubuntu 运行时')

    const update = screen.getByRole('button', { name: '选择在线版本（含旧版）' })
    expect(update).toBeDisabled()
    fireEvent.click(update)
    expect(bridge.listRuntimeReleases).not.toHaveBeenCalled()
    expect(bridge.install).not.toHaveBeenCalled()
  })

  it('确认框打开后运行时开始运行，也不发起更新', async () => {
    let emit: ((event: RuntimeProgress) => void) | undefined
    bridge.addRuntimeProgressListener.mockImplementation((listener: (event: RuntimeProgress) => void) => {
      emit = listener
      return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) })
    })
    await openRuntimeUpdate()

    act(() => { emit?.({ phase: 'running', downloadedBytes: 0, totalBytes: 0 }) })
    fireEvent.click(screen.getByRole('button', { name: '确认更新' }))

    expect(await screen.findByText('请先停止运行环境')).toBeVisible()
    expect(bridge.install).not.toHaveBeenCalled()
  })
})

describe('版本管理：数据备份', () => {
  beforeEach(beforeEachAppTest)

  it('进页就读一次，没有备份时如实说还没有', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    await openVersionsPage('数据备份')

    expect(await screen.findByText('暂无数据备份。你可以手动创建，也可以等应用在安装运行环境前自动备份。')).toBeVisible()
    expect(bridge.getRuntimeSessionSnapshotState).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/最多保留 3 份备份，总大小不超过 512 MB/)).toBeVisible()
  })

  it('逐条区分完整、轻量和未记录类型的旧备份', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    const item = oneSnapshot.snapshots[0]
    bridge.getRuntimeSessionSnapshotState.mockResolvedValue({
      ...oneSnapshot,
      totalBytes: 3 * item.bytes,
      snapshots: [
        { ...item, kind: 'light', id: 'snap-1700000003000-00000004' },
        { ...item, kind: 'full', id: 'snap-1700000002000-00000003' },
        item,
      ],
    })
    await openVersionsPage('数据备份')

    expect(await screen.findByText('自动轻备份（不含附件）')).toBeVisible()
    expect(screen.getByText('完整备份')).toBeVisible()
    expect(screen.getByText('旧版备份（类型未知）')).toBeVisible()
    expect(screen.getByText(/自动轻备份会保留最近一份完整备份/)).toBeVisible()
  })

  it('可以现在备份一次，备份完成后列表出现那一份', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.createRuntimeSessionSnapshot.mockResolvedValue(oneSnapshot)
    await openVersionsPage('数据备份')

    fireEvent.click(await screen.findByRole('button', { name: '现在备份一次' }))
    expect(bridge.createRuntimeSessionSnapshot).not.toHaveBeenCalled()
    expect(await screen.findByText('确认创建完整数据备份？')).toBeVisible()
    fireEvent.click(await screen.findByRole('button', { name: '继续创建' }))

    expect(await screen.findByText('数据备份已创建')).toBeVisible()
    expect(bridge.createRuntimeSessionSnapshot).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/2 个文件 · 4\.0 KB · dsh 0\.1\.5-rc\.2 · 2026\.08\.17/)).toBeVisible()
  })

  it('恢复是合并回填：跳过的文件数必须一起报出来', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeSessionSnapshotState.mockResolvedValue(oneSnapshot)
    bridge.restoreRuntimeSessionSnapshot.mockResolvedValue({
      restoredFileCount: 3,
      skippedFileCount: 2,
      state: oneSnapshot,
    })
    await openVersionsPage('数据备份')

    fireEvent.click(await screen.findByRole('button', { name: '恢复' }))

    expect(await screen.findByText('数据恢复完成：恢复 3 个文件，跳过 2 个已存在的文件。')).toBeVisible()
    expect(bridge.restoreRuntimeSessionSnapshot).toHaveBeenCalledWith(snapshotId)
  })

  it('删除要二次确认，第一次点不会真删', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeSessionSnapshotState.mockResolvedValue(oneSnapshot)
    bridge.deleteRuntimeSessionSnapshot.mockResolvedValue({ ...oneSnapshot, totalBytes: 0, snapshots: [] })
    await openVersionsPage('数据备份')

    fireEvent.click(await screen.findByRole('button', { name: '删除' }))

    expect(bridge.deleteRuntimeSessionSnapshot).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))

    expect(await screen.findByText('数据备份已删除')).toBeVisible()
    expect(bridge.deleteRuntimeSessionSnapshot).toHaveBeenCalledWith(snapshotId)
  })

  it('读不到备份列表时提示并可重试', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeSessionSnapshotState.mockRejectedValue(new Error('boom'))
    await openVersionsPage('数据备份')

    expect(await screen.findByText('暂时读不到数据备份列表')).toBeVisible()
    bridge.getRuntimeSessionSnapshotState.mockResolvedValue(oneSnapshot)
    fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByText(/2 个文件 · 4\.0 KB/)).toBeVisible()
  })
})

describe('版本管理：应用自身更新', () => {
  beforeEach(beforeEachAppTest)

  it('没有新版本时说已是最新，下载与安装都不可点', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    await openVersionsPage('应用更新')

    expect(await screen.findByText('已是最新')).toBeVisible()
    expect(screen.getByText('0.2.0（22）')).toBeVisible()
    expect(screen.getByText('发布页上没有更新的正式版本')).toBeVisible()
    expect(screen.getByText('仅更新应用')).toBeVisible()
    expect(screen.getByText('仅更新应用本体（APK），已安装的 Ubuntu 运行环境保持不变。')).toBeVisible()
    expect(screen.getByText('更新运行环境请前往「设置 → 版本管理 → Ubuntu 运行时」，可在线选择版本。')).toBeVisible()
    expect(screen.getByRole('button', { name: '下载更新' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '安装更新' })).toBeDisabled()
  })

  it('安装授权在从系统设置返回时回读，不重新请求发布目录', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    await openVersionsPage('应用更新')

    expect(await screen.findByText(/系统还没有允许本应用安装其它应用。/)).toBeVisible()
    const localChecks = bridge.getAppUpdateLocalState.mock.calls.length
    const remoteChecks = bridge.getAppUpdateState.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '去系统设置允许安装' }))

    await waitFor(() => expect(bridge.openAppUpdateInstallSettings).toHaveBeenCalledTimes(1))
    expect(bridge.getAppUpdateLocalState).toHaveBeenCalledTimes(localChecks)
    bridge.getAppUpdateLocalState.mockResolvedValue({
      installedVersion: '0.2.0', installedVersionCode: 22, channel: 'stable', installAllowed: true,
    })
    fireEvent.blur(window)
    fireEvent.focus(window)
    expect(await screen.findByText(/下载完成后交给系统安装器安装/)).toBeVisible()
    expect(bridge.getAppUpdateLocalState).toHaveBeenCalledTimes(localChecks + 1)
    expect(bridge.getAppUpdateState).toHaveBeenCalledTimes(remoteChecks)
  })

  it('有新版本时显示版本与体积、更新说明，下载与安装如实报结果', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getAppUpdateState.mockResolvedValue({
      installedVersion: '0.2.0',
      installedVersionCode: 22,
      channel: 'stable',
      installAllowed: true,
      available: {
        version: '0.2.1-mobile-400',
        bytes: 12 * 1024 * 1024,
        sha256: 'b'.repeat(64),
        notes: '修好了安装与备份。',
      },
    })
    await openVersionsPage('应用更新')

    expect(await screen.findByText('可更新')).toBeVisible()
    expect(screen.getByText('0.2.1-mobile-400 · 12 MB')).toBeVisible()
    expect(screen.getByText('修好了安装与备份。')).toBeVisible()
    // 已授权时不再显示「去系统设置」那一步，而是说明会跳到系统安装界面。
    expect(screen.queryByRole('button', { name: '去系统设置允许安装' })).toBeNull()
    expect(screen.getByText(/下载完成后交给系统安装器安装/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: '下载更新' }))

    expect(await screen.findByText('更新包已下载并通过校验')).toBeVisible()
    expect(bridge.downloadAppUpdate.mock.calls).toEqual([[{ version: '0.2.1-mobile-400', sha256: 'b'.repeat(64) }]])

    fireEvent.click(screen.getByRole('button', { name: '安装更新' }))

    expect(await screen.findByText('已交给系统安装器')).toBeVisible()
    expect(bridge.installAppUpdate.mock.calls).toEqual([[{ version: '0.2.1-mobile-400', sha256: 'b'.repeat(64) }]])
  })

  it('远端候选变化后刷新页面，等待用户确认新版后再执行', async () => {
    const current = { installedVersion: '0.2.0', installedVersionCode: 22, channel: 'stable' as const, installAllowed: true }
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getAppUpdateState.mockResolvedValue({
      ...current, available: { version: '0.2.1', bytes: 4096, sha256: 'a'.repeat(64), notes: '' },
    })
    await openVersionsPage('应用更新')
    await screen.findByText(/^0\.2\.1 · /u)
    bridge.getAppUpdateState.mockResolvedValue({
      ...current, available: { version: '0.2.2', bytes: 8192, sha256: 'b'.repeat(64), notes: '' },
    })
    bridge.downloadAppUpdate.mockRejectedValueOnce(Object.assign(
      new Error('可用更新已变化，请核对最新版本后重试。'), { code: 'APP_UPDATE_CANDIDATE_CHANGED' },
    ))

    fireEvent.click(screen.getByRole('button', { name: '下载更新' }))

    expect(await screen.findByText(/^0\.2\.2 · /u)).toBeVisible()
    expect(bridge.downloadAppUpdate.mock.calls).toEqual([[{ version: '0.2.1', sha256: 'a'.repeat(64) }]])
    expect(screen.queryByText('更新包已下载并通过校验')).toBeNull()
  })

  it('下载失败时报出失败原因，不假装已经可以安装', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getAppUpdateState.mockResolvedValue({
      installedVersion: '0.2.0',
      installedVersionCode: 22,
      channel: 'stable',
      installAllowed: true,
      available: { version: '0.2.1-mobile-400', bytes: 12 * 1024 * 1024, sha256: 'b'.repeat(64), notes: '' },
    })
    bridge.downloadAppUpdate.mockRejectedValue(new Error('校验不通过'))
    await openVersionsPage('应用更新')

    fireEvent.click(await screen.findByRole('button', { name: '下载更新' }))

    expect(await screen.findByText('校验不通过')).toBeVisible()
    expect(screen.queryByText('更新包已下载并通过校验')).toBeNull()
  })

  it('下载时按原生进度画百分比，下载结束就把进度条收起来', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getAppUpdateState.mockResolvedValue({
      installedVersion: '0.2.0',
      installedVersionCode: 22,
      channel: 'stable',
      installAllowed: true,
      available: { version: '0.2.1-mobile-400', bytes: 12 * 1024 * 1024, sha256: 'b'.repeat(64), notes: '' },
    })
    let emit: ((event: { downloadedBytes: number; totalBytes: number }) => void) | undefined
    bridge.addAppUpdateProgressListener.mockImplementation((listener: (event: { downloadedBytes: number; totalBytes: number }) => void) => {
      emit = listener
      return Promise.resolve({ remove: vi.fn().mockResolvedValue(undefined) })
    })
    // 下载挂住不返回：这样才能在「正在下载」这段时间里看进度条。
    let finishDownload: (() => void) | undefined
    bridge.downloadAppUpdate.mockImplementation(() => new Promise<void>(resolve => { finishDownload = resolve }))
    await openVersionsPage('应用更新')

    fireEvent.click(await screen.findByRole('button', { name: '下载更新' }))

    // 原生还没推第一个读数：进度条已经在，但显示「处理中」，不编一个百分比出来。
    expect(await screen.findByRole('progressbar', { name: '更新包下载进度' })).toHaveAttribute('aria-valuenow', '0')
    expect(screen.getByText('正在下载更新包…')).toBeVisible()
    // 遥测行即时出现：已用时间从 0 秒开始走字，慢网下用户也能确认「没有卡住」。
    expect(screen.getByText(/已用 \d+ 秒/)).toBeVisible()

    // 首个读数可能是断点续传偏移，只作为计速起点。
    act(() => { emit?.({ downloadedBytes: 1024 * 1024, totalBytes: 12 * 1024 * 1024 }) })
    // 停 1 秒再推增量；百分比即时刷新，速度与 ETA 等首个 3 秒采样窗。
    await new Promise(resolve => setTimeout(resolve, 1100))
    act(() => { emit?.({ downloadedBytes: 5 * 1024 * 1024, totalBytes: 12 * 1024 * 1024 }) })

    // 5 / 12 = 41.7%，界面按四舍五入显示 42%。
    expect(screen.getByRole('progressbar', { name: '更新包下载进度' })).toHaveAttribute('aria-valuenow', '42')
    expect(screen.getByText('42%')).toBeVisible()
    expect(screen.queryByText(/^速度 .*\/秒$/)).toBeNull()
    expect(screen.queryByText(/^剩余约 /)).toBeNull()
    // 共享遥测 hook 在首个 3 秒采样窗结束后发布速度与剩余时间。
    expect(await screen.findByText(/^速度 .*\/秒$/, {}, { timeout: 4000 })).toBeVisible()
    expect(screen.getByText(/^剩余约 /)).toBeVisible()

    act(() => { finishDownload?.() })

    expect(await screen.findByText('更新包已下载并通过校验')).toBeVisible()
    expect(screen.queryByRole('progressbar', { name: '更新包下载进度' })).toBeNull()
  })

  it('频道开关回显原生当前频道并在测试版无更新时给出准确文案', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getAppUpdateLocalState.mockResolvedValue({
      installedVersion: '0.4.6-mobile-690',
      installedVersionCode: 54,
      channel: 'beta',
      installAllowed: false,
    })
    bridge.getAppUpdateState.mockResolvedValue({
      installedVersion: '0.4.6-mobile-690',
      installedVersionCode: 54,
      channel: 'beta',
      installAllowed: false,
      cached: false,
      checkedAt: 1_700_000_000_000,
    })
    await openVersionsPage('应用更新')

    await waitFor(() => expect(screen.getByRole('switch', { name: '接收测试版本' })).toBeChecked())
    expect(await screen.findByText('发布页上没有更新的正式版或测试版')).toBeVisible()
  })

  it('开启测试频道后一次往返采用返回的新状态，不再二次请求', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.setAppUpdateChannel.mockResolvedValue({
      installedVersion: '0.2.0',
      installedVersionCode: 22,
      channel: 'beta',
      installAllowed: false,
      available: { version: '0.2.1-mobile-400', bytes: 12 * 1024 * 1024, sha256: 'b'.repeat(64), notes: '' },
    })
    await openVersionsPage('应用更新')
    expect(await screen.findByText('已是最新')).toBeVisible()
    const callsBefore = bridge.getAppUpdateState.mock.calls.length

    fireEvent.click(screen.getByRole('switch', { name: '接收测试版本' }))

    await waitFor(() => expect(bridge.setAppUpdateChannel).toHaveBeenCalledTimes(1))
    expect(bridge.setAppUpdateChannel).toHaveBeenCalledWith('beta')
    expect(await screen.findByText('可更新')).toBeVisible()
    expect(screen.getByText('0.2.1-mobile-400 · 12 MB')).toBeVisible()
    expect(screen.getByRole('switch', { name: '接收测试版本' })).toBeChecked()
    // 一次往返：原生已完成检查并保存频道，界面直接用返回的 state，不再补发读取。
    expect(bridge.getAppUpdateState.mock.calls.length).toBe(callsBefore)
  })

  it('关闭测试频道后对称地采用返回的正式版状态', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getAppUpdateState.mockResolvedValue({
      installedVersion: '0.2.0',
      installedVersionCode: 22,
      channel: 'beta',
      installAllowed: true,
      available: { version: '0.2.1-mobile-400', bytes: 12 * 1024 * 1024, sha256: 'b'.repeat(64), notes: '' },
    })
    bridge.setAppUpdateChannel.mockResolvedValue({
      installedVersion: '0.2.0',
      installedVersionCode: 22,
      channel: 'stable',
      installAllowed: true,
    })
    await openVersionsPage('应用更新')
    expect(await screen.findByText('可更新')).toBeVisible()
    await waitFor(() => expect(screen.getByRole('switch', { name: '接收测试版本' })).toBeChecked())

    fireEvent.click(screen.getByRole('switch', { name: '接收测试版本' }))

    await waitFor(() => expect(bridge.setAppUpdateChannel).toHaveBeenCalledWith('stable'))
    expect(await screen.findByText('已是最新')).toBeVisible()
    expect(screen.queryByText('可更新')).toBeNull()
    expect(screen.getByRole('switch', { name: '接收测试版本' })).not.toBeChecked()
  })

  it('切换频道失败时报出原因，并回读原频道', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.setAppUpdateChannel.mockRejectedValue(new Error('网络不可达'))
    await openVersionsPage('应用更新')
    expect(await screen.findByText('已是最新')).toBeVisible()

    fireEvent.click(screen.getByRole('switch', { name: '接收测试版本' }))

    expect(await screen.findByText('网络不可达')).toBeVisible()
    expect(bridge.setAppUpdateChannel).toHaveBeenCalledWith('beta')
    expect(screen.getByRole('switch', { name: '接收测试版本' })).not.toBeChecked()
  })

  it('远端和本地均读不到更新状态时频道开关保持禁用', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getAppUpdateLocalState.mockRejectedValue(new Error('local-boom'))
    bridge.getAppUpdateState.mockRejectedValue(new Error('boom'))
    await openVersionsPage('应用更新')

    expect(await screen.findByText('暂时读不到应用更新状态：请检查网络后重试。')).toBeVisible()
    expect(screen.getByRole('switch', { name: '接收测试版本' })).toBeDisabled()
  })
})

describe('版本管理：槽位切换与页面收敛', () => {
  beforeEach(beforeEachAppTest)

  it('概览只显示七个入口（含 Ubuntu 运行时），各详情仅加载自身数据，并可返回版本管理', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    await openVersionsPage()

    const details = [
      { name: '运行时版本', loads: [bridge.getRuntimeVersions] },
      { name: 'Harness 上游版本', loads: [bridge.manageHarnessVersions, bridge.listHarnessReleases] },
      { name: '数据备份', loads: [bridge.getRuntimeSessionSnapshotState] },
      { name: '应用更新', loads: [bridge.getAppUpdateState, bridge.getAppUpdateLocalState] },
      { name: '数据保留', loads: [bridge.getPreserveState] },
      { name: '运行时占用与残留', loads: [bridge.getRuntimeResidue] },
    ]
    const allLoads = details.flatMap(({ loads }) => loads)
    const main = screen.getByRole('main')
    expect(main.querySelectorAll('button.management-row')).toHaveLength(7)
    for (const load of allLoads) expect(load).not.toHaveBeenCalled()

    for (const { name, loads } of details) {
      allLoads.forEach(load => load.mockClear())
      await openVersionsDetail(name)
      await waitFor(() => {
        for (const load of loads) expect(load).toHaveBeenCalled()
      })
      await backToVersionsPage()
      for (const load of allLoads) {
        if (!loads.includes(load)) expect(load).not.toHaveBeenCalled()
      }
    }
    expect(screen.queryByRole('heading', { name: '本地版本库' })).toBeNull()
    expect(screen.queryByRole('heading', { name: '在线可用版本' })).toBeNull()
    expect(bridge.listRuntimeReleases).not.toHaveBeenCalled()

    // Ubuntu 运行时并入版本管理后作为二级页进入，返回时回到版本管理。
    fireEvent.click(screen.getByRole('button', { name: /^Ubuntu 运行时/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Ubuntu 运行时' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '返回上一级' }))
    expect(await screen.findByRole('heading', { level: 1, name: '版本管理' })).toBeVisible()
  })

  it('更新提醒直接打开应用更新详情，系统返回键回版本管理', async () => {
    localStorage.removeItem(APP_UPDATE_REMINDER_ENABLED_KEY)
    bridge.getAppUpdateState.mockResolvedValue({
      installedVersion: '0.2.0',
      installedVersionCode: 22,
      channel: 'stable',
      installAllowed: false,
      available: { version: '0.3.0', bytes: 4096, sha256: 'a'.repeat(64), notes: '' },
    })
    render(<App />)

    const reminder = await screen.findByRole('dialog', { name: '发现应用新版本' }, { timeout: 5_000 })
    fireEvent.click(within(reminder).getByRole('button', { name: '查看更新' }))
    expect(await screen.findByRole('heading', { level: 1, name: '应用更新' })).toBeVisible()
    expect(await screen.findByText('0.3.0 · 4.0 KB')).toBeVisible()
    expect(bridge.downloadAppUpdate).not.toHaveBeenCalled()
    expect(bridge.getRuntimeVersions).not.toHaveBeenCalled()

    window.history.back()
    expect(await screen.findByRole('heading', { level: 1, name: '版本管理' }, { timeout: 5_000 })).toBeVisible()
    expect(screen.getByText('运行时版本', { selector: 'button strong', exact: true })).toBeVisible()
  })

  it('可以切换到随包内置版本（Slot 0）', async () => {
    bridge.startHarness.mockResolvedValue({ ...readyState })
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeVersions.mockResolvedValue({
      versions: [
        { slot: 'current', version: '2026.09.15', dshVersion: '0.1.7-rc.2', runtimeId: 'rt-1', extractedBytes: 960 * 1024 * 1024, active: true },
        { slot: 'bundled', version: '2026.08.01', dshVersion: '0.1.0', runtimeId: 'rt-0', extractedBytes: 0, active: false },
      ],
      canSwitch: true,
      canDelete: false,
    })
    bridge.switchRuntimeVersion.mockResolvedValue({
      versions: [
        { slot: 'current', version: '2026.08.01', dshVersion: '0.1.0', runtimeId: 'rt-0', extractedBytes: 960 * 1024 * 1024, active: true },
        { slot: 'bundled', version: '2026.08.01', dshVersion: '0.1.0', runtimeId: 'rt-0', extractedBytes: 0, active: true },
      ],
      canSwitch: false,
      canDelete: false,
    })

    await openVersionsPage('运行时版本')
    fireEvent.click(await screen.findByRole('button', { name: '切换到随包内置版本' }))

    expect(await screen.findByText('已切换到随包内置版本')).toBeVisible()
    expect(bridge.switchRuntimeVersion).toHaveBeenCalledWith('bundled')
  })
})

describe('版本管理：Harness 版本安装期间不能排队启动', () => {
  beforeEach(beforeEachAppTest)

  it('Ubuntu 版本切换跨页继续时禁用启动和 Harness 安装，结束后恢复', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.getRuntimeVersions.mockResolvedValue({
      versions: [
        { slot: 'current', version: '2026.09.15', dshVersion: '0.1.7-rc.2', runtimeId: 'rt-1', extractedBytes: 960 * 1024 * 1024, active: true },
        { slot: 'bundled', version: '2026.08.01', dshVersion: '0.1.0', runtimeId: 'rt-0', extractedBytes: 0, active: false },
      ],
      canSwitch: true,
      canDelete: false,
    })
    bridge.listHarnessReleases.mockResolvedValue({ entries: [{ version: '0.2.1-rc.2', tags: ['latest'] }] })
    let finishSwitch!: (value: unknown) => void
    bridge.switchRuntimeVersion.mockImplementation(() => new Promise(resolve => { finishSwitch = resolve }))
    await openVersionsPage('运行时版本')
    fireEvent.click(await screen.findByRole('button', { name: '切换到随包内置版本' }))
    await waitFor(() => expect(bridge.switchRuntimeVersion).toHaveBeenCalledWith('bundled'))

    const nav = document.querySelector('.bottom-navigation') as HTMLElement
    fireEvent.click(within(nav).getByRole('button', { name: '首页' }))
    expect(await screen.findByRole('button', { name: '打开对话' })).toBeDisabled()
    expect(bridge.startHarness).not.toHaveBeenCalled()
    fireEvent.click(within(nav).getByRole('button', { name: '设置' }))
    fireEvent.click(await screen.findByRole('button', { name: /版本管理/ }))
    await openVersionsDetail('Harness 上游版本')
    expect(await screen.findByRole('button', { name: '安装 Harness' })).toBeDisabled()

    await act(async () => {
      finishSwitch({
        versions: [
          { slot: 'current', version: '2026.08.01', dshVersion: '0.1.0', runtimeId: 'rt-0', extractedBytes: 960 * 1024 * 1024, active: true },
          { slot: 'bundled', version: '2026.08.01', dshVersion: '0.1.0', runtimeId: 'rt-0', extractedBytes: 0, active: true },
        ],
        canSwitch: false,
        canDelete: false,
      })
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByRole('button', { name: '安装 Harness' })).toBeEnabled())
    fireEvent.click(within(nav).getByRole('button', { name: '首页' }))
    expect(await screen.findByRole('button', { name: '打开对话' })).toBeEnabled()
  })

  it('在版本页停止 Harness 后留在原页，可以继续安装版本', async () => {
    bridge.getState.mockResolvedValue({ ...runningState })
    bridge.stopRuntime.mockResolvedValue({ ...readyState })
    bridge.listHarnessReleases.mockResolvedValue({ entries: [{ version: '0.2.1-rc.2', tags: ['latest'] }] })

    await openVersionsPage('Harness 上游版本')
    const section = screen.getByRole('region', { name: 'Harness 上游版本' })
    expect(await within(section).findByRole('button', { name: '安装 Harness' })).toBeDisabled()
    fireEvent.click(within(section).getByRole('button', { name: '停止 Harness' }))

    await waitFor(() => expect(bridge.stopRuntime).toHaveBeenCalledOnce())
    await waitFor(() => expect(within(section).getByRole('button', { name: '安装 Harness' })).toBeEnabled())
    expect(screen.getByRole('heading', { level: 1, name: 'Harness 上游版本' })).toBeVisible()
  })

  /**
   * npm 安装 Harness 是一次最多 20 分钟的原生调用，期间生命周期锁一直被占着。
   * 用户切到首页点「打开对话」时，启动请求若排到锁后面，界面就会停住；
   * 界面必须提前禁用，且环境页的「保留数据修复」不应出现在这个非空闲状态。
   */
  it('版本页还在读列表时首页不能启动，读完恢复', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.listHarnessReleases.mockResolvedValue({ entries: [] })
    let finishList!: (value: unknown) => void
    bridge.manageHarnessVersions.mockImplementation((operation: string) => operation === 'list'
      ? new Promise(resolve => { finishList = resolve })
      : Promise.resolve({ active: 'bundled', bundledVersion: '0.2.0-rc.2', installed: [] }))

    await openVersionsPage('Harness 上游版本')
    // 读列表也占用原生生命周期锁：离开版本页后，首页的启动必须继续被挡住。
    const nav = document.querySelector('.bottom-navigation')
    expect(nav).toBeInstanceOf(HTMLElement)
    fireEvent.click(within(nav as HTMLElement).getByRole('button', { name: '首页' }))

    expect(await screen.findByRole('heading', { name: '正在处理版本' })).toBeVisible()
    const open = screen.getByRole('button', { name: '打开对话' })
    expect(open).toBeDisabled()
    fireEvent.click(open)
    expect(bridge.startHarness).not.toHaveBeenCalled()

    await act(async () => {
      finishList({ active: 'bundled', bundledVersion: '0.2.0-rc.2', installed: [] })
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByRole('button', { name: '打开对话' })).toBeEnabled())
  })

  it('离开上游版本详情后仍接收安装进度，返回可继续查看', async () => {
    const version = '0.2.1-rc.2'
    bridge.getState.mockResolvedValue({ ...readyState })
    let local: HarnessVersionsState = { active: 'bundled', bundledVersion: '0.2.0-rc.2', installed: [] }
    let finishInstall!: (value: HarnessVersionsState) => void
    bridge.listHarnessReleases.mockResolvedValue({ entries: [{ version, tags: ['latest'] }] })
    bridge.manageHarnessVersions.mockImplementation((operation: string) => operation === 'list'
      ? Promise.resolve(local)
      : new Promise<HarnessVersionsState>(resolve => { finishInstall = resolve }))

    const listeners = new Set<(event: HarnessProgress) => void>()
    bridge.addHarnessProgressListener.mockImplementation((listener: (event: HarnessProgress) => void) => {
      listeners.add(listener)
      return Promise.resolve({ remove: () => {
        listeners.delete(listener)
        return Promise.resolve()
      } })
    })
    const emitProgress = (event: HarnessProgress) => {
      act(() => { for (const listener of listeners) listener(event) })
    }

    await openVersionsPage('Harness 上游版本')
    await waitFor(() => expect(screen.getByRole('button', { name: '安装 Harness' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '安装 Harness' }))
    await waitFor(() => expect(bridge.manageHarnessVersions).toHaveBeenCalledWith('install', version))
    emitProgress({ stage: 'fetch', percent: 35 })
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '35')

    await backToVersionsPage()
    expect(screen.queryByRole('progressbar')).toBeNull()
    emitProgress({ stage: 'bridge', percent: 78 })
    await openVersionsDetail('Harness 上游版本')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '78')
    expect(screen.getByText('复制安卓桥接插件')).toBeVisible()
    expect(screen.getByRole('button', { name: '安装 Harness' })).toBeDisabled()

    emitProgress({ stage: 'native', percent: 84 })
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '84')
    expect(screen.getByText('准备原生模块')).toBeVisible()

    await act(async () => {
      local = { ...local, installed: [{ version, bytes: 4096, active: false, compatible: true }] }
      finishInstall(local)
      await Promise.resolve()
    })
    expect(await screen.findByRole('button', { name: '使用并设为默认' })).toBeEnabled()
    expect(screen.getByText('已保存')).toBeVisible()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(bridge.manageHarnessVersions.mock.calls.filter(([operation]) => operation === 'install')).toEqual([['install', version]])
  })

  it('安装进行中时首页禁用打开、环境页隐藏修复并禁用启动', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.listHarnessReleases.mockResolvedValue({ entries: [{ version: '0.2.1-rc.2', tags: ['latest'] }] })
    let finishInstall: (value: unknown) => void = () => undefined
    bridge.manageHarnessVersions.mockImplementation((operation: string) => operation === 'list'
      ? Promise.resolve({ active: 'bundled', bundledVersion: '0.2.0-rc.2', installed: [] })
      : new Promise(resolve => { finishInstall = resolve }))

    await openVersionsPage('Harness 上游版本')
    fireEvent.click(await screen.findByRole('button', { name: /安装 Harness/u }))
    await waitFor(() => expect(bridge.manageHarnessVersions).toHaveBeenCalledWith('install', '0.2.1-rc.2'))

    // 其它共用运行环境的写操作与恢复/清理卡片也不能在安装期间交互。
    await backToVersionsPage()
    await openVersionsDetail('数据备份')
    expect(await screen.findByRole('button', { name: '现在备份一次' })).toBeDisabled()
    await backToVersionsPage()
    await openVersionsDetail('数据保留')
    expect(screen.getByRole('region', { name: '数据保留' }).closest('fieldset')).toBeDisabled()
    await backToVersionsPage()
    await openVersionsDetail('运行时占用与残留')
    expect(screen.getByRole('region', { name: '运行时占用与残留' }).closest('fieldset')).toBeDisabled()

    // 切到首页：安装仍在原生侧跑，外层状态不能让按钮重新可点。
    const nav = document.querySelector('.bottom-navigation')
    expect(nav).toBeInstanceOf(HTMLElement)
    fireEvent.click(within(nav as HTMLElement).getByRole('button', { name: '首页' }))

    expect(await screen.findByRole('heading', { name: '正在处理版本' })).toBeVisible()
    const open = screen.getByRole('button', { name: '打开对话' })
    expect(open).toBeDisabled()
    fireEvent.click(open)
    expect(bridge.startHarness).not.toHaveBeenCalled()

    // 环境页：启动禁用，「保留数据修复」在这个状态下直接不出现。
    fireEvent.click(within(nav as HTMLElement).getByRole('button', { name: '设置' }))
    await screen.findByRole('heading', { name: '设置' })
    fireEvent.click(screen.getByRole('button', { name: /版本管理/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Ubuntu 运行时/ }))

    expect(await screen.findByRole('button', { name: '启动' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '选择在线版本（含旧版）' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '保留数据修复' })).toBeNull()
    expect(screen.getByText(/完成前不能启动、修复或重置运行环境/u)).toBeVisible()

    // 安装结束后必须解除禁用：按钮不能永久停在忙状态。
    await act(async () => {
      finishInstall({ active: 'bundled', bundledVersion: '0.2.0-rc.2', installed: [] })
      await Promise.resolve()
    })
    fireEvent.click(within(nav as HTMLElement).getByRole('button', { name: '首页' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '打开对话' })).toBeEnabled())
  })

  it('安装进行中时设置页不允许再打开设备终端', async () => {
    bridge.getState.mockResolvedValue({ ...readyState })
    bridge.listHarnessReleases.mockResolvedValue({ entries: [{ version: '0.2.1-rc.2', tags: ['latest'] }] })
    let finishInstall: (value: unknown) => void = () => undefined
    bridge.manageHarnessVersions.mockImplementation((operation: string) => operation === 'list'
      ? Promise.resolve({ active: 'bundled', bundledVersion: '0.2.0-rc.2', installed: [] })
      : new Promise(resolve => { finishInstall = resolve }))

    await openVersionsPage('Harness 上游版本')
    fireEvent.click(await screen.findByRole('button', { name: /安装 Harness/u }))
    await waitFor(() => expect(bridge.manageHarnessVersions).toHaveBeenCalledWith('install', '0.2.1-rc.2'))

    const nav = document.querySelector('.bottom-navigation') as HTMLElement
    fireEvent.click(within(nav).getByRole('button', { name: '设置' }))
    await screen.findByRole('heading', { name: '设置' })
    fireEvent.click(screen.getByRole('button', { name: /设备控制/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Shizuku 与设备 Shell/ }))
    expect(await screen.findByRole('button', { name: '打开设备 Shell' })).toBeDisabled()

    await act(async () => { finishInstall({ active: 'bundled', bundledVersion: '0.2.0-rc.2', installed: [] }); await Promise.resolve() })
  })

  it('Harness 安装完成后才提交安装期间产生的设置草稿', async () => {
    const local = { active: 'bundled', bundledVersion: '0.2.0-rc.2', installed: [] }
    bridge.listHarnessReleases.mockResolvedValue({ entries: [{ version: '0.2.1-rc.2', tags: ['latest'] }] })
    let finishInstall!: (value: typeof local) => void
    bridge.manageHarnessVersions.mockImplementation((operation: string) => operation === 'list'
      ? Promise.resolve(local)
      : new Promise<typeof local>(resolve => { finishInstall = resolve }))
    await openVersionsPage('Harness 上游版本')
    await waitFor(() => expect(screen.getByRole('button', { name: '安装 Harness' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: '安装 Harness' }))
    await arriveAtSettingsHome()
    await openSettingsPage('模型与密钥')

    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: 'new-model-key' } })
    expect(screen.getByRole('button', { name: '保存密钥' })).toBeDisabled()
    const nav = document.querySelector('.bottom-navigation') as HTMLElement
    fireEvent.click(within(nav).getByRole('button', { name: '首页' }))
    expect(bridge.saveSettings).not.toHaveBeenCalled()

    await act(async () => { finishInstall(local); await Promise.resolve() })
    await waitFor(() => expect(bridge.saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      providerApiKeys: { deepseek: 'new-model-key' },
    })))
    expect(bridge.saveSettings).toHaveBeenCalledTimes(1)
  })
})
