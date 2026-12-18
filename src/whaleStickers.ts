import appMark from './assets/app-mark.png'

/**
 * 鲸鱼娘状态贴纸槽位：
 * - `default`：应用原版举安卓小绿人徽章（app-mark.png）
 * - `sleep`：DeepSleep 深度摸鱼打盹（未启动 / 空状态）
 * - `rice`：端碗干饭补充 Token（忙碌补能 / 插件空状态 / 戳一戳彩蛋）
 * - `error`：拔网线流汗报错（运行异常 / 错误横幅）
 * - `think` / `running` / `dizzy` / `assistant` / `companion` / `shield`：预留扩展位，往 `src/assets/whale/` 放入同名图即自动升级
 */
export type WhaleStickerKey =
  | 'default'
  | 'sleep'
  | 'rice'
  | 'error'
  | 'think'
  | 'running'
  | 'dizzy'
  | 'assistant'
  | 'companion'
  | 'shield'

export interface ResolvedWhaleSticker {
  readonly src: string
  /** 是否为 1:1 全出血插图（非带透明角标的原版 app-mark.png），用于决定裁剪与铺满方式。 */
  readonly fullBleed: boolean
}

/**
 * 使用 Vite 编译期 `import.meta.glob` 自动发现 `src/assets/whale/` 下的状态贴纸：
 * - 即使目录尚未放入新图，构建与单测也不会报错，而是平滑回退至 `app-mark.png`；
 * - 同名不同格式时优先选用体积更小的 `.webp`，其次 `.png` / `.jpg` / `.jpeg`；
 * - 编译期即展开为静态 ES 导入，产物不含运行期 `import.meta`，兼容 Android 8/10 旧版 WebView。
 */
const DISCOVERED_STICKERS = import.meta.glob<string>(
  './assets/whale/*.{webp,png,jpg,jpeg}',
  { eager: true, import: 'default' },
)

const EXT_PRIORITY: readonly string[] = ['webp', 'png', 'jpg', 'jpeg']

function pickDiscovered(stem: string): string | undefined {
  for (const ext of EXT_PRIORITY) {
    const key = `./assets/whale/${stem}.${ext}`
    const match = DISCOVERED_STICKERS[key]
    if (typeof match === 'string' && match !== '') return match
  }
  return undefined
}

const STICKER_BY_STEM = {
  sleep: pickDiscovered('whale-sleep'),
  rice: pickDiscovered('whale-rice'),
  error: pickDiscovered('whale-error'),
  think: pickDiscovered('whale-think'),
  running: pickDiscovered('whale-running'),
  dizzy: pickDiscovered('whale-dizzy'),
  assistant: pickDiscovered('whale-assistant'),
  companion: pickDiscovered('whale-companion'),
  shield: pickDiscovered('whale-shield'),
} as const

/** 按槽位解析可用贴纸资源；缺失扩展位时自动落到最契合的已有情绪贴纸或原版应用图标。 */
export function resolveWhaleSticker(key: WhaleStickerKey): ResolvedWhaleSticker {
  if (key === 'default') return { src: appMark, fullBleed: false }

  let candidate: string | undefined
  switch (key) {
    case 'sleep':
      candidate = STICKER_BY_STEM.sleep
      break
    case 'rice':
      candidate = STICKER_BY_STEM.rice
      break
    case 'error':
      candidate = STICKER_BY_STEM.error
      break
    case 'think':
      candidate = STICKER_BY_STEM.think ?? STICKER_BY_STEM.rice
      break
    case 'running':
      candidate = STICKER_BY_STEM.running
      break
    case 'dizzy':
      candidate = STICKER_BY_STEM.dizzy ?? STICKER_BY_STEM.error
      break
    case 'assistant':
      candidate = STICKER_BY_STEM.assistant
      break
    case 'companion':
      candidate = STICKER_BY_STEM.companion
      break
    case 'shield':
      candidate = STICKER_BY_STEM.shield
      break
  }

  if (candidate !== undefined) return { src: candidate, fullBleed: true }
  return { src: appMark, fullBleed: false }
}
