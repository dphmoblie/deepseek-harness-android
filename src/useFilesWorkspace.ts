import { recordBusyBlocked } from './clientDiagnostics'
import { t } from './i18n'
import type { FilesRoot } from './screens/FilesScreen'
import type { AppView } from './settingsDirectory'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage, runtimeErrorMessage, type NoticeTone } from './ui/messages'
import {
  FILES_STORAGE_DIRECTORY_BUSY_ID, STORAGE_DIR_ADD_BUSY_ID, STORAGE_DIR_CANCELLED, storageDirErrorCode,
  storageDirMessage, storageDirRemoveBusyId,
} from './ui/storageDir'
import { runtimeBridge } from './platform/native'
import type {
  MailboxDirectoryState, MailboxExportResult, MailboxImportResult, MailboxRoot, MailboxState,
  StorageAccessState, StorageDirectoryState, StorageDirsState,
} from './platform/types'
import { BOOT_STATE_TIMEOUT_MS, bridgedRuntimeCode, withBridgeTimeout } from './bridgeCalls'

/**
 * 「文件已不在目录里」的两个受控码：投递区与共享目录各一个（两族错误码都是已发布契约，
 * 不能为了省事合成一个）。只有这两个码会触发「重读目录 + 过期说明」，
 * 其余失败（没有可处理的应用、分享缓存不可用、路径非法）原样抛出。
 */
const DIRECTORY_MISSING_CODES: ReadonlySet<string> = new Set(['MAILBOX_DIRECTORY_NOT_FOUND', 'STORAGE_DIR_NOT_A_DIRECTORY'])

interface FilesWorkspaceOptions {
  activeView: AppView
  run: (id: string, operation: (isCurrent: () => boolean) => Promise<void>, success?: string) => Promise<boolean>
  notify: (message: string, tone: NoticeTone) => void
  busyRef: { current: string | null }
  setBusy: (id: string | null) => void
}

