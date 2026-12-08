import { useSyncExternalStore } from 'react'

/**
 * 界面动效与鲸鱼娘互动偏好。
 *
 * 默认开启（`rich`），让深海极光氛围、流光高光与鲸鱼娘互动彩蛋开箱可见；
 * 切到 `minimal` 时立刻落到 `<html data-effects="minimal">`，由 CSS 统一关闭装饰动效，
 * 兼顾偏好极简或旧机省电的用户。同时仍受系统 `prefers-reduced-motion: reduce` 约束。
 */
export type VisualEffectsMode = 'rich' | 'minimal'

export const VISUAL_EFFECTS_STORAGE_KEY = 'dsh-mobile-visual-effects-v1'
export const DEFAULT_VISUAL_EFFECTS: VisualEffectsMode = 'rich'

const VISUAL_EFFECTS_EVENT = 'dsh-visual-effects-change'

export function isVisualEffectsMode(value: unknown): value is VisualEffectsMode {
  return value === 'rich' || value === 'minimal'
}

export function readVisualEffects(): VisualEffectsMode {
  try {
    const stored = window.localStorage.getItem(VISUAL_EFFECTS_STORAGE_KEY)
    return isVisualEffectsMode(stored) ? stored : DEFAULT_VISUAL_EFFECTS
  } catch {
    return DEFAULT_VISUAL_EFFECTS
  }
}

export function applyVisualEffects(mode: VisualEffectsMode = readVisualEffects()): VisualEffectsMode {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.effects = mode
  }
  return mode
}

export function saveVisualEffects(mode: VisualEffectsMode): boolean {
  if (!isVisualEffectsMode(mode)) return false
  try {
    window.localStorage.setItem(VISUAL_EFFECTS_STORAGE_KEY, mode)
  } catch {
    return false
  }
  applyVisualEffects(mode)
  window.dispatchEvent(new Event(VISUAL_EFFECTS_EVENT))
  return true
}

function subscribe(listener: () => void): () => void {
  const onStorage = () => {
    applyVisualEffects(readVisualEffects())
    listener()
  }
  window.addEventListener(VISUAL_EFFECTS_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(VISUAL_EFFECTS_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useVisualEffects(): VisualEffectsMode {
  return useSyncExternalStore(subscribe, readVisualEffects, () => DEFAULT_VISUAL_EFFECTS)
}
