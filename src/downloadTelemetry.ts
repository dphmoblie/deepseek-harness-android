import { useEffect, useRef, useState } from 'react'
import { readLanguage, type Language } from './i18n'

/**
 * 下载/解压进度的派生遥测：速度、已用时间、预计剩余、停滞提示。
 *
 * 原生侧（APK 与 rootfs 两条通道）都已经按节流推送真实字节数，界面却只显示百分比与
 * 体积——网络慢（GitHub 在国内经常几十 KB/s）时百分比几分钟不动，用户无法分辨「在下」
 * 还是「卡死」。本 hook **不碰下载链路**，只从已有的字节流里派生「它还活着」的信号：
 *
 * - 速度与预计剩余：每 3 秒按这段时间收到的字节采样，速度再做 EMA 平滑；
 * - 已用时间：活跃期间每秒走字，即使字节暂时不动，界面也在变化（活着的最低保证）；
 * - 预计剩余：剩余字节 / 当前速度，速度未知或总量未知时明确给 null，不编一个倒计时；
 * - 停滞：连续 [STALL_MS] 没有新字节时置位，由界面提示「网络较慢，正在等待数据」。
 *
 * `phaseKey` 用于跨阶段重置：rootfs 下载完成后进入解压，字节口径从压缩包换成解压体积，
 * 会出现归零/换总量，必须重新计速，不能把两段拼成一个荒谬的平均速度。
 */
export interface DownloadTelemetry {
  /** 平滑后的瞬时速度（字节/秒）；尚无样本或停滞时为 0。 */
  speedBytesPerSec: number
  /** 本轮活跃已用时（毫秒）。 */
  elapsedMs: number
  /** 按当前速度估算的剩余时间（毫秒）；总量未知、速度为 0 或已完成时为 null。 */
  etaMs: number | null
  /** 连续超过阈值没有收到新字节：界面据此提示仍在等待数据，而不是假装一切正常。 */
  stalled: boolean
}

const TICK_MS = 1000
const TRANSFER_UPDATE_MS = 3000
const STALL_MS = 5000
/** EMA 平滑系数：越大越贴近瞬时值；0.4 在抗抖与跟手之间取中。 */
const SPEED_ALPHA = 0.4

const IDLE: DownloadTelemetry = { speedBytesPerSec: 0, elapsedMs: 0, etaMs: null, stalled: false }

export function useDownloadTelemetry(
  downloadedBytes: number,
  totalBytes: number,
  active: boolean,
  phaseKey?: string,
): DownloadTelemetry {
  const [snapshot, setSnapshot] = useState<DownloadTelemetry>(IDLE)

  const downloadedRef = useRef(downloadedBytes)
  downloadedRef.current = downloadedBytes
  const totalRef = useRef(totalBytes)
  totalRef.current = totalBytes

  const observedBytesRef = useRef(downloadedBytes)
  const sampleBytesRef = useRef(downloadedBytes)
  const sampleAtRef = useRef(0)
  /** 上次真正收到新字节的时刻：停滞判定只认它。 */
  const lastDataAtRef = useRef(0)
  const speedRef = useRef(0)

  useEffect(() => {
    setSnapshot(IDLE)
    if (!active) return
    const startedAt = performance.now()
    observedBytesRef.current = downloadedRef.current
    sampleBytesRef.current = downloadedRef.current
    sampleAtRef.current = startedAt
    lastDataAtRef.current = startedAt
    speedRef.current = 0

    const timer = window.setInterval(() => {
      const tickAt = performance.now()
      const downloaded = downloadedRef.current
      const remaining = totalRef.current - downloaded
      const complete = totalRef.current > 0 && remaining <= 0
      const stalled = !complete && tickAt - lastDataAtRef.current >= STALL_MS
      const sampleDuration = tickAt - sampleAtRef.current
      const updateTransfer = sampleDuration >= TRANSFER_UPDATE_MS
      if (complete || stalled) {
        speedRef.current = 0
        sampleBytesRef.current = downloaded
        sampleAtRef.current = tickAt
      } else if (updateTransfer) {
        const rate = ((downloaded - sampleBytesRef.current) * 1000) / sampleDuration
        speedRef.current = speedRef.current === 0 ? rate : SPEED_ALPHA * rate + (1 - SPEED_ALPHA) * speedRef.current
        sampleBytesRef.current = downloaded
        sampleAtRef.current = tickAt
      }
      const speed = speedRef.current
      setSnapshot(previous => {
        let etaMs = previous.etaMs
        if (remaining <= 0 || speed <= 0) etaMs = null
        else if (updateTransfer) etaMs = Math.round((remaining * 1000) / speed)
        return { speedBytesPerSec: speed, elapsedMs: tickAt - startedAt, etaMs, stalled }
      })
    }, TICK_MS)
    return () => window.clearInterval(timer)
  }, [active, phaseKey])

  useEffect(() => {
    if (!active || downloadedBytes === observedBytesRef.current) return
    const now = performance.now()
    // 下载回退时，从新的字节起点重新采样。
    const restarted = downloadedBytes < observedBytesRef.current
    if (restarted) {
      sampleBytesRef.current = downloadedBytes
      sampleAtRef.current = now
      speedRef.current = 0
    } else if (observedBytesRef.current === 0) {
      // 首次上报可能是已落盘的断点，用它作为后续采样的起点。
      sampleBytesRef.current = downloadedBytes
    }
    observedBytesRef.current = downloadedBytes
    lastDataAtRef.current = now
    setSnapshot(previous => restarted || previous.stalled
      ? { ...previous, speedBytesPerSec: 0, etaMs: null, stalled: false }
      : previous)
  }, [downloadedBytes, active, phaseKey])

  if (totalBytes > 0 && downloadedBytes >= totalBytes) {
    return { ...snapshot, speedBytesPerSec: 0, etaMs: null, stalled: false }
  }
  return totalBytes > 0 ? snapshot : { ...snapshot, etaMs: null }
}

