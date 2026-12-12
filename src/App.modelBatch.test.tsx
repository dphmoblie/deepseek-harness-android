import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { arriveAtSettingsHome, beforeEachAppTest, bridge, chooseProvider, openSettingsPage, settings } from './__tests__/appTestHarness'
import type { ModelCatalogResult, RuntimeSettings } from './platform/types'

vi.mock('./platform/native', () => ({ runtimeBridge: bridge }))
vi.mock('./components/TerminalPanel', () => ({ TerminalPanel: () => null }))

import { App } from './App'

const catalog: ModelCatalogResult = {
  ok: true, status: 200, latencyMs: 37, message: '不应展示的上游提示',
  models: [{ id: 'other-model', name: '不应展示的名称' }, { id: 'other-model', name: '重复项' }],
}

function holdNextCatalog() {
  let resolve!: (value: ModelCatalogResult) => void
  const pending = new Promise<ModelCatalogResult>(done => { resolve = done })
  bridge.listModelCatalog.mockReturnValueOnce(pending)
  return async () => {
    await act(async () => { resolve(catalog); await pending })
  }
}

async function openModels(overrides: Partial<RuntimeSettings>) {
  bridge.getSettings.mockResolvedValue({ ...settings, ...overrides })
  render(<App />)
  await arriveAtSettingsHome()
  await openSettingsPage('模型与密钥')
}

const batch = () => within(screen.getByRole('group', { name: '批量检测' }))
const start = () => batch().getByRole('button', { name: /批量检测/ })

