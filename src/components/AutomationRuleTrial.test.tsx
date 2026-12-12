import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runtimeBridge } from '../platform/native'
import type { AccessibilityAutomationRuleInput, AutomationMatchResult, RuntimeBridge } from '../platform/types'
import { AutomationRuleForm } from './AutomationRuleForm'

const rule: AccessibilityAutomationRuleInput = {
  packageName: 'com.example.reader', id: 'sample', enabled: false,
  allowActivities: ['.*ReaderActivity'], denyActivities: ['.*OtherActivity'],
  matchDelayMs: 150, maxActions: 3, actionCoolDownMs: 4000, resetOn: 'screen',
  selectors: [{ text: '阅读', editable: false }, { id: ':id/start', minHeight: 36 }],
  action: { type: 'swipe', direction: 'up', durationMs: 300 },
}

function form(onTestMatch?: RuntimeBridge['testAccessibilityAutomationRule'], initial: AccessibilityAutomationRuleInput | null = rule) {
  const save = vi.fn()
  const cancel = vi.fn()
  const settingsSubmit = vi.fn()
  const view = (busy: boolean) => (
    <form onSubmit={event => { event.preventDefault(); settingsSubmit() }}>
      <AutomationRuleForm packageName={rule.packageName} rule={initial} mode={initial ? 'update' : 'create'}
        busy={busy} error={null} onTestMatch={onTestMatch} onSubmit={save} onCancel={cancel} />
    </form>
  )
  const { rerender } = render(view(false))
  fireEvent.click(screen.getByText('匹配试运行'))
  return { save, cancel, settingsSubmit, busy: (value: boolean) => rerender(view(value)) }
}

const input = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const run = () => fireEvent.click(screen.getByRole('button', { name: '测试匹配' }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('规则表单的匹配试运行', () => {
  it('必须手填节点才允许发起；默认桥只收到最新草稿和样本，清空样本不影响保存', async () => {
    const trial = vi.spyOn(runtimeBridge, 'testAccessibilityAutomationRule').mockResolvedValue({ code: 'RULE_DISABLED' })
    const { save, cancel, settingsSubmit } = form()
    expect(screen.getByText(/结果不代表真实页面会触发规则/u)).toBeVisible()
    input('样本 · Activity', 'com.example.reader.ReaderActivity')
    expect(screen.getByRole('button', { name: '测试匹配' })).toBeDisabled()
    input('选择器 1 · 文本', '继续')
    input('样本 · 文本', '继续')
    input('样本 · 视图 ID', 'com.example.reader:id/start')
    input('样本 · 描述', '阅读按钮')
    input('样本 · 类名', 'android.widget.Button')
    input('样本 · 宽度（像素）', '72')
    input('样本 · 高度（像素）', '36')
    fireEvent.click(screen.getByLabelText('样本 · 是否可点击'))
    expect(fireEvent.keyDown(screen.getByLabelText('样本 · 文本'), { key: 'Enter' })).toBe(false)
    expect(trial).not.toHaveBeenCalled()
    run()
    expect(await screen.findByRole('status')).toHaveTextContent('规则已停用')
    const updated = { ...rule, selectors: [{ text: '继续', editable: false }, rule.selectors[1]] }
    expect(trial).toHaveBeenCalledTimes(1)
    expect(trial).toHaveBeenCalledWith({
      packageName: rule.packageName,
      rule: updated,
      sample: {
        text: '继续', activityName: 'com.example.reader.ReaderActivity', viewId: 'com.example.reader:id/start',
        desc: '阅读按钮', className: 'android.widget.Button', width: 72, height: 36,
        clickable: false, enabled: true, editable: false,
      },
    })
    fireEvent.click(screen.getByRole('button', { name: '清空样本' }))
    expect(screen.getByLabelText('样本 · 文本')).toHaveValue('')
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByLabelText('启用这条规则')).not.toBeChecked()
    expect(save).not.toHaveBeenCalled()
    expect(cancel).not.toHaveBeenCalled()
    expect(settingsSubmit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '保存规则' }))
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith(updated)
  })

  it('空草稿和非法样本不发请求，也不覆盖保存报错；新建草稿可独立匹配', async () => {
    const trial = vi.fn<RuntimeBridge['testAccessibilityAutomationRule']>().mockResolvedValue({ code: 'MATCHED' })
    const { save, busy } = form(trial, null)
    fireEvent.click(screen.getByRole('button', { name: '保存规则' }))
    input('样本 · 文本', '继续')
    run()
    expect(screen.getByRole('status')).toHaveTextContent('无法试运行')
    input('规则标识', 'new')
    input('选择器 1 · 文本', '继续')
    input('样本 · 高度（像素）', '1e3')
    run()
    expect(trial).not.toHaveBeenCalled()
    input('样本 · 高度（像素）', '24')
    busy(true)
    expect(screen.getByLabelText('样本 · 文本')).toBeDisabled()
    expect(screen.getByRole('button', { name: '测试匹配' })).toBeDisabled()
    busy(false)
    run()
    expect(await screen.findByRole('status')).toHaveTextContent('样本匹配。未执行动作。')
    expect(screen.getByTestId('automation-rule-form-error')).toHaveTextContent('规则标识不能为空')
    expect(save).not.toHaveBeenCalled()
  })

  it('锁定在途请求，编辑规则或样本后丢弃过期回执', async () => {
    let resolveFirst!: (result: AutomationMatchResult) => void
    const trial = vi.fn<RuntimeBridge['testAccessibilityAutomationRule']>()
      .mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
      .mockResolvedValue({ code: 'NODE_NOT_FOUND' })
    form(trial)
    input('样本 · 文本', '阅读')
    run()
    expect(screen.getByRole('button', { name: '正在测试…' })).toBeDisabled()
    input('选择器 1 · 文本', '下一页')
    run()
    expect(await screen.findByRole('status')).toHaveTextContent('未同时满足')
    await act(async () => {
      resolveFirst({ code: 'MATCHED' })
      await Promise.resolve()
    })
    expect(screen.getByRole('status')).toHaveTextContent('未同时满足')
    input('样本 · 文本', '下一页')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('异常、含原文的回执和超时都只显示固定提示，仍可取消', async () => {
    const trial = vi.fn<RuntimeBridge['testAccessibilityAutomationRule']>()
      .mockRejectedValueOnce(new Error('内部原因'))
      .mockResolvedValueOnce({ code: 'MATCHED', reason: '敏感详情' } as AutomationMatchResult)
      .mockReturnValueOnce(new Promise(() => undefined))
    const { cancel, save } = form(trial)
    input('样本 · 文本', '样本原文')
    for (let index = 0; index < 2; index++) {
      run()
      expect(await screen.findByRole('status')).toHaveTextContent('原生匹配器暂不可用')
      expect(screen.getByRole('status')).not.toHaveTextContent(/内部原因|敏感详情|样本原文/u)
    }
    vi.useFakeTimers()
    run()
    act(() => { vi.advanceTimersByTime(5000) })
    expect(screen.getByRole('status')).toHaveTextContent('原生匹配器暂不可用')
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()
  })
})
