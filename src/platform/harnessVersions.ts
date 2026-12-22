/** 独立 Harness 版本接口；参数只能是操作枚举和精确版本号，不能传入路径或 URL。 */
export type HarnessVersionOperation = 'list' | 'install' | 'select' | 'delete'
export interface HarnessVersionsState {
  active: string
  bundledVersion: string | null
  /** false 表示未取得环境探测结果，不能据此判定所有包都 ABI 不兼容。 */
  environmentAvailable?: boolean
  installed: { version: string; bytes: number; active: boolean; compatible: boolean; invalid?: boolean }[]
}
/** 安装阶段，顺序与访客脚本上报的顺序一致。 */
export const HARNESS_INSTALL_STAGES = ['prepare', 'resolve', 'lock', 'fetch', 'bridge', 'native', 'smoke', 'record', 'verify', 'done'] as const
export type HarnessInstallStage = (typeof HARNESS_INSTALL_STAGES)[number]
/**
 * 安装阶段进度。
 *
 * [percent] 是**阶段完成度**而不是字节进度：npm 解析依赖、下 tarball 时不吐稳定百分比，
 * 界面按阶段画条并显示已用时间，不假装知道剩余字节。
 */
export interface HarnessProgress {
  stage: HarnessInstallStage
  percent: number
  /** 仅统计当前 npm 阶段已完成的 HTTP 请求和重试，旧版未上报时两项都省略。 */
  count?: number
  retries?: number
}
export interface HarnessReleaseList {
  entries: { version: string; tags: string[] }[]
}
const VERSION = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})(?:-[a-zA-Z0-9]+(?:[.-][a-zA-Z0-9]+)*)?$/u
function version(value: unknown, bundled = false): string {
  if (bundled && value === 'bundled') return value
  if (typeof value !== 'string' || value.length > 96 || !VERSION.test(value)) throw new Error('Harness 版本号无效')
  return value
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Harness 版本状态无效')
  return value as Record<string, unknown>
}
export function harnessVersionRequest(operation: HarnessVersionOperation, selected?: string): { operation: HarnessVersionOperation; version?: string } {
  if (!['list', 'install', 'select', 'delete'].includes(operation)) throw new Error('Harness 版本操作无效')
  return operation === 'list' ? { operation } : { operation, version: version(selected, operation === 'select') }
}
export function validateHarnessVersions(value: unknown): HarnessVersionsState {
  const data = object(value)
  if (!Array.isArray(data.installed) || data.installed.length > 1000) throw new Error('Harness 版本列表无效')
  if (data.environmentAvailable !== undefined && typeof data.environmentAvailable !== 'boolean') throw new Error('Harness 运行环境状态无效')
  const active = version(data.active, true)
  const installed = data.installed.map(item => {
    const entry = object(item)
    const name = version(entry.version)
    if (typeof entry.active !== 'boolean' || entry.active !== (active === name) || typeof entry.compatible !== 'boolean' ||
      typeof entry.bytes !== 'number' || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) throw new Error('Harness 本地版本条目无效')
    if (entry.invalid !== undefined && typeof entry.invalid !== 'boolean') throw new Error('Harness 本地版本条目无效')
    return { version: name, bytes: entry.bytes, active: entry.active, compatible: entry.compatible, ...(entry.invalid === undefined ? {} : { invalid: entry.invalid }) }
  })
  if (new Set(installed.map(entry => entry.version)).size !== installed.length) throw new Error('Harness 本地版本重复')
  if (active !== 'bundled' && !installed.some(entry => entry.active)) throw new Error('Harness 默认版本缺失')
  return { active, bundledVersion: data.bundledVersion === null ? null : version(data.bundledVersion), installed,
    ...(data.environmentAvailable === undefined ? {} : { environmentAvailable: data.environmentAvailable }) }
}
export function validateHarnessProgress(value: unknown): HarnessProgress {
  const data = object(value)
  const stage = HARNESS_INSTALL_STAGES.find(item => item === data.stage)
  if (!stage) throw new Error('Harness 安装阶段无效')
  if (typeof data.percent !== 'number' || !Number.isInteger(data.percent) || data.percent < 0 || data.percent > 100) throw new Error('Harness 安装进度无效')
  const progress: HarnessProgress = { stage, percent: data.percent }
  // 只接收联网阶段的有界计数，不能让 npm 原始输出或路径进入安装界面。
  for (const key of ['count', 'retries'] as const) {
    const count = data[key]
    if (count === undefined) continue
    if ((stage !== 'resolve' && stage !== 'lock' && stage !== 'fetch') ||
      typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 100_000) {
      throw new Error('Harness 安装请求计数无效')
    }
    progress[key] = count
  }
  return progress
}
export function validateHarnessReleases(value: unknown): HarnessReleaseList {
  const data = object(value)
  if (!Array.isArray(data.entries) || data.entries.length > 1000) throw new Error('Harness 上游版本列表无效')
  const entries = data.entries.map(item => {
    const entry = object(item)
    if (!Array.isArray(entry.tags) || entry.tags.length > 4 || entry.tags.some(tag => !['latest', 'next', 'alpha', 'beta'].includes(String(tag)))) throw new Error('Harness 发布标签无效')
    return { version: version(entry.version), tags: entry.tags as string[] }
  })
  if (new Set(entries.map(entry => entry.version)).size !== entries.length) throw new Error('Harness 上游版本重复')
  return { entries }
}
