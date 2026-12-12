import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveLanguage } from '../i18n'
import { createBrowserBridge } from '../platform/browser'
import { assertVirtualScreenSettingsUpdate, assertVirtualScreenStartRequest, validateVirtualScreenSettings, validateVirtualScreenState } from '../platform/validation'
import type { VirtualScreenSettings as VirtualScreenSettingsSnapshot, VirtualScreenState } from '../platform/types'
import { VirtualScreenSettings } from './VirtualScreenSettings'

/** 原生设置的默认形状：与 `VirtualScreenPreferences.read()` 的默认逐字一致。 */
function settings(overrides: Partial<VirtualScreenSettingsSnapshot> = {}): VirtualScreenSettingsSnapshot {
  return {
    previewMode: '60fps',
    autoFollow: 'off',
    orientation: 'auto',
    adaptive: false,
    widthPx: 0,
    heightPx: 0,
    densityDpi: 0,
    ...overrides,
  }
}

/**
 * 原生状态的默认形状。
 *
 * 刻意走真实的 `validateVirtualScreenState`：原生侧「取不到」写的是 JSON `null`、
 * 未采样写 0、displayId 未就绪写 -1，这里要验的正是界面把这些显示成「未知」而不是 0。
 */
function state(overrides: Record<string, unknown> = {}): VirtualScreenState {
  return validateVirtualScreenState({
    active: false,
    sessionId: null,
    displayId: -1,
    previewMode: '60fps',
    autoFollow: 'off',
    orientation: 'auto',
    adaptive: false,
    widthPx: 0,
    heightPx: 0,
    densityDpi: 0,
    targetPackage: null,
    frameFps: 0,
    displayRefreshRate: 0,
    targetFps: 0,
    frameAtElapsedMs: 0,
    frameAgeMs: 0,
    inputFrameDelayLastMs: 0,
    inputFrameDelayAverageMs: 0,
    inputFrameDelaySamples: 0,
    virtualForegroundPackage: null,
    virtualForegroundActivity: null,
    ...overrides,
  })
}

/** 只替换副屏那五条桥方法，其余用真实浏览器桥：类型由 RuntimeBridge 兜住，不做 cast。 */
function bridgeWith(overrides: {
  getVirtualScreenSettings?: () => Promise<VirtualScreenSettingsSnapshot>
  setVirtualScreenSettings?: (update: unknown) => Promise<void>
  startVirtualScreen?: (request: unknown) => Promise<void>
  stopVirtualScreen?: () => Promise<void>
  getVirtualScreenState?: () => Promise<VirtualScreenState>
  openVirtualScreen?: () => Promise<void>
}) {
  return { ...createBrowserBridge(), ...overrides }
}

/**
 * 读状态区某一行的读数：结构是 `<div><dt>标签</dt><dd>读数</dd></div>`。
 *
 * 按行取而不是全局查文本：读数与别的区域可能同名（`60 FPS` 也是取帧档位的选项、
 * 「目标应用」也是设置区的标题），全局查会撞上多个元素。
 */
function reading(label: string): string {
  const list = document.querySelector('.virtual-screen-readings')
  if (list === null) throw new Error('状态区还没渲染出来')
  const term = within(list as HTMLElement).getByText(label)
  return term.nextElementSibling?.textContent ?? ''
}

beforeEach(async () => {
  await saveLanguage('zh-CN')
  // 目标应用的记忆存在 localStorage：用例之间必须清掉，否则会互相回填。
  window.localStorage.clear()
})

it('控制卡排在副屏状态与设置之前', async () => {
  const bridge = bridgeWith({
    getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
    getVirtualScreenState: vi.fn().mockResolvedValue(state()),
  })
  render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
  const sections = await screen.findAllByRole('region')
  expect(within(sections[0]).getByRole('heading', { name: '控制' })).toBeVisible()
  expect(within(sections[0]).getByRole('button', { name: '启动副屏' })).toBeVisible()
})