describe('模型供应商批量检测', () => {
  beforeEach(beforeEachAppTest)

  it('首次配置时保留两个添加入口，不用空的检测队列占据首屏', async () => {
    await openModels({ configuredModelProviders: [], harnessConfiguredModelProviders: [] })
    expect(screen.queryByRole('group', { name: '批量检测' })).toBeNull()
    expect(screen.getByRole('button', { name: /添加内置供应商/ })).toBeEnabled()
    expect(screen.getByRole('button', { name: /添加自定义供应商/ })).toBeEnabled()
    expect(bridge.listModelCatalog).not.toHaveBeenCalled()
  })

  it('只在点击后串行查目录，每家一次；进度、耗时和去重后的数量不影响默认模型', async () => {
    const finishFirst = holdNextCatalog()
    const finishSecond = holdNextCatalog()
    await openModels({ configuredModelProviders: ['openai', 'deepseek'], defaultModels: { deepseek: 'preferred' } })
    expect(bridge.listModelCatalog).not.toHaveBeenCalled()
    expect(batch().getByText(/未访问上游/)).toBeVisible()
    fireEvent.click(start())
    expect(start()).toBeDisabled()
    expect(screen.getByRole('button', { name: '测试连接' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '获取模型' })).toBeDisabled()
    expect(batch().getByRole('status')).toHaveTextContent('DeepSeek · 0/2')
    expect(bridge.listModelCatalog.mock.calls).toStrictEqual([[{ providerId: 'deepseek' }]])

    await finishFirst()
    expect(batch().getByRole('status')).toHaveTextContent('OpenAI · 1/2')
    expect(batch().getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
    expect(batch().getByRole('listitem')).toHaveTextContent('上游模型 1 个 · 37 毫秒')
    await finishSecond()
    expect(batch().getByRole('status')).toHaveTextContent('已完成 · 2/2')
    expect(bridge.listModelCatalog.mock.calls).toStrictEqual([[{ providerId: 'deepseek' }], [{ providerId: 'openai' }]])
    expect(bridge.testModelConnectivity).not.toHaveBeenCalled()
    expect(bridge.saveSettings).not.toHaveBeenCalled()
    expect(screen.getByLabelText('默认模型')).toHaveValue('preferred')
    expect(screen.queryByText(/不应展示/)).toBeNull()
    expect(screen.getByRole('button', { name: '测试连接' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '获取模型' })).toBeEnabled()
  })

  it('跳过已改址的自定义供应商、仅 Harness 配置、待保存和待清除项，保留表单', async () => {
    await openModels({
      configuredModelProviders: ['deepseek', 'groq', 'openai'],
      harnessConfiguredModelProviders: ['groq', 'anthropic'],
      customModelProviders: [{
        id: 'custom-1', name: '网关', api: 'openai-completions', baseUrl: 'https://original.example.invalid/v1',
        models: [{ id: 'custom-model', name: '自定义模型', contextWindow: 131072, maxTokens: 8192 }],
      }],
      configuredCustomModelProviders: ['custom-1'],
    })
    fireEvent.change(screen.getByLabelText('Base URL'), { target: { value: 'https://edited.example.invalid/v1' } })
    fireEvent.change(screen.getByLabelText(/DeepSeek API Key/), { target: { value: '待保存的输入' } })
    await chooseProvider('Groq')
    fireEvent.click(screen.getAllByRole('button', { name: '清除密钥' })[0])
    expect(start()).toHaveTextContent('1 个')
    fireEvent.click(start())
    await batch().findByText('已完成 · 1/1')
    expect(bridge.listModelCatalog.mock.calls).toStrictEqual([[{ providerId: 'openai' }]])
    expect(bridge.testModelConnectivity).not.toHaveBeenCalled()
    expect(bridge.saveSettings).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '撤销清除' })).toBeEnabled()
    expect(screen.getByLabelText('Base URL')).toHaveValue('https://edited.example.invalid/v1')
    await chooseProvider('DeepSeek')
    expect(screen.getByLabelText(/DeepSeek API Key/)).toHaveValue('待保存的输入')
    expect(batch().queryByText(/待保存的输入/)).toBeNull()
  })

  it('仅登录账号或仅在 Harness 中配置时没有可发出的请求', async () => {
    await openModels({ configuredModelProviders: [], deepSeekAccountConfigured: true, harnessConfiguredModelProviders: ['deepseek'] })
    expect(start()).toHaveAccessibleDescription(/仅检测本应用已保存密钥的内置供应商/)
    expect(start()).toBeDisabled()
    expect(bridge.listModelCatalog).not.toHaveBeenCalled()
    expect(bridge.testModelConnectivity).not.toHaveBeenCalled()
  })

  it('错误、空目录和异常只显示受控原因，不伪报数量，也不阻断后续检测', async () => {
    bridge.listModelCatalog
      .mockResolvedValueOnce({ ...catalog, ok: false, status: 401 })
      .mockResolvedValueOnce({ ...catalog, models: [] })
      .mockRejectedValueOnce(new Error('不应展示的原始异常'))
      .mockResolvedValueOnce({ ...catalog, ok: false, status: 429 })
    await openModels({ configuredModelProviders: ['deepseek', 'openai', 'anthropic', 'google', 'groq'] })
    fireEvent.click(start())
    await batch().findByText('已完成 · 5/5')
    const rows = batch().getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('401 密钥无效或未授权')
    expect(rows[1]).toHaveTextContent('已连接 · 上游模型 不可用')
    expect(rows[2]).toHaveTextContent('连接失败')
    expect(rows[3]).toHaveTextContent('429 请求频率超限或配额耗尽')
    expect(rows[4]).toHaveTextContent('上游模型 2 个')
    expect(batch().queryByText(/不应展示|上游模型 0 个/)).toBeNull()
    expect(bridge.listModelCatalog).toHaveBeenCalledTimes(5)
    expect(bridge.testModelConnectivity).not.toHaveBeenCalled()
  })

  it('无 HTTP 状态时仅识别固定提示，夹带额外文本时回退到通用失败', async () => {
    const messages = [
      '网络连接超时 (5000ms)', '无法解析主机名，请检查网络或域名', 'SSL/TLS 证书校验失败',
      '未提供 API Key 且本机未保存该供应商凭据', 'SSL/TLS 证书校验失败: 不应展示的异常详情',
    ]
    for (const message of messages) {
      bridge.listModelCatalog.mockResolvedValueOnce({ ok: false, status: 0, latencyMs: 0, message, models: [] })
    }
    await openModels({ configuredModelProviders: ['deepseek', 'openai', 'anthropic', 'google', 'groq'] })
    fireEvent.click(start())
    await batch().findByText('已完成 · 5/5')
    const rows = batch().getAllByRole('listitem')
    messages.slice(0, 4).forEach((message, index) => expect(rows[index]).toHaveTextContent(message))
    expect(rows[4]).toHaveTextContent('连接失败')
    expect(rows[4]).not.toHaveTextContent(/证书|不应展示/)
  })

  it('停止时只保留已完成项，丢弃在途结果并停止排队，之后允许用户重测', async () => {
    bridge.listModelCatalog.mockResolvedValueOnce(catalog)
    const finishSecond = holdNextCatalog()
    await openModels({ configuredModelProviders: ['deepseek', 'openai', 'google'] })
    fireEvent.click(start())
    await waitFor(() => expect(bridge.listModelCatalog).toHaveBeenCalledTimes(2))
    fireEvent.click(batch().getByRole('button', { name: '停止' }))
    expect(start()).toBeDisabled()
    await finishSecond()
    expect(batch().getByRole('status')).toHaveTextContent('已取消 · 1/3')
    expect(batch().getAllByRole('listitem')).toHaveLength(1)
    expect(bridge.listModelCatalog).toHaveBeenCalledTimes(2)
    fireEvent.click(start())
    await batch().findByText('已完成 · 3/3')
    expect(batch().getAllByRole('listitem')).toHaveLength(3)
  })

  it('待检测的密钥被清除后，旧队列不能继续、回填结果或解除新队列的互斥', async () => {
    const finishOld = holdNextCatalog()
    const finishNew = holdNextCatalog()
    await openModels({ configuredModelProviders: ['deepseek', 'openai'] })
    fireEvent.click(start())
    await chooseProvider('OpenAI')
    fireEvent.click(screen.getByRole('button', { name: '清除密钥' }))
    expect(batch().queryByRole('progressbar')).toBeNull()
    await chooseProvider('DeepSeek')
    fireEvent.click(start())
    await finishOld()
    expect(batch().getByRole('status')).toHaveTextContent('0/1')
    expect(screen.getByRole('button', { name: '测试连接' })).toBeDisabled()
    await finishNew()
    expect(batch().getByRole('status')).toHaveTextContent('已完成 · 1/1')
    expect(bridge.listModelCatalog.mock.calls).toStrictEqual([[{ providerId: 'deepseek' }], [{ providerId: 'deepseek' }]])
  })

  it('离开模型页销毁批次，返回后只有手动获取模型才会填入第一项', async () => {
    const finishOld = holdNextCatalog()
    await openModels({ configuredModelProviders: ['deepseek', 'openai'] })
    fireEvent.click(start())
    fireEvent.click(screen.getByRole('button', { name: '返回设置' }))
    await screen.findByRole('heading', { name: '设置' })
    await openSettingsPage('模型与密钥')
    await finishOld()
    expect(bridge.listModelCatalog).toHaveBeenCalledTimes(1)
    expect(batch().queryByRole('progressbar')).toBeNull()
    const finishManual = holdNextCatalog()
    fireEvent.click(screen.getByRole('button', { name: '获取模型' }))
    expect(start()).toBeDisabled()
    await finishManual()
    expect(screen.getByLabelText('默认模型')).toHaveValue('other-model')
    expect(start()).toBeEnabled()
  })
})
