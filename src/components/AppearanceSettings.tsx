import { useEffect, useRef, useState } from 'react'
import { Moon, Palette, Sun, SunMoon, RotateCcw, Trash2 } from 'lucide-react'
import { t } from '../i18n'
import { applyTextColor, applyTheme, clearCustomAccentColor, clearCustomTextColor, effectiveAccentColor, readCustomAccentColor, readCustomTextColor, readThemeMode, saveAccentMode, saveAccentSource, saveCustomAccentColor, saveCustomTextColor, saveThemeMode, useAccentMode, useAccentSource, useResolvedTheme, useThemeMode } from '../theme'
import { clearAdaptiveAccent, deriveSurface, extractAccentFromBackground, readAccentSync, readAdaptiveAccent, saveAccentSync, saveAdaptiveAccent, clearAccentSync, type AccentSource, type AdaptiveAccent, type SyncedTheme } from '../adaptiveAccent'
import { runtimeBridge } from '../platform/native'
import { clearBackgroundState, readBackgroundState, saveBackgroundState, type HarnessBackgroundRef, type HarnessBackgroundState } from '../backgroundRef'
import type { AccentMode, ThemeMode } from '../theme'
import { applyCard, clearBackground, DEFAULT_CARD, hasBackgroundFlag, readBackground, readCard, saveBackground, saveCard, type CardAppearance, type CardBorderEffect, type CardBorderSpeed, type CardBorderWidth } from '../appearance'
import { triggerHaptic } from '../platform/haptics'
import { saveVisualEffects, useVisualEffects } from '../visualEffects'
import { AppearancePreview, HarnessThemePreview } from './AppearancePreview'

// 顺序固定为「跟随系统 / 浅色 / 深色」：默认项排在最前，避免让人以为必须二选一。
const OPTIONS: readonly { value: ThemeMode; label: string; Icon: typeof Sun }[] = [
  { value: 'system', label: '跟随系统', Icon: SunMoon },
  { value: 'light', label: '浅色', Icon: Sun },
  { value: 'dark', label: '深色', Icon: Moon },
]

const ACCENT_SOURCES: readonly { value: AccentSource; label: string }[] = [
  { value: 'default', label: '预置色板' },
  { value: 'custom', label: '自定义颜色' },
  { value: 'adaptive', label: '自适应背景色' },
]

const ACCENT_OPTIONS: readonly { value: AccentMode; label: string; color: string }[] = [
  { value: 'ocean', label: '海洋蓝', color: '#315fcf' },
  { value: 'mint', label: '薄荷绿', color: '#087f73' },
  { value: 'amber', label: '琥珀橙', color: '#b45c0a' },
  { value: 'rose', label: '玫瑰红', color: '#b33a61' },
]

const BORDER_EFFECT_OPTIONS: readonly { value: CardBorderEffect; label: string }[] = [
  { value: 'frost', label: '静谧微霜' },
  { value: 'breathe', label: '柔光呼吸' },
  { value: 'silk', label: '渐隐流光' },
]

const BORDER_SPEED_OPTIONS: readonly { value: CardBorderSpeed; label: string }[] = [
  { value: 'calm', label: '柔和慢速' },
  { value: 'normal', label: '标准节奏' },
  { value: 'lively', label: '轻快灵动' },
]

const BORDER_WIDTH_OPTIONS: readonly { value: CardBorderWidth; label: string }[] = [
  { value: 1, label: '纤细 1px' },
  { value: 1.5, label: '标准 1.5px' },
  { value: 2, label: '清晰 2px' },
]

type BackgroundAction = 'save' | 'clear'
type BackgroundResult = { present?: boolean; error?: BackgroundAction | 'read' }
type BackgroundWrite = { action: BackgroundAction; result: Promise<BackgroundResult> }

// 本机只有一份背景。切页会卸载设置组件，但不能让新页面的清除抢在旧页面的加密写入之前。
let pendingBackgroundWrite: BackgroundWrite | undefined

function enqueueBackgroundWrite(file: File | null): BackgroundWrite {
  const previous = pendingBackgroundWrite?.result
  const action = file ? 'save' : 'clear'
  const run = async (): Promise<BackgroundResult> => {
    const last = await previous
    try {
      // 文件大小、格式与签名仍由存储层校验；只有事务成功后才能改变已选状态。
      if (file) await saveBackground(file)
      else await clearBackground()
      return { present: file !== null }
    } catch {
      // 失败不阻断后续操作；若最后一步失败，界面仍应反映队列中上一次成功的结果。
      return { present: last?.present, error: action }
    }
  }
  const write: BackgroundWrite = { action, result: run() }
  pendingBackgroundWrite = write
  void write.result.then(() => {
    if (pendingBackgroundWrite === write) pendingBackgroundWrite = undefined
  })
  return write
}

