import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ListOrdered, Play, Save, X } from 'lucide-react'
import { t } from '../i18n'
import type { RuntimeBridge, RuntimeSessionSummary } from '../platform/types'
import type { AutomationAppQueueConfig, AutomationWorkflow, AutomationWorkflowRevision, AutomationWorkflowRunState, AutomationWorkflowSummary, WorkflowRect } from '../platform/workflows'
import { errorMessage } from '../ui/messages'

function formatRoi(roi: WorkflowRect | null | undefined): string | null {
  if (!roi) return null
  return t('区域 {0}', roi.map(n => Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000)).join(', '))
}

/** 保留已存顺序，新建项追加到末尾但不自动勾选。决不将其他应用的旧选项写回去。 */
function align(config: AutomationAppQueueConfig, items: AutomationWorkflowSummary[]) {
  const ids = items.map(item => item.id)
  const orderedWorkflowIds = [...new Set([...config.orderedWorkflowIds.filter(id => ids.includes(id)), ...ids])]
  return { ...config, orderedWorkflowIds,
    selectedWorkflowIds: orderedWorkflowIds.filter(id => config.selectedWorkflowIds.includes(id)),
    homingWorkflowId: items.some(item => item.id === config.homingWorkflowId && item.isHoming) ? config.homingWorkflowId : null }
}

export function RecoverySession({ bridge, value, onChange }: {
  bridge: RuntimeBridge; value: string; onChange: (next: string) => void
}) {
  const [sessions, setSessions] = useState<RuntimeSessionSummary[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void bridge.listSessions().then(result => {
      if (!live) return
      if (result.status === 'ready') setSessions(result.sessions.filter(s => !s.depth && !s.archived))
      else setError(t('请先打开对话并创建主会话'))
    }).catch(reason => { if (live) setError(errorMessage(reason)) })
    return () => { live = false }
  }, [bridge])
  return <label className="field"><span>{t('超时接手')} · {t('接收会话')}</span>
    <select value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{t('关闭')}</option>{sessions.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
    </select>
    {error && <small role="alert">{error}</small>}
    {value && <small>{t('请保持对话服务运行。目标和副屏内容可能发送给所选会话的模型，请避开敏感页面。')}</small>}
  </label>
}

