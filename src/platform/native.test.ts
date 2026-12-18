import { beforeEach, expect, it, vi } from 'vitest'
import { runtimeBridge } from './native'

const nativeRuntime = vi.hoisted(() => ({
  reset: vi.fn(),
  switchRuntimeVersion: vi.fn(),
  deleteRuntimeVersion: vi.fn(),
  getSystemAssistantState: vi.fn(),
  openSystemAssistantSettings: vi.fn(),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => nativeRuntime,
}))

beforeEach(() => {
  vi.clearAllMocks()
})

it('系统智能助理只接收本应用状态枚举，打开系统设置时不传外部参数', async () => {
  for (const status of ['default', 'other', 'unknown', 'unavailable']) {
    nativeRuntime.getSystemAssistantState.mockResolvedValueOnce({ status, extra: '忽略' })
    await expect(runtimeBridge.getSystemAssistantState()).resolves.toBe(status)
  }
  for (const value of [null, true, { status: 'browser' }, { status: 'invalid' }, { status: true }, {}]) {
    nativeRuntime.getSystemAssistantState.mockResolvedValueOnce(value)
    await expect(runtimeBridge.getSystemAssistantState()).rejects.toThrow('系统智能助理状态格式无效')
  }
  await runtimeBridge.openSystemAssistantSettings()
  expect(nativeRuntime.openSystemAssistantSettings).toHaveBeenCalledWith()
})

const resetState = {
  phase: 'not-installed', architecture: 'arm64-v8a', downloadedBytes: 0, totalBytes: 0,
  runnerAvailable: true, updateAvailable: false,
}

it('重置兼容没有回执的旧版，仅取本次受控备份字段', async () => {
  nativeRuntime.reset.mockResolvedValueOnce({ ...resetState, extra: '忽略' })
  await expect(runtimeBridge.reset('RESET_RUNTIME')).resolves.toEqual(resetState)
  const autoSnapshot = { status: 'created', snapshotId: 'snap-1700000000000-00000001' }
  nativeRuntime.reset.mockResolvedValueOnce({ ...resetState, autoSnapshot: { ...autoSnapshot, extra: '忽略' } })
  await expect(runtimeBridge.reset('RESET_RUNTIME')).resolves.toEqual({ ...resetState, autoSnapshot })
  expect(nativeRuntime.reset).toHaveBeenCalledWith({ confirmation: 'RESET_RUNTIME' })
})

it('可选备份回执无效时保留已重置状态，不能吞掉状态本身的错误', async () => {
  nativeRuntime.reset.mockResolvedValueOnce({ ...resetState, autoSnapshot: { status: 'created' } })
  await expect(runtimeBridge.reset('RESET_RUNTIME')).resolves.toEqual({ ...resetState, snapshotReceiptInvalid: true })
  nativeRuntime.reset.mockResolvedValueOnce({ ...resetState, phase: 'invalid', autoSnapshot: {} })
  await expect(runtimeBridge.reset('RESET_RUNTIME')).rejects.toThrow()
})

it.each(['previous', 'bundled'])('把运行时切换请求 %s 交给 Android 原生桥', async target => {
  const versions = { versions: [], canSwitch: true, canDelete: true }
  nativeRuntime.switchRuntimeVersion.mockResolvedValue(versions)

  await expect(runtimeBridge.switchRuntimeVersion(target)).resolves.toEqual(versions)
  expect(nativeRuntime.switchRuntimeVersion).toHaveBeenCalledWith({ target })
})

it('拒绝删除内置槽位以及切换到未知槽位', () => {
  expect(() => runtimeBridge.deleteRuntimeVersion('bundled')).toThrow('运行时版本操作目标无效')
  expect(() => runtimeBridge.switchRuntimeVersion('current')).toThrow('运行时版本操作目标无效')
  expect(nativeRuntime.deleteRuntimeVersion).not.toHaveBeenCalled()
  expect(nativeRuntime.switchRuntimeVersion).not.toHaveBeenCalled()
})
