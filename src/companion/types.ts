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
}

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
}