export function WorkflowQueue({ bridge, items, disabled, blocked, onRun, recoverySessionId }: {
  bridge: RuntimeBridge; items: AutomationWorkflowSummary[]; disabled: boolean; blocked: boolean
  onRun: (result: AutomationWorkflowRunState) => void; recoverySessionId?: string
}) {
  const packageName = items[0].packageName
  const [config, set] = useState<AutomationAppQueueConfig | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    let live = true
    mounted.current = true
    void bridge.getAutomationAppQueue({ packageName }).then(({ config }) => {
      if (config.packageName !== packageName) throw new Error(t('队列应用不一致'))
      if (live) set(config)
    }).catch(reason => { if (live) setError(errorMessage(reason)) })
    return () => { live = false; mounted.current = false }
  }, [bridge, packageName])
  if (!config) return error ? <p role="alert">{error}</p> : null
  const draft = align(config, items)
  const ordered = draft.orderedWorkflowIds
  const selected = draft.selectedWorkflowIds
  const find = (id: string) => items.find(item => item.id === id)!
  function update(change: Partial<AutomationAppQueueConfig>) {
    setSaved(false); setError(''); set({ ...draft, ...change })
  }
  function sort(i: number, j: number) {
    const ids = [...ordered]
    ids.splice(j, 0, ...ids.splice(i, 1))
    update({ orderedWorkflowIds: ids })
  }
  async function save(run: boolean) {
    if (busy || disabled || (run && blocked)) return
    setError(''); setBusy(true); setSaved(false)
    try {
      const flows = [...selected, ...(draft.homingWorkflowId ? [draft.homingWorkflowId] : [])].map(find)
      if (flows.some(item => !item.enabled || item.surface !== flows[0].surface)) throw new Error(t('请选择已启用且执行画面相同的工作流'))
      if (draft.harnessCallable && flows.some(item => !item.harnessCallable)) throw new Error(t('请先逐条允许 Harness 调用'))
      const result = await bridge.saveAutomationAppQueue({ config: draft })
      if (!mounted.current) return
      if (result.config.packageName !== packageName) throw new Error(t('队列应用不一致'))
      set(result.config); setSaved(true)
      if (run) onRun(await bridge.runAutomationAppQueue({ packageName, showOverlay: true,
        ...(draft.harnessCallable && recoverySessionId ? { recoverySessionId } : {}),
      }))
    } catch (reason) { setError(errorMessage(reason)) } finally { setBusy(false) }
  }
  return <fieldset className="workflow-item-card" disabled={disabled || busy}>
    <div className="workflow-card-head"><strong><ListOrdered size={18} /> {t('顺序队列')}</strong><span className="workflow-chip">{selected.length} / {items.length}</span></div>
    {ordered.map((id, i) => {
      const item = find(id)
      return <div className="workflow-queue-item" key={id}>
        <label><input type="checkbox" checked={selected.includes(id)} disabled={!item.enabled && !selected.includes(id)}
          onChange={e => update({ selectedWorkflowIds: e.target.checked ? [...selected, id] : selected.filter(k => k !== id) })} />{item.name}</label>
        <button className="icon-button" type="button" disabled={!i} aria-label={t('上移 {0}', item.name)} onClick={() => sort(i, i - 1)}><ArrowUp size={16} /></button>
        <button className="icon-button" type="button" disabled={i === ordered.length - 1} aria-label={t('下移 {0}', item.name)} onClick={() => sort(i, i + 1)}><ArrowDown size={16} /></button>
      </div>
    })}
    <div className="workflow-inline-grid">
      <label className="field"><span>{t('公共归位流')}</span><select value={draft.homingWorkflowId ?? ''} onChange={e => update({ homingWorkflowId: e.target.value || null })}>
        <option value="">{t('不归位')}</option>{items.filter(item => item.isHoming && item.enabled).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="field"><span>{t('失败策略')}</span><select value={draft.onFailure} onChange={e => update({ onFailure: e.target.value as AutomationAppQueueConfig['onFailure'] })}>
        <option value="homing_and_continue">{t('按需归位并继续')}</option><option value="pause_queue">{t('暂停队列')}</option><option value="stop_queue">{t('停止队列')}</option></select></label>
    </div>
    <label><input type="checkbox" checked={draft.harnessCallable} onChange={e => update({ harnessCallable: e.target.checked })} />{t('允许 Harness 调用队列')}</label>
    <div className="workflow-actions-row">
      <button type="button" className="button button-secondary" onClick={() => { void save(false) }}><Save size={16} />{t('保存队列')}</button>
      <button type="button" className="button button-primary" disabled={blocked || !selected.length} onClick={() => { void save(true) }}><Play size={16} />{t('保存并执行队列')}</button>
    </div>
    {error ? <p role="alert">{error}</p> : saved && <small role="status">{t('队列已保存')}</small>}
  </fieldset>
}

function PatchImage({ bridge, workflowId, name, label }: { bridge: RuntimeBridge; workflowId: string; name: string; label: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let live = true
    void bridge.previewWorkflowTemplate({ workflowId, templateName: name }).then(result => {
      if (live) setUrl(result)
    }).catch(() => { if (live) setUrl('') })
    return () => { live = false }
  }, [bridge, name, workflowId])
  return url ? <figure className="workflow-patch-preview"><figcaption>{label}</figcaption><img src={url} alt={label} /></figure> : null
}

