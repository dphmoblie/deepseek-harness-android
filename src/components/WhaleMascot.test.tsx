import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { saveLanguage } from '../i18n'
import { applyVisualEffects, saveVisualEffects } from '../visualEffects'
import { DeepSeaAtmosphere, WhaleHeroBadge, WhaleWelcomeChip } from './WhaleMascot'

describe('鲸鱼娘互动徽章与深海星辉动效', () => {
  beforeEach(async () => {
    window.localStorage.clear()
    await saveLanguage('zh-CN')
    saveVisualEffects('rich')
    applyVisualEffects('rich')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('单次轻点弹出台词并无 React 重复 key 告警，2.5 秒内连戳 5 次触发晃晕彩蛋', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<WhaleHeroBadge mood="ready" />)

    const button = screen.getByRole('button', { name: '戳一戳鲸鱼娘' })
    fireEvent.click(button)
    expect(button).toHaveClass('is-poked')
    expect(screen.getByRole('status')).toHaveTextContent('本地待命中！今天绝不喊「服务器繁忙」~')

    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(button)
    }
    expect(button).toHaveClass('is-dizzy')
    expect(screen.getByRole('status')).toHaveTextContent('呜哇别戳啦，鲸鱼耳朵要晃晕啦 💫')
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('切换为极简模式时关闭氛围背景与戳一戳彩蛋，切回丰富动效后恢复', () => {
    const { container } = render(
      <>
        <DeepSeaAtmosphere />
        <WhaleHeroBadge mood="running" />
        <WhaleWelcomeChip />
      </>,
    )

    expect(container.querySelector('.deepsea-atmosphere')).not.toBeNull()
    expect(screen.getByText('开源免费 · 鲸鱼娘护航')).toBeInTheDocument()

    act(() => {
      saveVisualEffects('minimal')
    })
    expect(document.documentElement.dataset.effects).toBe('minimal')
    expect(container.querySelector('.deepsea-atmosphere')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '戳一戳鲸鱼娘' }))
    expect(screen.queryByRole('status')).toBeNull()

    act(() => {
      saveVisualEffects('rich')
    })
    expect(document.documentElement.dataset.effects).toBe('rich')
    expect(container.querySelector('.deepsea-atmosphere')).not.toBeNull()
  })

  it('气泡在卸载前先进入平滑淡出态（is-leaving），再于 3.8 秒收起', () => {
    vi.useFakeTimers()
    render(<WhaleHeroBadge mood="running" />)

    fireEvent.click(screen.getByRole('button', { name: '戳一戳鲸鱼娘' }))
    const bubble = screen.getByRole('status')
    expect(bubble).toHaveClass('tone-running')
    expect(bubble).not.toHaveClass('is-leaving')

    act(() => {
      vi.advanceTimersByTime(3550)
    })
    expect(screen.getByRole('status')).toHaveClass('is-leaving')

    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(screen.queryByRole('status')).toBeNull()
  })
})