/** 由 App 常驻持有当前目录和归档任务，切页不重置读取代次，也不提前解除传输互斥。 */
export function useFilesWorkspace({ activeView, run, notify, busyRef, setBusy }: FilesWorkspaceOptions) {
  /**
   * 外置投递区状态。null 表示尚未读到快照（界面显示「未读取」，不给可点的按钮）；
   * [mailboxReadFailed] 单独记录读取失败，避免把「读取失败」显示成「投递区不可用」。
   */
  const [mailbox, setMailbox] = useState<MailboxState | null>(null)
  const [mailboxDirectory, setMailboxDirectory] = useState<MailboxDirectoryState | null>(null)
  const [mailboxDirectoryReadFailed, setMailboxDirectoryReadFailed] = useState(false)
  const [storageAccess, setStorageAccess] = useState<StorageAccessState | null>(null)
  /**
   * 目录白名单（访客内 `/mnt/user/<序号>` 的唯一来源）。与投递区同一套口径：
   * null 表示尚未读到快照，读取失败单独记录，绝不把「读取失败」显示成「没有目录」——
   * 后者会让用户以为自己的选择被清空了。
   */
  const [storageDirs, setStorageDirs] = useState<StorageDirsState | null>(null)
  const storageDirsRef = useRef<StorageDirsState | null>(null)
  const [mailboxReadFailed, setMailboxReadFailed] = useState(false)
  const [storageDirsReadFailed, setStorageDirsReadFailed] = useState(false)
  /**
   * 「文件管理」页当前浏览的根，以及共享目录那份目录快照。
   *
   * 子目录光标只取当前根匹配的快照；共享目录还保留宿主路径以识别被重新分配的槽位。
   */
  const [filesRoot, setFilesRoot] = useState<FilesRoot>({ kind: 'mailbox', root: 'inbox' })
  const filesRootRef = useRef(filesRoot)
  const filesDirectoryPath = useRef<string | undefined>(undefined)
  const filesViewWasOpen = useRef(false)
  const [storageDirectory, setStorageDirectory] = useState<StorageDirectoryState | null>(null)
  const [storageDirectoryReadFailed, setStorageDirectoryReadFailed] = useState(false)
  const [failedFilesDirectoryPath, setFailedFilesDirectoryPath] = useState<string>()
  const mailboxReadRevision = useRef(0)
  const mailboxDirectoryReadRevision = useRef(0)
  const storageDirectoryReadRevision = useRef(0)
  /**
   * 本次会话内最近一次导入/导出的结果。
   *
   * 只放在界面状态里，原生侧不保存历史：重进应用后显示为「本次会话还没有搬运」，
   * 而不是编造一份上一次的记录。
   */
  const [lastMailboxImport, setLastMailboxImport] = useState<MailboxImportResult | null>(null)
  const [lastMailboxExport, setLastMailboxExport] = useState<MailboxExportResult | null>(null)
  const [archiveTransfer, setArchiveTransfer] = useState<'import' | 'export' | null>(null)
  const archiveTransferInFlight = useRef(false)

  /**
   * 读取投递区、存储权限档与目录白名单。
   *
   * 三个载荷一起并行读：它们互相决定对方的显示 —— 投递区是否可用由「所有文件访问」决定，
   * 目录白名单能不能添加也由它决定，分开读会出现「显示需要授权但按钮可点」这类
   * 自相矛盾的瞬间。失败时清除旧快照并单独提示读取失败，旧权限不能继续授权写入。
   *
   * 三路用同一个版本号收口：它们是**一屏状态**，版本不一致就会出现「投递区是新的、
   * 白名单是旧的」这种半个屏幕的组合，比整体用上一批快照更难解释。
   */
  const readMailbox = useCallback(async (isCurrent?: () => boolean) => {
    const revision = ++mailboxReadRevision.current
    try {
      const [nextMailbox, nextStorage, nextDirs] = await withBridgeTimeout(Promise.all([
        runtimeBridge.getMailboxState(),
        runtimeBridge.getStorageAccessState(),
        runtimeBridge.getStorageDirs(),
      ]), BOOT_STATE_TIMEOUT_MS)
      if (revision === mailboxReadRevision.current && (isCurrent?.() ?? true)) {
        setMailbox(nextMailbox)
        setStorageAccess(nextStorage)
        storageDirsRef.current = nextDirs
        setStorageDirs(nextDirs)
        const root = filesRootRef.current
        if (!nextMailbox.available) {
          mailboxDirectoryReadRevision.current += 1
          setMailboxDirectory(null)
        }
        if (root.kind === 'storage' && !nextDirs.entries.some(entry => entry.guestPath === root.guestPath && entry.path === root.path && entry.available)) {
          storageDirectoryReadRevision.current += 1
          setStorageDirectory(null)
        }
        setMailboxReadFailed(false)
        setStorageDirsReadFailed(false)
      }
      return nextMailbox
    } catch (error) {
      if (revision === mailboxReadRevision.current && (isCurrent?.() ?? true)) {
        mailboxDirectoryReadRevision.current += 1
        storageDirectoryReadRevision.current += 1
        setMailbox(null)
        setStorageAccess(null)
        storageDirsRef.current = null
        setStorageDirs(null)
        setMailboxDirectory(null)
        setStorageDirectory(null)
        setMailboxReadFailed(true)
        setStorageDirsReadFailed(true)
      }
      throw error
    }
  }, [])

  /** 读取固定投递区根目录下的当前子目录；只接受桥接层返回的受控快照。 */
  const readMailboxDirectory = useCallback(async (root: MailboxRoot, subdirectory?: string, isCurrent?: () => boolean): Promise<MailboxDirectoryState> => {
    const revision = ++mailboxDirectoryReadRevision.current
    try {
      const next = await withBridgeTimeout(runtimeBridge.getMailboxDirectory(root, subdirectory), BOOT_STATE_TIMEOUT_MS)
      if (next.root !== root || next.path !== subdirectory) throw new Error('投递区目录响应与请求不一致')
      const selected = filesRootRef.current
      if (revision === mailboxDirectoryReadRevision.current && selected.kind === 'mailbox' && selected.root === root && (isCurrent?.() ?? true)) {
        setMailboxDirectory(next)
        setMailboxDirectoryReadFailed(false)
      }
      return next
    } catch (error) {
      const selected = filesRootRef.current
      if (revision === mailboxDirectoryReadRevision.current && selected.kind === 'mailbox' && selected.root === root && (isCurrent?.() ?? true)) {
        setMailboxDirectory(null)
        setMailboxDirectoryReadFailed(true)
        setFailedFilesDirectoryPath(subdirectory)
      }
      throw error
    }
  }, [])

  /**
   * 读取共享目录（白名单里某一条）下的当前子目录；只接受桥接层返回的受控快照。
   *
   * 与投递区那条结构相同但**不共用**：两条链路的修订号必须各自独立，否则用户在
   * 投递区里快速点几下就能把共享目录那次读取的结果丢掉（反之亦然）。
   */
  const readStorageDirectory = useCallback(async (guestPath: string, subdirectory?: string, isCurrent?: () => boolean): Promise<StorageDirectoryState> => {
    const revision = ++storageDirectoryReadRevision.current
    try {
      const next = await withBridgeTimeout(runtimeBridge.getStorageDirectory(guestPath, subdirectory), BOOT_STATE_TIMEOUT_MS)
      if (next.guestPath !== guestPath || next.path !== subdirectory) throw new Error('共享目录响应与请求不一致')
      const selected = filesRootRef.current
      const selectedEntry = selected.kind === 'storage'
        ? storageDirsRef.current?.entries.find(entry => entry.guestPath === selected.guestPath && entry.path === selected.path && entry.available)
        : undefined
      if (revision === storageDirectoryReadRevision.current && selected.kind === 'storage' && selected.guestPath === guestPath && selectedEntry?.path === selected.path && (isCurrent?.() ?? true)) {
        setStorageDirectory(next)
        setStorageDirectoryReadFailed(false)
      }
      return next
    } catch (error) {
      const selected = filesRootRef.current
      if (revision === storageDirectoryReadRevision.current && selected.kind === 'storage' && selected.guestPath === guestPath && (isCurrent?.() ?? true)) {
        setStorageDirectory(null)
        setStorageDirectoryReadFailed(true)
        setFailedFilesDirectoryPath(subdirectory)
      }
      throw error
    }
  }, [])

  const readCurrentFilesDirectory = useCallback(async (isCurrent: () => boolean = () => true) => {
    const request = readMailbox(isCurrent)
    const revision = mailboxReadRevision.current
    const next = await request
    if (revision !== mailboxReadRevision.current || !isCurrent()) return
    const root = filesRootRef.current
    const path = filesDirectoryPath.current
    const stillSelected = () => isCurrent() && filesRootRef.current === root && filesDirectoryPath.current === path
    if (root.kind === 'mailbox' && next.available) {
      await readMailboxDirectory(root.root, path, stillSelected).catch(() => {})
    } else if (root.kind === 'storage' && storageDirsRef.current?.entries.some(entry => entry.guestPath === root.guestPath && entry.path === root.path && entry.available)) {
      await readStorageDirectory(root.guestPath, path, stillSelected).catch(() => {})
    }
  }, [readMailbox, readMailboxDirectory, readStorageDirectory])

  // 授权可能发生在首次权限引导或其他页面，进入文件页时补读尚未取得的目录。
  useEffect(() => {
    const opened = activeView === 'files' && !filesViewWasOpen.current
    filesViewWasOpen.current = activeView === 'files'
    if (!opened || mailbox === null) return
    const directory = filesRoot.kind === 'mailbox' ? mailboxDirectory : storageDirectory
    if (directory === null) void readCurrentFilesDirectory().catch(() => {})
  }, [activeView, filesRoot, mailbox, mailboxDirectory, readCurrentFilesDirectory, storageDirectory])

  /**
   * 跳转到系统「所有文件访问」设置页。
   *
   * 这是投递区与目录白名单**共用**的解锁入口：该权限不会弹运行时对话框，只能由用户手动开启。
   * 本回调只负责跳转与重读，不承诺一定授权成功——用户可能直接返回而不开启，
   * 那时界面仍显示原来的档位。
   */
  const openAllFilesAccessSettings = useCallback(() => {
    void run('open-all-files-access', async isCurrent => {
      await runtimeBridge.openAllFilesAccessSettings()
      if (!isCurrent()) return
      await readCurrentFilesDirectory(isCurrent).catch(() => {
        // 刚跳出去还没授权时会读到「需要授权」，属正常结果，不当作错误提示。
      })
    })
  }, [readCurrentFilesDirectory, run])

  /** 原生归档搬运可能超过通用看门狗，只在原生调用结算后开放下一次搬运。 */
  const runArchiveTransfer = useCallback(async (transfer: 'import' | 'export', operation: () => Promise<void>, success: string) => {
    if (busyRef.current !== null || archiveTransferInFlight.current) return
    archiveTransferInFlight.current = true
    setArchiveTransfer(transfer)
    try {
      await operation()
      notify(success, 'success')
    } catch (error) {
      notify(errorMessage(error), 'error')
    } finally {
      archiveTransferInFlight.current = false
      setArchiveTransfer(null)
    }
  }, [busyRef, notify])

  /**
   * 一键导入：当前目录（投递区 inbox/outbox 或已授权共享目录）的 tar → 工作区 `mailbox-import/`。
   *
   * 必须由用户点击触发（没有任何自动搬运路径）：导入会替换工作区里的落点目录，
   * 静默执行会让用户在自己的工作区里看到来历不明的目录。
   */
  const importMailbox = useCallback((archiveName?: string, fromInbox = false) => {
    if (fromInbox) {
      void runArchiveTransfer('import', async () => {
        const result = await runtimeBridge.importMailbox(archiveName === undefined ? undefined : { archiveName })
        setLastMailboxImport(result)
        void readMailbox().catch(() => {})
      }, t('归档已导入工作区'))
      return
    }
    if (filesRoot.kind === 'storage') {
      const entry = storageDirs?.entries.find(item => item.guestPath === filesRoot.guestPath && item.path === filesRoot.path)
      if (!entry?.available || storageDirectoryReadFailed || storageDirectory?.guestPath !== entry.guestPath) return
      const guestPath = filesRoot.guestPath
      const sourceDirectory = storageDirectory.path
      void runArchiveTransfer('import', async () => {
        const result = await runtimeBridge.importMailbox({
          guestPath,
          ...(archiveName === undefined ? {} : { archiveName }),
          ...(sourceDirectory === undefined ? {} : { sourceDirectory }),
        })
        setLastMailboxImport(result)
        void readMailbox().catch(() => {
          // 搬运已成功；状态重读失败不影响结果展示。
        })
      }, t("归档已导入工作区"))
      return
    }
    const root = filesRoot.root
    if (mailbox?.available !== true || mailboxDirectoryReadFailed || mailboxDirectory?.root !== root) return
    const sourceDirectory = mailboxDirectory.path
    void runArchiveTransfer('import', async () => {
      const result = root === 'inbox' && sourceDirectory === undefined && archiveName === undefined
        ? await runtimeBridge.importMailbox()
        : await runtimeBridge.importMailbox({
          root,
          ...(archiveName === undefined ? {} : { archiveName }),
          ...(sourceDirectory === undefined ? {} : { sourceDirectory }),
        })
      setLastMailboxImport(result)
      void readMailbox().catch(() => {
        // 搬运已成功；状态重读失败不影响结果展示。
      })
    }, t("投递区已导入工作区"))
  }, [filesRoot, mailbox, mailboxDirectory, mailboxDirectoryReadFailed, readMailbox, runArchiveTransfer, storageDirectory, storageDirectoryReadFailed, storageDirs])

  /**
   * 一键导出：工作区 → 当前投递区或共享目录，生成 tar、清单及校验值。
   * 同样必须由用户点击触发。
   */
  const exportMailbox = useCallback(() => {
    if (filesRoot.kind === 'storage') {
      const entry = storageDirs?.entries.find(item => item.guestPath === filesRoot.guestPath && item.path === filesRoot.path)
      if (!entry?.available || storageDirectoryReadFailed || storageDirectory?.guestPath !== entry.guestPath) return
      const guestPath = filesRoot.guestPath
      const destinationDirectory = storageDirectory.path
      void runArchiveTransfer('export', async () => {
        const result = await runtimeBridge.exportMailbox(undefined, destinationDirectory, { guestPath })
        setLastMailboxExport(result)
        void readCurrentFilesDirectory().catch(() => {})
      }, t("工作区已导出到当前目录"))
      return
    }
    const root = filesRoot.root
    if (mailbox?.available !== true || mailboxDirectoryReadFailed || mailboxDirectory?.root !== root) return
    const destinationDirectory = mailboxDirectory.path
    void runArchiveTransfer('export', async () => {
      const result = await runtimeBridge.exportMailbox(undefined, destinationDirectory, { root })
      setLastMailboxExport(result)
      void readCurrentFilesDirectory().catch(() => {})
    }, t("工作区已导出到当前目录"))
  }, [filesRoot, mailbox, mailboxDirectory, mailboxDirectoryReadFailed, readCurrentFilesDirectory, runArchiveTransfer, storageDirectory, storageDirectoryReadFailed, storageDirs])

  /** 重新检查文件与挂载目录可用性：用户在系统设置里授权后手动触发，避免反复进出页面。 */
  const refreshMailbox = useCallback(() => {
    void run('mailbox-refresh', readCurrentFilesDirectory)
  }, [readCurrentFilesDirectory, run])

  /**
   * 切换「文件管理」页浏览的根。
   *
   * 换根只换光标，不动任何文件：「看」永远不写。投递区走既有的受控目录读取，
   * 共享目录走白名单条目的挂载点（`guestPath` 由白名单提供，界面从不自己拼路径）。
   */
  const selectFilesRoot = useCallback((next: FilesRoot) => {
    void run('files-root', async isCurrent => {
      filesRootRef.current = next
      filesDirectoryPath.current = undefined
      setFilesRoot(next)
      mailboxDirectoryReadRevision.current += 1
      storageDirectoryReadRevision.current += 1
      setMailboxDirectory(null)
      setStorageDirectory(null)
      setMailboxDirectoryReadFailed(false)
      setStorageDirectoryReadFailed(false)
      if (next.kind === 'mailbox') await readMailboxDirectory(next.root, undefined, isCurrent)
      else await readStorageDirectory(next.guestPath, undefined, isCurrent)
    })
  }, [readMailboxDirectory, readStorageDirectory, run])

  /** 进入当前根下的子目录（不传表示回到该根目录）；路径由桥接层与原生策略再次校验。 */
  const openFilesDirectory = useCallback((path?: string) => {
    void run(filesRoot.kind === 'mailbox' ? 'mailbox-directory' : FILES_STORAGE_DIRECTORY_BUSY_ID, async isCurrent => {
      filesDirectoryPath.current = path
      if (filesRoot.kind === 'mailbox') await readMailboxDirectory(filesRoot.root, path, isCurrent)
      else await readStorageDirectory(filesRoot.guestPath, path, isCurrent)
    })
  }, [filesRoot, readMailboxDirectory, readStorageDirectory, run])

  /**
   * 将文件管理页当前条目交给系统：路径只在当前受控根下传递，原生侧再次做 NoFollow
   * 校验并复制到 FileProvider 缓存，不把宿主绝对路径暴露给 WebView 或其它应用。
   */
  const externalFileAction = useCallback((action: 'share' | 'open', path: string) => {
    const root = filesRootRef.current
    void run(`external-file-${action}`, async isCurrent => {
      try {
        await runtimeBridge.managedFileAction(
          root.kind === 'mailbox' ? { place: root.root } : { place: 'shared', guestPath: root.guestPath },
          action,
          path,
        )
      } catch (error) {
        /*
         * 「列表里点得到、复制时却打不开」是**目录快照过期**的典型形态：文件被别的应用移走，
         * 或者工作区导出那一步没真正落到 outbox。此时先把当前目录重读一遍（过期条目随之消失），
         * 再给一句能自助的说明——原生侧的「文件不存在或不可用」只说了一半，用户没有下一步可做。
         * 其余失败（没有可处理的应用、分享缓存不可用）原样抛出，不冒充成「文件没了」。
         */
        const missingCode = bridgedRuntimeCode(error)
        if (missingCode === undefined || !DIRECTORY_MISSING_CODES.has(missingCode)) throw error
        if (isCurrent()) {
          if (root.kind === 'mailbox') {
            await readMailboxDirectory(root.root, mailboxDirectory?.root === root.root ? mailboxDirectory.path : undefined, isCurrent).catch(() => {})
          } else {
            await readStorageDirectory(root.guestPath, storageDirectory?.guestPath === root.guestPath ? storageDirectory.path : undefined, isCurrent).catch(() => {})
          }
        }
        throw new Error(t("文件已不在当前目录（可能被移走，或从工作区导出没完成），列表已刷新；请重试或重新导出。"))
      }
    }, action === 'share' ? t("已打开分享面板") : t("已打开文件"))
  }, [mailboxDirectory, readMailboxDirectory, readStorageDirectory, run, storageDirectory])

  /**
   * 目录白名单操作（添加/移除）的统一收口。
   *
   * 与 [run] 的差别只有一处，但很关键：**用户取消不是故障**。在 SAF 选择器里点返回会以
   * `STORAGE_DIR_CANCELLED` 拒绝，那什么都没发生过，弹一条错误提示会让用户以为坏了。
   * 其余错误码一律换成可操作的中文（见 [STORAGE_DIR_ERROR_MESSAGES]），不把码甩给用户。
   *
   * 成功与失败都用**桥返回的最新状态**覆盖本地快照，不做本地增量合并：条目的序号来自
   * 原生侧的持久化槽位，界面不再按数组位置生成挂载点。
   */
  const runStorageDirAction = useCallback(async (id: string, operation: () => Promise<StorageDirsState>): Promise<void> => {
    if (archiveTransferInFlight.current) {
      notify(runtimeErrorMessage('RUNTIME_OPERATION_BUSY'), 'error')
      return
    }
    if (busyRef.current !== null) {
      recordBusyBlocked(id, busyRef.current)
      return
    }
    if (filesRootRef.current.kind === 'storage') {
      // 先推进代次阻止在途旧读数晚到回写；不提前清空当前列表，
      // 避免用户在选择器里取消或增删其他目录后返回时看到空白目录。
      storageDirectoryReadRevision.current += 1
    }
    busyRef.current = id
    setBusy(id)
    try {
      const next = await operation()
      storageDirsRef.current = next
      setStorageDirs(next)
      const root = filesRootRef.current
      if (root.kind === 'storage' && !next.entries.some(entry => entry.guestPath === root.guestPath && entry.path === root.path && entry.available)) {
        storageDirectoryReadRevision.current += 1
        setStorageDirectory(null)
      }
      // 这一次是真的拿到了原生快照：顺手清掉读取失败标记，界面不必再让用户手动重试。
      setStorageDirsReadFailed(false)
    } catch (error) {
      const code = storageDirErrorCode(error)
      if (code !== STORAGE_DIR_CANCELLED) notify(storageDirMessage(code, error), 'error')
    } finally {
      busyRef.current = null
      setBusy(null)
    }
  }, [busyRef, notify, setBusy])

  /**
   * 添加一条目录：原生侧弹系统 SAF 目录选择器（`ACTION_OPEN_DOCUMENT_TREE`）。
   *
   * 选择与校验全在原生侧（映射、规范化、准入规则都只有那一份实现），这里只负责发起与
   * 用返回值刷新界面；用户在系统界面里取消时静默返回，什么都不改也不提示。
   */
  const addStorageDirectory = useCallback(() => {
    void runStorageDirAction(STORAGE_DIR_ADD_BUSY_ID, () => runtimeBridge.addStorageDirectory())
  }, [runStorageDirAction])

  /** 移除一条目录：用宿主路径定位，不能把已经复用的槽位当作原目录。 */
  const removeStorageDirectory = useCallback((path: string) => {
    void runStorageDirAction(storageDirRemoveBusyId(path), () => runtimeBridge.removeStorageDirectory(path))
  }, [runStorageDirAction])

  // 外壳只参与前后台刷新与保存互斥，目录读写和传输结果只交给文件页。
  return {
    readMailbox,
    readCurrentFilesDirectory,
    archiveTransferInFlight,
    filesScreen: {
      archiveTransfer,
      failedDirectoryPath: failedFilesDirectoryPath,
      filesRoot,
      lastMailboxExport,
      lastMailboxImport,
      mailbox,
      mailboxDirectory,
      mailboxDirectoryReadFailed,
      mailboxReadFailed,
      storageAccess,
      storageDirectory,
      storageDirectoryReadFailed,
      storageDirs,
      storageDirsReadFailed,
      onAddStorageDirectory: addStorageDirectory,
      onExternalFileAction: externalFileAction,
      onExportMailbox: exportMailbox,
      onImportMailbox: importMailbox,
      onOpenAllFilesAccess: openAllFilesAccessSettings,
      onOpenFilesDirectory: openFilesDirectory,
      onRefreshMailbox: refreshMailbox,
      onRemoveStorageDirectory: removeStorageDirectory,
      onSelectFilesRoot: selectFilesRoot,
    },
  }
}
