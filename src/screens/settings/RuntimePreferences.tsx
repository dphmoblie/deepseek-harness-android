import { OverlayAppearancePanel } from '../../components/OverlayAppearancePanel'
import { t } from '../../i18n'
import { formatRecordedAt } from '../../ui/formatTime'
import { PHASE_META } from '../../ui/phaseMeta'
import { AlertTriangle, BellRing, Bot, ExternalLink, Loader2, Power, RefreshCw, Wifi } from 'lucide-react'
import { runtimeInstalled, PAGE_NETWORK_ACCESS_OPTIONS } from '../../ui/runtimeStatus'
import type { SettingsScreenProps, LastStopReason, SettingsEditor } from './settingsTypes'
import { SettingsPageRow } from './SettingsPage'

/** 通知权限显示文案；三种状态都由原生端给出，前端不猜测系统行为。 */
const NOTIFICATION_PERMISSION_LABELS = {
  granted: '已授予',
  prompt: '未授予',
  unsupported: '系统不支持',
} as const

/**
 * 「上次停止」的显示文案。
 *
 * `none` 表示**本次会话没有观察到停止**，不是「从未停止」：应用看不到原生侧更早的记录，
 * 这里不替它编一个结论。
 */
const LAST_STOP_LABELS: Record<LastStopReason, string> = {
  none: '本次会话未记录',
  user: '用户停止',
  self: '自行停止（可能空闲自动停止）',
}

type RuntimePreferencesProps = Pick<SettingsScreenProps,
  | 'page' | 'busy' | 'harnessVersionBusy' | 'settingsRestarting' | 'runtime' | 'keepAlive' | 'lastStop'
  | 'overlayBall' | 'overlayBallUpdating' | 'overlayBallReadFailed' | 'externalBrowsers'
  | 'onSetOverlayBallAppearance' | 'onSetOverlayBallEnabled' | 'onLaunch' | 'onOpenExternalHarness' | 'onSelectExternalBrowser'
  | 'onOpenOverlaySettings' | 'onOpenSubpage' | 'onRequestNotificationPermission'
  | 'onOpenPromotedNotificationSettings'
> & SettingsEditor

