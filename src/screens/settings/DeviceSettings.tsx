import { t } from '../../i18n'
import { HighRiskPermissionsCard } from '../../components/HighRiskPermissionsCard'
import {
  CheckCircle2, ChevronRight, ExternalLink, KeyRound, Loader2, RefreshCw, ShieldAlert, ShieldCheck,
  Smartphone, SquareTerminal,
} from 'lucide-react'
import { RootEngineCard } from '../../components/RootEngineCard'
import { runtimeBridge } from '../../platform/native'
import { Capacitor } from '@capacitor/core'
import type { SettingsScreenProps } from './settingsTypes'
import { SettingsPageRow } from './SettingsPage'

type DeviceSettingsProps = Pick<SettingsScreenProps,
  | 'page' | 'busy' | 'harnessVersionBusy' | 'shizuku' | 'onAuthorize' | 'onConnect' | 'onOpenShizuku'
  | 'onOpenPermissions' | 'onOpenSubpage' | 'onOpenShellView'
>

export function DeviceSettings({
  page, busy, harnessVersionBusy, shizuku, onAuthorize, onConnect, onOpenShizuku, onOpenPermissions,
  onOpenSubpage, onOpenShellView,
}: DeviceSettingsProps) {
  const shizukuLabel = !shizuku.installed
    ? t("未安装")
    : !shizuku.running
      ? t("未运行")
      : shizuku.permission === 'granted'
        ? shizuku.connected ? t("已连接") : t("已授权")
        : shizuku.permission === 'denied'
          ? t("已拒绝")
          : t("待授权")
  // 两种版本必须分开显示：`version` 是服务端 API 版本（13.x 的 Shizuku 应用上报的都是 13），
  // `appVersion` 才是已安装应用的版本名（13.6.0 这种）。以前只显示前者，
  // 用户更新 Shizuku 后会以为「版本识别错了」（真机反馈）。
  const shizukuVersions = [
    shizuku.appVersion ? t("Shizuku 应用 {0}", shizuku.appVersion) : '',
    shizuku.version ? t("服务端 API {0}", shizuku.version) : '',
  ].filter(value => value !== '').join(' · ')

  return (
    <>
      {page === 'device-shell' && (
        <div className="settings-subsection" aria-labelledby="device-subpages">
          <div className="section-title">
            <span className="section-icon"><Smartphone size={19} /></span>
            <div><h3 id="device-subpages">{t("设备控制")}</h3><p>{t("管理 Shizuku 通道、设备 Shell 与 Root 权限")}</p></div>
          </div>
          <SettingsPageRow icon={<SquareTerminal size={20} />} page="device-shizuku" onOpen={onOpenSubpage} />
          <SettingsPageRow icon={<KeyRound size={20} />} page="device-root" onOpen={onOpenSubpage} />
        </div>
      )}

      {page === 'device-shizuku' && (
        <>
          <section className="settings-section" aria-labelledby="device-shell-entry">
            <div className="section-title section-title-action">
              <span className="section-icon"><SquareTerminal size={19} /></span>
              <div><h2 id="device-shell-entry">{t("设备 Shell")}</h2><p>{t("以 shell 身份执行设备命令，需先授权 Shizuku")}</p></div>
              <button className="button button-secondary" type="button" onClick={onOpenShellView} disabled={busy !== null || harnessVersionBusy}>
                <ExternalLink size={18} />{t("打开设备 Shell")}</button>
            </div>
            <p className="settings-note">
              {t("命令直接运行在手机系统层，未授权不影响 Ubuntu 与 Harness 正常使用")}
            </p>
          </section>
          <section className="settings-section" aria-labelledby="shizuku-settings">
            <div className="section-title section-title-action">
              <span className="section-icon"><Smartphone size={19} /></span>
              <div><h2 id="shizuku-settings">Shizuku</h2><p>{t("状态：{0}", shizukuLabel)}{shizukuVersions === '' ? '' : ` · ${shizukuVersions}`}</p></div>
              <span className={`status-chip ${shizuku.permission === 'granted' ? 'success' : ''}`}>{shizukuLabel}</span>
            </div>
            <div className="settings-inline-actions">
              {shizuku.installed && shizuku.running && shizuku.permission !== 'granted' && (
                <button className="button button-secondary" type="button" onClick={onAuthorize} disabled={busy !== null}>
                  <ShieldCheck size={18} />{t("请求授权")}</button>
              )}
              {(!shizuku.installed || !shizuku.running) && (
                <button className="button button-secondary" type="button" onClick={onOpenShizuku} disabled={busy !== null}>
                  <ExternalLink size={18} />{t("打开 Shizuku")}</button>
              )}
              {shizuku.permission === 'granted' && !shizuku.connected && (
                <button className="button button-secondary" type="button" onClick={onConnect} disabled={busy !== null}>
                  {busy === 'shizuku-connect' ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}{t("连接 Shizuku")}</button>
              )}
              {shizuku.permission === 'granted' && shizuku.connected && (
                <div className="permission-granted"><CheckCircle2 size={18} />{t("连接可用")}</div>
              )}
            </div>
            <p className="settings-note">
              {t("用于执行设备命令与副屏控制；未连接不影响 Harness 对话")}
            </p>
          </section>
        </>
      )}

      {page === 'device-root' && (
        <RootEngineCard />
      )}

      {page === 'security' && (
        <div className="settings-subsection" aria-labelledby="security-subpages">
          <div className="section-title">
            <span className="section-icon"><ShieldCheck size={19} /></span>
            <div><h3 id="security-subpages">{t("安全与权限")}</h3><p>{t("集中管理 Android 系统权限与 AI 高危操作防护")}</p></div>
          </div>
          {Capacitor.isNativePlatform() && (
            <button className="management-row" type="button" onClick={onOpenPermissions}>
              <span className="management-icon"><ShieldCheck size={20} /></span>
              <span className="management-copy">
                <strong>{t("权限说明与授权")}</strong>
                <small>{t("查看通知、悬浮窗、存储等权限用途并集中申请")}</small>
              </span>
              <ChevronRight size={18} />
            </button>
          )}
          <SettingsPageRow icon={<ShieldAlert size={20} />} page="security-high-risk" onOpen={onOpenSubpage} />
        </div>
      )}

      {page === 'security-high-risk' && (
        <HighRiskPermissionsCard bridge={runtimeBridge} />
      )}
    </>
  )
}
