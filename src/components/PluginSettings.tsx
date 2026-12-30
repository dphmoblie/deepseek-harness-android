import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react'
import { ArrowLeft, ChevronDown, ChevronRight, Ellipsis, Eye, EyeOff, ListFilter, LockKeyhole, Package, Plus, RefreshCw, Search, Undo2, X } from 'lucide-react'
import { t, useLanguage } from '../i18n'
import { validatePluginRequest } from '../platform/plugins'
import type { PluginCatalog, PluginRecoveryState, PluginRequest, RuntimeBridge, RuntimeState } from '../platform/types'
import { WhaleStickerCard } from './WhaleMascot'
import './PluginSettings.css'

/** 未识别的桥接错误只显示通用文案。 */
const GENERIC_PLUGIN_FAILURE = '插件操作失败，请检查运行时状态后重试'
const HIDE_OFFICIAL_STORAGE_KEY = 'dsh-mobile-hide-official-plugins-v1'

const errorMessages: Record<string, string> = {
  RUNTIME_BUSY: '请先停止 Harness 和 Ubuntu 终端',
  RUNTIME_NOT_INSTALLED: '请先安装 Ubuntu 运行时',
  PLUGIN_PROTECTED: '此核心组件受保护，随运行时更新',
  PLUGIN_UPDATE_FAILED: '插件更新失败，已保留原版本。请检查网络后重试。',
  PLUGIN_DEPENDENCY_UNSUPPORTED: '新版插件的依赖与当前运行时不兼容，已保留原版本',
  PLUGIN_ENGINE_UNSUPPORTED: '该插件没有与当前运行环境（dsh 版本）兼容的版本，已保留原版本。请升级运行环境后重试。',
  PLUGIN_NATIVE_UNSUPPORTED: '该插件包含在移动端受限的原生编译扩展（.node），无法在当前设备上正常运行，已保留原版本',
  PLUGIN_LINK_UNSUPPORTED: '设备不支持安全更新所需的文件链接，已保留原版本',
  PLUGIN_RECOVERY_FAILED: '上次更新尚未恢复，请重试或检查运行时',
  PLUGIN_GROUP_DISABLED: '请先启用所属配置文件',
  // 导入与回滚的受控失败：这些码由原生与访客侧共同定义，文案只讲"下一步做什么"。
  PLUGIN_SOURCE_INVALID: '这个来源地址不可用，请填 npm 包名或 https 地址',
  PLUGIN_IMPORT_UNRESOLVED: '无法确定导入的是哪个插件，请填上预期包名或改用包名再试一次',
  PLUGIN_GIT_MISSING: '当前运行时没有 git，请改用 npm 包名或 https 直链',
  PLUGIN_GIT_UNVERIFIED: '暂时无法确认运行环境是否支持 git，请稍后重试或改用 https 直链',
  PLUGIN_DATA_TOO_LARGE: '插件数据超过 16 MiB，请清理插件数据后重试（原版本保持不变）',
  PLUGIN_DATA_UNSAFE: '插件数据目录里有不安全的链接，已放弃更新（原版本保持不变）',
  PLUGIN_DATA_HARDLINK_UNSUPPORTED: '设备无法保留插件数据的硬链接，已停止更新并保留原版本',
  PLUGIN_ROLLBACK_UNAVAILABLE: '这个插件没有可回滚的上一版',
  PLUGIN_ROLLBACK_FAILED: '回滚失败，已恢复到操作前的状态',
}

/** 各操作成功后的一句话；`list` 不提示（只是刷新）。 */
const successNotices: Record<string, string> = {
  enable: '插件设置已保存，下次启动时生效',
  child: '插件设置已保存，下次启动时生效',
  update: '插件包已更新，下次启动时生效',
  import: '插件已导入，下次启动时生效',
  rollback: '已回滚到上一版本，下次启动时生效',
  repair: '插件修复已执行，列表已刷新',
  prune: '已清理历史孤立副本，释放了存储空间',
  disable: '第三方插件已全部禁用，下次启动时生效',
}

