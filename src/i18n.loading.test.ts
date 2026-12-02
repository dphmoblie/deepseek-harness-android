import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const japanese = { '设置': '設定' }
const english = { '设置': 'Settings', '保存': 'Save' }

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  window.localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.doUnmock('./locales/en')
  vi.doUnmock('./locales/ja')
})

it('先显示已到达的日语文案，晚到的英语回退会刷新同一语言下的缺键', async () => {
  const englishChunk = deferred<{ english: typeof english }>()
  vi.doMock('./locales/en', () => englishChunk.promise)
  vi.doMock('./locales/ja', () => ({ japanese }))
  const { LANGUAGE_STORAGE_KEY, t, useLanguage } = await import('./i18n')
  window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'ja')
  const view = renderHook(() => [useLanguage(), t('设置'), t('保存')])

  try {
    await act(async () => {
      await import('./locales/ja')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(view.result.current).toEqual(['ja', '設定', '保存'])
  } finally {
    await act(async () => {
      englishChunk.resolve({ english })
      await vi.dynamicImportSettled()
    })
  }
  expect(view.result.current).toEqual(['ja', '設定', 'Save'])
})

it('保存的目标词典一直未返回时，启动在三秒后能显示已加载的回退文案', async () => {
  const japaneseChunk = deferred<{ japanese: typeof japanese }>()
  vi.doMock('./locales/ja', () => japaneseChunk.promise)
  vi.doMock('./locales/en', () => ({ english }))
  const { LANGUAGE_STORAGE_KEY, t, useLanguage } = await import('./i18n')
  window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'ja')
  const view = renderHook(() => [useLanguage(), t('设置')])

  try {
    await act(async () => {
      await import('./locales/en')
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(view.result.current).toEqual(['ja', 'Settings'])
  } finally {
    await act(async () => {
      japaneseChunk.resolve({ japanese })
      await vi.dynamicImportSettled()
    })
  }
})

it('日语词典读取失败后，重新选择日语会尝试加载恢复的资源', async () => {
  vi.doMock('./locales/ja', () => { throw new Error('模拟暂时无法读取词典模块') })
  vi.doMock('./locales/en', () => ({ english }))
  const { saveLanguage, t } = await import('./i18n')
  expect(await saveLanguage('ja')).toBe(true)
  await vi.dynamicImportSettled()
  expect(t('设置')).toBe('Settings')

  const recovered = vi.fn(() => ({ japanese }))
  vi.doMock('./locales/ja', recovered)
  expect(await saveLanguage('ja')).toBe(true)
  await vi.dynamicImportSettled()
  expect(recovered).toHaveBeenCalledOnce()
  expect(t('设置')).toBe('設定')
})
