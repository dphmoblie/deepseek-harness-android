import { ArrowUp, Moon, PanelLeft, PanelRight, Search, Sun } from 'lucide-react'
import { pickOnColor, relativeLuminance, type SyncedTheme } from '../adaptiveAccent'
import type { CardBorderEffect } from '../appearance'
import { t } from '../i18n'
import { withAlpha } from '../ui/cssColor'
import { CardCornerSparkles } from './CardDecorations'
import './AppearancePreview.css'

// 按周长千分比叠出渐隐光尾，卡片换行时无需测量尺寸或逐帧更新组件。
const outline = { width: '100%', height: '100%', rx: 14, pathLength: 1000 }

function PreviewGlow() {
  return (
    <svg className="appearance-preview-glow" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth={1}>
      <rect {...outline} opacity={0.28} />
      <g className="appearance-preview-runner">
        <rect {...outline} strokeDasharray="0 0 240 760" opacity={0.09} />
        <rect {...outline} strokeDasharray="0 35 200 765" opacity={0.16} />
        <rect {...outline} strokeDasharray="0 70 160 770" opacity={0.26} />
        <rect {...outline} strokeDasharray="0 105 120 775" opacity={0.4} />
        <rect {...outline} strokeDasharray="0 140 80 780" opacity={0.65} />
        <rect {...outline} strokeDasharray="0 155 60 785" stroke="white" opacity={0.32} />
        <rect {...outline} strokeDasharray="0 180 24 796" stroke="white" opacity={0.54} />
      </g>
      <g className="appearance-preview-echo">
        <rect {...outline} strokeDasharray="0 110 76 814" opacity={0.24} />
      </g>
    </svg>
  )
}

interface AppearancePreviewProps {
  resolved: 'light' | 'dark'
  accentLabel: string
  glow: boolean
  translucent: boolean
  borderEffect?: CardBorderEffect
  borderSparkles?: boolean
}

/** 直接复用外壳样式和根字号。只展示排版样张，不创建可点击、可输入的控件。 */
export function AppearancePreview({
  resolved,
  accentLabel,
  glow,
  translucent,
  borderEffect = 'breathe',
  borderSparkles = false,
}: AppearancePreviewProps) {
  const Icon = resolved === 'dark' ? Moon : Sun
  const display = t('当前显示：{0}', t(resolved === 'dark' ? '深色' : '浅色'))
  const showSilk = (glow && borderEffect !== 'frost') || borderEffect === 'silk'
  const showBreathe = borderEffect === 'breathe' && !showSilk
  return (
    <div
      className={`appearance-preview ${glow ? 'appearance-preview-framed' : 'appearance-preview-pattern'}${showBreathe ? ' appearance-preview-breathing' : ''}`}
      role="img"
      aria-label={`${display} · ${accentLabel}`}
    >
      {glow && translucent && <span className="appearance-preview-stripes" aria-hidden="true" />}
      {showSilk && <PreviewGlow />}
      {showBreathe && <span className="appearance-preview-breathe" aria-hidden="true" />}
      {borderSparkles && <CardCornerSparkles />}
      <div className="settings-subsection appearance-preview-card" aria-hidden="true">
        <div className="appearance-preview-heading">
          <strong><Icon size={16} />{display}</strong>
          <small><span className="accent-swatch" />{accentLabel}</small>
        </div>
        <div className="appearance-preview-controls">
          <span className="search-control"><Search size={16} />{t('搜索会话')}</span>
          <span className="button button-primary">Aa</span>
        </div>
      </div>
    </div>
  )
}

type HarnessThemePreviewTheme = Pick<
  Required<SyncedTheme>,
  'mode' | 'accent' | 'background' | 'surface' | 'syncBackground' | 'surfaceOpacity' | 'sidebarOpacity' | 'rightPanelOpacity' | 'controlOpacity'
> & Partial<Pick<SyncedTheme, 'borderEffect' | 'borderGlowIntensity' | 'borderSpeed'>>

/** 只接收同步载荷，不访问背景媒体。三栏按对话页的左栏、一级面板和右栏分别取色。 */
export function HarnessThemePreview({ theme }: { theme: HarnessThemePreviewTheme }) {
  const { accent, surface, background, syncBackground, surfaceOpacity, sidebarOpacity, rightPanelOpacity, controlOpacity } = theme
  // 和 HarnessThemeBridge.pagePalette 一样，只由实际面板亮度决定文字，不继承外壳自定义文字色。
  const color = relativeLuminance(surface) > 0.179 ? '#0f1115' : '#f9fafb'
  // 对应 harness-web/android.css：有媒体时一级面板更透，独立的右栏底色也只在此时启用。
  const main = withAlpha(surface, surfaceOpacity / 100 * (syncBackground ? 0.62 : 0.92))
  const right = syncBackground ? withAlpha(surface, rightPanelOpacity / 100) : background
  return (
    <div
      className={`appearance-preview appearance-preview-dsh${syncBackground ? ' appearance-preview-pattern' : ''}`}
      role="img"
      aria-label={t('DSH 主题')}
      style={{ backgroundColor: background, color }}
    >
      <span style={{ backgroundColor: withAlpha(surface, sidebarOpacity / 100) }}>
        <PanelLeft size={18} />{sidebarOpacity}%
      </span>
      <span style={{ backgroundColor: main }}>
        <ArrowUp className="appearance-preview-send" size={24} style={{ backgroundColor: withAlpha(accent, controlOpacity / 100), color: pickOnColor(accent) }} />
        {surfaceOpacity}%
      </span>
      <span style={{ backgroundColor: right }}>
        <PanelRight size={18} />{rightPanelOpacity}%
      </span>
    </div>
  )
}
