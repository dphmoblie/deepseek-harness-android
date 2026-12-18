import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import appMark from '../assets/app-mark.png'
import { t } from '../i18n'
import { triggerHaptic } from '../platform/haptics'
import { useVisualEffects } from '../visualEffects'
import { resolveWhaleSticker, type WhaleStickerKey } from '../whaleStickers'
import './WhaleMascot.css'

export type WhaleMood = 'idle' | 'ready' | 'running' | 'busy' | 'error'

interface WhalePokeLine {
  readonly text: string
  readonly sticker?: WhaleStickerKey
}

const MOOD_STICKER: Readonly<Record<WhaleMood, WhaleStickerKey>> = {
  idle: 'sleep',
  ready: 'default',
  running: 'running',
  busy: 'think',
  error: 'error',
}

const WHALE_LINES: Readonly<Record<WhaleMood, readonly WhalePokeLine[]>> = {
  ready: [
    { text: '本地待命中！今天绝不喊「服务器繁忙」~' },
    { text: '我去吃饭，测完告诉我就行 🍚', sticker: 'rice' },
    { text: '小安卓举好啦，随时点「打开对话」出发！' },
    { text: '深度思考引擎已热机，本地小窝不排队 ✨' },
    { text: '写代码、装插件还是摸鱼聊天？鲸鱼娘都陪你~' },
  ],
  running: [
    { text: '咕噜咕噜，本机服务全速运转中 🫧' },
    { text: '我去吃饭，测完告诉我就行 🍚', sticker: 'rice' },
    { text: '鲸鱼娘正守着本地端口，灵感随时直达！' },
    { text: '不用挤公网服务器的感觉真清爽~' },
  ],
  busy: [
    { text: '先炫口白米饭补充 Token，马上好 🍚', sticker: 'rice' },
    { text: '正在深海搬运运行环境，马上就好 🫧' },
    { text: '咕噜咕噜加速中，请给鲸鱼娘一点时间~' },
  ],
  error: [
    { text: '呜呜网线好像松啦，鲸鱼娘这就帮你查！', sticker: 'error' },
    { text: '哎呀卡壳了…别慌，点下面鲸鱼娘陪你修好它！', sticker: 'error' },
    { text: '鲸鱼耳朵雷达检测到小状况，先看看排查提示吧~' },
  ],
  idle: [
    { text: '先小睡一会，装好环境记得喊我~', sticker: 'sleep' },
    { text: '欢迎登船！装好运行环境，鲸鱼娘就住进你手机啦 ✨', sticker: 'default' },
    { text: '装好 Ubuntu 小窝后，离线也能随时待命哦~', sticker: 'rice' },
  ],
}

const DIZZY_LINE = '呜哇别戳啦，鲸鱼耳朵要晃晕啦 💫'

type WhaleEmoteKind = 'sleep' | 'rice' | 'error'

function emoteOfSticker(key: WhaleStickerKey, dizzy: boolean): WhaleEmoteKind | null {
  if (dizzy) return null
  if (key === 'sleep') return 'sleep'
  if (key === 'rice') return 'rice'
  if (key === 'error') return 'error'
  return null
}

function EmoteTag({ kind }: { kind: WhaleEmoteKind }) {
  const glyph = kind === 'sleep' ? 'Zzz' : kind === 'rice' ? '✦' : '!'
  return (
    <span className={`whale-emote-tag whale-emote-${kind}`} aria-hidden="true">
      {glyph}
    </span>
  )
}

