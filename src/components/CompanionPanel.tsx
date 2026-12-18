import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Cable, CheckCircle2, CircleAlert, FileText, Loader2, RefreshCw, Send, Smartphone, Laptop, XCircle } from 'lucide-react'
import { companion, companionFileDigest, companionTextSize, newCompanionRequestId } from '../companion/client'
import type { CompanionConnection, CompanionDevice, CompanionSession, CompanionTask, CompanionTaskStatus } from '../companion/types'
import { t } from '../i18n'
import { CompanionHandoff } from './CompanionPanel.handoff'
import './CompanionPanel.css'

interface CompanionPanelProps {
  onBack: () => void
}

type Operation = 'device.info' | 'files.list' | 'files.read'

interface PendingTransfer {
  sessionId: string
  task: CompanionTask
  name: string
}

type PanelDevice = CompanionDevice & { shortId: string }

interface FileDraft {
  deviceId: string
  workspaceId: string
  relativePath: string
  expectedSha256: string
  original: string
  content: string
  requestId?: string
  conflicted?: boolean
}
const TASK_STATUS: Record<CompanionTaskStatus, string> = {
  waiting: '等待执行',
  queued: '已排队',
  running: '运行中',
  succeeded: '已完成',
  failed: '执行失败',
  canceled: '已取消',
}

function platformLabel(platform: string): string {
  if (platform === 'android') return t('手机')
  if (platform === 'windows') return t('电脑')
  return t('浏览器')
}

function panelDevices(devices: CompanionDevice[]): PanelDevice[] {
  // 短码仅供界面核对，不截取原标识；按标识排序处理散列重码，不依赖服务返回顺序。
  const codes = new Map<string, string>()
  const counts = new Map<string, number>()
  for (const id of devices.map(device => device.id).sort()) {
    let hash = 0x811c9dc5
    for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193)
    const code = (hash >>> 0).toString(16).padStart(8, '0').toUpperCase()
    const count = (counts.get(code) ?? 0) + 1
    counts.set(code, count)
    codes.set(id, count === 1 ? `#${code}` : `#${code}-${count}`)
  }
  return devices.map(device => ({ ...device, shortId: codes.get(device.id)! }))
}

