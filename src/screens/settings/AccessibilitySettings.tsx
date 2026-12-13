import { t } from '../../i18n'
import { ApplicationPicker } from '../../components/ApplicationPicker'
import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '../../ui/messages'
import { Bot, ExternalLink, KeyRound, LockKeyhole, Save, ShieldCheck, Trash2 } from 'lucide-react'
import { ApiKeyInput } from '../../components/ApiKeyInput'
import { runtimeBridge } from '../../platform/native'
import { validateAccessibilityPasswordInput } from '../../platform/validation'
import type { SettingsScreenProps } from './settingsTypes'

type AccessibilitySettingsProps = Pick<SettingsScreenProps,
  | 'busy' | 'accessibility' | 'onOpenAccessibilitySettings' | 'onSaveAccessibilityPackages'
  | 'onSaveAccessibilityPassword' | 'onClearAccessibilityPassword' | 'onResetAccessibilityPassword'
>

export function AccessibilitySettings({
  busy, accessibility, onOpenAccessibilitySettings, onSaveAccessibilityPackages,
  onSaveAccessibilityPassword, onClearAccessibilityPassword, onResetAccessibilityPassword,
}: AccessibilitySettingsProps) {
  // 只覆盖用户改过的字段。空名单和关闭开关也是有效输入，只有 undefined 才跟随原生快照。
  const [editedPackages, setEditedPackages] = useState<string>()
  const [editedWhitelistEnabled, setEditedWhitelistEnabled] = useState<boolean>()
  const savedPackages = accessibility.allowedPackages.join('\n')
  const savedWhitelistEnabled = accessibility.whitelistEnabled ?? true
  const accessibilityDraft = editedPackages ?? savedPackages
  const whitelistEnabledDraft = editedWhitelistEnabled ?? savedWhitelistEnabled
  const editPackages = (value: string) => {
    // 在途时改回旧值也是新输入，不能被这次保存的回包带走。
    setEditedPackages(value === savedPackages && busy !== 'save-accessibility-packages' ? undefined : value)
  }

  // 按次验证：只在提交时读取输入框，不把密码放进设置草稿或保存结果。
  const whitelistPassword = useRef<HTMLInputElement>(null)
  const clearWhitelistPassword = () => {
    if (whitelistPassword.current !== null) whitelistPassword.current.value = ''
  }
  /** 「设置/修改验证密码」表单的临时内容；语义同 whitelistPassword，用完即清。 */
  const [passwordDraft, setPasswordDraft] = useState({ current: '', next: '', confirm: '' })
  /** 「设置/修改验证密码」表单的本地校验提示；原生侧的错误照旧走顶部提示。 */
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null)
  /**
   * 提交「设置/修改验证密码」表单。
   *
   * 两次输入不一致、或长度与字符不合规时在前端就挡下来，省掉一次必然失败的桥调用；
   * 提交后立刻清空三个输入框：密码只是本次过桥用的临时输入，界面不留存
   * （原生侧也只保存盐与哈希，明文不落盘）。
   */
  const submitAccessibilityPassword = () => {
    if (passwordDraft.next !== passwordDraft.confirm) {
      setPasswordMessage(t("两次输入的新密码不一致"))
      return
    }
    try {
      // 复用平台层同一套规则，避免界面和桥各写一份长度与空白判定。
      validateAccessibilityPasswordInput(passwordDraft.next, t("新验证密码"))
    } catch (error) {
      setPasswordMessage(errorMessage(error))
      return
    }
    setPasswordMessage(null)
    clearWhitelistPassword()
    onSaveAccessibilityPassword(passwordDraft.next, accessibility.passwordConfigured ? passwordDraft.current : undefined)
    setPasswordDraft({ current: '', next: '', confirm: '' })
  }
  /** 提交即清空密码；只撤销成功写入且此后没再改过的字段，重新显示原生补齐自动项后的值。 */
  const saveAccessibilityDraft = () => {
    const packages = accessibilityDraft.split(/[\n,]/u).map(value => value.trim()).filter(Boolean)
    const password = accessibility.passwordConfigured ? whitelistPassword.current?.value || undefined : undefined
    clearWhitelistPassword()
    void onSaveAccessibilityPackages([...new Set(packages)], password, whitelistEnabledDraft).then(saved => {
      if (!saved) return
      setEditedPackages(current => current === editedPackages ? undefined : current)
      setEditedWhitelistEnabled(current => current === editedWhitelistEnabled ? undefined : current)
    })
  }
  useEffect(() => {
    // 密码保护状态切换时，旧的密码输入不再适用；普通服务刷新不干扰正在填写的表单。
    setPasswordDraft({ current: '', next: '', confirm: '' })
    setPasswordMessage(null)
  }, [accessibility.passwordConfigured])

  return (
    <>
      <div className="settings-subsection" aria-labelledby="accessibility-automation-settings">
        <div className="section-title section-title-action">
          <span className="section-icon"><Bot size={19} /></span>
          <div><h3 id="accessibility-automation-settings">{t("无障碍应用自动化")}</h3><p>{t("读取允许的应用界面并执行受控动作")}</p></div>
          <span className={`status-chip ${accessibility.enabled ? 'success' : ''}`}>{accessibility.enabled ? t("服务已开启") : t("需要手动开启")}</span>
        </div>
        <p className="settings-note">
          {t("需在系统设置中手动开启服务；默认跳过锁屏、支付、密码和权限弹窗页面")}
        </p>
      </div>
      <div className="settings-subsection" aria-labelledby="accessibility-whitelist">
        <div className="section-title">
          <span className="section-icon"><LockKeyhole size={19} /></span>
          <div><h3 id="accessibility-whitelist">{t("无障碍白名单")}</h3><p>{t("开启后仅允许名单内应用，修改后需保存")}</p></div>
        </div>
        <label className="toggle-row">
          <span><strong>{t("启用无障碍白名单限制")}</strong><small>{t("关闭不会清空已有列表，保存后生效；若已设置密码需先验证")}</small></span>
          <input type="checkbox" role="switch" aria-label={t("启用无障碍白名单限制")}
            checked={whitelistEnabledDraft} disabled={busy !== null}
            onChange={event => setEditedWhitelistEnabled(event.target.checked === savedWhitelistEnabled ? undefined : event.target.checked)} />
        </label>
        <p className="settings-note" role="status">
          {accessibility.whitelistEnabled === false ? t("当前生效：白名单限制已关闭") : t("当前生效：白名单限制已开启")}
        </p>
        <p className="settings-note">
          {t("本应用（{0}）始终在白名单中，无需重复添加", accessibility.alwaysAllowedPackages.length ? accessibility.alwaysAllowedPackages.join("、") : t("未配置"))}
        </p>
        <ApplicationPicker bridge={runtimeBridge} disabled={busy !== null}
          selected={[...new Set(accessibilityDraft.split(/[\n,]/u).map(value => value.trim()).filter(Boolean))]}
          onChange={packages => editPackages(packages.join('\n'))} />
        <label className="field">
          <span>{t("目标应用包名（每行一个，数量不限）")}</span>
          <textarea
            value={accessibilityDraft}
            onChange={event => editPackages(event.target.value)}
            rows={Math.min(8, Math.max(3, accessibility.allowedPackages.length + 2))}
            spellCheck={false}
            placeholder="com.example.reader\ncom.example.notes"
            aria-label={t("目标应用包名")}
          />
        </label>
        {accessibility.passwordConfigured && (
          <label className="field">
            <span>{t("验证密码（修改白名单需要）")}</span>
            <input
              ref={whitelistPassword}
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
              aria-label={t("修改白名单的验证密码")}
            />
          </label>
        )}
        <div className="settings-inline-actions">
          <button className="button button-secondary" type="button" onClick={saveAccessibilityDraft} disabled={busy !== null}>
            <Save size={18} />{t("保存白名单")}
          </button>
          <button className="button button-secondary" type="button" onClick={onOpenAccessibilitySettings} disabled={busy !== null}>
            <ExternalLink size={18} />{t("打开系统无障碍设置")}
          </button>
        </div>
        <p className="settings-note">{t("当前白名单：{0}", accessibility.allowedPackages.length ? accessibility.allowedPackages.join("、") : t("未配置"))}</p>
      </div>
      <div className="settings-subsection" aria-labelledby="accessibility-password-settings">
        <div className="section-title section-title-action">
          <span className="section-icon"><KeyRound size={19} /></span>
          <div>
            <h3 id="accessibility-password-settings">{t("白名单验证密码")}</h3>
            <p>{t("开启后，每次修改白名单均需输入密码验证")}</p>
          </div>
          <span className={`status-chip ${accessibility.passwordConfigured ? 'success' : ''}`}>
            {accessibility.passwordConfigured ? t("已设置") : t("未设置")}
          </span>
        </div>
        <p className="settings-note">
          {t("仅以哈希形式保存在本机；忘记密码可通过系统锁屏验证重置，不会清空名单")}
        </p>
        {accessibility.passwordConfigured && (
          <label className="field">
            <span>{t("当前密码")}</span>
            <ApiKeyInput
              value={passwordDraft.current}
              onValueChange={value => setPasswordDraft(draft => ({ ...draft, current: value }))}
              maxLength={64}
              ariaLabel={t("当前验证密码")}
            />
          </label>
        )}
        <label className="field">
          <span>{t("新密码（6 到 64 个字符）")}</span>
          <ApiKeyInput
            value={passwordDraft.next}
            onValueChange={value => setPasswordDraft(draft => ({ ...draft, next: value }))}
            maxLength={64}
            ariaLabel={t("新验证密码")}
          />
        </label>
        <label className="field">
          <span>{t("再次输入新密码")}</span>
          <ApiKeyInput
            value={passwordDraft.confirm}
            onValueChange={value => setPasswordDraft(draft => ({ ...draft, confirm: value }))}
            maxLength={64}
            ariaLabel={t("确认新验证密码")}
          />
        </label>
        <div className="settings-inline-actions">
          <button className="button button-secondary" type="button" onClick={submitAccessibilityPassword} disabled={busy !== null}>
            <Save size={18} />{accessibility.passwordConfigured ? t("修改密码") : t("设置密码")}
          </button>
          {accessibility.passwordConfigured && (
            <>
              <button
                className="button button-secondary"
                type="button"
                disabled={busy !== null || passwordDraft.current === ''}
                onClick={() => {
                  clearWhitelistPassword()
                  onClearAccessibilityPassword(passwordDraft.current)
                  setPasswordDraft({ current: '', next: '', confirm: '' })
                }}
              >
                <Trash2 size={18} />{t("清除密码")}
              </button>
              <button
                className="button button-secondary"
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  clearWhitelistPassword()
                  onResetAccessibilityPassword()
                  setPasswordDraft({ current: '', next: '', confirm: '' })
                }}
              >
                <ShieldCheck size={18} />{t("用生物识别重置")}
              </button>
            </>
          )}
        </div>
        {passwordMessage !== null && <p className="settings-note" role="alert">{passwordMessage}</p>}
      </div>
    </>
  )
}
