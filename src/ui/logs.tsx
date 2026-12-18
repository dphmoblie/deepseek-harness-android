/**
 * 日志展示：文本渲染、窗口选择与两块折叠面板（运行日志 / 诊断日志）。
 *
 * 从 `App.tsx` 整体搬出：这些组件只吃 `load*` 回调与类型，不读外壳状态。
 * `LogText` 同时被自检面板复用，所以集中放在这里，避免自检面板反向 import 外壳。
 * 正文零改动。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bug, CheckCircle2, ChevronDown, ChevronUp, Copy, HelpCircle, Loader2, RefreshCw, ScrollText, Sparkles, X } from 'lucide-react'
import {
  buildFeedbackBundle,
  formatClientIncidentsText,
  getClientIncidentCount,
  mergeIncidentLogs,
  subscribeClientIncidents,
} from '../clientDiagnostics'
import { readLogInsights } from '../logInsights'
import { copyPlainText } from '../platform/clipboard'
import { triggerHaptic } from '../platform/haptics'
import { t } from '../i18n'
import {
  DIAGNOSTIC_LOG_WINDOW_OPTIONS,
  HARNESS_LOG_WINDOW_OPTIONS,
  type DiagnosticLogState,
  type DiagnosticLogText,
  type HarnessLog,
  type RuntimeSettings,
  type RuntimeState,
} from '../platform/types'

/** 读取中为 undefined，失败为 null；占位值只用于初始化输入，不能显示或提交。 */
export type DiagnosticRead = DiagnosticLogState | null | undefined

interface HarnessLogPanelProps {
  /** 读取访客进程输出尾部；只在用户展开区块或切换窗口时调用。 */
  loadHarnessLog: (maxBytes?: number) => Promise<HarnessLog>
}

interface DiagnosticLogPanelProps {
  /** 读取诊断日志尾部窗口，供应用内查看；只在展开或切换窗口时调用。 */
  loadDiagnosticLog: (maxBytes?: number) => Promise<DiagnosticLogText>
}

interface IncidentLogPanelProps {
  /** 读取原生记录的前端/WebView/会话异常尾部，并与本地缓存合并展示。 */
  loadIncidentLog: (maxBytes?: number) => Promise<DiagnosticLogText>
}

interface FeedbackBundleCardProps {
  loadAppVersion?: () => Promise<string | undefined>
  language: string
  theme: string
  runtime: RuntimeState
  settings: RuntimeSettings
  diagnostic: DiagnosticLogState
  loadIncidentLog: (maxBytes?: number) => Promise<DiagnosticLogText>
  loadDiagnosticLog: (maxBytes?: number) => Promise<DiagnosticLogText>
  loadHarnessLog: (maxBytes?: number) => Promise<HarnessLog>
  onOpenNoviceHelp?: () => void
}