describe('目标应用副屏设置页', () => {
  it('两条读取都在进行时显示加载中，不提前显示默认值', () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: () => new Promise<VirtualScreenSettingsSnapshot>(() => {}),
      getVirtualScreenState: () => new Promise<VirtualScreenState>(() => {}),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    expect(screen.getByText('正在读取副屏设置…')).toBeInTheDocument()
    expect(screen.getByText('正在读取副屏状态…')).toBeInTheDocument()
    // 读之前设置区一格都不渲染：宁可空着，也不拿界面默认值冒充原生设置。
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('读取成功后按原生设置回显档位、方向、自适应开关与目标应用入口', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings({ previewMode: '165fps', orientation: 'landscape', autoFollow: 'pull_back', adaptive: true })),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const mode = await screen.findByRole('combobox', { name: '预览帧率' })
    expect(mode).toHaveValue('165fps')
    expect(screen.getByRole('radio', { name: '横屏' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '移回副屏' })).toBeChecked()
    expect(screen.getByRole('switch', { name: '自适应（按屏幕与方向计算）' })).toBeChecked()
    expect(screen.getByRole('button', { name: '从已安装应用选择' })).toBeEnabled()
    // 还没选目标应用：启动与重启都不可点，停止不受影响（副屏可能在别处已经跑起来了）。
    expect(screen.getByRole('button', { name: '启动副屏' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '重启副屏' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '停止副屏' })).toBeEnabled()
  })

  it('选中项由 React 写显式类名：不依赖 :has()，旧 WebView 上高亮也不会丢', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings({ orientation: 'landscape', autoFollow: 'pull_back' })),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const landscape = await screen.findByRole('radio', { name: '横屏' })
    const pullBack = screen.getByRole('radio', { name: '移回副屏' })
    const labelClass = (radio: HTMLElement): string => radio.closest('label')?.className ?? ''
    expect(labelClass(landscape)).toContain('is-selected')
    expect(labelClass(pullBack)).toContain('is-selected')

    fireEvent.click(screen.getByRole('radio', { name: '竖屏' }))
    fireEvent.click(screen.getByRole('radio', { name: '关闭' }))
    expect(labelClass(screen.getByRole('radio', { name: '竖屏' }))).toContain('is-selected')
    expect(labelClass(screen.getByRole('radio', { name: '关闭' }))).toContain('is-selected')
    expect(labelClass(landscape)).not.toContain('is-selected')
    expect(labelClass(pullBack)).not.toContain('is-selected')
  })

  it('桥不可用时如实说读不到设置与状态，不假装成默认值或未运行', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockRejectedValue(new Error('副屏设置读取被拒绝')),
      getVirtualScreenState: vi.fn().mockRejectedValue(new Error('副屏状态读取被拒绝')),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    expect(await screen.findByText('无法读取副屏设置')).toBeInTheDocument()
    expect(screen.getByText('无法读取已保存的副屏设置：副屏设置读取被拒绝')).toBeInTheDocument()
    expect(screen.getByText('无法读取副屏状态')).toBeInTheDocument()
    // 「读不到」与「没在运行」是两回事，文案必须说清。
    expect(screen.getByText('暂时无法确认副屏是否正在运行：副屏状态读取被拒绝')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByText('未运行')).toBeNull()
  })

  it('保存失败时报出原生给的原因，且不误报已保存', async () => {
    const save = vi.fn().mockRejectedValue(new Error('副屏取帧档位格式无效'))
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      setVirtualScreenSettings: save,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const mode = await screen.findByRole('combobox', { name: '预览帧率' })
    fireEvent.change(mode, { target: { value: '30fps' } })
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    // 只发改过的那一项：没动过的字段重发等于用界面值覆盖别处刚改的设置。
    await waitFor(() => expect(save).toHaveBeenCalledWith({ previewMode: '30fps' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('副屏取帧档位格式无效')
    expect(screen.queryByText('副屏设置已保存')).toBeNull()
  })

  it('没有改动时不发桥，只提示没有需要保存的改动', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      setVirtualScreenSettings: save,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: '保存设置' }))
    expect(await screen.findByText('没有需要保存的改动')).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
  })

  it('副屏已在运行时把读数逐项显示出来', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state({
        active: true,
        sessionId: 'virtual-7',
        displayId: 42,
        widthPx: 726,
        heightPx: 1600,
        densityDpi: 320,
        targetPackage: 'com.example.target',
        frameFps: 60,
        displayRefreshRate: 60,
        targetFps: 60,
        frameAtElapsedMs: 5000,
        frameAgeMs: 40,
        inputFrameDelayLastMs: 120,
        inputFrameDelayAverageMs: 110,
        inputFrameDelaySamples: 3,
        virtualForegroundPackage: 'com.example.target',
        virtualForegroundActivity: 'com.example.target/.MainActivity',
      })),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    expect(await screen.findByText('运行中')).toBeInTheDocument()
    expect(reading('会话 ID')).toBe('virtual-7')
    expect(reading('显示屏 ID')).toBe('42')
    expect(reading('目标应用')).toBe('com.example.target')
    expect(reading('当前分辨率与 DPI')).toBe('726×1600 @ 320 DPI')
    expect(reading('采集帧率')).toBe('60 FPS')
    expect(reading('虚拟屏实际刷新率')).toBe('60 Hz')
    expect(reading('目标帧率')).toBe('60 FPS')
    expect(reading('最近帧延迟')).toBe('40 毫秒')
    expect(reading('输入后首帧间隔估计')).toBe('120 毫秒（最近 3 次平均 110 毫秒）')
    expect(reading('副屏当前前台应用')).toBe('com.example.target')
    expect(reading('副屏当前前台 Activity')).toBe('com.example.target/.MainActivity')
    // 运行中的目标应用会预填到目标选择里，用户不用再选一遍；运行中不能重复启动。
    expect(screen.getByText('将在副屏中运行 com.example.target。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '启动副屏' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '重启副屏' })).toBeEnabled()
    expect(screen.getByText('副屏正在运行；如需应用新的目标或设置，请先停止或重启副屏。')).toBeInTheDocument()
  })

  it('静止画面没有近期新帧时仍按采集时刻显示年龄', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state({
        active: true,
        frameFps: 0,
        frameAtElapsedMs: 8_000,
        frameAgeMs: 2_500,
      })),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    expect(await screen.findByText('运行中')).toBeInTheDocument()
    expect(reading('采集帧率')).toBe('未知')
    expect(reading('最近帧延迟')).toBe('2500 毫秒')
  })

  it('本次会话从未采到帧时最近帧延迟显示未知', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state({ active: true, frameFps: 0, frameAtElapsedMs: 0, frameAgeMs: 0 })),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    expect(await screen.findByText('运行中')).toBeInTheDocument()
    expect(reading('最近帧延迟')).toBe('未知')
  })

  it('取不到的读数显示未知，不补 0 也不留空白', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state({ active: true })),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    await screen.findByText('运行中')
    // 会话 id、displayId、目标应用、实际规格、帧率、刷新率、前台应用与 Activity 全是「取不到」。
    const unknownRows = ['会话 ID', '显示屏 ID', '目标应用', '当前分辨率与 DPI', '采集帧率', '虚拟屏实际刷新率', '副屏当前前台应用', '副屏当前前台 Activity']
    for (const label of unknownRows) {
      expect(reading(label), label).toBe('未知')
    }
    expect(screen.getAllByText('未知').length).toBeGreaterThanOrEqual(8)
    expect(screen.queryByText('0 FPS')).toBeNull()
    expect(screen.queryByText('0 Hz')).toBeNull()
    expect(screen.queryByText('-1')).toBeNull()
  })

  it('启动副屏按契约发参数：规格齐全时三项一起给', async () => {
    const start = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings({ orientation: 'landscape', widthPx: 720, heightPx: 1600, densityDpi: 320 })),
      getVirtualScreenState: vi.fn().mockResolvedValue(state({ targetPackage: 'com.example.target' })),
      startVirtualScreen: start,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: '启动副屏' }))
    await waitFor(() => expect(start).toHaveBeenCalledWith({
      packageName: 'com.example.target',
      adaptive: false,
      orientation: 'landscape',
      widthPx: 720,
      heightPx: 1600,
      densityDpi: 320,
      previewMode: '60fps',
      autoFollow: 'off',
    }))
    expect(await screen.findByText('已请求启动副屏；画面与帧率以状态区读数为准')).toBeInTheDocument()
  })

  it('重进页面时回填上次选过的目标应用，不必重新挑一次', async () => {
    window.localStorage.setItem('dsh-virtual-screen-target-v1', 'com.example.last')
    const start = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      // 会话已经结束：原生状态里没有目标应用，界面只能靠自己记住的那一份。
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      startVirtualScreen: start,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: '启动副屏' }))
    await waitFor(() => expect(start).toHaveBeenCalledWith({
      packageName: 'com.example.last',
      adaptive: false,
      orientation: 'auto',
      previewMode: '60fps',
      autoFollow: 'off',
    }))
  })

  it('启动副屏在规格不全时不发那三项，避免只改到一半的尺寸', async () => {
    const start = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state({ targetPackage: 'com.example.target' })),
      startVirtualScreen: start,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: '启动副屏' }))
    await waitFor(() => expect(start).toHaveBeenCalledWith({
      packageName: 'com.example.target',
      adaptive: false,
      orientation: 'auto',
      previewMode: '60fps',
      autoFollow: 'off',
    }))
  })

  it('手填规格越界就地夹取：超过上限时立刻夹，低于下限时按失焦收敛', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const width = await screen.findByRole('spinbutton', { name: '副屏宽度' })
    fireEvent.change(width, { target: { value: '99999' } })
    expect(width).toHaveValue(4096)
    expect(screen.getByText('宽超出允许范围，已自动调整为 4096。')).toBeInTheDocument()
    // 低于下限不立刻夹：否则打到「3」就被改成 200，数字根本没法打完。
    fireEvent.change(width, { target: { value: '10' } })
    expect(width).toHaveValue(10)
    fireEvent.blur(width)
    expect(width).toHaveValue(200)
    expect(screen.getByText('宽超出允许范围，已自动调整为 200。')).toBeInTheDocument()
  })

  it('规格只填一两项时保存不发尺寸，并在旁边说明为什么不生效', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      setVirtualScreenSettings: save,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const width = await screen.findByRole('spinbutton', { name: '副屏宽度' })
    fireEvent.change(width, { target: { value: '3000' } })
    fireEvent.blur(width)
    // 只填了宽这一项：这时才该说明「三项要一起填」。
    expect(screen.getByText('请完整填写宽度、高度和 DPI；只填写其中一两项时，本次尺寸修改不会保存。')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('combobox', { name: '预览帧率' }), { target: { value: '144fps' } })
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ previewMode: '144fps' }))
  })

  it('三格都清空后保存会照发 0，保留「清掉自定义尺寸」这条路', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings({ widthPx: 720, heightPx: 1600, densityDpi: 320 })),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      setVirtualScreenSettings: save,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const width = await screen.findByRole('spinbutton', { name: '副屏宽度' })
    expect(width).toHaveValue(720)
    for (const label of ['副屏宽度', '副屏高度', '副屏 DPI']) {
      const input = screen.getByRole('spinbutton', { name: label })
      fireEvent.change(input, { target: { value: '' } })
      fireEvent.blur(input)
      expect((input as HTMLInputElement).value).toBe('')
    }
    expect(await screen.findByText('保存后将清除自定义尺寸，下次启动时使用对应屏幕方向的预设尺寸。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ widthPx: 0, heightPx: 0, densityDpi: 0 }))
  })

  it('悬浮窗宽度按契约显示：自定义时是像素数，只给宽度一个维度', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings({ overlayWidthPx: 820 })),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const width = await screen.findByRole('spinbutton', { name: '悬浮窗宽度' })
    expect(width).toHaveValue(820)
    expect(screen.getByText('820 像素')).toBeInTheDocument()
    // 0 不在这里：当前值是 820，就该显示 820，不能同时说「跟随屏幕」。
    expect(screen.queryByText('跟随屏幕')).toBeNull()
    expect(screen.getByRole('button', { name: '恢复跟随屏幕' })).toBeEnabled()
    // 高度由画面比例等比算出，界面不给第二个输入框。
    expect(screen.queryByRole('spinbutton', { name: '悬浮窗高度' })).toBeNull()
  })

  it('旧壳不发 overlayWidthPx 时当作 0：显示「跟随屏幕」，也不算未保存的改动', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      setVirtualScreenSettings: save,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    expect(await screen.findByText('跟随屏幕')).toBeInTheDocument()
    // 数字输入框清空后 value 是空串，jest-dom 对 type=number 统一按 null 断言。
    expect(screen.getByRole('spinbutton', { name: '悬浮窗宽度' })).toHaveValue(null)
    expect(screen.getByRole('button', { name: '恢复跟随屏幕' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    expect(await screen.findByText('没有需要保存的改动')).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
  })

  it('离开页面时自动保存还没落盘的副屏设置', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      setVirtualScreenSettings: save,
    })
    const view = render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('switch', { name: '自适应（按屏幕与方向计算）' }))
    view.unmount()
    await waitFor(() => expect(save).toHaveBeenCalledWith({ adaptive: true }))
  })

  it('改悬浮窗宽度后保存只发 overlayWidthPx，不把别的字段一起带上', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings({ widthPx: 720, heightPx: 1600, densityDpi: 320 })),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      setVirtualScreenSettings: save,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const width = await screen.findByRole('spinbutton', { name: '悬浮窗宽度' })
    fireEvent.change(width, { target: { value: '820' } })
    fireEvent.blur(width)
    expect(await screen.findByText('820 像素')).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: '副屏宽度' })).toHaveValue(720)
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ overlayWidthPx: 820 }))
    expect(save).toHaveBeenCalledOnce()
    expect(await screen.findByText('副屏设置已保存')).toBeInTheDocument()
  })

  it('「恢复跟随屏幕」把宽度写回 0，保存时照发 0', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings({ overlayWidthPx: 820 })),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      setVirtualScreenSettings: save,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const reset = await screen.findByRole('button', { name: '恢复跟随屏幕' })
    fireEvent.click(reset)
    expect(await screen.findByText('跟随屏幕')).toBeInTheDocument()
    // 输入框也要一起清空：否则「当前值说跟随屏幕、框里还留着 820」自相矛盾。
    expect(screen.getByRole('spinbutton', { name: '悬浮窗宽度' })).toHaveValue(null)
    expect(reset).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ overlayWidthPx: 0 }))
  })

  it('悬浮窗宽度越界就地夹取，负数回到「跟随屏幕」', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const width = await screen.findByRole('spinbutton', { name: '悬浮窗宽度' })
    fireEvent.change(width, { target: { value: '99999' } })
    expect(width).toHaveValue(4096)
    expect(screen.getByText('悬浮窗宽度超出允许范围，已自动调整为 4096。')).toBeInTheDocument()
    // 低于下限不立刻夹：否则 1200 打到「1」就被改成 120，数字根本没法打完。
    fireEvent.change(width, { target: { value: '10' } })
    expect(width).toHaveValue(10)
    fireEvent.blur(width)
    expect(width).toHaveValue(120)
    expect(screen.getByText('悬浮窗宽度超出允许范围，已自动调整为 120。')).toBeInTheDocument()
    // 负数按原生口径收敛成 0（清掉自定义宽度），不是夹到下限 120。
    fireEvent.change(width, { target: { value: '-20' } })
    fireEvent.blur(width)
    expect((width as HTMLInputElement).value).toBe('')
    expect(screen.getByText('悬浮窗宽度须大于 0，已恢复为跟随屏幕大小。')).toBeInTheDocument()
    expect(screen.getByText('跟随屏幕')).toBeInTheDocument()
  })

  it('设置读不到时也能停止副屏', async () => {
    const stop = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockRejectedValue(new Error('副屏设置读取被拒绝')),
      getVirtualScreenState: vi.fn().mockResolvedValue(state({ active: true, sessionId: 'virtual-9' })),
      stopVirtualScreen: stop,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    const button = await screen.findByRole('button', { name: '停止副屏' })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(stop).toHaveBeenCalledOnce())
    expect(await screen.findByText('副屏已停止')).toBeInTheDocument()
    expect(reading('运行状态')).toBe('未运行')
    expect(screen.queryByText('virtual-9')).toBeNull()
  })

  it('停止成功即清除旧会话，迟到的刷新不能恢复运行状态或旧读数', async () => {
    let finish!: (value: VirtualScreenState) => void
    const pending = new Promise<VirtualScreenState>(resolve => { finish = resolve })
    const running = state({ active: true, sessionId: 'virtual-8', targetPackage: 'com.example.target', frameFps: 42 })
    const getState = vi.fn().mockResolvedValueOnce(running).mockReturnValueOnce(pending)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: getState,
      stopVirtualScreen: vi.fn().mockResolvedValue(undefined),
    })
    render(<VirtualScreenSettings bridge={bridge} />)
    await screen.findByText('virtual-8')
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    fireEvent.click(screen.getByRole('button', { name: '停止副屏' }))
    await screen.findByText('副屏已停止')
    expect(reading('运行状态')).toBe('未运行')
    expect(screen.getByRole('button', { name: '启动副屏' })).toBeEnabled()
    await act(async () => { finish(running); await pending })
    expect(reading('运行状态')).toBe('未运行')
    expect(screen.queryByText('virtual-8')).toBeNull()
    expect(screen.queryByText('42 FPS')).toBeNull()
    expect(screen.queryByText(/副屏正在运行；/)).toBeNull()
    expect(getState).toHaveBeenCalledTimes(2)
  })

  it('重启先等旧显示释放再启动，两步都真的发出去', async () => {
    let release!: () => void
    const stopping = new Promise<void>((resolve) => { release = resolve })
    const stop = vi.fn(() => stopping)
    const start = vi.fn().mockResolvedValue(undefined)
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state({ targetPackage: 'com.example.target' })),
      stopVirtualScreen: stop,
      startVirtualScreen: start,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: '重启副屏' }))
    await waitFor(() => expect(stop).toHaveBeenCalledOnce())
    expect(start).not.toHaveBeenCalled()
    release()
    await waitFor(() => expect(start).toHaveBeenCalledOnce())
    expect(await screen.findByText('已请求重启副屏；画面与帧率以状态区读数为准')).toBeInTheDocument()
  })

  it('重启释放旧会话后立即显示未运行，启动失败时保留错误并按新查询恢复真实状态', async () => {
    let rejectStart!: (error: Error) => void
    const starting = new Promise<void>((_, reject) => { rejectStart = reject })
    const getState = vi.fn()
      .mockResolvedValueOnce(state({ active: true, sessionId: 'virtual-old', targetPackage: 'com.example.target' }))
      .mockResolvedValueOnce(state({ active: true, sessionId: 'virtual-new', targetPackage: 'com.example.target' }))
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: getState,
      stopVirtualScreen: vi.fn().mockResolvedValue(undefined),
      startVirtualScreen: () => starting,
    })
    render(<VirtualScreenSettings bridge={bridge} />)
    await screen.findByText('virtual-old')
    fireEvent.click(screen.getByRole('button', { name: '重启副屏' }))
    await screen.findByText('未运行')
    expect(screen.queryByText('virtual-old')).toBeNull()
    expect(getState).toHaveBeenCalledTimes(1)
    rejectStart(new Error('新会话启动失败'))
    await screen.findByText('virtual-new')
    expect(screen.getByRole('alert')).toHaveTextContent('新会话启动失败')
    expect(reading('运行状态')).toBe('运行中')
    expect(screen.getByRole('button', { name: '启动副屏' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '重启副屏' })).toBeEnabled()
    expect(getState).toHaveBeenCalledTimes(2)
  })

  it('重启与后续查询都失败时分开报错，重试只查询状态，不重复启动', async () => {
    const start = vi.fn().mockRejectedValue(new Error('新副屏启动被拒绝'))
    const getState = vi.fn()
      .mockResolvedValueOnce(state({ active: true, sessionId: 'virtual-old', targetPackage: 'com.example.target' }))
      .mockRejectedValueOnce(new Error('状态查询超时'))
      .mockResolvedValueOnce(state())
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: getState,
      stopVirtualScreen: vi.fn().mockResolvedValue(undefined),
      startVirtualScreen: start,
    })
    render(<VirtualScreenSettings bridge={bridge} />)
    await screen.findByText('virtual-old')
    fireEvent.click(screen.getByRole('button', { name: '重启副屏' }))
    await screen.findByText(/暂时无法确认副屏是否正在运行：状态查询超时/)
    expect(screen.getByText('新副屏启动被拒绝')).toBeInTheDocument()
    expect(screen.queryByText('virtual-old')).toBeNull()
    expect(screen.queryByText('未运行')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await screen.findByText('未运行')
    expect(screen.getByRole('alert')).toHaveTextContent('新副屏启动被拒绝')
    expect(start).toHaveBeenCalledOnce()
    expect(getState).toHaveBeenCalledTimes(3)
  })

  it('重启等待原生停止完成，停止失败时不启动新副屏', async () => {
    let rejectStop!: (error: Error) => void
    const stopping = new Promise<void>((_, reject) => { rejectStop = reject })
    const stop = vi.fn(() => stopping)
    const start = vi.fn().mockResolvedValue(undefined)
    const getState = vi.fn()
      .mockResolvedValueOnce(state({ active: true, targetPackage: 'com.example.target' }))
      .mockResolvedValueOnce(state())
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: getState,
      stopVirtualScreen: stop,
      startVirtualScreen: start,
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: '重启副屏' }))
    await waitFor(() => expect(stop).toHaveBeenCalledOnce())
    expect(start).not.toHaveBeenCalled()
    rejectStop(new Error('旧副屏尚未释放'))
    expect(await screen.findByRole('alert')).toHaveTextContent('旧副屏尚未释放')
    expect(await screen.findByText('未运行')).toBeInTheDocument()
    expect(getState).toHaveBeenCalledTimes(2)
    expect(start).not.toHaveBeenCalled()
  })

  it('打开系统副屏页面失败时如实报错，不假装打开了', async () => {
    const bridge = bridgeWith({
      getVirtualScreenSettings: vi.fn().mockResolvedValue(settings()),
      getVirtualScreenState: vi.fn().mockResolvedValue(state()),
      openVirtualScreen: vi.fn().mockRejectedValue(new Error('目标应用副屏需要 Android 10 以上设备与 Shizuku')),
    })
    render(<VirtualScreenSettings bridge={bridge} onBack={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: '打开副屏预览' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('无法打开副屏预览，请在 Android 10 或更高版本的设备上使用本应用')
  })
})

