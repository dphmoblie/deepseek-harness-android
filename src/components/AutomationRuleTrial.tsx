import { useEffect, useRef, useState } from 'react'
import { Eraser, FlaskConical, Loader2 } from 'lucide-react'
import { t } from '../i18n'
import { runtimeBridge } from '../platform/native'
import { AUTOMATION_MATCH_LIMITS, AUTOMATION_RULE_LIMITS } from '../platform/types'
import type { AccessibilityAutomationRuleInput, AutomationMatchResult, RuntimeBridge } from '../platform/types'
import { assertAutomationMatchRequest, validateAutomationMatchResult } from '../platform/validation'

interface TrialProps {
  busy: boolean
  readRule: () => AccessibilityAutomationRuleInput
  onTestMatch?: RuntimeBridge['testAccessibilityAutomationRule']
}

const EMPTY_SAMPLE = {
  activityName: '', text: '', viewId: '', desc: '', className: '',
  width: '0', height: '0', clickable: true, enabled: true, editable: false,
}

const MESSAGES: Record<AutomationMatchResult['code'], string> = {
  MATCHED: '样本匹配。未执行动作。',
  CLICK_CENTER_FALLBACK: '样本匹配，但节点不可点击。匹配器建议点击中心，未执行动作。',
  RULE_DISABLED: '规则已停用',
  ACTIVITY_UNKNOWN: '规则限制了 Activity，样本缺少 Activity 名称。',
  ACTIVITY_NOT_ALLOWED: '样本 Activity 不在规则白名单内。',
  ACTIVITY_EXCLUDED: '样本 Activity 命中规则黑名单。',
  MATCH_DELAY_PENDING: '规则设有匹配延迟，本次不等待或重试。',
  NODE_NOT_FOUND: '样本节点未同时满足所有选择器。',
  UNSUPPORTED_PATTERN: '试运行不支持此 Activity 正则，请使用简单的类名或通配模式。',
  INVALID_INPUT: '无法试运行，请检查规则和样本的格式与长度。',
  UNAVAILABLE: '原生匹配器暂不可用，未执行动作。',
}

/** 输入只在试运行区暂存，不并入规则、设置表单或已保存的数据。 */
export function AutomationRuleTrial({ busy, readRule, onTestMatch = runtimeBridge.testAccessibilityAutomationRule }: TrialProps) {
  const [sample, setSample] = useState(EMPTY_SAMPLE)
  const [outcome, setOutcome] = useState<AutomationMatchResult['code'] | 'pending' | null>(null)
  const pending = useRef<number | undefined>(undefined)

  // 只接受当前快照的回执。改动规则、样本、开始保存或卸载都会使未完成的请求失效。
  useEffect(() => {
    setOutcome(null)
    return () => {
      window.clearTimeout(pending.current)
      pending.current = undefined
    }
  }, [readRule, sample, busy])

  const run = async () => {
    if (busy || pending.current !== undefined) return
    let request
    try {
      const rule = readRule()
      const dimension = (raw: string) => /^\d{1,5}$/u.test(raw) ? Number(raw) : NaN
      request = assertAutomationMatchRequest({
        packageName: rule.packageName,
        rule,
        sample: {
          activityName: sample.activityName || undefined,
          text: sample.text || undefined,
          viewId: sample.viewId || undefined,
          desc: sample.desc || undefined,
          className: sample.className || undefined,
          width: dimension(sample.width), height: dimension(sample.height),
          clickable: sample.clickable, enabled: sample.enabled, editable: sample.editable,
        },
      })
    } catch {
      setOutcome('INVALID_INPUT')
      return
    }

    setOutcome('pending')
    const timeout = window.setTimeout(() => {
      pending.current = undefined
      setOutcome('UNAVAILABLE')
    }, 5000)
    pending.current = timeout
    try {
      const result = validateAutomationMatchResult(await onTestMatch(request))
      if (pending.current === timeout) setOutcome(result.code)
    } catch {
      if (pending.current === timeout) setOutcome('UNAVAILABLE')
    } finally {
      if (pending.current === timeout) {
        window.clearTimeout(timeout)
        pending.current = undefined
      }
    }
  }

  const hasNode = [sample.text, sample.viewId, sample.desc, sample.className].some(value => value.trim() !== '')
  const fields = [
    ['text', t('文本')], ['viewId', t('视图 ID')], ['desc', t('描述')], ['className', t('类名')],
    ['activityName', 'Activity'], ['width', t('宽度（像素）')], ['height', t('高度（像素）')],
  ] as const
  const flags = [
    ['clickable', t('是否可点击')], ['enabled', t('是否已启用')], ['editable', t('是否可编辑')],
  ] as const

  return (
    <details className="automation-rule-more">
      <summary>{t('匹配试运行')}</summary>
      <fieldset className="automation-rule-group" disabled={busy}>
        <legend>{t('模拟节点')}</legend>
        <p className="automation-rule-hint">
          {t('只匹配手填样本，不读取屏幕、不保存、不执行动作。结果不代表真实页面会触发规则。')}
        </p>
        <div className="automation-rule-grid">
          {fields.map(([key, label]) => {
            const size = key === 'width' || key === 'height'
            return (
              <label key={key} className="field automation-rule-field">
                <span>{label}</span>
                <input type="text" autoComplete="off" spellCheck={false} inputMode={size ? 'numeric' : 'text'}
                  aria-label={t('样本 · {0}', label)} value={sample[key]}
                  maxLength={size ? 5 : AUTOMATION_RULE_LIMITS.maxStringChars}
                  onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
                  onChange={event => setSample({ ...sample, [key]: event.target.value })} />
                {size && <small className="automation-rule-hint">{t('范围 {0} 到 {1}', 0, AUTOMATION_MATCH_LIMITS.size.max)}</small>}
              </label>
            )
          })}
          {flags.map(([key, label]) => (
            <label className="toggle-row" key={key}>
              <span><strong>{label}</strong></span>
              <input type="checkbox" role="switch" aria-label={t('样本 · {0}', label)} checked={sample[key]}
                onChange={event => setSample({ ...sample, [key]: event.target.checked })} />
            </label>
          ))}
        </div>
        {!hasNode && <p className="automation-rule-hint">{t('样本的文本、视图 ID、描述或类名至少填一项。')}</p>}
        <div className="automation-rule-actions">
          <button type="button" className="button button-secondary compact-button"
            disabled={busy || !hasNode || outcome === 'pending'} onClick={() => void run()}>
            {outcome === 'pending' ? <Loader2 className="spin" size={18} /> : <FlaskConical size={18} />}
            {outcome === 'pending' ? t('正在测试…') : t('测试匹配')}
          </button>
          <button type="button" className="button button-secondary compact-button" onClick={() => setSample(EMPTY_SAMPLE)}>
            <Eraser size={18} />{t('清空样本')}
          </button>
        </div>
        {outcome && outcome !== 'pending' && <p className="settings-note" role="status">{t(MESSAGES[outcome])}</p>}
      </fieldset>
    </details>
  )
}
