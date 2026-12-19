import { t } from '../../i18n'
import { prevViewFromHistoryState, settingsParent } from '../../viewHistory'
import { SETTINGS_PAGE_META, isWorkflowPage, type SettingsPage } from '../../settingsDirectory'
import type { ReactNode } from 'react'
import { ArrowLeft, ChevronRight, Loader2 } from 'lucide-react'
import type { SettingsScreenProps } from './settingsTypes'

/**
 * 设置目录下一级页面的入口行。
 *
 * 与设置首页共用 `management-row` 这一套行样式与文案：标题、说明直接取
 * `SETTINGS_PAGE_META`，所以入口上写的字和点进去那页的标题永远是同一句。
 * 点下去走 `setActiveView`（同一路由、同一历史栈），草稿与最近一次读数都不重读。
 */
export function SettingsPageRow({ icon, page, onOpen }: { icon: ReactNode; page: SettingsPage; onOpen: (page: SettingsPage) => void }) {
  const meta = SETTINGS_PAGE_META[page]
  return (
    <button className="management-row" type="button" onClick={() => onOpen(page)}>
      <span className="management-icon">{icon}</span>
      <span className="management-copy">
        <strong>{t(meta.title)}</strong>
        <small>{t(meta.hint)}</small>
      </span>
      <ChevronRight size={18} />
    </button>
  )
}

export function SettingsPageFrame({ page, busy, onBack, children }: Pick<SettingsScreenProps, 'page' | 'busy' | 'onBack'> & { children: ReactNode }) {
  const parentPage = settingsParent(page, prevViewFromHistoryState(window.history.state))
  const headingEyebrow = parentPage === undefined
    ? t("设置")
    : `${t("设置")} / ${t(SETTINGS_PAGE_META[parentPage].title)}`
  const backButtonLabel = parentPage === undefined ? t("返回设置") : t("返回上一级")

  return (
    <div className="screen settings-screen">
      <div className="screen-heading management-heading">
        <div>
          <p className="eyebrow">{headingEyebrow}</p>
          <div className="heading-title-row">
            <h1>{t(SETTINGS_PAGE_META[page].title)}</h1>
            {busy === 'save-settings' && (
              <span className="auto-save-pill saving" role="status">
                <Loader2 size={13} className="spin" /> {t("保存中...")}
              </span>
            )}
          </div>
        </div>
        <button className="icon-button" type="button" aria-label={backButtonLabel} title={backButtonLabel} onClick={onBack}>
          <ArrowLeft size={19} />
        </button>
      </div>

      {/*
        * 单行输入里的回车一律不当「保存整页」：Android 输入法的完成键就是回车，
        * 而整页表单一次提交会先跑浏览器自带的字段校验（WebView 里那条气泡贴着输入框不散，
        * 看起来就像一直在报错）。回车留给输入法收候选；页面上也没有保存按钮，
        * 写盘只发生在离开这一页或切到后台时。
        */}
      <form className={isWorkflowPage(page) ? 'settings-form workflow-settings' : 'settings-form'} onKeyDown={event => {
        if (event.key !== 'Enter') return
        const target = event.target as HTMLElement
        if (target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON') return
        event.preventDefault()
      }} onSubmit={event => { event.preventDefault() }}>
        {children}
      </form>
    </div>
  )
}
