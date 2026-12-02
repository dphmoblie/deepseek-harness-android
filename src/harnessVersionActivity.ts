import { useCallback, useEffect, useState } from 'react'
import type { HarnessProgress, HarnessVersionOperation } from './platform/harnessVersions'
import type { RuntimeBridge } from './platform/types'

export interface HarnessVersionActivity {
  operation: Exclude<HarnessVersionOperation, 'list'>
  startedAt: number
  progress: HarnessProgress | null
}

/** 由应用外壳持有，切换设置页面时继续接收安装进度。 */
export function useHarnessVersionActivity(bridge: RuntimeBridge) {
  const [activity, setActivity] = useState<HarnessVersionActivity | null>(null)
  const onActivityChange = useCallback((operation: HarnessVersionActivity['operation'] | null) => {
    setActivity(operation === null ? null : { operation, startedAt: Date.now(), progress: null })
  }, [])

  useEffect(() => {
    let disposed = false
    const listener = bridge.addHarnessProgressListener(progress => {
      if (disposed) return
      setActivity(current => current?.operation === 'install' ? { ...current, progress } : current)
    })
    void listener.catch(() => undefined)
    return () => {
      disposed = true
      void listener.then(handle => handle.remove()).catch(() => undefined)
    }
  }, [bridge])

  return { activity, onActivityChange }
}
