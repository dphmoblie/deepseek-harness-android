import { useEffect, useState } from 'react'
import {
  BookOpen,
  Bug,
  CheckCircle2,
  ChevronRight,
  Compass,
  HelpCircle,
  KeyRound,
  MessageSquareText,
  Sparkles,
  X,
} from 'lucide-react'
import { t } from '../i18n'
import { triggerHaptic } from '../platform/haptics'
import { hasConfiguredModelCredential } from '../modelProviders'
import type { RuntimeSettings, RuntimeState } from '../platform/types'
import { useVisualEffects } from '../visualEffects'
import { FourPointStar, WhaleStickerCard } from './WhaleMascot'
import {
  readFirstUseCompleted,
  readNoviceGuideDismissed,
  subscribeFirstUseGuideState,
  writeNoviceGuideDismissed,
} from '../firstUseGuideState'
import './NoviceGuide.css'

export interface NoviceLaunchGuideProps {
  runtime: RuntimeState
  settings: RuntimeSettings | null
  firstUseCompleted?: boolean
  onOpenModels: () => void
  onOpenDiagnostics: () => void
  onOpenHelp: (initialTab?: NoviceHelpTab) => void
}

export type NoviceHelpTab = 'steps' | 'glossary' | 'troubleshoot'

/**
 * 首页新手引导卡（可折叠收纳）：
 * 面向完全未接触过 AI 的用户，把「Ubuntu 运行环境」「API Key」「Harness」翻译成三步白话路线，
 * 并用深海鲸鱼娘贴纸与星辉点缀保持应用统一的美术质感。
 */
export function NoviceLaunchGuide({
  runtime,
  settings,
  firstUseCompleted = false,
  onOpenModels,
  onOpenDiagnostics,
  onOpenHelp,
}: NoviceLaunchGuideProps) {
  const [dismissed, setDismissed] = useState<boolean>(() => readNoviceGuideDismissed() || readFirstUseCompleted() || firstUseCompleted)
  const [manuallyReopened, setManuallyReopened] = useState(false)
  const richEffects = useVisualEffects() === 'rich'

  useEffect(() => subscribeFirstUseGuideState(() => {
    setDismissed(readNoviceGuideDismissed() || (!manuallyReopened && readFirstUseCompleted()))
  }), [manuallyReopened])

  const effectivelyDismissed = dismissed || (!manuallyReopened && firstUseCompleted)

  const installed = runtime.installedVersion !== undefined || ['ready', 'running', 'stopping'].includes(runtime.phase)
  const modelReady = settings !== null && hasConfiguredModelCredential(settings)
  const isError = runtime.phase === 'error'
  const sticker = isError ? 'error' : installed ? (modelReady ? 'running' : 'default') : 'sleep'

  const dismiss = (): void => {
    triggerHaptic('light')
    setManuallyReopened(false)
    writeNoviceGuideDismissed(true)
    setDismissed(true)
  }

  const reopen = (): void => {
    triggerHaptic('light')
    setManuallyReopened(true)
    writeNoviceGuideDismissed(false)
    setDismissed(false)
  }

  if (effectivelyDismissed) {
    return (
      <div className="novice-reopen-bar">
        <button className="novice-reopen-chip" type="button" onClick={reopen}>
          <Compass size={15} />
          <span>{t('展开初次使用引导')}</span>
        </button>
        <button className="novice-reopen-chip" type="button" onClick={() => onOpenHelp('glossary')}>
          <BookOpen size={15} />
          <span>{t('名词速查')}</span>
        </button>
        <button className="novice-reopen-chip" type="button" onClick={onOpenDiagnostics}>
          <Bug size={15} />
          <span>{t('报错反馈')}</span>
        </button>
      </div>
    )
  }

  const prompts = [
    t('帮我把这段想法润色成更礼貌的回复'),
    t('给我制定一份一周入门学习计划'),
    t('把这篇长文章总结成 3 条要点'),
  ]

  return (
    <section className="novice-guide-card" aria-labelledby="novice-guide-title">
      <div className="novice-guide-head">
        <div className="novice-guide-avatar">
          <WhaleStickerCard sticker={sticker} size={52} lazy={false} />
        </div>
        <div className="novice-guide-head-copy">
          <span className="novice-badge">
            {richEffects && <FourPointStar size={10} />}
            {t('初次使用引导')}
          </span>
          <h3 id="novice-guide-title">{t('第一次用 AI？跟着这三步就行')}</h3>
          <p>{t('不需要懂专业术语，设置里的进阶开关全部保持默认也能顺畅使用。')}</p>
        </div>
        <button
          className="icon-button novice-guide-dismiss"
          type="button"
          aria-label={t('收起初次使用引导')}
          title={t('收起初次使用引导')}
          onClick={dismiss}
        >
          <X size={16} />
        </button>
      </div>

      <ol className="novice-steps">
        <li className={`novice-step${installed ? ' is-done' : ' is-next'}`}>
          <span className="novice-step-index" aria-hidden="true">
            {installed ? <CheckCircle2 size={16} /> : '1'}
          </span>
          <div className="novice-step-body">
            <strong>
              {t('装好手机里的 AI 工作间')}
              <span className={`novice-step-tag${installed ? ' done' : ''}`}>
                {installed ? t('已完成') : t('第一步')}
              </span>
            </strong>
            <p>
              {installed
                ? t('离线运行环境已经准备好了，以后每次打开都能直接使用。')
                : t('点上方主按钮装好离线运行环境（类似给 AI 搭一个小房间），只装一次即可。')}
            </p>
          </div>
        </li>

        <li className={`novice-step${modelReady ? ' is-done' : installed ? ' is-next' : ''}`}>
          <span className="novice-step-index" aria-hidden="true">
            {modelReady ? <CheckCircle2 size={16} /> : '2'}
          </span>
          <div className="novice-step-body">
            <strong>
              {t('给 AI 接上“大脑”')}
              <span className={`novice-step-tag${modelReady ? ' done' : ''}`}>
                {modelReady ? t('已配置') : t('免填也可用')}
              </span>
            </strong>
            <p>
              {modelReady
                ? t('已经检测到可用模型接入，进入对话页就能马上开始提问。')
                : t('初次使用推荐直接进对话页登录 DeepSeek 账号即可使用；如果你有 API Key，也可以去填密钥。')}
            </p>
          </div>
          {!modelReady && (
            <button className="novice-step-link" type="button" onClick={onOpenModels}>
              <KeyRound size={14} />
              <span>{t('填密钥')}</span>
            </button>
          )}
        </li>

        <li className={`novice-step${installed ? ' is-next' : ''}`}>
          <span className="novice-step-index" aria-hidden="true">3</span>
          <div className="novice-step-body">
            <strong>
              {t('打开对话，像聊天一样提问')}
              <span className="novice-step-tag">{t('试试这些')}</span>
            </strong>
            <div className="novice-prompt-chips">
              {prompts.map(sample => (
                <span className="novice-prompt-chip" key={sample}>
                  <MessageSquareText size={12} aria-hidden="true" />
                  <span>{sample}</span>
                </span>
              ))}
            </div>
          </div>
        </li>
      </ol>

      <div className="novice-guide-footer">
        <button className="novice-footer-btn" type="button" onClick={() => onOpenHelp('glossary')}>
          <BookOpen size={15} />
          <span>{t('30 秒常用词速查')}</span>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        <button className="novice-footer-btn" type="button" onClick={onOpenDiagnostics}>
          <Bug size={15} />
          <span>{t('遇到报错或点不动？')}</span>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>
    </section>
  )
}

