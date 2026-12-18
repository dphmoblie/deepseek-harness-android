import { useEffect, useState } from 'react'
import { CircleAlert, Loader2, RefreshCw, Send } from 'lucide-react'
import { companion, companionTextSize, COMPANION_PROMPT_BYTES, newCompanionRequestId, parseCompanionHandoffSnapshot } from '../companion/client'
import type { CompanionDevice, CompanionHandoffSnapshot, CompanionSession, CompanionTask, CompanionTaskInput } from '../companion/types'
import { t } from '../i18n'

interface CompanionHandoffProps {
  connected: boolean
  deviceId: string
  devices: CompanionDevice[]
  sessions: CompanionSession[]
}

const pending = (task: CompanionTask): boolean => task.status === 'waiting' || task.status === 'queued' || task.status === 'running'

function waitForPoll(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(); return }
    const finish = (): void => {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = window.setTimeout(finish, 800)
    signal.addEventListener('abort', finish, { once: true })
  })
}

async function getResult(input: CompanionTaskInput, signal: AbortSignal): Promise<Record<string, unknown>> {
  // 重试轮询时沿用服务分配的任务，不重复提交消息。
  let task = await companion.createTask(input)
  const deadline = Date.now() + 30_000
  while (!signal.aborted && pending(task) && Date.now() < deadline) {
    await waitForPoll(signal)
    if (!signal.aborted) task = await companion.task(task.id)
  }
  if (pending(task)) throw new Error('HANDOFF_PENDING')
  if (task.status !== 'succeeded' || !task.result) throw new Error(task.error?.code ?? 'HANDOFF_FAILED')
  return task.result
}

function messageError(cause: unknown): string {
  const code = cause instanceof Error ? cause.message : (cause as { code?: unknown } | null)?.code
  switch (code) {
    case 'SESSION_ACCESS_DENIED': return t('当前设备无权访问此会话')
    case 'HANDOFF_PENDING': return t('执行端暂未回传，请稍后刷新会话。')
    default: return t('DSH 会话请求失败，请刷新后重试。')
  }
}

