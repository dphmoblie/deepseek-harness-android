import { FourPointStar } from './WhaleMascot'

/**
 * 渐隐流光卡片轮廓（升级自 AppearancePreview 的 PreviewGlow）：
 * - 按周长千分比叠出主光丝 + 对向余晖，卡片换行/缩放时无需测量尺寸；
 * - 仅操作 SVG 描边偏移与呼吸明暗，避免生硬方框自转，且不带内联 style。
 */
export function CardSilkBorder({
  radius = 20,
  className = 'card-silk-border',
}: {
  radius?: number
  className?: string
}) {
  const outline = { width: '100%', height: '100%', rx: radius, pathLength: 1000 }
  return (
    <svg className={className} aria-hidden="true" focusable="false" fill="none" stroke="currentColor">
      <rect {...outline} opacity={0.24} />
      <g className="card-silk-runner">
        <rect {...outline} strokeDasharray="0 0 230 770" opacity={0.1} />
        <rect {...outline} strokeDasharray="0 45 185 770" opacity={0.2} />
        <rect {...outline} strokeDasharray="0 95 130 775" opacity={0.36} />
        <rect {...outline} strokeDasharray="0 140 80 780" opacity={0.68} />
        <rect {...outline} strokeDasharray="0 165 48 787" stroke="#ffffff" opacity={0.36} />
        <rect {...outline} strokeDasharray="0 185 22 793" stroke="#ffffff" opacity={0.56} />
      </g>
      <g className="card-silk-echo">
        <rect {...outline} strokeDasharray="0 110 78 812" opacity={0.26} />
      </g>
    </svg>
  )
}

/**
 * 亚克力角落四芒星点缀：
 * - 复用鲸鱼娘立牌同款 FourPointStar 与 starTwinkle 动效，可与柔光呼吸 / 渐隐流光 / 静谧微霜自由组合；
 * - 纯装饰元素（aria-hidden），不带内联 style，极简模式与关闭开关时由 CSS 静默隐藏。
 */
export function CardCornerSparkles() {
  return (
    <span className="card-corner-sparkles" aria-hidden="true">
      <FourPointStar size={13} className="card-corner-star card-corner-star-a" />
      <FourPointStar size={10} className="card-corner-star card-corner-star-b" />
    </span>
  )
}