type BackgroundStatus = { present: boolean; pending?: 'read' | BackgroundWrite; error?: BackgroundResult['error'] }

function useAppBackground(enabled: boolean, loadBackground: () => Promise<Blob | null>) {
  // 文件输入框仅用于唤起系统选择器。首屏先用轻量标记，读取失败时也保留它。
  const [status, setStatus] = useState<BackgroundStatus>(() => ({
    present: hasBackgroundFlag(), pending: pendingBackgroundWrite ?? 'read',
  }))
  const { pending } = status
  useEffect(() => {
    if (!enabled || !pending) return
    let active = true
    const finish = ({ present, error }: BackgroundResult) => {
      if (!active) return
      // 只接收当前意图的结果，进页回读和前一次操作都不能改写新操作的状态或提示。
      setStatus(current => current.pending === pending ? { present: present ?? current.present, error } : current)
    }
    if (pending === 'read') {
      void loadBackground().then(blob => finish({ present: blob !== null }), () => finish({ error: 'read' }))
    } else {
      void pending.result.then(finish)
    }
    return () => { active = false }
  }, [enabled, loadBackground, pending])

  const update = (file: File | null) => {
    const write = enqueueBackgroundWrite(file)
    setStatus(current => ({ present: current.present, pending: write }))
  }
  const action = pending === 'read' ? undefined : pending?.action
  // 首次保存还未完成、或读不到原背景时，也要允许用户明确清除。
  const canClear = action !== 'clear' && (status.present || !!pending || !!status.error)
  return { present: status.present, error: status.error, action, canClear, update }
}

/** 一个页面里只显示其中一段：字号与配色、背景与卡片、或同步到 DSH。默认全显示（组件单独测试时用）。 */
export type AppearanceScope = 'all' | 'appearance' | 'background' | 'dsh'

/**
 * 外观设置：自包含区块，按三级页面拆分为独立短卡，避免单卡超高触发卡片内嵌套滚动。
 *
 * `scope` 把主题拆成三个三级设置页：显示与配色、背景与卡片、DSH 同步；其中「背景与卡片」
 * 与「DSH 同步」内部也按主题拆成多张轻量 `.settings-section` 卡片，保证整页统一顺滑滚动。
 * 默认 'all' 保持整块渲染，组件自身的规则测试可以直接挂载。
 */
