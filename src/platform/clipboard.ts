/** 仅在用户点击复制时调用。兼容路径用纯文本输入框，不解析内容，也不写入应用存储。 */
export async function copyPlainText(text: string): Promise<void> {
  const clipboard = navigator.clipboard
  if (typeof clipboard?.writeText === 'function') {
    try {
      await clipboard.writeText(text)
      return
    } catch {
      // 有些 WebView 暴露剪贴板接口，却拒绝写入，继续尝试旧接口。
    }
  }
  if (typeof document.execCommand !== 'function') throw new Error('系统剪贴板不可用')

  const previousFocus = document.activeElement
  const selection = document.getSelection()
  const previousRanges = selection === null ? [] : Array.from(
    { length: selection.rangeCount }, (_, index) => selection.getRangeAt(index),
  )
  const input = document.createElement('textarea')
  input.value = text
  input.readOnly = true
  input.tabIndex = -1
  input.setAttribute('aria-hidden', 'true')
  input.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;'
  document.body.appendChild(input)
  try {
    input.focus()
    input.select()
    if (!document.execCommand('copy')) throw new Error('系统剪贴板不可用')
  } finally {
    input.remove()
    if (previousFocus instanceof HTMLElement && document.activeElement !== previousFocus) previousFocus.focus()
    if (selection !== null) {
      selection.removeAllRanges()
      previousRanges.forEach(range => selection.addRange(range))
    }
  }
}
