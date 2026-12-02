import { useSyncExternalStore } from 'react'

/**
 * 应用支持的界面语言。
 *
 * 简体中文是**源语言**：代码里的文案就是简体中文原文，其余语言按原文查词典。
 * 新增语言时，除了这里，还要同步 `src/locales/<语言>.ts`、原生 `AppLanguage` 的
 * 白名单与 `values-<语言>/strings.xml`，否则用户会看到中英混排。
 */
export const LANGUAGES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko'] as const
export type Language = typeof LANGUAGES[number]

export const LANGUAGE_STORAGE_KEY = 'dsh-mobile-language-v1'
const LANGUAGE_EVENT = 'dsh-language-change'

/** 安全校验：语言标识只作为词典键与 `lang` 属性使用，不接受任意字符串。 */
export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value)
}

type TranslatedLanguage = Exclude<Language, 'zh-CN'>
type Dictionary = Readonly<Record<string, string>>
const loaders: Record<TranslatedLanguage, () => Promise<Dictionary>> = {
  'zh-TW': () => import('./locales/zh-TW').then(module => module.traditionalChinese),
  en: () => import('./locales/en').then(module => module.english),
  ja: () => import('./locales/ja').then(module => module.japanese),
  ko: () => import('./locales/ko').then(module => module.korean),
}
const dictionaries: Partial<Record<TranslatedLanguage, Dictionary>> = {}

/** 英语兼作缺键回退。简体中文直接渲染源文案。 */
async function prepareLanguage(language: TranslatedLanguage): Promise<void> {
  const required: TranslatedLanguage[] = language === 'en' ? ['en'] : [language, 'en']
  await Promise.all(required.map(async key => {
    if (dictionaries[key]) return
    try {
      dictionaries[key] = await loaders[key]()
    } catch {
      // 单份资源损坏时仍能打开应用，当前会话使用其余可用的回退文案。
      dictionaries[key] = {}
    }
  }))
}

/**
 * 存储写不进去时的进程内语言。
 *
 * 没有它，localStorage 被清空或被限制（隐私模式、WebView 存储配额满）的用户会在语言门禁里
 * 反复「选了但没记住」，永远进不了应用：门禁的判据是 readLanguage() === null。
 * 本次会话先记住选择，下次启动再由原生偏好回填（见 README 与 App.tsx 的启动探测）。
 */
let sessionLanguage: Language | null = null
let sessionOnly = false
let displayedLanguage: Language | null = null

/** 清掉进程内缓存的语言（测试用：真实运行里它随页面生命周期一起消失，不需要手动清）。 */
export function resetLanguageSession(): void {
  sessionLanguage = null
  sessionOnly = false
  displayedLanguage = null
}

export function readLanguage(): Language | null {
  if (sessionOnly) return sessionLanguage
  try {
    const value = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
    if (isLanguage(value)) return value
  } catch {
    // 存储不可用：退回本次会话里选过的语言。
  }
  return sessionLanguage
}

function readyLanguage(): Language | null {
  const selected = readLanguage()
  if (selected === null || selected === 'zh-CN') return selected
  return dictionaries[selected] && dictionaries.en ? selected : displayedLanguage
}

/**
 * 保存语言并立刻生效；返回值只表示**是否落盘**。
 *
 * 即使落盘失败，界面语言也会切过去（调用方据此提示「下次启动可能再次询问」），
 * 否则用户会被一个点了没反应的门禁困住。
 */
export async function saveLanguage(value: string): Promise<boolean> {
  if (!isLanguage(value)) return false
  displayedLanguage = readyLanguage()
  sessionLanguage = value
  sessionOnly = false
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, value)
  } catch {
    sessionOnly = true
  }
  const persisted = !sessionOnly
  // 先记下选择；旧词典如果较晚加载完成，不能覆盖用户在本页或其它窗口的新选择。
  if (value !== 'zh-CN') await prepareLanguage(value)
  if (readLanguage() === value) {
    displayedLanguage = value
    document.documentElement.lang = value
    window.dispatchEvent(new Event(LANGUAGE_EVENT))
  }
  return persisted
}

export function subscribeLanguage(listener: () => void): () => void {
  let active = true
  const refresh = () => {
    const selected = readLanguage()
    const publish = () => {
      if (!active || readLanguage() !== selected) return
      displayedLanguage = selected
      listener()
    }
    if (selected && selected !== 'zh-CN' && (!dictionaries[selected] || !dictionaries.en)) {
      void prepareLanguage(selected).then(publish)
    } else publish()
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== LANGUAGE_STORAGE_KEY) return
    sessionOnly = false
    refresh()
  }
  window.addEventListener(LANGUAGE_EVENT, listener)
  window.addEventListener('storage', onStorage)
  refresh()
  return () => {
    active = false
    window.removeEventListener(LANGUAGE_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useLanguage(): Language | null {
  return useSyncExternalStore(subscribeLanguage, readyLanguage, () => null)
}

/**
 * 查词典。插值仍由 React 转义，不使用 HTML 注入。
 *
 * 回退顺序：当前语言词典 → 英文 → 简体中文原文。英文作为第二级是为了让新增文案
 * 在日语/韩语词典补译之前仍有可读内容；简体中文原文是最后兜底，也是源语言本身。
 */
export function t(message: string, ...values: (string | number)[]): string {
  const language = readyLanguage()
  let text = message
  if (language !== null && language !== 'zh-CN') {
    const dictionary = dictionaries[language]
    if (dictionary && Object.hasOwn(dictionary, message)) {
      text = dictionary[message]
    } else if (dictionaries.en && Object.hasOwn(dictionaries.en, message)) {
      text = dictionaries.en[message]
    }
  }
  return text.replace(/\{(\d+)\}/g, (placeholder, index: string) => String(values[Number(index)] ?? placeholder))
}