export function RuntimePreferences({
  page, busy, harnessVersionBusy, settingsRestarting, runtime, keepAlive, lastStop, overlayBall,
  overlayBallUpdating, overlayBallReadFailed, externalBrowsers, onSetOverlayBallEnabled, onSetOverlayBallAppearance, onLaunch,
  onOpenExternalHarness, onSelectExternalBrowser, onOpenOverlaySettings, onOpenSubpage,
  onRequestNotificationPermission, onOpenPromotedNotificationSettings, settings, setDraft,
}: RuntimePreferencesProps) {
  // 悬浮球立即独立保存，不参与其它设置的草稿。
  const overlayBallEnabled = (overlayBallReadFailed ? settings.overlayBallEnabled : overlayBall?.enabled)
    ?? settings.overlayBallEnabled
    ?? false
  const overlayPermissionKnown = overlayBall !== null && !overlayBallReadFailed

  const keepAliveRecordedAt = formatRecordedAt(keepAlive.lastUpdatedAtMillis)
  const lastStopLabel = t(LAST_STOP_LABELS[lastStop])
  const lastRunLabel = keepAlive.lastPhase === undefined
    ? t("从未记录")
    : keepAliveRecordedAt === ''
      ? t(PHASE_META[keepAlive.lastPhase].label)
      : `${t(PHASE_META[keepAlive.lastPhase].label)} · ${keepAliveRecordedAt}`

  return (
    <>
      {page === 'runtime' && (
        <div className="settings-subsection" aria-labelledby="runtime-subpages">
          <div className="section-title">
            <span className="section-icon"><Power size={19} /></span>
            <div><h3 id="runtime-subpages">{t("运行与网络")}</h3><p>{t("后台保活、预启动、悬浮球与浏览方式")}</p></div>
          </div>
          <SettingsPageRow icon={<BellRing size={20} />} page="runtime-keepalive" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<Bot size={20} />} page="runtime-assistant" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<Wifi size={20} />} page="runtime-network" onOpen={onOpenSubpage} />
        </div>
      )}

      {page === 'runtime-keepalive' && (
        <section className="settings-section" aria-labelledby="keep-alive-settings">
          <div className="section-title section-title-action">
            <span className="section-icon"><BellRing size={19} /></span>
            <div><h2 id="keep-alive-settings">{t("后台保活")}</h2><p>{t("通过前台服务降低应用在后台被系统结束的概率")}</p></div>
            <span className={`status-chip ${keepAlive.foregroundServiceActive ? 'success' : ''}`}>
              {keepAlive.foregroundServiceActive ? t("前台服务运行中") : t("前台服务未运行")}
            </span>
          </div>
          <label className="toggle-row">
            <span>
              <strong>{t("后台保活 Harness")}</strong>
              <small>{t("开启后会显示常驻通知，切到后台时尽量保持运行")}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={settings.keepRuntimeInBackground ?? false}
              onChange={event => {
                setDraft({ ...settings, keepRuntimeInBackground: event.target.checked })
                // 开启时立即申请通知权限：前台服务在 Android 13+ 需要它才能显示常驻通知。
                if (event.target.checked) onRequestNotificationPermission()
              }}
            />
          </label>
          {/* 预启动与「后台保活」是两件事：前者在打开应用时拉起服务，后者只是提高进程存活优先级。 */}
          <label className="toggle-row">
            <span>
              <strong>{t("打开应用时预启动服务")}</strong>
              <small>{t("打开应用时预先启动本机服务，但不自动进入对话页")}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={settings.prewarmHarness ?? false}
              onChange={event => setDraft({ ...settings, prewarmHarness: event.target.checked })}
            />
          </label>
          {/* 悬浮球与「后台保活」是两个互相独立的开关，各自维护独立的前台服务。 */}
          <label className="toggle-row">
            <span>
              <strong>{t("悬浮球")}</strong>
              <small>
                {!overlayPermissionKnown
                  ? t("暂时无法确认悬浮窗权限")
                  : overlayBall.canDrawOverlays
                  ? t("点按打开快捷菜单，长按呼出对话小窗")
                  : t("需要「显示在其他应用上层」权限才能使用")}
              </small>
              {overlayBallEnabled && <small>{t("任务成功完成后，球旁会显示 3 秒提示。")}</small>}
              {overlayBallEnabled && overlayPermissionKnown && !overlayBall.canDrawOverlays ? (
                <small className="status-text-error">{t("系统权限已关闭")}</small>
              ) : null}
            </span>
            {/* 只禁用「开启」方向：没有权限且当前是关的就禁用，防止误开后无声失败；
                已经开着时仍允许关闭，否则权限被系统撤销后用户无法在应用内关掉这个功能。 */}
            <input
              type="checkbox"
              role="switch"
              checked={overlayBallEnabled}
              disabled={overlayBallUpdating || ((!overlayPermissionKnown || !overlayBall.canDrawOverlays) && !overlayBallEnabled)}
              onChange={event => onSetOverlayBallEnabled(event.target.checked)}
            />
          </label>
          {overlayBallReadFailed && <p className="status-text-error" role="alert">{t("无法读取悬浮球状态，正在重试")}</p>}
          {overlayPermissionKnown && !overlayBall.canDrawOverlays && (
            <button className="button button-secondary" type="button" onClick={onOpenOverlaySettings} disabled={busy !== null}>
              <ExternalLink size={18} />{t("前往系统设置开启")}</button>
          )}
          {overlayBallEnabled && overlayBall !== null && (
            <OverlayAppearancePanel
              state={overlayBall}
              disabled={overlayBallUpdating}
              onChange={onSetOverlayBallAppearance}
            />
          )}
          <div className="settings-status-list">
            <div className="settings-status-row">
              <span>{t("前台服务")}</span>
              <strong>{keepAlive.foregroundServiceActive ? t("运行中") : t("未运行")}</strong>
            </div>
            <div className="settings-status-row">
              <span>{t("通知权限")}</span>
              <strong>{t(NOTIFICATION_PERMISSION_LABELS[keepAlive.notificationPermission])}</strong>
            </div>
            {keepAlive.promotedNotificationPermission && keepAlive.promotedNotificationPermission !== 'unsupported' && (
              <div className="settings-status-row">
                <span>{t("实时动态通知")}</span>
                <strong>{t(NOTIFICATION_PERMISSION_LABELS[keepAlive.promotedNotificationPermission])}</strong>
              </div>
            )}
            <div className="settings-status-row">
              <span>{t("最近状态")}</span>
              <strong>{lastRunLabel}</strong>
            </div>
            {/* 运行环境会被 dsh 自己在空闲后停掉：事后也要能看出这次停止是谁发起的。 */}
            <div className="settings-status-row">
              <span>{t("上次停止")}</span>
              <strong>{lastStopLabel}</strong>
            </div>
            <div className="settings-status-row">
              <span>{t("设备 Shell 恢复能力")}</span>
              <strong>{keepAlive.deviceShellReady ? t("可用") : t("不可用")}</strong>
            </div>
          </div>
          <p className="settings-note">
            {t("仅降低被系统回收的概率；若进程被系统结束，再次使用时需重新连接")}
          </p>
          {keepAlive.promotedNotificationPermission === 'prompt' && (
            <p className="settings-note">
              {t("未开启实况通知权限，请先在系统设置中允许受限设置并开启「实时更新」")}
            </p>
          )}
          <div className="settings-inline-actions">
            {keepAlive.notificationPermission === 'prompt' && (
              <button className="button button-secondary" type="button" onClick={onRequestNotificationPermission} disabled={busy !== null}>
                <BellRing size={18} />{t("申请通知权限")}</button>
            )}
            {keepAlive.promotedNotificationPermission === 'prompt' && (
              <button className="button button-secondary" type="button" onClick={onOpenPromotedNotificationSettings} disabled={busy !== null}>
                <ExternalLink size={18} />{t("开启实时动态")}</button>
            )}
            {keepAlive.reconnectRequired && (
              <button className="button button-secondary" type="button" onClick={onLaunch} disabled={busy !== null || harnessVersionBusy || settingsRestarting || !runtimeInstalled(runtime)}>
                {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("重新连接")}</button>
            )}
          </div>
          {keepAlive.reconnectRequired && (
            <div className="inline-alert warning" role="alert">
              <AlertTriangle size={19} />
              <div>
                <strong>{t("需要重新连接")}</strong>
                <span>{t("应用进程已被系统结束，当前连接已失效。请重新连接以启动 Harness。")}</span>
              </div>
            </div>
          )}
        </section>
      )}

      {page === 'runtime-network' && (
        <>
          <section className="settings-section" aria-labelledby="page-network-settings">
            <div className="section-title">
              <span className="section-icon"><Wifi size={19} /></span>
              <div><h2 id="page-network-settings">{t("网络访问")}</h2><p>{t("限制 Harness 对话页面的联网范围")}</p></div>
            </div>
            {/* 默认只允许固定来源，额外放行的两种协议互不包含。 */}
            <div className="network-access-options" role="radiogroup" aria-label={t("网络访问")}>
              {PAGE_NETWORK_ACCESS_OPTIONS.map(option => {
                const active = (settings.pageNetworkAccess ?? 'app') === option.value
                return (
                  <label key={option.value} className={active ? 'network-access-option active' : 'network-access-option'}>
                    <input
                      type="radio"
                      name="page-network-access"
                      value={option.value}
                      checked={active}
                      onChange={() => setDraft({ ...settings, pageNetworkAccess: option.value })}
                    />
                    <span>
                      <strong>{t(option.label)}</strong>
                      <small>{t(option.hint)}</small>
                    </span>
                  </label>
                )
              })}
            </div>
            <p className="settings-note">
              {t("放开联网后页面可向外部发送数据（HTTP 传输为明文），跨域请求仍受浏览器同源策略限制")}
            </p>
          </section>

          <section className="settings-section" aria-labelledby="diagnostics-external">
            <div className="section-title">
              <span className="section-icon"><ExternalLink size={19} /></span>
              <div><h2 id="diagnostics-external">{t("外部浏览器")}</h2><p>{t("可直接启动本机服务，无需先打开应用内对话。请选择可信的浏览器。")}</p></div>
            </div>
            {externalBrowsers !== null && externalBrowsers.browsers.length > 0 && (
              <>
                <label className="field">
                  <span>{t("默认打开方式")}</span>
                  <select
                    value={externalBrowsers.selected ?? ''}
                    disabled={busy !== null}
                    onChange={event => onSelectExternalBrowser(event.target.value === '' ? null : event.target.value)}
                  >
                    <option value="">{t("每次询问（系统选择器）")}</option>
                    {externalBrowsers.browsers.map(browser => (
                      <option key={browser.packageName} value={browser.packageName}>{browser.label}</option>
                    ))}
                  </select>
                </label>
                <p className="field-help">
                  {t("指定后将直接拉起该浏览器；若对应浏览器已卸载，将自动恢复为「每次询问」")}
                </p>
              </>
            )}
            <div className="settings-inline-actions">
              <button className="button button-secondary" type="button" onClick={onOpenExternalHarness}
                disabled={busy !== null || harnessVersionBusy || settingsRestarting || !['ready', 'running'].includes(runtime.phase)}>
                {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <ExternalLink size={18} />}
                {busy === 'launch' ? t("正在进入对话") : t("用外部浏览器打开 Harness")}
              </button>
            </div>
            <p className="field-help">{t("请允许本机网站使用 Cookie。服务重启后，请从这里重新打开，不要复制地址栏里的链接。")}</p>
          </section>
        </>
      )}
    </>
  )
}
