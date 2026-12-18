import appMark from '../assets/app-mark.png'
import { t } from '../i18n'
import type {
  OverlayBallAppearanceUpdate,
  OverlayBallSize,
  OverlayBallState,
  OverlayCompletionMode,
  OverlayEdgeStyle,
} from '../platform/types'
import './OverlayAppearancePanel.css'

const EDGE_STYLE_OPTIONS: readonly { value: OverlayEdgeStyle; label: string; caption: string }[] = [
  { value: 'whale-peek', label: '半露鲸鱼', caption: '默认推荐' },
  { value: 'edge-line', label: '极简细条', caption: '经典原版' },
  { value: 'mini-tab', label: '迷你耳标', caption: '紧凑胶囊' },
  { value: 'full-orb', label: '完整球体', caption: '闲置半透' },
]

const BALL_SIZE_OPTIONS: readonly { value: OverlayBallSize; label: string; dp: number; peekDp: number }[] = [
  { value: 'compact', label: '小巧 · 32dp', dp: 32, peekDp: 17 },
  { value: 'standard', label: '标准 · 38dp', dp: 38, peekDp: 21 },
  { value: 'large', label: '醒目 · 46dp', dp: 46, peekDp: 26 },
]

const COMPLETION_MODE_OPTIONS: readonly { value: OverlayCompletionMode; label: string }[] = [
  { value: 'whale-line', label: '鲸鱼娘一句话' },
  { value: 'ai-reply', label: '直显 AI 回复' },
  { value: 'simple', label: '简洁提示' },
  { value: 'off', label: '关闭浮层' },
]

const COMPLETION_NOTES: Record<OverlayCompletionMode, string> = {
  'whale-line': '固定使用五语本地报喜短句，绝不读取任何对话正文。',
  'ai-reply': '直显模式默认关闭；开启后仅在亮屏解锁时显示脱敏摘要，不会写入系统通知或锁屏。',
  simple: '任务成功完成后，球旁简洁提示「任务已完成」3 秒。',
  off: '已关闭球旁任务完成气泡，系统通知设置不受影响。',
}

interface Props {
  state: OverlayBallState
  disabled: boolean
  onChange: (update: OverlayBallAppearanceUpdate) => void
}

export function OverlayAppearancePanel({ state, disabled, onChange }: Props) {
  const edgeStyle: OverlayEdgeStyle = state.edgeStyle ?? 'whale-peek'
  const ballSize: OverlayBallSize = state.ballSize ?? 'standard'
  const completionMode: OverlayCompletionMode = state.completionMode ?? 'whale-line'
  const sizeApplies = edgeStyle === 'whale-peek' || edgeStyle === 'full-orb'
  const sizeMeta = BALL_SIZE_OPTIONS.find(option => option.value === ballSize) ?? BALL_SIZE_OPTIONS[1]

  return (
    <div className="overlay-appearance-panel" aria-labelledby="overlay-appearance-heading">
      <div className="overlay-appearance-header">
        <strong id="overlay-appearance-heading">{t('悬浮球外观与提示')}</strong>
        <span>{t('调整贴边收起样式、图标尺寸与完成浮层，切换立即生效。')}</span>
      </div>

      {/* 顶部实时边缘微缩预览：按当前选中的样式与精巧尺寸即时联动展示 */}
      <div className="overlay-edge-preview" aria-hidden="true">
        <div className="overlay-edge-preview-meta">
          <span>{t('边缘效果预览')}</span>
          <code>{sizeApplies ? `${sizeMeta.dp}dp` : t(EDGE_STYLE_OPTIONS.find(o => o.value === edgeStyle)?.label ?? '半露鲸鱼')}</code>
        </div>
        <div className="overlay-edge-preview-stage">
          <div className="overlay-edge-preview-lines">
            <span />
            <span />
            <span />
          </div>
          <div className={`overlay-edge-preview-dock style-${edgeStyle} size-${ballSize}`}>
            {edgeStyle === 'edge-line' && <span className="preview-line-bar" />}
            {edgeStyle === 'mini-tab' && (
              <span className="preview-mini-tab">
                <img src={appMark} alt="" width={16} height={16} />
              </span>
            )}
            {(edgeStyle === 'whale-peek' || edgeStyle === 'full-orb') && (
              <span className="preview-whale-orb">
                <img src={appMark} alt="" width={40} height={40} />
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="overlay-appearance-group">
        <span className="overlay-appearance-label" id="overlay-edge-style-label">{t('侧边收起样式')}</span>
        <div className="overlay-style-grid" role="radiogroup" aria-labelledby="overlay-edge-style-label">
          {EDGE_STYLE_OPTIONS.map(option => {
            const active = edgeStyle === option.value
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                className={`overlay-style-card${active ? ' is-active' : ''}`}
                onClick={() => { if (!active) onChange({ edgeStyle: option.value }) }}
              >
                <span className={`overlay-style-glyph glyph-${option.value}`} aria-hidden="true">
                  <i />
                </span>
                <span>
                  <strong>{t(option.label)}</strong>
                  <small>{t(option.caption)}</small>
                </span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="overlay-appearance-group">
        <div className="overlay-appearance-label-row">
          <span className="overlay-appearance-label" id="overlay-ball-size-label">{t('贴边图标尺寸')}</span>
          {!sizeApplies && <small>{t('当前样式采用固定紧凑尺寸')}</small>}
        </div>
        <div className="overlay-size-segmented" role="radiogroup" aria-labelledby="overlay-ball-size-label">
          {BALL_SIZE_OPTIONS.map(option => {
            const active = ballSize === option.value
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled || !sizeApplies}
                className={`overlay-size-button${active ? ' is-active' : ''}`}
                onClick={() => { if (!active) onChange({ ballSize: option.value }) }}
              >
                {t(option.label)}
              </button>
            )
          })}
        </div>
      </div>

      <div className="overlay-appearance-group">
        <span className="overlay-appearance-label" id="overlay-completion-mode-label">{t('任务完成浮层提示')}</span>
        <div className="overlay-mode-grid" role="radiogroup" aria-labelledby="overlay-completion-mode-label">
          {COMPLETION_MODE_OPTIONS.map(option => {
            const active = completionMode === option.value
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                className={`overlay-mode-chip${active ? ' is-active' : ''}`}
                onClick={() => { if (!active) onChange({ completionMode: option.value }) }}
              >
                {t(option.label)}
              </button>
            )
          })}
        </div>
        <p className="settings-note overlay-appearance-note">{t(COMPLETION_NOTES[completionMode])}</p>
      </div>
    </div>
  )
}