/** 体积/速率共用的人类可读字节数；与界面原有的 formatBytes 同口径（1024 进制，一位小数）。 */
export function formatByteCount(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / (1024 ** index)
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}

/**
 * 时长格式化：
 * 不到一分钟给秒；不到一小时给「分 + 秒」；再长给「小时 + 分」。
 * 剩余时间也复用它——ETA 本身是估算，秒级精度在长下载时反而是噪声。
 * 语言跟随应用设置（插值数据不进词典，单位得在这里本地化）。
 */
export function formatDuration(ms: number): string {
  const lang: Language | null = readLanguage()
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  // 英文用 h/m/s 缩写；其余语言用各自的时间单位与数字间距（简体中文「5 秒」，繁体/日/韩「5秒」）。
  if (lang === 'en') {
    if (totalSeconds < 60) return `${totalSeconds}s`
    const enMinutes = Math.floor(totalSeconds / 60)
    const enSeconds = totalSeconds % 60
    if (enMinutes < 60) return enSeconds === 0 ? `${enMinutes}m` : `${enMinutes}m ${String(enSeconds).padStart(2, '0')}s`
    return `${Math.floor(enMinutes / 60)}h ${enMinutes % 60}m`
  }
  const units = DURATION_UNITS[lang ?? 'zh-CN']
  if (totalSeconds < 60) return `${totalSeconds}${units.space}${units.second}`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes < 60) return seconds === 0
    ? `${minutes}${units.space}${units.minute}`
    : `${minutes}${units.space}${units.minuteShort} ${String(seconds).padStart(2, '0')}${units.space}${units.second}`
  const hours = Math.floor(minutes / 60)
  return `${hours}${units.space}${units.hour} ${minutes % 60}${units.space}${units.minuteShort}`
}

/**
 * 各语言的时间单位。
 *
 * `minute` 是「整分」时单独出现的写法（中文写「3 分钟」），`minuteShort` 是
 * 与秒并列或跟在小时后出现的短写法（「3 分 05 秒」「2 小时 15 分」）——
 * 这两种场合中文的用词本来就不同，合成一个字段会把「3 分 05 秒」写成「3 分钟 05 秒」。
 * `space` 只有简体中文在数字与单位之间留空格，其余语言连写。
 */
const DURATION_UNITS: Readonly<Record<Language, {
  second: string
  minute: string
  minuteShort: string
  hour: string
  space: string
}>> = {
  'zh-CN': { second: '秒', minute: '分钟', minuteShort: '分', hour: '小时', space: ' ' },
  'zh-TW': { second: '秒', minute: '分鐘', minuteShort: '分', hour: '小時', space: '' },
  en: { second: 's', minute: 'm', minuteShort: 'm', hour: 'h', space: '' },
  ja: { second: '秒', minute: '分', minuteShort: '分', hour: '時間', space: '' },
  ko: { second: '초', minute: '분', minuteShort: '분', hour: '시간', space: '' },
}
