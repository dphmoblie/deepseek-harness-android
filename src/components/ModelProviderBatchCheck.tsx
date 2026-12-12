import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { ListChecks, Loader2, Square } from 'lucide-react'
import { t } from '../i18n'
import { MODEL_PROVIDERS } from '../modelProviders'
import { runtimeBridge } from '../platform/native'
import type { ModelProviderId } from '../platform/types'
import { validateModelCatalogResult } from '../platform/validation'

interface Props {
  providerIds: readonly ModelProviderId[]
  manualBusy: boolean
  onRunningChange: (running: boolean) => void
}

interface CheckResult {
  code: number | 'timeout' | 'dns' | 'tls' | 'missing'
  elapsedMs: number
  modelCount: number | null
}

// 无 HTTP 响应的错误没有细分状态码，只认原生侧的完整固定提示，绝不截取或转发异常文本。
function resultCode(status: number, message: string): CheckResult['code'] {
  if (status !== 0) return status
  switch (message) {
    case '网络连接超时 (5000ms)': return 'timeout'
    case '无法解析主机名，请检查网络或域名': return 'dns'
    case 'SSL/TLS 证书校验失败': return 'tls'
    case '未提供 API Key 且本机未保存该供应商凭据': return 'missing'
    default: return 0
  }
}

/** 获取目录和测试连接访问同一端点。每家只查一次，由原生侧在固定地址使用已保存的凭据。 */
async function checkCatalog(providerId: ModelProviderId): Promise<CheckResult> {
  const start = performance.now()
  const elapsed = () => Math.max(0, Math.round(performance.now() - start))
  try {
    const { ok, status, latencyMs, models, message } = validateModelCatalogResult(
      await runtimeBridge.listModelCatalog({ providerId }),
    )
    // 目录已校验并按 ID 去重，空响应或失败都不能推断上游有零个模型。
    return {
      code: resultCode(status, message),
      elapsedMs: latencyMs || elapsed(),
      modelCount: ok && status >= 200 && status < 300 && models.length > 0 ? models.length : null,
    }
  } catch {
    return { code: 0, elapsedMs: elapsed(), modelCount: null }
  }
}

function failureReason(code: CheckResult['code']): string {
  switch (code) {
    case 'timeout': return t('网络连接超时 (5000ms)')
    case 'dns': return t('无法解析主机名，请检查网络或域名')
    case 'tls': return t('SSL/TLS 证书校验失败')
    case 'missing': return t('未提供 API Key 且本机未保存该供应商凭据')
    case 401: return t('401 密钥无效或未授权')
    case 403: return t('403 访问被拒绝或无权限')
    case 404: return t('404 目标端点不存在')
    case 429: return t('429 请求频率超限或配额耗尽')
    default:
      if (code >= 200 && code < 300) return `${t('已连接')} · ${t('上游模型')} ${t('不可用')}`
      return code >= 100 ? `${t('失败')} · HTTP ${code}` : t('连接失败')
  }
}

export function ModelProviderBatchCheck({ providerIds, ...props }: Props) {
  // 以内置名单限定地址、顺序和请求上限；资格变化时卸载旧队列，不把旧结果用于新凭据。
  const providers = MODEL_PROVIDERS.filter(({ id }) => providerIds.includes(id))
  return <BatchRun key={providers.map(({ id }) => id).join(',')} providers={providers} {...props} />
}

type BatchProps = Omit<Props, 'providerIds'> & { providers: typeof MODEL_PROVIDERS }

function BatchRun({ providers, manualBusy, onRunningChange }: BatchProps) {
  const scopeId = useId()
  const active = useRef<{ stopped: boolean } | null>(null)
  const [phase, setPhase] = useState<'idle' | 'running' | 'stopping' | 'cancelled' | 'done'>('idle')
  const [results, setResults] = useState<CheckResult[]>([])
  const running = phase === 'running' || phase === 'stopping'
  const total = providers.length
  const current = providers[results.length]

  useLayoutEffect(() => () => {
    if (active.current === null) return
    active.current = null
    onRunningChange(false)
  }, [onRunningChange])

  const start = async () => {
    if (active.current !== null || manualBusy || total === 0) return
    const run = { stopped: false }
    active.current = run
    onRunningChange(true)
    setResults([])
    setPhase('running')
    for (const { id } of providers) {
      const result = await checkCatalog(id)
      if (active.current !== run) return
      if (run.stopped) break
      setResults(previous => [...previous, result])
    }
    active.current = null
    onRunningChange(false)
    setPhase(run.stopped ? 'cancelled' : 'done')
  }

  const stop = () => {
    if (active.current === null) return
    // 桥不支持中断已发出的请求：丢弃它的结果，等它结束再允许重试，避免重复请求。
    active.current.stopped = true
    setPhase('stopping')
  }

  return <div role="group" aria-label={t('批量检测')}>
    <div className="settings-inline-actions">
      <button className="button button-secondary compact-button" type="button" aria-describedby={scopeId}
        disabled={running || manualBusy || total === 0} onClick={() => void start()}>
        {running ? <Loader2 className="spin" size={16} /> : <ListChecks size={16} />}
        {t('批量检测')} · {t('{0} 个', total)}
      </button>
      {running && <button className="button button-danger-quiet compact-button" type="button"
        disabled={phase === 'stopping'} onClick={stop}>
        <Square size={16} />{phase === 'stopping' ? t('正在停止') : t('停止')}
      </button>}
    </div>
    <p id={scopeId} className="settings-note">
      {t('仅检测本应用已保存密钥的内置供应商，跳过待保存和待清除项。')}
      {!Capacitor.isNativePlatform() && <><br />{t('浏览器预览：示例模型列表（未访问上游）')}</>}
    </p>
    {phase !== 'idle' && <>
      <p className="settings-note" role="status">
        {phase === 'running' && current ? `${t('检测中')} · ${current.label}`
          : phase === 'stopping' ? t('正在停止') : phase === 'cancelled' ? t('已取消') : t('已完成')}
        {' · '}{results.length}/{total}
      </p>
      <div className="progress-track" role="progressbar" aria-label={t('批量检测')}
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={results.length}>
        <span style={{ width: `${results.length / total * 100}%` }} />
      </div>
      {results.length > 0 && <div className="settings-status-list" role="list" aria-label={t('模型连接')}>
        {results.map(({ code, elapsedMs, modelCount }, index) => (
          <div className="settings-status-row" role="listitem" key={providers[index].id}>
            <span>{providers[index].label}</span>
            <strong>
              <span className={`credential-save-status ${modelCount === null ? 'error' : 'success'}`}>
                {modelCount === null ? failureReason(code) : `${t('上游模型')} ${t('{0} 个', modelCount)}`}
              </span>
              {' · '}{t('{0} 毫秒', elapsedMs)}
            </strong>
          </div>
        ))}
      </div>}
    </>}
  </div>
}
