import { describe, expect, it } from 'vitest'
import type { RuntimeSettings } from './platform/types'
import { draftFromSettings, omitSettled, settingsUpdateFromDraft } from './settingsDraft'

// 沿用设置校验测试的内置运行时构造。只使用虚构输入，不读取本机配置或凭据。
function savedSettings(): RuntimeSettings {
  return {
    manifestUrl: '',
    manifestSha256: '',
    keepScreenAwake: true,
    terminalFontSize: 14,
    prewarmHarness: false,
    configuredModelProviders: ['deepseek', 'google'],
    configuredCustomModelProviders: ['custom-1', 'custom-2'],
  }
}

function editingDraft(): ReturnType<typeof draftFromSettings> {
  return {
    settings: savedSettings(),
    selectedProvider: 'openai',
    providerChosen: true,
    credentials: { openai: 'unit-test-openai' },
    clearedProviders: ['google'],
    customCredentials: { 'custom-1': 'unit-test-custom' },
    clearedCustomProviders: ['custom-2'],
  }
}

describe('draftFromSettings', () => {
  it('首次进入只带入设置，已配置状态不会变成凭据输入或清除请求', () => {
    const settings = savedSettings()
    const before = structuredClone(settings)
    const draft = draftFromSettings(settings)

    expect(draft).toStrictEqual({
      settings: before,
      selectedProvider: 'deepseek',
      providerChosen: false,
      credentials: {},
      clearedProviders: [],
      customCredentials: {},
      clearedCustomProviders: [],
    })
    expect(settings).toStrictEqual(before)
  })

  it('重读设置时替换旧设置，保留供应商选择、两类输入及待清除项', () => {
    const previous = editingDraft()
    const settings = { ...savedSettings(), terminalFontSize: 18, overlayBallEnabled: true }
    const before = structuredClone({ previous, settings })

    const next = draftFromSettings(settings, previous)

    expect(next).toStrictEqual({ ...before.previous, settings: before.settings })
    expect({ previous, settings }).toStrictEqual(before)
  })
})

describe('settingsUpdateFromDraft', () => {
  it.each([true, false])('省略空增量和旧悬浮球开关（%s），保留其他设置与草稿原值', overlayBallEnabled => {
    const draft = draftFromSettings({ ...savedSettings(), overlayBallEnabled }, null)
    const before = structuredClone(draft)

    expect(settingsUpdateFromDraft(draft)).toStrictEqual(savedSettings())
    expect(draft).toStrictEqual(before)
  })

  it('内置和自定义凭据分别提交输入与指定清除项，编辑状态不随载荷外发', () => {
    const draft = editingDraft()
    const before = structuredClone(draft)

    expect(settingsUpdateFromDraft(draft)).toStrictEqual({
      ...before.settings,
      providerApiKeys: before.credentials,
      clearProviderApiKeys: before.clearedProviders,
      customProviderApiKeys: before.customCredentials,
      clearCustomProviderApiKeys: before.clearedCustomProviders,
    })
    expect(draft).toStrictEqual(before)
  })

  it('只清除一个内置供应商时不补发凭据，也不清除其他已配置项', () => {
    const draft = draftFromSettings(savedSettings())
    draft.clearedProviders = ['google']
    const before = structuredClone(draft)

    expect(settingsUpdateFromDraft(draft)).toStrictEqual({ ...before.settings, clearProviderApiKeys: ['google'] })
    expect(draft).toStrictEqual(before)
  })

  it('自定义清除可独立提交，内置输入有键但值为空时不推断为清除', () => {
    const draft = draftFromSettings(savedSettings())
    draft.credentials = { openai: '' }
    draft.clearedCustomProviders = ['custom-2']
    const before = structuredClone(draft)

    expect(settingsUpdateFromDraft(draft)).toStrictEqual({
      ...before.settings,
      providerApiKeys: { openai: '' },
      clearCustomProviderApiKeys: ['custom-2'],
    })
    expect(draft).toStrictEqual(before)
  })
})

describe('omitSettled', () => {
  it('异步保存返回时只剔除同名同值项，保留后续修改与新增，不恢复已移除项', () => {
    const settled = { deepseek: 'unit-test-a', openai: 'unit-test-b', google: 'unit-test-c' }
    const current = { deepseek: 'unit-test-a', openai: 'unit-test-b2', anthropic: 'unit-test-a' }
    const before = structuredClone({ current, settled })

    expect(omitSettled(current, settled)).toStrictEqual({ openai: 'unit-test-b2', anthropic: 'unit-test-a' })
    expect({ current, settled }).toStrictEqual(before)
  })

  it('区分空字符串与缺项，全部匹配或当前已清空时返回空增量', () => {
    const current = Object.freeze({ 'custom-1': '' })
    const settled = Object.freeze({ 'custom-1': '', 'custom-2': 'unit-test-custom' })

    expect(omitSettled(current, {})).toStrictEqual({ 'custom-1': '' })
    expect(omitSettled(current, settled)).toStrictEqual({})
    expect(omitSettled({}, settled)).toStrictEqual({})
  })
})
