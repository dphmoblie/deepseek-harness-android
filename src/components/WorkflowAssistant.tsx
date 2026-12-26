import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { t } from '../i18n'
import type { RuntimeBridge, RuntimeSessionSummary } from '../platform/types'
import { AUTOMATION_WORKFLOW_LIMITS, sanitizeWorkflowInlineText, type AutomationWorkflow } from '../platform/workflows'
import { errorMessage } from '../ui/messages'

type Draft = Awaited<ReturnType<RuntimeBridge['automationWorkflowDraft']>>

/** 只在用户指定的主会话中委托；离开面板撤销临时授权，永不隐式发布或开启外部调用。 */
export function WorkflowAssistant({ bridge, draft, onFinish, onCancel }: {
  bridge: RuntimeBridge; draft: AutomationWorkflow; onFinish: (flow: AutomationWorkflow) => void; onCancel: () => void
}) {
  const [sessions, setSessions] = useState<RuntimeSessionSummary[]>([])
  const [sessionId, select] = useState('')
  const [goal, setGoal] = useState('')
  const [task, setTask] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const live = useRef(false)
  const id = useRef<string | null>(null)
  const size = useRef({ screenWidth: draft.screenWidth, screenHeight: draft.screenHeight })
  const limit = AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow - draft.steps.length
  useEffect(() => {
    live.current = true
    void bridge.listSessions().then(result => {
      if (!live.current) return
      const available = result.status === 'ready' ? result.sessions.filter(s => !s.archived && !s.depth) : []
      setSessions(available)
      if (!available.length) setError(t('请先打开对话并创建主会话'))
    }).catch(reason => { if (live.current) setError(errorMessage(reason)) })
    return () => {
      live.current = false
      if (id.current) void bridge.automationWorkflowDraft({ op: 'cancel', id: id.current }).catch(() => {})
    }
  }, [bridge])
  const taskId = task?.id
  useEffect(() => {
    if (!taskId || busy) return
    let current = true
    let timer: number
    const read = async () => {
      try {
        const state = await bridge.automationWorkflowDraft({ op: 'read', id: taskId })
        if (!current || state.id !== taskId) return
        setTask(state)
        if (state.status !== 'failed') timer = window.setTimeout(() => { void read() }, 1600)
      } catch (reason) { if (current) setError(errorMessage(reason)) }
    }
    timer = window.setTimeout(() => { void read() }, 1600)
    return () => { current = false; window.clearTimeout(timer) }
  }, [bridge, busy, taskId])
  async function submit() {
    setBusy(true); setError('')
    try {
      if (id.current) {
        const result = await bridge.automationWorkflowDraft({ op: 'finish', id: id.current })
        if (!live.current || result.id !== id.current) return
        id.current = null
        onFinish({ ...draft, ...size.current, steps: [...draft.steps, ...result.steps] })
      } else {
        const frame = await bridge.captureVirtualScreenStaticFrame({ packageName: draft.packageName, startIfNeeded: true, ...size.current })
        if (!live.current) return
        if (frame.packageName !== draft.packageName) throw new Error(t('副屏目标应用已切换'))
        size.current = { screenWidth: frame.width, screenHeight: frame.height }
        const result = await bridge.automationWorkflowDraft({ op: 'start', sessionId, screenId: frame.sessionId, packageName: draft.packageName, goal: sanitizeWorkflowInlineText(goal, 500), limit })
        if (!live.current) { await bridge.automationWorkflowDraft({ op: 'cancel', id: result.id }); return }
        id.current = result.id
        setTask(result)
      }
    } catch (reason) { setError(errorMessage(reason)) } finally { setBusy(false) }
  }
  return <div className="dialog-backdrop" data-workflow-gesture><div className="dialog workflow-review" role="dialog" aria-modal="true" aria-label={t('AI 探索代录')}>
    <button type="button" className="dialog-close" disabled={busy} aria-label={t('关闭')} onClick={onCancel}><X size={18} /></button>
    <h2>{t('AI 探索代录')}</h2><strong>{draft.packageName}</strong>
    {!task ? <>
      <p>{t('请保持对话服务运行。目标和副屏内容可能发送给所选会话的模型，请避开敏感页面。')}</p>
      <label className="field"><span>{t('接收会话')}</span><select disabled={busy} value={sessionId} onChange={e => select(e.target.value)}>
        <option value="">{t('请选择会话')}</option>{sessions.map(s => <option value={s.id} key={s.id}>{s.title}</option>)}</select></label>
      <label className="field"><span>{t('录制目标')}</span><textarea disabled={busy} maxLength={500} value={goal} onChange={e => setGoal(e.target.value)} /></label>
    </> : <>
      <p role="status">{task.status === 'failed' ? t('会话未接收委托') : task.status === 'accepted' ? t('已发送到所选会话') : t('等待设备插件接收…')}</p>
      <ol>{task.steps.map(step => <li key={step.id}>{step.title}</li>)}</ol>
    </>}
    {error && <p role="alert">{error}</p>}
    <div className="workflow-actions-row">
      <button type="button" className="button button-primary" disabled={busy || (task ? !task.steps.length : !goal.trim() || !sessionId || limit < 1)}
        onClick={() => { void submit() }}>{task ? t('取回草稿并编排') : t('确认委托代录')}</button>
      <button type="button" className="button button-secondary" disabled={busy} onClick={onCancel}>{task ? t('结束委托并丢弃新增步骤') : t('取消')}</button>
    </div>
  </div></div>
}
