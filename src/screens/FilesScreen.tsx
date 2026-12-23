import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, ArrowUpFromLine, Check, ChevronDown, Copy, ExternalLink, FileText, Folder, FolderInput, FolderPlus, Inbox, Link2, Loader2, MoreHorizontal, Pencil, Plus, RefreshCw, Share2, Trash2, X } from 'lucide-react'
import { formatByteCount } from '../downloadTelemetry'
import { t } from '../i18n'
import { runtimeBridge } from '../platform/native'
import { assertManagedPath } from '../platform/validation'
import type { MailboxDirectoryState, MailboxExportResult, MailboxImportResult, MailboxRoot, MailboxSessionFiles, MailboxState, ManagedDirectory, ManagedFileMutation, ManagedFileRoot, ManagedTextFile, StorageAccessState, StorageDirectoryState, StorageDirsState } from '../platform/types'
import { errorMessage } from '../ui/messages'
import { storageDirMessage } from '../ui/storageDir'
import { historyIndex } from '../viewHistory'
import { WhaleStickerCard } from '../components/WhaleMascot'
import { MailboxSessionFilter } from './MailboxSessionFilter'
import './FilesScreen.css'

export type FilesRoot = { kind: 'mailbox'; root: MailboxRoot } | { kind: 'storage'; guestPath: string; path: string }
type Entry = ManagedDirectory['entries'][number]
type BatchAction = Extract<ManagedFileMutation, 'move' | 'copy' | 'delete'>
type BatchFailure = { entry: Entry; reason: string; retryable: boolean }
type FileBatch = {
  action: BatchAction
  destination: string
  total: number
  succeeded: number
  failures: BatchFailure[]
  running: boolean
  verificationFailed?: boolean
}
type Place = 'workspace' | 'mailbox' | 'shared' | 'dsh' | 'usr' | 'etc' | 'sdcard'
type Sheet = { kind: 'locations' | 'create' | 'import' }
  | { kind: 'edit'; entry: Entry; path: string; root: ManagedFileRoot }
  | { kind: 'replace'; entry: Entry }
  | { kind: 'actions'; entry: Entry }
  | { kind: 'delete'; entries: Entry[]; retry?: boolean }
  | { kind: 'input'; action: 'file' | 'folder' | 'rename' | 'move' | 'copy'; entries: Entry[] }

interface FilesScreenProps {
  archiveTransfer: 'import' | 'export' | null
  busy: string | null
  failedDirectoryPath?: string
  mailbox: MailboxState | null
  mailboxReadFailed: boolean
  mailboxDirectory: MailboxDirectoryState | null
  mailboxDirectoryReadFailed: boolean
  storageAccess: StorageAccessState | null
  storageDirs: StorageDirsState | null
  storageDirsReadFailed: boolean
  storageDirectory: StorageDirectoryState | null
  storageDirectoryReadFailed: boolean
  filesRoot: FilesRoot
  lastMailboxImport: MailboxImportResult | null
  lastMailboxExport: MailboxExportResult | null
  onAddStorageDirectory: () => void
  onRemoveStorageDirectory: (path: string) => void
  onImportMailbox: (archiveName?: string, fromInbox?: boolean) => void
  onExportMailbox: () => void
  onOpenAllFilesAccess: () => void
  onRefreshMailbox: () => void
  onSelectFilesRoot: (root: FilesRoot) => void
  onOpenFilesDirectory: (path?: string) => void
  onExternalFileAction: (action: 'share' | 'open', path: string) => void
  onBack: () => void
}

const systemRoots = { dsh: '/opt/dsh', usr: '/usr', etc: '/etc' } as const
const joinPath = (parent: string | undefined, name: string) => parent ? parent + '/' + name : name
const parentPath = (path: string | undefined) => path?.split('/').slice(0, -1).join('/') || undefined

// 清单中的名称只能是当前目录的直接子项，不能当作相对路径再次展开。
function validChild(parent: string | undefined, name: string) {
  if (name.includes('/') || name.startsWith('.dsh-file-tmp-')) return false
  try {
    assertManagedPath(joinPath(parent, name))
    return true
  } catch {
    return false
  }
}

function insideSelection(path: string | undefined, items: Entry[], destination: string) {
  return items.some(item => {
    const source = joinPath(path, item.name)
    return destination === source || destination.startsWith(source + '/')
  })
}

function batchFailure(entry: Entry, error: unknown): BatchFailure {
  // 只把已知错误码映射为本地文案，不保留桥接异常及其中可能包含的宿主路径。
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  switch (code) {
    case 'FILES_TARGET_EXISTS': return { entry, reason: t('目标位置已有同名项目'), retryable: true }
    case 'FILES_NO_SPACE': return { entry, reason: t('存储空间不足'), retryable: true }
    case 'FILES_TARGET_INVALID': return { entry, reason: t('文件路径无效'), retryable: false }
    case 'FILES_CONFLICT':
    case 'FILES_ENTRY_UNAVAILABLE': return { entry, reason: t('文件或目录已变化，请重新选择。'), retryable: false }
    default: return { entry, reason: t('操作失败，请稍后重试'), retryable: true }
  }
}

async function retrySources(root: ManagedFileRoot, path: string | undefined, items: Entry[], batch: FileBatch, current: () => boolean) {
  if (batch.action !== 'delete') {
    const target = batch.destination || undefined
    const folder = await runtimeBridge.listManagedFiles(root, target)
    if (!current() || folder.path !== target) return null
  }
  // 刷新会回到第一页。只为本次失败项核对源清单，不能把暂未加载的项目当成已删除。
  const pending = new Set(items.map(item => item.name))
  const found = new Map<string, Entry>()
  let cursor: string | undefined
  while (pending.size) {
    const page = await runtimeBridge.listManagedFiles(root, path, cursor)
    if (!current() || page.path !== path) return null
    for (const entry of page.entries) {
      if (pending.delete(entry.name)) found.set(entry.name, entry)
    }
    if (!pending.size) break
    // 原生按游标严格递增分页，截断却缺游标、重复页或逆序页都不能证明剩余项目已不存在。
    if (!page.nextCursor) return page.truncated ? null : found
    if (cursor && page.nextCursor <= cursor) return null
    cursor = page.nextCursor
  }
  return found
}

