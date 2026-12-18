export interface CompanionDevice {
  id: string
  name: string
  platform: string
  capabilities: string[]
  workspaceIds: string[]
  online: boolean
}

export interface CompanionSession {
  id: string
  title: string
  creatorId?: string
  memberDeviceIds: string[]
  updatedAt?: string
  eventSeq?: number
  handoff?: boolean
}

export interface CompanionHandoffSnapshot {
  turnState: 'idle' | 'running'
  messages: Array<{ role: 'user' | 'assistant'; text: string }>
}

export type CompanionTaskInput = {
  requestId: string
  sourceDeviceId: string
  sessionId: string
  targetDeviceId: string
} & (
  | { operation: 'device.info' | 'dsh.snapshot'; payload?: never }
  | { operation: 'files.list' | 'files.read'; payload: { workspaceId: string; relativePath: string } }
  | { operation: 'files.write'; payload: { workspaceId: string; relativePath: string; content: string; sha256: string } }
  | { operation: 'files.replace'; payload: { workspaceId: string; relativePath: string; content: string; sha256: string; expectedSha256: string } }
  | { operation: 'dsh.prompt'; payload: { text: string } }
)

export interface CompanionSessionSnapshot {
  session: CompanionSession
  tasks: CompanionTask[]
  nextBefore?: string
}

export type CompanionTaskStatus = 'waiting' | 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled'

export interface CompanionTask {
  id: string
  requestId?: string
  sourceDeviceId?: string
  targetDeviceId: string | null
  operation: string
  status: CompanionTaskStatus
  progress?: number
  createdAt?: string
  updatedAt?: string
  waitingReason?: string | null
  result?: Record<string, unknown> | null
  error?: { code: string; message: string } | null
}

export interface CompanionConnection {
  endpoint: string
  deviceId: string
  harnessWorkspaceEnabled?: boolean
  harnessWorkspaceWriteEnabled?: boolean
}
