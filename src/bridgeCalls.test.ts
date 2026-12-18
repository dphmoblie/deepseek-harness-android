import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bridgedRuntimeCode, withBridgeTimeout, withTimeout } from './bridgeCalls'

describe('桥调用超时处理', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('到期时可降级调用返回 null，必需调用报超时，晚到的成功不会改变结果', async () => {
    const late = new Promise<string>(resolve => {
      window.setTimeout(() => resolve('已完成'), 150)
    })
    const optional = withTimeout(late, 100)
    const required = withBridgeTimeout(late, 100)
    const onSuccess = vi.fn()
    const onFailure = vi.fn()
    // 推进虚拟时间前就接住拒绝，避免超时被当作未处理的异常。
    const observed = Promise.all([
      optional.then(onSuccess, onFailure),
      required.then(onSuccess, onFailure),
    ])

    await vi.advanceTimersByTimeAsync(99)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onFailure).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(onSuccess).toHaveBeenCalledWith(null)
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({ code: 'BRIDGE_TIMEOUT' }))
    await observed

    await vi.advanceTimersByTimeAsync(50)
    await expect(late).resolves.toBe('已完成')
    await expect(optional).resolves.toBeNull()
    await expect(required).rejects.toBeInstanceOf(Error)
    await expect(required).rejects.toMatchObject({ code: 'BRIDGE_TIMEOUT', message: 'BRIDGE_TIMEOUT' })
  })

  it.each([
    { name: 'withTimeout', wrap: withTimeout },
    { name: 'withBridgeTimeout', wrap: withBridgeTimeout },
  ])('$name 提前成功时原样返回结果并清除定时器', async ({ wrap }) => {
    const value = { ready: true }
    const result = wrap(Promise.resolve(value), 100)
    expect(vi.getTimerCount()).toBe(1)
    await expect(result).resolves.toBe(value)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('提前失败时 withTimeout 返回 null，withBridgeTimeout 保留原错误，两者都清除定时器', async () => {
    const reason = new Error('调用失败')
    await expect(withTimeout(Promise.reject(reason), 100)).resolves.toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    await expect(withBridgeTimeout(Promise.reject(reason), 100)).rejects.toBe(reason)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('原生桥以普通对象拒绝时，包装成 Error 后仍能识别原错误码', async () => {
    const reason = { code: 'RUNTIME_CLOSED' }
    const call = vi.fn<() => Promise<never>>().mockRejectedValue(reason)
    expect(bridgedRuntimeCode(reason)).toBe('RUNTIME_CLOSED')
    const result = withBridgeTimeout(call(), 100)
    await expect(result).rejects.toBeInstanceOf(Error)
    await expect(result).rejects.toMatchObject({ code: 'RUNTIME_CLOSED', message: 'RUNTIME_CLOSED' })
    await expect(result.catch(bridgedRuntimeCode)).resolves.toBe('RUNTIME_CLOSED')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('拒绝值的错误码不是字符串时使用通用错误，不补造错误码', async () => {
    const call = vi.fn<() => Promise<never>>().mockRejectedValue({ code: 42 })
    const result = withBridgeTimeout(call(), 100)
    await expect(result).rejects.toThrow('BRIDGE_CALL_FAILED')
    await expect(result.catch(bridgedRuntimeCode)).resolves.toBeUndefined()
  })
})

describe('bridgedRuntimeCode', () => {
  it('忽略空值、裸字符串、缺失或非字符串的错误码', () => {
    for (const reason of [null, undefined, 'RUNTIME_CLOSED', {}, { code: 42 }]) {
      expect(bridgedRuntimeCode(reason)).toBeUndefined()
    }
  })
})