/**
 * 运行时升级后的插件恢复结果，以及人工重试入口。
 *
 * 提示出现有两种来源：原生侧最近一次自愈的受控计数（`recovery`），以及当前列表里
 * 「已启用却解析不到」的插件数（`unresolved`）。后者覆盖「自愈还没跑过」的空档 ——
 * 运行时或应用刚升级完、还没启动过 Harness 时，升级抹掉的插件链接就只表现为列表里
 * 的「未安装」，此时也必须能看到修复入口。
 *
 * 「立即修复插件」是显式重试：原生侧会绕过「同一代次只修一次」的自愈闸门与失败冷却，
 * 修完立刻回读一次列表，所以点完按钮界面上的版本号会跟着变。
 */
function RecoveryNotice({ recovery, unresolved, locked, onRepair, onPrune }: {
  recovery?: PluginRecoveryState
  unresolved: number
  locked: boolean
  onRepair: () => void
  onPrune?: () => void
}) {
  const reported = recovery !== undefined && recovery.status !== 'none'
  const restored = recovery?.restored ?? 0
  const relinked = recovery?.relinked ?? 0
  const missing = recovery?.missing ?? 0
  const failed = recovery?.failed ?? 0
  const refused = recovery?.refused ?? 0
  const migration = recovery?.migration ?? 'none'
  const lock = recovery?.lock ?? 'missing'
  const checked = recovery?.checked ?? 0
  const changed = restored + relinked
  const issueCount = reported ? missing + failed + refused : unresolved
  /*
   * 应用升级迁移（`migration`）与版本记录可用性（`lock`）是后加的状态，提示出现的规则有意收窄：
   * 只有「迁移只完成一部分 / 迁移没成功 / 版本记录损坏或写不进去」这四种要单独提示；迁移正常完成
   * 时并入下面已有文案，免得每次应用升级都在设置页留一条用户读完也不知道要做什么的提示。
   */
  const attention = migration === 'partial' || migration === 'failed' || lock === 'invalid' || lock === 'unwritable'
  if (!reported && !attention && unresolved === 0) return null
  const tone = recovery !== undefined && recovery.status !== 'none'
    ? recovery.status
    : migration === 'failed'
      ? 'failed'
      : 'partial'
  const mark = tone === 'restored' ? '✓' : tone === 'partial' ? '!' : '×'
  const title = reported
    ? tone === 'restored'
      ? '插件已恢复'
      : tone === 'partial'
        ? '插件已部分恢复'
        : '插件恢复失败'
    : migration === 'failed'
      ? '插件迁移没有完成'
      : unresolved > 0
        ? '有插件未接回运行时'
        : migration === 'partial'
          ? '有插件需要重新安装'
          : '插件版本记录有问题'
  const detail = reported
    ? changed > 0
      ? t('已恢复 {0} 个配置、重新链接 {1} 个插件。', restored, relinked)
      : t('没有可直接恢复的插件链接。')
    : unresolved > 0
      ? t('有 {0} 个已启用插件在当前运行时里解析不到，通常发生在运行时或应用升级之后。', unresolved)
      : ''
  const issues = reported && issueCount > 0
    ? t('缺失 {0} 个，失败 {1} 个，拒绝 {2} 个。', missing, failed, refused)
    : ''
  // 迁移结果只用用户看得懂的说法：说"版本记录"与"包还在不在设备上"，不出现内部文件名与字段名。
  const migrationNote = migration === 'done'
    ? checked > 0
      ? t('应用升级迁移已完成，已按版本记录核对 {0} 个插件，包都在设备上。', checked)
      : t('应用升级迁移已完成。')
    : migration === 'partial'
      ? t('应用升级迁移未完成，部分插件包已不在设备上，需要重新安装。')
      : migration === 'failed'
        ? t('应用升级迁移没有成功，下次启动 Harness 时会自动重试。')
        : ''
  const lockNote = lock === 'invalid'
    ? t('已装插件的版本记录已损坏，无法据此核对插件是否还在设备上。')
    : lock === 'unwritable'
      ? t('已装插件的版本记录写不进去（磁盘空间或权限问题），下次启动会再试一次。')
      : ''
  return <section className={`plugin-recovery plugin-recovery-${tone}`} aria-live="polite" role={tone === 'failed' ? 'alert' : 'status'}>
    <div className="plugin-recovery-mark" aria-hidden="true">{mark}</div>
    <div><strong>{t(title)}</strong><p>{detail} {issues} {migrationNote} {lockNote}</p>
      <div className="plugin-recovery-actions">
        <button className="button button-secondary compact-button" type="button" disabled={locked} onClick={onRepair}>{t('立即修复插件')}</button>
        {onPrune && <button className="button button-secondary compact-button" type="button" disabled={locked} onClick={onPrune}>{t('清理历史孤立副本')}</button>}
        <span className="plugin-hint">{t('按保留的插件包重新接回运行时链接，不重新下载；包本体已被清除的插件修不回来，需要重新安装。')}</span>
      </div>
    </div>
  </section>
}


