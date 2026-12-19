import { describe, expect, it } from 'vitest'
import {
  APP_VIEWS, SETTINGS_HOME_ENTRIES, SETTINGS_PAGE_META, isSettingsView, matchesSettingsHomeQuery, settingsPageOf, settingsPath,
} from './settingsDirectory'

describe('设置登记表', () => {
  it('视图和入口标识唯一，所有页面都有直达入口且能从历史状态反查', () => {
    expect(new Set(APP_VIEWS).size).toBe(APP_VIEWS.length)
    expect(new Set(SETTINGS_HOME_ENTRIES.map(entry => entry.id)).size).toBe(SETTINGS_HOME_ENTRIES.length)
    for (const [page, meta] of Object.entries(SETTINGS_PAGE_META)) {
      expect(APP_VIEWS).toContain(meta.view)
      expect(isSettingsView(meta.view)).toBe(true)
      expect(settingsPageOf(meta.view)).toBe(page)
      const entries = SETTINGS_HOME_ENTRIES.filter(entry => entry.target.kind === 'page' && entry.target.page === page)
      expect(entries, page).toHaveLength(1)
      const [entry] = entries
      expect(matchesSettingsHomeQuery(entry, meta.title), page).toBe(true)
      if (meta.parent) {
        expect(entry.subEntry, page).toBe(true)
        expect(entry.breadcrumb, page).toBe(SETTINGS_PAGE_META[meta.parent].title)
        expect(SETTINGS_PAGE_META[settingsPath(meta.parent)[0]].parent, page).toBeUndefined()
      }
    }
  })

  it('节点图和录制台各自沿登记的父链返回', () => {
    expect(settingsPath('automation-editor')).toEqual(['automation', 'automation-params', 'automation-library', 'automation-app', 'automation-editor'])
    expect(settingsPath('automation-recorder')).toEqual(['automation', 'automation-params', 'automation-create', 'automation-recorder'])
  })

  it.each([
    ['批量检测', 'models'], ['匹配试运行', 'automation-params'], ['仅重试失败项', 'files'],
    ['外观预览', 'appearance-display'], ['卡片预览', 'appearance-background'], ['同步预览', 'appearance-dsh'],
    ['旧版 下载', 'environment'], ['历史版本 降级', 'environment'], ['ubuntu downgrade', 'environment'],
    ['默认应用 助理', 'runtime-assistant'], ['电源键 唤醒', 'runtime-assistant'],
  ])('搜索操作名「%s」指向对应入口', (query, id) => {
    const matches = SETTINGS_HOME_ENTRIES.filter(entry => matchesSettingsHomeQuery(entry, query))
    expect(matches.map(entry => entry.id)).toEqual([id])
  })

  it('环境摘要可通过功能词定位到反馈页，搜索不改变常驻入口', () => {
    const matches = SETTINGS_HOME_ENTRIES.filter(entry => matchesSettingsHomeQuery(entry, '复制 环境摘要'))
    expect(matches.map(entry => entry.id)).toEqual(['about'])
    expect(matches[0].subEntry).not.toBe(true)
  })
})
