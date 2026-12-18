import { useState } from 'react'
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
  type WorkflowCoordinates,
  type WorkflowLocateMode,
  type WorkflowNodeSelector,
  type WorkflowOcrMatchMode,
  type WorkflowOcrTarget,
  type WorkflowStep,
  type WorkflowStepAction,
  type WorkflowStepFailurePolicy,
  type WorkflowSurface,
  type WorkflowSwipeDirection,
} from '../platform/workflows'
import type { RuntimeBridge } from '../platform/types'
import { ApplicationPicker } from './ApplicationPicker'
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
}

const LOCATE_LABELS: Record<WorkflowLocateMode, string> = {
  ocr_first: 'OCR 优先（自动回退无障碍与坐标）',
  ocr_only: '仅 OCR 文字识别',
  a11y_first: '无障碍优先（自动回退 OCR 与坐标）',
  a11y_only: '仅无障碍节点',
  coordinate: '仅等比坐标',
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

const SOURCE_LABELS: Record<string, string> = {
  ocr: 'OCR 识别录制',
  a11y: '无障碍录制',
  both: 'OCR + 无障碍录制',
  coordinate: '坐标录制',
  manual: '手动添加',
}

function defaultOcrTarget(text = ''): WorkflowOcrTarget {
  return {
    text,
    matchMode: 'contains',
    occurrence: 0,
    preferNearest: true,
    regionHint: null,
    offsetXRatio: 0,
    offsetYRatio: 0,
    contextAnchors: [],
  }
}

function parseBoundedInt(raw: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function parseOptionalRatio(raw: string): number | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed)) return null
  return Math.min(1, Math.max(0, parsed))
}

function emptySelectorToNull(selector: WorkflowNodeSelector | null): WorkflowNodeSelector | null {
  if (selector === null) return null
  const cleaned: WorkflowNodeSelector = {
    viewId: sanitizeWorkflowInlineText(selector.viewId ?? '', 256) || null,
    text: sanitizeWorkflowInlineText(selector.text ?? '', 200) || null,
    textContains: sanitizeWorkflowInlineText(selector.textContains ?? '', 200) || null,
    desc: sanitizeWorkflowInlineText(selector.desc ?? '', 200) || null,
    className: sanitizeWorkflowInlineText(selector.className ?? '', 256) || null,
  }
  if (
    cleaned.viewId === null &&
    cleaned.text === null &&
    cleaned.textContains === null &&
    cleaned.desc === null &&
    cleaned.className === null
  ) {
    return null
  }
  return cleaned
}

function cleanStepForSave(step: WorkflowStep, index: number): WorkflowStep {
  const title = sanitizeWorkflowInlineText(step.title, AUTOMATION_WORKFLOW_LIMITS.maxTitleChars) || `步骤 ${index + 1}`
  const description = sanitizeWorkflowInlineText(step.description, AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars)
  const ocrText = sanitizeWorkflowInlineText(step.ocrTarget?.text ?? '', AUTOMATION_WORKFLOW_LIMITS.maxOcrTextChars)
  const ocrTarget: WorkflowOcrTarget | null = ocrText === ''
    ? null
    : {
        ...(step.ocrTarget ?? defaultOcrTarget(ocrText)),
        text: ocrText,
      }
  const selector = emptySelectorToNull(step.selector)
  const expectOcrText = sanitizeWorkflowInlineText(step.expectOcrText ?? '', AUTOMATION_WORKFLOW_LIMITS.maxOcrTextChars) || null
  const textInput = step.action === 'set_text'
    ? sanitizeWorkflowInlineText(step.textInput ?? '', AUTOMATION_WORKFLOW_LIMITS.maxTextInputChars)
    : null
  let coordinates: WorkflowCoordinates | null = step.coordinates
  if (step.action === 'swipe' && coordinates === null) {
    coordinates = {
      x: null,
      y: null,
      endX: null,
      endY: null,
      normX: null,
      normY: null,
      normEndX: null,
      normEndY: null,
      direction: 'up',
      durationMs: 350,
    }
  }
  let locateMode = step.locateMode
  if (step.action === 'ocr_assert') {
    locateMode = 'ocr_only'
  } else if (step.action === 'back' || step.action === 'wait' || step.action === 'launch') {
    locateMode = 'coordinate'
  }
  return {
    ...step,
    title,
    description,
    locateMode,
    ocrTarget,
    selector,
    coordinates,
    textInput: textInput === '' ? null : textInput,
    expectOcrText,
  }
}

