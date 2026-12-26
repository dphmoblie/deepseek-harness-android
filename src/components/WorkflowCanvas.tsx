import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Camera, Crosshair, RefreshCw, Undo2, ZoomIn, ZoomOut } from 'lucide-react'
import { t } from '../i18n'
import type { RuntimeBridge } from '../platform/types'
import {
  AUTOMATION_WORKFLOW_LIMITS, createBlankWorkflowStep, validateWorkflowStep, type AutomationWorkflow,
  type VirtualScreenStaticFrame, type WorkflowLocateMode, type WorkflowRect, type WorkflowStep,
} from '../platform/workflows'
import { errorMessage } from '../ui/messages'
import { cleanStepForSave, coordinatesOf, adjustRect, clamp, type Corner } from './workflowDraft'
import { NumberField, WorkflowActionFields, WorkflowOcrFields } from './AutomationWorkflowEditor'

type Point = [number, number]
const corners: Corner[] = ['nw', 'ne', 'sw', 'se']
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
const position = (e: PointerEvent): Point => [e.clientX, e.clientY]

function FrameView({ frame, rect, change, target, point, pass, disabled }: {
  frame: VirtualScreenStaticFrame; rect: WorkflowRect; change: (rect: WorkflowRect) => void
  target: Point | null; point?: (target: Point) => void; pass?: (start: Point, end: Point, duration: number) => void; disabled: boolean
}) {
  const { width: w, height: h } = frame
  const [zoom, setZoom] = useState(1)
  const [corner, setCorner] = useState<Corner | 'move'>('move')
  const [delta, setDelta] = useState(1)
  const image = useRef<HTMLImageElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const drag = useRef<{ start: Point; time: number; handle: Corner | 'move' | 'draw'; rect: WorkflowRect } | null>(null)
  const pinch = useRef<{ span: number; x: number; y: number } | null>(null)
  const center = useRef<Point | null>(null)
  // 保持两指下方的原图位置不变；间距不变时也允许在放大图上平移，不能误记一次点击。
  function pan() {
    const anchor = pinch.current, mid = center.current, img = image.current
    const viewport = img?.parentElement?.parentElement
    if (!anchor || !mid || !viewport || !img) return
    const box = img.getBoundingClientRect()
    viewport.scrollLeft += box.left + box.width * anchor.x - mid[0]
    viewport.scrollTop += box.top + box.height * anchor.y - mid[1]
  }
  useLayoutEffect(pan, [zoom])
  function pixel(e: PointerEvent): Point {
    const box = image.current!.getBoundingClientRect()
    return [clamp(Math.round((e.clientX - box.left) * w / (box.width || 1)), w), clamp(Math.round((e.clientY - box.top) * h / (box.height || 1)), h)]
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (disabled || e.button !== 0) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const active = pointers.current
    active.set(e.pointerId, position(e))
    if (active.size > 1) {
      drag.current = null
      const [a, b] = [...active.values()]
      const box = image.current!.getBoundingClientRect()
      if (box.width && box.height) pinch.current = {
        span: Math.max(1, distance(a, b)) / zoom,
        x: ((a[0] + b[0]) / 2 - box.left) / box.width,
        y: ((a[1] + b[1]) / 2 - box.top) / box.height,
      }
      return
    }
    const handle = (e.target as HTMLElement).dataset.handle as Corner | 'move' | undefined
    setCorner(handle ?? 'move')
    drag.current = { start: pixel(e), time: Date.now(), handle: handle ?? 'draw', rect }
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const active = pointers.current
    if (disabled || !active.has(e.pointerId)) return
    active.set(e.pointerId, position(e))
    if (active.size === 2 && pinch.current) {
      const [a, b] = [...active.values()]
      center.current = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const next = clamp(distance(a, b) / pinch.current.span, 6, 1)
      if (zoom === next) pan()
      else setZoom(next)
      return
    }
    const current = drag.current
    if (!current || point || pass) return
    const [x, y] = pixel(e), [sx, sy] = current.start
    if (current.handle === 'draw') {
      if (x !== sx && y !== sy) change([Math.min(sx, x), Math.min(sy, y), Math.max(sx, x), Math.max(sy, y)])
    } else change(adjustRect(current.rect, current.handle, x - sx, y - sy, w, h))
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!pointers.current.delete(e.pointerId)) return
    if (pointers.current.size < 2) { pinch.current = null; center.current = null }
    drag.current = null
    if (!current || disabled || e.type === 'pointercancel') return
    if (pass) pass(current.start, pixel(e), Date.now() - current.time)
    else if (point) point(pixel(e))
  }
  const [l, top, r, b] = rect
  return <>
    <div className="workflow-actions-row">
      <button className="icon-button" type="button" aria-label={t('缩小')} onClick={() => setZoom(Math.max(1, zoom - 0.5))}><ZoomOut size={18} /></button>
      <button type="button" className="workflow-chip" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
      <button className="icon-button" type="button" aria-label={t('放大')} onClick={() => setZoom(Math.min(6, zoom + 0.5))}><ZoomIn size={18} /></button>
      <small>{w} × {h} px</small>
    </div>
    <div className="workflow-viewport" data-workflow-gesture>
      <div className="workflow-frame" data-testid="workflow-frame" style={{ width: `${zoom * 100}%` }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <img ref={image} src={frame.imageDataUrl} alt={t('副屏静态帧')} draggable={false} />
        {!pass && <div className="workflow-rect" data-handle="move" style={{ left: `${100 * l / w}%`, top: `${100 * top / h}%`, width: `${100 * (r - l) / w}%`, height: `${100 * (b - top) / h}%` }}>
          {!point && corners.map((key, i) => <button key={key} type="button" data-handle={key} aria-label={t('调整角点 {0}', i + 1)}
            aria-pressed={corner === key} className={`workflow-handle ${key}`} onClick={() => setCorner(key)} />)}
        </div>}
        {!pass && target && <Crosshair className="workflow-crosshair" style={{ left: `${100 * target[0] / w}%`, top: `${100 * target[1] / h}%` }} />}
      </div>
    </div>
    {!pass && !point && <div className="workflow-actions-row">
      <button type="button" className="workflow-chip" onClick={() => setCorner('move')}>{corner === 'move' ? t('整体移动') : t('调整角点 {0}', corners.indexOf(corner) + 1)}</button>
      <button type="button" className="workflow-chip" onClick={() => setDelta(delta === 1 ? 5 : 1)}>±{delta} px</button>
      {(['←', '↑', '↓', '→'] as const).map((arrow, i) => <button className="icon-button" key={arrow} type="button" onClick={() => change(adjustRect(rect, corner,
        [-delta, 0, 0, delta][i], [0, -delta, delta, 0][i], w, h))}>{arrow}</button>)}
      <small>({l}, {top}) · {r - l} × {b - top} px</small>
    </div>}
  </>
}