function FileDialog({ title, centered, busy, children, onClose }: { title: string; centered?: boolean; busy?: boolean; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (element && typeof element.showModal === 'function') element.showModal()
    else element?.setAttribute('open', '')
    return () => { if (element?.open && typeof element.close === 'function') element.close() }
  }, [])
  return (
    // 原生 modal <dialog> 通过 onClick 判定点击遮罩外侧关闭，同时已配 Escape 与关闭按钮。
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={dialog}
      aria-label={title}
      aria-busy={busy}
      className={'fm-dialog' + (centered ? ' fm-dialog--center' : '')}
      onCancel={event => { event.preventDefault(); onClose() }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        if (!event.repeat) onClose()
      }}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose()
      }}
    >
      <div className="fm-dialog-head"><h2>{title}</h2><button type="button" aria-label={t('关闭')} onClick={onClose} disabled={busy}><X size={20} /></button></div>
      {children}
    </dialog>
  )
}

function BatchDialog({ batch, rootPath, canRetry, onRetry, onClose }: {
  batch: FileBatch; rootPath: string; canRetry: boolean; onRetry: () => void; onClose: () => void
}) {
  const { action, destination, total, succeeded, failures, running } = batch
  const processed = succeeded + failures.length
  const title = action === 'delete' ? t('删除') : action === 'move' ? t('移动') : t('复制')
  const summary = t('已处理 {0}/{1} 项，成功 {2} 项，失败 {3} 项', processed, total, succeeded, failures.length)
  return <FileDialog title={title} centered busy={running} onClose={() => { if (!running) onClose() }}>
    {action !== 'delete' && <p className="fm-note">{t('落到 {0}', destination ? joinPath(rootPath, destination) : rootPath)}</p>}
    <p className="fm-note" role="status">{running && <Loader2 size={16} className="spin" aria-hidden="true" />}{summary}</p>
    {running && <div className="progress-track" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={total} aria-valuenow={processed} aria-valuetext={summary}>
      {processed > 0 && <span style={{ width: `${processed / total * 100}%` }} />}
    </div>}
    {batch.verificationFailed && <p role="alert" className="fm-note fm-error">{t('无法读取目录，请重试')}</p>}
    {!running && failures.length > 0 && <ul className="fm-delete-list fm-batch-failures" aria-label={t('失败')}>
      {failures.map(({ entry, reason }) => <li key={entry.name}><bdi>{entry.name}</bdi><small className="fm-error">{reason}</small></li>)}
    </ul>}
    {!running && <div className="fm-confirm">
      <button type="button" className="button button-secondary" onClick={onClose}>{t('完成')}</button>
      {failures.some(item => item.retryable) && <button type="button" className="button button-primary" disabled={!canRetry} onClick={onRetry}>
        <RefreshCw size={16} aria-hidden="true" />{t('仅重试失败项')}
      </button>}
    </div>}
  </FileDialog>
}

