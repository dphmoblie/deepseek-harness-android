import { SystemAssistantSettings } from '../../components/SystemAssistantSettings'
import { t } from '../../i18n'
import { VirtualScreenSettings } from '../../components/VirtualScreenSettings'
import { settingsPath, isWorkflowPage, isSupportPage } from '../../settingsDirectory'
import type { ReactNode } from 'react'
import { Accessibility, Bot, Loader2, SlidersHorizontal, Smartphone } from 'lucide-react'
import { runtimeBridge } from '../../platform/native'
import type { SettingsScreenProps, SettingsEditor } from './settingsTypes'
import { SettingsPageFrame, SettingsPageRow } from './SettingsPage'
import { ModelSettings } from './ModelSettings'
import { DeviceSettings } from './DeviceSettings'
import { RuntimePreferences } from './RuntimePreferences'
import { AppearancePages } from './AppearancePages'
import { AccessibilitySettings } from './AccessibilitySettings'
import { AutomationParameters } from './AutomationParameters'
import { SupportSettings } from './SupportSettings'

/** 只挂载当前设置页。离开页面即销毁表单局部状态，会话草稿仍由 App 管理。 */
export function SettingsScreen(props: SettingsScreenProps) {
  const { page, busy, onBack, onOpenSubpage, draft, onDraftChange, settingsReadStatus, onReloadSettings } = props
  const frame = (children: ReactNode) => (
    <SettingsPageFrame page={page} busy={busy} onBack={onBack}>
      {children}
    </SettingsPageFrame>
  )

  // 系统智能助理只读取原生角色与悬浮球状态，不依赖通用设置。
  if (page === 'runtime-assistant') {
    return frame(
      <SystemAssistantSettings
        running={props.runtime.phase === 'running'}
        overlay={props.overlayBallReadFailed ? null : props.overlayBall}
        onOpenOverlay={props.onOpenOverlayKeepAlive}
      />
    )
  }

  // 诊断使用独立的原生状态，反馈只需要应用信息。两者都不应被通用设置的读取失败锁住。
  if (isSupportPage(page)) {
    return frame(
      <SupportSettings
        page={page}
        busy={busy}
        diagnostic={props.diagnostic}
        onReloadDiagnostic={props.onReloadDiagnostic}
        loadAppVersion={props.loadAppVersion}
        loadIncidentLog={props.loadIncidentLog}
        appLanguage={props.appLanguage}
        currentSettings={props.currentSettings}
        onOpenNoviceHelp={props.onOpenNoviceHelp}
        onOpenDiagnosticsLog={props.onOpenDiagnosticsLog}
        loadHarnessLog={props.loadHarnessLog}
        loadDiagnosticLog={props.loadDiagnosticLog}
        runtime={props.runtime}
        runSelfCheck={props.runSelfCheck}
        onClearDiagnostic={props.onClearDiagnostic}
        onDiagnosticSettings={props.onDiagnosticSettings}
        onOpenDeviceShell={props.onOpenDeviceShell}
        onOpenRootEngine={props.onOpenRootEngine}
        onOpenDisclaimer={props.onOpenDisclaimer}
        onOpenSubpage={onOpenSubpage}
        onShareDiagnostic={props.onShareDiagnostic}
      />
    )
  }
  if (settingsReadStatus === 'failed') {
    return <div className="screen loading-screen">
      <p role="alert">{t("无法读取最新设置，请重试")}</p>
      <button className="button button-primary" type="button" onClick={onReloadSettings}>{t("重试")}</button>
      <button className="button button-secondary" type="button" onClick={onBack}>{t("返回设置")}</button>
    </div>
  }
  if (settingsReadStatus === 'loading' || draft === null) {
    return <div className="screen loading-screen"><Loader2 className="spin" size={24} /><span>{t("正在读取设置")}</span></div>
  }

  const editor: SettingsEditor = {
    settings: draft.settings,
    setDraft: next => onDraftChange(current => ({ ...current, settings: next })),
  }
  switch (settingsPath(page)[0]) {
    case 'models':
      return frame(
        <ModelSettings
          page={page}
          busy={busy}
          harnessVersionBusy={props.harnessVersionBusy}
          settingsRestarting={props.settingsRestarting}
          runtime={props.runtime}
          draft={draft}
          settledCredentials={props.settledCredentials}
          onDraftChange={onDraftChange}
          onSaveCredentials={props.onSaveCredentials}
          onLaunchConfirmed={props.onLaunchConfirmed}
          onOpenSubpage={onOpenSubpage}
          onBack={onBack}
        />
      )
    case 'appearance':
      return frame(<AppearancePages page={page} onOpenSubpage={onOpenSubpage} {...editor} />)
    case 'runtime':
      return frame(
        <RuntimePreferences
          page={page}
          busy={busy}
          harnessVersionBusy={props.harnessVersionBusy}
          settingsRestarting={props.settingsRestarting}
          runtime={props.runtime}
          keepAlive={props.keepAlive}
          lastStop={props.lastStop}
          overlayBall={props.overlayBall}
          overlayBallUpdating={props.overlayBallUpdating}
          overlayBallReadFailed={props.overlayBallReadFailed}
          externalBrowsers={props.externalBrowsers}
          onSetOverlayBallAppearance={props.onSetOverlayBallAppearance}
          onSetOverlayBallEnabled={props.onSetOverlayBallEnabled}
          onLaunch={props.onLaunch}
          onOpenExternalHarness={props.onOpenExternalHarness}
          onSelectExternalBrowser={props.onSelectExternalBrowser}
          onOpenOverlaySettings={props.onOpenOverlaySettings}
          onOpenSubpage={onOpenSubpage}
          onRequestNotificationPermission={props.onRequestNotificationPermission}
          onOpenPromotedNotificationSettings={props.onOpenPromotedNotificationSettings}
          {...editor}
        />
      )
    case 'device-shell':
    case 'security':
      return frame(
        <DeviceSettings
          page={page}
          busy={busy}
          harnessVersionBusy={props.harnessVersionBusy}
          shizuku={props.shizuku}
          onAuthorize={props.onAuthorize}
          onConnect={props.onConnect}
          onOpenShizuku={props.onOpenShizuku}
          onOpenPermissions={props.onOpenPermissions}
          onOpenSubpage={onOpenSubpage}
          onOpenShellView={props.onOpenShellView}
        />
      )
    case 'automation':
      if (page === 'automation-accessibility') {
        return frame(
          <AccessibilitySettings
            busy={busy}
            accessibility={props.accessibility}
            onOpenAccessibilitySettings={props.onOpenAccessibilitySettings}
            onSaveAccessibilityPackages={props.onSaveAccessibilityPackages}
            onSaveAccessibilityPassword={props.onSaveAccessibilityPassword}
            onClearAccessibilityPassword={props.onClearAccessibilityPassword}
            onResetAccessibilityPassword={props.onResetAccessibilityPassword}
          />
        )
      }
      if (isWorkflowPage(page)) {
        return frame(
          <AutomationParameters
            page={page} onOpenSubpage={onOpenSubpage}
            busy={busy}
            accessibility={props.accessibility}
            onOpenAccessibilitySettings={props.onOpenAccessibilitySettings}
            onSetAccessibilityRuntime={props.onSetAccessibilityRuntime}
            onSetAutomationRuleEnabled={props.onSetAutomationRuleEnabled}
          />
        )
      }
      if (page === 'automation-subscreen') return frame(<VirtualScreenSettings bridge={runtimeBridge} embedded />)
      return frame(
        <div className="settings-subsection" aria-labelledby="automation-subpages">
          <div className="section-title">
            <span className="section-icon"><Bot size={19} /></span>
            <div><h3 id="automation-subpages">{t("自动化能力")}</h3><p>{t("无障碍服务、目标应用副屏与规则控制")}</p></div>
          </div>
          <SettingsPageRow icon={<Accessibility size={20} />} page="automation-accessibility" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<Smartphone size={20} />} page="automation-subscreen" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<SlidersHorizontal size={20} />} page="automation-params" onOpen={onOpenSubpage} />
        </div>
      )
    default:
      // 版本管理使用独立页面，直接在外壳处理。
      return null
  }
}
