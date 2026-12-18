import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveLanguage } from '../i18n'
import { NoviceHelpDialog, NoviceLaunchGuide } from './NoviceGuide'
import {
  FIRST_USE_COMPLETED_KEY,
  NOVICE_GUIDE_DISMISSED_KEY,
  markFirstUseCompleted,
} from '../firstUseGuideState'
import type { RuntimeSettings, RuntimeState } from '../platform/types'

const notInstalled: RuntimeState = {
  phase: 'not-installed',
  architecture: 'arm64-v8a',
  updateAvailable: false,
  downloadedBytes: 0,
  totalBytes: 0,
  runnerAvailable: true,
}

const ready: RuntimeState = {
  ...notInstalled,
  phase: 'ready',
  installedVersion: '2026.08.17',
}

const emptySettings: RuntimeSettings = {
  manifestUrl: '',
  manifestSha256: '',
  keepScreenAwake: true,
  terminalFontSize: 14,
  configuredModelProviders: [],
  pageNetworkAccess: 'app',
}

describe('NoviceGuide', () => {
  beforeEach(async () => {
    window.localStorage.clear()
    await saveLanguage('zh-CN')
  })

  it('未安装与未配密钥时展示三步引导，支持收起与重新展开', () => {
    const onOpenModels = vi.fn()
    const onOpenDiagnostics = vi.fn()
    const onOpenHelp = vi.fn()

    render(
      <NoviceLaunchGuide
        runtime={notInstalled}
        settings={emptySettings}
        onOpenModels={onOpenModels}
        onOpenDiagnostics={onOpenDiagnostics}
        onOpenHelp={onOpenHelp}
      />,
    )

    expect(screen.getByText('第一次用 AI？跟着这三步就行')).toBeInTheDocument()
    expect(screen.getByText('第一步')).toBeInTheDocument()
    expect(screen.getByText('免填也可用')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '填密钥' }))
    expect(onOpenModels).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: /30 秒常用词速查/ }))
    expect(onOpenHelp).toHaveBeenCalledWith('glossary')

    fireEvent.click(screen.getByRole('button', { name: /遇到报错或点不动/ }))
    expect(onOpenDiagnostics).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: '收起初次使用引导' }))
    expect(window.localStorage.getItem(NOVICE_GUIDE_DISMISSED_KEY)).toBe('1')
    expect(screen.queryByText('第一次用 AI？跟着这三步就行')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '展开初次使用引导' }))
    expect(screen.getByText('第一次用 AI？跟着这三步就行')).toBeInTheDocument()
  })

  it('完成初次使用后自动折叠引导卡，避免反复打扰', () => {
    markFirstUseCompleted()
    expect(window.localStorage.getItem(FIRST_USE_COMPLETED_KEY)).toBe('1')
    render(
      <NoviceLaunchGuide
        runtime={ready}
        settings={emptySettings}
        onOpenModels={vi.fn()}
        onOpenDiagnostics={vi.fn()}
        onOpenHelp={vi.fn()}
      />,
    )
    expect(screen.queryByText('第一次用 AI？跟着这三步就行')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '展开初次使用引导' })).toBeInTheDocument()
  })

  it('已装环境且已配密钥时标记前两步完成并隐藏填密钥入口', () => {
    render(
      <NoviceLaunchGuide
        runtime={ready}
        settings={{ ...emptySettings, configuredModelProviders: ['deepseek'] }}
        onOpenModels={vi.fn()}
        onOpenDiagnostics={vi.fn()}
        onOpenHelp={vi.fn()}
      />,
    )

    expect(screen.getByText('已完成')).toBeInTheDocument()
    expect(screen.getByText('已配置')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '填密钥' })).not.toBeInTheDocument()
  })

  it('初次使用指南弹窗支持在三步上手、常用词速查与遇到报错之间切换并跳转反馈页', () => {
    const onClose = vi.fn()
    const onOpenDiagnostics = vi.fn()
    const onOpenModels = vi.fn()

    render(
      <NoviceHelpDialog
        initialTab="steps"
        onClose={onClose}
        onOpenDiagnostics={onOpenDiagnostics}
        onOpenModels={onOpenModels}
      />,
    )

    expect(screen.getByText('第 1 步 · 安装运行环境')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: '常用词速查' }))
    expect(screen.getByText('Harness（对话窗口）')).toBeInTheDocument()
    expect(screen.getByText('API Key（模型密钥）')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: '遇到报错' }))
    expect(screen.getByText(/一键复制「问题反馈包」/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '前往日志与一键反馈' }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(onOpenDiagnostics).toHaveBeenCalledOnce()
  })
})