export function AppearanceSettings({ scope = 'all', loadBackground = readBackground }: { scope?: AppearanceScope; loadBackground?: () => Promise<Blob | null> }) {
  const showAppearance = scope === 'all' || scope === 'appearance'
  const showBackground = scope === 'all' || scope === 'background'
  // DSH 的主题与背景在同一页：两者都改的是另一个页面，分开只会让人来回找。
  const showDsh = scope === 'all' || scope === 'dsh'
  const mode = useThemeMode()
  const accent = useAccentMode()
  const resolved = useResolvedTheme()
  const visualEffects = useVisualEffects()
  const [failed, setFailed] = useState<'theme' | 'accent' | null>(null)
  const [card, setCard] = useState<CardAppearance>(() => readCard())
  const [cardSaveFailed, setCardSaveFailed] = useState(false)
  const appBackground = useAppBackground(showBackground, loadBackground)
  const backgroundMutationGeneration = useRef(0)
  const themeWriteQueue = useRef(Promise.resolve())
  const pendingThemeWrites = useRef(0)
  const [customAccent, setCustomAccent] = useState(() => readCustomAccentColor())
  const [customTextColor, setCustomTextColor] = useState(() => readCustomTextColor())
  const source = useAccentSource()
  const [adaptive, setAdaptive] = useState<AdaptiveAccent | null>(() => readAdaptiveAccent())
  const [extracting, setExtracting] = useState(false)
  const [accentError, setAccentError] = useState('')
  const [syncRecord, setSyncRecord] = useState(() => readAccentSync())
  const [syncing, setSyncing] = useState(false)
  const [backgroundToggling, setBackgroundToggling] = useState(false)
  const [backgroundPicking, setBackgroundPicking] = useState(false)
  const [syncMessage, setSyncMessage] = useState('')
  /**
   * DSH 页面的三档透明度，与外壳的「卡片不透明度」分开：
   * 遮住背景视频的面板要够实才读得清正文，侧边栏与右侧面板则可以更透一些让视频透出来。
   * 左右两块面板分开调：左栏是导航，右栏承载正文，同一条滑杆调不好两边。
   * 初值取上次同步的载荷（重开设置页仍是上次的值），没同步过才回落到默认值。
   */
  const [overlayOpacity, setOverlayOpacity] = useState(() => syncRecord?.theme.surfaceOpacity ?? card.opacity)
  const [sidebarOpacity, setSidebarOpacity] = useState(() => syncRecord?.theme.sidebarOpacity ?? 100)
  const [rightPanelOpacity, setRightPanelOpacity] = useState(() => syncRecord?.theme.rightPanelOpacity ?? 40)
  const [syncBorderGlow, setSyncBorderGlow] = useState(() => (syncRecord ? syncRecord.theme.borderEffect !== 'frost' : true))
  // 背景默认不跟着颜色走：它体积大、还要解码，得用户自己勾。
  // 初值取本地镜像，重启后首屏就是上次的选择；原生回来后立刻对齐（见下面的 effect）。
  const [withBackground, setWithBackground] = useState(() => {
    const saved = readBackgroundState()
    // 开关为真但没有文件不算「开着」：勾选框不能停在一个画不出背景的状态上。
    return saved.syncBackground && saved.background !== null
  })
  // 只记地址（content:// + 持久读授权）：视频多大都不复制、不过桥。
  const [backgroundRef, setBackgroundRef] = useState<HarnessBackgroundRef | null>(() => readBackgroundState().background)

  // 原生是唯一真相：开关与已选背景都从它回来；浏览器预览没有原生可问，退回本地镜像。
  useEffect(() => {
    let active = true
    const local = readBackgroundState()
    const restore = (state: HarnessBackgroundState) => {
      if (!active) return
      setWithBackground(state.syncBackground && state.background !== null)
      setBackgroundRef(state.background)
    }
    Promise.resolve(runtimeBridge.harnessThemeState())
      .then((state: HarnessBackgroundState) => {
        if (backgroundMutationGeneration.current !== 0) return
        const normalized = { ...state, syncBackground: state.syncBackground && state.background !== null }
        // 回读结果顺手镜像一份：下次首屏不必等过桥。
        saveBackgroundState(normalized)
        restore(normalized)
      })
      .catch(() => { if (backgroundMutationGeneration.current === 0) restore(local) })
    return () => { active = false }
  }, [])

  /** 记住当前背景选择；同步时间沿用上次的，没有就是 0。 */
  const persistBackground = (enabled: boolean, background: HarnessBackgroundRef | null) =>
    saveBackgroundState({ syncBackground: enabled && background !== null, syncedAt: syncRecord?.syncedAt ?? 0, background })

  const changeSource = (value: AccentSource) => {
    if (saveAccentSource(value)) { setFailed(null); setAccentError('') } else setFailed('accent')
  }

  /**
   * All writes that affect the DSH page share one queue.  The native bridge can
   * resolve requests out of order, so concurrent apply calls would let an older
   * theme win after a newer user action.
   */
  const enqueueThemeWrite = (operation: () => Promise<void>) => {
    pendingThemeWrites.current += 1
    setSyncing(true)
    const task = themeWriteQueue.current.then(operation, operation)
    themeWriteQueue.current = task.then(() => undefined, () => undefined)
    void task.then(
      () => {
        pendingThemeWrites.current -= 1
        if (pendingThemeWrites.current === 0) setSyncing(false)
      },
      () => {
        pendingThemeWrites.current -= 1
        if (pendingThemeWrites.current === 0) setSyncing(false)
      },
    )
    return task
  }

  /** 只读背景首帧，提取失败时保留当前强调色，不把界面切到一个空颜色上。 */
  const extract = async () => {
    setExtracting(true)
    setAccentError('')
    try {
      const blob = await readBackground()
      if (!blob) { setAccentError('还没有设置背景，请先选择背景图片或视频'); return }
      const result = await extractAccentFromBackground(blob, { theme: resolved, surfaceOpacity: card.opacity })
      if (!result) { setAccentError('没从背景里提取到合适的颜色，已保留当前强调色'); return }
      if (!saveAdaptiveAccent(result) || !saveAccentSource('adaptive')) { setAccentError('无法保存提取结果，请重试'); return }
      setAdaptive(result)
    } catch { setAccentError('读取背景失败，请重试') } finally { setExtracting(false) }
  }

  /** 选背景文件：只把 SAF 地址交给原生，视频不复制、不过桥。 */
  const pickBackground = async () => {
    if (backgroundPicking) return
    backgroundMutationGeneration.current += 1
    setBackgroundPicking(true)
    setAccentError('')
    try {
      const picked = await runtimeBridge.pickHarnessBackground()
      setBackgroundRef(picked)
      persistBackground(withBackground, picked)
      setSyncMessage(t('已选择背景：{0}', picked.mime))
      // 开关已经打开时换文件，页面应该立刻换成新背景，不要求用户再点一次同步。
      if (withBackground && syncRecord) await sync(true, picked)
    } catch (error) {
      setAccentError(error instanceof Error ? error.message : t('选择背景失败'))
    } finally {
      setBackgroundPicking(false)
    }
  }

  /**
   * 「连背景一起同步」：先落盘，再（同步过的话）重放。
   *
   * 只改 useState 是不够的——刷新页面或从后台回来，勾选框会自己弹回未勾，
   * 而原生那边还认为背景在显示。两条路必须一起改。
   */
  const toggleBackground = async (enabled: boolean) => {
    if (backgroundToggling) return
    backgroundMutationGeneration.current += 1
    const previous = withBackground
    const effective = enabled && backgroundRef !== null
    setWithBackground(effective)
    setAccentError('')
    setBackgroundToggling(true)
    try {
      await enqueueThemeWrite(async () => {
        await runtimeBridge.setHarnessSyncBackground(effective)
        persistBackground(effective, backgroundRef)
        // Keep the checkbox disabled until the page has received the matching
        // replay, otherwise a fast off/on sequence can finish out of order.
        if (enabled && !effective) {
          setSyncMessage(t('还没有选择背景文件，已只同步颜色'))
          return
        }
        if (syncRecord) await syncBody(effective, backgroundRef)
      })
    } catch (error) {
      setWithBackground(previous)
      setSyncMessage(error instanceof Error ? error.message : t('无法保存背景同步开关'))
      return
    } finally {
      setBackgroundToggling(false)
    }
  }

  const preset = ACCENT_OPTIONS.find(option => option.value === accent) ?? ACCENT_OPTIONS[0]
  // 预览和实际同步共用这组受控字段。背景只传是否启用，不把文件或地址交给预览。
  const buildHarnessTheme = (syncBackground: boolean): Required<SyncedTheme> => {
    const accentColor = effectiveAccentColor() || preset.color
    // 面板色按「当前明暗模式」现推，不复用自适应结果：那是提取那一刻的明暗算出来的，
    // 用户后来切到浅色再同步，就会把深色面板配浅色文字一起带过去（黑屏就是这么来的）。
    const { background, surface } = deriveSurface(accentColor, resolved)
    return {
      mode: readThemeMode(), accent: accentColor, background, surface,
      surfaceOpacity: overlayOpacity, controlOpacity: card.controlOpacity, sidebarOpacity, rightPanelOpacity, syncBackground,
      borderEffect: syncBorderGlow ? card.borderEffect : 'frost',
      borderGlowIntensity: card.borderGlowIntensity,
      borderSpeed: card.borderSpeed,
    }
  }

  // 勾选后立刻重放时，必须用本次操作传进来的开关和背景，不能读取上一帧的状态。
  const syncBody = async (includeBackground: boolean, background: HarnessBackgroundRef | null) => {
    setSyncMessage('')
    const theme = buildHarnessTheme(includeBackground && background !== null)
    try {
      await runtimeBridge.applyHarnessTheme(theme)
      let note = t('已将当前主题同步到对话页')
      if (theme.syncBackground) {
        if (background) {
          // 原生只记地址；页面播放时由 /__shell/background 流式取，不经过这里。
          note = background.kind === 'video' ? t('已将当前主题和背景视频同步到对话页') : t('已将当前主题和背景同步到对话页')
        } else {
          // 没选过背景就只同步颜色，并把原因说清楚，不静默丢内容。
          note = t('还没有选择背景文件，已只同步颜色')
        }
      }
      setSyncRecord(saveAccentSync(theme))
      // 本地镜像跟着主题一起更新：下次首屏直接就是这次同步后的状态。
      persistBackground(theme.syncBackground, background)
      setSyncMessage(note)
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : '同步失败，请重试')
      throw error
    }
  }

  const sync = (includeBackground = withBackground, background = backgroundRef) => {
    backgroundMutationGeneration.current += 1
    return enqueueThemeWrite(() => syncBody(includeBackground, background)).catch(() => undefined)
  }

  const unsync = async () => {
    backgroundMutationGeneration.current += 1
    setSyncMessage('')
    try {
      await enqueueThemeWrite(async () => {
        await runtimeBridge.clearHarnessTheme()
        await runtimeBridge.clearHarnessBackground()
        clearAccentSync()
        setSyncRecord(null)
        // 主题都清了，开关与已选文件也不该留在这块界面上：否则下次打开会显示上一条遗留。
        setWithBackground(false)
        setBackgroundRef(null)
        clearBackgroundState()
        setSyncMessage('对话页已恢复默认主题')
      })
    } catch (error) {
      setSyncMessage(error instanceof Error ? error.message : '恢复失败，请重试')
    }
  }
  const updateCard = (next: CardAppearance) => {
    try { saveCard(next); setCard(next); setCardSaveFailed(false) }
    catch { setCardSaveFailed(true) }
  }
  const cardError = cardSaveFailed && <p role="alert">{t('无法保存外观，请检查本地存储空间')}</p>

  // index.html 的首帧脚本已经落过一次主题。这里再落一次，是为了覆盖「宿主页面
  // 没有那段脚本」或「脚本被 CSP 拦下」的情形：否则用户存过深色、界面却是浅色，
  // 而设置页显示的选中项与实际外观对不上。
  useEffect(() => { applyTheme(readThemeMode()) }, [])
  useEffect(() => { applyCard(card); applyTextColor() }, [card])

  const change = (value: ThemeMode) => {
    // 存储不可用时如实报错：静默失败会让用户以为选择已生效，下次打开又变回去。
    setFailed(saveThemeMode(value) ? null : 'theme')
  }

  const changeAccent = (value: AccentMode) => {
    const saved = saveAccentMode(value)
    if (saved) setCustomAccent('')
    setFailed(saved ? null : 'accent')
  }

  // 留存的自定义色不一定在用；来源没有可用颜色时，外壳实际使用的是预置色板。
  const usesPreset = !effectiveAccentColor()
  const accentLabel = usesPreset ? t(preset.label) : source === 'adaptive' ? t('自适应背景色') : t('自定义颜色')
  const borderMotionDisabled = card.borderEffect === 'frost' || visualEffects === 'minimal'
  const shellPreview = (
    <AppearancePreview
      resolved={resolved}
      accentLabel={accentLabel}
      glow={showAppearance && resolved === 'dark'}
      translucent={card.opacity < 100}
      borderEffect={card.borderEffect}
      borderSparkles={card.borderSparkles && visualEffects === 'rich'}
    />
  )

  return (
    <>
      {showAppearance && (
        <section
          className="settings-section appearance-settings"
          aria-labelledby="appearance-title"
        >
          <div className="section-title">
            <span className="section-icon"><Palette size={19} aria-hidden="true" /></span>
            <div>
              <h2 id="appearance-title">{t('界面主题')}</h2>
              <p>{t('立即生效并保存')}</p>
            </div>
          </div>
          <div className="appearance-options" role="radiogroup" aria-labelledby="appearance-title">
            {OPTIONS.map(({ value, label, Icon }) => (
              <label key={value} className={mode === value ? 'appearance-option active' : 'appearance-option'}>
                <input
                  type="radio"
                  name="app-theme"
                  value={value}
                  checked={mode === value}
                  onChange={() => change(value)}
                />
                <Icon size={16} aria-hidden="true" />
                <span>{t(label)}</span>
              </label>
            ))}
          </div>
          {shellPreview}
          {/*
            * 按钮与输入框是同一组：它们都是可直接操作的控件，透明度必须一起调，
            * 否则会出现「按钮半透明、输入框还是实底」的割裂感。选中态的强调色是另一组设置。
            */}
          <div className="appearance-customization">
            <div className="appearance-accent-heading">
              <strong>{t('按钮与输入框')}</strong>
              <span>{t('按钮与输入框底色透明度')}</span>
            </div>
            <label className="range-field">
              <span><strong>{t('按钮与输入框不透明度')}</strong><small>{card.controlOpacity}%</small></span>
              <input
                type="range"
                min="40"
                max="100"
                step="1"
                value={card.controlOpacity}
                onChange={event => { updateCard({ ...card, controlOpacity: Number(event.target.value) }) }}
              />
            </label>
            {!showBackground && cardError}
          </div>
          <div className="appearance-accent-block">
            <div className="appearance-accent-heading">
              <strong>{t('强调色')}</strong>
              <span>{t('用于高亮按钮、选中项与进度条')}</span>
            </div>
            <div className="appearance-accent-options" role="radiogroup" aria-label={t('强调色')}>
              {ACCENT_OPTIONS.map(({ value, label, color }) => (
                <label key={value} className={usesPreset && accent === value ? 'appearance-accent-option active' : 'appearance-accent-option'}>
                  <input
                    type="radio"
                    name="app-accent"
                    value={value}
                    checked={usesPreset && accent === value}
                    onChange={() => changeAccent(value)}
                  />
                  <span className="accent-swatch" style={{ backgroundColor: color }} aria-hidden="true" />
                  <span>{t(label)}</span>
                </label>
              ))}
            </div>
            <label className="appearance-custom-accent"><span>{t('自定义强调色')}</span><input type="color" value={customAccent || '#315fcf'} onChange={event => {
              const value = event.target.value
              if (saveCustomAccentColor(value)) setCustomAccent(value)
            }} /><button type="button" className="compact-button" onClick={() => { clearCustomAccentColor(); setCustomAccent('') }}>{t('使用默认')}</button></label>
          </div>
          <div className="appearance-customization">
            <label className="toggle-row">
              <span>
                <strong>{t('深海星辉动效与鲸鱼娘互动')}</strong>
                <small>{t('开启极光氛围、流光动效与首页鲸鱼娘趣味互动')}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={visualEffects === 'rich'}
                onChange={event => {
                  triggerHaptic('light')
                  saveVisualEffects(event.target.checked ? 'rich' : 'minimal')
                }}
              />
            </label>
          </div>
          {failed !== null && <p role="alert">{t(failed === 'accent' ? '无法保存强调色，请重试。' : '无法保存主题，请重试。')}</p>}
        </section>
      )}
      {showBackground && (
        <>
          <section className="settings-section appearance-settings" aria-label={t('背景与卡片')}>
            <div className="appearance-customization">
              <div className="appearance-accent-heading"><strong>{t('应用背景与卡片')}</strong><span>{t('背景仅保存在本机')}</span></div>
              <label className="field"><span>{t('背景图片或视频')}</span>
                <span className="background-picker">
                  <span className="button button-secondary compact-button">{t('选择背景文件')}</span>
                  <input
                    className="background-picker-input"
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm"
                    onChange={event => {
                      const file = event.currentTarget.files?.[0]
                      if (!file) return
                      // 旧 WebView 仍用原生文件控件；同步取出文件后复位，失败也能重选同一文件。
                      event.currentTarget.value = ''
                      appBackground.update(file)
                    }}
                  />
                </span>
                <small role="status">{appBackground.action === 'save' ? t('正在保存背景…')
                  : appBackground.action === 'clear' ? t('正在清除背景…')
                  : appBackground.present ? t('已选背景，重选将替换') : t('支持图片/视频，最大 50 MB')}</small>
              </label>
              <button
                type="button"
                className="compact-button"
                disabled={!appBackground.canClear}
                onClick={() => appBackground.update(null)}
              >
                <Trash2 size={16} aria-hidden="true" />{t('清除背景')}
              </button>
              {appBackground.error && <p role="alert">{appBackground.error === 'clear' ? t('无法清除背景，请重试')
                : appBackground.error === 'save' ? t('无法保存背景，请检查文件格式和存储空间') : t('读取背景失败，请重试')}</p>}
              {!showAppearance && shellPreview}
              <div className="appearance-range-grid">
                <label className="range-field"><span><strong>{t('卡片不透明度')}</strong><small>{card.opacity}%</small></span><input type="range" min="30" max="100" step="1" value={card.opacity} onChange={event => { const next = { ...card, opacity: Number(event.target.value) }; updateCard(next) }} /></label>
                <label className="range-field"><span><strong>{t('卡片背景模糊')}</strong><small>{card.blur}px</small></span><input type="range" min="0" max="24" step="1" value={card.blur} onChange={event => { const next = { ...card, blur: Number(event.target.value) }; updateCard(next) }} /></label>
              </div>
              <label className="field"><span>{t('卡片背景色')}</span><input type="color" value={card.color || (resolved === 'dark' ? '#171d24' : '#ffffff')} onChange={event => updateCard({ ...card, color: event.target.value })} /></label>
              <label className="field"><span>{t('文字颜色')}</span><input aria-label={t('文字颜色')} type="color" value={customTextColor || (resolved === 'dark' ? '#e8eef5' : '#17202b')} onChange={event => { const value = event.target.value; if (saveCustomTextColor(value)) setCustomTextColor(value) }} /><button type="button" className="compact-button" onClick={() => { clearCustomTextColor(); setCustomTextColor('') }}>{t('使用默认')}</button></label>
              <button type="button" className="compact-button" onClick={() => updateCard({ ...DEFAULT_CARD, controlOpacity: card.controlOpacity })}>
                <RotateCcw size={16} aria-hidden="true" />{t('恢复卡片默认外观')}
              </button>
              {cardError}
            </div>
          </section>

          <section className="settings-section appearance-settings" aria-label={t('卡片边框动效')}>
            <div className="appearance-customization">
              <div className="appearance-accent-heading">
                <strong>{t('卡片边框动效')}</strong>
                <span>{t('呼吸、流光与四芒星均可手动调节，极简模式下自动静默')}</span>
              </div>
              <div className="appearance-options" role="radiogroup" aria-label={t('卡片边框动效')}>
                {BORDER_EFFECT_OPTIONS.map(({ value, label }) => (
                  <label key={value} className={card.borderEffect === value ? 'appearance-option active' : 'appearance-option'}>
                    <input
                      type="radio"
                      name="card-border-effect"
                      value={value}
                      checked={card.borderEffect === value}
                      onChange={() => {
                        triggerHaptic('light')
                        updateCard({ ...card, borderEffect: value })
                      }}
                    />
                    <span>{t(label)}</span>
                  </label>
                ))}
              </div>
              <label className="field">
                <span>{t('边框颜色')}</span>
                <input
                  aria-label={t('边框颜色')}
                  type="color"
                  value={card.borderColor || effectiveAccentColor() || preset.color}
                  onChange={event => updateCard({ ...card, borderColor: event.target.value })}
                />
                <button
                  type="button"
                  className="compact-button"
                  disabled={!card.borderColor}
                  onClick={() => updateCard({ ...card, borderColor: '' })}
                >
                  {t('跟随主题色')}
                </button>
              </label>
              <label className="toggle-row">
                <span>
                  <strong>{t('亚克力四芒星点缀')}</strong>
                  <small>{t('在卡片角落叠加鲸鱼娘同款微闪星辉，可与呼吸或流光自由组合')}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  disabled={visualEffects === 'minimal'}
                  checked={card.borderSparkles}
                  onChange={event => {
                    triggerHaptic('light')
                    updateCard({ ...card, borderSparkles: event.target.checked })
                  }}
                />
              </label>
              <label className="range-field">
                <span>
                  <strong>{t('边框光效强度')}</strong>
                  <small>{card.borderGlowIntensity}%</small>
                </span>
                <input
                  type="range"
                  min="20"
                  max="100"
                  step="5"
                  disabled={borderMotionDisabled}
                  value={card.borderGlowIntensity}
                  onChange={event => updateCard({ ...card, borderGlowIntensity: Number(event.target.value) })}
                />
              </label>
              <div className="appearance-accent-heading">
                <strong>{t('动效节奏')}</strong>
                <span>{t('控制呼吸淡入淡出与渐隐流光的流动速度')}</span>
              </div>
              <div className="appearance-options" role="radiogroup" aria-label={t('动效节奏')}>
                {BORDER_SPEED_OPTIONS.map(({ value, label }) => (
                  <label key={value} className={card.borderSpeed === value ? 'appearance-option active' : 'appearance-option'}>
                    <input
                      type="radio"
                      name="card-border-speed"
                      value={value}
                      disabled={borderMotionDisabled}
                      checked={card.borderSpeed === value}
                      onChange={() => {
                        triggerHaptic('light')
                        updateCard({ ...card, borderSpeed: value })
                      }}
                    />
                    <span>{t(label)}</span>
                  </label>
                ))}
              </div>
              <div className="appearance-accent-heading">
                <strong>{t('边框粗细')}</strong>
                <span>{t('调整呼吸光环与渐隐流光的描边宽度')}</span>
              </div>
              <div className="appearance-options" role="radiogroup" aria-label={t('边框粗细')}>
                {BORDER_WIDTH_OPTIONS.map(({ value, label }) => (
                  <label key={value} className={card.borderWidth === value ? 'appearance-option active' : 'appearance-option'}>
                    <input
                      type="radio"
                      name="card-border-width"
                      value={String(value)}
                      checked={card.borderWidth === value}
                      onChange={() => {
                        triggerHaptic('light')
                        updateCard({ ...card, borderWidth: value })
                      }}
                    />
                    <span>{t(label)}</span>
                  </label>
                ))}
              </div>
              <label className="toggle-row">
                <span>
                  <strong>{t('扩展至常规卡片')}</strong>
                  <small>{t('关闭时仅作用于主启动卡、运行态与预览框，保持列表清爽')}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  disabled={borderMotionDisabled}
                  checked={card.borderScope === 'all'}
                  onChange={event => {
                    triggerHaptic('light')
                    updateCard({ ...card, borderScope: event.target.checked ? 'all' : 'focus' })
                  }}
                />
              </label>
            </div>
          </section>

          <section className="settings-section appearance-settings" aria-label={t('自适应主题色')}>
            <div className="appearance-customization appearance-adaptive">
              <div className="appearance-accent-heading"><strong>{t('自适应主题色')}</strong><span>{t('从背景首帧提取配色，仅作用于启动器界面')}</span></div>
              <div className="appearance-accent-options" role="radiogroup" aria-label={t('强调色来源')}>
                {ACCENT_SOURCES.map(({ value, label }) => (
                  <label key={value} className={source === value ? 'appearance-accent-option active' : 'appearance-accent-option'}>
                    <input type="radio" name="accent-source" checked={source === value} onChange={() => changeSource(value)} />
                    <span>{t(label)}</span>
                  </label>
                ))}
              </div>
              <p>{adaptive ? `${t('当前提取色')} ${adaptive.accent} · ${new Date(adaptive.extractedAt).toLocaleString()}` : t('还没有从背景提取过主题色')}</p>
              <button type="button" className="compact-button" onClick={() => void extract()} disabled={extracting || !!appBackground.action}>
                {extracting ? t('正在提取…') : adaptive ? t('重新提取') : t('从背景提取主题色')}
              </button>
              {adaptive && <button type="button" className="compact-button" onClick={() => { clearAdaptiveAccent(); setAdaptive(null); if (source === 'adaptive') changeSource('default') }}>{t('清除提取结果')}</button>}
              {accentError && <p role="alert">{t(accentError)}</p>}
            </div>
          </section>
        </>
      )}
      {showDsh && (
        <>
          <section className="settings-section appearance-settings" aria-label={t('同步背景')}>
            <div className="appearance-customization appearance-sync">
              <div className="appearance-accent-heading"><strong>{t('同步背景')}</strong><span>{t('仅记录文件引用，不复制原文件，同步后重启仍保留')}</span></div>
              <div className="appearance-sync-background">
                <label><input type="checkbox" checked={withBackground} disabled={backgroundToggling || syncing || backgroundPicking} onChange={event => void toggleBackground(event.target.checked)} /><span>{t('同时同步背景')}</span></label>
                <button type="button" className="compact-button" disabled={backgroundPicking || backgroundToggling || syncing} onClick={() => void pickBackground()}>{backgroundRef ? t('重新选择背景文件') : t('选择背景文件')}</button>
                <small>{backgroundRef ? t('已选：{0}', backgroundRef.mime) : t('仅记录文件引用，视频不复制且无大小上限')}</small>
              </div>
            </div>
          </section>
          <section className="settings-section appearance-settings" aria-label={t('DSH 主题与同步')}>
            <div className="appearance-customization appearance-sync">
              <div className="appearance-accent-heading"><strong>{t('同步到 Harness 对话页')}</strong><span>{t('将当前启动器主题与透明度应用到对话页')}</span></div>
              <HarnessThemePreview theme={buildHarnessTheme(withBackground && backgroundRef !== null)} />
              {/* 这一项与外壳的「按钮与输入框不透明度」是同一个值：改完点同步即可带去 DSH。 */}
              <label className="range-field">
                <span><strong>{t('按钮与输入框不透明度')}</strong><small>{card.controlOpacity}%</small></span>
                <input
                  type="range"
                  min="40"
                  max="100"
                  step="1"
                  value={card.controlOpacity}
                  onChange={event => updateCard({ ...card, controlOpacity: Number(event.target.value) })}
                />
              </label>
              {!showBackground && cardError}
              {/*
                * 遮住背景的面板、左侧栏与右侧面板分开调：正文面板要够实才读得清，
                * 左右两栏可以更透，且各调各的——左栏是导航，右栏承载正文。
                */}
              <div className="appearance-range-grid">
                <label className="range-field">
                  <span><strong>{t('主界面不透明度')}</strong><small>{overlayOpacity}%</small></span>
                  <input
                    type="range"
                    min="30"
                    max="100"
                    step="1"
                    value={overlayOpacity}
                    onChange={event => setOverlayOpacity(Number(event.target.value))}
                  />
                </label>
                <label className="range-field">
                  <span><strong>{t('侧边栏不透明度')}</strong><small>{sidebarOpacity}%</small></span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={sidebarOpacity}
                    onChange={event => setSidebarOpacity(Number(event.target.value))}
                  />
                </label>
                <label className="range-field">
                  <span><strong>{t('右侧面板不透明度')}</strong><small>{rightPanelOpacity}%</small></span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={rightPanelOpacity}
                    onChange={event => setRightPanelOpacity(Number(event.target.value))}
                  />
                </label>
              </div>
              <label className="toggle-row">
                <span>
                  <strong>{t('同时同步边框光效')}</strong>
                  <small>{t('将所选的呼吸/流光模式、光效强度与节奏同步到对话页代码块与输入框')}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={syncBorderGlow}
                  onChange={event => {
                    triggerHaptic('light')
                    setSyncBorderGlow(event.target.checked)
                  }}
                />
              </label>
              <small className="appearance-hint">{t('开启「同时同步背景」后，调低不透明度才能透出背景')}</small>
              <button type="button" className="compact-button" onClick={() => void sync()} disabled={syncing}>{t('同步当前主题到对话页')}</button>
              <button type="button" className="compact-button" onClick={() => void unsync()} disabled={syncing}>{t('恢复对话页默认主题')}</button>
              <p>{syncRecord ? `${t('上次同步')} ${new Date(syncRecord.syncedAt).toLocaleString()}` : t('还没有同步过')}</p>
              {syncMessage && <p role="status">{t(syncMessage)}</p>}
            </div>
          </section>
        </>
      )}
    </>
  )
}
