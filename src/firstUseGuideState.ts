export const NOVICE_GUIDE_DISMISSED_KEY = 'dsh-mobile-novice-guide-dismissed-v1'
export const FIRST_USE_COMPLETED_KEY = 'dsh-mobile-first-use-completed-v1'

const guideStateListeners = new Set<() => void>()

function notifyGuideState(): void {
  for (const listener of guideStateListeners) {
    try {
      listener()
    } catch {
      // 忽略单个监听异常，避免影响其余组件刷新。
    }
  }
}

export function subscribeFirstUseGuideState(listener: () => void): () => void {
  guideStateListeners.add(listener)
  return () => { guideStateListeners.delete(listener) }
}

export function readNoviceGuideDismissed(): boolean {
  try {
    return window.localStorage.getItem(NOVICE_GUIDE_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

export function writeNoviceGuideDismissed(dismissed: boolean): void {
  try {
    if (dismissed) window.localStorage.setItem(NOVICE_GUIDE_DISMISSED_KEY, '1')
    else window.localStorage.removeItem(NOVICE_GUIDE_DISMISSED_KEY)
  } catch {
    // 受限存储下仅保留本次会话内状态。
  }
  notifyGuideState()
}

export function readFirstUseCompleted(): boolean {
  try {
    return window.localStorage.getItem(FIRST_USE_COMPLETED_KEY) === '1'
  } catch {
    return false
  }
}

export function markFirstUseCompleted(): void {
  if (readFirstUseCompleted()) return
  try {
    window.localStorage.setItem(FIRST_USE_COMPLETED_KEY, '1')
  } catch {
    // 受限存储下忽略。
  }
  notifyGuideState()
}