export function WorkflowReview({ bridge, workflowId, packageName, onClose, onChanged }: {
  bridge: RuntimeBridge; workflowId: string; packageName: string; onClose: () => void; onChanged: () => void
}) {
  const [flow, setFlow] = useState<AutomationWorkflow | null>(null)
  const [history, setHistory] = useState<AutomationWorkflowRevision[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<{ label: string; apply: () => Promise<unknown> } | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void Promise.all([bridge.getAutomationWorkflow({ workflowId }), bridge.listAutomationWorkflowRevisions({ workflowId })])
      .then(([{ workflow }, { revisions }]) => {
        if (!workflow || workflow.id !== workflowId || workflow.packageName !== packageName) throw new Error(t('找不到该工作流，可能已被删除'))
        if (live) { setFlow(workflow); setHistory([...revisions].sort((a, b) => Number(b.revision.slice(1)) - Number(a.revision.slice(1)))) }
      }).catch(reason => { if (live) setError(errorMessage(reason)) })
    return () => { live = false }
  }, [bridge, workflowId, packageName, refresh])
  async function apply() {
    if (!confirm || busy) return
    setBusy(true); setError('')
    try {
      await confirm.apply()
      setFlow(null); setHistory([]); setExpanded(null); setRefresh(i => i + 1); onChanged()
    } catch (reason) { setError(errorMessage(reason)) } finally { setBusy(false); setConfirm(null) }
  }
  return <div className="dialog-backdrop" role="presentation" data-workflow-gesture>
    <div className="dialog workflow-review" role="dialog" aria-modal="true" aria-label={t('版本与 AI 补丁')}>
      <button type="button" className="dialog-close" disabled={busy} aria-label={t('关闭')} onClick={onClose}><X size={18} /></button>
      <h2>{t('版本与 AI 补丁')}</h2>
      {error && <p role="alert">{error}</p>}
      {confirm ? <div className="workflow-item-card"><strong>{confirm.label}</strong><div className="workflow-actions-row">
        <button className="button button-primary" type="button" disabled={busy} onClick={() => { void apply() }}>{t('确认')}</button>
        <button className="button button-secondary" type="button" disabled={busy} onClick={() => setConfirm(null)}>{t('取消')}</button>
      </div></div> : flow && <>
        <strong>{flow.name}{flow.revision ? ` · ${t('版本 {0}', flow.revision)}` : ''}</strong>
        {flow.pendingPatches?.map(patch => {
          const step = flow.steps.find(step => step.id === patch.stepId)
          const preview = expanded === patch.patchId
          const current = [step?.ocrTarget?.text, step?.templateTarget?.templates.join(', '), formatRoi(step?.templateTarget?.roi ?? step?.ocrTarget?.regionHint)]
          const next = [patch.candidateOcrText, patch.candidateTemplate?.templateName, formatRoi(patch.candidateRoi)]
          return <section className="workflow-item-card" key={patch.patchId}>
            <strong>{step?.title} · {patch.summary}</strong>
            <small>{t('当前')}：{current.filter(Boolean).join(' · ') || '—'}</small>
            {(step?.templateTarget || patch.candidateTemplate) && <button type="button" className="button button-secondary" aria-expanded={preview}
              onClick={() => setExpanded(preview ? null : patch.patchId)}>{t('对比图块')}</button>}
            {preview && step?.templateTarget?.templates.map(name => <PatchImage key={name} bridge={bridge} workflowId={workflowId} name={name} label={t('当前')} />)}
            <small>{t('候选')}：{next.filter(Boolean).join(' · ')}</small>
            {preview && patch.candidateTemplate && <PatchImage bridge={bridge} workflowId={workflowId} name={patch.candidateTemplate.templateName} label={t('候选')} />}
            <div className="workflow-actions-row">{(['merge', 'discard'] as const).map(action => {
              const label = action === 'merge' ? t('合入补丁') : t('丢弃补丁')
              return <button type="button" key={action} className="button button-secondary" onClick={() => setConfirm({ label: `${label} · ${patch.summary}`,
                apply: () => bridge.resolveAutomationWorkflowPatch({ workflowId, patchId: patch.patchId, action }) })}>{label}</button>
            })}</div>
          </section>
        })}
        {history.map(({ revision, author, changedStepIds, summary, createdAtMs }) => <section className="workflow-item-card" key={revision}>
          <strong>{t('版本 {0}', revision)} · {summary}</strong><small>{new Date(createdAtMs).toLocaleString()}</small>
          {!!changedStepIds.length && <small>{changedStepIds.map(id => flow.steps.find(step => step.id === id)?.title ?? id).join(' · ')}</small>}
          <div className="workflow-actions-row">
            {flow.revision !== revision && <button type="button" className="button button-secondary" onClick={() => setConfirm({ label: t('回退到 {0}', revision),
              apply: () => bridge.rollbackAutomationWorkflowRevision({ workflowId, targetRevision: revision }) })}>{t('回退到 {0}', revision)}</button>}
            {author === 'ai_patch' && <button type="button" className="button button-secondary" onClick={() => setConfirm({ label: t('仅撤回补丁 {0}', revision),
              apply: () => bridge.revertAutomationWorkflowPatch({ workflowId, revision }) })}>{t('仅撤回补丁 {0}', revision)}</button>}
          </div>
        </section>)}
      </>}
    </div>
  </div>
}
