import terms from '../android/app/src/main/assets/launcher/disclaimer.json'

/**
 * 应用级「免责条款」的首次同意记录：只在本机浏览器存储里记一个固定的 `'1'`。
 *
 * 与 `src/accessibilityDisclaimer.ts` 采用同一套版本化约定：
 * - 读不到或存储不可用时一律按「未同意」处理（fail-closed），宁可再弹一次也不假装用户同意过；
 * - 键名包含 `APP_DISCLAIMER_VERSION`（当前 `dsh-mobile-app-disclaimer-v2`）。若条款发生实质改写，
 *   将版本号加一即可让老用户重新确认新版条款，而不会把旧版同意直接套到新版条款上。
 */
export const APP_DISCLAIMER_VERSION = terms.version

/**
 * 应用级免责条款要点：首次启动门禁与「设置 → 免责条款」共用同一份条款正文。
 *
 * 实质改动以下要点时，必须把 `APP_DISCLAIMER_VERSION` 加一，使旧版同意自动失效并重新征询确认。
 */
export const APP_DISCLAIMER_POINTS: readonly string[] = terms.points

/** 指定条款版本的存储键；升版本号后旧键原样留在存储里，不影响新版本读取。 */
export function appDisclaimerStorageKey(version: number = APP_DISCLAIMER_VERSION): string {
  return `dsh-mobile-app-disclaimer-v${version}`
}

export const APP_DISCLAIMER_STORAGE_KEY = appDisclaimerStorageKey()

export function isAppDisclaimerAcknowledged(version: number = APP_DISCLAIMER_VERSION): boolean {
  try {
    return window.localStorage.getItem(appDisclaimerStorageKey(version)) === '1'
  } catch {
    return false
  }
}

/** 写不进去时返回 `false`（调用方照常放行本次会话，下次启动会再次弹出确认）。 */
export function acknowledgeAppDisclaimer(version: number = APP_DISCLAIMER_VERSION): boolean {
  try {
    window.localStorage.setItem(appDisclaimerStorageKey(version), '1')
    return true
  } catch {
    return false
  }
}