interface NoviceHelpDialogProps {
  initialTab?: NoviceHelpTab
  onClose: () => void
  onOpenDiagnostics: () => void
  onOpenModels: () => void
}

/**
 * 「新手指南与名词速查」弹窗：
 * 分三栏解答新手最高频的三个困惑——怎么一步步用起来、专业名词都是啥意思、卡死/报错怎么快速反馈。
 */
export function NoviceHelpDialog({
  initialTab = 'steps',
  onClose,
  onOpenDiagnostics,
  onOpenModels,
}: NoviceHelpDialogProps) {
  const [tab, setTab] = useState<NoviceHelpTab>(initialTab)

  const glossaryItems = [
    {
      term: t('Harness（对话窗口）'),
      badge: t('日常主力'),
      desc: t('就是你和 AI 聊天的界面。点首页的「打开对话」就会进入这里，可以发文字、传文件，也能让 AI 帮你完成任务。'),
    },
    {
      term: t('运行环境（Ubuntu）'),
      badge: t('只装一次'),
      desc: t('装在手机里的迷你隔离工作间，只供 AI 自己运行脚本和整理文件，不会动你手机里的照片或其它软件。'),
    },
    {
      term: t('API Key（模型密钥）'),
      badge: t('初次使用可跳过'),
      desc: t('类似模型平台的按量计费门卡（一般以 sk- 开头）。初次使用直接进对话登录 DeepSeek 账号就能聊，不需要一开始就研究密钥。'),
    },
    {
      term: t('插件 / Shizuku / Root / 终端'),
      badge: t('进阶可选'),
      desc: t('给高级玩家做手机自动化或开发调试用的功能。如果你只是想日常对话、写作或整理文件，这些全部保持默认关闭即可。'),
    },
  ]

  return (
    <div className="dialog-backdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className="dialog novice-help-dialog" role="dialog" aria-modal="true" aria-labelledby="novice-help-title">
        <button className="dialog-close" type="button" aria-label={t('关闭使用指南')} onClick={onClose}>
          <X size={19} />
        </button>

        <div className="novice-help-header">
          <WhaleStickerCard sticker={tab === 'troubleshoot' ? 'error' : 'default'} size={52} lazy={false} />
          <div>
            <span className="novice-badge"><Sparkles size={11} />{t('初次使用说明')}</span>
            <h2 id="novice-help-title">{t('初次使用与排障指南')}</h2>
          </div>
        </div>

        <div className="novice-tabs" role="tablist" aria-label={t('使用指南分类')}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'steps'}
            className={`novice-tab${tab === 'steps' ? ' is-active' : ''}`}
            onClick={() => { triggerHaptic('light'); setTab('steps') }}
          >
            <Compass size={15} />{t('三步上手')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'glossary'}
            className={`novice-tab${tab === 'glossary' ? ' is-active' : ''}`}
            onClick={() => { triggerHaptic('light'); setTab('glossary') }}
          >
            <BookOpen size={15} />{t('常用词速查')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'troubleshoot'}
            className={`novice-tab${tab === 'troubleshoot' ? ' is-active' : ''}`}
            onClick={() => { triggerHaptic('light'); setTab('troubleshoot') }}
          >
            <HelpCircle size={15} />{t('遇到报错')}
          </button>
        </div>

        <div className="novice-help-body">
          {tab === 'steps' && (
            <div className="novice-help-section">
              <div className="novice-tip-card">
                <strong>{t('第 1 步 · 安装运行环境')}</strong>
                <p>{t('在首页点击安装按钮等待完成。如果安装包内置了镜像，全程无需流量即可装完。')}</p>
              </div>
              <div className="novice-tip-card">
                <strong>{t('第 2 步 · 账号登录或填写密钥')}</strong>
                <p>{t('最省心的方法：直接点「打开对话」，在对话页面内登录 DeepSeek 账号即可使用。如果你已有其它平台的 API Key，也可在「模型与密钥」粘贴保存。')}</p>
              </div>
              <div className="novice-tip-card">
                <strong>{t('第 3 步 · 像发微信一样和 AI 交流')}</strong>
                <p>{t('直接用大白话告诉 AI 你想做什么即可。例如「帮我把下面几句话改成正式一点的邮件」或「用小学生也能听懂的话解释什么是通货膨胀」。')}</p>
              </div>
              <p className="novice-quiet-note">
                {t('提示：设置页里有很多专业选项，都是为高级自动化场景准备的。初次使用只需关心「模型与密钥」和「日志记录与导出」。')}
              </p>
            </div>
          )}

          {tab === 'glossary' && (
            <div className="novice-help-section">
              {glossaryItems.map(item => (
                <div className="novice-glossary-item" key={item.term}>
                  <div className="novice-glossary-head">
                    <strong>{item.term}</strong>
                    <span className="novice-step-tag">{item.badge}</span>
                  </div>
                  <p>{item.desc}</p>
                </div>
              ))}
            </div>
          )}

          {tab === 'troubleshoot' && (
            <div className="novice-help-section">
              <div className="novice-tip-card">
                <strong>{t('1. 点不动、白屏或对话报错时别急着卸载')}</strong>
                <p>{t('应用已自动记录对话接口报错、页面脚本异常和按钮无响应事件，并自动隐藏密钥与敏感路径，不含你的聊天内容。')}</p>
              </div>
              <div className="novice-tip-card">
                <strong>{t('2. 一键复制「问题反馈包」')}</strong>
                <p>{t('进入「日志记录与导出」，点击「复制问题反馈包」。系统会先尝试用中文直接告诉你常见原因和解决办法。')}</p>
              </div>
              <div className="novice-tip-card">
                <strong>{t('3. 发到交流群或 GitHub')}</strong>
                <p>{t('如果仍未解决，把刚复制的反馈包贴到 QQ 交流群（1108895375）或 GitHub Issues，再补一句你刚才点了什么按钮即可。')}</p>
              </div>
            </div>
          )}
        </div>

        <div className="dialog-actions novice-help-actions">
          {tab === 'troubleshoot' ? (
            <button
              className="button button-primary"
              type="button"
              onClick={() => { onClose(); onOpenDiagnostics() }}
            >
              <Bug size={16} />{t('前往日志与一键反馈')}
            </button>
          ) : (
            <button
              className="button button-secondary"
              type="button"
              onClick={() => { onClose(); onOpenModels() }}
            >
              <KeyRound size={16} />{t('去配置模型')}
            </button>
          )}
          <button
            className={`button ${tab === 'troubleshoot' ? 'button-secondary' : 'button-primary'}`}
            type="button"
            onClick={onClose}
          >
            {t('知道了')}
          </button>
        </div>
      </div>
    </div>
  )
}