function MaskEditor({ frame, rect, masks, update }: {
  frame: VirtualScreenStaticFrame; rect: WorkflowRect; masks: WorkflowRect[]; update: (next: WorkflowRect[]) => void
}) {
  const [l, top, r, b] = rect
  const [size, setSize] = useState(10)
  const last = useRef<Point | null>(null)
  function paint(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    if (!box.width || !box.height || masks.length >= 64) return
    const x = clamp((event.clientX - box.left) / box.width, 1), y = clamp((event.clientY - box.top) / box.height, 1)
    const radius = size / 200
    if (last.current && distance(last.current, [x, y]) < radius / 2) return
    last.current = [x, y]
    update([...masks, [clamp(x - radius, 1), clamp(y - radius, 1), clamp(x + radius, 1), clamp(y + radius, 1)]])
  }
  return <details className="workflow-options"><summary>{t('绿幕遮罩')} · {masks.length} / 64</summary>
    <p className="settings-note">{t('在图块上涂抹要忽略的背景，保留目标特征。')}</p>
    <svg className="workflow-mask" data-workflow-gesture viewBox={`${l} ${top} ${r - l} ${b - top}`} style={{ maxWidth: `${38 * (r - l) / (b - top)}vh` }}
      onPointerDown={e => { e.currentTarget.setPointerCapture?.(e.pointerId); last.current = null; paint(e) }}
      onPointerMove={e => { if (e.buttons === 1) paint(e) }}>
      <image href={frame.imageDataUrl} width={frame.width} height={frame.height} />
      {masks.map(([x, y, endX, endY], i) => <rect key={i} x={l + x * (r - l)} y={top + y * (b - top)} width={(endX - x) * (r - l)} height={(endY - y) * (b - top)} fill="#00FF00" />)}
    </svg>
    <div className="workflow-actions-row">
      {[5, 10, 20].map(n => <button type="button" key={n} className="workflow-chip" aria-pressed={size === n} onClick={() => setSize(n)}>{n}%</button>)}
      <button type="button" className="button button-secondary" disabled={!masks.length} onClick={() => update(masks.slice(0, -1))}><Undo2 size={16} />{t('撤销')}</button>
      <button type="button" className="button button-secondary" disabled={!masks.length} onClick={() => update([])}>{t('清空遮罩')}</button>
    </div>
  </details>
}
function newStep(index: number): WorkflowStep {
  return { ...createBlankWorkflowStep(index), title: t('步骤 {0}', index + 1), locateMode: 'template_only', waitFreezesMs: 600 }
}