describe('副屏桥的入参校验', () => {
  it('非法档位与枚举在发桥之前就被拦掉', () => {
    expect(() => assertVirtualScreenSettingsUpdate({ previewMode: '300fps' })).toThrow('副屏取帧档位格式无效')
    expect(() => assertVirtualScreenSettingsUpdate({ autoFollow: 'follow' })).toThrow('副屏自动跟随策略格式无效')
    expect(() => assertVirtualScreenSettingsUpdate({ orientation: 'sideways' })).toThrow('副屏方向格式无效')
    expect(() => assertVirtualScreenSettingsUpdate({ adaptive: 'yes' })).toThrow('副屏自适应开关格式无效')
    expect(() => assertVirtualScreenSettingsUpdate({ widthPx: '800' })).toThrow('副屏宽高格式无效')
    expect(() => assertVirtualScreenSettingsUpdate({ densityDpi: Number.NaN })).toThrow('副屏像素密度格式无效')
    expect(() => assertVirtualScreenStartRequest({ packageName: '' })).toThrow('目标应用包名格式无效')
    expect(() => assertVirtualScreenStartRequest({ packageName: '没有点的包名' })).toThrow('目标应用包名格式无效')
    expect(() => assertVirtualScreenStartRequest({ packageName: 'com.example.target', previewMode: '300fps' })).toThrow('副屏取帧档位格式无效')
    expect(() => assertVirtualScreenStartRequest({ packageName: 'com.example.target', autoFollow: 'follow' })).toThrow('副屏自动跟随策略格式无效')
  })

  it('只处理出现过的字段：没传的不能凭空补上', () => {
    expect(assertVirtualScreenSettingsUpdate({ previewMode: '165fps' })).toEqual({ previewMode: '165fps' })
    expect(assertVirtualScreenSettingsUpdate({})).toEqual({})
    // 原生侧把 null 与缺省都当作「这一项不改」：前端要原样放过，不能拦也不能补默认值。
    expect(assertVirtualScreenSettingsUpdate({ previewMode: null, widthPx: null })).toEqual({})
    expect(assertVirtualScreenStartRequest({ packageName: 'com.example.target' })).toEqual({ packageName: 'com.example.target' })
    expect(assertVirtualScreenStartRequest({ packageName: 'com.example.target', orientation: null })).toEqual({ packageName: 'com.example.target' })
  })

  it('宽高与 DPI 越界就地夹取，0 与负数表示清掉自定义尺寸而不是夹到下限', () => {
    expect(assertVirtualScreenSettingsUpdate({ widthPx: 100 })).toEqual({ widthPx: 200 })
    expect(assertVirtualScreenSettingsUpdate({ heightPx: 99999 })).toEqual({ heightPx: 4096 })
    expect(assertVirtualScreenSettingsUpdate({ densityDpi: 700 })).toEqual({ densityDpi: 640 })
    // 0 在原生侧是「没有自定义过」：夹成 200 会让用户再也回不到自适应或方向预设。
    expect(assertVirtualScreenSettingsUpdate({ widthPx: 0, heightPx: 0, densityDpi: 0 }))
      .toEqual({ widthPx: 0, heightPx: 0, densityDpi: 0 })
    expect(assertVirtualScreenSettingsUpdate({ densityDpi: -1 })).toEqual({ densityDpi: 0 })
    // 启动请求与保存设置共用同一套规则。
    expect(assertVirtualScreenStartRequest({ packageName: 'com.example.target', widthPx: 100 }))
      .toEqual({ packageName: 'com.example.target', widthPx: 200 })
  })

  it('状态里的档位标签被归一化成裸档位，取不到的字段收敛成空串', () => {
    const parsed = validateVirtualScreenState({
      active: false, sessionId: null, displayId: -1, previewMode: 'realtime-60fps', autoFollow: 'off',
      orientation: 'auto', adaptive: false, widthPx: 0, heightPx: 0, densityDpi: 0, targetPackage: null,
      frameFps: 0, displayRefreshRate: 0, virtualForegroundPackage: null, virtualForegroundActivity: null,
      targetFps: 0, frameAtElapsedMs: 0, frameAgeMs: 0, inputFrameDelayLastMs: 0, inputFrameDelayAverageMs: 0, inputFrameDelaySamples: 0,
    })
    expect(parsed.previewMode).toBe('60fps')
    expect(parsed.sessionId).toBe('')
    expect(parsed.targetPackage).toBe('')
  })

  it('状态缺必填字段时抛错，而不是补成未运行', () => {
    // displayId、帧率、刷新率这些读数是「到底跑没跑」的判断依据：缺了就抛错。
    // 文案类字段取不到是原生侧的正常取值（写 null），收敛成空串，由界面显示成「未知」。
    expect(() => validateVirtualScreenState({ active: false })).toThrow('副屏显示标识格式无效')
    expect(() => validateVirtualScreenState({ ...state(), displayRefreshRate: undefined })).toThrow('副屏实际刷新率格式无效')
    // 设置七项一个都不能少：缺了就抛错，不补成「档位 60 FPS、方向自动」这种看着正常的默认值。
    expect(() => validateVirtualScreenSettings({})).toThrow('副屏取帧档位格式无效')
    expect(() => validateVirtualScreenSettings({ ...settings(), densityDpi: undefined })).toThrow('副屏像素密度格式无效')
  })
})
