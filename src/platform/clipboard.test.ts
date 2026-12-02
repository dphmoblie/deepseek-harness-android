import { expect, it, vi } from 'vitest'
import { copyPlainText } from './clipboard'

it('旧 WebView 仍可复制完整纯文本，并清理临时输入框、恢复原焦点', async () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand')
  const button = document.createElement('button')
  const payload = '<img>\n第二行'
  document.body.appendChild(button)
  button.focus()
  const execCommand = vi.fn(() => {
    const input = document.activeElement as HTMLTextAreaElement
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe(payload)
    return true
  })
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true })

  try {
    await copyPlainText(payload)
    expect(execCommand).toHaveBeenCalledOnce()
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(document.querySelector('textarea')).toBeNull()
    expect(document.activeElement).toBe(button)
  } finally {
    button.remove()
    if (originalClipboard === undefined) Reflect.deleteProperty(navigator, 'clipboard')
    else Object.defineProperty(navigator, 'clipboard', originalClipboard)
    if (originalExecCommand === undefined) Reflect.deleteProperty(document, 'execCommand')
    else Object.defineProperty(document, 'execCommand', originalExecCommand)
  }
})
