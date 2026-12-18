import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyCard, DEFAULT_CARD, readCard, saveCard } from './appearance'

const root = document.documentElement

describe('卡片外观与呼吸/流光/四芒星配置', () => {
  beforeEach(() => {
    window.localStorage.clear()
    root.removeAttribute('style')
    delete root.dataset.cardBorder
    delete root.dataset.cardBorderScope
    delete root.dataset.cardSparkles
    delete root.dataset.cardTranslucent
  })

  afterEach(() => {
    root.removeAttribute('style')
    delete root.dataset.cardBorder
    delete root.dataset.cardBorderScope
    delete root.dataset.cardSparkles
    delete root.dataset.cardTranslucent
  })

  it('默认启用柔光呼吸与亚克力四芒星，旧版存储缺少新字段时平滑迁移', () => {
    expect(readCard()).toEqual(DEFAULT_CARD)
    window.localStorage.setItem('dsh-card-appearance-v1', JSON.stringify({
      opacity: 72,
      blur: 8,
      color: '#182230',
      controlOpacity: 85,
    }))
    // 触发 storage 事件以刷新缓存快照
    window.dispatchEvent(new Event('storage'))
    expect(readCard()).toEqual({
      opacity: 72,
      blur: 8,
      color: '#182230',
      controlOpacity: 85,
      borderEffect: 'breathe',
      borderColor: '',
      borderGlowIntensity: 75,
      borderSpeed: 'normal',
      borderWidth: 1.5,
      borderSparkles: true,
      borderScope: 'focus',
    })
  })

  it('saveCard 与 applyCard 把呼吸、流光、四芒星与节奏写入根属性和 CSS 变量', () => {
    saveCard({
      ...DEFAULT_CARD,
      opacity: 80,
      blur: 14,
      borderEffect: 'silk',
      borderColor: '#ec4899',
      borderGlowIntensity: 90,
      borderSpeed: 'lively',
      borderWidth: 2,
      borderSparkles: false,
      borderScope: 'all',
    })

    expect(root.dataset.cardBorder).toBe('silk')
    expect(root.dataset.cardBorderScope).toBe('all')
    expect(root.dataset.cardSparkles).toBe('false')
    expect(root.dataset.cardTranslucent).toBe('true')
    expect(root.style.getPropertyValue('--card-border-color')).toBe('#ec4899')
    expect(root.style.getPropertyValue('--card-border-intensity')).toBe('0.90')
    expect(root.style.getPropertyValue('--card-breathe-dur')).toBe('1.9s')
    expect(root.style.getPropertyValue('--card-silk-dur')).toBe('3.6s')
    expect(root.style.getPropertyValue('--card-border-width')).toBe('2px')

    applyCard({ ...DEFAULT_CARD, borderSpeed: 'calm', borderSparkles: true })
    expect(root.dataset.cardSparkles).toBe('true')
    expect(root.style.getPropertyValue('--card-border-color')).toBe('')
    expect(root.style.getPropertyValue('--card-breathe-dur')).toBe('4.2s')
    expect(root.style.getPropertyValue('--card-silk-dur')).toBe('7.8s')
  })

  it('拒绝非法边框模式、越界强度与非受控粗细', () => {
    expect(() => saveCard({ ...DEFAULT_CARD, borderEffect: 'rainbow' as never })).toThrow('卡片参数无效')
    expect(() => saveCard({ ...DEFAULT_CARD, borderColor: 'green' })).toThrow('卡片参数无效')
    expect(() => saveCard({ ...DEFAULT_CARD, borderGlowIntensity: 15 })).toThrow('卡片参数无效')
    expect(() => saveCard({ ...DEFAULT_CARD, borderGlowIntensity: 105 })).toThrow('卡片参数无效')
    expect(() => saveCard({ ...DEFAULT_CARD, borderSpeed: 'fast' as never })).toThrow('卡片参数无效')
    expect(() => saveCard({ ...DEFAULT_CARD, borderWidth: 3 as never })).toThrow('卡片参数无效')
    expect(() => saveCard({ ...DEFAULT_CARD, borderSparkles: 'yes' as never })).toThrow('卡片参数无效')
    expect(() => saveCard({ ...DEFAULT_CARD, borderScope: 'everything' as never })).toThrow('卡片参数无效')
  })
})
