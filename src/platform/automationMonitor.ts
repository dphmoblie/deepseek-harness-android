export type AutomationSurfaceHost = 'inline' | 'overlay' | 'fullscreen' | 'pip'

export interface AutomationMonitorHit {
  roi?: [number, number, number, number]
  box?: [number, number, number, number]
  click?: [number, number]
  algorithm?: string
  score?: number
  referenceWidth?: number
  referenceHeight?: number
  actualWidth?: number
  actualHeight?: number
  scaleMode?: string
}

export interface AutomationTaskLogEntry {
  atMs: number
  task: string
  node: string
  event: string
  tier: string
  detail: string
  score?: number
}

export interface AutomationMonitorRunState {
  active: boolean
  mode: 'single_task' | 'single_app'
  status: string
  touchLocked: boolean
  packageName?: string
  taskName?: string
  taskIndex?: number
  taskTotal?: number
  activeNode?: string
  focus?: string
  fallbackTier?: string
  jumpBackDepth?: number
  lastHit?: AutomationMonitorHit
  logs: AutomationTaskLogEntry[]
}

export function assertAutomationSurfaceHost(value: unknown): AutomationSurfaceHost {
  if (value === 'inline' || value === 'overlay' || value === 'fullscreen' || value === 'pip') {
    return value
  }
  throw new Error('副屏显示方式无效')
}
