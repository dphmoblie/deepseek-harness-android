import { describe, expect, it } from 'vitest'
import { harnessVersionRequest, validateHarnessProgress, validateHarnessVersions, validateHarnessReleases } from './harnessVersions'
describe('Harness 版本桥接校验', () => {
  it('仅选择操作允许内置槽位，拒绝来源与命令参数', () => {
    expect(harnessVersionRequest('select', 'bundled')).toEqual({ operation: 'select', version: 'bundled' })
    for (const value of ['bundled', '../x', 'latest', '0.2.1;id', 'https://example.com/pkg']) expect(() => harnessVersionRequest('install', value)).toThrow()
  })
  it('拒绝默认版本缺失、重复及错误的激活状态', () => {
    const state = { active: '0.2.1-rc.2', bundledVersion: '0.2.0-rc.2', installed: [] }
    expect(() => validateHarnessVersions(state)).toThrow('默认版本缺失')
    const entry = { version: '0.2.1-rc.2', active: true, compatible: true, bytes: 1 }
    expect(validateHarnessVersions({ ...state, installed: [entry] }).active).toBe(entry.version)
    expect(() => validateHarnessVersions({ ...state, installed: [entry, entry] })).toThrow('重复')
    expect(() => validateHarnessVersions({ ...state, installed: [{ ...entry, active: false }] })).toThrow()
  })
  it('目录保留历史版本与受控发布标签，拒绝重复版本', () => {
    const entry = { version: '0.2.1-rc.2', tags: ['next'] }
    expect(validateHarnessReleases({ entries: [entry] }).entries).toEqual([entry])
    expect(() => validateHarnessReleases({ entries: [entry, entry] })).toThrow('重复')
    expect(() => validateHarnessReleases({ entries: [{ ...entry, tags: ['<script>'] }] })).toThrow()
  })
  it('兼容旧协议，运行环境探测状态只接受布尔', () => {
    const state = { active: 'bundled', bundledVersion: null, installed: [] }
    expect(validateHarnessVersions(state)).toEqual(state)
    expect(validateHarnessVersions({ ...state, environmentAvailable: false }).environmentAvailable).toBe(false)
    for (const value of [null, 'false', 0, {}, []]) {
      expect(() => validateHarnessVersions({ ...state, environmentAvailable: value })).toThrow('Harness 运行环境状态无效')
    }
  })
})

describe('Harness 安装阶段进度', () => {
  it('兼容没有计数的旧事件，仅保留当前 npm 阶段的有界请求与重试次数', () => {
    for (const stage of ['resolve', 'lock', 'fetch']) {
      const progress = { stage, percent: 15 }
      expect(validateHarnessProgress(progress)).toStrictEqual(progress)
      expect(validateHarnessProgress({ ...progress, count: 0, retries: 100_000, detail: 'ignored' }))
        .toStrictEqual({ ...progress, count: 0, retries: 100_000 })
      for (const key of ['count', 'retries']) {
        const event = { ...progress, [key]: 2 }
        expect(validateHarnessProgress(event)).toStrictEqual(event)
        expect(() => validateHarnessProgress({ ...event, stage: 'native' })).toThrow('请求计数无效')
        for (const invalid of [null, false, '1', -1, 1.2, 100_001, NaN, Infinity]) {
          expect(() => validateHarnessProgress({ ...progress, [key]: invalid })).toThrow('请求计数无效')
        }
      }
    }
  })

  it('只接受脚本会打的阶段名与 0..100 的整数完成度', () => {
    expect(validateHarnessProgress({ stage: 'fetch', percent: 35 })).toEqual({ stage: 'fetch', percent: 35 })
    for (const value of [{ stage: 'download', percent: 10 }, { stage: 'fetch', percent: 101 }, { stage: 'fetch', percent: 12.5 }, { stage: 'fetch' }, null]) expect(() => validateHarnessProgress(value)).toThrow()
  })
})
