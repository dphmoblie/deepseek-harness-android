import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beforeEachAppTest, bridge } from '../__tests__/appTestHarness'
import { deriveSurface, readAccentSync, saveAdaptiveAccent } from '../adaptiveAccent'
import * as appearance from '../appearance'
import { saveAccentSource, saveCustomAccentColor, saveCustomTextColor, saveThemeMode } from '../theme'
import { withAlpha } from '../ui/cssColor'
import { HarnessThemePreview } from './AppearancePreview'
import { AppearanceSettings } from './AppearanceSettings'

vi.mock('../platform/native', () => ({ runtimeBridge: bridge }))

const slide = (name: RegExp, value: number) => fireEvent.change(screen.getByRole('slider', { name }), { target: { value } })
const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))
const root = document.documentElement
const glowSelector = 'svg.appearance-preview-glow'
const stripeSelector = '.appearance-preview-stripes'

beforeEach(() => {
  beforeEachAppTest()
  root.removeAttribute('style')
})

afterEach(() => {
  vi.restoreAllMocks()
  root.removeAttribute('style')
  delete root.dataset.theme
  delete root.dataset.accent
  delete root.dataset.cardBorder
  delete root.dataset.cardBorderScope
  delete root.dataset.cardSparkles
  delete root.dataset.cardTranslucent
})

