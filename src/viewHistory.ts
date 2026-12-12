/** 仅用于恢复有未保存输入的页面；旧版或来源不明的历史记录可能没有位置。 */
export function historyIndex(state: unknown): number | null {
  if (!state || typeof state !== 'object' || !('dshIndex' in state)) return null
  const index = state.dshIndex
  return typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 && index < Number.MAX_SAFE_INTEGER ? index : null
}
