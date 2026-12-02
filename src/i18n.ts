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
const attempts: Partial<Record<TranslatedLanguage, number>> = {}
const pending: Partial<Record<TranslatedLanguage, Promise<void>>> = {}
const DICTIONARY_TIMEOUT_MS = 3_000
let languageRevision = 0

function publishLanguage(): void {
  languageRevision += 1
  window.dispatchEvent(new Event(LANGUAGE_EVENT))
}

async function importDictionary(language: TranslatedLanguage, attempt: number): Promise<Dictionary> {
  if (attempt === 1 || !import.meta.env.PROD || import.meta.env.LEGACY_SHELL) return loaders[language]()

  // 旧 WebView 会缓存同一模块地址的加载失败。使用构建产物中的文件名发起新请求。
  const root = new URL(/* @vite-ignore */ '../', import.meta.url)
  const response = await fetch(new URL('manifest.json', root))
  if (!response.ok) throw new Error('词典清单不可用')
  const manifest = await response.json() as Record<string, { file?: string }>
  const file = manifest[`src/locales/${language}.ts`]?.file
  if (!file || !/^assets\/[\w-]+\.js$/.test(file)) throw new Error('词典资源不可用')
  const url = new URL(file, root)
  url.searchParams.set('locale-retry', String(attempt - 1))
  const module = await import(/* @vite-ignore */ url.href) as Record<string, Dictionary>
  const exportName = { 'zh-TW': 'traditionalChinese', en: 'english', ja: 'japanese', ko: 'korean' }[language]
  return module[exportName]
}

function loadDictionary(language: TranslatedLanguage, retry: boolean): Promise<void> | undefined {
  if (dictionaries[language]) return
  if (pending[language]) return pending[language]
  const previousAttempt = attempts[language] ?? 0
  if (previousAttempt > 0 && !retry) return

  const attempt = previousAttempt + 1
  attempts[language] = attempt
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, DICTIONARY_TIMEOUT_MS) })
  const loaded = importDictionary(language, attempt).then(dictionary => {
    // 多次请求读取同一份词典，较早的请求即使超时也可能最先成功。
    if (!dictionaries[language] && dictionary) {
      dictionaries[language] = dictionary
      publishLanguage()
    }
  }, () => { /* 继续使用可用文案，重新选择语言时重试。 */ })
  const request = Promise.race([loaded, deadline]).finally(() => {
    clearTimeout(timer)
    delete pending[language]
    if (!dictionaries[language]) publishLanguage()
  })
  pending[language] = request
  if (previousAttempt > 0) publishLanguage()
  return request
}

async function activateLanguage(language: Language | null, retry = false): Promise<void> {
  if (language && language !== 'zh-CN') {
    if (language !== 'en') void loadDictionary('en', retry)
    const target = loadDictionary(language, retry)
    if (target) await target
  }
  if (readLanguage() !== language || displayedLanguage === language) return
  displayedLanguage = language
  document.documentElement.lang = language ?? 'zh-CN'
  publishLanguage()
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
  return dictionaries[selected] ? selected : displayedLanguage
}

export function getLanguageDictionaryRetryStatus(language: Language | null): 'loading' | 'failed' | null {
  if (language === null || language === 'zh-CN' || dictionaries[language] || !attempts[language]) return null
  return pending[language] ? 'loading' : 'failed'
}

export async function retryLanguageDictionary(language: Language): Promise<void> {
  if (language === readLanguage()) await activateLanguage(language, true)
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
  await activateLanguage(value, true)
  return persisted
}

export function subscribeLanguage(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== LANGUAGE_STORAGE_KEY) return
    sessionOnly = false
    void activateLanguage(readLanguage(), true)
  }
  window.addEventListener(LANGUAGE_EVENT, listener)
  window.addEventListener('storage', onStorage)
  void activateLanguage(readLanguage())
  return () => {
    window.removeEventListener(LANGUAGE_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

function getLanguageRevision(): number {
  return languageRevision
}

export function useLanguage(): Language | null {
  useSyncExternalStore(subscribeLanguage, getLanguageRevision, () => 0)
  return readyLanguage()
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
