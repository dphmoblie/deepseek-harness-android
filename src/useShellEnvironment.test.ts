import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOOT_STATE_TIMEOUT_MS } from './bridgeCalls'

const getAppLanguage = vi.hoisted(() => vi.fn())
vi.mock('./platform/native', () => ({ runtimeBridge: { getAppLanguage } }))

import { useShellEnvironment } from './useShellEnvironment'

describe('useShellEnvironment', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.useFakeTimers()
    getAppLanguage.mockReset()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('原生语言探测长时间无响应时按超时退出探测态，避免永久停留在启动页', async () => {
    getAppLanguage.mockReturnValueOnce(new Promise(() => undefined))
    const { result } = renderHook(() => useShellEnvironment())
    expect(result.current.languageProbe).toBe(true)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(BOOT_STATE_TIMEOUT_MS)
    })
    expect(result.current.languageProbe).toBe(false)
  })
})