/** 窗口字节数的人类可读写法：8 KB / 64 KB / 256 KB。 */
function formatLogWindow(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`
}

/**
 * 一次渲染的最大行数。
 *
 * 日志窗口最大 256 KB，整段铺进 DOM 会拖慢设置页（机型越旧越明显）。
 * 超出时只渲染**最近**的这些行：排障要看的是最后发生了什么，
 * 更早的部分仍然可以复制全文带走。
 */
const LOG_MAX_RENDERED_LINES = 2000

/** 级别判定只用于着色，不改变任何文本内容。 */
const LOG_ERROR_LINE = /(^|[^a-z])(error|fatal|exception|failed|failure|traceback)([^a-z]|$)/i
const LOG_WARN_LINE = /(^|[^a-z])(warn|warning)([^a-z]|$)/i

function logLineClass(line: string): string {
  if (LOG_ERROR_LINE.test(line)) return 'log-line log-line-error'
  if (LOG_WARN_LINE.test(line)) return 'log-line log-line-warn'
  return 'log-line'
}

interface LogTextProps {
  /** 日志正文。可能来自访客进程或原生诊断目录，一律按纯文本渲染。 */
  text: string
  /** 输出容器的 class，供样式与用例定位（例如 `harness-log-output`）。 */
  outputClassName: string
}

/**
 * 日志正文的阅读器：过滤、级别着色、判读提示与复制。
 *
 * 为什么要有过滤与判读：一段 64 KB 的日志靠肉眼翻，用户得到的往往只是「看起来有很多错」。
 * 过滤让用户能盯着一个关键字，判读提示（[readLogInsights]）把已确诊的签名翻译成结论与下一步。
 *
 * 隐私边界：这里只负责显示调用方已经取到的文本。访客输出可能含会话内容，
 * 因此**不落盘、不写诊断日志**；是否随诊断日志导出由诊断页开关控制。渲染一律走文本节点，
 * 绝不用 dangerouslySetInnerHTML —— 内容不是受控文案。
 */
export function LogText({ text, outputClassName }: LogTextProps) {
  const [filter, setFilter] = useState('')
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const copyResetTimer = useRef(0)

  useEffect(() => () => window.clearTimeout(copyResetTimer.current), [])

  const lines = useMemo(() => text.split('\n'), [text])
  const insights = useMemo(() => readLogInsights(text), [text])
  const query = filter.trim().toLowerCase()
  const matched = useMemo(
    () => (query === '' ? lines : lines.filter(line => line.toLowerCase().includes(query))),
    [lines, query],
  )
  const omitted = Math.max(0, matched.length - LOG_MAX_RENDERED_LINES)
  const visible = omitted === 0 ? matched : matched.slice(omitted)

  // 复用终端面板同一套剪贴板实现：不额外引入依赖。
  const copyLog = useCallback(() => {
    if (text === '') return
    void (async () => {
      try {
        await copyPlainText(text)
        triggerHaptic('success')
        setCopied(true)
        setCopyFailed(false)
        window.clearTimeout(copyResetTimer.current)
        copyResetTimer.current = window.setTimeout(() => setCopied(false), 1500)
      } catch {
        triggerHaptic('error')
        setCopyFailed(true)
      }
    })()
  }, [text])

  return (
    <>
      {insights.length > 0 && (
        <div className="log-insights" role="group" aria-label={t("判读提示")}>
          {insights.map(insight => (
            <div className="log-insight" key={insight.id}>
              <strong>{t(insight.title)}</strong>
              <span>{t(insight.meaning)}</span>
              <span className="log-insight-next">{t("下一步：")}{t(insight.nextStep)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="search-control log-filter" role="search" aria-label={t("过滤日志")}>
        <span className="sr-only">{t("过滤日志")}</span>
        <input
          type="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={t("输入关键字，例如 error、plugin、credential")}
          aria-label={t("过滤日志")}
          value={filter}
          onChange={event => setFilter(event.target.value)}
        />
        {filter !== '' && (
          <button className="search-control-clear" type="button" onClick={() => setFilter('')} aria-label={t("清空查找词")}>
            <X size={16} />
          </button>
        )}
      </div>

      <p className="harness-log-state">
        {query === ''
          ? t("共 {0} 行", lines.length)
          : t("匹配 {0} / {1} 行", matched.length, lines.length)}
        {omitted > 0 ? t("，已省略更早的 {0} 行", omitted) : ''}
      </p>

      {matched.length === 0 && <p className="harness-log-state">{t("没有匹配的行")}</p>}

      {matched.length > 0 && (
        <>
          <pre className={`log-output ${outputClassName}`}>
            {visible.map((line, index) => (
              <span className={logLineClass(line)} key={index}>
                {line}
                {index < visible.length - 1 ? '\n' : ''}
              </span>
            ))}
          </pre>
          <div className="settings-inline-actions">
            <button className="button button-secondary" type="button" onClick={copyLog}>
              {copied ? <CheckCircle2 size={18} /> : <Copy size={18} />}
              {copied ? t("已复制") : t("复制")}
            </button>
          </div>
        </>
      )}

      {copyFailed && (
        <p className="harness-log-state" role="alert">{t("复制失败，请长按选择文本后复制")}</p>
      )}
    </>
  )
}

/** 窗口选择器：三档（运行日志）或两档（诊断日志），由调用方给出可选值。 */
export function LogWindowPicker({ options, value, onChange }: {
  options: readonly number[]
  value: number
  onChange: (bytes: number) => void
}) {
  if (options.length < 2) return null
  return (
    <label className="field">
      <span>{t("读取窗口")}</span>
      <select value={value} onChange={event => onChange(Number(event.target.value))}>
        {options.map(bytes => <option key={bytes} value={bytes}>{formatLogWindow(bytes)}</option>)}
      </select>
    </label>
  )
}

/**
 * 「运行日志（最近 8 KB / 64 KB / 256 KB）」折叠区块。
 *
 * 为什么需要它：工具调用失败时界面只显示一句不带栈信息的报错，唯一线索是访客进程
 * 自己打在 stdout/stderr 上的完整输出（异常栈、插件加载报错等）。8 KB 常常只够一段栈，
 * 因此窗口可选：缓冲区按最大档分配，切换窗口只是重新截取尾部。
 *
 * 隐私边界：这段文本来自访客进程，**可能包含会话内容**（工具参数、代码片段等），
 * 因此只在本机界面展示，不写入诊断日志；是否随诊断日志导出由诊断页上方开关控制。
 * 也正因如此，读取是**按需**的：折叠状态下不碰桥接，展开时才去取一次最新尾部。
 */
export function HarnessLogPanel({ loadHarnessLog }: HarnessLogPanelProps) {
  const [open, setOpen] = useState(false)
  const [windowBytes, setWindowBytes] = useState<number>(HARNESS_LOG_WINDOW_OPTIONS[0])
  const [log, setLog] = useState<HarnessLog | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setFailed(false)
    void loadHarnessLog(windowBytes)
      .then(next => { if (!cancelled) setLog(next) })
      .catch(() => {
        // 读取失败时不保留上一次的内容：界面要么显示本次真实结果，要么明确说读不到。
        if (!cancelled) { setLog(null); setFailed(true) }
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    // 折叠回来时丢弃在途结果，避免收起后又被异步写回内容。
    return () => { cancelled = true }
  }, [loadHarnessLog, open, windowBytes])

  const hasText = log !== null && log.available && log.text !== ''

  return (
    <section className="settings-section harness-log-section" aria-labelledby="harness-log-title">
      <button
        className="harness-log-toggle"
        type="button"
        aria-expanded={open}
        aria-controls="harness-log-body"
        onClick={() => setOpen(current => !current)}
      >
        <span className="section-icon"><ScrollText size={19} /></span>
        <span className="harness-log-heading">
          <strong id="harness-log-title">{t("运行日志（最近 {0}）", formatLogWindow(windowBytes))}</strong>
          <small>{t("进程输出尾部，用于排查工具调用失败")}</small>
        </span>
        {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
      </button>

      {/*
        折叠时只保留一个空的隐藏容器：aria-controls 指向的元素始终存在，
        内容与读取都只在展开后发生。
      */}
      <div className="harness-log-body" id="harness-log-body" hidden={!open}>
        {open && (
        <>
          <p className="settings-note">
            {t("仅本机查看，可能包含会话内容；是否随导出由上方开关控制")}
          </p>

          <LogWindowPicker options={HARNESS_LOG_WINDOW_OPTIONS} value={windowBytes} onChange={setWindowBytes} />

          {loading && (
            <p className="harness-log-state"><Loader2 className="spin" size={16} />{t("正在读取运行日志…")}</p>
          )}
          {!loading && failed && (
            <p className="harness-log-state" role="alert">{t("读取运行日志失败，请稍后重试")}</p>
          )}
          {!loading && !failed && log !== null && !log.available && (
            <p className="harness-log-state">{t("当前没有可读取的运行日志")}</p>
          )}
          {!loading && !failed && log !== null && log.available && log.text === '' && (
            <p className="harness-log-state">{t("Harness 进程最近没有输出")}</p>
          )}

          {!loading && !failed && hasText && (
            <LogText text={log.text} outputClassName="harness-log-output" />
          )}
        </>
        )}
      </div>
    </section>
  )
}

/**
 * 「诊断日志（最近 64 KB / 256 KB）」折叠区块。
 *
 * 之前这里只能看计数和导出：出了问题要么把文件分享出去，要么凭计数猜。现在可以直接
 * 在应用内查看正文（受控字段：时间、级别、事件、状态码、计数），并配合判读提示判断。
 *
 * 与导出的区别：查看只读**尾部窗口**、不落盘、不产生文件；导出仍然是全部文件，
 * 用于交给别人排查。正文不含 URL、凭据、终端内容或用户数据，因此读进界面不构成新泄露面。
 */
export function DiagnosticLogPanel({ loadDiagnosticLog }: DiagnosticLogPanelProps) {
  const [open, setOpen] = useState(false)
  const [windowBytes, setWindowBytes] = useState<number>(DIAGNOSTIC_LOG_WINDOW_OPTIONS[0])
  const [log, setLog] = useState<DiagnosticLogText | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setFailed(false)
    void loadDiagnosticLog(windowBytes)
      .then(next => { if (!cancelled) setLog(next) })
      .catch(() => {
        if (!cancelled) { setLog(null); setFailed(true) }
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [loadDiagnosticLog, open, windowBytes])

  const hasText = log !== null && log.text !== ''

  return (
    <section className="settings-section harness-log-section" aria-labelledby="diagnostic-log-title">
      <button
        className="harness-log-toggle"
        type="button"
        aria-expanded={open}
        aria-controls="diagnostic-log-body"
        onClick={() => setOpen(current => !current)}
      >
        <span className="section-icon"><ScrollText size={19} /></span>
        <span className="harness-log-heading">
          <strong id="diagnostic-log-title">{t("诊断日志（最近 {0}）", formatLogWindow(windowBytes))}</strong>
          <small>{t("内部状态码、计数与启动失败原因")}</small>
        </span>
        {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
      </button>

      <div className="harness-log-body" id="diagnostic-log-body" hidden={!open}>
        {open && (
        <>
          <p className="settings-note">
            {t("仅含内部状态码与计数，不含隐私；导出可获取全部文件")}
          </p>

          <LogWindowPicker options={DIAGNOSTIC_LOG_WINDOW_OPTIONS} value={windowBytes} onChange={setWindowBytes} />

          {loading && (
            <p className="harness-log-state"><Loader2 className="spin" size={16} />{t("正在读取诊断日志…")}</p>
          )}
          {!loading && failed && (
            <p className="harness-log-state" role="alert">{t("读取诊断日志失败，请稍后重试")}</p>
          )}
          {!loading && !failed && log !== null && !hasText && (
            <p className="harness-log-state">{t("当前没有可查看的诊断日志；开启采集后重新操作一次即可产生记录。")}</p>
          )}
          {!loading && !failed && hasText && log !== null && (
            <>
              {log.truncated && (
                <p className="harness-log-state">{t("已按窗口截断：这里是最近一段，导出可获取全部内容。")}</p>
              )}
              <LogText text={log.text} outputClassName="diagnostic-log-output" />
            </>
          )}
        </>
        )}
      </div>
    </section>
  )
}

/**
 * 「前端与会话异常（最近 64 KB / 256 KB）」折叠区块。
 *
 * 合并原生持久化 `incidents.log`（捕获 DSH 会话回合/LLM/工具错误、Harness WebView JS/HTTP/WS 报错、
 * 原生桥接异常）与前端本地缓存（含点击无响应、静默阻塞、未捕获 Promise 拒绝），
 * 补齐此前新手遇到前端交互失灵或对话报错却「日志里一片空白」的盲区。
 */
export function IncidentLogPanel({ loadIncidentLog }: IncidentLogPanelProps) {
  const [open, setOpen] = useState(false)
  const [windowBytes, setWindowBytes] = useState<number>(DIAGNOSTIC_LOG_WINDOW_OPTIONS[0])
  const [log, setLog] = useState<DiagnosticLogText | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)
  const [localCount, setLocalCount] = useState(() => getClientIncidentCount())

  useEffect(() => subscribeClientIncidents(() => {
    setLocalCount(getClientIncidentCount())
    if (open) setRefreshToken(token => token + 1)
  }), [open])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setFailed(false)
    void loadIncidentLog(windowBytes)
      .then(next => {
        if (cancelled) return
        const merged = mergeIncidentLogs(next.text, formatClientIncidentsText(windowBytes))
        setLog({ ...next, text: merged })
      })
      .catch(() => {
        if (cancelled) return
        const localOnly = formatClientIncidentsText(windowBytes)
        if (localOnly !== '') {
          setLog({ text: localOnly, maxBytes: windowBytes, totalBytes: localOnly.length, truncated: false })
        } else {
          setLog(null)
          setFailed(true)
        }
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [loadIncidentLog, open, windowBytes, refreshToken])

  const hasText = log !== null && log.text.trim() !== ''

  return (
    <section className="settings-section harness-log-section" aria-labelledby="incident-log-title">
      <button
        className="harness-log-toggle"
        type="button"
        aria-expanded={open}
        aria-controls="incident-log-body"
        onClick={() => setOpen(current => !current)}
      >
        <span className="section-icon"><Bug size={19} /></span>
        <span className="harness-log-heading">
          <strong id="incident-log-title">
            {t("前端与会话异常（最近 {0}）", formatLogWindow(windowBytes))}
            {localCount > 0 ? ` · ${localCount}` : ''}
          </strong>
          <small>{t("会话报错、页面脚本、接口异常与无响应交互记录")}</small>
        </span>
        {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
      </button>

      <div className="harness-log-body" id="incident-log-body" hidden={!open}>
        {open && (
          <>
            <p className="settings-note">
              {t("已自动脱敏密钥、令牌与隐私路径，不含对话正文；导出诊断日志时会自动附带。")}
            </p>

            <div className="incident-log-toolbar">
              <LogWindowPicker options={DIAGNOSTIC_LOG_WINDOW_OPTIONS} value={windowBytes} onChange={setWindowBytes} />
              <button
                className="button button-secondary"
                type="button"
                disabled={loading}
                onClick={() => setRefreshToken(token => token + 1)}
              >
                <RefreshCw size={15} className={loading ? 'spin' : undefined} />
                {t("刷新")}
              </button>
            </div>

            {loading && (
              <p className="harness-log-state"><Loader2 className="spin" size={16} />{t("正在读取异常记录…")}</p>
            )}
            {!loading && failed && (
              <p className="harness-log-state" role="alert">{t("读取异常记录失败，请稍后重试")}</p>
            )}
            {!loading && !failed && log !== null && !hasText && (
              <p className="harness-log-state">{t("当前没有记录到前端、WebView 或会话异常。")}</p>
            )}
            {!loading && !failed && hasText && log !== null && (
              <>
                {log.truncated && (
                  <p className="harness-log-state">{t("已按窗口截断：这里是最近一段，导出可获取全部内容。")}</p>
                )}
                <LogText text={log.text} outputClassName="incident-log-output" />
              </>
            )}
          </>
        )}
      </div>
    </section>
  )
}

/**
 * 面向新手的一键排障反馈包卡片。
 *
 * 一次点击即可采集版本/运行状态/最近操作轨迹/会话与前端异常/自动初判结论并复制到剪贴板，
 * 同时直接在界面里展示命中的中文排障建议，让新手「先看懂、发得出」。
 */
export function FeedbackBundleCard({
  loadAppVersion,
  language,
  theme,
  runtime,
  settings,
  diagnostic,
  loadIncidentLog,
  loadDiagnosticLog,
  loadHarnessLog,
  onOpenNoviceHelp,
}: FeedbackBundleCardProps) {
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const [detectedInsights, setDetectedInsights] = useState<ReturnType<typeof readLogInsights>>([])
  const [inspected, setInspected] = useState(false)
  const copyTimer = useRef(0)

  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  const copyBundle = useCallback(() => {
    setBusy(true)
    setFailed(false)
    void (async () => {
      try {
        const [appVersion, incidentRes, diagRes, harnessRes] = await Promise.all([
          loadAppVersion ? loadAppVersion().catch(() => undefined) : Promise.resolve(undefined),
          loadIncidentLog(128 * 1024).catch(() => ({ text: '', maxBytes: 128 * 1024, totalBytes: 0, truncated: false })),
          loadDiagnosticLog(128 * 1024).catch(() => ({ text: '', maxBytes: 128 * 1024, totalBytes: 0, truncated: false })),
          diagnostic.includeHarnessLog
            ? loadHarnessLog(32 * 1024).catch(() => ({ available: false, text: '', maxBytes: 32 * 1024 }))
            : Promise.resolve({ available: false, text: '', maxBytes: 32 * 1024 }),
        ])
        const mergedIncidents = mergeIncidentLogs(incidentRes.text, formatClientIncidentsText(128 * 1024))
        const combinedText = [mergedIncidents, diagRes.text, harnessRes.available ? harnessRes.text : ''].filter(Boolean).join('\n')
        const insights = readLogInsights(combinedText)
        setDetectedInsights(insights)
        setInspected(true)

        const bundle = buildFeedbackBundle({
          appVersion,
          language,
          theme,
          runtime,
          settings,
          diagnostic,
          incidentText: mergedIncidents,
          diagnosticText: diagRes.text,
          harnessTailText: harnessRes.available ? harnessRes.text : '',
        })
        await copyPlainText(bundle)
        triggerHaptic('success')
        setCopied(true)
        window.clearTimeout(copyTimer.current)
        copyTimer.current = window.setTimeout(() => setCopied(false), 2400)
      } catch {
        triggerHaptic('error')
        setFailed(true)
      } finally {
        setBusy(false)
      }
    })()
  }, [diagnostic, language, loadAppVersion, loadDiagnosticLog, loadHarnessLog, loadIncidentLog, runtime, settings, theme])

  return (
    <section className="settings-section feedback-bundle-card" aria-labelledby="feedback-bundle-title">
      <div className="section-header">
        <span className="section-icon"><Sparkles size={19} /></span>
        <div>
          <h2 id="feedback-bundle-title">{t("一键生成问题反馈包")}</h2>
          <p>{t("遇到卡死、点不动或对话报错时，一键汇总版本、操作轨迹与脱敏异常，直接发到交流群或 Issue 即可快速定位。")}</p>
        </div>
      </div>

      <div className="settings-inline-actions">
        <button className="button button-primary" type="button" disabled={busy} onClick={copyBundle}>
          {busy ? <Loader2 className="spin" size={17} /> : copied ? <CheckCircle2 size={17} /> : <Copy size={17} />}
          {busy ? t("正在整理反馈包…") : copied ? t("已复制反馈包") : t("复制问题反馈包")}
        </button>
        {onOpenNoviceHelp && (
          <button className="button button-secondary" type="button" onClick={onOpenNoviceHelp}>
            <HelpCircle size={17} />
            {t("常见报错速查")}
          </button>
        )}
      </div>

      {failed && (
        <p className="harness-log-state" role="alert">{t("整理或复制反馈包失败，请改用下方「导出并分享」导出完整日志文件。")}</p>
      )}

      {inspected && detectedInsights.length > 0 && (
        <div className="log-insights" role="group" aria-label={t("已自动识别的问题")}>
          {detectedInsights.slice(0, 3).map(insight => (
            <div className="log-insight" key={insight.id}>
              <strong>{t(insight.title)}</strong>
              <span>{t(insight.meaning)}</span>
              <span className="log-insight-next">{t("下一步：")}{t(insight.nextStep)}</span>
            </div>
          ))}
        </div>
      )}

      {inspected && detectedInsights.length === 0 && !failed && (
        <p className="settings-note">{t("未命中已知故障特征；反馈包已复制，建议附上你刚才点击的步骤说明一起发送。")}</p>
      )}
    </section>
  )
}
