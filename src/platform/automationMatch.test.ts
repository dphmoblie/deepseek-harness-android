import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserBridge } from './browser'
import { runtimeBridge } from './native'
import { AUTOMATION_MATCH_CODES, type AutomationMatchRequest } from './types'
import { assertAutomationMatchRequest, validateAutomationMatchResult } from './validation'

const native = vi.hoisted(() => ({ testAccessibilityAutomationRule: vi.fn() }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true }, registerPlugin: () => native,
}))

const request: AutomationMatchRequest = {
  packageName: 'com.example.reader',
  rule: {
    id: 'reader', packageName: 'com.example.reader', enabled: true,
    allowActivities: ['.*ReaderActivity'], denyActivities: [],
    matchDelayMs: 0, maxActions: 1, actionCoolDownMs: 3000, resetOn: 'activity',
    selectors: [{ text: '阅读' }, { id: ':id/start', enabled: false }], action: { type: 'click' },
  },
  sample: {
    text: ' 阅读 ', viewId: 'com.example.reader:id/start', activityName: 'com.example.reader.ReaderActivity',
    width: 0, height: 16384, clickable: false, enabled: false, editable: true,
  },
}

beforeEach(() => vi.resetAllMocks())

describe('自动化匹配试运行桥', () => {
  it('只转发经过校验的完整草稿和样本，保留文本首尾空格与显式的否', async () => {
    native.testAccessibilityAutomationRule.mockResolvedValueOnce({ code: 'CLICK_CENTER_FALLBACK' })
    await expect(runtimeBridge.testAccessibilityAutomationRule(request)).resolves.toEqual({ code: 'CLICK_CENTER_FALLBACK' })
    expect(native.testAccessibilityAutomationRule).toHaveBeenCalledTimes(1)
    expect(native.testAccessibilityAutomationRule).toHaveBeenCalledWith(request)
  })

  it('在调用原生前拒绝包名错配、空节点、过长名单和任意层级的附加字段', async () => {
    const { rule, sample } = request
    for (const invalid of [
      { ...request, apply: true },
      { ...request, packageName: 'com.example.other' },
      { ...request, sample: { ...sample, children: [] } },
      { ...request, sample: { ...sample, text: undefined, viewId: undefined } },
      { ...request, rule: { ...rule, enableNow: true } },
      { ...request, rule: { ...rule, selectors: [{ text: '阅读', extra: '附带字段' }] } },
      { ...request, rule: { ...rule, action: { ...rule.action, keyCode: 4 } } },
      { ...request, rule: { ...rule, selectors: [{ minWidth: 2147483648 }] } },
      { ...request, rule: { ...rule, selectors: [{ text: '阅读\n' }] } },
      { ...request, rule: { ...rule, allowActivities: Array<string>(17).fill('Reader') } },
      { ...request, rule: { ...rule, denyActivities: ['x'.repeat(201)] } },
    ]) {
      await expect(runtimeBridge.testAccessibilityAutomationRule(invalid)).rejects.toThrow()
    }
    expect(native.testAccessibilityAutomationRule).not.toHaveBeenCalled()
  })

  it('模拟节点只接受限定文本、标识、布尔和尺寸，不自动修剪或强制转换', () => {
    for (const patch of [
      { text: '   ' }, { text: '\u202e内容' }, { desc: 'a\u0000b' }, { text: '字'.repeat(201) },
      { clickable: 'false' }, { enabled: 0 }, { editable: null }, { width: -1 }, { width: '200' },
      { height: 1.5 }, { height: 16385 }, { width: NaN }, { className: '按钮/类' },
      { activityName: '.*Activity' }, { viewId: 'title' }, { viewId: ':id/../path' },
    ]) {
      expect(() => assertAutomationMatchRequest({ ...request, sample: { ...request.sample, ...patch } })).toThrow()
    }
    const sample = { ...request.sample, text: '字'.repeat(200) }
    expect(assertAutomationMatchRequest({ ...request, sample }).sample.text).toBe(sample.text)
  })

  it('回执只认受控单码；附加原文、未知码和原生异常都不透传', async () => {
    for (const code of AUTOMATION_MATCH_CODES) expect(validateAutomationMatchResult({ code })).toStrictEqual({ code })
    expect(() => validateAutomationMatchResult(Object.create({ code: 'MATCHED' }))).toThrow()
    for (const invalid of [null, 'MATCHED', {}, { code: 1 }, { code: 'X'.repeat(500) }, { code: 'MATCHED', reason: '原文' }]) {
      expect(() => validateAutomationMatchResult(invalid)).toThrow()
      native.testAccessibilityAutomationRule.mockResolvedValueOnce(invalid)
      await expect(runtimeBridge.testAccessibilityAutomationRule(request)).resolves.toEqual({ code: 'UNAVAILABLE' })
    }
    native.testAccessibilityAutomationRule.mockRejectedValueOnce(new Error('原始异常'))
    await expect(runtimeBridge.testAccessibilityAutomationRule(request)).resolves.toEqual({ code: 'UNAVAILABLE' })
  })

  it('单个字段都在限制内，仍按整条规则的 UTF-8 字节数限制请求', () => {
    const text = '字'.repeat(200)
    const selectors = Array.from({ length: 16 }, () => ({
      text, textContains: text, textStartsWith: text, textEndsWith: text, desc: text, descContains: text, className: text,
    }))
    expect(() => assertAutomationMatchRequest({ ...request, rule: { ...request.rule, selectors } })).toThrow('规则过长')
  })

  it('浏览器预览只校验输入，不能伪造判定', async () => {
    const browser = createBrowserBridge()
    await expect(browser.testAccessibilityAutomationRule(request)).resolves.toEqual({ code: 'UNAVAILABLE' })
    await expect(browser.testAccessibilityAutomationRule({ ...request, packageName: '' })).rejects.toThrow()
    expect(native.testAccessibilityAutomationRule).not.toHaveBeenCalled()
  })
})