function deviceName(device: PanelDevice): string {
  // 登记名称来自远端，疑似路径、凭据、原始标识或方向控制字符时只显示短码。
  const name = device.name.trim()
  if (!name || name.includes(device.id) || /[\\/:=@#\u202a-\u202e\u2066-\u2069]|[\w-]{32,}|\bbearer\s/i.test(name)) return device.shortId
  return `${device.shortId} · ${name}`
}

function deviceLabel(device: PanelDevice, inbox = false): string {
  const destination = inbox ? (device.platform === 'android' ? t('手机收件区') : t('电脑收件区')) : platformLabel(device.platform)
  return `${deviceName(device)} · ${destination}${device.online ? '' : ` · ${t('离线')}`}`
}

function useDeviceChoice(scope: string, devices: PanelDevice[], preferred?: PanelDevice) {
  const [choice, setChoice] = useState<{ scope: string; id: string }>()
  const id = choice?.scope === scope ? choice.id : preferred?.id ?? ''
  const device = devices.find(candidate => candidate.id === id)
  // 首次显示的默认目标也要按完整标识锁定；同一任务刷新后不能改用剩余的唯一设备。
  useEffect(() => {
    if (choice?.scope !== scope) setChoice(devices.length ? { scope, id } : undefined)
  }, [choice?.scope, scope, devices.length, id])
  return {
    device,
    missing: Boolean(id && !device),
    select: (shortId: string) => setChoice({ scope, id: devices.find(candidate => candidate.shortId === shortId)?.id ?? '' }),
    reset: () => setChoice(undefined),
  }
}

function taskLabel(operation: string): string {
  switch (operation) {
    case 'files.list': return t('列出工作区文件')
    case 'files.read': return t('读取工作区文件')
    case 'files.write': return t('保存到设备收件区')
    case 'files.replace': return t('更新工作区文件')
    case 'device.info': return t('读取设备状态')
    default: return t('协同任务')
  }
}

function errorCode(cause: unknown): string | undefined {
  if (cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string') return cause.code
  return cause instanceof Error ? cause.message : undefined
}

function describeError(cause: unknown, fallback: string): string {
  switch (errorCode(cause)) {
    case 'COMPANION_URL_INVALID': return t('请输入有效的协同服务地址')
    case 'COMPANION_TOKEN_INVALID':
    case 'UNAUTHENTICATED': return t('请检查协同服务凭据')
    case 'INCOMPATIBLE_PROTOCOL': return t('协同服务版本不兼容')
    case 'SESSION_ACCESS_DENIED': return t('当前设备无权访问此会话')
    case 'COMPANION_NETWORK_UNAVAILABLE': return t('协同服务暂时不可达')
    case 'COMPANION_TLS_FAILED': return t('请检查 HTTPS 服务地址和证书。')
    case 'FILE_ALREADY_EXISTS': return t('收件区已有同名文件，请改名后重试。')
    case 'PATH_INVALID': return t('请输入工作区内的有效相对路径。')
    case 'FILE_NOT_FOUND': return t('找不到文件，请检查路径后重试。')
    case 'FILE_TOO_LARGE':
    case 'WORKSPACE_FILE_TOO_LARGE':
    case 'REMOTE_FILE_TOO_LARGE': return t('文件超过协同大小限制，请改用较小的文件。')
    case 'FILE_TYPE_UNSUPPORTED':
    case 'REMOTE_FILE_TYPE_UNSUPPORTED': return t('协同不支持此文件类型，请选择受支持的文本文件。')
    case 'FILE_DIGEST_MISMATCH': return t('文件完整性校验失败，请重新读取源文件后再发送。')
    case 'FILE_CHANGED': return t('原文件已变更。草稿仍在，请重新读取后合并修改。')
    case 'COMPANION_DIGEST_UNAVAILABLE': return t('当前环境无法计算文件摘要。')
    case 'WORKSPACE_MISMATCH': return t('工作区与目标设备不匹配，请重新选择。')
    case 'WORKSPACE_DIRECTORY_UNAVAILABLE': return t('工作区暂不可用，请确认目标设备已开放共享。')
    case 'COMPANION_STORAGE_FAILED': return t('无法安全保存设备凭据，请稍后重新连接。')
    case 'TASK_RESULT_UNKNOWN': return t('执行端未回传结果，请先检查目标文件。')
    default: return t(fallback)
  }
}

function latestTask(tasks: CompanionTask[]): CompanionTask | undefined {
  return [...tasks].reverse().sort((left, right) =>
    (right.createdAt ?? '').localeCompare(left.createdAt ?? ''),
  )[0]
}

function TaskResult({ task }: { task: CompanionTask }) {
  if (!task.result) return null
  const { content, entries, platform, relativePath, workspaceId, sha256, bytes, release, osRelease, sdkInt, truncated } = task.result
  if (task.operation === 'files.read' && typeof content === 'string') {
    return (
      <>
        <p>{[workspaceId, relativePath, typeof bytes === 'number' ? `${bytes} B` : null].filter(value => typeof value === 'string').join(' · ')}</p>
        <pre className="companion-result">{content}</pre>
        {typeof sha256 === 'string' && /^[a-f0-9]{64}$/i.test(sha256) && <p><code>{sha256}</code></p>}
      </>
    )
  }
  if (task.operation === 'files.list' && Array.isArray(entries)) {
    const paths = entries.flatMap((entry: unknown) => entry && typeof entry === 'object' &&
      'relativePath' in entry && typeof entry.relativePath === 'string' ? [entry.relativePath] : [])
    return (
      <>
        {paths.length > 0 ? <pre className="companion-result">{paths.join('\n')}</pre> : <p>{t('工作区目录为空')}</p>}
        {truncated === true && <p>{t('文件列表已截断')}</p>}
      </>
    )
  }
  if ((task.operation === 'files.write' || task.operation === 'files.replace') && typeof relativePath === 'string') {
    return <p>{[workspaceId, relativePath, typeof bytes === 'number' ? `${bytes} B` : null].filter(value => typeof value === 'string').join(' · ')}</p>
  }
  if (task.operation === 'device.info') {
    const systemVersion = platform === 'android' ? release : osRelease
    return <p>{[typeof platform === 'string' ? platformLabel(platform) : null, typeof systemVersion === 'string' ? systemVersion : null, typeof sdkInt === 'number' ? `SDK ${sdkInt}` : null].filter(Boolean).join(' · ')}</p>
  }
  return null
}

export function CompanionPanel({ onBack }: CompanionPanelProps) {
  const [endpoint, setEndpoint] = useState(companion.defaultEndpoint)
  const [token, setToken] = useState('')
  const [connection, setConnection] = useState<CompanionConnection | null>(null)
  const [connected, setConnected] = useState(false)
  const [devices, setDevices] = useState<PanelDevice[]>([])
  const [sessions, setSessions] = useState<CompanionSession[]>([])
  const [selectedSession, setSelectedSession] = useState('')
  const [latestSessionTask, setTask] = useState<CompanionTask | null>(null)
  const [busy, setBusy] = useState(false)
  const [initializing, setInitializing] = useState(true)
  const [error, setError] = useState('')
  const [connectError, setConnectError] = useState('')
  const [connectionError, setConnectionError] = useState('')
  const [operation, setOperation] = useState<Operation>('device.info')
  const [selectedWorkspace, setSelectedWorkspace] = useState('')
  const [relativePath, setRelativePath] = useState('')
  const [revision, setRevision] = useState(0)
  const [transfer, setTransfer] = useState<PendingTransfer | null>(null)
  const [fileDraft, setFileDraft] = useState<FileDraft | null>(null)

  const sourceDeviceId = connection?.deviceId
  const taskSessions = sessions.filter(item => !item.handoff)
  const session = taskSessions.find(item => item.id === selectedSession)
  const activeSessionId = session?.id
  const pendingTransfer = transfer?.sessionId === selectedSession ? transfer : null
  const task = pendingTransfer?.task ?? latestSessionTask
  const taskDevice = devices.find(device => device.id === task?.targetDeviceId)
  const copyName = pendingTransfer?.name ?? ''
  const canAddMembers = Boolean(session && sourceDeviceId && (!session.creatorId || session.creatorId === sourceDeviceId))
  const memberIds = new Set(session?.memberDeviceIds)
  const availableMembers = canAddMembers ? devices.filter(device => device.id !== sourceDeviceId && !memberIds.has(device.id) && device.online) : []
  const newMember = useDeviceChoice(selectedSession, availableMembers)
  const executionDevices = devices.filter(device =>
    (device.platform === 'windows' || device.platform === 'android')
    && (session && (canAddMembers || memberIds.has(device.id)))
    && (operation !== 'device.info' || device.id !== sourceDeviceId)
    && device.capabilities.includes(operation),
  )
  const workspaceIds = [...new Set(executionDevices.flatMap(device => device.workspaceIds))].sort()
  const workspaceId = workspaceIds.includes(selectedWorkspace) ? selectedWorkspace : workspaceIds.length === 1 ? workspaceIds[0] : ''
  const candidates = executionDevices.filter(device => operation === 'device.info' || device.workspaceIds.includes(workspaceId))
  const members = candidates.filter(device => memberIds.has(device.id))
  const execution = useDeviceChoice(`${selectedSession}|${operation}|${selectedWorkspace}`, candidates,
    candidates.length === 1 ? candidates[0] : members.length === 1 ? members[0] : undefined)
  const selectedDevice = execution.device
  const readResult = task?.operation === 'files.read' && task.status === 'succeeded' ? task.result : undefined
  const fileName = typeof readResult?.relativePath === 'string' ? readResult.relativePath.split('/').pop() ?? '' : ''
  const copyDevices = readResult ? devices.filter(device =>
    device.id !== task?.targetDeviceId && (canAddMembers || memberIds.has(device.id)) &&
    (device.platform === 'android' || device.platform === 'windows') &&
    device.capabilities.includes('files.write') && device.workspaceIds.includes(inboxWorkspace(device)),
  ) : []
  const recipient = useDeviceChoice(`${selectedSession}|${task?.id ?? ''}`, copyDevices, copyDevices.length === 1 ? copyDevices[0] : undefined)
  const copyDevice = recipient.device

  const editTransfer = (name = copyName): void => {
    if (!session || !task || !readResult) return
    setTransfer({ sessionId: session.id, task, name })
  }

  const editableDevice = readResult && devices.find(device => device.id === task?.targetDeviceId &&
    device.capabilities.includes('files.replace') && typeof readResult.workspaceId === 'string' && device.workspaceIds.includes(readResult.workspaceId))
  const draftDevice = fileDraft && devices.find(device => device.id === fileDraft.deviceId &&
    device.capabilities.includes('files.replace') && device.workspaceIds.includes(fileDraft.workspaceId))
  const draftPending = fileDraft?.requestId && latestSessionTask?.requestId === fileDraft.requestId &&
    latestSessionTask.operation === 'files.replace' && ['waiting', 'queued', 'running'].includes(latestSessionTask.status)
  const pendingFileTaskId = draftPending ? latestSessionTask.id : undefined
  const draftConflict = fileDraft?.conflicted === true
  const draftBytes = fileDraft ? companionTextSize(fileDraft.content) : 0
  const draftBase = fileDraft && task?.targetDeviceId === fileDraft.deviceId &&
    readResult?.workspaceId === fileDraft.workspaceId && readResult.relativePath === fileDraft.relativePath &&
    typeof readResult.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(readResult.sha256) &&
    readResult.sha256 !== fileDraft.expectedSha256 && typeof readResult.content === 'string'
      ? { sha256: readResult.sha256, content: readResult.content } : null

  const refresh = useCallback(async (state: CompanionConnection, active: () => boolean = () => true): Promise<void> => {
    await companion.keepAlive()
    const [nextDevices, listedSessions] = await Promise.all([companion.devices(), companion.sessions()])
    if (!active()) return
    const taskSessions = listedSessions.filter(item => !item.handoff)
    if (taskSessions.length === 0) taskSessions.push(await companion.createSession('本地协同任务', state.deviceId))
    if (!active()) return
    setDevices(panelDevices(nextDevices))
    setSessions([...taskSessions, ...listedSessions.filter(item => item.handoff)])
    // 仅首次进入时默认选择。刷新丢失原会话时，旧文件不能沿用另一会话的收件设备。
    setSelectedSession(previous => previous || taskSessions[0].id)
    setConnected(true)
    setConnectionError('')
  }, [])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const state = await companion.status()
        if (!active || !state) return
        setEndpoint(state.endpoint)
        setConnection(state)
        await refresh(state, () => active)
      } catch (cause) {
        if (active) setConnectionError(describeError(cause, '恢复互联连接失败'))
      } finally {
        if (active) setInitializing(false)
      }
    })()
    return () => { active = false }
  }, [refresh])

  useEffect(() => {
    if (!connection || initializing || busy) return
    let active = true
    let timer: number
    const probe = async (): Promise<void> => {
      try {
        await refresh(connection, () => active)
      } catch (cause) {
        if (active) {
          setConnected(false)
          setConnectionError(describeError(cause, '协同连接中断，正在重试'))
        }
      }
      if (active) timer = window.setTimeout(() => { void probe() }, 10_000)
    }
    timer = window.setTimeout(() => { void probe() }, connected ? 10_000 : 3_000)
    return () => { active = false; window.clearTimeout(timer) }
  }, [busy, connected, connection, initializing, refresh])

  useEffect(() => {
    if (!connection || !activeSessionId || busy || !connected) return
    let active = true
    let timer: number | undefined
    const poll = async (): Promise<void> => {
      let delay = 3_000
      try {
        const snapshot = await companion.sessionSnapshot(activeSessionId, { limit: 1 })
        const taskId = pendingFileTaskId ?? latestTask(snapshot.tasks)?.id
        const detail = taskId ? await companion.task(taskId) : null
        if (!active) return
        setTask(detail)
        if (detail?.operation === 'files.replace') {
          setFileDraft(current => {
            if (!current?.requestId || current.requestId !== detail.requestId) return current
            if (detail.status === 'succeeded') return null
            if (detail.error?.code === 'FILE_CHANGED' && !current.conflicted) return { ...current, conflicted: true }
            return current
          })
        }
        if (detail && (detail.status === 'waiting' || detail.status === 'queued' || detail.status === 'running')) delay = 1_000
        setConnectionError('')
      } catch (cause) {
        if (!active) return
        setConnectionError(describeError(cause, '恢复会话任务失败'))
      }
      if (active) timer = window.setTimeout(() => { void poll() }, delay)
    }
    void poll()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [busy, connected, connection, activeSessionId, pendingFileTaskId, revision])

  const connect = async (): Promise<void> => {
    setBusy(true)
    setError('')
    setConnectError('')
    setConnectionError('')
    let registered = false
    try {
      const state = await companion.connect(endpoint, token)
      registered = true
      const changed = state.deviceId !== sourceDeviceId || state.endpoint !== connection?.endpoint
      setEndpoint(state.endpoint)
      setToken('')
      if (changed) {
        setDevices([])
        setSessions([])
        setSelectedSession('')
        setSelectedWorkspace('')
        setTask(null)
        setTransfer(null)
        setFileDraft(null)
      }
      setConnection(state)
      await refresh(state)
    } catch (cause) {
      setConnected(false)
      const message = describeError(cause, '连接失败')
      if (registered) setConnectionError(message)
      else setConnectError(message)
    } finally {
      setBusy(false)
    }
  }

  const reload = async (): Promise<void> => {
    if (!connection) return
    setBusy(true)
    setError('')
    try {
      await refresh(connection)
      setRevision(previous => previous + 1)
    } catch (cause) {
      setConnected(false)
      setConnectionError(describeError(cause, '刷新协同状态失败'))
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async (): Promise<void> => {
    if (initializing) return
    setBusy(true)
    setConnectError('')
    setConnectionError('')
    try {
      await companion.disconnect()
      setConnection(null)
      setConnected(false)
      setDevices([])
      setSessions([])
      setSelectedSession('')
      setTask(null)
      setTransfer(null)
      setFileDraft(null)
    } catch (cause) {
      setConnectionError(describeError(cause, '断开连接失败'))
    } finally {
      setBusy(false)
    }
  }

  const toggleWorkspace = async (): Promise<void> => {
    if (!connection) return
    setBusy(true)
    setConnectionError('')
    try {
      const enabled = await companion.setHarnessWorkspace(!connection.harnessWorkspaceEnabled)
      const state = { ...connection, harnessWorkspaceEnabled: enabled, harnessWorkspaceWriteEnabled: enabled && connection.harnessWorkspaceWriteEnabled }
      setConnection(state)
      await refresh(state)
    } catch (cause) {
      setConnectionError(describeError(cause, '无法更改工作区共享设置'))
    } finally {
      setBusy(false)
    }
  }

  const toggleWorkspaceWrite = async (): Promise<void> => {
    if (!connection?.harnessWorkspaceEnabled) return
    setBusy(true)
    setConnectionError('')
    try {
      const enabled = await companion.setHarnessWorkspaceWrite(!connection.harnessWorkspaceWriteEnabled)
      const state = { ...connection, harnessWorkspaceWriteEnabled: enabled }
      setConnection(state)
      await refresh(state)
    } catch (cause) {
      setConnectionError(describeError(cause, '无法更改工作区共享设置'))
    } finally {
      setBusy(false)
    }
  }

  const includeDevice = async (target: CompanionDevice, selected: CompanionSession): Promise<void> => {
    if (!memberIds.has(target.id) && canAddMembers && target.id !== sourceDeviceId) {
      const updated = await companion.addSessionMembers(selected.id, [target.id])
      setSessions(previous => previous.map(item => item.id === updated.id ? updated : item))
    }
  }

  const addMember = async (): Promise<void> => {
    const device = newMember.device
    if (!session || !device) return
    setBusy(true)
    setError('')
    try {
      await includeDevice(device, session)
      newMember.reset()
    } catch (cause) {
      setError(describeError(cause, '无法添加会话设备'))
    } finally {
      setBusy(false)
    }
  }

  const createTask = async (): Promise<void> => {
    if (!connected || !session || !selectedDevice || !sourceDeviceId) return
    setBusy(true)
    setError('')
    try {
      await includeDevice(selectedDevice, session)
      const input = {
        requestId: newCompanionRequestId(),
        sourceDeviceId,
        sessionId: session.id,
        targetDeviceId: selectedDevice.id,
      }
      const result = await companion.createTask(operation === 'device.info' ? { ...input, operation }
        : { ...input, operation, payload: { workspaceId, relativePath } })
      setTransfer(null)
      setTask(result)
    } catch (cause) {
      setError(describeError(cause, '创建任务失败'))
    } finally {
      setBusy(false)
    }
  }

  const editFile = (): void => {
    if (!editableDevice || typeof readResult?.content !== 'string' || typeof readResult.workspaceId !== 'string' ||
      typeof readResult.relativePath !== 'string' || typeof readResult.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(readResult.sha256)) return
    setFileDraft({ deviceId: editableDevice.id, workspaceId: readResult.workspaceId, relativePath: readResult.relativePath,
      expectedSha256: readResult.sha256, original: readResult.content, content: readResult.content })
  }

  const saveFile = async (): Promise<void> => {
    if (!connected || !session || !sourceDeviceId || !fileDraft || !draftDevice?.online || draftPending || draftConflict) return
    setBusy(true)
    setError('')
    try {
      const { workspaceId, relativePath, content, expectedSha256, deviceId } = fileDraft
      const sha256 = await companionFileDigest(content, expectedSha256)
      const requestId = fileDraft.requestId ?? newCompanionRequestId()
      setFileDraft({ ...fileDraft, requestId })
      const reply = await companion.createTask({ requestId, sourceDeviceId, sessionId: session.id, targetDeviceId: deviceId,
        operation: 'files.replace', payload: { workspaceId, relativePath, content, sha256, expectedSha256 } })
      setTask(reply)
      if (reply.status === 'succeeded') setFileDraft(null)
      if (reply.error?.code === 'FILE_CHANGED') setFileDraft({ ...fileDraft, requestId, conflicted: true })
    } catch (cause) {
      setError(describeError(cause, '更新工作区文件失败'))
    } finally {
      setBusy(false)
    }
  }

  const sendFile = async (): Promise<void> => {
    if (!connected || !session || !sourceDeviceId || !copyDevice || typeof readResult?.content !== 'string' || typeof readResult.sha256 !== 'string') return
    setBusy(true)
    setError('')
    try {
      await includeDevice(copyDevice, session)
      setTask(await companion.createTask({
        requestId: newCompanionRequestId(),
        sourceDeviceId,
        sessionId: session.id,
        operation: 'files.write',
        targetDeviceId: copyDevice.id,
        payload: { workspaceId: inboxWorkspace(copyDevice), relativePath: copyName || fileName, content: readResult.content, sha256: readResult.sha256 },
      }))
      setTransfer(null)
    } catch (cause) {
      setError(describeError(cause, '发送文件失败'))
    } finally {
      setBusy(false)
    }
  }

  const inboxFile = task?.status === 'succeeded' && task.targetDeviceId === sourceDeviceId &&
    task.result?.workspaceId === 'android-private' && typeof task.result.relativePath === 'string'
    ? task.result.relativePath : ''

  const shareInboxFile = async (): Promise<void> => {
    try {
      await companion.shareInboxFile(inboxFile)
    } catch (cause) {
      setError(describeError(cause, '分享收件文件失败'))
    }
  }

  return (
    <div className="screen companion-screen">
      <div className="screen-heading management-heading">
        <div><h1>{t('设备协同')}</h1></div>
        <button className="icon-button" type="button" aria-label={t('返回')} onClick={onBack}><ArrowLeft size={19} /></button>
      </div>
      <section className="settings-section companion-card">
        <div className="companion-heading">
          <div><h2>{t('连接本地协同服务')}</h2><p>{t('输入协同服务地址和登记凭据。设备登记后可直接重连。')}</p></div>
          <span className={connected ? 'companion-status companion-status-success' : 'companion-status'}>{connected ? t('已连接') : t('未连接')}</span>
        </div>
        <label className="companion-label" htmlFor="companion-endpoint">{t('服务地址')}</label>
        <input id="companion-endpoint" className="companion-input" value={endpoint} onChange={event => setEndpoint(event.target.value.slice(0, 240))} placeholder={companion.defaultEndpoint} disabled={initializing || busy} />
        <label className="companion-label" htmlFor="companion-token">{t('服务凭据')}</label>
        <input id="companion-token" className="companion-input" type="password" autoComplete="off" value={token} onChange={event => setToken(event.target.value.slice(0, 256))} disabled={initializing || busy} />
        <div className="button-row">
          <button className="button button-primary" type="button" onClick={() => void connect()} disabled={initializing || busy}>{busy ? <Loader2 className="spin" size={17} /> : <Cable size={17} />}{t('连接并读取设备')}</button>
          <button className="button button-secondary" type="button" onClick={() => void reload()} disabled={initializing || busy || !connection}><RefreshCw size={17} />{t('刷新')}</button>
          {connection && <button className="button button-secondary" type="button" disabled={initializing || busy} onClick={() => void disconnect()}>{t('断开协同连接')}</button>}
        </div>
        {connected && connection && connection.endpoint !== endpoint.trim() && <p className="settings-note">{t('当前连接地址 {0}', connection.endpoint)}</p>}
        {(connectError || connectionError) && <p className="inline-error" role="alert"><CircleAlert size={16} />{connectError || connectionError}</p>}
      </section>
      <section className="settings-section companion-card">
        <div className="companion-heading"><div><h2>{t('已登记设备')}</h2></div></div>
        {companion.isAndroid && connection && <div>
          <label className="companion-label"><input type="checkbox" checked={connection.harnessWorkspaceEnabled ?? false} onChange={() => void toggleWorkspace()} disabled={busy} /> {t('共享手机的 DSH 工作区')}</label>
          <p>{t('会话内设备可读取手机工作区中的文本文件。')}</p>
          {connection.harnessWorkspaceEnabled && <label className="companion-label">
            <input type="checkbox" checked={connection.harnessWorkspaceWriteEnabled ?? false} onChange={() => void toggleWorkspaceWrite()} disabled={busy} /> {t('允许修改手机工作区中的现有文本文件')}
          </label>}
        </div>}
        <div className="companion-device-list">
          {devices.length === 0 ? <p className="companion-empty">{t('连接后显示手机和电脑。')}</p> : devices.map(device => (
            <div className="companion-device" key={device.id}>
              <span className="device-icon">{device.platform === 'android' ? <Smartphone size={17} /> : <Laptop size={17} />}</span>
              <div><strong>{deviceName(device)}</strong><span>{platformLabel(device.platform)}{device.id === sourceDeviceId ? ` · ${t('此设备')}` : ''}</span></div>
              <span className={connected && device.online ? 'status-dot online' : 'status-dot'}>{connected && device.online ? t('在线') : t('离线')}</span>
            </div>
          ))}
        </div>
      </section>
      {sourceDeviceId && <CompanionHandoff key={sourceDeviceId} deviceId={sourceDeviceId} connected={connected}
        devices={devices.map(device => ({ ...device, name: deviceName(device) }))} sessions={sessions} />}
      <section className="settings-section companion-card">
        <div className="companion-heading"><div><h2>{t('协同任务')}</h2></div></div>
        <label className="companion-label" htmlFor="companion-session">{t('会话')}</label>
        <select id="companion-session" className="companion-input" disabled={busy} value={activeSessionId ?? ''} onChange={event => {
          setTask(null)
          setTransfer(null)
          setFileDraft(null)
          setSelectedSession(event.target.value)
        }}>
          <option value="">{t('选择会话')}</option>
          {taskSessions.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        {selectedSession && !session && <p className="inline-error" role="alert">{t('原会话已不可用，请重新选择。')}</p>}
        {session && <p>{t('会话设备')} · {devices.filter(device => memberIds.has(device.id) || device.id === sourceDeviceId).map(deviceName).join('、')}</p>}
        {availableMembers.length > 0 && <div className="button-row">
          <select className="companion-input" aria-label={t('选择要加入会话的设备')} disabled={busy} value={newMember.device?.shortId ?? ''} onChange={event => newMember.select(event.target.value)}>
            <option value="">{t('选择要加入会话的设备')}</option>
            {availableMembers.map(device => <option key={device.id} value={device.shortId}>{deviceLabel(device)}</option>)}
          </select>
          <button className="button button-secondary" type="button" disabled={busy || !connected || !newMember.device} onClick={() => void addMember()}>{t('添加会话设备')}</button>
        </div>}
        <label className="companion-label" htmlFor="companion-operation">{t('操作')}</label>
        <select id="companion-operation" className="companion-input" disabled={busy} value={operation} onChange={event => setOperation(event.target.value as Operation)}>
          <option value="device.info">{t('读取设备状态')}</option>
          <option value="files.list">{t('列出工作区文件')}</option>
          <option value="files.read">{t('读取工作区文件')}</option>
        </select>
        {operation !== 'device.info' && <>
          <label className="companion-label" htmlFor="companion-workspace">{t('工作区')}</label>
          <select id="companion-workspace" className="companion-input" disabled={busy} value={workspaceId} onChange={event => setSelectedWorkspace(event.target.value)}>
            <option value="">{t('请选择工作区')}</option>
            {workspaceIds.map(id => <option key={id} value={id}>{id === 'android-private' ? t('手机收件区') : id === 'windows-inbox' ? t('电脑收件区') : id === 'harness-default' ? t('手机 DSH 工作区') : id}</option>)}
          </select>
          <label className="companion-label" htmlFor="companion-relative-path">{t('相对路径')}</label>
          <input id="companion-relative-path" className="companion-input" disabled={busy} value={relativePath} onChange={event => setRelativePath(event.target.value.slice(0, 240))} placeholder={operation === 'files.list' ? t('留空表示工作区根目录') : 'reports/report.txt'} />
        </>}
        {candidates.length > 0 && <>
          <label className="companion-label" htmlFor="companion-target">{t('执行设备')}</label>
          <select id="companion-target" className="companion-input" disabled={busy || (candidates.length === 1 && !!selectedDevice)} value={selectedDevice?.shortId ?? ''} onChange={event => execution.select(event.target.value)}>
            <option value="">{t('请选择执行设备')}</option>
            {candidates.map(device => <option key={device.id} value={device.shortId}>{deviceLabel(device)}</option>)}
          </select>
          {execution.missing && <p className="inline-error" role="alert">{t('原执行设备已不可用，请重新选择。')}</p>}
        </>}
        {connected && session && candidates.length === 0 && (operation === 'device.info' || workspaceId) && <p>{t('当前会话没有可用的执行设备。')}</p>}
        {selectedDevice && selectedDevice.id !== sourceDeviceId && !memberIds.has(selectedDevice.id) && <p>{t('执行时会将此设备加入会话。')}</p>}
        <div className="button-row">
          <button className="button button-primary" type="button" onClick={() => void createTask()} disabled={busy || !connected || !session || !selectedDevice || (operation === 'files.read' && !relativePath)}><Send size={17} />{t('运行协同任务')}</button>
        </div>
        {error && <p className="inline-error" role="alert"><CircleAlert size={16} />{error}</p>}
        {session && task && <>
          <div className="task-summary">
            <div>
              <strong>{taskLabel(task.operation)}</strong>
              <span>{taskDevice ? deviceName(taskDevice) : t('等待设备')} · {t(TASK_STATUS[task.status])}{task.status === 'running' && task.progress !== undefined ? ` · ${task.progress}%` : ''}</span>
            </div>
            {task.status === 'succeeded' ? <CheckCircle2 className="task-success" size={20} /> : task.status === 'failed' || task.status === 'canceled' ? <XCircle className="task-failed" size={20} /> : <Loader2 className="spin" size={20} />}
          </div>
          {task.status === 'failed' && <p className="inline-error">{describeError(task.error, '任务执行失败')}</p>}
          <TaskResult task={task} />
          {editableDevice && !fileDraft && typeof readResult?.sha256 === 'string' && <button className="button button-secondary" type="button" disabled={busy || !connected} onClick={editFile}>{t('编辑原文件')}</button>}
          {readResult && (copyDevices.length > 0 || recipient.missing) && <div className="companion-transfer">
            <label className="companion-label" htmlFor="companion-copy-device">{t('发送到收件区')}</label>
            <select id="companion-copy-device" className="companion-input" disabled={busy || !copyDevices.length} value={copyDevice?.shortId ?? ''} onFocus={() => editTransfer()} onChange={event => {
              recipient.select(event.target.value)
              editTransfer()
            }}>
              <option value="">{t('选择收件设备')}</option>
              {copyDevices.map(device => <option key={device.id} value={device.shortId}>{deviceLabel(device)}</option>)}
            </select>
            <label className="companion-label" htmlFor="companion-copy-name">{t('收件文件名')}</label>
            <input id="companion-copy-name" className="companion-input" disabled={busy} value={copyName} placeholder={fileName} maxLength={100} onFocus={() => editTransfer()} onChange={event => editTransfer(event.target.value)} />
            {recipient.missing && <p className="inline-error" role="alert">{t('原收件设备已不可用，请重新选择。')}</p>}
            {copyDevice && <p id="companion-copy-preview" role="status">{t('请确认收件设备：{0}', deviceLabel(copyDevice, true))}</p>}
            <button className="button button-secondary" type="button" aria-describedby={copyDevice ? 'companion-copy-preview' : undefined} disabled={busy || !connected || !copyDevice || !(copyName || fileName)} onClick={() => void sendFile()}><Send size={16} />{t('发送文件')}</button>
          </div>}
          {pendingTransfer && <button className="button button-secondary" type="button" disabled={busy} onClick={() => { setTransfer(null); recipient.reset() }}>{t('取消')}</button>}
          {companion.isAndroid && inboxFile && <button className="button button-secondary" type="button" disabled={busy} onClick={() => void shareInboxFile()}>{t('分享收件文件')}</button>}
        </>}
        {fileDraft && <div className="companion-transfer companion-file-editor">
          <label className="companion-label" htmlFor="companion-edit-content">{t('编辑原文件')} · {fileDraft.relativePath}</label>
          <textarea className="companion-input" id="companion-edit-content" rows={7} maxLength={64 * 1024}
            disabled={busy || Boolean(draftPending)} value={fileDraft.content}
            onChange={event => setFileDraft({ ...fileDraft, content: event.target.value, requestId: draftConflict ? fileDraft.requestId : undefined })} />
          <p>{draftDevice ? deviceName(draftDevice) : t('原执行设备已不可用，请重新选择。')} · {fileDraft.workspaceId}</p>
          <div className="button-row">
            <button className="button button-primary" type="button" disabled={busy || !connected || !session || !draftDevice?.online || Boolean(draftPending || draftConflict) || draftBytes > 64 * 1024 || fileDraft.content === fileDraft.original}
              onClick={() => void saveFile()}>{t('保存修改')}</button>
            <button className="button button-secondary" type="button" disabled={busy || Boolean(draftPending)} onClick={() => setFileDraft(null)}>{t('关闭编辑')}</button>
          </div>
          {draftConflict && task?.error?.code !== 'FILE_CHANGED' && <p className="inline-error">{t('原文件已变更。草稿仍在，请重新读取后合并修改。')}</p>}
          {draftConflict && draftBase && <button className="button button-secondary" type="button" disabled={busy} onClick={() => setFileDraft({
            ...fileDraft, original: draftBase.content, expectedSha256: draftBase.sha256, conflicted: false, requestId: undefined,
          })}>{t('以最新版为基准并保留草稿')}</button>}
          {draftBytes > 64 * 1024 && <p className="inline-error">{t('文件超过 64 KiB，请缩短后保存。')}</p>}
        </div>}
      </section>
      <section className="companion-note"><FileText size={17} /><span>{t('文件来源由设备、工作区、相对路径和摘要标识。')}</span></section>
    </div>
  )
}

function inboxWorkspace(device: CompanionDevice): string {
  return device.platform === 'android' ? 'android-private' : 'windows-inbox'
}
