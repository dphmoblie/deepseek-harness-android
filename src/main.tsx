import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// 必须是第一条 import：旧内核（Android 10 出厂 WebView = Chromium 74）缺的 API 要在
// App/i18n 求值之前就补上，`t()` 的第一条判断就是 Object.hasOwn。详见 legacyGlobals.ts。
import './legacyGlobals'
// xterm 的样式表不在这里引入：终端面板本身是懒加载的（见 App.tsx 的 lazy import），
// 样式跟着 TerminalPanel 走才能让首屏 CSS 不包含终端相关的规则。
import './styles.css'
import { App } from './App'
import { Capacitor } from '@capacitor/core'
import { runtimeBridge } from './platform/native'
import { APP_DISCLAIMER_VERSION } from './appDisclaimer'
import { saveLanguage } from './i18n'
import { BOOT_STATE_TIMEOUT_MS, withBridgeTimeout } from './bridgeCalls'
import { installGlobalErrorCapture } from './clientDiagnostics'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import { applyTheme, applyTextColor, readThemeMode } from './theme'
import { applyCard, readCard } from './appearance'
import { applyVisualEffects, readVisualEffects } from './visualEffects'

installGlobalErrorCapture()

const root = document.getElementById('root')

if (root === null) {
  throw new Error('应用根节点不存在')
}

// 首帧脚本负责明暗主题；模块加载后补落已保存的强调色与动效偏好，确保不进入设置页也能保持自定义外观。
applyTheme(readThemeMode())
applyCard(readCard())
applyTextColor()
applyVisualEffects(readVisualEffects())

// 顶层错误边界从 main.tsx 抽到了 components/AppErrorBoundary.tsx：
// 它现在带「导出诊断日志」入口，且文案走 i18n，需要独立的测试文件覆盖。
// 只信任原生宿主在本次加载时返回的同版本确认。桥不可用时保留原网页门禁，不代写同意记录。
async function nativeManagement(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const info = await withBridgeTimeout(runtimeBridge.getAppLanguage(), BOOT_STATE_TIMEOUT_MS)
    if (!info.configured || info.nativeTermsVersion !== APP_DISCLAIMER_VERSION) return false
    await saveLanguage(info.language)
    return true
  } catch { return false }
}

const application = createRoot(root)
void nativeManagement().then(managed => application.render(
  <StrictMode>
    <AppErrorBoundary><App managed={managed} /></AppErrorBoundary>
  </StrictMode>,
))