const pluginFilters = [
  { key: 'all', label: '全部' },
  { key: 'enabled', label: '已启用' },
  { key: 'relinkable', label: '待补充链接' },
  { key: 'thirdParty', label: '第三方' },
] as const

type PluginFilter = typeof pluginFilters[number]['key']
type RunPluginRequest = (request: PluginRequest) => Promise<boolean>

function PluginImportForm({ busy, locked, run }: {
  busy: boolean
  locked: boolean
  run: RunPluginRequest
}) {
  const [source, setSource] = useState('')
  const [expected, setExpected] = useState('')
  const [optionsOpen, setOptionsOpen] = useState(false)
  const canImport = !locked && source.trim() !== ''

  async function submit() {
    if (!canImport) return
    const id = expected.trim()
    const imported = await run({ operation: 'import', source: source.trim(), ...(id === '' ? {} : { id }) })
    if (imported) {
      setSource('')
      setExpected('')
      setOptionsOpen(false)
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submit()
  }

  return <form className="plugin-import" aria-labelledby="plugin-import-title" onSubmit={handleSubmit}>
    <h2 id="plugin-import-title">{t('插件来源')}</h2>
    <p className="plugin-description">{t('支持 npm 包名、HTTPS 压缩包直链和 git+https 仓库地址。导入时不执行包内的安装脚本；来源校验不通过时不会下载。')}</p>
    <label className="plugin-import-row">
      <span className="sr-only">{t('插件来源')}</span>
      <input type="text" maxLength={512} autoCapitalize="none" autoComplete="off" spellCheck={false}
        placeholder={t('例如插件包名，或 https://…/plugin.tgz')} value={source} disabled={busy}
        onChange={event => setSource(event.target.value)} />
    </label>
    <details className="plugin-import-options" open={optionsOpen}
      onToggle={event => setOptionsOpen(event.currentTarget.open)}>
      <summary>{t('预期包名（可选）')}<ChevronDown size={16} aria-hidden="true" /></summary>
      <label className="plugin-import-expected">
        <span className="sr-only">{t('预期包名')}</span>
        <input type="text" maxLength={214} autoCapitalize="none" autoComplete="off" spellCheck={false}
          placeholder={t('预期包名')} value={expected} disabled={busy} onChange={event => setExpected(event.target.value)} />
      </label>
      <p className="plugin-hint">{t('通过链接导入时，可填写预期包名，以核对安装结果；如果链接中有多个插件包，可用它指定要安装的包。')}</p>
    </details>
    <button className="button button-primary plugin-import-submit" type="submit" disabled={!canImport}>{t('导入')}</button>
    <p className="plugin-hint">{t('导入后将在下次启动时生效')}</p>
  </form>
}

function PluginPackageCard({ group, locked, run, onRepair }: {
  group: PluginCatalog['plugins'][number]
  locked: boolean
  run: RunPluginRequest
  onRepair: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const detailId = useId()
  const preserved = group.preserved
  const relinkable = !group.installed && preserved?.exists === true
  const packageAction = group.enabled ? t('禁用插件包') : t('启用插件包')

  return <article className="plugin-file">
    <button className="plugin-file-head" type="button" aria-expanded={expanded} aria-controls={detailId} onClick={() => setExpanded(value => !value)}>
      <span className="plugin-summary-icon"><Package size={18} aria-hidden="true" /></span>
      <span className="plugin-summary-copy">
        <strong>{group.id}</strong>
        <small>{group.version === null ? t('未安装') : `v${group.version}`} · {t(group.enabled ? '已启用' : '已禁用')}</small>
      </span>
      <ChevronDown className="plugin-summary-chevron" size={18} aria-hidden="true" />
    </button>
    <div className="plugin-dual-status">
      <span className={`plugin-status-badge ${group.installed ? 'status-active' : ''}`}>{t(group.installed ? '当前环境：已链接' : '当前环境：未链接')}</span>
      <span className="plugin-status-badge">
        {preserved?.exists ? t('手机保留区：v{0}', preserved.version ?? '') : t('手机保留区：无副本')}
      </span>
      {!group.readable && <span className="plugin-status-badge status-error">{t('配置不可读')}</span>}
      {relinkable && <span className="plugin-status-badge status-relinkable">{t('待补充链接')}</span>}
    </div>
    <div className="plugin-package-action">
      {group.protected
        ? <span className="plugin-hint"><LockKeyhole size={14} aria-hidden="true" />{t('此核心组件受保护，随运行时更新')}</span>
        : <>
          <span className="plugin-hint">{t('修改在下次启动时生效')}</span>
          <button className="button button-secondary compact-button" type="button" aria-label={`${packageAction} · ${group.id}`}
            disabled={locked} onClick={() => { void run({ operation: 'enable', id: group.id, enabled: !group.enabled }) }}>
            {packageAction}
          </button>
        </>}
    </div>
    <div className="plugin-file-detail" id={detailId} hidden={!expanded}>
      {expanded && <>
        <p className="plugin-hint">{group.file}</p>
        {group.official && <p className="plugin-hint">{t('官方包随运行时更新，安全组件不可禁用')}</p>}
        <div className="plugin-file-actions">
          <div className="plugin-file-buttons">
            <button className="button button-secondary compact-button" type="button" disabled={locked || group.official}
              onClick={() => { void run({ operation: 'update', id: group.id }) }}><RefreshCw size={16} />{t('更新所属插件包')}</button>
            <button className="button button-secondary compact-button" type="button" disabled={locked || group.protected || group.rollback == null}
              onClick={() => { void run({ operation: 'rollback', id: group.id }) }}><Undo2 size={16} />{t('回滚到上一版本')}</button>
          </div>
        </div>
        {relinkable && <div className="plugin-relink-banner">
          <span>{t('检测到手机保留区已有此插件副本（v{0}），可直接接回当前运行环境。', preserved.version ?? '')}</span>
          <button className="button button-secondary compact-button" type="button" disabled={locked} onClick={onRepair}>{t('立即补充链接')}</button>
        </div>}
        {group.rollback && <p className="plugin-hint">{t('可回滚到上一版本 {0}。', group.rollback)}</p>}
        {!group.rollback && !group.official && !group.protected && <p className="plugin-hint">{t('没有可回滚的上一版本：每个插件只保留最近一次更新前的那一版。')}</p>}
        {group.protected && <p className="plugin-hint">{t('核心配置文件不可整体禁用，可管理下方非安全子插件。')}</p>}
        {!group.readable && <p className="plugin-hint" role="alert">{t('配置文件无法读取，仍可禁用或更新所属第三方插件包。')}</p>}
        {group.children.length > 0 && <>
          <ul className="plugin-children">
            {group.children.map(child => <li key={child.id}>
              <span>
                <strong>{child.id}</strong>
                <small>{child.name}</small>
                <small>{t(child.effectiveEnabled ? '已启用' : child.enabled ? '受所属文件或父插件禁用影响' : '已禁用')}</small>
              </span>
              {child.protected ? <span className="plugin-hint">{t('安全组件')}</span>
                : <button className="button button-secondary compact-button" type="button"
                  aria-label={t(child.enabled ? '禁用子插件 {0}' : '启用子插件 {0}', child.id)}
                  disabled={locked || !group.enabled}
                  onClick={() => { void run({ operation: 'child', id: group.id, childId: child.id, enabled: !child.enabled }) }}>
                  {t(child.enabled ? '禁用' : '启用')}
                </button>}
            </li>)}
          </ul>
          <p className="plugin-hint">{t('子插件随所属插件包更新，不单独替换文件。')}</p>
        </>}
      </>}
    </div>
  </article>
}

export function PluginSettings({ bridge, runtime, operationBusy = false, importing, onOpenImport, onCloseImport, onGoHome }: {
  bridge: RuntimeBridge
  runtime: RuntimeState
  operationBusy?: boolean
  importing: boolean
  onOpenImport: () => void
  onCloseImport: () => void
  onGoHome: () => void
}) {
  useLanguage()
  const [catalog, setCatalog] = useState<PluginCatalog | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ message: string; failed: boolean } | null>(null)
  const [filter, setFilter] = useState<PluginFilter>('all')
  const [hideOfficial, setHideOfficial] = useState(() => {
    try {
      return window.localStorage.getItem(HIDE_OFFICIAL_STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })
  const [query, setQuery] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [actionsOpen, setActionsOpen] = useState(false)
  const [disablePending, setDisablePending] = useState(false)
  const active = useRef(true)
  const pending = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const importButton = useRef<HTMLButtonElement>(null)
  const wasImporting = useRef(false)
  const filterButton = useRef<HTMLButtonElement>(null)

  const phaseLocked = ['running', 'stopping', 'preparing', 'downloading', 'verifying', 'extracting'].includes(runtime.phase)
  const runtimeLocked = phaseLocked || operationBusy
  const locked = busy || runtimeLocked

  const call = useCallback(async (request: PluginRequest): Promise<boolean> => {
    if (pending.current) return false
    pending.current = true
    setBusy(true)
    setNotice(null)
    try {
      // 导入输入在桥接前沿用同一校验器，失败时给出专用提示；原生与访客侧仍独立校验。
      if (request.operation === 'import') {
        try {
          validatePluginRequest(request)
        } catch {
          if (active.current) setNotice({ message: errorMessages.PLUGIN_SOURCE_INVALID, failed: true })
          return false
        }
      }
      const result = await bridge.managePlugins(request)
      if (!active.current) return false
      setCatalog(result)
      const message = successNotices[request.operation]
      if (message) setNotice({ message, failed: false })
      return true
    } catch (error) {
      if (active.current) {
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : ''
        // 仅显示错误码对应的受控文案，避免将来源链接、凭据或运行时日志带进界面。
        const message = Object.hasOwn(errorMessages, code) ? errorMessages[code] : GENERIC_PLUGIN_FAILURE
        setNotice({ message, failed: true })
      }
      return false
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }, [bridge])

  useEffect(() => {
    active.current = true
    void call({ operation: 'list' })
    return () => { active.current = false }
  }, [call])

  useEffect(() => {
    if (importing) heading.current?.focus()
    else if (wasImporting.current) {
      if (importButton.current?.disabled) heading.current?.focus()
      else importButton.current?.focus()
    }
    wasImporting.current = importing
  }, [importing])

  // 写操作既受外壳状态约束，也由桥接层复核。列表读取在运行中仍然可用。
  const run: RunPluginRequest = request => request.operation !== 'list' && locked ? Promise.resolve(false) : call(request)
  const unresolved = catalog?.plugins.filter(group => group.enabled && !group.installed && !group.official).length ?? 0
  const needle = query.trim().toLowerCase()
  const visibleGroups = catalog?.plugins.filter(group => {
    if (filter === 'enabled' && !group.enabled) return false
    if (filter === 'relinkable' && (group.installed || !group.preserved?.exists)) return false
    if (group.official && (hideOfficial || filter === 'thirdParty')) return false
    return needle === '' || group.id.toLowerCase().includes(needle) || group.file.toLowerCase().includes(needle)
      || group.children.some(child => child.id.toLowerCase().includes(needle) || child.name.toLowerCase().includes(needle))
  }) ?? []

  function changePage(navigate: () => void) {
    setNotice(null)
    setActionsOpen(false)
    setDisablePending(false)
    navigate()
  }

  function toggleOfficialVisibility() {
    const next = !hideOfficial
    setHideOfficial(next)
    try {
      // 只保存列表的显示偏好，存储受限时当前页面仍可正常切换。
      window.localStorage.setItem(HIDE_OFFICIAL_STORAGE_KEY, next ? '1' : '0')
    } catch {
      // 部分 WebView 环境不允许写入本地存储。
    }
  }

  const status = <>
    {busy && <p className="plugin-notice" role="status">{t('正在处理插件，请稍候。')}</p>}
    {notice && <p className="plugin-notice" role={notice.failed ? 'alert' : 'status'}>{t(notice.message)}</p>}
  </>
  const runtimeNotice = runtimeLocked && <div className="plugin-stop">
    <LockKeyhole size={18} aria-hidden="true" />
    <div className="plugin-stop-copy">
      {runtime.phase === 'running'
        ? <><strong>{t('请先停止运行环境')}</strong><p>{t('仍可搜索和查看插件包')}</p></>
        : <strong>{t('运行环境正在处理，完成后可修改插件')}</strong>}
    </div>
    {runtime.phase === 'running' && <button className="button button-secondary compact-button" type="button" onClick={onGoHome}>
      {t('前往首页停止')}<ChevronRight size={16} aria-hidden="true" />
    </button>}
  </div>

  if (importing) return <div className="screen plugin-screen plugin-import-screen">
    <div className="screen-heading plugin-heading">
      <button className="icon-button" type="button" disabled={busy} onClick={() => changePage(onCloseImport)} aria-label={t('返回插件管理')}>
        <ArrowLeft size={19} aria-hidden="true" />
      </button>
      <h1 tabIndex={-1} ref={heading}>{t('导入插件')}</h1>
    </div>
    {runtimeNotice}
    <PluginImportForm busy={busy} locked={locked} run={run} />
    {status}
  </div>

  return <div className="screen plugin-screen">
    <div className="screen-heading plugin-heading">
      <h1 tabIndex={-1} ref={heading}>{t('插件管理')}</h1>
      <div className="heading-actions">
        <button className="button button-primary compact-button" type="button" ref={importButton} disabled={locked}
          onClick={() => changePage(onOpenImport)}><Plus size={17} aria-hidden="true" />{t('导入插件')}</button>
        <button className="button button-secondary compact-button" type="button" onClick={toggleOfficialVisibility}>
          {hideOfficial ? <Eye size={17} aria-hidden="true" /> : <EyeOff size={17} aria-hidden="true" />}
          {hideOfficial ? t('显示官方包') : t('隐藏官方包')}
        </button>
        <button className="icon-button" type="button" aria-label={t('更多插件操作')} aria-expanded={actionsOpen} aria-controls="plugin-actions"
          onClick={() => setActionsOpen(value => !value)}><Ellipsis size={19} aria-hidden="true" /></button>
      </div>
    </div>
    {runtimeNotice}
    <div id="plugin-actions" className="plugin-toolbar-actions" hidden={!actionsOpen}>
      <button className="button button-secondary compact-button" type="button" disabled={busy}
        onClick={() => { setActionsOpen(false); void run({ operation: 'list' }) }}><RefreshCw size={16} aria-hidden="true" />{t('刷新')}</button>
      <button className="button button-danger-quiet compact-button" type="button" disabled={locked}
        onClick={() => { setActionsOpen(false); setDisablePending(true) }}>{t('禁用全部第三方插件')}</button>
    </div>
    {disablePending && <section className="plugin-disable-confirm" aria-labelledby="plugin-disable-confirm-title">
      <strong id="plugin-disable-confirm-title">{t('要禁用全部第三方插件吗？')}</strong>
      <p>{t('官方组件和安全组件会保留，第三方插件只会被停用，不会删除插件或数据。之后可以在列表中逐个重新启用。')}</p>
      <div className="plugin-disable-actions">
        <button className="button button-secondary compact-button" type="button" onClick={() => setDisablePending(false)}>{t('取消')}</button>
        <button className="button button-danger-quiet compact-button" type="button" disabled={locked}
          onClick={() => { setDisablePending(false); void run({ operation: 'disable' }) }}>{t('禁用')}</button>
      </div>
    </section>}
    <div className="plugin-filter-bar">
      <div className="search-control plugin-search" role="search" aria-label={t('搜索插件')}>
        <Search size={17} aria-hidden="true" />
        <input type="search" aria-label={t('搜索插件')} placeholder={t('搜索插件包名或子插件…')}
          maxLength={214} autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} />
        {query !== '' && <button className="search-control-clear" type="button" onClick={() => setQuery('')} aria-label={t('清空查找词')}>
          <X size={16} aria-hidden="true" />
        </button>}
        <button className={`icon-button plugin-filter-toggle ${filter !== 'all' ? 'is-filtered' : ''}`} type="button"
          ref={filterButton} aria-label={t('按分类筛选')} aria-expanded={filterOpen} aria-controls="plugin-categories"
          onClick={() => setFilterOpen(open => !open)}><ListFilter size={18} aria-hidden="true" /></button>
      </div>
      <div id="plugin-categories" className="plugin-tabs" role="group" aria-label={t('插件分类')} hidden={!filterOpen}>
        {pluginFilters.map(({ key, label }) => <button key={key} type="button" className="plugin-tab" aria-pressed={filter === key}
          onClick={() => { setFilter(key); setFilterOpen(false); filterButton.current?.focus() }}>{t(label)}</button>)}
      </div>
    </div>

    {status}
    {busy && catalog === null && (
      <div className="skeleton-stack plugin-skeletons" aria-hidden="true">
        <div className="skeleton-card"><span className="skeleton-avatar" /><span className="skeleton-lines"><span className="skeleton-line" /><span className="skeleton-line short" /></span></div>
        <div className="skeleton-card"><span className="skeleton-avatar" /><span className="skeleton-lines"><span className="skeleton-line" /><span className="skeleton-line short" /></span></div>
        <div className="skeleton-card"><span className="skeleton-avatar" /><span className="skeleton-lines"><span className="skeleton-line" /><span className="skeleton-line short" /></span></div>
      </div>
    )}
    {catalog && <RecoveryNotice recovery={catalog.recovery} unresolved={unresolved} locked={locked}
      onRepair={() => { void run({ operation: 'repair' }) }} onPrune={() => { void run({ operation: 'prune' }) }} />}
    {catalog?.plugins.length === 0 && (
      <div className="plugin-empty-card">
        <WhaleStickerCard sticker="rice" size={84} emote="rice" />
        <p className="plugin-empty">{t('暂无插件。安装运行环境后点击「刷新」。')}</p>
      </div>
    )}
    {catalog && catalog.plugins.length > 0 && visibleGroups.length === 0 && (
      <div className="plugin-empty-card">
        <WhaleStickerCard sticker="sleep" size={78} emote="sleep" />
        <p className="plugin-empty" role="status">{t('没有符合条件的插件')}</p>
      </div>
    )}
    {[true, false].map(official => {
      const groups = visibleGroups.filter(group => group.official === official)
      if (groups.length === 0) return null
      const label = t(official ? '官方插件' : '第三方插件')
      return <section key={String(official)} className="plugin-category" aria-label={label}>
        <h2>{label}</h2>
        {groups.map(group => <PluginPackageCard key={group.id} group={group} locked={locked} run={run}
          onRepair={() => { void run({ operation: 'repair' }) }} />)}
      </section>
    })}
  </div>
}
