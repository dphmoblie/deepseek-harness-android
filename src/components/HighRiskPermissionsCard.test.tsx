import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HighRiskPermissionsCard } from './HighRiskPermissionsCard'
import { resetLanguageSession, saveLanguage } from '../i18n'
import {
  HIGH_RISK_PERMISSION_CATEGORIES,
  type HighRiskPermissionCategory,
  type HighRiskPermissions,
  type HighRiskPermissionsUpdate,
  type RuntimeBridge,
} from '../platform/types'

function makePermissions(
  enabled = false,
  overrides: Partial<Record<HighRiskPermissionCategory, boolean>> = {},
): HighRiskPermissions {
  const categories = Object.fromEntries(
    HIGH_RISK_PERMISSION_CATEGORIES.map(category => [category, overrides[category] === true]),
  ) as Record<HighRiskPermissionCategory, boolean>
  return { enabled, categories }
}

function makeBridge(initial: HighRiskPermissions = makePermissions()) {
  let current = initial
  const getHighRiskPermissions = vi.fn().mockImplementation(() => Promise.resolve(current))
  const setHighRiskPermissions = vi.fn().mockImplementation((update: HighRiskPermissionsUpdate) => {
    current = {
      enabled: update.enabled ?? current.enabled,
      categories: {
        ...current.categories,
        ...(update.categories ?? {}),
      },
    }
    return Promise.resolve(current)
  })
  return {
    bridge: {
      getHighRiskPermissions,
      setHighRiskPermissions,
    } as unknown as RuntimeBridge,
    getHighRiskPermissions,
    setHighRiskPermissions,
  }
}

function allCategories(allowed: boolean) {
  return Object.fromEntries(HIGH_RISK_PERMISSION_CATEGORIES.map(id => [id, allowed]))
}

function delayedPermissions() {
  let resolve!: (value: HighRiskPermissions) => void
  const promise = new Promise<HighRiskPermissions>(done => { resolve = done })
  const finish = (value: HighRiskPermissions) => act(async () => {
    resolve(value)
    await promise
  })
  return { promise, finish }
}

