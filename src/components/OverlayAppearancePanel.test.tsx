import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { OverlayBallState } from '../platform/types'
import { OverlayAppearancePanel } from './OverlayAppearancePanel'

const baseState: OverlayBallState = {
  enabled: true,
  canDrawOverlays: true,
  serviceActive: true,
  edgeStyle: 'whale-peek',
  ballSize: 'standard',
  completionMode: 'whale-line',
}

describe('OverlayAppearancePanel', () => {
  it('默认选中半露鲸鱼、标准 38dp 与鲸鱼娘一句话，切换时派发对应增量更新', () => {
    const onChange = vi.fn()
    render(<OverlayAppearancePanel state={baseState} disabled={false} onChange={onChange} />)

    expect(screen.getByRole('radio', { name: /半露鲸鱼/ })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: '标准 · 38dp' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: '鲸鱼娘一句话' })).toHaveAttribute('aria-checked', 'true')

    // 点击已选中项不重复写桥。
    fireEvent.click(screen.getByRole('radio', { name: /半露鲸鱼/ }))
    expect(onChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('radio', { name: /极简细条/ }))
    expect(onChange).toHaveBeenLastCalledWith({ edgeStyle: 'edge-line' })

    fireEvent.click(screen.getByRole('radio', { name: '小巧 · 32dp' }))
    expect(onChange).toHaveBeenLastCalledWith({ ballSize: 'compact' })

    fireEvent.click(screen.getByRole('radio', { name: '直显 AI 回复' }))
    expect(onChange).toHaveBeenLastCalledWith({ completionMode: 'ai-reply' })
  })

  it('切换到极简细条或迷你耳标时禁用尺寸分段器并显示固定紧凑提示', () => {
    const { rerender } = render(
      <OverlayAppearancePanel
        state={{ ...baseState, edgeStyle: 'edge-line' }}
        disabled={false}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByText('当前样式采用固定紧凑尺寸')).toBeVisible()
    expect(screen.getByRole('radio', { name: '小巧 · 32dp' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: '标准 · 38dp' })).toBeDisabled()
    expect(screen.getByRole('radio', { name: '醒目 · 46dp' })).toBeDisabled()

    rerender(
      <OverlayAppearancePanel
        state={{ ...baseState, edgeStyle: 'mini-tab', completionMode: 'ai-reply' }}
        disabled={false}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByRole('radio', { name: '标准 · 38dp' })).toBeDisabled()
    expect(screen.getByText(/直显模式默认关闭/)).toBeVisible()
  })
})
