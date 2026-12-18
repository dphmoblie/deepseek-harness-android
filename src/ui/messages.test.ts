import { describe, expect, it } from 'vitest'
import { errorMessage, runtimeErrorMessage } from './messages'

describe('errorMessage', () => {
  it('识别非 Error 实例的 CapacitorException 风格对象上的受控错误码', () => {
    expect(errorMessage({ code: 'RUNTIME_CLOSED', message: 'raw' })).toBe(runtimeErrorMessage('RUNTIME_CLOSED'))
    expect(errorMessage({ code: 'RUNTIME_OPERATION_BUSY' })).toBe(runtimeErrorMessage('RUNTIME_OPERATION_BUSY'))
    expect(errorMessage({ code: 'BRIDGE_TIMEOUT', message: 'BRIDGE_TIMEOUT' })).toBe(runtimeErrorMessage('BRIDGE_TIMEOUT'))
  })

  it('非受控码但带字符串 message 的对象同样清洗控制字符并截断长度', () => {
    expect(errorMessage({ code: 'UNKNOWN_NATIVE_CODE', message: '  外部\u0007报错\n第二行  ' })).toBe('外部 报错 第二行')
    const longText = '字'.repeat(300)
    expect(errorMessage({ message: longText })).toHaveLength(240)
  })

  it('忽略空值、裸字符串、空白消息与无消息对象，统一退回通用提示', () => {
    for (const reason of [null, undefined, 'RUNTIME_CLOSED', 42, {}, { code: 123 }, { message: '   \n\t  ' }, new Error('  ')]) {
      expect(errorMessage(reason)).toBe('操作失败，请稍后重试')
    }
  })
})
