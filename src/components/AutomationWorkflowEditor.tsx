import { useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Plus,
  Save,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import { t } from '../i18n'
import {
  AUTOMATION_WORKFLOW_LIMITS,
  WORKFLOW_FAILURE_POLICIES,
  WORKFLOW_LOCATE_MODES,
  WORKFLOW_OCR_MATCH_MODES,
  WORKFLOW_STEP_ACTIONS,
  WORKFLOW_SURFACES,
  WORKFLOW_SWIPE_DIRECTIONS,
  assertAutomationWorkflowInput,
  createBlankWorkflowStep,
  createWorkflowId,
  sanitizeWorkflowInlineText,
  type AutomationWorkflow,
  type AutomationWorkflowWriteMode,
  type WorkflowLocateMode,
  type WorkflowOcrMatchMode,
  type WorkflowStep,
  type WorkflowStepAction,
  type WorkflowStepFailurePolicy,
  type WorkflowSurface,
  type WorkflowSwipeDirection,
} from '../platform/workflows'
import { cleanStepForSave, coordinatesOf, defaultOcrTarget } from './workflowDraft'
import './AutomationWorkflowEditor.css'

const ACTION_LABELS: Record<WorkflowStepAction, string> = {
  tap: '点击目标',
  long_press: '长按目标',
  swipe: '滑动屏幕',
  set_text: '输入文字',
  back: '返回上一页',
  wait: '等待',
  launch: '启动目标应用',
  ocr_assert: 'OCR 文字校验',
  do_nothing: '仅判断条件',
  stop_task: '结束工作流',
}

const LOCATE_LABELS: Record<WorkflowLocateMode, string> = {
  ocr_first: 'OCR 优先（自动回退无障碍与坐标）',
  ocr_only: '仅 OCR 文字识别',
  a11y_first: '无障碍优先（自动回退 OCR 与坐标）',
  a11y_only: '仅无障碍节点',
  coordinate: '仅等比坐标',
  template_only: '仅模板匹配',
  template_first: '模板优先',
  template_and_ocr: '图块与 OCR 同时匹配',
}

const OCR_MATCH_LABELS: Record<WorkflowOcrMatchMode, string> = {
  contains: '包含文字',
  exact: '精确匹配',
  regex: '正则匹配',
}

const FAILURE_LABELS: Record<WorkflowStepFailurePolicy, string> = {
  stop: '失败后停止流程',
  skip: '跳过该步继续后续步骤',
  pause: '暂停等待人工处理',
}

const SWIPE_LABELS: Record<WorkflowSwipeDirection, string> = {
  up: '向上滑动',
  down: '向下滑动',
  left: '向左滑动',
  right: '向右滑动',
}

const SURFACE_LABELS: Record<WorkflowSurface, string> = {
  virtual_screen: '目标应用副屏（推荐，后台独立运行）',
  main_screen: '手机主屏',
}

/** 输入中保留原串（包括空串、负号与小数点），仅将完整且合法的值写入模型。 */
export function NumberField({ label, value, min, max, decimal, change }: {
  label: string; value: number; min: number; max: number; decimal?: boolean; change: (n: number) => void
}) {
  const [raw, setRaw] = useState<string | null>(null)
  const [blurred, setBlurred] = useState(false)
  const valid = (text: string) => (decimal ? /^-?(?:\d+\.?\d*|\.\d+)$/u : /^-?\d+$/u).test(text)
    && Number(text) >= min && Number(text) <= max
  const invalid = raw !== null && !valid(raw)
  return <label className="field"><span>{label}</span>
    <input type="text" inputMode={decimal ? 'decimal' : min < 0 ? 'text' : 'numeric'} maxLength={16}
      value={raw ?? String(value)} aria-label={label} aria-invalid={invalid}
      onChange={({ target: { value: text } }) => {
        setRaw(text); setBlurred(false)
        if (valid(text)) change(Number(text))
      }} onBlur={() => { setBlurred(true); if (!invalid) setRaw(null) }} />
    {blurred && invalid && <small role="alert">{t('请输入 {0} 至 {1} 之间的数值', min, max)}</small>}
  </label>
}

export function WorkflowActionFields({ step, index, update }: {
  step: WorkflowStep; index: number; update: (change: Partial<WorkflowStep>) => void
}) {
  const c = coordinatesOf(step)
  const action = step.action
  const duration = action === 'long_press' ? 600 : 350
  return <div className="workflow-step-grid">
    <label className="field"><span>{t('执行动作')}</span>
      <select aria-label={t('步骤 {0} 执行动作', index + 1)} value={action} onChange={event => {
        const next = event.target.value as WorkflowStepAction
        update({ action: next, ...(next === 'swipe' && c.endX === null && c.normEndX === null
          ? { coordinates: { ...c, direction: c.direction ?? 'up' } } : {}) })
      }}>{WORKFLOW_STEP_ACTIONS.map(key => <option key={key} value={key}>{t(ACTION_LABELS[key])}</option>)}</select>
    </label>
    {action === 'wait' && <NumberField label={t('等待时长（毫秒）')} value={step.waitBeforeMs} min={0} max={30000} change={waitBeforeMs => update({ waitBeforeMs })} />}
    {action === 'swipe' && <label className="field"><span>{t('滑动方向')}</span>
      <select aria-label={t('步骤 {0} 滑动方向', index + 1)} value={c.direction ?? ''} onChange={event => {
        const direction = event.target.value as WorkflowSwipeDirection | ''
        // 方向模式必须清除两种旧终点，否则执行器会优先使用录制坐标。
        update({ coordinates: { ...c, direction: direction || null, endX: null, endY: null,
          normEndX: direction ? null : 0.5, normEndY: direction ? null : 0.2,
          normX: direction ? c.normX : c.normX ?? 0.5, normY: direction ? c.normY : c.normY ?? 0.8 } })
      }}><option value="">{t('起止坐标')}</option>{WORKFLOW_SWIPE_DIRECTIONS.map(key => <option key={key} value={key}>{t(SWIPE_LABELS[key])}</option>)}</select>
    </label>}
    {(action === 'long_press' || action === 'swipe') && <NumberField label={action === 'swipe' ? t('滑动时长（毫秒）') : t('长按时长（毫秒）')}
      value={c.durationMs ?? duration} min={50} max={10000} change={durationMs => update({ coordinates: { ...c, durationMs } })} />}
    {action === 'swipe' && !c.direction && <>
      <NumberField label={t('终点 X')} decimal min={0} max={1} value={c.normEndX ?? 0.5} change={normEndX => update({ coordinates: { ...c, endX: null, endY: null, normEndX, normEndY: c.normEndY ?? 0.2 } })} />
      <NumberField label={t('终点 Y')} decimal min={0} max={1} value={c.normEndY ?? 0.2} change={normEndY => update({ coordinates: { ...c, endX: null, endY: null, normEndY, normEndX: c.normEndX ?? 0.5 } })} />
    </>}
    {action === 'set_text' && <>
      <label className="field"><span>{t('要输入的文字')}</span><input autoComplete="off" maxLength={512} value={step.textInput ?? ''} onChange={e => update({ textInput: e.target.value })} /></label>
      <label><input type="checkbox" checked={step.submitInput} onChange={e => update({ submitInput: e.target.checked })} />{t('输入后提交回车')}</label>
    </>}
  </div>
}

type CanvasSize = Pick<AutomationWorkflow, 'screenWidth' | 'screenHeight'>

export function WorkflowSizeField({ size, change, original }: {
  size: CanvasSize; change: (value: CanvasSize) => void; original?: CanvasSize
}) {
  const presets = [
    { screenWidth: 1280, screenHeight: 720, label: `${t('横屏')} · 1280 × 720` },
    { screenWidth: 726, screenHeight: 1600, label: `${t('竖屏')} · 726 × 1600` },
    { screenWidth: 0, screenHeight: 0, label: t('跟随副屏设置') },
  ]
  if (original && !presets.some(p => p.screenWidth === original.screenWidth && p.screenHeight === original.screenHeight)) {
    presets.push({ screenWidth: original.screenWidth, screenHeight: original.screenHeight, label: `${original.screenWidth} × ${original.screenHeight}` })
  }
  return <label className="field"><span>{t('工作流副屏画布')}</span>
    <select value={presets.findIndex(p => p.screenWidth === size.screenWidth && p.screenHeight === size.screenHeight)} onChange={e => {
      const { screenWidth, screenHeight } = presets[Number(e.target.value)]
      change({ screenWidth, screenHeight })
    }}>{presets.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}</select>
  </label>
}

export function WorkflowOcrFields({ step, index, update, canvas = false }: {
  step: WorkflowStep; index: number; update: (patch: Partial<WorkflowStep>) => void; canvas?: boolean
}) {
  const ocr = step.ocrTarget ?? defaultOcrTarget()
  return <>
    <div className="workflow-step-grid">
      <label className="field"><span>{t('OCR 识别文字')}</span><input maxLength={200} aria-label={canvas ? undefined : t('步骤 {0} OCR 识别文字', index + 1)} value={ocr.text}
        onChange={e => update({ ocrTarget: { ...ocr, text: e.target.value } })} /></label>
      <label className="field"><span>{t('OCR 匹配方式')}</span><select value={ocr.matchMode} onChange={e => update({ ocrTarget: { ...ocr, matchMode: e.target.value as WorkflowOcrMatchMode } })}>
        {WORKFLOW_OCR_MATCH_MODES.map(key => <option key={key} value={key}>{t(OCR_MATCH_LABELS[key])}</option>)}</select></label>
    </div>
    <label className="field"><span>{t('其他候选文字（每行一个，任一命中）')}</span>
      <textarea rows={2} value={ocr.alternatives?.join('\n') ?? ''} maxLength={AUTOMATION_WORKFLOW_LIMITS.maxOcrAlternatives * 201}
        onChange={e => update({ ocrTarget: { ...ocr, alternatives: e.target.value.split('\n') } })} /></label>
    {canvas && <small>{t('仅在框选区域识别，未命中不回退点击')}</small>}
    {step.locateMode === 'template_and_ocr' && <small>{t('只有同一帧内的图块和文字都命中才执行。')}</small>}
  </>
}

function NodeFields({ step, index, steps, update, retake, defaultLimit }: {
  step: WorkflowStep; index: number; steps: WorkflowStep[]; defaultLimit: number; update: (patch: Partial<WorkflowStep>) => void; retake?: () => void
}) {
  const ocr = step.ocrTarget ?? defaultOcrTarget()
  const c = coordinatesOf(step)
  const template = step.templateTarget
  const edges = step.nextSteps ?? []
  const selector = step.selector ?? { viewId: null, text: null, textContains: null, desc: null, className: null }
  const options = steps.map((item, i) => <option key={item.id} value={item.id}>{i + 1} · {item.title}</option>)
  return <div className="workflow-node-fields">
    <div className="workflow-step-grid">
      <label className="field"><span>{t('步骤标题')}</span><input aria-label={t('步骤 {0} 标题', index + 1)} value={step.title} maxLength={100} onChange={e => update({ title: e.target.value })} /></label>
      <label className="field"><span>{t('步骤详细描述')}</span><textarea aria-label={t('步骤 {0} 详细描述', index + 1)} rows={2} maxLength={500} value={step.description} onChange={e => update({ description: e.target.value })} /></label>
    </div>
    <div className="workflow-ocr-box">
      <label className="field"><span>{t('定位方式')}</span><select value={step.locateMode} aria-label={t('步骤 {0} 定位方式', index + 1)}
        onChange={e => {
          const locateMode = e.target.value as WorkflowLocateMode
          const fixed = locateMode === 'coordinate' && ['tap', 'long_press'].includes(step.action) && c.x == null && c.normX == null
          update({ locateMode, ...(locateMode === 'template_and_ocr' ? { ocrTarget: { ...ocr, strictRegion: true } } : {}), ...(fixed ? { coordinates: { ...c, normX: 0.5, normY: 0.5 } } : {}) })
        }}>
        {WORKFLOW_LOCATE_MODES.map(key => <option key={key} value={key}>{t(LOCATE_LABELS[key])}</option>)}
      </select></label>
      {step.locateMode.startsWith('template_') && (template ? <>
        <small>{template.templates.join(' · ')}</small>
        <NumberField label={t('匹配阈值')} value={template.threshold ?? 0.82} decimal min={0.5} max={0.99} change={threshold => update({ templateTarget: { ...template, threshold } })} />
        <label><input type="checkbox" checked={template.greenMask ?? false} onChange={e => update({ templateTarget: { ...template, greenMask: e.target.checked } })} />{t('绿幕遮罩')}</label>
      </> : <p className="settings-note">{t('请先框选模板图块')}</p>)}
      {retake && <button className="button button-secondary" type="button" onClick={retake}>{t('重新框选识别区域')}</button>}
      {(step.locateMode !== 'coordinate' || step.action === 'ocr_assert') && <>
        <WorkflowOcrFields step={step} index={index} update={update} />
        {ocr.regionHint && ['ocr_only', 'ocr_first', 'a11y_first', 'template_first', 'template_and_ocr'].includes(step.locateMode) &&
          <label><input type="checkbox" checked={step.locateMode === 'template_and_ocr' || !!ocr.strictRegion}
            disabled={step.locateMode === 'template_and_ocr'}
            onChange={e => update({ ocrTarget: { ...ocr, strictRegion: e.target.checked } })} />{t('仅在框选区域识别，未命中不回退点击')}</label>}
        <label><input type="checkbox" checked={ocr.preferNearest} onChange={e => update({ ocrTarget: { ...ocr, preferNearest: e.target.checked } })} />{t('优先匹配录制区域附近')}</label>
        {ocr.regionHint && <small>{t('录制区域：')}{ocr.regionHint.join(', ')}</small>}
        {!!ocr.contextAnchors.length && <small>{t('周边锚点：{0}', ocr.contextAnchors.join('、'))}</small>}
      </>}
    </div>
    <WorkflowActionFields step={step} index={index} update={update} />
    <details className="workflow-options"><summary>{t('分支与循环')} · {edges.length}</summary>
      {edges.map((edge, i) => <div className="workflow-actions-row" key={edge.stepId}>
        <strong>{i + 1} · {steps.find(s => s.id === edge.stepId)?.title}</strong>
        <label><input type="checkbox" checked={edge.jumpBack} onChange={e => update({ nextSteps: edges.map((v, j) => i === j ? { ...v, jumpBack: e.target.checked } : v) })} />{t('执行后回跳')}</label>
        <button type="button" className="icon-button" disabled={!i} aria-label={t('提高优先级')} onClick={() => update({ nextSteps: move(edges, i, i - 1) })}><ArrowUp size={16} /></button>
        <button type="button" className="icon-button" aria-label={t('移除分支')} onClick={() => update({ nextSteps: edges.filter(v => v !== edge) })}><X size={16} /></button>
      </div>)}
      <div className="workflow-step-grid">
        <label className="field"><span>{t('添加候选分支')}</span><select value="" onChange={e => { if (e.target.value) update({ nextSteps: [...edges, { stepId: e.target.value, jumpBack: false }] }) }}>
          <option value="">{t('按优先级匹配')}</option>{options.filter(opt => !edges.some(edge => edge.stepId === opt.key))}</select></label>
        <label className="field"><span>{t('超时兜底')}</span><select value={step.onErrorStepId ?? ''} onChange={e => update({ onErrorStepId: e.target.value || null })}>
          <option value="">{t('失败策略')}</option>{options}</select></label>
        <label className="field"><span>{t('节点超时接手')}</span>
          <select value={step.aiRecoveryMode ?? ''} onChange={e => {
            const mode = e.target.value as WorkflowStep['aiRecoveryMode'] | ''
            update({ aiRecoveryMode: mode || null, aiMaxSteps: mode && mode !== 'off' ? step.aiMaxSteps : null })
          }}><option value="">{t('沿用工作流设置')}</option><option value="off">{t('关闭')}</option>
            <option value="manual">{t('暂停等待确认')}</option><option value="auto">{t('自动接手')}</option></select>
        </label>
        {step.aiRecoveryMode && step.aiRecoveryMode !== 'off' && <NumberField label={t('节点 AI 最多操作步数')} value={step.aiMaxSteps ?? defaultLimit}
          min={1} max={10} change={aiMaxSteps => update({ aiMaxSteps })} />}
        <NumberField label={t('最大触发次数')} min={1} max={99} value={step.maxHits ?? 1} change={maxHits => update({ maxHits })} />
      </div>
    </details>
    <details className="workflow-options"><summary>{t('高级参数：时序、容错、完成校验与坐标/无障碍回退')}</summary>
      <div className="workflow-step-grid">
        {step.action !== 'wait' && <NumberField label={t('前置等待（毫秒）')} min={0} max={30000} value={step.waitBeforeMs} change={waitBeforeMs => update({ waitBeforeMs })} />}
        <NumberField label={t('等待目标超时（毫秒）')} min={500} max={60000} value={step.timeoutMs} change={timeoutMs => update({ timeoutMs })} />
        <NumberField label={t('后置稳定（毫秒）')} min={0} max={10000} value={step.settleAfterMs} change={settleAfterMs => update({ settleAfterMs })} />
        <NumberField label={t('画面静止检测（毫秒）')} min={0} max={5000} value={step.waitFreezesMs ?? 0} change={waitFreezesMs => update({ waitFreezesMs })} />
        <NumberField label={t('失败重试次数')} min={0} max={5} value={step.retries} change={retries => update({ retries })} />
        <label className="field"><span>{t('失败策略')}</span><select value={step.onFailure} onChange={e => update({ onFailure: e.target.value as WorkflowStepFailurePolicy })}>
          {WORKFLOW_FAILURE_POLICIES.map(key => <option key={key} value={key}>{t(FAILURE_LABELS[key])}</option>)}</select></label>
        <label><input type="checkbox" checked={step.optional} onChange={e => update({ optional: e.target.checked })} />{t('可选步骤')}</label>
        <label className="field"><span>{t('完成后期望 OCR 文字（可选）')}</span><input maxLength={200} value={step.expectOcrText ?? ''} onChange={e => update({ expectOcrText: e.target.value })} /></label>
        <label className="field"><span>{t('完成校验匹配方式')}</span><select value={step.expectOcrMatchMode} onChange={e => update({ expectOcrMatchMode: e.target.value as WorkflowOcrMatchMode })}>
          {WORKFLOW_OCR_MATCH_MODES.map(key => <option key={key} value={key}>{t(OCR_MATCH_LABELS[key])}</option>)}</select></label>
        <label className="field"><span>{t('无障碍视图 ID（回退）')}</span><input maxLength={256} value={selector.viewId ?? ''} onChange={e => update({ selector: { ...selector, viewId: e.target.value } })} /></label>
        <label className="field"><span>{t('无障碍文本（回退）')}</span><input maxLength={200} value={selector.text ?? ''} onChange={e => update({ selector: { ...selector, text: e.target.value } })} /></label>
        <NumberField label={t('相对坐标 X（0~1）')} min={0} max={1} decimal value={c.normX ?? 0.5} change={normX => update({ coordinates: { ...c, x: null, y: null, normX, normY: c.normY ?? 0.5 } })} />
        <NumberField label={t('相对坐标 Y（0~1）')} min={0} max={1} decimal value={c.normY ?? 0.5} change={normY => update({ coordinates: { ...c, x: null, y: null, normY, normX: c.normX ?? 0.5 } })} />
      </div>
    </details>
  </div>
}

function move<T>(items: T[], from: number, to: number) {
  const copy = [...items]
  copy.splice(to, 0, ...copy.splice(from, 1))
  return copy
}
export function AutomationWorkflowEditor({ mode, initialWorkflow, busy, error, onSave, onCancel, onRetake }: {
  mode: AutomationWorkflowWriteMode; initialWorkflow: AutomationWorkflow; busy: boolean; error: string | null
  onSave: (workflow: AutomationWorkflow) => void; onCancel: () => void
  onRetake: (workflow: AutomationWorkflow, id: string) => void
}) {
  const [draft, setDraft] = useState(initialWorkflow)
  const [selected, select] = useState<string | null>(draft.steps[0]?.id ?? null)
  const [localError, setLocalError] = useState<string | null>(null)
  const root = useRef<HTMLFieldSetElement>(null)
  const steps = draft.steps
  const full = steps.length >= AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow
  const patch = (change: Partial<AutomationWorkflow>) => { setDraft({ ...draft, ...change }); setLocalError(null) }
  const numberValid = () => {
    const invalid = root.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')
    if (!invalid) return true
    const options = invalid.closest('details')
    if (options) options.open = true
    invalid.focus()
    setLocalError(t('请检查数值范围'))
    return false
  }
  function insert(index: number, source?: WorkflowStep) {
    if (full || !numberValid()) return
    const step = source ? { ...source, id: createWorkflowId('step'), title: sanitizeWorkflowInlineText(t('{0}（副本）', source.title), 100) } : createBlankWorkflowStep(index)
    patch({ steps: [...steps.slice(0, index), step, ...steps.slice(index)] })
    select(step.id)
  }
  function remove(node: WorkflowStep) {
    if (steps.some(step => step !== node && (step.onErrorStepId === node.id || step.nextSteps?.some(edge => edge.stepId === node.id))) ||
      draft.pendingPatches?.some(item => item.stepId === node.id)) {
      setLocalError(t('其他节点仍引用此步骤，请先调整流转条件')); return
    }
    patch({ steps: steps.filter(item => item !== node) })
    select(null)
  }
  function save() {
    if (!numberValid()) return
    try {
      const cleaned = steps.map(cleanStepForSave)
      const missing = cleaned.findIndex(step => step.enabled && ['tap', 'long_press'].includes(step.action) &&
        !step.locateMode.startsWith('template_') && step.coordinates?.x == null && step.coordinates?.normX == null &&
        (step.locateMode === 'coordinate' || (!step.ocrTarget && !step.selector)))
      if (missing !== -1) {
        select(cleaned[missing].id)
        setLocalError(t('请为步骤 {0} 指定识别目标或点击坐标', missing + 1)); return
      }
      onSave(assertAutomationWorkflowInput({ ...draft, name: sanitizeWorkflowInlineText(draft.name, 80),
        description: sanitizeWorkflowInlineText(draft.description, 500), componentName: sanitizeWorkflowInlineText(draft.componentName ?? '', 512) || null,
        updatedAtMs: Date.now(), steps: cleaned }))
    } catch (failure) { setLocalError(failure instanceof Error ? failure.message : t('工作流内容不合法，请检查后重试')) }
  }
  const title = (id: string) => steps.find(item => item.id === id)?.title ?? id
  return <fieldset ref={root} className="workflow-editor" data-testid="automation-workflow-editor" disabled={busy}>
    <div className="workflow-editor-header"><h4>{mode === 'create' ? t('新建工作流编排') : t('编排工作流步骤')}</h4><small>{draft.packageName} · {draft.revision}</small></div>
    <div className="workflow-editor-meta">
      <label className="field"><span>{t('工作流名称')}</span><input maxLength={80} value={draft.name} onChange={e => patch({ name: e.target.value })} /></label>
      <label className="field"><span>{t('工作流整体描述')}</span><textarea rows={2} maxLength={500} value={draft.description} onChange={e => patch({ description: e.target.value })} /></label>
    </div>
    <details className="workflow-options"><summary>{t('执行设置与 AI 接手')}</summary>
      <div className="workflow-editor-meta">
        <label className="field"><span>{t('执行画面')}</span><select value={draft.surface} onChange={e => patch({ surface: e.target.value as WorkflowSurface })}>
          {WORKFLOW_SURFACES.map(key => <option key={key} value={key}>{t(SURFACE_LABELS[key])}</option>)}</select></label>
        {draft.surface === 'virtual_screen' && <WorkflowSizeField size={draft} change={patch} original={initialWorkflow} />}
        <label className="field"><span>{t('入口组件（可选）')}</span><input maxLength={512} value={draft.componentName ?? ''} onChange={e => patch({ componentName: e.target.value })} /></label>
        <label className="field"><span>{t('超时接手')}</span><select value={draft.aiRecoveryMode ?? 'off'} onChange={e => patch({ aiRecoveryMode: e.target.value as AutomationWorkflow['aiRecoveryMode'] })}>
          <option value="off">{t('关闭')}</option><option value="manual">{t('暂停等待确认')}</option><option value="auto">{t('自动接手')}</option></select></label>
        <NumberField label={t('AI 最多操作步数')} value={draft.aiMaxSteps ?? 3} min={1} max={10} change={aiMaxSteps => patch({ aiMaxSteps })} />
      </div>
      <div className="workflow-check-row">
        {([['enabled', t('启用该工作流')], ['autoLoadOnStart', t('执行时自动加载应用')], ['isHoming', t('公共归位流')], ['isWatchdog', t('弹窗守护')],
          ['harnessCallable', t('允许 Harness 调用')], ['aiSavePatch', t('保存 AI 候选补丁')]] as const).map(([key, text]) => <label key={key}>
          <input type="checkbox" checked={draft[key] ?? false} onChange={e => patch({ [key]: e.target.checked })} />{text}</label>)}
      </div>
      {steps.some(step => step.enabled && (step.aiRecoveryMode ?? draft.aiRecoveryMode ?? 'off') !== 'off') && <p className="settings-note">{t('AI 接手需要允许 Harness 调用。请在执行前选择接收会话，或从对话中启动。')}</p>}
    </details>
    <div className="workflow-steps-flow" data-testid="workflow-steps-flow">
      {steps.map((step, i) => {
        const open = selected === step.id
        const update = (change: Partial<WorkflowStep>) => patch({ steps: steps.map(item => item === step ? { ...step, ...change } : item) })
        return <div className="workflow-graph-row" key={step.id}>
          <section className={`workflow-step-card${open ? ' is-selected' : ''}${step.enabled ? '' : ' is-disabled'}`}>
            <button type="button" className="workflow-node-head" aria-expanded={open} onClick={() => { if (numberValid()) select(open ? null : step.id) }}>
              <span className="workflow-step-index">{i + 1}</span><span><strong>{step.title}</strong><small>{t(LOCATE_LABELS[step.locateMode])} · {t(ACTION_LABELS[step.action])}</small></span>
              <span className="workflow-chip">× {step.maxHits ?? 1}</span>
            </button>
            {open && <>
              <div className="workflow-step-toolbar">
                <label><input type="checkbox" aria-label={t('启用步骤 {0}', i + 1)} checked={step.enabled} onChange={e => update({ enabled: e.target.checked })} />{t('启用')}</label>
                <button type="button" className="icon-button" disabled={!i} aria-label={t('上移步骤 {0}', i + 1)} onClick={() => patch({ steps: move(steps, i, i - 1) })}><ArrowUp size={16} /></button>
                <button type="button" className="icon-button" disabled={i === steps.length - 1} aria-label={t('下移步骤 {0}', i + 1)} onClick={() => patch({ steps: move(steps, i, i + 1) })}><ArrowDown size={16} /></button>
                <button type="button" className="icon-button" disabled={full} aria-label={t('复制步骤 {0}', i + 1)} onClick={() => insert(i + 1, step)}><Copy size={16} /></button>
                <button type="button" className="icon-button" disabled={full} aria-label={t('在步骤 {0} 后插入步骤', i + 1)} onClick={() => insert(i + 1)}><Plus size={16} /></button>
                <button type="button" className="icon-button" disabled={steps.length === 1} aria-label={t('删除步骤 {0}', i + 1)} onClick={() => remove(step)}><Trash2 size={16} /></button>
              </div>
              <NodeFields step={step} index={i} steps={steps} defaultLimit={draft.aiMaxSteps ?? 3} update={update} retake={draft.surface === 'virtual_screen' ? () => { if (numberValid()) onRetake(draft, step.id) } : undefined} />
            </>}
          </section>
          <div className="workflow-links">
            {step.nextSteps?.length ? step.nextSteps.map((edge, rank) => <button type="button" key={edge.stepId} className="workflow-chip is-accent" onClick={() => { if (numberValid()) select(edge.stepId) }}>
              {rank + 1} → {title(edge.stepId)} {edge.jumpBack && `↩ ${t('执行后回跳')}`}</button>) : i < steps.length - 1 && step.action !== 'stop_task' && <ArrowDown size={17} />}
            {step.onErrorStepId && <span className="workflow-chip is-danger">{t('超时兜底')} → {title(step.onErrorStepId)}</span>}
          </div>
        </div>
      })}
    </div>
    {(localError || error) && <div className="workflow-editor-error" role="alert" data-testid="workflow-editor-error"><TriangleAlert size={16} />{localError ?? error}</div>}
    <div className="workflow-editor-footer">
      <button className="button button-secondary" type="button" disabled={full} onClick={() => insert(steps.length)}><Plus size={16} />{t('新增步骤')}</button>
      <button className="button button-primary" type="button" onClick={save} data-testid="workflow-editor-save"><Save size={16} />{t('保存工作流')}</button>
      <button className="button button-secondary" type="button" onClick={onCancel}>{t('取消编排')}</button>
    </div>
  </fieldset>
}
