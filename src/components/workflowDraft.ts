import {
  AUTOMATION_WORKFLOW_LIMITS, sanitizeWorkflowInlineText, type WorkflowCoordinates,
  type WorkflowNodeSelector, type WorkflowOcrTarget, type WorkflowStep, type WorkflowRect,
} from '../platform/workflows'

export function defaultOcrTarget(text = ''): WorkflowOcrTarget {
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

export function cleanStepForSave(step: WorkflowStep, index: number): WorkflowStep {
  const title = sanitizeWorkflowInlineText(step.title, AUTOMATION_WORKFLOW_LIMITS.maxTitleChars) || `步骤 ${index + 1}`
  const description = sanitizeWorkflowInlineText(step.description, AUTOMATION_WORKFLOW_LIMITS.maxDescriptionChars)
  const ocrText = sanitizeWorkflowInlineText(step.ocrTarget?.text ?? '', AUTOMATION_WORKFLOW_LIMITS.maxOcrTextChars)
  const ocrTarget: WorkflowOcrTarget | null = ocrText === ''
    ? null
    : {
        ...(step.ocrTarget ?? defaultOcrTarget(ocrText)),
        text: ocrText,
        alternatives: step.ocrTarget?.alternatives?.map(text => text.trim()).filter(Boolean),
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
  const locateMode = step.action === 'ocr_assert' && step.locateMode !== 'template_and_ocr' ? 'ocr_only' : step.locateMode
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

export function coordinatesOf(step: WorkflowStep): WorkflowCoordinates {
  return step.coordinates ?? { x: null, y: null, endX: null, endY: null, normX: null, normY: null,
    normEndX: null, normEndY: null, direction: null, durationMs: null }
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se'
export const clamp = (n: number, max: number, min = 0) => Math.max(min, Math.min(max, n))
/** 只按原帧像素运算，区域为左闭右开。移动整体时保持尺寸；拉角时对角固定。 */
export function adjustRect(rect: WorkflowRect, corner: Corner | 'move', dx: number, dy: number, w: number, h: number): WorkflowRect {
  const [l, top, r, b] = rect
  if (corner === 'move') {
    const x = clamp(dx, w - r, -l), y = clamp(dy, h - b, -top)
    return [l + x, top + y, r + x, b + y]
  }
  return [corner.endsWith('w') ? clamp(l + dx, r - 1) : l, corner.startsWith('n') ? clamp(top + dy, b - 1) : top,
    corner.endsWith('e') ? clamp(r + dx, w, l + 1) : r, corner.startsWith('s') ? clamp(b + dy, h, top + 1) : b]
}
