import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginSettings } from './PluginSettings'
import { createBrowserBridge } from '../platform/browser'
import { saveLanguage } from '../i18n'
import type { PluginCatalog, RuntimeState } from '../platform/types'

const runtime: RuntimeState = { phase: 'error', installedVersion: '0.1.10', architecture: 'arm64-v8a', updateAvailable: false, downloadedBytes: 0, totalBytes: 0, runnerAvailable: true }
const catalog: PluginCatalog = { plugins: [
  { id: '@deepseek-ai/dsh-base', file: 'cordis.patch.yml', version: '1.0.0', enabled: true, protected: true, official: true, installed: true, readable: true, children: [] },
  { id: 'example-plugin', file: 'config/plugins.yml', version: '1.0.0', rollback: '0.9.0', enabled: true, protected: false, official: false, installed: true, readable: true, children: [{ id: 'optional', name: 'example-plugin/optional', enabled: true, effectiveEnabled: true, protected: false }] },
] }
function setup(state = runtime, groups: PluginCatalog = catalog) {
  const bridge = { ...createBrowserBridge(), managePlugins: vi.fn().mockResolvedValue(groups), stopRuntime: vi.fn().mockResolvedValue({ ...runtime, phase: 'ready' }) }
  const onGoHome = vi.fn()
  function TestShell({ state }: { state: RuntimeState }) {
    const [importing, setImporting] = useState(false)
    return <PluginSettings bridge={bridge} runtime={state} importing={importing}
      onOpenImport={() => setImporting(true)} onCloseImport={() => setImporting(false)} onGoHome={onGoHome} />
  }
  const { rerender, unmount } = render(<TestShell state={state} />)
  return { ...bridge, onGoHome, unmount, setRuntime: (next: RuntimeState) => rerender(<TestShell state={next} />) }
}
async function openImport(): Promise<HTMLElement> {
  await waitFor(() => expect(screen.getByRole('button', { name: '导入插件' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: '导入插件' }))
  return screen.findByRole('button', { name: '导入' })
}
beforeEach(async () => {
  window.localStorage.clear()
  await saveLanguage('zh-CN')
})
describe('应用外层插件管理', () => {
  it('Harness 错误状态下仍可展开文件和禁用子插件', async () => {
    const bridge = setup()
    const summary = await screen.findByText('example-plugin')
    fireEvent.click(summary)
    expect(screen.getByRole('region', { name: '官方插件' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '第三方插件' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '禁用子插件 optional' }))
    await waitFor(() => expect(bridge.managePlugins).toHaveBeenCalledWith({ operation: 'child', id: 'example-plugin', childId: 'optional', enabled: false }))
    expect(await screen.findByText('插件设置已保存，下次启动时生效')).toBeInTheDocument()
  })
  it('运行中仍能搜索，首页停止完成后才允许修改', async () => {
    const bridge = setup({ ...runtime, phase: 'running' })
    const toggle = await screen.findByRole('button', { name: /禁用插件包.*example-plugin/ })
    expect(screen.getByRole('searchbox', { name: '搜索插件' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '导入插件' })).toBeDisabled()
    expect(toggle).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '前往首页停止' }))
    expect(bridge.onGoHome).toHaveBeenCalledOnce()
    expect(bridge.stopRuntime).not.toHaveBeenCalled()
    bridge.setRuntime({ ...runtime, phase: 'stopping' })
    expect(toggle).toBeDisabled()
    bridge.setRuntime({ ...runtime, phase: 'ready' })
    expect(toggle).toBeEnabled()
    fireEvent.click(toggle)
    await waitFor(() => expect(bridge.managePlugins).toHaveBeenCalledWith({ operation: 'enable', id: 'example-plugin', enabled: false }))
  })
  it('提供应急入口，禁用第三方插件并保留官方包', async () => {
    const bridge = setup()
    await screen.findByText('example-plugin')
    fireEvent.click(screen.getByRole('button', { name: '更多插件操作' }))
    const button = screen.getByRole('button', { name: '禁用全部第三方插件' })
    fireEvent.click(button)
    expect(screen.getByText('要禁用全部第三方插件吗？')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '禁用' }))
    await waitFor(() => expect(bridge.managePlugins).toHaveBeenCalledWith({ operation: 'disable' }))
    expect(await screen.findByText('第三方插件已全部禁用，下次启动时生效')).toBeInTheDocument()
  })
  it('更新失败后显示受控错误，保留列表并允许重试', async () => {
    const bridge = setup()
    fireEvent.click(await screen.findByText('example-plugin'))
    bridge.managePlugins.mockRejectedValueOnce({ code: 'PLUGIN_UPDATE_FAILED', message: 'private debug details' })
    const update = screen.getAllByRole('button', { name: '更新所属插件包' }).find(button => !(button as HTMLButtonElement).disabled)!
    fireEvent.click(update)
    expect(await screen.findByRole('alert')).toHaveTextContent('已保留原版本')
    expect(screen.queryByText('private debug details')).not.toBeInTheDocument()
    fireEvent.click(update)
    expect(await screen.findByText('插件包已更新，下次启动时生效')).toBeInTheDocument()
  })
  it('插件数据无法重建硬链接时说明旧版仍在，不显示访客路径', async () => {
    const bridge = setup()
    fireEvent.click(await screen.findByText('example-plugin'))
    bridge.managePlugins.mockRejectedValueOnce({ code: 'PLUGIN_DATA_HARDLINK_UNSUPPORTED', message: 'EACCES /private/data' })
    fireEvent.click(screen.getAllByRole('button', { name: '更新所属插件包' }).find(button => !(button as HTMLButtonElement).disabled)!)
    const message = await screen.findByRole('alert')
    expect(message).toHaveTextContent('设备无法保留插件数据的硬链接，已停止更新并保留原版本')
    expect(message).not.toHaveTextContent('/private/data')
  })
  it('英文界面翻译管理操作', async () => {
    await saveLanguage('en')
    setup()
    fireEvent.click(await screen.findByText('example-plugin'))
    expect(screen.getByRole('heading', { name: 'Official plugins' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /disable.*optional/i })).toBeInTheDocument()
  })
  it('显示运行时更新后的插件迁移结果', async () => {
    setup(runtime, {
      ...catalog,
      recovery: { status: 'partial', restored: 1, relinked: 2, missing: 1, failed: 0, refused: 0 },
    })
    expect(await screen.findByText('插件已部分恢复')).toBeInTheDocument()
    expect(screen.getByText('已恢复 1 个配置、重新链接 2 个插件。 缺失 1 个，失败 0 个，拒绝 0 个。')).toBeInTheDocument()
  })
})
describe('插件导入与回滚', () => {
  it('按包名导入：来源为空时按钮禁用，成功后提示并清空输入', async () => {
    const bridge = setup()
    expect(screen.queryByRole('textbox', { name: '插件来源' })).not.toBeInTheDocument()
    const button = await openImport()
    expect(button).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: '插件来源' }), { target: { value: 'dsh-plugin-example' } })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await waitFor(() => expect(bridge.managePlugins).toHaveBeenCalledWith({ operation: 'import', source: 'dsh-plugin-example' }))
    expect(await screen.findByText('插件已导入，下次启动时生效')).toBeInTheDocument()
    // 成功后清空：同一条来源再点一次会命中既有安装，留着输入更容易被误解成"装了两遍"。
    expect(screen.getByRole('textbox', { name: '插件来源' })).toHaveValue('')
  })
  it('地址形态可带期望包名，随请求一起送给原生', async () => {
    const bridge = setup()
    const button = await openImport()
    fireEvent.change(screen.getByRole('textbox', { name: '插件来源' }), { target: { value: 'https://example.com/plugin.tgz' } })
    fireEvent.click(screen.getByText('预期包名（可选）'))
    fireEvent.change(screen.getByRole('textbox', { name: '预期包名' }), { target: { value: 'dsh-plugin-example' } })
    fireEvent.click(button)
    await waitFor(() => expect(bridge.managePlugins).toHaveBeenCalledWith({ operation: 'import', source: 'https://example.com/plugin.tgz', id: 'dsh-plugin-example' }))
  })
  it('来源不合格时显示受控文案，不回显用户填的内容', async () => {
    const bridge = setup()
    const button = await openImport()
    fireEvent.change(screen.getByRole('textbox', { name: '插件来源' }), { target: { value: 'http://user:secret-payload@example.com/plugin.tgz' } })
    bridge.managePlugins.mockRejectedValueOnce({ code: 'PLUGIN_SOURCE_INVALID', message: '' })
    fireEvent.click(button)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('这个来源地址不可用')
    expect(alert).not.toHaveTextContent('secret-payload')
  })
  it('缺 git 与探测未确认是两条不同的提示，不许混为一谈', async () => {
    const bridge = setup()
    const button = await openImport()
    fireEvent.change(screen.getByRole('textbox', { name: '插件来源' }), { target: { value: 'git+https://example.com/repo.git' } })
    bridge.managePlugins.mockRejectedValueOnce({ code: 'PLUGIN_GIT_MISSING', message: '' })
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('当前运行时没有 git')
    bridge.managePlugins.mockRejectedValueOnce({ code: 'PLUGIN_GIT_UNVERIFIED', message: '' })
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('暂时无法确认运行环境是否支持 git')
  })
  it('回滚：有上一版时可点，提示上一版版本号并送回原生', async () => {
    const bridge = setup()
    const thirdParty = within(await screen.findByRole('region', { name: '第三方插件' }))
    fireEvent.click(thirdParty.getByText('example-plugin'))
    expect(thirdParty.getByText('可回滚到上一版本 0.9.0。')).toBeInTheDocument()
    fireEvent.click(thirdParty.getByRole('button', { name: '回滚到上一版本' }))
    await waitFor(() => expect(bridge.managePlugins).toHaveBeenCalledWith({ operation: 'rollback', id: 'example-plugin' }))
    expect(await screen.findByText('已回滚到上一版本，下次启动时生效')).toBeInTheDocument()
  })
  it('没有上一版时按钮禁用并说明原因；受保护包不出现回滚按钮', async () => {
    const bridge = setup(runtime, { plugins: [
      ...catalog.plugins,
      { id: 'never-updated', file: 'config/other.yml', version: '1.2.3', rollback: null, enabled: true, protected: false, official: false, installed: true, readable: true, children: [] },
    ] })
    const thirdParty = within(await screen.findByRole('region', { name: '第三方插件' }))
    fireEvent.click(thirdParty.getByText('never-updated'))
    const blocks = thirdParty.getAllByRole('button', { name: '回滚到上一版本' })
    expect(blocks.at(-1)).toBeDisabled()
    expect(thirdParty.getByText('没有可回滚的上一版本：每个插件只保留最近一次更新前的那一版。')).toBeInTheDocument()
    // 受保护的核心配置文件不参与整体启停或回滚。
    const official = within(screen.getByRole('region', { name: '官方插件' }))
    fireEvent.click(official.getByText('@deepseek-ai/dsh-base'))
    expect(official.queryByRole('button', { name: /禁用插件包/ })).not.toBeInTheDocument()
    expect(official.getByRole('button', { name: '回滚到上一版本' })).toBeDisabled()
    expect(bridge.managePlugins).toHaveBeenCalledWith({ operation: 'list' })
  })
})
describe('插件双状态呈现与补充链接', () => {
  it('显示当前环境与手机保留区双层状态，并提供立即补充链接入口', async () => {
    const customCatalog: PluginCatalog = {
      plugins: [
        {
          id: 'unlinked-plugin',
          file: 'config/unlinked.yml',
          version: null,
          enabled: true,
          protected: false,
          official: false,
          installed: false,
          readable: true,
          preserved: { exists: true, version: '2.1.0', transaction: 'tx_99', isLinked: false },
          children: [],
        },
      ],
    }
    const bridge = setup(runtime, customCatalog)
    // catalog 由 managePlugins 异步返回，卡片要等第一轮 effect 落盘后才能查询。
    const card = within((await screen.findByText('unlinked-plugin')).closest('article')!)
    expect(card.getByText('当前环境：未链接', { exact: false })).toBeInTheDocument()
    expect(card.getByText('手机保留区：v2.1.0', { exact: false })).toBeInTheDocument()
    expect(card.getByText('待补充链接', { exact: false })).toBeInTheDocument()

    // 展开卡片并点击立即补充链接
    fireEvent.click(screen.getByText('unlinked-plugin'))
    const relinkButton = screen.getByRole('button', { name: '立即补充链接' })
    fireEvent.click(relinkButton)
    await waitFor(() => expect(bridge.managePlugins).toHaveBeenCalledWith({ operation: 'repair' }))
  })
  it('原生扩展拦截回显 PLUGIN_NATIVE_UNSUPPORTED 受控说明', async () => {
    const bridge = setup()
    fireEvent.click(await screen.findByText('example-plugin'))
    bridge.managePlugins.mockRejectedValueOnce({ code: 'PLUGIN_NATIVE_UNSUPPORTED', message: '' })
    const update = screen.getAllByRole('button', { name: '更新所属插件包' }).find(button => !(button as HTMLButtonElement).disabled)!
    fireEvent.click(update)
    expect(await screen.findByRole('alert')).toHaveTextContent('原生编译扩展（.node）')
  })
  it('收起式分类与包名、子插件搜索可以叠加', async () => {
    const customCatalog: PluginCatalog = {
      plugins: [
        { id: '@deepseek-ai/dsh-base', file: 'cordis.patch.yml', version: '1.0.0', enabled: true, protected: true, official: true, installed: true, readable: true, children: [] },
        { id: 'plugin-alpha', file: 'config/alpha.yml', version: '1.0.0', enabled: true, protected: false, official: false, installed: true, readable: true, children: [{ id: 'child-one', name: 'Alpha Feature', enabled: true, effectiveEnabled: true, protected: false }] },
        { id: 'plugin-beta', file: 'config/beta.yml', version: null, enabled: false, protected: false, official: false, installed: false, readable: true, preserved: { exists: true, version: '1.5.0', transaction: 'tx_beta', isLinked: false }, children: [] },
      ],
    }
    setup(runtime, customCatalog)
    await screen.findByText('plugin-alpha')
    // 搜索关键字
    const searchInput = screen.getByRole('searchbox', { name: '搜索插件' })
    fireEvent.change(searchInput, { target: { value: 'Alpha Feature' } })
    expect(screen.getByText('plugin-alpha')).toBeInTheDocument()
    expect(screen.queryByText('plugin-beta')).not.toBeInTheDocument()

    const filter = screen.getByRole('button', { name: '按分类筛选' })
    expect(filter).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(filter)
    fireEvent.click(screen.getByRole('button', { name: '待补充链接' }))
    expect(filter).toHaveAttribute('aria-expanded', 'false')
    expect(searchInput).toHaveValue('Alpha Feature')
    expect(screen.getByText('没有符合条件的插件')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '清空查找词' }))
    expect(screen.queryByText('plugin-alpha')).not.toBeInTheDocument()
    expect(screen.getByText('plugin-beta')).toBeInTheDocument()
  })
  it('离开插件页后记住隐藏或显示官方包的选择', async () => {
    const initial = setup()
    expect(await screen.findByRole('region', { name: '官方插件' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '隐藏官方包' }))
    expect(screen.queryByRole('region', { name: '官方插件' })).not.toBeInTheDocument()
    initial.unmount()

    const reopened = setup()
    expect(await screen.findByRole('region', { name: '第三方插件' })).toBeVisible()
    expect(screen.queryByRole('region', { name: '官方插件' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '显示官方包' }))
    expect(screen.getByRole('region', { name: '官方插件' })).toBeVisible()
    reopened.unmount()

    setup()
    expect(await screen.findByRole('region', { name: '官方插件' })).toBeVisible()
    expect(screen.getByRole('button', { name: '隐藏官方包' })).toBeEnabled()
  })
  it('清理历史孤立副本：RecoveryNotice 触发 prune 请求', async () => {
    const bridge = setup(runtime, {
      plugins: catalog.plugins,
      recovery: { status: 'partial', restored: 0, relinked: 1, missing: 1, failed: 0, refused: 0 },
    })
    const pruneButton = await screen.findByRole('button', { name: '清理历史孤立副本' })
    fireEvent.click(pruneButton)
    await waitFor(() => expect(bridge.managePlugins).toHaveBeenCalledWith({ operation: 'prune' }))
    expect(await screen.findByText('已清理历史孤立副本，释放了存储空间')).toBeInTheDocument()
  })
})