describe('HighRiskPermissionsCard', () => {
  beforeEach(async () => {
    window.localStorage.clear()
    resetLanguageSession()
    await saveLanguage('zh-CN')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
    resetLanguageSession()
  })

  it('总开关默认关闭且 23 项细分开关不可点击', async () => {
    const { bridge } = makeBridge()
    render(<HighRiskPermissionsCard bridge={bridge} />)

    expect(await screen.findByText('已关闭 · 全部拦截')).toBeVisible()
    const masterSwitch = screen.getByRole('switch', { name: '允许放行高危操作（总开关）' })
    expect(masterSwitch).not.toBeChecked()
    expect(masterSwitch).toBeEnabled()

    const allSwitches = screen.getAllByRole('switch')
    expect(allSwitches).toHaveLength(24)

    const subSwitches = allSwitches.filter(el => el !== masterSwitch)
    expect(subSwitches).toHaveLength(23)
    for (const sw of subSwitches) {
      expect(sw).not.toBeChecked()
      expect(sw).toBeDisabled()
    }

    expect(screen.getByRole('button', { name: '全部开启' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '全部关闭' })).toBeDisabled()
    expect(screen.queryByRole('switch', { name: /^Root/ })).not.toBeInTheDocument()
  })

  it('开启总开关后可单独开关细分权限（含第四组宿主能力放开项），并支持全部开启/全部关闭', async () => {
    const { bridge, setHighRiskPermissions } = makeBridge()
    render(<HighRiskPermissionsCard bridge={bridge} />)

    const masterSwitch = await screen.findByRole('switch', {
      name: '允许放行高危操作（总开关）',
    })
    fireEvent.click(masterSwitch)

    await waitFor(() => {
      expect(setHighRiskPermissions).toHaveBeenCalledWith({ enabled: true })
      expect(screen.getByText('已放行 0 / 23 项')).toBeVisible()
    })

    const powerSwitch = screen.getByRole('switch', { name: '设备重启、关机与电源触发' })
    expect(powerSwitch).toBeEnabled()
    fireEvent.click(powerSwitch)

    await waitFor(() => {
      expect(setHighRiskPermissions).toHaveBeenLastCalledWith({
        categories: { device_power_control: true },
      })
      expect(screen.getByText('已放行 1 / 23 项')).toBeVisible()
      expect(screen.getByText('已开 1 / 4')).toBeVisible()
      expect(powerSwitch).toBeChecked()
    })

    const deviceFileSwitch = screen.getByRole('switch', { name: '设备文件通道解除投递区目录与大小限制' })
    expect(deviceFileSwitch).toBeEnabled()
    fireEvent.click(deviceFileSwitch)

    await waitFor(() => {
      expect(setHighRiskPermissions).toHaveBeenLastCalledWith({
        categories: { device_file_unrestricted: true },
      })
      expect(screen.getByText('已放行 2 / 23 项')).toBeVisible()
      expect(screen.getByText('已开 1 / 6')).toBeVisible()
      expect(deviceFileSwitch).toBeChecked()
    })

    fireEvent.click(screen.getByRole('button', { name: '全部开启' }))
    expect(setHighRiskPermissions).toHaveBeenCalledTimes(3)
    fireEvent.click(screen.getByRole('button', { name: '确认全部开启' }))
    await waitFor(() => {
      expect(screen.getByText('已放行 23 / 23 项')).toBeVisible()
    })
    expect(setHighRiskPermissions).toHaveBeenCalledTimes(4)
    expect(setHighRiskPermissions).toHaveBeenLastCalledWith({ categories: allCategories(true) })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '全部开启' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '全部关闭' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: '全部关闭' }))
    expect(setHighRiskPermissions).toHaveBeenLastCalledWith({ categories: allCategories(false) })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByText('已放行 0 / 23 项')).toBeVisible()
    })
  })

  it('按风险等级展示已放行和新增项，取消或按 Esc 均不写入', async () => {
    const { bridge, setHighRiskPermissions } = makeBridge(makePermissions(true, {
      shared_storage_delete: true, device_power_control: true, package_install_remove: true,
    }))
    render(<HighRiskPermissionsCard bridge={bridge} />)

    const enableAll = await screen.findByRole('button', { name: '全部开启' })
    expect(screen.getByText('极危：已放行 1 / 4 项')).toBeVisible()
    expect(screen.getByText('高危：已放行 1 / 10 项')).toBeVisible()
    expect(screen.getByText('中高危：已放行 1 / 9 项')).toBeVisible()
    fireEvent.click(enableAll)
    const dialog = screen.getByRole('alertdialog', { name: '确认开启全部 23 项高危权限？' })
    expect(dialog).toHaveTextContent('本次新增放行 20 项')
    expect(dialog).toHaveTextContent('极危：新增 3 项')
    expect(dialog).toHaveTextContent('高危：新增 9 项')
    expect(dialog).toHaveTextContent('中高危：新增 8 项')
    expect(dialog).toHaveTextContent('数据丢失')
    expect(dialog).toHaveTextContent('Root 审批规则不变')
    expect(screen.getByText('已放行 3 / 23 项')).toBeVisible()
    const cancel = within(dialog).getByRole('button', { name: '取消' })
    expect(cancel).toHaveFocus()
    fireEvent.click(cancel)
    expect(dialog).not.toBeInTheDocument()
    fireEvent.click(enableAll)
    fireEvent.keyDown(screen.getByRole('button', { name: '确认全部开启' }), { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(setHighRiskPermissions).not.toHaveBeenCalled()
    expect(screen.getByText('已放行 3 / 23 项')).toBeVisible()
  })

  it('待确认时可直接全部关闭，单项和总开关变更也会撤销旧确认', async () => {
    const { bridge, setHighRiskPermissions } = makeBridge(makePermissions(true, { device_power_control: true }))
    render(<HighRiskPermissionsCard bridge={bridge} />)
    const enableAll = await screen.findByRole('button', { name: '全部开启' })
    fireEvent.click(enableAll)
    fireEvent.click(screen.getByRole('button', { name: '全部关闭' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(setHighRiskPermissions).toHaveBeenCalledTimes(1)
    expect(setHighRiskPermissions).toHaveBeenCalledWith({ categories: allCategories(false) })
    expect(await screen.findByText('已放行 0 / 23 项')).toBeVisible()

    fireEvent.click(enableAll)
    fireEvent.click(screen.getByRole('switch', { name: '设备重启、关机与电源触发' }))
    expect(await screen.findByText('高危：已放行 1 / 10 项')).toBeVisible()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    fireEvent.click(enableAll)
    fireEvent.click(screen.getByRole('switch', { name: '允许放行高危操作（总开关）' }))
    expect(await screen.findByText('已关闭 · 全部拦截')).toBeVisible()
    expect(screen.getByText('高危：已放行 0 / 10 项')).toBeVisible()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(setHighRiskPermissions).toHaveBeenCalledTimes(3)
  })

  it('总开关恢复全部已勾选的权限也要确认，且只写总开关', async () => {
    const { bridge, setHighRiskPermissions } = makeBridge(makePermissions(false, allCategories(true)))
    render(<HighRiskPermissionsCard bridge={bridge} />)
    const master = await screen.findByRole('switch', { name: '允许放行高危操作（总开关）' })
    fireEvent.click(master)
    expect(screen.getByRole('alertdialog')).toHaveTextContent('本次新增放行 23 项')
    expect(master).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(setHighRiskPermissions).not.toHaveBeenCalled()
    fireEvent.click(master)
    fireEvent.click(screen.getByRole('button', { name: '确认全部开启' }))
    expect(await screen.findByText('已放行 23 / 23 项')).toBeVisible()
    expect(setHighRiskPermissions).toHaveBeenCalledTimes(1)
    expect(setHighRiskPermissions).toHaveBeenCalledWith({ enabled: true })
  })

  it('复核与写入期间禁止重复提交，回执到达前不显示为已放行', async () => {
    const initial = makePermissions(true, { device_power_control: true })
    const { bridge, getHighRiskPermissions, setHighRiskPermissions } = makeBridge(initial)
    const check = delayedPermissions()
    const write = delayedPermissions()
    render(<HighRiskPermissionsCard bridge={bridge} />)
    const enableAll = await screen.findByRole('button', { name: '全部开启' })
    getHighRiskPermissions.mockReturnValueOnce(check.promise)
    setHighRiskPermissions.mockReturnValueOnce(write.promise)
    fireEvent.click(enableAll)
    const confirm = screen.getByRole('button', { name: '确认全部开启' })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    expect(getHighRiskPermissions).toHaveBeenCalledTimes(2)
    expect(setHighRiskPermissions).not.toHaveBeenCalled()
    expect(enableAll).toBeDisabled()
    expect(screen.getByRole('button', { name: '全部关闭' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('保存中…')
    await check.finish(initial)
    for (const toggle of screen.getAllByRole('switch')) expect(toggle).toBeDisabled()
    expect(screen.getByText('已放行 1 / 23 项')).toBeVisible()
    expect(setHighRiskPermissions).toHaveBeenCalledTimes(1)
    await write.finish(makePermissions(true, allCategories(true)))
    expect(screen.getByText('已放行 23 / 23 项')).toBeVisible()
    expect(screen.getByRole('button', { name: '全部关闭' })).toBeEnabled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it.each([
    { change: '总开关关闭', latest: makePermissions(false, { device_power_control: true }) },
    { change: '同级权限等量替换', latest: makePermissions(true, { core_partition_write: true }) },
  ])('确认时发现$change，显示最新状态且不写入', async ({ latest }) => {
    const { bridge, getHighRiskPermissions, setHighRiskPermissions } = makeBridge(makePermissions(true, { device_power_control: true }))
    render(<HighRiskPermissionsCard bridge={bridge} />)
    fireEvent.click(await screen.findByRole('button', { name: '全部开启' }))
    getHighRiskPermissions.mockResolvedValueOnce(latest)
    fireEvent.click(screen.getByRole('button', { name: '确认全部开启' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('高危权限已变化，未执行全部开启')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('switch', { name: '允许放行高危操作（总开关）' })).toHaveProperty('checked', latest.enabled)
    expect(screen.getByRole('switch', { name: '核心系统分区写入与重挂载' })).toHaveProperty('checked', latest.categories.core_partition_write)
    expect(setHighRiskPermissions).not.toHaveBeenCalled()
  })

  it('切换桥接实例后丢弃尚未完成的复核，不向任一设备写入', async () => {
    const initial = makePermissions(true)
    const oldDevice = makeBridge(initial)
    const newDevice = makeBridge(initial)
    const check = delayedPermissions()
    const { rerender } = render(<HighRiskPermissionsCard bridge={oldDevice.bridge} />)
    fireEvent.click(await screen.findByRole('button', { name: '全部开启' }))
    oldDevice.getHighRiskPermissions.mockReturnValueOnce(check.promise)
    fireEvent.click(screen.getByRole('button', { name: '确认全部开启' }))
    rerender(<HighRiskPermissionsCard bridge={newDevice.bridge} />)
    expect(await screen.findByRole('button', { name: '全部开启' })).toBeEnabled()
    await check.finish(initial)
    expect(oldDevice.setHighRiskPermissions).not.toHaveBeenCalled()
    expect(newDevice.setHighRiskPermissions).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('复核失败不写入，重试只读取；批量保存失败后回读真实状态并要求重新确认', async () => {
    const initial = makePermissions(true)
    const { bridge, getHighRiskPermissions, setHighRiskPermissions } = makeBridge(initial)
    render(<HighRiskPermissionsCard bridge={bridge} />)
    fireEvent.click(await screen.findByRole('button', { name: '全部开启' }))
    getHighRiskPermissions.mockRejectedValueOnce(new Error('复核失败'))
    fireEvent.click(screen.getByRole('button', { name: '确认全部开启' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('无法读取高危操作控制设置')
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    fireEvent.click(await screen.findByRole('button', { name: '全部开启' }))
    expect(setHighRiskPermissions).not.toHaveBeenCalled()

    getHighRiskPermissions.mockResolvedValueOnce(initial).mockResolvedValueOnce(makePermissions(true, { shared_storage_delete: true }))
    setHighRiskPermissions.mockRejectedValueOnce(new Error('内部失败详情'))
    fireEvent.click(screen.getByRole('button', { name: '确认全部开启' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('保存失败，请重试')
    expect(screen.queryByText(/内部失败详情/)).not.toBeInTheDocument()
    expect(await screen.findByText('极危：已放行 1 / 4 项')).toBeVisible()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '全部开启' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('本次新增放行 22 项')
    expect(setHighRiskPermissions).toHaveBeenCalledTimes(1)
  })

  it('保存失败时显示错误并回读设备真实状态；读取失败时提供重试按钮', async () => {
    const { bridge, getHighRiskPermissions, setHighRiskPermissions } = makeBridge()
    setHighRiskPermissions.mockRejectedValueOnce(new Error('磁盘写入失败'))

    render(<HighRiskPermissionsCard bridge={bridge} />)
    const masterSwitch = await screen.findByRole('switch', {
      name: '允许放行高危操作（总开关）',
    })
    fireEvent.click(masterSwitch)

    expect(await screen.findByRole('alert')).toHaveTextContent('保存高危操作设置失败：磁盘写入失败')
    await waitFor(() => {
      expect(getHighRiskPermissions).toHaveBeenCalledTimes(2)
    })

    getHighRiskPermissions.mockRejectedValueOnce(new Error('桥接不可用'))
    const { unmount } = render(<HighRiskPermissionsCard bridge={bridge} />)
    expect(await screen.findByText('无法读取高危操作控制设置')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => {
      expect(screen.getAllByText('已关闭 · 全部拦截').length).toBeGreaterThanOrEqual(2)
    })
    unmount()
  })

  it('英文界面显示 Shizuku 与设备能力权限', async () => {
    await saveLanguage('en')
    const { bridge } = makeBridge(makePermissions(true, { core_partition_write: true, storage_full_sdcard_mount: true }))
    render(<HighRiskPermissionsCard bridge={bridge} />)

    expect(await screen.findByRole('heading', { name: 'AI High-Risk Operation Controls' })).toBeVisible()
    expect(screen.getByText('2 / 23 allowed')).toBeVisible()
    expect(screen.getByText('Manage high-risk commands in Shizuku and virtual display Shell, as well as other device capabilities. Root commands follow the selected guardrail profile.')).toBeVisible()
    expect(screen.getByRole('switch', { name: 'Core system partition write & rw remount' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'Physical block devices, partitioning, flashing & raw memory access' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Auto-mount full shared storage (/mnt/sdcard) & Android directories' })).toBeChecked()
  })

  it('迟到的旧查询响应不会覆盖已提交的新权限状态', async () => {
    const delayedRead = delayedPermissions()
    const { bridge, getHighRiskPermissions, setHighRiskPermissions } = makeBridge(makePermissions(false))
    // 第一次成功加载，第二次（重试触发的慢查询）挂起
    getHighRiskPermissions
      .mockResolvedValueOnce(makePermissions(false))
      .mockReturnValueOnce(delayedRead.promise)

    render(<HighRiskPermissionsCard bridge={bridge} />)
    const masterSwitch = await screen.findByRole('switch', {
      name: '允许放行高危操作（总开关）',
    })
    // 触发一次失败更新后立刻补一次成功更新；迟到的回读不能把最新开启状态冲回关闭
    setHighRiskPermissions.mockRejectedValueOnce(new Error('临时错误'))
    fireEvent.click(masterSwitch)
    await screen.findByRole('alert')

    // 趁回读仍挂起，发起第二次成功开启
    fireEvent.click(masterSwitch)
    await waitFor(() => {
      expect(screen.getByText('已放行 0 / 23 项')).toBeVisible()
    })
    expect(masterSwitch).toBeChecked()

    // 迟到的旧查询此刻返回 enabled=false，不应覆盖当前已开启状态
    await delayedRead.finish(makePermissions(false))
    await waitFor(() => {
      expect(masterSwitch).toBeChecked()
      expect(screen.getByText('已放行 0 / 23 项')).toBeVisible()
    })
  })
})
