import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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
    await waitFor(() => {
      expect(screen.getByText('已放行 23 / 23 项')).toBeVisible()
    })
    expect(screen.getByRole('button', { name: '全部开启' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '全部关闭' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: '全部关闭' }))
    await waitFor(() => {
      expect(screen.getByText('已放行 0 / 23 项')).toBeVisible()
    })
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
    let resolveDelayedRead!: (value: HighRiskPermissions) => void
    const delayedRead = new Promise<HighRiskPermissions>(resolve => {
      resolveDelayedRead = resolve
    })
    const { bridge, getHighRiskPermissions, setHighRiskPermissions } = makeBridge(makePermissions(false))
    // 第一次成功加载，第二次（重试触发的慢查询）挂起
    getHighRiskPermissions
      .mockResolvedValueOnce(makePermissions(false))
      .mockReturnValueOnce(delayedRead)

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
    resolveDelayedRead(makePermissions(false))
    await waitFor(() => {
      expect(masterSwitch).toBeChecked()
      expect(screen.getByText('已放行 0 / 23 项')).toBeVisible()
    })
  })
})