export function CompanionHandoff({ connected, deviceId, devices, sessions }: CompanionHandoffProps) {
  const [selected, setSelected] = useState('')
  const [revision, setRevision] = useState(0)
  const allowed = sessions.filter(session => session.handoff && session.creatorId && session.creatorId !== deviceId && session.memberDeviceIds.includes(deviceId))
  const session = allowed.find(item => item.id === selected) ?? allowed[0]
  const owner = devices.find(device => device.id === session?.creatorId)

  return (
    <section className="settings-section companion-card">
      <div className="companion-heading"><div><h2>{t('DSH 会话接力')}</h2></div></div>
      {allowed.length === 0 ? <p className="companion-empty">{t('在运行会话的 DSH 中分享给此设备后，会话会出现在这里。')}</p> : <>
        <label className="companion-label" htmlFor="companion-handoff-session">{t('共享的 DSH 会话')}</label>
        <select className="companion-input" id="companion-handoff-session" value={session.id} onChange={event => setSelected(event.target.value)}>
          {allowed.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <div className="companion-handoff-actions">
          <span>{t('执行设备')} · {owner?.name ?? t('等待设备')} · {connected && owner?.online ? t('在线') : t('离线')}</span>
          <button className="button button-secondary" type="button" disabled={!connected || !owner?.online} onClick={() => setRevision(value => value + 1)}><RefreshCw size={16} />{t('刷新会话')}</button>
        </div>
        <HandoffConversation key={session.id} ownerId={session.creatorId ?? ''} sessionId={session.id} deviceId={deviceId}
          online={connected && owner?.online === true} revision={revision} />
      </>}
    </section>
  )
}

function HandoffConversation({ sessionId, ownerId, deviceId, online, revision }: {
  sessionId: string; ownerId: string; deviceId: string; online: boolean; revision: number
}) {
  const [snapshot, setSnapshot] = useState<CompanionHandoffSnapshot | null>(null)
  const [snapshotError, setSnapshotError] = useState('')
  const [sendError, setSendError] = useState('')
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(false)
  const [submission, setSubmission] = useState<{ requestId: string; text: string } | null>(null)
  const [sending, setSending] = useState(false)
  const length = companionTextSize(draft)
  const slashCommand = draft.trimStart().startsWith('/')
  const canSend = online && Boolean(ownerId) && !loading && !sending && snapshot?.turnState === 'idle' &&
    Boolean(draft.trim()) && !slashCommand && length <= COMPANION_PROMPT_BYTES

  useEffect(() => {
    if (!online || !ownerId || sending) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: number | undefined
    const refresh = async (): Promise<void> => {
      try {
        const result = await getResult({ requestId: newCompanionRequestId(), operation: 'dsh.snapshot',
          sourceDeviceId: deviceId, sessionId, targetDeviceId: ownerId }, signal)
        if (signal.aborted) return
        const next = parseCompanionHandoffSnapshot(result)
        setSnapshot(next)
        setSnapshotError('')
        if (next.turnState === 'running') {
          timer = window.setTimeout(() => { void refresh() }, 1_500)
        }
      } catch (cause) {
        if (!signal.aborted) setSnapshotError(messageError(cause))
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    setLoading(true)
    void refresh()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      setLoading(false)
    }
  }, [deviceId, online, ownerId, revision, sending, sessionId])

  useEffect(() => {
    if (!submission || !sending) return
    const controller = new AbortController()
    const { signal } = controller
    void (async () => {
      try {
        const reply = await getResult({ requestId: submission.requestId, operation: 'dsh.prompt',
          sourceDeviceId: deviceId, sessionId, targetDeviceId: ownerId, payload: { text: submission.text } }, signal)
        if (signal.aborted) return
        if (reply.accepted !== true) throw new Error('HANDOFF_FAILED')
        setDraft('')
        setSubmission(null)
      } catch (cause) {
        if (!signal.aborted) setSendError(messageError(cause))
      } finally {
        if (!signal.aborted) setSending(false)
      }
    })()
    return () => { controller.abort() }
  }, [deviceId, ownerId, sending, sessionId, submission])

  const send = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (!canSend) return
    setSendError('')
    setSubmission(current => current?.text === draft
      ? current : { requestId: newCompanionRequestId(), text: draft })
    setSending(true)
  }

  return <>
    <div className="companion-handoff-log" role="region" aria-label={t('DSH 对话记录')}>
      {snapshot?.messages.map((message, index) => <div className="companion-handoff-message" data-role={message.role} key={index}>
        <strong>{message.role === 'user' ? t('用户消息') : t('助手回复')}</strong>
        <p>{message.text}</p>
      </div>)}
      {snapshot?.messages.length === 0 && <p className="companion-empty">{t('此会话暂无消息。')}</p>}
    </div>
    <p className="companion-handoff-status" role="status">{sending || loading || snapshot?.turnState === 'running' ? <><Loader2 className="spin" size={16} />{t('等待执行端更新会话')}</> : null}</p>
    {(sendError || snapshotError) && <p className="inline-error" role="alert"><CircleAlert size={16} />{sendError || snapshotError}</p>}
    <form className="companion-handoff-composer" onSubmit={send}>
      <label className="companion-label" htmlFor="companion-handoff-message">{t('继续对话')}</label>
      <textarea className="companion-input" id="companion-handoff-message" rows={3} value={draft} maxLength={COMPANION_PROMPT_BYTES}
        disabled={sending} onChange={event => setDraft(event.target.value)} />
      {length > COMPANION_PROMPT_BYTES && <p className="inline-error">{t('消息超过 16 KiB，请缩短后发送。')}</p>}
      {slashCommand && <p className="inline-error">{t('接力仅接收对话消息。')}</p>}
      <button className="button button-primary" type="submit" disabled={!canSend}><Send size={16} />{t('发送到运行设备')}</button>
    </form>
  </>
}
