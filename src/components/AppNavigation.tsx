import appMark from '../assets/app-mark.png'
import { t } from '../i18n'
import { isSettingsView, type AppView, isPluginView } from '../settingsDirectory'
import type { ReactNode } from 'react'
import { triggerHaptic } from '../platform/haptics'
import { Settings2, Blocks, MessageSquare } from 'lucide-react'

export function Brand() {
  return (
    <div className="brand" aria-label="DeepSeek Harness">
      <span className="brand-symbol" aria-hidden="true"><img src={appMark} alt="" width={26} height={26} /></span>
      <span className="brand-name">deepseek</span>
      <span className="brand-badge">HARNESS</span>
    </div>
  )
}

interface AppSidebarProps {
  activeView: AppView
  onNavigate: (view: AppView) => void
}

// 侧栏和底部导航共用归属判断，从设置打开的独立页面仍高亮设置。
function isSettingsTab(view: AppView): boolean {
  return isSettingsView(view) || view === 'environment' || view === 'terminal' || view === 'files' || view === 'companion'
}

/**
 * 外壳导航轨道：窄屏保留图标，宽屏显示文字。
 *
 * 入口只负责切换外壳视图，真正的 Harness 会话仍由运行时页面管理；
 * 因此侧栏不会把会话正文、凭据或终端输出放进 DOM。
 */
export function AppSidebar({ activeView, onNavigate }: AppSidebarProps) {
  const item = (view: AppView, label: string, icon: ReactNode, active: boolean, className = '') => (
    <button
      className={`sidebar-item ${active ? 'is-active' : ''} ${className}`}
      type="button"
      aria-label={t(label)}
      aria-current={active ? 'page' : undefined}
      title={t(label)}
      onClick={() => {
        if (!active) triggerHaptic('light')
        onNavigate(view)
      }}
    >
      {icon}<span>{t(label)}</span>
    </button>
  )

  return (
    <aside className="app-sidebar" aria-label={t('应用导航')}>
      <button
        className={`sidebar-mark ${activeView === 'sessions' ? 'is-active' : ''}`}
        type="button"
        aria-label={t('会话管理')}
        aria-current={activeView === 'sessions' ? 'page' : undefined}
        title={t('会话管理')}
        onClick={() => {
          if (activeView !== 'sessions') triggerHaptic('light')
          onNavigate('sessions')
        }}
      >
        <img className="app-mark" src={appMark} alt="" width={26} height={26} />
        <span>{t('会话')}</span>
      </button>
      <nav className="sidebar-nav">
        {item('conversation', '对话', <MessageSquare size={20} />, activeView === 'conversation')}
        {item('plugins', '插件管理', <Blocks size={20} />, isPluginView(activeView))}
      </nav>
      <div className="sidebar-bottom">
        {item('settings', '应用设置', <Settings2 size={20} />, isSettingsTab(activeView))}
      </div>
    </aside>
  )
}

/** 手机横竖屏使用底部导航；会话管理由页头鲸鱼入口打开。 */
export function BottomNavigation({ activeView, onNavigate }: AppSidebarProps) {
  const items: { view: AppView; label: string; icon: ReactNode; active: boolean }[] = [
    { view: 'conversation', label: '首页', icon: <MessageSquare size={20} />, active: activeView === 'conversation' || activeView === 'sessions' },
    { view: 'plugins', label: '插件', icon: <Blocks size={20} />, active: isPluginView(activeView) },
    { view: 'settings', label: '设置', icon: <Settings2 size={20} />, active: isSettingsTab(activeView) },
  ]
  return (
    <nav className="bottom-navigation" aria-label={t('底部导航')}>
      {items.map(item => (
        <button key={item.view} type="button" className={`bottom-navigation-item ${item.active ? 'is-active' : ''}`}
          aria-label={t(item.label)} title={t(item.label)} aria-current={item.active ? 'page' : undefined}
          onClick={() => {
            if (!item.active) triggerHaptic('light')
            onNavigate(item.view)
          }}>
          {item.icon}
          <span>{t(item.label)}</span>
        </button>
      ))}
    </nav>
  )
}
