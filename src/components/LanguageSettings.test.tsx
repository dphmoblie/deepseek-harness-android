import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { LANGUAGE_STORAGE_KEY } from '../i18n'
import { runtimeBridge } from '../platform/native'
import { LanguageSettings } from './LanguageSettings'

vi.mock('../platform/native', () => ({ runtimeBridge: { setAppLanguage: vi.fn() } }))

it('可以直接重试当前语言，等待时禁用按钮，恢复后显示译文', async () => {
  window.localStorage.setItem(LANGUAGE_STORAGE_KEY, 'ja')
  vi.doMock('../locales/ja', () => { throw new Error('暂时无法读取日语词典') })
  try {
    render(<LanguageSettings />)
    await act(async () => { await vi.dynamicImportSettled() })
    const retry = screen.getByRole('button', { name: 'Reload language pack' })
    expect(screen.getByRole('combobox')).toHaveValue('ja')

    let resolveDictionary!: (value: { japanese: Record<string, string> }) => void
    const retryRequest = new Promise<{ japanese: Record<string, string> }>(resolve => { resolveDictionary = resolve })
    vi.doMock('../locales/ja', () => retryRequest)
    fireEvent.click(retry)
    try {
      expect(screen.getByRole('button', { name: 'Loading language pack…' })).toBe(retry)
      expect(retry).toBeDisabled()
    } finally {
      await act(async () => {
        resolveDictionary({ japanese: { '界面语言': '表示言語' } })
        await vi.dynamicImportSettled()
      })
    }
    expect(screen.getByRole('heading', { name: '表示言語' })).toBeVisible()
    expect(retry).not.toBeInTheDocument()
    expect(runtimeBridge.setAppLanguage).not.toHaveBeenCalled()
  } finally {
    vi.doUnmock('../locales/ja')
    window.localStorage.removeItem(LANGUAGE_STORAGE_KEY)
  }
})
