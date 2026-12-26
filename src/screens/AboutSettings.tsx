import { useEffect, useState } from 'react'
import { Bug, Check, Copy, ExternalLink, FileText, MessageSquare, RefreshCw, ShieldCheck } from 'lucide-react'
import { t } from '../i18n'
import { copyPlainText } from '../platform/clipboard'
import { runtimeBridge } from '../platform/native'
import type { RuntimeState } from '../platform/types'
import { PHASE_META } from '../ui/phaseMeta'

const ARCHITECTURES = new Set(['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86', 'riscv64'])

// 反馈文本可能离开设备。只接受发布版本和日期版本，不复制自定义标识、路径或构建描述。
function releaseVersion(value: unknown): string | null {
  return typeof value === 'string' && /^\d{1,4}\.\d{1,3}\.\d{1,4}(?:-mobile-\d{1,9})?$/u.test(value) ? value : null
}

interface AboutSettingsProps {
  runtime: Pick<RuntimeState, 'phase' | 'architecture' | 'installedVersion'>
  onOpenDisclaimer: () => void
  onOpenAutomationDisclaimer: () => void
  onOpenDiagnostics?: () => void
}

export function AboutSettings({ runtime, onOpenDisclaimer, onOpenAutomationDisclaimer, onOpenDiagnostics }: AboutSettingsProps) {
  const [attempt, setAttempt] = useState(0)
  const [app, setApp] = useState<string | null>()
  const [copyResult, setCopyResult] = useState<{ text: string; ok: boolean } | null>(null)
  const [copying, setCopying] = useState(false)

  useEffect(() => {
    // 只读本地版本。桥接无回包也不能阻止查看条款或复制其余已知字段。
    let active = true
    const timer = window.setTimeout(() => {
      active = false
      setApp(null)
    }, 8_000)
    void runtimeBridge.getAppUpdateLocalState().then(state => {
      if (!active) return
      const version = releaseVersion(state.installedVersion)
      const code = state.installedVersionCode
      setApp(version && Number.isSafeInteger(code) && code > 0 && code <= 2_100_000_000 ? `${version} (${code})` : null)
    }).catch(() => {
      if (active) setApp(null)
    }).finally(() => window.clearTimeout(timer))
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [attempt])

  const unknown = t('未知')
  const rows = [
    [t('当前应用'), app ?? unknown],
    [t('运行时版本'), runtime.phase === 'not-installed' ? t('未安装') : releaseVersion(runtime.installedVersion) ?? unknown],
    [t('架构'), ARCHITECTURES.has(runtime.architecture) ? runtime.architecture : unknown],
    [t('运行时状态'), Object.prototype.hasOwnProperty.call(PHASE_META, runtime.phase) ? t(PHASE_META[runtime.phase].label) : unknown],
  ]
  const text = rows.map(([label, value]) => `${label}: ${value}`).join('\n')
  const copied = copyResult?.text === text ? copyResult.ok : undefined
  const copySummary = async () => {
    setCopying(true)
    try {
      await copyPlainText(text)
      setCopyResult({ text, ok: true })
    } catch {
      setCopyResult({ text, ok: false })
    } finally {
      setCopying(false)
    }
  }

  return <>
    <section className="settings-section" aria-labelledby="feedback-title">
      <div className="section-title">
        <span className="section-icon"><MessageSquare size={19} /></span>
        <div>
          <h2 id="feedback-title">{t('问题反馈')}</h2>
          <p>{t('提交问题时建议附上版本号与复现步骤，分享日志前请确认不含敏感信息')}</p>
        </div>
      </div>
      <div className="settings-status-list" style={{ userSelect: 'text', WebkitUserSelect: 'text' }}>
        {rows.map(([label, value], index) => (
          <div className="settings-status-row" key={label}>
            <span>{label}</span><strong>{index === 0 && app === undefined ? t('正在读取应用版本…') : value}</strong>
          </div>
        ))}
      </div>
      <div className="settings-inline-actions">
        <button className="button button-secondary" type="button" disabled={copying || app === undefined} onClick={() => void copySummary()}>
          {copied ? <Check size={18} /> : <Copy size={18} />}{t('复制环境摘要')}
        </button>
        {app === null && <button className="button button-secondary" type="button" onClick={() => {
          setApp(undefined)
          setCopyResult(null)
          setAttempt(previous => previous + 1)
        }}><RefreshCw size={18} />{t('重试')}</button>}
      </div>
      {copied !== undefined && <p role="status" className="settings-note">{copied ? t('已复制') : t('复制失败，请长按选择文本后复制')}</p>}
      <div className="settings-status-list">
        <div className="settings-status-row">
          <span>QQ {t('交流群')}</span>
          <strong style={{ fontVariantNumeric: 'tabular-nums', userSelect: 'text', WebkitUserSelect: 'text' }}>1108895375</strong>
        </div>
      </div>
      <div className="settings-inline-actions">
        {onOpenDiagnostics !== undefined && (
          <button className="button button-primary" type="button" onClick={onOpenDiagnostics}>
            <Bug size={18} />{t('前往日志与一键反馈')}
          </button>
        )}
        <a className="button button-secondary" href="https://github.com/dphmoblie/deepseek-harness-android/issues" target="_blank" rel="noopener noreferrer">
          <ExternalLink size={18} />{t('前往 GitHub 提交反馈')}
        </a>
      </div>
    </section>
    <section className="settings-section" aria-labelledby="legal-notices-title">
      <div className="section-title">
        <span className="section-icon"><FileText size={19} /></span>
        <div>
          <h2 id="legal-notices-title">{t('条款与使用说明')}</h2>
          <p>{t('集中查看应用免责条款与无障碍自动化说明')}</p>
        </div>
      </div>
      <div className="settings-inline-actions">
        <button className="button button-secondary" type="button" onClick={onOpenDisclaimer}>
          <FileText size={18} />{t('查看免责条款')}
        </button>
        <button className="button button-secondary" type="button" onClick={onOpenAutomationDisclaimer}>
          <ShieldCheck size={18} />{t('查看自动化使用说明')}
        </button>
      </div>
    </section>
  </>
}
