import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AppearanceSettings } from './AppearanceSettings'
import * as appearance from '../appearance'
import { saveLanguage } from '../i18n'

const video = () => new Blob(['video-bytes'], { type: 'video/mp4' })
const picker = () => screen.getByLabelText<HTMLInputElement>(/背景图片或视频/u)
const select = (file: File) => fireEvent.change(picker(), { target: { files: [file] } })
const clear = () => screen.getByRole('button', { name: '清除背景' })
const resetCard = () => screen.getByRole('button', { name: '恢复卡片默认外观' })

// 只等本次动作触发的微任务和界面刷新，不用计时器猜测存储事务何时完成。
const step = (action: () => void) => act(() => Promise.resolve().then(action))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('应用背景与卡片', () => {
  beforeEach(async () => {
    await saveLanguage('zh-CN')
    window.localStorage.clear()
    vi.spyOn(appearance, 'saveBackground').mockResolvedValue(undefined)
    vi.spyOn(appearance, 'clearBackground').mockResolvedValue(undefined)
  })

  afterEach(() => { vi.restoreAllMocks() })

  it('已经存过背景时显示「已选择背景」而不是格式说明', async () => {
    render(<AppearanceSettings scope="background" loadBackground={() => Promise.resolve(video())} />)

    expect(await screen.findByText('已选背景，重选将替换')).toBeInTheDocument()
    expect(screen.queryByText('支持图片/视频，最大 50 MB')).toBeNull()
  })

  it('存储读取失败时保留已选标记，不把背景说成没选', async () => {
    window.localStorage.setItem('dsh-background-present-v1', '1')
    render(<AppearanceSettings scope="background" loadBackground={() => Promise.reject(new Error('解密失败'))} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('读取背景失败，请重试')
    expect(await screen.findByText('已选背景，重选将替换')).toBeInTheDocument()
    expect(clear()).toBeEnabled()
  })

  it('首个背景尚未保存时可清除，切页重进后仍按保存、清除依次落盘', async () => {
    const save = deferred<void>()
    const remove = deferred<void>()
    vi.mocked(appearance.saveBackground).mockReturnValueOnce(save.promise)
    vi.mocked(appearance.clearBackground).mockReturnValueOnce(remove.promise)
    const page = render(<AppearanceSettings scope="background" loadBackground={() => Promise.resolve(null)} />)
    const file = new File([video()], 'first.mp4')
    await step(() => select(file))
    expect(appearance.saveBackground).toHaveBeenCalledWith(file)
    page.unmount()
    render(<AppearanceSettings scope="background" loadBackground={() => Promise.resolve(null)} />)
    expect(screen.getByRole('status')).toHaveTextContent('正在保存背景…')
    expect(clear()).toBeEnabled()
    await step(() => fireEvent.click(clear()))
    expect(appearance.clearBackground).not.toHaveBeenCalled()

    await step(() => save.resolve())
    expect(appearance.clearBackground).toHaveBeenCalledOnce()
    expect(screen.getByRole('status')).toHaveTextContent('正在清除背景…')
    await step(() => remove.resolve())
    expect(screen.getByText('支持图片/视频，最大 50 MB')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('清除后立即重选，旧清除失败不阻塞保存，也不覆盖新状态', async () => {
    const remove = deferred<void>()
    vi.mocked(appearance.clearBackground).mockReturnValueOnce(remove.promise)
    render(<AppearanceSettings scope="background" loadBackground={() => Promise.resolve(video())} />)
    await screen.findByText('已选背景，重选将替换')
    await step(() => fireEvent.click(clear()))
    expect(appearance.clearBackground).toHaveBeenCalledOnce()
    expect(picker()).toBeEnabled()
    const file = new File([video()], 'new.mp4')
    await step(() => select(file))
    expect(appearance.saveBackground).not.toHaveBeenCalled()
    await step(() => remove.reject(new Error('旧操作失败')))
    expect(appearance.saveBackground).toHaveBeenCalledWith(file)
    expect(screen.getByText('已选背景，重选将替换')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('迟到的进页回读不能覆盖已经保存的背景', async () => {
    const initial = deferred<Blob | null>()
    render(<AppearanceSettings scope="background" loadBackground={() => initial.promise} />)
    await step(() => select(new File([video()], 'new.mp4')))
    await step(() => initial.resolve(null))
    expect(screen.getByText('已选背景，重选将替换')).toBeVisible()
  })

  it('迟到的进页回读不能复活已清除的背景', async () => {
    window.localStorage.setItem('dsh-background-present-v1', '1')
    const initial = deferred<Blob | null>()
    render(<AppearanceSettings scope="background" loadBackground={() => initial.promise} />)
    await step(() => fireEvent.click(clear()))
    await step(() => initial.resolve(video()))
    expect(screen.getByText('支持图片/视频，最大 50 MB')).toBeVisible()
  })

  it('连续选文件时串行保存，后一次失败保留前一次成功状态，可重选同一文件', async () => {
    const first = deferred<void>()
    vi.mocked(appearance.saveBackground).mockReturnValueOnce(first.promise).mockRejectedValueOnce(new Error('内部错误'))
    render(<AppearanceSettings scope="background" loadBackground={() => Promise.resolve(null)} />)
    const second = new File([video()], 'second.mp4')
    const reset = vi.spyOn(picker(), 'value', 'set')
    await step(() => select(new File([video()], 'first.mp4')))
    expect(picker()).toBeEnabled()
    await step(() => select(second))
    expect(reset).toHaveBeenCalledWith('')
    expect(appearance.saveBackground).toHaveBeenCalledOnce()
    await step(() => first.resolve())
    expect(appearance.saveBackground).toHaveBeenNthCalledWith(2, second)
    expect(screen.getByRole('alert')).toHaveTextContent('无法保存背景，请检查文件格式和存储空间')
    expect(screen.getByText('已选背景，重选将替换')).toBeVisible()
    fireEvent.click(resetCard())
    expect(screen.getByRole('alert')).toHaveTextContent('无法保存背景')
    await step(() => select(second))
    expect(appearance.saveBackground).toHaveBeenNthCalledWith(3, second)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('保存后排队清除失败，仍显示实际已保存的背景并可重试清除', async () => {
    const save = deferred<void>()
    vi.mocked(appearance.saveBackground).mockReturnValueOnce(save.promise)
    vi.mocked(appearance.clearBackground).mockRejectedValueOnce(new Error('内部错误'))
    render(<AppearanceSettings scope="background" loadBackground={() => Promise.resolve(null)} />)
    await step(() => select(new File([video()], 'first.mp4')))
    fireEvent.click(clear())
    await step(() => save.resolve())
    expect(screen.getByRole('alert')).toHaveTextContent('无法清除背景，请重试')
    expect(screen.getByText('已选背景，重选将替换')).toBeVisible()
    await step(() => fireEvent.click(clear()))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('支持图片/视频，最大 50 MB')).toBeVisible()
  })

  it('保存期间恢复卡片或取消另一次选文件，不会取消保存或追加清除', async () => {
    const save = deferred<void>()
    vi.mocked(appearance.saveBackground).mockReturnValueOnce(save.promise)
    appearance.saveCard({ ...appearance.DEFAULT_CARD, blur: 13 })
    render(<AppearanceSettings scope="background" loadBackground={() => Promise.resolve(null)} />)
    await step(() => select(new File([video()], 'first.mp4')))
    fireEvent.click(resetCard())
    fireEvent.change(picker(), { target: { files: [] } })
    expect(appearance.readCard()).toEqual(appearance.DEFAULT_CARD)
    expect(screen.getByRole('status')).toHaveTextContent('正在保存背景…')
    await step(() => save.resolve())
    expect(appearance.saveBackground).toHaveBeenCalledOnce()
    expect(appearance.clearBackground).not.toHaveBeenCalled()
    expect(screen.getByText('已选背景，重选将替换')).toBeVisible()
  })

  it('恢复卡片只重置卡片字段，清除背景不改卡片，两个按钮都不嵌在选择器标签里', async () => {
    const card = { ...appearance.DEFAULT_CARD, opacity: 62, blur: 12, color: '#115588', controlOpacity: 71 }
    appearance.saveCard(card)
    render(<AppearanceSettings scope="background" loadBackground={() => Promise.resolve(video())} />)
    await screen.findByText('已选背景，重选将替换')
    expect(resetCard().closest('label')).toBeNull()
    expect(clear().closest('label')).toBeNull()
    fireEvent.click(resetCard())
    expect(appearance.readCard()).toEqual({ ...appearance.DEFAULT_CARD, controlOpacity: 71 })
    expect(appearance.clearBackground).not.toHaveBeenCalled()
    expect(screen.getByText('已选背景，重选将替换')).toBeVisible()
    fireEvent.change(screen.getByRole('slider', { name: /卡片不透明度/u }), { target: { value: '55' } })
    await step(() => fireEvent.click(clear()))
    expect(appearance.readCard().opacity).toBe(55)
  })

  it('卡片恢复失败保持原值，后续背景操作不抹掉卡片错误', async () => {
    const card = { ...appearance.DEFAULT_CARD, opacity: 54 }
    appearance.saveCard(card)
    render(<AppearanceSettings scope="background" loadBackground={() => Promise.resolve(video())} />)
    await screen.findByText('已选背景，重选将替换')
    vi.spyOn(appearance, 'saveCard').mockImplementationOnce(() => { throw new Error('内部错误') })
    fireEvent.click(resetCard())
    expect(screen.getByRole('slider', { name: /卡片不透明度/u })).toHaveValue('54')
    expect(appearance.readCard()).toEqual(card)
    expect(appearance.clearBackground).not.toHaveBeenCalled()
    await step(() => fireEvent.click(clear()))
    expect(screen.getByRole('alert')).toHaveTextContent('无法保存外观，请检查本地存储空间')
    fireEvent.click(resetCard())
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
