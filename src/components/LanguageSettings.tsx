import { runtimeBridge } from '../platform/native'
import { useState } from 'react'
import { Languages } from 'lucide-react'
import { getLanguageDictionaryRetryStatus, LANGUAGES, type Language, isLanguage, retryLanguageDictionary, saveLanguage, t, useLanguage } from '../i18n'

/**
 * 语言选项：名称一律用**该语言自己的写法**，不做翻译。
 * 用户在地铁里看到「日本語」比看到「日语」更快认出来。
 */
const LANGUAGE_NAMES: Readonly<Record<Language, string>> = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
}

export function LanguageSettings({ initial = false, embedded = false }: { initial?: boolean; embedded?: boolean }) {
  const language = useLanguage()
  const dictionaryStatus = getLanguageDictionaryRetryStatus(language)
  const [selected, setSelected] = useState<Language>(language ?? 'zh-CN')
  const [failed, setFailed] = useState(false)

  const [saving, setSaving] = useState(false)
  const change = async (value: Language) => {
    if (saving) return
    setSaving(true)
    setFailed(false)
    setSelected(value)
    try {
      await runtimeBridge.setAppLanguage(value)
    } catch {
      /*
       * 原生没记住不算死局：localStorage 记住也足以跳出门禁（下次启动 readLanguage 就有值）。
       * 两者的成败合起来只影响一件事——下次启动会不会再问一次，所以统一在下面那条提示里说。
       */
    }
    // 无论原生结果如何都先让界面切过去：点了没反应比「下次再问一次」更糟。
    if (!await saveLanguage(value)) setFailed(true)
    setSaving(false)
  }

  if (embedded && !initial) {
    return (
      <div className="language-settings-embedded" aria-labelledby="language-title">
        <span className="management-icon" aria-hidden="true"><Languages size={20} /></span>
        <div className="management-copy">
          <strong id="language-title">{t('界面语言')}</strong>
          <small>{t('立即生效并保存')}</small>
        </div>
        <div className="language-control">
          <label className="sr-only" htmlFor="app-language">{t('语言')}</label>
          <select disabled={saving} id="app-language" value={language ?? 'zh-CN'} onChange={event => {
            const value = event.target.value
            if (!isLanguage(value)) return
            void change(value)
          }}>
            {LANGUAGES.map(item => <option key={item} value={item} lang={item}>{LANGUAGE_NAMES[item]}</option>)}
          </select>
        </div>
        {language && dictionaryStatus && (
          <button className="button button-secondary" type="button" disabled={saving || dictionaryStatus === 'loading'}
            onClick={() => void retryLanguageDictionary(language)}>
            {dictionaryStatus === 'loading' ? t('正在加载语言包…') : t('重新加载语言包')}
          </button>
        )}
        {failed && <p role="alert">{t('语言已切换，但本机存储不可用，下次启动可能再次询问。')}</p>}
      </div>
    )
  }

  return (
    <section className={initial ? 'language-card' : 'settings-section language-settings'} aria-labelledby="language-title">
      <Languages size={28} aria-hidden="true" />
      <div className="language-copy">
        <h2 id="language-title">{initial ? '选择语言 / Choose your language' : t('界面语言')}</h2>
        <p>{initial ? '请选择应用语言，之后可在设置中更改。' : t('立即生效并保存')}</p>
        {initial && (
          <p>
            <span lang="zh-TW">請選擇應用程式語言，之後可在設定中變更。</span>
            <br />
            <span lang="en">Choose an app language. You can change it later in Settings.</span>
            <br />
            <span lang="ja">アプリの言語を選択してください。設定からいつでも変更できます。</span>
            <br />
            <span lang="ko">앱 언어를 선택하세요. 설정에서 언제든지 변경할 수 있습니다.</span>
          </p>
        )}
      </div>
      <div className="language-control">
        <label className={initial ? undefined : 'sr-only'} htmlFor="app-language">{initial ? '语言 / Language' : t('语言')}</label>
        <select disabled={saving} id="app-language" value={initial ? selected : language ?? 'zh-CN'} onChange={event => {
          const value = event.target.value
          // 安全校验：拒绝选项白名单以外的值。用 isLanguage 而不是在手写一遍白名单判断，
          // 两处各写一份会在白名单将来加归一化时悄悄分叉。
          if (!isLanguage(value)) return
          // 首次选择**选中即提交**：少一个「看不见的继续键」就少一处卡死的可能。
          void change(value)
        }}>
          {LANGUAGES.map(item => <option key={item} value={item} lang={item}>{LANGUAGE_NAMES[item]}</option>)}
        </select>
      </div>
      {language && dictionaryStatus && (
        <button className="button button-secondary" type="button" disabled={saving || dictionaryStatus === 'loading'}
          onClick={() => void retryLanguageDictionary(language)}>
          {dictionaryStatus === 'loading' ? t('正在加载语言包…') : t('重新加载语言包')}
        </button>
      )}
      {failed && <p role="alert">{t('语言已切换，但本机存储不可用，下次启动可能再次询问。')}</p>}
      {initial && (
        <>
          <button className="button button-primary" type="button" disabled={saving} onClick={() => void change(selected)}>继续 / Continue</button>
          {/* 软出口：无论门禁与原生出什么问题，用户都能用默认语言进入应用。 */}
          <button className="button button-secondary" type="button" disabled={saving} onClick={() => void change('zh-CN')}>
            {t('跳过，使用简体中文')}
          </button>
        </>
      )}
    </section>
  )
}