describe('外观实时预览', () => {
  it('只展示一份外壳样张，复用实际控件样式，不创建可操作控件或额外读写', () => {
    const load = vi.fn().mockResolvedValue(null)
    const save = vi.spyOn(appearance, 'saveCard')
    render(<AppearanceSettings scope="appearance" loadBackground={load} />)
    const preview = screen.getByRole('img', { name: /当前显示：浅色 · 海洋蓝/ })
    expect(preview.querySelector('.settings-subsection')).toBeInTheDocument()
    expect(preview.querySelector('.search-control')).toHaveTextContent('搜索会话')
    expect(preview.querySelector('.button-primary')).toHaveTextContent('Aa')
    expect(preview.querySelector('input, button, a, [tabindex]')).toBeNull()
    expect(screen.queryByRole('img', { name: 'DSH 主题' })).toBeNull()
    expect(preview.querySelector(glowSelector)).toBeNull()
    pick('深色')
    expect(preview.querySelector(glowSelector)).toBeInTheDocument()
    expect(preview.querySelector(stripeSelector)).toBeNull()
    pick('薄荷绿')
    expect(preview).toHaveAccessibleName('当前显示：深色 · 薄荷绿')
    expect(preview.querySelector(glowSelector)).toHaveAttribute('aria-hidden', 'true')
    fireEvent.change(screen.getByLabelText('自定义强调色'), { target: { value: '#ffffff' } })
    expect(preview).toHaveAccessibleName('当前显示：深色 · 自定义颜色')
    expect(root.style.getPropertyValue('--on-blue')).toBe('#000000')
    slide(/按钮与输入框不透明度/, 55)
    expect(root.style.getPropertyValue('--control-opacity')).toBe('55%')
    expect(save).toHaveBeenCalledOnce()
    expect(load).not.toHaveBeenCalled()
    expect(bridge.setAppTheme).toHaveBeenCalledTimes(2) // 挂载与手动切换各一次
    expect(bridge.saveSettings).not.toHaveBeenCalled()
    expect(bridge.applyHarnessTheme).not.toHaveBeenCalled()
  })

  it('显示与配色预览沿用外壳卡片，切换配色和调整控件不改变已保存的卡片不透明度', () => {
    appearance.saveCard({ ...appearance.DEFAULT_CARD, opacity: 63, controlOpacity: 82 })
    root.removeAttribute('style') // 排除保存时写入的样式，验证挂载时从存储恢复。
    render(<AppearanceSettings scope="appearance" />)
    const expectShell = (controlOpacity: number) => {
      const preview = screen.getByRole('img', { name: /当前显示/ })
      const card = preview.querySelector<HTMLElement>('.settings-subsection.appearance-preview-card')
      expect(card).toBeInTheDocument()
      for (const element of [preview, card]) {
        expect(element?.style.opacity).toBe('')
        expect(element?.style.getPropertyValue('--card-opacity')).toBe('')
      }
      expect(root.style.getPropertyValue('--card-opacity')).toBe('63%')
      expect(root.style.getPropertyValue('--control-opacity')).toBe(`${controlOpacity}%`)
    }
    expectShell(82)
    expect(screen.getByRole('img').querySelector(stripeSelector)).toBeNull()
    pick('深色')
    expectShell(82)
    expect(screen.getByRole('img').querySelector(stripeSelector)).toHaveAttribute('aria-hidden', 'true')
    pick('薄荷绿')
    expectShell(82)
    slide(/按钮与输入框不透明度/, 55)
    expectShell(55)
    expect(appearance.readCard()).toMatchObject({ opacity: 63, controlOpacity: 55 })
    pick('浅色')
    expect(screen.getByRole('img').querySelector(stripeSelector)).toBeNull()
  })

  it('留存自定义色、提取色或回退预置色时，预览与单选标记一致', () => {
    saveCustomAccentColor('#227755')
    saveAccentSource('adaptive')
    const page = render(<AppearanceSettings scope="appearance" />)
    expect(screen.getByRole('img')).toHaveTextContent('海洋蓝')
    expect(screen.getByRole('radio', { name: '海洋蓝' })).toBeChecked()
    page.unmount()
    saveAdaptiveAccent({
      accent: '#aa2288', onAccent: '#ffffff', background: '#101820', surface: '#18222c',
      surfaceOpacity: 86, source: 'image', extractedAt: 1700000000000,
    })
    render(<AppearanceSettings />)
    const preview = screen.getByRole('img', { name: /当前显示/ })
    expect(preview).toHaveTextContent('自适应背景色')
    expect(screen.getByRole('radio', { name: '海洋蓝' })).not.toBeChecked()
    pick('预置色板')
    expect(preview).toHaveTextContent('海洋蓝')
    expect(screen.getByRole('radio', { name: '海洋蓝' })).toBeChecked()
    pick('自定义颜色')
    expect(preview).toHaveTextContent('自定义颜色')
    expect(root.style.getPropertyValue('--blue')).toBe('#227755')
  })

  it('背景页只读一次背景，卡片与文字使用已生效的根变量，失败不假装已更改', async () => {
    saveThemeMode('dark')
    const load = vi.fn().mockResolvedValue(new Blob(['test'], { type: 'video/mp4' }))
    render(<AppearanceSettings scope="background" loadBackground={load} />)
    await screen.findByText('已选背景，重选将替换')
    const preview = screen.getByRole('img', { name: /当前显示：深色/ })
    expect(preview.querySelector(glowSelector)).toBeNull()
    slide(/卡片不透明度/, 61)
    expect(preview.querySelector(stripeSelector)).toBeNull()
    slide(/卡片背景模糊/, 12)
    fireEvent.change(screen.getByLabelText('卡片背景色'), { target: { value: '#183254' } })
    fireEvent.change(screen.getByLabelText('文字颜色'), { target: { value: '#fcfbd5' } })
    expect(root.style.getPropertyValue('--card-blur')).toBe('12px')
    expect(root.style.getPropertyValue('--card-color')).toBe('#183254')
    expect(root.style.getPropertyValue('--card-ink')).toBe('#fcfbd5')
    expect(preview.querySelector('video, img, canvas, [style]')).toBeNull()
    vi.spyOn(appearance, 'saveCard').mockImplementationOnce(() => { throw new Error('写入失败') })
    slide(/卡片不透明度/, 47)
    expect(screen.getByRole('alert')).toHaveTextContent('无法保存外观')
    expect(root.style.getPropertyValue('--card-opacity')).toBe('61%')
    expect(load).toHaveBeenCalledOnce()
    expect(bridge.applyHarnessTheme).not.toHaveBeenCalled()
  })

  it('对话页预览各栏和按钮的当前值，只在点同步时发送一次同色载荷，不带文件引用', async () => {
    const background = { uri: 'content://test/preview', mime: 'video/mp4', kind: 'video' as const }
    bridge.harnessThemeState.mockResolvedValue({ syncBackground: true, syncedAt: 0, background })
    saveThemeMode('dark')
    saveCustomTextColor('#112233')
    saveCustomAccentColor('#eebbaa')
    const colors = deriveSurface('#eebbaa', 'dark')
    const load = vi.fn().mockResolvedValue(null)
    render(<AppearanceSettings scope="dsh" loadBackground={load} />)
    await screen.findByText('已选：video/mp4')
    const preview = screen.getByRole('img', { name: 'DSH 主题' })
    expect(preview.querySelector(glowSelector)).toBeNull()
    expect(screen.queryByRole('img', { name: /当前显示/ })).toBeNull()
    slide(/侧边栏不透明度/, 20)
    slide(/主界面不透明度/, 50)
    slide(/右侧面板不透明度/, 72)
    slide(/按钮与输入框不透明度/, 60)
    expect(preview).toHaveStyle({ color: '#f9fafb', backgroundColor: colors.background })
    expect(within(preview).getByText('20%')).toHaveStyle({ backgroundColor: withAlpha(colors.surface, 0.2) })
    const main = within(preview).getByText('50%')
    expect(main).toHaveStyle({ backgroundColor: withAlpha(colors.surface, 0.31) })
    expect(main.querySelector('svg')).toHaveStyle({ backgroundColor: withAlpha('#eebbaa', 0.6) })
    expect(within(preview).getByText('72%')).toHaveStyle({ backgroundColor: withAlpha(colors.surface, 0.72) })
    expect(preview.outerHTML).not.toMatch(/content:|__shell|blob:|<video|<img/)
    expect(load).not.toHaveBeenCalled()
    expect(readAccentSync()).toBeNull()
    expect(bridge.setHarnessSyncBackground).not.toHaveBeenCalled()
    expect(bridge.applyHarnessTheme).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '同步当前主题到对话页' }))
    await waitFor(() => expect(bridge.applyHarnessTheme).toHaveBeenCalledOnce())
    expect(bridge.applyHarnessTheme).toHaveBeenCalledWith({
      mode: 'dark', accent: '#eebbaa', ...colors, syncBackground: true,
      sidebarOpacity: 20, surfaceOpacity: 50, rightPanelOpacity: 72, controlOpacity: 60,
      borderEffect: 'breathe', borderGlowIntensity: 75, borderSpeed: 'normal',
    })
  })

  it('背景页可手动调节柔光呼吸、渐隐流光、亚克力四芒星与节奏，并实时刷新预览和同步开关', () => {
    render(<AppearanceSettings scope="background" loadBackground={vi.fn().mockResolvedValue(null)} />)
    const preview = screen.getByRole('img', { name: /当前显示/ })
    expect(root.dataset.cardBorder).toBe('breathe')
    expect(root.dataset.cardSparkles).toBe('true')
    expect(preview.querySelector('.appearance-preview-breathe')).toBeInTheDocument()
    expect(preview.querySelector('.card-corner-sparkles')).toBeInTheDocument()

    pick('渐隐流光')
    expect(root.dataset.cardBorder).toBe('silk')
    expect(preview.querySelector(glowSelector)).toBeInTheDocument()

    slide(/边框光效强度/, 95)
    expect(root.style.getPropertyValue('--card-border-intensity')).toBe('0.95')

    pick('轻快灵动')
    expect(root.style.getPropertyValue('--card-silk-dur')).toBe('3.6s')

    pick('清晰 2px')
    expect(root.style.getPropertyValue('--card-border-width')).toBe('2px')

    fireEvent.click(screen.getByRole('switch', { name: /亚克力四芒星点缀/ }))
    expect(root.dataset.cardSparkles).toBe('false')
    expect(preview.querySelector('.card-corner-sparkles')).toBeNull()

    fireEvent.click(screen.getByRole('switch', { name: /扩展至常规卡片/ }))
    expect(root.dataset.cardBorderScope).toBe('all')

    pick('静谧微霜')
    expect(root.dataset.cardBorder).toBe('frost')
    expect(preview.querySelector(glowSelector)).toBeNull()
    expect(screen.getByRole('slider', { name: /边框光效强度/ })).toBeDisabled()
  })

  it('对话页同步可单独关闭「同时同步边框光效」，关闭后以 frost 同步', async () => {
    bridge.harnessThemeState.mockResolvedValue({ syncBackground: false, syncedAt: 0, background: null })
    render(<AppearanceSettings scope="dsh" loadBackground={vi.fn().mockResolvedValue(null)} />)
    fireEvent.click(screen.getByRole('switch', { name: /同时同步边框光效/ }))
    fireEvent.click(screen.getByRole('button', { name: '同步当前主题到对话页' }))
    await waitFor(() => expect(bridge.applyHarnessTheme).toHaveBeenCalledOnce())
    expect(bridge.applyHarnessTheme).toHaveBeenCalledWith(expect.objectContaining({
      borderEffect: 'frost',
      borderGlowIntensity: 75,
      borderSpeed: 'normal',
    }))
  })

  it('明暗与面板不一致时由面板亮度仲裁，无媒体时右栏使用底色', () => {
    const theme = {
      mode: 'light' as const, accent: '#315fcf', background: '#ededed', surface: '#757575', syncBackground: false,
      surfaceOpacity: 50, sidebarOpacity: 100, rightPanelOpacity: 40, controlOpacity: 100,
    }
    const page = render(<HarnessThemePreview theme={theme} />)
    const preview = screen.getByRole('img')
    expect(preview).toHaveStyle({ color: '#f9fafb' })
    expect(within(preview).getByText('40%')).toHaveStyle({ backgroundColor: theme.background })
    expect(within(preview).getByText('50%')).toHaveStyle({ backgroundColor: withAlpha(theme.surface, 0.46) })
    page.rerender(<HarnessThemePreview theme={{ ...theme, mode: 'dark', surface: '#767676' }} />)
    expect(preview).toHaveStyle({ color: '#0f1115' })
    expect(bridge.setAppTheme).not.toHaveBeenCalled()
    expect(bridge.harnessThemeState).not.toHaveBeenCalled()
  })
})