export function WorkflowCanvas({ bridge, draft, disabled, retake, onChange, onAssistant, onFinish }: {
  bridge: RuntimeBridge; draft: AutomationWorkflow; disabled: boolean; retake: string | null
  onChange: (draft: AutomationWorkflow) => void; onAssistant: (draft: AutomationWorkflow) => void; onFinish: (draft: AutomationWorkflow) => void
}) {
  const packageName = draft.packageName
  const index = retake ? draft.steps.findIndex(item => item.id === retake) : draft.steps.length
  const [step, setStep] = useState(() => {
    const original = draft.steps[index]
    if (!original) return newStep(index)
    if (original.locateMode.startsWith('template_') || original.locateMode === 'coordinate') return original
    return { ...original, locateMode: original.ocrTarget ? 'ocr_only' as const : 'template_only' as const }
  })
  const [mode, setMode] = useState<'select' | 'target' | 'pass'>('select')
  const [frame, setFrame] = useState<VirtualScreenStaticFrame | null>(null)
  const [rect, setRect] = useState<WorkflowRect>([0, 0, 1, 1])
  const [masks, setMasks] = useState<WorkflowRect[]>([])
  const [masksCleared, setMasksCleared] = useState(false)
  const [target, setTarget] = useState<Point | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const root = useRef<HTMLFieldSetElement>(null)
  const active = useRef(false)
  const lock = useRef(false)
  const template = step.locateMode.startsWith('template_')
  function change(area: WorkflowRect, silent = false) {
    if (area[0] === rect[0] && area[1] === rect[1] && area[2] === rect[2] && area[3] === rect[3]) return
    setRect(area)
    if (masks.length > 0) {
      setMasks([])
      if (!silent) setMasksCleared(true)
    }
  }
  function display(next: VirtualScreenStaticFrame) {
    if (next.packageName !== packageName) throw new Error(t('副屏目标应用已切换'))
    if (!active.current) return
    const { width: w, height: h } = next
    setFrame(next); setTarget(null); setMasksCleared(false)
    change([Math.floor(w * 20 / 100), Math.floor(h * 44 / 100), Math.ceil(w * 80 / 100), Math.ceil(h * 56 / 100)], true)
  }
  async function run(job: () => Promise<void>) {
    if (disabled || lock.current) return
    lock.current = true; setBusy(true); setError('')
    try { await job() } catch (reason) { if (active.current) setError(errorMessage(reason)) }
    finally { lock.current = false; if (active.current) setBusy(false) }
  }
  const capture = () => run(async () => display(await bridge.captureVirtualScreenStaticFrame({
    packageName, startIfNeeded: true, screenWidth: draft.screenWidth, screenHeight: draft.screenHeight,
  })))
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const captureRef = useRef(capture)
  useEffect(() => { captureRef.current = capture })
  useEffect(() => {
    setFrame(null)
    if (!disabled) void captureRef.current()
  }, [disabled, packageName])

  // 动作与抓帧分开确认：动作成功便记入草稿，下一帧失败时只能刷新，不能误发第二次点击。
  async function perform(node: WorkflowStep, remember: boolean) {
    if (!frame || !active.current) return
    const size = { screenWidth: frame.width, screenHeight: frame.height }
    await bridge.stepVirtualScreenCanvasAction({ packageName, sessionId: frame.sessionId, step: node, captureNextFrame: false, ...size })
    if (!active.current) return
    if (remember) {
      onChange({ ...draft, screenWidth: frame.width, screenHeight: frame.height, steps: [...draft.steps, node] })
      setStep(newStep(index + 1))
    }
    setFrame(null)
    display(await bridge.captureVirtualScreenStaticFrame({ packageName, startIfNeeded: false, ...size }))
  }
  function pass(start: Point, end: Point, duration: number) {
    if (!frame) return
    const swipe = distance(start, end) > 14
    const node = newStep(index)
    void run(() => perform({ ...node, action: swipe ? 'swipe' : duration >= 500 ? 'long_press' : 'tap',
      locateMode: 'coordinate', ocrTarget: null, waitBeforeMs: 0, settleAfterMs: 250, waitFreezesMs: 0,
      coordinates: { ...coordinatesOf(node), normX: start[0] / frame.width, normY: start[1] / frame.height,
        normEndX: swipe ? end[0] / frame.width : null, normEndY: swipe ? end[1] / frame.height : null, durationMs: clamp(duration, 10000, 50) } }, false))
  }
  async function record() {
    if (!frame) return
    if (root.current?.querySelector('[aria-invalid="true"]')) throw new Error(t('请检查数值范围'))
    const [l, top, r, b] = rect, { width: w, height: h } = frame
    const roi: WorkflowRect = [l / w, top / h, r / w, b / h]
    const node = cleanStepForSave(step, index)
    if ((node.locateMode === 'ocr_only' || node.locateMode === 'template_and_ocr') && !node.ocrTarget) throw new Error(t('请填写 OCR 识别文字'))
    if (template) {
      const result = await bridge.cropVirtualScreenTemplate({ imageDataUrl: frame.imageDataUrl, cropRect: rect, greenMaskRects: masks, verifyMatch: true })
      if (!result.verified) throw new Error(t('图块未通过匹配验证，请调整选区或遮罩'))
      node.templateTarget = { templates: [result.templateName], greenMask: result.greenMask, threshold: step.templateTarget?.threshold ?? 0.82, roi: null }
    } else node.templateTarget = null
    if (node.ocrTarget) node.ocrTarget = { ...node.ocrTarget, regionHint: roi, strictRegion: true, offsetXRatio: 0, offsetYRatio: 0 }
    const xy = target ?? (node.locateMode === 'coordinate' || node.action === 'swipe' ? [(l + r) / 2, (top + b) / 2] : null)
    const c = coordinatesOf(node)
    node.coordinates = { ...c, x: null, y: null, normX: xy ? xy[0] / w : null, normY: xy ? xy[1] / h : null }
    node.separateTarget = target !== null
    node.targetOffset = null
    const validated = validateWorkflowStep(node, index)
    if (!active.current) return
    if (retake) {
      onFinish({ ...draft, steps: draft.steps.map(item => item.id === retake ? validated : item) })
    } else await perform(validated, true)
  }
  return <fieldset className="workflow-item-card workflow-canvas" ref={root} disabled={busy}>
    <div className="workflow-card-head"><strong>{packageName}</strong><span className="workflow-chip">{t('已录 {0} 步', draft.steps.length)}</span></div>
    <div className="workflow-actions-row">
      <button type="button" className="button button-secondary" disabled={disabled} aria-pressed={mode === 'pass'} onClick={() => {
        setMode(mode === 'pass' ? 'select' : 'pass'); if (mode === 'pass') void capture()
      }}>{mode === 'pass' ? t('定格画面框选') : t('穿透操作副屏（不记录）')}</button>
      <button className="icon-button" type="button" aria-label={t('刷新画面')} disabled={disabled} onClick={() => { void capture() }}><RefreshCw size={18} /></button>
    </div>
    {busy && <small role="status">{t('正在处理…')}</small>}
    {disabled && <p role="alert">{t('运行前请检查总开关、应用暂停状态与白名单。')}</p>}
    {error && <p role="alert">{error}</p>}
    {!disabled && frame && <>
      <p className="settings-note">{mode === 'pass' ? t('点击、长按或滑动直接操作副屏，不写入草稿。') : mode === 'target' ? t('轻触画面指定动作位置') : t('拖动画框或外侧角点，双指缩放。')}</p>
      <FrameView frame={frame} rect={rect} change={change} target={target} disabled={busy || disabled}
        point={mode === 'target' ? xy => { setTarget(xy); setMode('select') } : undefined} pass={mode === 'pass' ? pass : undefined} />
      {mode !== 'pass' && <>
        <div className="workflow-actions-row">
          <button type="button" className="button button-secondary" aria-pressed={mode === 'target'} onClick={() => setMode(mode === 'target' ? 'select' : 'target')}><Crosshair size={16} />{t('单独指定点击位置')}</button>
          {target && <button type="button" className="workflow-chip" onClick={() => setTarget(null)}>{target.join(', ')} ×</button>}
        </div>
        <label className="field"><span>{t('定位方式')}</span><select value={step.locateMode} onChange={e => setStep({ ...step, locateMode: e.target.value as WorkflowLocateMode })}>
          <option value="template_only">{t('仅模板匹配')}</option><option value="template_first">{t('模板优先')}</option>
          <option value="template_and_ocr">{t('图块与 OCR 同时匹配')}</option>
          <option value="ocr_only">{t('仅 OCR 文字识别')}</option><option value="coordinate">{t('固定执行')}</option></select></label>
        {template && masksCleared && <p className="settings-note" role="status">{t('选区已变化，已清空原绿幕遮罩，请重新涂抹。')}</p>}
        {template && <MaskEditor frame={frame} rect={rect} masks={masks} update={next => { setMasks(next); if (next.length > 0) setMasksCleared(false) }} />}
        {(step.locateMode === 'ocr_only' || step.locateMode === 'template_first' || step.locateMode === 'template_and_ocr' || step.action === 'ocr_assert') &&
          <WorkflowOcrFields canvas step={step} index={index} update={patch => setStep({ ...step, ...patch })} />}
        <WorkflowActionFields step={step} index={index} update={patch => setStep({ ...step, ...patch })} />
        <NumberField label={t('画面静止检测（毫秒）')} min={0} max={5000} value={step.waitFreezesMs ?? 0} change={waitFreezesMs => setStep({ ...step, waitFreezesMs })} />
        <button type="button" className="button button-primary" disabled={mode !== 'select' || index >= AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow} onClick={() => { void run(record) }}>
          <Camera size={17} />{retake ? t('应用选区') : t('记录并执行此步')}</button>
      </>}
    </>}
    <div className="workflow-actions-row">
      {!retake && <button className="button button-secondary" type="button" disabled={disabled || index >= AUTOMATION_WORKFLOW_LIMITS.maxStepsPerWorkflow} onClick={() => onAssistant(draft)}>{t('后续步骤交由 AI 接着录')}</button>}
      <button className="button button-secondary" type="button" disabled={!draft.steps.length} onClick={() => onFinish(draft)}>{retake ? t('取消') : t('完成录制并编排')}</button>
    </div>
  </fieldset>
}
