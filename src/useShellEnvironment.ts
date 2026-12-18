import { readLanguage, saveLanguage, useLanguage } from './i18n'
import { useEffect, useState } from 'react'
import { runtimeBridge } from './platform/native'
import { observeKeyboardInset } from './keyboardInset'
import { BOOT_STATE_TIMEOUT_MS, withBridgeTimeout } from './bridgeCalls'

/** 跟随外壳挂载，统一维护界面语言和输入法留白。 */
export function useShellEnvironment() {
  const language = useLanguage()
  /**
   * 语言门禁的启动探测：本地没有语言记录时，先问原生再决定要不要弹门禁。
   *
   * 语言的**真值是原生偏好**，localStorage 只是缓存：清应用数据、WebView 数据被回收、
   * 存储被限制，都会让这里读不到，而用户其实早就选过。过去只认 localStorage，
   * 结果是「原生存着 en，界面却先弹一次语言门禁」；点保存失败时更是永远停在首启。
   *
   * 探测期间显示启动页而不是门禁：否则每次冷启动都会先闪一下选择框。
   */
  const [languageProbe, setLanguageProbe] = useState(() => readLanguage() === null)
  useEffect(() => {
    if (readLanguage() !== null) { setLanguageProbe(false); return }
    let cancelled = false
    void withBridgeTimeout(runtimeBridge.getAppLanguage(), BOOT_STATE_TIMEOUT_MS)
      .then(state => {
        if (cancelled) return
        // configured=false 是真首启：原生只是回落到 zh-CN，不能替他做选择。
        if (state.configured && readLanguage() === null) return saveLanguage(state.language)
      })
      .catch(() => { /* 旧原生没有这条桥：按「没选过」处理，门禁照常询问。 */ })
      .finally(() => { if (!cancelled) setLanguageProbe(false) })
    return () => { cancelled = true }
  }, [])
  useEffect(() => { document.documentElement.lang = language ?? 'zh-CN' }, [language])
  /**
   * 输入法弹起时把界面整体让出被遮挡的高度（见 [observeKeyboardInset]）。
   *
   * 让位写成一个 CSS 变量而不是量某个输入框：终端页、设置页、对话框里的输入框都靠
   * `.app-shell` 的这条下内边距一起抬起来，输入区最下端就贴在输入法框上沿。
   */
  useEffect(() => observeKeyboardInset(
    window.visualViewport ?? undefined,
    inset => { document.documentElement.style.setProperty('--keyboard-inset', `${inset}px`) },
    () => window.innerHeight,
  ), [])
  return { language, languageProbe }
}