export function AutomationWorkflowEditor({
  bridge,
  mode,
  initialWorkflow,
  busy,
  error,
  onSave,
  onCancel,
}: {
  bridge: RuntimeBridge
  mode: AutomationWorkflowWriteMode
  initialWorkflow: AutomationWorkflow
  busy: boolean
  error: string | null
  onSave: (workflow: AutomationWorkflow) => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState<AutomationWorkflow>(() => ({
    ...initialWorkflow,
    steps: initialWorkflow.steps.map(step => ({ ...step })),
  }))
  const [localError, setLocalError] = useState<string | null>(null)

  const updateStep = (index: number, updater: (step: WorkflowStep) => WorkflowStep): void => {
    setLocalError(null)
    setDraft(current => ({
      ...current,
      steps: current.steps.map((step, stepIndex) => (stepIndex === index ? updater(step) : step)),
    }))
  }

  const moveStep = (index: number, delta: -1 | 1): void => {
    const targetIndex = index + delta
    if (targetIndex < 0 || targetIndex >= draft.steps.length) return
    setLocalError(null)
    setDraft(current => {
      const next = [...current.steps]
      const [item] = next.splice(index, 1)
      next.splice(targetIndex, 0, item)
      return { ...current, steps: next }
    })
  }

  const insertStepAfter = (index: number): void => {
    if (draft.steps.length >= AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow) {
      setLocalError(t('单个工作流最多 {0} 个步骤', AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow))
      return
    }
    setLocalError(null)
    setDraft(current => {
      const next = [...current.steps]
      next.splice(index + 1, 0, createBlankWorkflowStep(index + 1))
      return { ...current, steps: next }
    })
  }

  const duplicateStep = (index: number): void => {
    if (draft.steps.length >= AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow) {
      setLocalError(t('单个工作流最多 {0} 个步骤', AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow))
      return
    }
    setLocalError(null)
    setDraft(current => {
      const source = current.steps[index]
      const copy: WorkflowStep = {
        ...source,
        id: createWorkflowId('step'),
        title: sanitizeWorkflowInlineText(`${source.title} (副本)`, AUTOMATION_WORKFLOW_LIMITS.maxTitleChars),
        ocrTarget: source.ocrTarget ? { ...source.ocrTarget, contextAnchors: [...source.ocrTarget.contextAnchors] } : null,
        selector: source.selector ? { ...source.selector } : null,
        coordinates: source.coordinates ? { ...source.coordinates } : null,
        recordedMeta: source.recordedMeta ? { ...source.recordedMeta } : null,
      }
      const next = [...current.steps]
      next.splice(index + 1, 0, copy)
      return { ...current, steps: next }
    })
  }

  const removeStep = (index: number): void => {
    if (draft.steps.length <= 1) return
    setLocalError(null)
    setDraft(current => ({
      ...current,
      steps: current.steps.filter((_, stepIndex) => stepIndex !== index),
    }))
  }

  const handleSubmit = (event: React.FormEvent): void => {
    event.preventDefault()
    setLocalError(null)
    const now = Date.now()
    const candidate: AutomationWorkflow = {
      ...draft,
      schema: 1,
      name: sanitizeWorkflowInlineText(draft.name, AUTOMATION_WORKFLOW_LIMITS.maxNameChars),
      description: sanitizeWorkflowInlineText(draft.description, AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars),
      packageName: draft.packageName.trim(),
      componentName: sanitizeWorkflowInlineText(draft.componentName ?? '', 512) || null,
      createdAtMs: draft.createdAtMs > 0 ? draft.createdAtMs : now,
      updatedAtMs: now,
      steps: draft.steps.map((step, index) => cleanStepForSave(step, index)),
    }
    try {
      const validated = assertAutomationWorkflowInput(candidate)
      onSave(validated)
    } catch (failure) {
      setLocalError(failure instanceof Error ? failure.message : t('工作流内容不合法，请检查后重试'))
    }
  }

  const displayError = localError ?? error

  return (
    <form className="workflow-editor" data-testid="automation-workflow-editor" onSubmit={handleSubmit}>
      <div className="workflow-editor-header">
        <h4>{mode === 'create' ? t('新建工作流编排') : t('编排工作流步骤')}</h4>
        <button className="button button-secondary compact-button" type="button" onClick={onCancel} disabled={busy}>
          <X size={16} />{t('取消编排')}
        </button>
      </div>

      <div className="workflow-editor-meta">
        <label className="field">
          <span>{t('工作流名称')}</span>
          <input
            type="text"
            value={draft.name}
            maxLength={AUTOMATION_WORKFLOW_LIMITS.maxNameChars}
            disabled={busy}
            aria-label={t('工作流名称')}
            placeholder={t('例如：每日签到与领券流程')}
            onChange={event => {
              setLocalError(null)
              setDraft(current => ({ ...current, name: event.target.value }))
            }}
          />
        </label>

        <label className="field">
          <span>{t('目标应用包名')}</span>
          <input
            type="text"
            value={draft.packageName}
            disabled={busy}
            aria-label={t('工作流目标应用包名')}
            placeholder="com.example.app"
            onChange={event => {
              setLocalError(null)
              setDraft(current => ({ ...current, packageName: event.target.value }))
            }}
          />
        </label>

        <div className="workflow-editor-full">
          <ApplicationPicker
            bridge={bridge}
            selected={draft.packageName ? [draft.packageName] : []}
            disabled={busy}
            onChange={packages => {
              const latest = packages[packages.length - 1] ?? ''
              if (latest !== '') {
                setLocalError(null)
                setDraft(current => ({ ...current, packageName: latest, componentName: null }))
              }
            }}
          />
        </div>

        <label className="field workflow-editor-full">
          <span>{t('工作流整体描述')}</span>
          <textarea
            rows={2}
            value={draft.description}
            maxLength={AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars}
            disabled={busy}
            aria-label={t('工作流整体描述')}
            placeholder={t('描述整个工作流的触发目的、前置条件与预期效果')}
            onChange={event => {
              setLocalError(null)
              setDraft(current => ({ ...current, description: event.target.value }))
            }}
          />
        </label>

        <label className="field">
          <span>{t('执行画面')}</span>
          <select
            value={draft.surface}
            disabled={busy}
            aria-label={t('执行画面')}
            onChange={event => setDraft(current => ({ ...current, surface: event.target.value as WorkflowSurface }))}
          >
            {WORKFLOW_SURFACES.map(surface => (
              <option key={surface} value={surface}>{t(SURFACE_LABELS[surface])}</option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>{t('入口组件（可选）')}</span>
          <input
            type="text"
            value={draft.componentName ?? ''}
            disabled={busy}
            aria-label={t('入口组件（可选）')}
            placeholder={t('留空则使用应用默认入口')}
            onChange={event => setDraft(current => ({
              ...current,
              componentName: event.target.value.trim() === '' ? null : event.target.value,
            }))}
          />
        </label>
      </div>

      <div className="workflow-editor-switches">
        <label className="toggle-row">
          <span>
            <strong>{t('启用该工作流')}</strong>
            <small>{t('停用后不会响应执行请求')}</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={draft.enabled}
            disabled={busy}
            onChange={event => setDraft(current => ({ ...current, enabled: event.target.checked }))}
          />
        </label>
        <label className="toggle-row">
          <span>
            <strong>{t('执行时自动加载应用')}</strong>
            <small>{t('自动拉起副屏并打开目标应用后再按步骤继续')}</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={draft.autoLoadOnStart}
            disabled={busy}
            onChange={event => setDraft(current => ({ ...current, autoLoadOnStart: event.target.checked }))}
          />
        </label>
      </div>

      <div className="workflow-steps-flow" data-testid="workflow-steps-flow">
        {draft.steps.map((step, index) => {
          const supportsLocate = step.action === 'tap' || step.action === 'long_press' || step.action === 'set_text' || step.action === 'swipe'
          const showsOcr = supportsLocate || step.action === 'ocr_assert'
          const sourceLabel = step.recordedMeta ? SOURCE_LABELS[step.recordedMeta.recognizedBy] : null
          return (
            <div key={step.id}>
              {index > 0 && (
                <div className="workflow-step-connector" aria-hidden="true">
                  <ArrowDown size={15} />
                </div>
              )}
              <section
                className={`workflow-step-card${step.enabled ? '' : ' is-disabled'}`}
                data-testid={`workflow-step-${index}`}
                aria-label={t('步骤 {0}', index + 1)}
              >
                <div className="workflow-step-head">
                  <div className="workflow-step-badges">
                    <span className="workflow-step-index">{index + 1}</span>
                    <span className="workflow-step-tag">{t(ACTION_LABELS[step.action])}</span>
                    {sourceLabel !== null && (
                      <span className={`workflow-step-tag${step.ocrTarget !== null ? ' is-ocr' : ''}`}>
                        {t(sourceLabel)}
                      </span>
                    )}
                    {step.ocrTarget !== null && step.ocrTarget.text !== '' && (
                      <span className="workflow-step-tag is-ocr">OCR: {step.ocrTarget.text}</span>
                    )}
                  </div>
                  <div className="workflow-step-toolbar">
                    <label className="workflow-step-tag">
                      <input
                        type="checkbox"
                        checked={step.enabled}
                        disabled={busy}
                        aria-label={t('启用步骤 {0}', index + 1)}
                        onChange={event => updateStep(index, current => ({ ...current, enabled: event.target.checked }))}
                      />
                      <span>{step.enabled ? t('启用') : t('已跳过')}</span>
                    </label>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      aria-label={t('上移步骤 {0}', index + 1)}
                      disabled={busy || index === 0}
                      onClick={() => moveStep(index, -1)}
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      aria-label={t('下移步骤 {0}', index + 1)}
                      disabled={busy || index === draft.steps.length - 1}
                      onClick={() => moveStep(index, 1)}
                    >
                      <ArrowDown size={15} />
                    </button>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      aria-label={t('复制步骤 {0}', index + 1)}
                      disabled={busy || draft.steps.length >= AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow}
                      onClick={() => duplicateStep(index)}
                    >
                      <Copy size={15} />
                    </button>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      aria-label={t('在步骤 {0} 后插入步骤', index + 1)}
                      disabled={busy || draft.steps.length >= AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow}
                      onClick={() => insertStepAfter(index)}
                    >
                      <Plus size={15} />
                    </button>
                    <button
                      className="button button-secondary compact-button"
                      type="button"
                      aria-label={t('删除步骤 {0}', index + 1)}
                      disabled={busy || draft.steps.length <= 1}
                      onClick={() => removeStep(index)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                <div className="workflow-step-grid">
                  <label className="field">
                    <span>{t('步骤标题')}</span>
                    <input
                      type="text"
                      value={step.title}
                      maxLength={AUTOMATION_WORKFLOW_LIMITS.maxTitleChars}
                      disabled={busy}
                      aria-label={t('步骤 {0} 标题', index + 1)}
                      onChange={event => updateStep(index, current => ({ ...current, title: event.target.value }))}
                    />
                  </label>

                  <label className="field">
                    <span>{t('执行动作')}</span>
                    <select
                      value={step.action}
                      disabled={busy}
                      aria-label={t('步骤 {0} 执行动作', index + 1)}
                      onChange={event => {
                        const nextAction = event.target.value as WorkflowStepAction
                        updateStep(index, current => ({
                          ...current,
                          action: nextAction,
                          locateMode: nextAction === 'ocr_assert' ? 'ocr_only' : current.locateMode,
                          ocrTarget: nextAction === 'ocr_assert' && current.ocrTarget === null
                            ? defaultOcrTarget()
                            : current.ocrTarget,
                          coordinates: nextAction === 'swipe' && current.coordinates === null
                            ? {
                                x: null, y: null, endX: null, endY: null,
                                normX: null, normY: null, normEndX: null, normEndY: null,
                                direction: 'up', durationMs: 350,
                              }
                            : current.coordinates,
                        }))
                      }}
                    >
                      {WORKFLOW_STEP_ACTIONS.map(action => (
                        <option key={action} value={action}>{t(ACTION_LABELS[action])}</option>
                      ))}
                    </select>
                  </label>

                  {supportsLocate && (
                    <label className="field">
                      <span>{t('定位方式')}</span>
                      <select
                        value={step.locateMode}
                        disabled={busy}
                        aria-label={t('步骤 {0} 定位方式', index + 1)}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          locateMode: event.target.value as WorkflowLocateMode,
                        }))}
                      >
                        {WORKFLOW_LOCATE_MODES.map(locate => (
                          <option key={locate} value={locate}>{t(LOCATE_LABELS[locate])}</option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label className="field workflow-editor-full">
                    <span>{t('步骤详细描述')}</span>
                    <textarea
                      rows={2}
                      value={step.description}
                      maxLength={AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars}
                      disabled={busy}
                      aria-label={t('步骤 {0} 详细描述', index + 1)}
                      placeholder={t('自由补充这一步要做什么、在什么页面触发、需要注意什么')}
                      onChange={event => updateStep(index, current => ({ ...current, description: event.target.value }))}
                    />
                  </label>
                </div>

                {showsOcr && (
                  <div className="workflow-ocr-box">
                    <p className="workflow-ocr-box-title">{t('OCR 文字识别定位（复刻用户在画面上的操作）')}</p>
                    <div className="workflow-step-grid">
                      <label className="field">
                        <span>{t('OCR 识别文字')}</span>
                        <input
                          type="text"
                          value={step.ocrTarget?.text ?? ''}
                          maxLength={AUTOMATION_WORKFLOW_LIMITS.maxOcrTextChars}
                          disabled={busy}
                          aria-label={t('步骤 {0} OCR 识别文字', index + 1)}
                          placeholder={t('输入画面中按钮或区域的文字，留空则走无障碍/坐标')}
                          onChange={event => {
                            const text = event.target.value
                            updateStep(index, current => ({
                              ...current,
                              ocrTarget: text === ''
                                ? null
                                : { ...(current.ocrTarget ?? defaultOcrTarget()), text },
                            }))
                          }}
                        />
                      </label>
                      <label className="field">
                        <span>{t('OCR 匹配方式')}</span>
                        <select
                          value={step.ocrTarget?.matchMode ?? 'contains'}
                          disabled={busy || step.ocrTarget === null}
                          aria-label={t('步骤 {0} OCR 匹配方式', index + 1)}
                          onChange={event => updateStep(index, current => ({
                            ...current,
                            ocrTarget: current.ocrTarget === null
                              ? null
                              : { ...current.ocrTarget, matchMode: event.target.value as WorkflowOcrMatchMode },
                          }))}
                        >
                          {WORKFLOW_OCR_MATCH_MODES.map(matchMode => (
                            <option key={matchMode} value={matchMode}>{t(OCR_MATCH_LABELS[matchMode])}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    {step.ocrTarget !== null && (
                      <div className="workflow-anchors-row">
                        <label>
                          <input
                            type="checkbox"
                            checked={step.ocrTarget.preferNearest}
                            disabled={busy}
                            onChange={event => updateStep(index, current => ({
                              ...current,
                              ocrTarget: current.ocrTarget === null
                                ? null
                                : { ...current.ocrTarget, preferNearest: event.target.checked },
                            }))}
                          />{' '}
                          {t('优先匹配录制区域附近')}
                        </label>
                        {step.ocrTarget.regionHint !== null && (
                          <span>
                            {t('录制区域：')}
                            {step.ocrTarget.regionHint.map(value => `${Math.round(value * 100)}%`).join(' / ')}
                          </span>
                        )}
                        {step.ocrTarget.contextAnchors.length > 0 && (
                          <span>
                            {t('周边锚点：{0}', step.ocrTarget.contextAnchors.join('、'))}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {step.action === 'set_text' && (
                  <div className="workflow-step-grid">
                    <label className="field">
                      <span>{t('要输入的文字')}</span>
                      <input
                        type="text"
                        value={step.textInput ?? ''}
                        maxLength={AUTOMATION_WORKFLOW_LIMITS.maxTextInputChars}
                        disabled={busy}
                        aria-label={t('步骤 {0} 输入文字', index + 1)}
                        placeholder={t('输入要在目标输入框写入的文本')}
                        onChange={event => updateStep(index, current => ({ ...current, textInput: event.target.value }))}
                      />
                    </label>
                    <label className="toggle-row">
                      <span>
                        <strong>{t('输入后提交回车')}</strong>
                        <small>{t('自动触发确认/搜索键')}</small>
                      </span>
                      <input
                        type="checkbox"
                        role="switch"
                        checked={step.submitInput}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({ ...current, submitInput: event.target.checked }))}
                      />
                    </label>
                  </div>
                )}

                {step.action === 'swipe' && (
                  <div className="workflow-step-grid">
                    <label className="field">
                      <span>{t('滑动方向')}</span>
                      <select
                        value={step.coordinates?.direction ?? 'up'}
                        disabled={busy}
                        aria-label={t('步骤 {0} 滑动方向', index + 1)}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          coordinates: {
                            x: current.coordinates?.x ?? null,
                            y: current.coordinates?.y ?? null,
                            endX: current.coordinates?.endX ?? null,
                            endY: current.coordinates?.endY ?? null,
                            normX: current.coordinates?.normX ?? null,
                            normY: current.coordinates?.normY ?? null,
                            normEndX: current.coordinates?.normEndX ?? null,
                            normEndY: current.coordinates?.normEndY ?? null,
                            direction: event.target.value as WorkflowSwipeDirection,
                            durationMs: current.coordinates?.durationMs ?? 350,
                          },
                        }))}
                      >
                        {WORKFLOW_SWIPE_DIRECTIONS.map(direction => (
                          <option key={direction} value={direction}>{t(SWIPE_LABELS[direction])}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>{t('滑动时长（毫秒）')}</span>
                      <input
                        type="number"
                        min={AUTOMATION_WORKFLOW_LIMITS.durationMs.min}
                        max={AUTOMATION_WORKFLOW_LIMITS.durationMs.max}
                        value={step.coordinates?.durationMs ?? 350}
                        disabled={busy}
                        onChange={event => {
                          const durationMs = parseBoundedInt(
                            event.target.value,
                            350,
                            AUTOMATION_WORKFLOW_LIMITS.durationMs.min,
                            AUTOMATION_WORKFLOW_LIMITS.durationMs.max,
                          )
                          updateStep(index, current => ({
                            ...current,
                            coordinates: {
                              x: current.coordinates?.x ?? null,
                              y: current.coordinates?.y ?? null,
                              endX: current.coordinates?.endX ?? null,
                              endY: current.coordinates?.endY ?? null,
                              normX: current.coordinates?.normX ?? null,
                              normY: current.coordinates?.normY ?? null,
                              normEndX: current.coordinates?.normEndX ?? null,
                              normEndY: current.coordinates?.normEndY ?? null,
                              direction: current.coordinates?.direction ?? 'up',
                              durationMs,
                            },
                          }))
                        }}
                      />
                    </label>
                  </div>
                )}

                <details className="workflow-step-advanced">
                  <summary>{t('高级参数：时序、容错、完成校验与坐标/无障碍回退')}</summary>
                  <div className="workflow-step-grid">
                    <label className="field">
                      <span>{t('前置等待（毫秒）')}</span>
                      <input
                        type="number"
                        min={AUTOMATION_WORKFLOW_LIMITS.waitBeforeMs.min}
                        max={AUTOMATION_WORKFLOW_LIMITS.waitBeforeMs.max}
                        value={step.waitBeforeMs}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          waitBeforeMs: parseBoundedInt(
                            event.target.value,
                            current.waitBeforeMs,
                            AUTOMATION_WORKFLOW_LIMITS.waitBeforeMs.min,
                            AUTOMATION_WORKFLOW_LIMITS.waitBeforeMs.max,
                          ),
                        }))}
                      />
                    </label>
                    <label className="field">
                      <span>{t('等待目标超时（毫秒）')}</span>
                      <input
                        type="number"
                        min={AUTOMATION_WORKFLOW_LIMITS.timeoutMs.min}
                        max={AUTOMATION_WORKFLOW_LIMITS.timeoutMs.max}
                        value={step.timeoutMs}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          timeoutMs: parseBoundedInt(
                            event.target.value,
                            current.timeoutMs,
                            AUTOMATION_WORKFLOW_LIMITS.timeoutMs.min,
                            AUTOMATION_WORKFLOW_LIMITS.timeoutMs.max,
                          ),
                        }))}
                      />
                    </label>
                    <label className="field">
                      <span>{t('后置稳定（毫秒）')}</span>
                      <input
                        type="number"
                        min={AUTOMATION_WORKFLOW_LIMITS.settleAfterMs.min}
                        max={AUTOMATION_WORKFLOW_LIMITS.settleAfterMs.max}
                        value={step.settleAfterMs}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          settleAfterMs: parseBoundedInt(
                            event.target.value,
                            current.settleAfterMs,
                            AUTOMATION_WORKFLOW_LIMITS.settleAfterMs.min,
                            AUTOMATION_WORKFLOW_LIMITS.settleAfterMs.max,
                          ),
                        }))}
                      />
                    </label>
                    <label className="field">
                      <span>{t('失败重试次数')}</span>
                      <input
                        type="number"
                        min={AUTOMATION_WORKFLOW_LIMITS.retries.min}
                        max={AUTOMATION_WORKFLOW_LIMITS.retries.max}
                        value={step.retries}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          retries: parseBoundedInt(
                            event.target.value,
                            current.retries,
                            AUTOMATION_WORKFLOW_LIMITS.retries.min,
                            AUTOMATION_WORKFLOW_LIMITS.retries.max,
                          ),
                        }))}
                      />
                    </label>
                    <label className="field">
                      <span>{t('失败策略')}</span>
                      <select
                        value={step.onFailure}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          onFailure: event.target.value as WorkflowStepFailurePolicy,
                        }))}
                      >
                        {WORKFLOW_FAILURE_POLICIES.map(policy => (
                          <option key={policy} value={policy}>{t(FAILURE_LABELS[policy])}</option>
                        ))}
                      </select>
                    </label>
                    <label className="toggle-row">
                      <span>
                        <strong>{t('可选步骤')}</strong>
                        <small>{t('目标未出现时自动跳过')}</small>
                      </span>
                      <input
                        type="checkbox"
                        role="switch"
                        checked={step.optional}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({ ...current, optional: event.target.checked }))}
                      />
                    </label>
                    <label className="field">
                      <span>{t('完成后期望 OCR 文字（可选）')}</span>
                      <input
                        type="text"
                        value={step.expectOcrText ?? ''}
                        maxLength={AUTOMATION_WORKFLOW_LIMITS.maxOcrTextChars}
                        disabled={busy}
                        placeholder={t('例如：签到成功')}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          expectOcrText: event.target.value === '' ? null : event.target.value,
                        }))}
                      />
                    </label>
                    <label className="field">
                      <span>{t('完成校验匹配方式')}</span>
                      <select
                        value={step.expectOcrMatchMode}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          expectOcrMatchMode: event.target.value as WorkflowOcrMatchMode,
                        }))}
                      >
                        {WORKFLOW_OCR_MATCH_MODES.map(matchMode => (
                          <option key={matchMode} value={matchMode}>{t(OCR_MATCH_LABELS[matchMode])}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>{t('无障碍视图 ID（回退）')}</span>
                      <input
                        type="text"
                        value={step.selector?.viewId ?? ''}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          selector: {
                            viewId: event.target.value || null,
                            text: current.selector?.text ?? null,
                            textContains: current.selector?.textContains ?? null,
                            desc: current.selector?.desc ?? null,
                            className: current.selector?.className ?? null,
                          },
                        }))}
                      />
                    </label>
                    <label className="field">
                      <span>{t('无障碍文本（回退）')}</span>
                      <input
                        type="text"
                        value={step.selector?.text ?? ''}
                        disabled={busy}
                        onChange={event => updateStep(index, current => ({
                          ...current,
                          selector: {
                            viewId: current.selector?.viewId ?? null,
                            text: event.target.value || null,
                            textContains: current.selector?.textContains ?? null,
                            desc: current.selector?.desc ?? null,
                            className: current.selector?.className ?? null,
                          },
                        }))}
                      />
                    </label>
                    <label className="field">
                      <span>{t('相对坐标 X（0~1）')}</span>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={1}
                        value={step.coordinates?.normX ?? ''}
                        disabled={busy}
                        onChange={event => {
                          const normX = parseOptionalRatio(event.target.value)
                          updateStep(index, current => ({
                            ...current,
                            coordinates: normX === null && (current.coordinates?.normY ?? null) === null
                              ? null
                              : {
                                  x: null,
                                  y: null,
                                  endX: current.coordinates?.endX ?? null,
                                  endY: current.coordinates?.endY ?? null,
                                  normX,
                                  normY: current.coordinates?.normY ?? 0.5,
                                  normEndX: current.coordinates?.normEndX ?? null,
                                  normEndY: current.coordinates?.normEndY ?? null,
                                  direction: current.coordinates?.direction ?? null,
                                  durationMs: current.coordinates?.durationMs ?? null,
                                },
                          }))
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>{t('相对坐标 Y（0~1）')}</span>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        max={1}
                        value={step.coordinates?.normY ?? ''}
                        disabled={busy}
                        onChange={event => {
                          const normY = parseOptionalRatio(event.target.value)
                          updateStep(index, current => ({
                            ...current,
                            coordinates: normY === null && (current.coordinates?.normX ?? null) === null
                              ? null
                              : {
                                  x: null,
                                  y: null,
                                  endX: current.coordinates?.endX ?? null,
                                  endY: current.coordinates?.endY ?? null,
                                  normX: current.coordinates?.normX ?? 0.5,
                                  normY,
                                  normEndX: current.coordinates?.normEndX ?? null,
                                  normEndY: current.coordinates?.normEndY ?? null,
                                  direction: current.coordinates?.direction ?? null,
                                  durationMs: current.coordinates?.durationMs ?? null,
                                },
                          }))
                        }}
                      />
                    </label>
                  </div>
                </details>
              </section>
            </div>
          )
        })}
      </div>

      {displayError !== null && (
        <div className="workflow-editor-error" role="alert" data-testid="workflow-editor-error">
          <TriangleAlert size={16} />
          <span>{displayError}</span>
        </div>
      )}

      <div className="workflow-editor-footer">
        <button
          className="button button-secondary"
          type="button"
          disabled={busy || draft.steps.length >= AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow}
          onClick={() => insertStepAfter(draft.steps.length - 1)}
        >
          <Plus size={16} />{t('新增步骤')}
        </button>
        <button className="button" type="submit" disabled={busy} data-testid="workflow-editor-save">
          <Save size={16} />{t('保存工作流')}
        </button>
        <button className="button button-secondary" type="button" disabled={busy} onClick={onCancel}>
          {t('取消编排')}
        </button>
      </div>
    </form>
  )
}
