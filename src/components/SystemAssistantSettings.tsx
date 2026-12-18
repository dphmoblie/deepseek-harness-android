import { Bot, CheckCircle2, ChevronRight, ExternalLink, PanelsTopLeft, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { runtimeBridge } from '../platform/native'
import type { OverlayBallState, SystemAssistantStatus } from '../platform/types'
import './SystemAssistantSettings.css'

const STATUS_LABELS: Record<SystemAssistantStatus, string> = {
  default: '已设为默认', other: '未设为默认', unknown: '暂时无法确认', unavailable: '系统未提供助理角色', browser: '仅限安卓设备',
}

interface Props {
  running: boolean
  overlay: OverlayBallState | null
  onOpenOverlay: () => void
}

export function SystemAssistantSettings({ running, overlay, onOpenOverlay }: Props) {
  const [status, setStatus] = useState<SystemAssistantStatus | null>(null)
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const revision = useRef(0)
  const refresh = useCallback(() => {
    if (document.visibilityState === 'hidden') return
    const read = ++revision.current
    // 厂商设置页返回时可能同时触发可见性和焦点变化，旧读数不得覆盖新结果。
    void runtimeBridge.getSystemAssistantState().then(
      next => {
        if (read !== revision.current) return
        setStatus(next)
        if (next === 'default') setFailed(false)
      },
      () => { if (read === revision.current) setStatus('unknown') },
    )
  }, [])

  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      revision.current += 1
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [refresh])

  const open = async () => {
    if (opening || status === null || status === 'browser') return
    setOpening(true)
    setFailed(false)
    try {
      // 这里只负责跳转。用户可能取消或改选其他应用，结果以回到前台后的系统读数为准。
      await runtimeBridge.openSystemAssistantSettings()
    } catch {
      setFailed(true)
    } finally {
      setOpening(false)
    }
  }

  const selected = status === 'default'
  const windowReady = overlay?.enabled && overlay.canDrawOverlays && overlay.serviceActive
  return <>
    <section className="settings-section assistant-settings" aria-labelledby="assistant-default">
      <div className="section-title">
        <span className="section-icon"><Bot size={21} /></span>
        <div>
          <h2 id="assistant-default">{t('默认智能助理')}</h2>
          <p>{t('在系统的「数字助理应用」中选择 DeepSeek Harness。')}</p>
        </div>
      </div>
      <div className="assistant-selection">
        <span role="status" className={`status-chip${selected ? ' success' : ''}`}>
          {selected && <CheckCircle2 size={15} aria-hidden="true" />}
          {status === null ? t('正在检查') : t(STATUS_LABELS[status])}
        </span>
        {status !== 'browser' && <button type="button" className="icon-button" aria-label={t('刷新')} onClick={refresh}>
          <RefreshCw size={17} />
        </button>}
      </div>
      {status !== 'browser' && <button type="button" className={`button ${selected ? 'button-secondary' : 'button-primary'}`}
        disabled={opening || status === null} onClick={() => void open()}>
        <ExternalLink size={17} />
        {opening ? t('正在打开系统设置…') : selected ? t('更改默认助理') : t('前往系统设置选择助理')}
      </button>}
      {failed && <p role="alert" className="status-text-error">{t('无法打开选择页，请在系统设置中搜索「默认应用」或「数字助理」。')}</p>}
      <p className="settings-note">{t('可用手势和电源键快捷方式由手机系统决定。唤醒时不会读取当前屏幕或开启麦克风。')}</p>
    </section>
    <section className="settings-section assistant-settings" aria-labelledby="assistant-window">
      <div className="section-title">
        <span className="section-icon"><PanelsTopLeft size={20} /></span>
        <div>
          <h2 id="assistant-window">{t('唤醒对话小窗')}</h2>
          <p>{t('本机服务和悬浮球都在运行时，唤醒会打开小窗。其他情况下会回到已有对话或启动器。')}</p>
        </div>
      </div>
      <div className="settings-status-row"><span>{t('本机服务')}</span><strong>{running ? t('运行中') : t('未运行')}</strong></div>
      <button type="button" className="settings-status-row assistant-link" onClick={onOpenOverlay}>
        <span>{t('后台保活与悬浮球')}</span>
        <strong>{!overlay ? t('暂时无法确认') : windowReady ? t('运行中') : !overlay.enabled ? t('未开启') : t('未运行')}</strong>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      <p className="settings-note">{t('任务成功完成后，球旁会显示 3 秒提示。')}</p>
    </section>
  </>
}
