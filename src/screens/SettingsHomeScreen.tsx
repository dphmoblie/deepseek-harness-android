import type { NoviceHelpTab } from '../components/NoviceGuide'
import { WhaleStickerCard } from '../components/WhaleMascot'
import { PHASE_META } from '../ui/phaseMeta'
import { triggerHaptic } from '../platform/haptics'
import {
  readFirstUseCompleted, readNoviceGuideDismissed, subscribeFirstUseGuideState, writeNoviceGuideDismissed,
} from '../firstUseGuideState'
import { t } from '../i18n'
import { colorMixSupported } from '../legacyWebView'
import type { DiagnosticRead } from '../ui/logs'
import {
  SETTINGS_HOME_ENTRIES, SETTINGS_HOME_GROUPS, SETTINGS_PAGE_META, matchesSettingsHomeQuery,
  type AppView, type SettingsHomeEntry, type SettingsHomeGroup, type SettingsPage,
} from '../settingsDirectory'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  BookOpen, Bot, Bug, ChevronRight, KeyRound, Loader2, Palette, Power, Search, ShieldCheck, ListFilter, X,
} from 'lucide-react'
import { Capacitor } from '@capacitor/core'
import type { KeepAliveState, RuntimeState, ShizukuState } from '../platform/types'
import { runtimeInstalled } from '../ui/runtimeStatus'

interface SettingsHomeScreenProps {
  busy: string | null
  /** Harness 版本长操作进行中：首页的「打开 Harness」先禁用。 */
  launchBlocked: boolean
  keepAlive: KeepAliveState
  runtime: RuntimeState
  diagnostic: DiagnosticRead
  shizuku: ShizukuState
  onLaunch: () => void
  onOpenPage: (page: SettingsPage) => void
  onOpenView: (view: AppView) => void
  onOpenPermissions: () => void
  onOpenDisclaimer: () => void
  onOpenNoviceHelp: (tab?: NoviceHelpTab) => void
}

/**
 * 设置首页：按分组列出全部入口，分组可以筛选。
 *
 * 筛选只决定这一屏显示哪些入口，不改变任何行为：点下去走的是同一条路。
 */
