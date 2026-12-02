import { useEffect, useId, useRef, useState } from 'react'
import { ListFilter } from 'lucide-react'
import { t } from '../i18n'
import { runtimeBridge } from '../platform/native'
import type { MailboxSessionFiles, RuntimeSessionListReason, RuntimeSessionListResult } from '../platform/types'
import './MailboxSessionFilter.css'

const catalogErrors = {
  RUNTIME_NOT_INSTALLED: '运行环境还没安装，读不到会话列表；这不代表没有会话。',
  SESSION_CATALOG_TIMEOUT: '读取会话列表超时；这不代表没有会话。',
  SESSION_CATALOG_FAILED: '暂时读不到会话列表；这不代表没有会话。',
} satisfies Record<RuntimeSessionListReason, string>

interface MailboxSessionFilterProps {
  onChange: (filter: MailboxSessionFiles | null) => void
}

export function MailboxSessionFilter({ onChange }: MailboxSessionFilterProps) {
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [catalog, setCatalog] = useState<RuntimeSessionListResult | null>(null)
  const [sessionId, setSessionId] = useState('')
  const [query, setQuery] = useState<'idle' | 'loading' | 'failed' | 'ready' | 'truncated'>('idle')
  const catalogRequest = useRef(0)
  const queryRequest = useRef(0)

  useEffect(() => () => {
    catalogRequest.current += 1
    queryRequest.current += 1
  }, [])

  async function loadCatalog() {
    const request = ++catalogRequest.current
    setCatalog(null)
    try {
      const result = await runtimeBridge.listSessions()
      if (request === catalogRequest.current) setCatalog(result)
    } catch {
      if (request === catalogRequest.current) {
        setCatalog({ status: 'unavailable', reason: 'SESSION_CATALOG_FAILED' })
      }
    }
  }

  async function selectSession(id: string) {
    // 切换会话、清除筛选或卸载后，旧请求的结果不能覆盖当前列表。
    const request = ++queryRequest.current
    setSessionId(id)
    onChange(null)
    if (!id) {
      setQuery('idle')
      return
    }
    setQuery('loading')
    try {
      const result = await runtimeBridge.listMailboxSessionFiles(id)
      if (request !== queryRequest.current) return
      onChange(result)
      setQuery(result.truncated ? 'truncated' : 'ready')
    } catch {
      if (request === queryRequest.current) setQuery('failed')
    }
  }

  function toggle() {
    setOpen(!open)
    if (open) {
      catalogRequest.current += 1
      void selectSession('')
    } else if (catalog?.status !== 'ready') {
      void loadCatalog()
    }
  }

  return (
    <div className="fm-session-filter">
      <button type="button" className="fm-link" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
        <ListFilter size={16} aria-hidden="true" />
        {t('按会话筛选')}
      </button>
      <div id={panelId} hidden={!open}>
        {open && catalog === null && <p className="fm-note" role="status">{t('正在读取会话…')}</p>}
        {open && catalog?.status === 'unavailable' && <div role="status">
          <p className="fm-note">{t(catalogErrors[catalog.reason])}</p>
          <button type="button" className="fm-link" onClick={() => void loadCatalog()}>{t('重新读取')}</button>
        </div>}
        {open && catalog?.status === 'ready' && <>
          {catalog.sessions.length > 0 ? <div className="field">
            <select aria-label={t('选择会话')} value={sessionId} onChange={event => void selectSession(event.currentTarget.value)}>
              <option value="">{t('全部文件')}</option>
              {catalog.sessions.map(session => <option key={session.id} value={session.id}>
                {session.title || t('未命名会话')} · {new Date(session.updatedAt).toLocaleString()}
              </option>)}
            </select>
          </div> : !catalog.truncated && <p className="fm-note">{t('暂无会话')}</p>}
          {catalog.truncated && <p className="fm-note">{t('会话列表读取不完整')}</p>}
          {query === 'loading' && <p className="fm-note" role="status">{t('正在读取会话文件…')}</p>}
          {query === 'failed' && <div role="status">
            <p className="fm-note">{t('读取会话文件失败，当前显示全部文件。')}</p>
            <button type="button" className="fm-link" onClick={() => void selectSession(sessionId)}>{t('重新读取')}</button>
          </div>}
          {query === 'truncated' && <p className="fm-note" role="status">{t('只读取到该会话的部分文件引用。')}</p>}
        </>}
      </div>
    </div>
  )
}
