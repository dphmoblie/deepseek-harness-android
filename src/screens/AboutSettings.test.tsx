import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AboutSettings } from './AboutSettings'

const local = vi.hoisted(() => vi.fn())
const copy = vi.hoisted(() => vi.fn())
vi.mock('../platform/native', () => ({ runtimeBridge: { getAppUpdateLocalState: local } }))
vi.mock('../platform/clipboard', () => ({ copyPlainText: copy }))

const runtime = {
  architecture: 'arm64-v8a', phase: 'running' as const, installedVersion: '2026.08.17',
  harnessUrl: 'https://example.invalid/session', errorCode: 'DO_NOT_COPY',
}
const props = { runtime, onOpenDisclaimer: vi.fn(), onOpenAutomationDisclaimer: vi.fn() }
const current = { installedVersion: '0.1.2-mobile-30', installedVersionCode: 30, notes: '非摘要字段' }

describe('关于与反馈的本地环境摘要', () => {
  beforeEach(() => {
    local.mockReset().mockResolvedValue(current)
    copy.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => vi.useRealTimers())

  it('只在用户点击时复制屏幕所示四项，状态变化后不沿用上一次的复制成功提示', async () => {
    const view = render(<AboutSettings {...props} />)
    await screen.findByText('0.1.2-mobile-30 (30)')
    expect(copy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '复制环境摘要' }))
    expect(await screen.findByRole('status')).toHaveTextContent('已复制')
    expect(copy.mock.calls).toEqual([['当前应用: 0.1.2-mobile-30 (30)\n运行时版本: 2026.08.17\n架构: arm64-v8a\n运行时状态: 运行中']])
    view.rerender(<AboutSettings {...props} runtime={{ ...runtime, phase: 'not-installed' }} />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByText('2026.08.17')).toBeNull()
    expect(local).toHaveBeenCalledTimes(1)
  })

  it('非发布标识、未知架构和原始异常不会出现在页面或剪贴板', async () => {
    local.mockResolvedValueOnce({ ...current, installedVersion: '0.1.2-custom-private' })
    copy.mockRejectedValueOnce(new Error('不可展示的原始异常'))
    render(<AboutSettings {...props} runtime={{ ...runtime, architecture: 'other-private', installedVersion: '0.1.2/path' }} />)
    const button = screen.getByRole('button', { name: '复制环境摘要' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    expect(await screen.findByRole('status')).toHaveTextContent('复制失败')
    expect(copy).toHaveBeenCalledWith('当前应用: 未知\n运行时版本: 未知\n架构: 未知\n运行时状态: 运行中')
    expect(document.body.textContent).not.toMatch(/private|path|原始异常|DO_NOT_COPY|example.invalid/)
  })

  it('本地读取超时后允许重试，旧回包不能覆盖重试结果', async () => {
    vi.useFakeTimers()
    let resolvePrevious!: (value: typeof current) => void
    const pending = new Promise<typeof current>(resolve => { resolvePrevious = resolve })
    local.mockReturnValueOnce(pending)
    render(<AboutSettings {...props} />)
    expect(screen.getByRole('button', { name: '复制环境摘要' })).toBeDisabled()
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000) })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重试' }))
      await Promise.resolve()
    })
    await act(async () => {
      resolvePrevious({ ...current, installedVersion: '0.0.1' })
      await pending
    })
    expect(screen.getByText('0.1.2-mobile-30 (30)')).toBeVisible()
    expect(copy).not.toHaveBeenCalled()
  })
})