export function SettingsHomeScreen({ busy, launchBlocked, diagnostic, keepAlive, runtime, shizuku, onLaunch, onOpenPage, onOpenView, onOpenPermissions, onOpenDisclaimer, onOpenNoviceHelp }: SettingsHomeScreenProps) {
  /** 过滤词只活在组件里：离开设置首页即清空，下次进来不该被上次的搜索框卡住。 */
  const [query, setQuery] = useState('')
  /** 已确认的查找词：只有点搜索图标或按回车才落地。输入过程本身不筛选——
      移动端输入法组合中途触发筛选，列表刷新会把候选词条顶掉，搜索看起来就是「不能用」。 */
  const [appliedQuery, setAppliedQuery] = useState('')
  /** 输入法是否正在组合（中文/日文等）。组合中途的 Enter 是「确认候选词」，不是「提交搜索」——
      照抄 `ApplicationPicker` 的既有范式：不放行会被吞掉候选词，正好破坏本组件想保护的输入。 */
  const [isComposing, setIsComposing] = useState(false)
  const [category, setCategory] = useState<SettingsHomeGroup | 'all'>('all')
  const searchInputRef = useRef<HTMLInputElement>(null)
  /** 分类芯片默认收起：由搜索框旁的筛选钮展开。 */
  const [filterOpen, setFilterOpen] = useState(false)
  const [firstUseHidden, setFirstUseHidden] = useState(() => readNoviceGuideDismissed() || readFirstUseCompleted())
  useEffect(() => subscribeFirstUseGuideState(() => {
    setFirstUseHidden(readNoviceGuideDismissed() || readFirstUseCompleted())
  }), [])
  const showFirstUseBanner = !firstUseHidden && runtime.phase !== 'running'
  const searching = appliedQuery.trim() !== ''
  /** 浏览首页时只显示四大分类的一级入口；搜索时同步检索全部三级子功能，命中后一步直达。 */
  const groups = SETTINGS_HOME_GROUPS
    .filter(group => category === 'all' || category === group.id)
    .map(group => ({
      group,
      entries: SETTINGS_HOME_ENTRIES.filter(entry =>
        entry.group === group.id
        && (searching || entry.subEntry !== true)
        && (entry.target.kind !== 'permissions' || Capacitor.isNativePlatform())
        && matchesSettingsHomeQuery(entry, appliedQuery),
      ),
    }))
    .filter(item => item.entries.length > 0)
  const matched = groups.reduce((total, item) => total + item.entries.length, 0)
  const quickSettings: { page: SettingsPage; icon: ReactNode }[] = [
    { page: 'models', icon: <KeyRound size={18} /> },
    { page: 'appearance', icon: <Palette size={18} /> },
    { page: 'runtime', icon: <Power size={18} /> },
    { page: 'security', icon: <ShieldCheck size={18} /> },
  ]

  /** 兼容原生直接写入 DOM 的输入；限制长度并同步草稿，分类同时复位。 */
  const applySearch = (value: string): void => {
    const nextValue = value.slice(0, 120)
    setQuery(nextValue)
    setAppliedQuery(nextValue.trim())
    setCategory('all')
    setFilterOpen(false)
  }

  /** 运行环境更新提示跟随当前状态；子项搜索结果补充上级路径，方便一眼识别归属。 */
  const hintOf = (entry: SettingsHomeEntry): string => {
    const base = (entry.id === 'environment' || entry.id === 'versions') && runtime.updateAvailable
      ? t("发现内置运行环境更新")
      : t(entry.hint)
    return entry.breadcrumb === undefined ? base : `${t(entry.breadcrumb)} › ${base}`
  }

  /** 右侧状态徽标：与二级页里显示的是同一个事实，不在两处各写一遍。 */
  const badgeOf = (entry: SettingsHomeEntry): string => entry.id === 'runtime-page'
    ? (keepAlive.foregroundServiceActive ? t("后台保活中") : keepAlive.keepRuntimeInBackground ? t("已开启") : t("未开启"))
    : entry.id === 'versions'
      ? t(PHASE_META[runtime.phase].label)
      : entry.id === 'device-shell'
        ? (!shizuku.installed ? t("未安装") : shizuku.connected ? t("已连接") : shizuku.permission === 'granted' ? t("已授权") : t("待授权"))
        : entry.id === 'diagnostics'
          ? (diagnostic == null ? t('未知') : diagnostic.enabled ? t("记录中") : t("已关闭"))
          : ''

  const openEntry = (entry: SettingsHomeEntry): void => {
    if (entry.target.kind === 'page') onOpenPage(entry.target.page)
    else if (entry.target.kind === 'view') onOpenView(entry.target.view)
    else if (entry.target.kind === 'disclaimer') onOpenDisclaimer()
    else onOpenPermissions()
  }

  return (
    <div className="screen settings-screen">
      <div className="screen-heading management-heading">
        <div>
          <p className="eyebrow">{t("应用设置")}</p>
          <h1>{t("设置")}</h1>
        </div>
        <button className="button button-primary conversation-button" type="button" onClick={onLaunch} disabled={busy !== null || launchBlocked || !runtimeInstalled(runtime)}>
          {busy === 'launch' ? <Loader2 className="spin" size={18} /> : <Bot size={18} />}
          {t("打开 Harness")}
        </button>
      </div>

      {/*
        旧 WebView：样式表已经给每条 color-mix 留了纯色兜底，这里只解释「为什么有些
        半透明效果看起来没生效」，并指向真正能修它的地方（系统组件，应用侧装不了）。
      */}
      {!colorMixSupported() && (
        <p className="settings-note" data-testid="legacy-webview-note">
          {t("当前系统 WebView 版本较旧：按钮与卡片的半透明效果会简化显示，不影响功能。到系统应用商店更新 Android System WebView 或 Chrome 可获得完整外观。")}
        </p>
      )}

      {/* 搜索框固定在入口列表上方：入口一多，用户第一反应是找框，而不是往下翻。
          刻意不做边输边筛：输入法组合中途触发筛选会把候选词顶掉，改为点搜索图标或回车确认。 */}
      <div className="settings-search" role="search" aria-label={t("搜索入口")}>
        <input
          type="search"
          ref={searchInputRef}
          value={query}
          onChange={event => setQuery(event.target.value)}
          onCompositionStart={() => setIsComposing(true)}
          onCompositionEnd={event => {
            setIsComposing(false)
            const val = event.currentTarget?.value ?? (event.target as HTMLInputElement)?.value ?? ''
            setQuery(val)
          }}
          /* 失焦兜底：移动端软键盘选词或直接收起键盘时偶尔丢失 compositionend，
             不补这一条会让 `isComposing` 卡在 true，回车再也提交不了。 */
          onBlur={event => {
            setIsComposing(false)
            // captureInput 可能只改 DOM；先把失焦时仍可见的文字同步回受控状态，
            // 避免结束输入法组合时 React 重绘把它清掉。
            setQuery(event.currentTarget.value.slice(0, 120))
          }}
          onKeyDown={event => {
            // 组合中的 Enter 交给输入法确认候选词，不当作提交。
            if (event.key === 'Enter' && !isComposing) {
              event.preventDefault()
              applySearch(event.currentTarget.value)
            }
          }}
          maxLength={120}
          placeholder={t("搜索设置项或功能")}
          aria-label={t("搜索设置项或功能")}
          autoComplete="off"
        />
        {query !== '' && (
          <button className="settings-search-clear" type="button" onClick={() => { setQuery(''); setAppliedQuery('') }} aria-label={t("清空查找词")}>
            <X size={16} />
          </button>
        )}
        {/* 已选了具体分类时筛选钮高亮，收起芯片后用户仍能看出列表正被筛选。 */}
        <button className={`settings-search-filter ${category !== 'all' ? 'is-filtered' : ''}`} type="button"
          onClick={() => setFilterOpen(open => !open)} aria-label={t("按分类筛选")}
          aria-expanded={filterOpen} aria-controls="settings-categories">
          <ListFilter size={18} />
        </button>
        <button className="settings-search-go" type="button" onClick={() => applySearch(searchInputRef.current?.value ?? query)} aria-label={t("搜索入口")}>
          <Search size={18} />
        </button>
      </div>

      {/* 收起时保留隐藏容器：aria-controls 指向的元素始终存在（与 harness-log-body 同一约定）。 */}
      <div id="settings-categories" className="settings-categories" role="listbox" aria-label={t("筛选功能分类")} hidden={!filterOpen}>
        <button type="button" role="option" aria-label={t("筛选分类：全部分类")} aria-selected={category === 'all'} onClick={() => { setCategory('all'); setFilterOpen(false) }}>{t("全部分类")}</button>
        {SETTINGS_HOME_GROUPS.map(group => (
          <button key={group.id} type="button" role="option" aria-label={`${t("筛选分类：")} ${t(group.label)}`} aria-selected={category === group.id}
            onClick={() => { setCategory(group.id); setQuery(''); setAppliedQuery(''); setFilterOpen(false) }}>{t(group.label)}</button>
        ))}
      </div>

      {/* 结果条用 role="status"：输入时读屏能听到「找到几个」，而不是列表安静地变了一下。 */}
      {searching && (
        <p className="settings-note" role="status">
          {matched === 0
            ? t("未找到匹配项，试试「密钥」「保活」「高危」「Root」等关键词")
            : t("找到 {0} 项匹配结果", matched)}
        </p>
      )}

      {!searching && category === 'all' && (
        <>
          {showFirstUseBanner && (
            <section className="settings-novice-banner" aria-label={t("初次使用与排障")}>
              <WhaleStickerCard sticker="default" size={42} lazy={false} />
              <div className="settings-novice-banner-copy">
                <strong>{t("第一次使用？不需要全部看懂")}</strong>
                <small>{t("日常聊天只需装好运行环境并接入模型；其余专业选项保持默认即可。")}</small>
              </div>
              <button
                className="icon-button settings-novice-banner-close"
                type="button"
                aria-label={t("收起初次使用提示")}
                title={t("收起初次使用提示")}
                onClick={() => { triggerHaptic('light'); writeNoviceGuideDismissed(true) }}
              >
                <X size={15} />
              </button>
              <div className="settings-novice-banner-actions">
                <button className="novice-step-link" type="button" onClick={() => onOpenNoviceHelp('steps')}>
                  <BookOpen size={14} />
                  <span>{t("使用指南")}</span>
                </button>
                <button className="novice-step-link" type="button" onClick={() => onOpenPage('diagnostics-log')}>
                  <Bug size={14} />
                  <span>{t("报错反馈")}</span>
                </button>
              </div>
            </section>
          )}
          <section className="settings-quick" aria-label={t("常用设置")}>
            <p className="management-group-title">{t("常用设置")}</p>
            <div className="settings-quick-grid">
              {quickSettings.map(({ page, icon }) => (
                <a className="settings-quick-button" key={page} href={`#${SETTINGS_PAGE_META[page].view}`} onClick={event => { event.preventDefault(); onOpenPage(page) }}>
                  <span className="settings-quick-icon">{icon}</span>
                  <span>{t(SETTINGS_PAGE_META[page].title)}</span>
                  <ChevronRight size={15} aria-hidden="true" />
                </a>
              ))}
            </div>
          </section>
        </>
      )}

      <div className="settings-directory">
      {groups.map(({ group, entries }) => (
        <section className="management-list" key={group.id} aria-label={t(group.label)}>
          {/* 分组标题刻意不用 h1/h2：页头已经有一个「设置」，再加一个同名标题会让
              「按标题名找元素」一次命中两个（测试与读屏都受影响），分组名走 section 的 aria-label。 */}
          <p className="management-group-title">{t(group.label)}</p>
          {entries.map(entry => (
            <button className="management-row" key={entry.id} type="button" onClick={() => openEntry(entry)}>
              <span className="management-icon">{entry.icon}</span>
              <span className="management-copy">
                <strong>{t(entry.title)}</strong>
                <small>{badgeOf(entry) === '' ? hintOf(entry) : `${hintOf(entry)} · ${badgeOf(entry)}`}</small>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </section>
      ))}
      </div>
    </div>
  )
}
