/** 系统设置打开后，等应用离开前台并返回。 */
export function createSettingsReturnWait() {
  let left = false
  let settled = false
  let resolve!: (returned: boolean) => void
  const promise = new Promise<boolean>(done => { resolve = done })

  const finish = (returned: boolean) => {
    if (settled) return
    settled = true
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('blur', onBlur)
    window.removeEventListener('focus', onFocus)
    resolve(returned)
  }
  const onBlur = () => { left = true }
  const onFocus = () => { if (left && document.visibilityState !== 'hidden') finish(true) }
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') left = true
    else if (left) finish(true)
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('blur', onBlur)
  window.addEventListener('focus', onFocus)
  return { promise, finish }
}
