import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildFeedbackBundle,
  clearClientIncidents,
  formatClientIncidentsText,
  getClientIncidentCount,
  mergeIncidentLogs,
  recordBreadcrumb,
  recordBusyBlocked,
  recordNavigation,
  registerClientDiagnosticSink,
  reportClientIncident,
  resetClientDiagnosticsForTest,
  scrubDiagnosticText,
} from './clientDiagnostics'
import type { DiagnosticLogState, RuntimeSettings, RuntimeState } from './platform/types'

const sampleRuntime: RuntimeState = {
  phase: 'ready',
  architecture: 'arm64-v8a',
  installedVersion: '2026.08.17',
  updateAvailable: false,
  downloadedBytes: 0,
  totalBytes: 0,
  runnerAvailable: true,
}

const sampleSettings: RuntimeSettings = {
  manifestUrl: '',
  manifestSha256: '',
  keepScreenAwake: true,
  terminalFontSize: 14,
  configuredModelProviders: ['deepseek'],
  pageNetworkAccess: 'app',
}

const sampleDiagnostic: DiagnosticLogState = {
  enabled: true,
  retentionDays: 3,
  includeHarnessLog: true,
  harnessLogAvailable: false,
  incidentLogAvailable: true,
  fileCount: 1,
  totalBytes: 256,
  lastEntryAtMillis: 1_700_000_000_000,
}

describe('clientDiagnostics', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetClientDiagnosticsForTest()
  })

  it('彻底脱敏密钥、Bearer 令牌、查询参数密钥、JWT 与手机私有路径', () => {
    const sample = `sk-${'x'.repeat(20)}`
    const raw = [
      'Authorization: Bearer secret-token-value-1234',
      `key=${sample}`,
      'https://user:pass@example.com/v1?api_key=mysecret&x=1',
      'jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc12345',
      'path=/data/user/0/io.deepseekharness.mobile/files/secret.json',
      'sdcard=/storage/emulated/0/Documents/private.txt',
      'pipe|break\nline',
    ].join(' ')

    const scrubbed = scrubDiagnosticText(raw, 400)
    expect(scrubbed).not.toContain('secret-token-value-1234')
    expect(scrubbed).not.toContain(sample)
    expect(scrubbed).not.toContain('user:pass')
    expect(scrubbed).not.toContain('mysecret')
    expect(scrubbed).not.toContain('eyJhbGciOiJIUzI1NiJ9')
    expect(scrubbed).not.toContain('/data/user/0/')
    expect(scrubbed).not.toContain('/storage/emulated/0/')
    expect(scrubbed).not.toContain('|')
    expect(scrubbed).not.toContain('\n')
    expect(scrubbed).toContain('<redacted')
    expect(scrubbed).toContain('<path>')
  })

  it('记录前端异常并附带最近界面操作轨迹，同时对短时间重复突发去重', () => {
    const sink = vi.fn().mockResolvedValue(undefined)
    registerClientDiagnosticSink(sink)

    recordNavigation('conversation', 'settings')
    recordBreadcrumb('click', '打开对话')
    reportClientIncident({
      event: 'UI_ERROR',
      level: 'ERROR',
      source: 'shell',
      code: 'REACT_RENDER_CRASH',
      component: 'error_boundary',
      action: 'render',
      detail: 'TypeError: boom with sk-abcdefghijklmnop',
    })
    // 同一签名 1 秒内重复上报会被防抖吞掉，避免刷爆存储与原生桥。
    reportClientIncident({
      event: 'UI_ERROR',
      level: 'ERROR',
      source: 'shell',
      code: 'REACT_RENDER_CRASH',
      component: 'error_boundary',
      action: 'render',
      detail: 'duplicate burst',
    })

    expect(getClientIncidentCount()).toBe(1)
    expect(sink).toHaveBeenCalledTimes(1)
    const text = formatClientIncidentsText()
    expect(text).toContain('code=REACT_RENDER_CRASH')
    expect(text).toContain('trail=nav:conversation -> settings > click:打开对话')
    expect(text).not.toContain('sk-abcdefghijklmnop')
  })

  it('recordBusyBlocked 记录被繁忙锁静默拦截的交互', () => {
    recordBusyBlocked('open_harness', 'install')
    const text = formatClientIncidentsText()
    expect(text).toContain('code=UI_INTERACTION_BLOCKED')
    expect(text).toContain('component=shell_action')
    expect(text).toContain('action=open_harness')
    expect(text).toContain('busy=install')
  })

  it('mergeIncidentLogs 合并原生与前端记录并按近似时间（含跨秒边界）与签名去重', () => {
    const nativeText = [
      '2026-09-12T10:00:01.100Z|ERROR|session|code=LLM_PAYMENT_REQUIRED|status=402|detail=balance empty',
      '2026-09-12T10:00:05.043965Z|ERROR|bridge|code=URL_HOST_NOT_ALLOWED|component=native_bridge|action=checkruntimeupdate|detail=blocked',
    ].join('\n')
    const localText = [
      // 跨秒边界（.998Z 与 .043965Z 相差 46ms），同一事件应去重为一条。
      '2026-09-12T10:00:04.998Z|ERROR|bridge|code=URL_HOST_NOT_ALLOWED|component=native_bridge|action=checkruntimeupdate|elapsed_ms=645|detail=blocked',
      '2026-09-12T10:00:09.000Z|WARN|shell|code=UI_DEAD_CLICK|component=ui_control|action=dead_click|detail=stuck',
    ].join('\n')

    const merged = mergeIncidentLogs(nativeText, localText)
    const lines = merged.split('\n').filter(Boolean)
    expect(lines).toHaveLength(3)
    expect(merged).toContain('LLM_PAYMENT_REQUIRED')
    expect(merged).toContain('UI_DEAD_CLICK')
  })

  it('buildFeedbackBundle 生成面向新手的一键脱敏排障摘要并附带自动判读结论', () => {
    recordNavigation('conversation', 'settings-diagnostics-log')
    const bundle = buildFeedbackBundle({
      appVersion: '0.5.0 (50)',
      language: 'zh-CN',
      theme: 'light',
      runtime: sampleRuntime,
      settings: sampleSettings,
      diagnostic: sampleDiagnostic,
      incidentText: '2026-09-12T10:00:01Z|ERROR|session|code=LLM_PAYMENT_REQUIRED|status=402|detail=sk-secretkey1234567890',
      harnessTailText: 'Error: 402 Payment Required Bearer topsecret999',
    })

    expect(bundle).toContain('DeepSeek Harness Android 问题反馈包')
    expect(bundle).toContain('0.5.0 (50)')
    expect(bundle).toContain('模型账号余额不足或额度已用完')
    expect(bundle).toContain('conversation -> settings-diagnostics-log')
    expect(bundle).not.toContain('sk-secretkey1234567890')
    expect(bundle).not.toContain('topsecret999')
  })

  it('clearClientIncidents 清空内存与 localStorage 中的异常记录', () => {
    reportClientIncident({ code: 'UI_UNCAUGHT_ERROR', detail: 'oops' })
    expect(getClientIncidentCount()).toBe(1)
    clearClientIncidents()
    expect(getClientIncidentCount()).toBe(0)
    expect(formatClientIncidentsText()).toBe('')
  })
})