/** 四芒星装饰 SVG：与 app-mark.png 画面中的四角高光星保持同一视觉语言。 */
export function FourPointStar({ size = 14, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={`whale-star ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M12 1.5C13.1 7.4 16.6 10.9 22.5 12C16.6 13.1 13.1 16.6 12 22.5C10.9 16.6 7.4 13.1 1.5 12C7.4 10.9 10.9 7.4 12 1.5Z" />
    </svg>
  )
}

/** 迷你深海小蓝鲸 SVG：贴在进度条前沿，随下载/安装进度欢快向前游动。 */
function MiniSwimmingWhale() {
  return (
    <svg className="whale-progress-swimmer-svg" width="26" height="18" viewBox="0 0 32 22" fill="none" aria-hidden="true">
      <path
        d="M5.5 12.2C3.5 10.4 2 8.2 1.5 6.3C3.7 6.8 5.4 8 6.8 9.6C8.6 6.2 12.7 4 17.6 4C24.2 4 29 7.8 29 12.5C29 16.4 25.1 19 19.2 19C13.6 19 9.5 16.9 7.1 14.3C5.3 15.8 3.6 16.7 1.8 17C2.6 15.1 3.9 13.5 5.5 12.2Z"
        fill="currentColor"
      />
      <path
        d="M14.5 18.6C18.8 18.8 23.6 17.9 26.8 15.4C24.7 14.8 21.8 14.6 18.8 15.1C16.4 15.5 14.8 16.8 14.5 18.6Z"
        fill="#ffffff"
        fillOpacity="0.42"
      />
      <circle cx="22.8" cy="10.8" r="1.5" fill="#ffffff" />
      <circle cx="23.2" cy="10.6" r="0.65" fill="#0f172a" />
      <path d="M18.2 4.2C18 2.4 16.9 1.4 15.3 1.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.8" />
      <path d="M19.4 4.1C19.8 2.2 21.1 1.4 22.6 1.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.8" />
    </svg>
  )
}

/**
 * 深海星辉氛围层：位于自定义壁纸（z-index: -1）之下，
 * 未选背景图/视频时为浅色与深色界面提供缓慢呼吸的生物荧光极光与微粒星尘。
 */
export function DeepSeaAtmosphere() {
  const effects = useVisualEffects()
  if (effects === 'minimal') return null
  return (
    <div className="deepsea-atmosphere" aria-hidden="true">
      <span className="deepsea-orb deepsea-orb-a" />
      <span className="deepsea-orb deepsea-orb-b" />
      <span className="deepsea-orb deepsea-orb-c" />
      <span className="deepsea-spark deepsea-spark-1"><FourPointStar size={11} /></span>
      <span className="deepsea-spark deepsea-spark-2"><FourPointStar size={9} /></span>
      <span className="deepsea-spark deepsea-spark-3"><FourPointStar size={13} /></span>
    </div>
  )
}

/**
 * 首页启动台 C 位「鲸鱼娘动态徽章」：
 * - 随运行态自动切换鲸鱼娘差分贴纸（打盹 / 举安卓 / 干饭补能 / 拔网线报错）与对应漫符；
 * - 轻点触发果冻弹跳、四芒星爆发粒子、趣味台词气泡，并在命中二创台词时瞬切对应表情；
 * - 2.6 秒内连戳 5 次触发“鲸鱼耳朵晃晕”隐藏彩蛋。
 */
type WhaleSpeechTone = 'default' | 'running' | 'rice' | 'error' | 'dizzy'

export function WhaleHeroBadge({ mood }: { mood: WhaleMood }) {
  const effects = useVisualEffects()
  const rich = effects === 'rich'
  const [pokeSeq, setPokeSeq] = useState(0)
  const [dizzy, setDizzy] = useState(false)
  const [pokeOverride, setPokeOverride] = useState<{ forMood: WhaleMood; sticker: WhaleStickerKey } | null>(null)
  const [bubble, setBubble] = useState<{ id: number; text: string; tone: WhaleSpeechTone; leaving: boolean } | null>(null)
  const lineCursorRef = useRef<Record<WhaleMood, number>>({
    idle: 0,
    ready: 0,
    running: 0,
    busy: 0,
    error: 0,
  })
  const recentPokesRef = useRef<number[]>([])
  const bubbleTimerRef = useRef<number | null>(null)
  const bubbleExitTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current)
    if (bubbleExitTimerRef.current !== null) window.clearTimeout(bubbleExitTimerRef.current)
  }, [])

  const handlePoke = (): void => {
    if (!rich) return
    const now = Date.now()
    const recent = recentPokesRef.current.filter(stamp => now - stamp < 2600)
    recent.push(now)
    recentPokesRef.current = recent

    const isDizzy = recent.length >= 5
    if (isDizzy) {
      recentPokesRef.current = []
      triggerHaptic('medium')
    } else {
      triggerHaptic('light')
    }

    let message = DIZZY_LINE
    let overrideSticker: WhaleStickerKey | undefined = isDizzy ? 'dizzy' : undefined
    if (!isDizzy) {
      const pool = WHALE_LINES[mood]
      const index = lineCursorRef.current[mood] % pool.length
      lineCursorRef.current[mood] = index + 1
      const entry = pool[index]
      message = entry.text
      overrideSticker = entry.sticker
    }

    const tone: WhaleSpeechTone = isDizzy
      ? 'dizzy'
      : overrideSticker === 'rice'
        ? 'rice'
        : overrideSticker === 'error' || mood === 'error'
          ? 'error'
          : mood === 'running'
            ? 'running'
            : 'default'

    const nextSeq = pokeSeq + 1
    setPokeSeq(nextSeq)
    setDizzy(isDizzy)
    setPokeOverride(overrideSticker === undefined ? null : { forMood: mood, sticker: overrideSticker })
    setBubble({ id: nextSeq, text: message, tone, leaving: false })

    if (bubbleTimerRef.current !== null) window.clearTimeout(bubbleTimerRef.current)
    if (bubbleExitTimerRef.current !== null) window.clearTimeout(bubbleExitTimerRef.current)
    bubbleExitTimerRef.current = window.setTimeout(() => {
      setBubble(current => (current !== null && current.id === nextSeq ? { ...current, leaving: true } : current))
      bubbleExitTimerRef.current = null
    }, 3540)
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubble(null)
      setDizzy(false)
      setPokeOverride(null)
      bubbleTimerRef.current = null
    }, 3800)
  }

  const activeStickerKey: WhaleStickerKey = rich && pokeOverride !== null && pokeOverride.forMood === mood
    ? pokeOverride.sticker
    : MOOD_STICKER[mood]
  const resolved = resolveWhaleSticker(activeStickerKey)
  const emote = rich ? emoteOfSticker(activeStickerKey, dizzy) : null

  return (
    <div className={`whale-hero-stage mood-${mood}`}>
      {rich && mood === 'running' && (
        <span className="whale-sonar-wrap" aria-hidden="true">
          <span className="whale-sonar-ring" />
          <span className="whale-sonar-ring whale-sonar-ring-delay" />
        </span>
      )}
      {rich && mood === 'busy' && (
        <span className="whale-orbit-ring" aria-hidden="true" />
      )}
      {rich && (mood === 'ready' || mood === 'running' || mood === 'idle') && (
        <span className="whale-ambient-sparkles" aria-hidden="true">
          <FourPointStar size={12} className="whale-star-a" />
          <FourPointStar size={9} className="whale-star-b" />
        </span>
      )}
      {rich && mood === 'busy' && (
        <span className="whale-rising-bubbles" aria-hidden="true">
          <span className="whale-bubble whale-bubble-1" />
          <span className="whale-bubble whale-bubble-2" />
          <span className="whale-bubble whale-bubble-3" />
        </span>
      )}

      <button
        type="button"
        className={`launch-icon whale-avatar-button${pokeSeq > 0 ? (dizzy ? ' is-dizzy' : ' is-poked') : ''}`}
        aria-label={t('戳一戳鲸鱼娘')}
        onClick={handlePoke}
      >
        <span className={`whale-avatar-frame${resolved.fullBleed ? ' is-full-bleed' : ''}`}>
          <span key={pokeSeq} className="whale-avatar-motion">
            <img
              key={activeStickerKey}
              className={`whale-avatar-img whale-sprite-img whale-mood-swap${resolved.fullBleed ? ' is-full-bleed' : ''}`}
              src={resolved.src}
              alt=""
              width={56}
              height={56}
              decoding="async"
            />
          </span>
        </span>
        {emote !== null && <EmoteTag kind={emote} />}
        {mood === 'busy' && (
          <span className="whale-busy-pip" aria-hidden="true">
            <Loader2 className="spin" size={14} />
          </span>
        )}
      </button>

      {rich && pokeSeq > 0 && (
        <span key={`burst-${pokeSeq}`} className="whale-burst" aria-hidden="true">
          <span className="whale-burst-p whale-burst-p1"><FourPointStar size={11} /></span>
          <span className="whale-burst-p whale-burst-p2"><FourPointStar size={9} /></span>
          <span className="whale-burst-p whale-burst-p3" />
          <span className="whale-burst-p whale-burst-p4"><FourPointStar size={10} /></span>
          <span className="whale-burst-p whale-burst-p5" />
        </span>
      )}

      {rich && bubble !== null && (
        <div
          key={`bubble-${bubble.id}`}
          className={`whale-speech-bubble tone-${bubble.tone}${bubble.leaving ? ' is-leaving' : ''}`}
          role="status"
          aria-live="polite"
        >
          <span>{t(bubble.text)}</span>
        </div>
      )}
    </div>
  )
}

/**
 * 深海能量流光进度条 + 游动小蓝鲸前沿标记。
 */
export function WhaleProgressTrack({ progress, indeterminate }: { progress: number; indeterminate: boolean }) {
  const clamped = Math.max(0, Math.min(100, progress))
  return (
    <div className={`whale-progress-shell${indeterminate ? ' is-indeterminate' : ''}`}>
      <div
        className="progress-track whale-progress-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
      >
        <span
          style={{ width: `${indeterminate ? 100 : clamped}%` }}
          className={indeterminate ? 'indeterminate' : 'whale-progress-fill'}
        />
      </div>
      <span
        className="whale-progress-swimmer"
        style={indeterminate ? undefined : { left: `${Math.max(4, Math.min(96, clamped))}%` }}
        aria-hidden="true"
      >
        <MiniSwimmingWhale />
      </span>
    </div>
  )
}

/**
 * 冷启动开屏「鲸鱼娘星轨浮现」舞台。
 */
export function WhaleBootStage() {
  return (
    <div className="whale-boot-stage" aria-hidden="true">
      <span className="whale-boot-glow" />
      <span className="whale-boot-ring whale-boot-ring-outer" />
      <span className="whale-boot-ring whale-boot-ring-inner" />
      <span className="whale-boot-avatar">
        <img src={appMark} alt="" width={62} height={62} />
      </span>
      <FourPointStar size={14} className="whale-boot-star-1" />
      <FourPointStar size={10} className="whale-boot-star-2" />
      <span className="whale-boot-bubble whale-boot-bubble-1" />
      <span className="whale-boot-bubble whale-boot-bubble-2" />
    </div>
  )
}

const ONBOARDING_CHIPS: readonly { sticker: WhaleStickerKey; label: string }[] = [
  { sticker: 'default', label: '开源免费 · 鲸鱼娘护航' },
  { sticker: 'rice', label: '喂饱 API Key · 满血开工' },
  { sticker: 'sleep', label: '安好小窝 · 离线随时待命' },
]

/**
 * 首次引导页的分步鲸鱼娘迎宾徽章条：按步骤切换对应表情贴纸与暖心口号。
 */
export function WhaleWelcomeChip({ step = 0 }: { step?: number }) {
  const item = ONBOARDING_CHIPS[step] ?? ONBOARDING_CHIPS[0]
  const resolved = resolveWhaleSticker(item.sticker)
  return (
    <div className="whale-welcome-chip" aria-hidden="true">
      <span className={`whale-welcome-avatar${resolved.fullBleed ? ' is-full-bleed' : ''}`}>
        <img
          key={item.sticker}
          className={`whale-sprite-img whale-mood-swap${resolved.fullBleed ? ' is-full-bleed' : ''}`}
          src={resolved.src}
          alt=""
          width={28}
          height={28}
          decoding="async"
        />
      </span>
      <span className="whale-welcome-label">{t(item.label)}</span>
      <FourPointStar size={12} className="whale-welcome-star" />
    </div>
  )
}

/**
 * 空状态 / 引导场景共用的「亚克力鲸鱼娘贴纸徽章」：
 * - 统一样式的亮面亚克力厚框 + 斜向玻璃扫光 + 两侧四芒星 + 可选二次元漫符；
 * - 纯装饰呈现（`alt=""` + `aria-hidden`），不干扰读屏与单测无障碍查询。
 */
export function WhaleStickerCard({
  sticker,
  size = 84,
  emote,
  className = '',
  lazy = true,
}: {
  sticker: WhaleStickerKey
  size?: number
  emote?: WhaleEmoteKind
  className?: string
  lazy?: boolean
}) {
  const resolved = resolveWhaleSticker(sticker)
  return (
    <span
      className={`whale-sticker-stage mood-${sticker} ${className}`.trim()}
      style={{ width: `${size}px`, height: `${size}px` }}
      aria-hidden="true"
    >
      <span className={`whale-badge-frame${resolved.fullBleed ? ' is-full-bleed' : ''}`}>
        <img
          key={sticker}
          className={`whale-sprite-img whale-mood-swap${resolved.fullBleed ? ' is-full-bleed' : ''}`}
          src={resolved.src}
          alt=""
          width={size}
          height={size}
          loading={lazy ? 'lazy' : undefined}
          decoding="async"
        />
      </span>
      {emote !== undefined && <EmoteTag kind={emote} />}
      <FourPointStar size={13} className="whale-sticker-star whale-sticker-star-a" />
      <FourPointStar size={9} className="whale-sticker-star whale-sticker-star-b" />
    </span>
  )
}

/**
 * 错误 / 重连提示横幅的迷你鲸鱼娘异常徽章（40×40px）：
 * 用软萌拔网线表情缓和报错挫败感，同时保持高可读性。
 */
export function WhaleAlertBadge({ sticker = 'error' }: { sticker?: WhaleStickerKey }) {
  const resolved = resolveWhaleSticker(sticker)
  return (
    <span className={`whale-alert-badge whale-badge-frame mood-${sticker}${resolved.fullBleed ? ' is-full-bleed' : ''}`} aria-hidden="true">
      <img
        className={`whale-sprite-img${resolved.fullBleed ? ' is-full-bleed' : ''}`}
        src={resolved.src}
        alt=""
        width={40}
        height={40}
        loading="lazy"
        decoding="async"
      />
    </span>
  )
}