function TextFileEditor({ entry, root, path, onClose, onSaved }: {
  entry: Entry; root: ManagedFileRoot; path: string; onClose: () => void; onSaved: () => void
}) {
  const [file, setFile] = useState<ManagedTextFile | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const writing = useRef(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const session = useRef(0)
  const dirty = file !== null && draft !== file.text

  useEffect(() => {
    // 只接受本次打开的结果，避免上一次迟到的读取覆盖正在编辑的草稿。
    const request = ++session.current
    void runtimeBridge.readManagedTextFile(root, path).then(result => {
      if (session.current !== request) return
      setFile(result)
      setDraft(result.text)
    }).catch(reason => {
      if (session.current === request) setError(errorMessage(reason))
    })
    return () => { session.current += 1 }
  }, [path, root])

  const requestClose = useCallback(() => {
    if (writing.current) return
    if (dirty) setConfirming(open => !open)
    else onClose()
  }, [dirty, onClose])

  useLayoutEffect(() => {
    if (!dirty) return
    const origin = historyIndex(window.history.state)
    // popstate 到达时历史位置已改变。先拦下离开的事件，恢复原记录后再交给外壳同步，
    // 不压入弹窗记录，不覆盖或截断前进记录，也不把文件内容写进历史。
    const handleTraversal = (event: PopStateEvent) => {
      const state: unknown = event.state
      const target = historyIndex(state)
      const delta = origin !== null && target !== null ? origin - target : 0
      if (window.location.hash === '#files' && delta === 0) return
      event.stopImmediatePropagation()
      // go(0) 会刷新页面。旧记录只在目标明确来自文件页时按前进处理，默认按 Android 返回处理。
      if (delta !== 0 && Math.abs(delta) < window.history.length) window.history.go(delta)
      else if (state && typeof state === 'object' && 'dshPrevView' in state && state.dshPrevView === 'files') window.history.back()
      else window.history.forward()
      requestClose()
    }
    window.addEventListener('popstate', handleTraversal, true)
    return () => window.removeEventListener('popstate', handleTraversal, true)
  }, [dirty, requestClose])

  useLayoutEffect(() => {
    if (!confirming && !writing.current) editor.current?.focus()
  }, [confirming])

  async function save() {
    if (writing.current || !file || !dirty) return
    // 同一轮事件里按钮还来不及禁用，先同步锁住写入和所有关闭入口。
    writing.current = true
    const request = session.current
    setSaving(true)
    setConfirming(false)
    setError(null)
    try {
      // 两个保存入口都使用原始版本，由原生侧核对版本和 UTF-8 字节上限。
      await runtimeBridge.writeManagedTextFile(root, path, draft, file.revision)
    } catch (reason) {
      if (session.current !== request) return
      writing.current = false
      setSaving(false)
      setError(errorMessage(reason))
      return
    }
    if (session.current === request) onSaved()
  }

  const title = confirming ? t('要保存对“{0}”的修改吗？', entry.name) : t('编辑 {0}', entry.name)
  return <FileDialog title={title} centered={confirming} busy={saving} onClose={requestClose}>
    <form onSubmit={event => { event.preventDefault(); void save() }}>
      {!file && !error && <p role="status">{t('正在读取文件…')}</p>}
      {error && !confirming && <p className="fm-error" role="alert">{error}</p>}
      {file && <label className="fm-name" hidden={confirming}>{t('文件内容')}
        <textarea ref={editor} value={draft} onChange={event => setDraft(event.target.value)} maxLength={1024 * 1024} readOnly={saving} spellCheck={false} />
      </label>}
      <div className={confirming ? 'fm-confirm fm-editor-confirm' : 'fm-confirm'}>
        {confirming
          ? <button type="button" className="button button-secondary" key="continue" autoFocus onClick={requestClose}>{t('继续编辑')}</button>
          : <button type="button" className="button button-secondary" onClick={requestClose} disabled={saving}>{t('取消')}</button>}
        <button type="submit" className="button button-primary" disabled={!dirty || saving}>{saving ? t('保存中…') : t('保存')}</button>
        {confirming && <button type="button" className="button button-danger-quiet" onClick={() => { if (!writing.current) onClose() }}>{t('放弃修改')}</button>}
      </div>
    </form>
  </FileDialog>
}

function SheetAction({ icon, label, detail, danger, disabled, onClick }: {
  icon: ReactNode; label: string; detail?: string; danger?: boolean; disabled?: boolean; onClick: () => void
}) {
  return (
    <button type="button" className={'fm-sheet-action' + (danger ? ' fm-danger' : '')} disabled={disabled} onClick={onClick}>
      <span className="fm-tile">{icon}</span><span><strong>{label}</strong>{detail && <small>{detail}</small>}</span>
    </button>
  )
}

export function FilesScreen(props: FilesScreenProps) {
  const [place, setPlace] = useState<Place>('workspace')
  const [sharedList, setSharedList] = useState(false)
  const [localPath, setLocalPath] = useState<string>()
  const [localDirectory, setLocalDirectory] = useState<ManagedDirectory | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const [operationError, setOperationError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string> | null>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [batch, setBatch] = useState<FileBatch | null>(null)
  const batchRun = useRef<symbol | null>(null)
  const [input, setInput] = useState('')
  const [destination, setDestination] = useState<ManagedDirectory | null>(null)
  const [destinationCursor, setDestinationCursor] = useState<string>()
  const [destinationError, setDestinationError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [revision, setRevision] = useState(0)
  const [moreWorking, setMoreWorking] = useState(false)
  const [sessionFilter, setSessionFilter] = useState<MailboxSessionFiles | null>(null)
  const listingRequest = useRef(0)
  const { archiveTransfer, filesRoot, mailbox, mailboxDirectory, storageDirectory, storageDirs } = props

  const mailboxRoot = filesRoot.kind === 'mailbox' ? filesRoot.root : 'inbox'
  const sharedEntry = filesRoot.kind === 'storage'
    ? storageDirs?.entries.find(entry => entry.guestPath === filesRoot.guestPath && entry.path === filesRoot.path)
    : undefined
  const systemPlace = place === 'dsh' || place === 'usr' || place === 'etc' ? place : null
  const isLocal = place !== 'mailbox' && place !== 'shared'
  const externalSupported = place === 'mailbox' ? (mailbox?.supported ?? props.storageAccess?.allFilesSupported) : storageDirs?.supported ?? props.storageAccess?.allFilesSupported
  const externalGranted = place === 'mailbox' ? (mailbox?.granted ?? props.storageAccess?.allFilesGranted) : storageDirs?.granted ?? props.storageAccess?.allFilesGranted
  const needsPermission = (place === 'mailbox' || place === 'shared' || place === 'sdcard') && externalSupported === true && !externalGranted
  const guestPath = place === 'shared' ? sharedEntry?.guestPath ?? '' : ''
  const managedRoot: ManagedFileRoot = place === 'mailbox' ? { place: mailboxRoot }
    : place === 'shared' ? { place: 'shared', guestPath }
      : { place }
  const rootPath = systemPlace ? systemRoots[systemPlace] : place === 'mailbox' ? '/mnt/' + mailboxRoot
    : place === 'shared' ? guestPath || '/mnt/user' : place === 'sdcard' ? '/sdcard' : '/root'
  const readFailed = place === 'mailbox' ? props.mailboxDirectoryReadFailed : props.storageDirectoryReadFailed
  const externalDirectory = place === 'mailbox'
    ? (mailboxDirectory?.root === mailboxRoot ? mailboxDirectory : null)
    : (storageDirectory?.guestPath === guestPath ? storageDirectory : null)
  const path = isLocal ? localPath : readFailed ? props.failedDirectoryPath : externalDirectory?.path
  const displayPath = joinPath(rootPath, path ?? '').replace(/\/$/u, '')
  const filteringMailbox = place === 'mailbox' && sessionFilter !== null
  const filteredMailboxSource = filteringMailbox && !readFailed && !needsPermission ? externalDirectory : null
  const directory: ManagedDirectory | null = isLocal || filteringMailbox
    ? (localDirectory && localDirectory.path === path ? localDirectory : null)
    : externalDirectory
  const entries = (directory?.entries ?? []).filter(entry => {
    if (!filteringMailbox) return true
    const relative = joinPath(path, entry.name)
    return sessionFilter.references.some(reference => reference.root === mailboxRoot &&
      (entry.kind === 'directory' ? reference.path.startsWith(relative + '/') : reference.path === relative))
  })
  const selectedEntries = selected ? [...new Map(entries.filter(entry => selected.has(entry.name)).map(entry => [entry.name, entry])).values()] : []
  const workingNow = working || moreWorking || props.busy !== null || Boolean(batch?.running)
  const archiveDisabled = workingNow || archiveTransfer !== null
  const problem = readFailed && !isLocal ? t('无法读取目录，请重试') : isLocal || filteringMailbox ? localError : null
  const permissionReadFailed = (place === 'mailbox' && props.mailboxReadFailed) || ((place === 'shared' || place === 'sdcard') && props.storageDirsReadFailed)
  const canAddDirectory = !workingNow && !permissionReadFailed && storageDirs !== null &&
    storageDirs.supported && storageDirs.granted && storageDirs.count < storageDirs.maxDirectories
  const rootAvailable = !needsPermission && !permissionReadFailed && !sharedList &&
    (place === 'shared' ? sharedEntry?.available === true && storageDirs?.granted === true
      : place === 'mailbox' ? filesRoot.kind === 'mailbox' && mailbox?.available === true
        : place !== 'sdcard' || externalGranted === true)
  const canAct = directory !== null && !problem && !workingNow && rootAvailable
  const destinationRequest = useRef(0)
  const managedPlace = managedRoot.place
  const sharedPath = place === 'shared' ? sharedEntry?.path : undefined
  useLayoutEffect(() => {
    // 同一访客挂载号也可能改指另一目录。换根、换目录、授权失效或离页时作废旧批次，
    // 已发出的单次调用无法撤回，但不得再发下一项、刷新新目录或复用旧确认。
    setBatch(null)
    setSelected(null)
    setSheet(current => current?.kind === 'delete' || current?.kind === 'input' || current?.kind === 'actions' ? null : current)
    return () => { batchRun.current = null }
  }, [managedPlace, guestPath, sharedPath, path, rootAvailable, sessionFilter])

  useEffect(() => {
    const request = ++listingRequest.current
    setMoreWorking(false)
    if (!isLocal && !filteredMailboxSource) return
    if (place === 'sdcard' && !externalGranted) return
    const root: ManagedFileRoot = managedPlace === 'shared' ? { place: managedPlace, guestPath } : { place: managedPlace }
    setLocalDirectory(null)
    setLocalError(null)
    void runtimeBridge.listManagedFiles(root, path).then(result => {
      if (listingRequest.current === request) setLocalDirectory(result)
    }).catch(error => {
      if (listingRequest.current === request) setLocalError(errorMessage(error))
    })
    return () => { listingRequest.current += 1 }
  }, [externalGranted, filteredMailboxSource, guestPath, isLocal, managedPlace, path, place, revision, sessionFilter])

  async function loadMore() {
    const cursor = localDirectory?.nextCursor
    if (!cursor || moreWorking) return
    const request = listingRequest.current
    setMoreWorking(true)
    setOperationError(null)
    try {
      const next = await runtimeBridge.listManagedFiles(managedRoot, path, cursor)
      if (listingRequest.current === request) {
        setLocalDirectory(current => {
          const known = new Set(current?.entries.map(entry => entry.name))
          return { ...next, entries: [...(current?.entries ?? []), ...next.entries.filter(entry => !known.has(entry.name))] }
        })
      }
    } catch (error) {
      if (listingRequest.current === request) setOperationError(errorMessage(error))
    } finally {
      if (listingRequest.current === request) setMoreWorking(false)
    }
  }

  const destinationPicker = sheet?.kind === 'input' && (sheet.action === 'move' || sheet.action === 'copy')
  const destinationReady = destination !== null && destination.path === (input || undefined) && !destinationError
  const canTransfer = destinationPicker && canAct && destinationReady && input !== (path ?? '') && !insideSelection(path, sheet.entries, input)
  useEffect(() => {
    const request = ++destinationRequest.current
    setDestination(null)
    if (!destinationPicker) return
    const root: ManagedFileRoot = managedPlace === 'shared' ? { place: managedPlace, guestPath } : { place: managedPlace }
    setDestinationCursor(undefined)
    setDestinationError(null)
    void runtimeBridge.listManagedFiles(root, input || undefined).then(result => {
      if (destinationRequest.current !== request) return
      if (result.path !== (input || undefined)) return setDestinationError(t('无法读取目录，请重试'))
      setDestination(result)
      setDestinationCursor(result.nextCursor)
    }).catch(() => {
      if (destinationRequest.current === request) setDestinationError(t('无法读取目录，请重试'))
    })
    return () => { destinationRequest.current += 1 }
  }, [destinationPicker, guestPath, input, managedPlace])

  async function loadMoreDestinations() {
    if (!destinationCursor || !destination || destination.path !== (input || undefined)) return
    setDestinationError(null)
    const cursor = destinationCursor
    const request = destinationRequest.current
    setDestinationCursor(undefined)
    try {
      const result = await runtimeBridge.listManagedFiles(managedRoot, input || undefined, cursor)
      if (destinationRequest.current !== request) return
      if (result.path !== destination.path) return setDestinationError(t('无法读取目录，请重试'))
      setDestinationError(null)
      const known = new Set(destination.entries.map(entry => entry.name))
      setDestination({ ...result, entries: [...destination.entries, ...result.entries.filter(entry => !known.has(entry.name))] })
      setDestinationCursor(result.nextCursor)
    } catch {
      if (destinationRequest.current !== request) return
      setDestinationError(t('无法读取目录，请重试'))
      setDestinationCursor(cursor)
    }
  }

  function changePlace(next: Place) {
    setSessionFilter(null)
    setPlace(next)
    setSharedList(false)
    setLocalPath(undefined)
    setLocalDirectory(null)
    setLocalError(null)
    setOperationError(null)
    setSelected(null)
    setSheet(null)
    if (next === 'mailbox') props.onSelectFilesRoot({ kind: 'mailbox', root: mailboxRoot })
    if (next === 'shared' && filesRoot.kind !== 'storage') {
      const first = storageDirs?.entries.find(entry => entry.available)
      if (first) props.onSelectFilesRoot({ kind: 'storage', guestPath: first.guestPath, path: first.path })
    }
  }

  function openDirectory(next?: string) {
    setSelected(null)
    setOperationError(null)
    if (isLocal) {
      setLocalDirectory(null)
      setLocalError(null)
      if (next === localPath) setRevision(value => value + 1)
      else setLocalPath(next)
    } else props.onOpenFilesDirectory(next)
  }

  function refresh() {
    if (isLocal || filteringMailbox) setRevision(value => value + 1)
    else props.onOpenFilesDirectory(path)
  }

  async function perform(action: () => Promise<void>, changesFiles = false) {
    if (workingNow) return
    setWorking(true)
    setOperationError(null)
    try {
      await action()
      setSelected(null)
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== 'FILES_CANCELLED') {
        setOperationError(errorMessage(error))
      }
    } finally {
      if (changesFiles) {
        refresh()
        setSelected(null)
      }
      setWorking(false)
    }
  }

  async function runBatch(action: BatchAction, items: Entry[], target: string, previous?: FileBatch) {
    if (!canAct || batchRun.current || !items.length) return
    if (action !== 'delete' && (target === (path ?? '') || insideSelection(path, items, target))) return
    const run = Symbol()
    batchRun.current = run
    const current = () => batchRun.current === run
    let progress: FileBatch = {
      action, destination: target, total: previous?.total ?? items.length, running: true,
      succeeded: previous?.succeeded ?? 0, failures: previous?.failures.filter(item => !item.retryable) ?? [],
    }
    setBatch(progress)
    setOperationError(null)
    setSelected(null)
    let attempted = false
    try {
      // 重新确认删除后再读清单。桥不提供文件身份令牌，只能核对目录、名称、类型和大小。
      let sources = new Map(entries.map(entry => [entry.name, entry]))
      if (previous) {
        const verified = await retrySources(managedRoot, path, items, previous, current).catch(() => null)
        if (!current()) return
        if (!verified) {
          progress = { ...previous, verificationFailed: true }
          return
        }
        sources = verified
      }
      for (const entry of items) {
        const source = sources.get(entry.name)
        let failure: BatchFailure | undefined
        if (!validChild(path, entry.name) || (action !== 'delete' && !validChild(target, entry.name))) {
          failure = { entry, reason: t('文件路径无效'), retryable: false }
        } else if (!source || source.kind !== entry.kind || source.bytes !== entry.bytes) {
          failure = { entry, reason: t('文件或目录已变化，请重新选择。'), retryable: false }
        } else {
          const to = action === 'delete' ? undefined : joinPath(target, entry.name)
          try {
            attempted = true
            await runtimeBridge.mutateManagedFiles(managedRoot, action, joinPath(path, entry.name), to)
          } catch (error) {
            failure = batchFailure(entry, error)
          }
          if (!current()) return
        }
        // 每项只结算一次；单项失败不影响同批后续请求，不推算文件内部进度。
        progress = failure ? { ...progress, failures: [...progress.failures, failure] }
          : { ...progress, succeeded: progress.succeeded + 1 }
        setBatch(progress)
      }
    } finally {
      if (current()) {
        batchRun.current = null
        setBatch({ ...progress, running: false })
        if (attempted) refresh()
      }
    }
  }

  function retryBatch() {
    if (!batch || !canAct || batchRun.current) return
    const items = batch.failures.filter(item => item.retryable).map(item => item.entry)
    if (batch.action === 'delete') setSheet({ kind: 'delete', entries: items, retry: true })
    else void runBatch(batch.action, items, batch.destination, batch)
  }

  function mutate(action: ManagedFileMutation, items: Entry[], value = '') {
    if (!canAct || batchRun.current) return
    if (action === 'file' || action === 'folder') {
      void perform(() => runtimeBridge.mutateManagedFiles(managedRoot, action, joinPath(path, value)), true)
    } else if (items.length > 1) {
      void runBatch(action, items, value)
    } else if (items.length === 1) {
      const from = joinPath(path, items[0].name)
      const target = action === 'delete' ? undefined : joinPath(value, items[0].name)
      void perform(() => runtimeBridge.mutateManagedFiles(managedRoot, action, from, target), true)
    }
  }

  function external(action: 'share' | 'open', entry: Entry) {
    setSheet(null)
    if (entry.kind === 'directory' && action === 'open') openDirectory(joinPath(path, entry.name))
    else if (entry.kind === 'symlink') setSheet({ kind: 'actions', entry })
    else if (entry.kind === 'file' && (place === 'mailbox' || place === 'shared')) props.onExternalFileAction(action, joinPath(path, entry.name))
    else void perform(() => runtimeBridge.managedFileAction(managedRoot, action, joinPath(path, entry.name)))
  }

  function askInput(action: 'file' | 'folder' | 'rename' | 'move' | 'copy', items: Entry[] = []) {
    setInput(action === 'rename' ? items[0].name : action === 'move' || action === 'copy' ? parentPath(path) ?? '' : '')
    setSheet({ kind: 'input', action, entries: items })
  }

  function submitInput(event: FormEvent) {
    event.preventDefault()
    if (sheet?.kind !== 'input') return
    const { action, entries: items } = sheet
    if (action === 'move' || action === 'copy') {
      if (!canTransfer) return
      setSheet(null)
      mutate(action, items, input)
      return
    }
    const name = input
    if (!name || name === '.' || name === '..' || /[/\\]/u.test(name) || [...name].some(char => char.charCodeAt(0) < 32)) return
    setSheet(null)
    if (action === 'rename') {
      if (name !== items[0].name) {
        void perform(() => runtimeBridge.mutateManagedFiles(managedRoot, 'move', joinPath(path, items[0].name), joinPath(path, name)), true)
      }
    } else mutate(action, items, name)
  }

  function toggleSelection(name: string) {
    setSelected(current => {
      const next = new Set(current)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  function back() {
    if (selected !== null) setSelected(null)
    else if (sharedList) setSharedList(false)
    else if (path) openDirectory(parentPath(path))
    else if (systemPlace || place === 'sdcard') changePlace(systemPlace ? 'workspace' : 'shared')
    else props.onBack()
  }

  const actions = sheet?.kind === 'actions' ? sheet.entry : null
  const closeSheet = useCallback(() => setSheet(null), [])
  const tars = mailbox?.inboxTars ?? []
  const total = formatByteCount(entries.reduce((sum, entry) => sum + entry.bytes, 0))
  const locationNote = systemPlace ? t('运行时代码的修改会在下次更新时被覆盖。')
    : place === 'mailbox' ? t('收件箱与发件箱都在手机「Documents/DSH」下，用文件管理器也能直接放文件。')
      : t('点一行打开，点右侧菜单查看全部动作。')

  return (
    <main className="settings-screen files-screen fm-screen">
      <header className="fm-header">
        <button type="button" className="fm-link" aria-label={t(selected ? '取消选择' : '返回')} onClick={back}>{selected ? t('取消') : <ArrowLeft size={21} />}</button>
        <h1>{selected ? t('已选 {0} 项', selectedEntries.length) : sharedList ? t('共享目录') : systemPlace ? rootPath : t('文件管理')}</h1>
        {selected ? <button type="button" className="fm-link" onClick={() => setSelected(new Set(selectedEntries.length === entries.length ? [] : entries.map(entry => entry.name)))}>{t(selectedEntries.length === entries.length ? '取消全选' : '全选')}</button>
          : sharedList ? <button type="button" className="fm-link" onClick={props.onAddStorageDirectory} disabled={!canAddDirectory}>{t('添加')}</button>
            : directory && <button type="button" className="fm-link" onClick={() => setSelected(new Set())}>{t('选择')}</button>}
      </header>

      {!sharedList && !systemPlace && place !== 'sdcard' && (
        <nav className="fm-segments" aria-label={t('文件位置')}>
          {([['workspace', '工作区'], ['mailbox', '投递区'], ['shared', '共享目录']] as const).map(([kind, label]) => (
            <button key={kind} type="button" aria-pressed={place === kind} onClick={() => { if (kind !== place) changePlace(kind) }}>{t(label)}</button>
          ))}
        </nav>
      )}

      {archiveTransfer !== null && <p className="fm-note" role="status">
        <Loader2 size={16} className="spin" aria-hidden="true" />
        {archiveTransfer === 'import' ? t('导入中…') : t('正在导出…')}
      </p>}

      {sharedList ? (
        <section aria-label={t('共享目录')}>
          {permissionReadFailed && <div className="fm-note fm-error" role="alert">
            <span>{t('文件与目录状态读取失败，请重试')}</span>
            <button type="button" className="fm-link" onClick={props.onRefreshMailbox}><RefreshCw size={15} />{t('重新读取')}</button>
          </div>}
          {needsPermission && <div className="fm-note" role="status">
            <p>{t('需要授予「所有文件访问」')}</p><button className="fm-link" type="button" onClick={props.onOpenAllFilesAccess}>{t('去系统设置授权')}</button>
          </div>}
          {externalSupported === false && <p className="fm-note">{t('Android 11 以下不支持共享存储，请改用终端上传')}</p>}
          {storageDirs !== null && !permissionReadFailed && <>
          <p className="fm-note">{t('最多 {0} 个目录。移除后，其他目录的挂载编号保持原样。', storageDirs.maxDirectories)}</p>
          <p className="fm-list-summary"><span>{t('{0} 个目录', storageDirs.count)}</span><span>{storageDirs.count}/{storageDirs.maxDirectories}</span></p>
          </>}
          <ul className="fm-rows">
            {storageDirs?.entries.map(entry => (
              <li key={entry.path} className={entry.available ? "fm-row" : "fm-row fm-row--unavailable"}>
                <button type="button" className="fm-row-main" disabled={!entry.available} onClick={() => {
                  setSharedList(false)
                  props.onSelectFilesRoot({ kind: 'storage', guestPath: entry.guestPath, path: entry.path })
                }}>
                  <span className="fm-tile fm-tile--folder"><Folder size={18} /></span>
                  <span>
                    <strong>{entry.displayName}</strong><small>{entry.guestPath}</small>
                    {!entry.available && <small>{t('不可用')} · {entry.reasonCode === undefined
                      ? t('这一条当前不可用，但原生侧没有返回原因码；请移除后重新添加。')
                      : storageDirMessage(entry.reasonCode, undefined)}</small>}
                  </span>
                </button>
                <button type="button" className="fm-dot" aria-label={t('移除共享目录 {0}', entry.displayName)} disabled={workingNow} onClick={() => props.onRemoveStorageDirectory(entry.path)}><X size={18} /></button>
              </li>
            ))}
          </ul>
          <button type="button" className="fm-add-directory" onClick={props.onAddStorageDirectory} disabled={!canAddDirectory}>{t('添加目录')}</button>
          {externalSupported !== false && <p className="fm-note">{t('从内部共享存储选择要挂载的目录。')}</p>}
        </section>
      ) : (
        <>
          <div className="fm-path-bar">
            <nav className="fm-crumbs" aria-label={t('当前路径')}>
              <button type="button" onClick={() => openDirectory()}>{rootPath}</button>
              {path?.split('/').map((segment, index, parts) => (
                <button type="button" key={index} onClick={() => openDirectory(parts.slice(0, index + 1).join('/'))}>{segment}</button>
              ))}
            </nav>
            {place === 'mailbox' && <div className="fm-mini-segments">
              {(['inbox', 'outbox'] as const).map(root => (
                <button type="button" key={root} aria-pressed={root === mailboxRoot} onClick={() => {
                  if (mailboxRoot === root) return
                  setSelected(null)
                  setLocalDirectory(null)
                  props.onSelectFilesRoot({ kind: 'mailbox', root })
                }}>{t(root === 'inbox' ? '收件箱' : '发件箱')}</button>
              ))}
            </div>}
            {(place === 'workspace' || place === 'sdcard' || systemPlace) &&
              <button type="button" className="button button-secondary fm-location-button" aria-haspopup="dialog" onClick={() => setSheet({ kind: 'locations' })}>
                {t('文件位置')} <ChevronDown size={15} aria-hidden="true" />
              </button>}
            {place === 'shared' && <button type="button" className="button button-secondary fm-location-button" onClick={() => setSharedList(true)}>
              {sharedEntry ? t('目录 {0}', guestPath.slice(guestPath.lastIndexOf('/') + 1)) : t('目录列表')} <ChevronDown size={15} aria-hidden="true" />
            </button>}
          </div>
          {place === 'mailbox' && mailbox?.available && !needsPermission && (
            <MailboxSessionFilter onChange={filter => {
              setSelected(null)
              setLocalDirectory(null)
              setSessionFilter(filter)
            }} />
          )}
          {needsPermission && <div className="fm-note" role="status">
            <p>{t('需要授予「所有文件访问」')}</p><button className="fm-link" type="button" onClick={props.onOpenAllFilesAccess}>{t('去系统设置授权')}</button>
          </div>}
          {externalSupported === false && (place === 'shared' || place === 'mailbox' || place === 'sdcard') && <p className="fm-note">{t('此系统不支持「所有文件访问」，可通过控制台上传。')}</p>}
          {place === 'mailbox' && mailbox?.availability === 'unwritable' && <p className="fm-note">{t('系统无法访问投递目录，请检查手机存储后重试。')}</p>}
          {(permissionReadFailed || problem || operationError || (sharedEntry && !sharedEntry.available)) && (
            <div className="fm-note fm-error" role="alert">
              <span>{operationError ?? problem ?? (permissionReadFailed ? t('文件与目录状态读取失败，请重试') : storageDirMessage(sharedEntry?.reasonCode, undefined))}</span>
              <button type="button" className="fm-link" onClick={permissionReadFailed || (sharedEntry && !sharedEntry.available) ? props.onRefreshMailbox : refresh}><RefreshCw size={15} />{t('重新读取')}</button>
            </div>
          )}
          {place === 'shared' && !sharedEntry && externalGranted && <p className="fm-note">{t('从目录列表添加或选择一个共享目录。')}</p>}
          {place === 'mailbox' && mailboxRoot === 'inbox' && directory && <p className="fm-note"><Inbox size={16} />{t('导入会把 .tar 解到 /root/1/mailbox-import/，原文件保留。')}</p>}
          {directory && <>
            <div className="fm-list-summary"><span>{selected ? t('已选 {0} 项', selectedEntries.length) : t('{0} 个项目 · 按名称', entries.length)}</span><span>{t('共 {0}', selected ? formatByteCount(selectedEntries.reduce((sum, entry) => sum + entry.bytes, 0)) : total)}</span></div>
            <ul className="fm-rows" aria-label={t('文件列表')}>
              {entries.map(entry => (
                <li key={entry.name} className={'fm-row' + (selected?.has(entry.name) ? ' fm-row--selected' : '')}>
                  <button type="button" className="fm-row-main" aria-pressed={selected ? selected.has(entry.name) : undefined} onClick={() => {
                    if (selected) toggleSelection(entry.name)
                    else external('open', entry)
                  }}>
                    {selected && <span className="fm-check">{selected.has(entry.name) && <Check size={15} />}</span>}
                    <span className={'fm-tile' + (entry.kind === 'directory' ? ' fm-tile--folder' : '')}>{entry.kind === 'directory' ? <Folder size={18} /> : entry.kind === 'symlink' ? <Link2 size={18} /> : <FileText size={18} />}</span>
                    <span><strong>{entry.name}</strong><small>{entry.kind === 'directory' ? t('目录') : entry.kind === 'symlink' ? t('符号链接') : formatByteCount(entry.bytes)}</small></span>
                  </button>
                  {!selected && (place === 'mailbox' || place === 'shared') && entry.kind === 'file' && /[.]tar$/iu.test(entry.name) &&
                    <button type="button" className="fm-import" disabled={archiveDisabled} onClick={() => props.onImportMailbox(entry.name)}>{t('导入')}</button>}
                  {!selected && <button type="button" className="fm-dot" disabled={workingNow} aria-label={t('{0} 的操作', entry.name)} onClick={() => setSheet({ kind: 'actions', entry })}><MoreHorizontal size={21} /></button>}
                </li>
              ))}
            </ul>
            {directory.nextCursor && (isLocal || filteringMailbox) && <button type="button" className="fm-add-directory" disabled={moreWorking} onClick={() => void loadMore()}>{t('加载更多')}</button>}
            {directory.truncated && !directory.nextCursor && <p className="fm-note">{t('目录内容较多，仅显示部分项目。')}</p>}
            {entries.length === 0 && filteringMailbox && !directory.nextCursor && <p className="fm-note" role="status">{t('当前目录中没有匹配的会话投递文件。')}</p>}
            {entries.length === 0 && !filteringMailbox && <div className="fm-empty">
              <WhaleStickerCard sticker="sleep" size={92} emote="sleep" /><h2>{t('这个目录还是空的')}</h2><p>{t('新建的文件和上传的文件都会落到 {0}。', displayPath)}</p>
              <button type="button" className="button button-primary" disabled={!canAct} onClick={() => askInput('file')}>{t('新建文件')}</button>
              <button type="button" className="button button-secondary" disabled={!canAct} onClick={() => void perform(() => runtimeBridge.uploadManagedFile(managedRoot, path), true)}>{t('从手机上传')}</button>
            </div>}
            {entries.length > 0 && <p className="fm-note">{locationNote}</p>}
          </>}
          {!directory && !needsPermission && !permissionReadFailed && !problem && (isLocal || filteringMailbox || props.busy !== null) && <p className="fm-note" role="status">{t('正在读取目录…')}</p>}
          {props.lastMailboxImport && (place === 'mailbox' || place === 'workspace' || place === 'shared') && <p className="fm-note" role="status">
            {t('归档已导入工作区')} · {props.lastMailboxImport.tarName} · {props.lastMailboxImport.verified ? t('已核验清单') : t('未附带清单')}
          </p>}
          {props.lastMailboxExport && (place === 'mailbox' || place === 'shared') && <p className="fm-note" role="status">{t('工作区已导出')} · {props.lastMailboxExport.exportDirectoryName}</p>}
          {selected ? <div className="fm-bottom-actions">
            <button type="button" disabled={!canAct || !selectedEntries.length} onClick={() => askInput('move', selectedEntries)}><FolderInput size={18} />{t('移动')}</button>
            <button type="button" disabled={!canAct || !selectedEntries.length} onClick={() => askInput('copy', selectedEntries)}><Copy size={18} />{t('复制')}</button>
            <button type="button" disabled={!canAct || !selectedEntries.length || selectedEntries.length > 256 || selectedEntries.some(entry => entry.kind === 'symlink')} onClick={() => void perform(() => runtimeBridge.managedFileAction(managedRoot, 'share', selectedEntries.map(entry => joinPath(path, entry.name))))}><Share2 size={18} />{t('分享')}</button>
            <button type="button" className="fm-danger" disabled={!canAct || !selectedEntries.length} onClick={() => setSheet({ kind: 'delete', entries: selectedEntries })}><Trash2 size={18} />{t('删除')}</button>
          </div> : directory && <button type="button" className="fm-fab" disabled={!canAct} onClick={() => setSheet({ kind: 'create' })}><Plus size={23} />{t(place === 'mailbox' ? '添加' : '新建')}</button>}
        </>
      )}

      {sheet?.kind === 'locations' && <FileDialog key="locations" title={t('文件位置')} onClose={closeSheet}>
        {Object.entries({ workspace: '/root', ...systemRoots, sdcard: '/sdcard' }).map(([kind, value]) => (
          <SheetAction key={kind} icon={<Folder size={19} />} label={value} onClick={() => { if (place === kind) closeSheet(); else changePlace(kind as Place) }} />
        ))}
      </FileDialog>}

      {sheet?.kind === 'create' && <FileDialog key="create" title={t(place === 'mailbox' ? mailboxRoot === 'inbox' ? '添加到收件箱' : '添加到发件箱' : '新建')} onClose={closeSheet}>
        <p className="fm-note">{t('落到 {0}', displayPath)}</p>
        {place !== 'mailbox' && <SheetAction icon={<FileText size={19} />} label={t('新建文件')} detail={t('在当前目录建立空文件。')} onClick={() => askInput('file')} />}
        {place === 'mailbox' && <SheetAction icon={<ArrowUpFromLine size={19} />} label={t('从手机上传')} detail={t('选文件后拷进来，原文件不动。')} onClick={() => { closeSheet(); void perform(() => runtimeBridge.uploadManagedFile(managedRoot, path), true) }} />}
        <SheetAction icon={<FolderPlus size={19} />} label={t('新建文件夹')} detail={t('在当前目录下新建一层。')} onClick={() => askInput('folder')} />
        {place !== 'mailbox' && <SheetAction icon={<ArrowUpFromLine size={19} />} label={t('从手机上传')} detail={t('选文件后拷进来，原文件不动。')} onClick={() => { closeSheet(); void perform(() => runtimeBridge.uploadManagedFile(managedRoot, path), true) }} />}
        {(place === 'mailbox' || place === 'shared') && <SheetAction icon={<FolderInput size={19} />} label={t('把工作区导出到这里')} detail={t('打一个 tar，手机上直接能取走。')} disabled={archiveDisabled} onClick={() => { closeSheet(); props.onExportMailbox() }} />}
        {(place === 'workspace' || systemPlace) && <SheetAction icon={<Inbox size={19} />} label={t('从投递区导入')} detail={t('解压一个 tar 到工作区 mailbox-import/。')} disabled={archiveDisabled} onClick={() => setSheet({ kind: 'import' })} />}
        <button type="button" className="fm-cancel" onClick={closeSheet}>{t('取消')}</button>
        <p className="fm-dialog-foot">{place === 'mailbox' ? t('导出只读取工作区，工作区原文件保留。') : t('新建和上传落到当前目录。')}</p>
      </FileDialog>}

      {sheet?.kind === 'import' && <FileDialog key="import" title={t('从投递区导入')} onClose={closeSheet}>
        <p className="fm-note">{t('导入会把 .tar 解到 /root/1/mailbox-import/，原文件保留。')}</p>
        {mailbox?.supported && !mailbox.granted && <button type="button" className="fm-link" onClick={props.onOpenAllFilesAccess}>{t('去系统设置授权')}</button>}
        {tars.map(entry => <SheetAction key={entry.name} icon={<Inbox size={19} />} label={entry.name} detail={formatByteCount(entry.bytes)} disabled={archiveDisabled} onClick={() => { closeSheet(); props.onImportMailbox(entry.name, true) }} />)}
        {!tars.length && <button type="button" className="fm-cancel" onClick={() => changePlace('mailbox')}>{t('查看投递区')}</button>}
      </FileDialog>}

      {actions && <FileDialog key="actions" title={actions.name} onClose={closeSheet}>
        <p className="fm-note">{joinPath(displayPath, actions.name)}</p>
        {actions.kind !== 'symlink' && <>
          <SheetAction icon={<ExternalLink size={19} />} label={t('打开')} onClick={() => external('open', actions)} />
          <SheetAction icon={<Share2 size={19} />} label={t('分享')} detail={t('交给其他应用，或发给别人。')} onClick={() => external('share', actions)} />
        </>}
        {actions.kind === 'file' && <>
          <SheetAction icon={<Pencil size={19} />} label={t('编辑文本')} onClick={() => setSheet({ kind: 'edit', entry: actions, path: joinPath(path, actions.name), root: managedRoot })} />
          <SheetAction icon={<RefreshCw size={19} />} label={t('从手机替换')} onClick={() => setSheet({ kind: 'replace', entry: actions })} />
        </>}
        <SheetAction icon={<Pencil size={19} />} label={t('重命名')} onClick={() => askInput('rename', [actions])} />
        <SheetAction icon={<FolderInput size={19} />} label={t('移动到…')} onClick={() => askInput('move', [actions])} />
        <SheetAction icon={<Trash2 size={19} />} label={t('删除')} detail={t('不能撤销，也不会进回收站。')} danger onClick={() => setSheet({ kind: 'delete', entries: [actions] })} />
      </FileDialog>}

      {sheet?.kind === 'edit' && <TextFileEditor entry={sheet.entry} root={sheet.root} path={sheet.path} onClose={closeSheet} onSaved={() => { closeSheet(); refresh() }} />}
      {sheet?.kind === 'replace' && <FileDialog key="replace" title={t('替换 {0}', sheet.entry.name)} centered onClose={closeSheet}>
        <p className="fm-note">{t('所选文件的内容会覆盖当前文件。')}</p>
        <div className="fm-confirm">
          <button type="button" className="button button-secondary" onClick={closeSheet}>{t('取消')}</button>
          <button type="button" className="button button-primary" onClick={() => {
            const target = joinPath(path, sheet.entry.name)
            closeSheet()
            void perform(() => runtimeBridge.replaceManagedFile(managedRoot, target), true)
          }}>{t('选择文件')}</button>
        </div>
      </FileDialog>}

      {batch && !sheet && <BatchDialog batch={batch} rootPath={rootPath} canRetry={canAct} onRetry={retryBatch} onClose={() => setBatch(null)} />}

      {sheet?.kind === 'delete' && <FileDialog key="delete" title={t('删除 {0} 个项目？', sheet.entries.length)} centered onClose={closeSheet}>
        {sheet.entries.some(entry => entry.kind === 'directory') && <p className="fm-note">{t('文件夹及其中的内容会一起删除。')}</p>}
        <ul className="fm-delete-list">{sheet.entries.map(entry => <li key={entry.name}><code>{joinPath(path, entry.name)}</code><small>{entry.kind === 'directory' ? t('目录') : entry.kind === 'symlink' ? t('符号链接') : formatByteCount(entry.bytes)}</small></li>)}</ul>
        <p className="fm-delete-warning">{place === 'mailbox' || place === 'shared' || place === 'sdcard' ? t('会删除手机上的原文件，无法撤销。') : t('删除不可撤销。引用这些文件的会话会读到缺失。')}</p>
        <div className="fm-confirm">
          <button type="button" className="button button-secondary" onClick={closeSheet}>{t('取消')}</button>
          <button type="button" className="button fm-delete-button" disabled={!canAct} onClick={() => {
            if (!sheet.retry) mutate('delete', sheet.entries)
            else if (batch?.action === 'delete') void runBatch('delete', sheet.entries, '', batch)
            closeSheet()
          }}>{t('删除 {0} 个项目', sheet.entries.length)}</button>
        </div>
      </FileDialog>}

      {sheet?.kind === 'input' && <FileDialog key="input" title={t(({ file: '新建文件', folder: '新建文件夹', rename: '重命名', move: '移动到…', copy: '复制到…' })[sheet.action])} onClose={closeSheet}>
        <form onSubmit={submitInput}>
          {destinationPicker ? <>
            <p className="fm-note">{t('落到 {0}', input ? joinPath(rootPath, input) : rootPath)}</p>
            {input && <button type="button" className="fm-link" onClick={() => setInput(parentPath(input) ?? '')}>{t('上一级')}</button>}
            {destinationError && <p className="fm-error" role="alert">{destinationError}</p>}
            {!destinationError && !destinationReady && <p className="fm-note" role="status">{t('正在读取目录…')}</p>}
            {destinationReady && destination.entries.filter(entry => entry.kind === 'directory').map(entry => {
              const next = joinPath(input, entry.name)
              return <SheetAction key={entry.name} icon={<Folder size={19} />} label={entry.name}
                disabled={!validChild(input, entry.name) || insideSelection(path, sheet.entries, next)}
                onClick={() => setInput(next)} />
            })}
            {destinationCursor && <button type="button" className="fm-add-directory" onClick={() => void loadMoreDestinations()}>{t('加载更多')}</button>}
          </> : <label className="fm-name">{t('名称')}<input autoFocus value={input} onChange={event => setInput(event.target.value)} maxLength={255} required /></label>}
          <div className="fm-confirm"><button type="button" className="button button-secondary" onClick={closeSheet}>{t('取消')}</button>
            <button type="submit" className="button button-primary" disabled={destinationPicker && !canTransfer}>{t('确定')}</button></div>
        </form>
      </FileDialog>}
    </main>
  )
}
