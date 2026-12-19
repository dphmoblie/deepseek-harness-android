import { describe, expect, it, vi } from 'vitest'
import { APP_VIEWS } from './settingsDirectory'
import {
  ROOT_VIEW, historyIndex, navDirectionOf, prevViewFromHistoryState, pushViewEntry,
  replaceViewEntry, viewFromHash, viewFromHistoryState,
} from './viewHistory'

describe('外壳视图历史', () => {
  it('地址片段只接受已登记的完整视图名，可省略开头的一个井号', () => {
    for (const view of APP_VIEWS) {
      expect(viewFromHash(`#${view}`)).toBe(view)
      expect(viewFromHash(view)).toBe(view)
    }
    for (const hash of ['', '#', '##files', '#Files', '#%66iles', '#settings/unknown', '#settings?tab=models']) {
      expect(viewFromHash(hash), hash).toBeNull()
    }
  })

  it('当前视图和前序视图独立校验，单个字段损坏不丢失另一个有效视图', () => {
    const badPrevious = { dshView: 'versions-runtime', dshPrevView: '#files' }
    expect(viewFromHistoryState(badPrevious)).toBe('versions-runtime')
    expect(prevViewFromHistoryState(badPrevious)).toBeNull()

    const badCurrent = { dshView: ['settings'], dshPrevView: 'files' }
    expect(viewFromHistoryState(badCurrent)).toBeNull()
    expect(prevViewFromHistoryState(badCurrent)).toBe('files')
  })

  it('历史序号只接受仍可安全递增的非负整数，缺失序号不等同于栈底', () => {
    expect(historyIndex({ dshView: 'files' })).toBeNull()
    expect(historyIndex({ dshIndex: 0 })).toBe(0)
    expect(historyIndex({ dshIndex: Number.MAX_SAFE_INTEGER - 1 })).toBe(Number.MAX_SAFE_INTEGER - 1)
    for (const dshIndex of ['1', -1, 1.5, NaN, Number.MAX_SAFE_INTEGER]) {
      expect(historyIndex({ dshIndex })).toBeNull()
    }
  })

  it('压入时递增序号，替换时只更新视图和前序，回到首页保留路径与查询参数', () => {
    const { history, location } = window
    const originalState: unknown = history.state
    const originalUrl = location.href
    // 记录压入调用，但在原位写入，避免给共享的会话历史留下无法删除的条目。
    const push = vi.spyOn(history, 'pushState').mockImplementation(history.replaceState.bind(history))
    try {
      history.replaceState({ dshView: 'files', dshIndex: 6 }, '', '/shell/index.html?mode=mobile#files')
      pushViewEntry('settings', 'files')
      expect(push).toHaveBeenCalledTimes(1)
      expect(history.state).toStrictEqual({ dshView: 'settings', dshPrevView: 'files', dshIndex: 7 })
      expect(location.hash).toBe('#settings')

      replaceViewEntry('settings-models', 'settings')
      expect(history.state).toStrictEqual({ dshView: 'settings-models', dshPrevView: 'settings', dshIndex: 7 })
      expect(location.hash).toBe('#settings-models')

      replaceViewEntry(ROOT_VIEW)
      expect(history.state).toStrictEqual({ dshView: 'conversation', dshIndex: 7 })
      expect(location.href).toBe(`${location.origin}/shell/index.html?mode=mobile`)
      expect(push).toHaveBeenCalledTimes(1)
    } finally {
      push.mockRestore()
      history.replaceState(originalState, '', originalUrl)
    }
  })

  it('导航方向区分原页、底部标签、同级子页和登记了父级的版本详情页', () => {
    expect(navDirectionOf('settings', 'settings')).toBe('none')
    expect(navDirectionOf(ROOT_VIEW, 'plugins')).toBe('tab')
    expect(navDirectionOf('plugins', 'settings')).toBe('tab')
    expect(navDirectionOf('plugins-import', 'versions')).toBe('forward')
    expect(navDirectionOf('versions', 'versions-runtime')).toBe('forward')
    expect(navDirectionOf('versions-runtime', 'versions')).toBe('back')
    expect(navDirectionOf('settings-automation-app', 'settings-automation-editor')).toBe('forward')
    expect(navDirectionOf('settings-automation-editor', 'settings-automation-app')).toBe('back')
  })
})
