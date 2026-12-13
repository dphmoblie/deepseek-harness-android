import { t } from '../../i18n'
import { LanguageSettings } from '../../components/LanguageSettings'
import { AppearanceSettings } from '../../components/AppearanceSettings'
import { AppOrientationSettings } from '../../components/AppOrientationSettings'
import { NavigationBarSetting } from '../../components/NavigationBarSetting'
import { Image, Palette, RefreshCw, Settings2, SquareTerminal } from 'lucide-react'
import { Capacitor } from '@capacitor/core'
import { applyShellFontScale } from '../../shellFont'
import type { SettingsScreenProps, SettingsEditor } from './settingsTypes'
import { SettingsPageRow } from './SettingsPage'

type AppearancePagesProps = Pick<SettingsScreenProps,
  | 'page' | 'onOpenSubpage'
> & SettingsEditor

export function AppearancePages({
  page, onOpenSubpage, settings, setDraft,
}: AppearancePagesProps) {
  return (
    <>
      {page === 'appearance' && (
        <>
          <LanguageSettings />
          <div className="settings-subsection" aria-labelledby="appearance-subpages">
            <div className="section-title">
              <span className="section-icon"><Palette size={19} /></span>
              <div><h3 id="appearance-subpages">{t("主题与显示")}</h3><p>{t("字号配色、背景外观与对话页主题同步")}</p></div>
            </div>
            <SettingsPageRow icon={<Settings2 size={20} />} page="appearance-display" onOpen={onOpenSubpage} />
            <SettingsPageRow icon={<Image size={20} />} page="appearance-background" onOpen={onOpenSubpage} />
            <SettingsPageRow icon={<RefreshCw size={20} />} page="appearance-dsh" onOpen={onOpenSubpage} />
          </div>
        </>
      )}
      {page === 'appearance-display' && (
        <>
          <section className="settings-section" aria-labelledby="terminal-settings">
            <div className="section-title">
              <span className="section-icon"><SquareTerminal size={19} /></span>
              <div><h2 id="terminal-settings">{t("基础显示")}</h2><p>{t("界面字号与屏幕常亮")}</p></div>
            </div>
            <label className="range-field">
              <span><strong>{t("字号")}</strong><small>{settings.terminalFontSize}px</small></span>
              <input
                type="range"
                min={11}
                max={24}
                step={1}
                value={settings.terminalFontSize}
                onChange={event => {
                  const next = Number(event.target.value)
                  // 立即预览：落盘要等到离开这一页，滑块不该看起来没反应。
                  applyShellFontScale(next)
                  setDraft({ ...settings, terminalFontSize: next })
                }}
              />
            </label>
            <label className="toggle-row">
              <span><strong>{t("保持屏幕常亮")}</strong><small>{t("在启动器与对话页保持屏幕常亮")}</small></span>
              <input
                type="checkbox"
                role="switch"
                checked={settings.keepScreenAwake}
                onChange={event => setDraft({ ...settings, keepScreenAwake: event.target.checked })}
              />
            </label>
            {Capacitor.isNativePlatform() && <NavigationBarSetting />}
          </section>
          {/* 明暗模式与强调色：存储与 DOM 落地全在 src/theme.ts，这里只负责挂载。 */}
          <AppOrientationSettings />
          <AppearanceSettings scope="appearance" />
        </>
      )}
      {page === 'appearance-background' && <AppearanceSettings scope="background" />}
      {page === 'appearance-dsh' && <AppearanceSettings scope="dsh" />}
    </>
  )
}
