window.__ModuleLoader__.load({
  id: '@deepseek-harness/dsh-companion',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState, useSyncExternalStore } = require('react')
    const panelId = 'device-companion'
    const style = `
      .dsh-companion-page{height:100%;overflow:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit}
      .dsh-companion-page .dc-body{box-sizing:border-box;max-width:900px;margin:auto;padding:clamp(16px,4vw,38px)}
      .dsh-companion-page h1,.dsh-companion-page h2{margin:0;font-weight:650;letter-spacing:-.015em}
      .dsh-companion-page h1{font-size:24px}.dsh-companion-page h2{font-size:15px}
      .dsh-companion-page .dc-heading,.dsh-companion-page .dc-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
      .dsh-companion-page .dc-status{display:inline-flex;align-items:center;gap:7px;color:var(--dsw-alias-label-secondary);font-size:13px}
      .dsh-companion-page .dc-status:before{content:'';width:7px;height:7px;border-radius:100%;background:#989b9e}
      .dsh-companion-page .dc-status[data-online=true]:before{background:#42a679}
      .dsh-companion-page .dc-tabs{margin-top:20px;border-bottom:1px solid var(--dsw-alias-border-l3,#7774);display:flex;gap:13px;overflow-x:auto}
      .dsh-companion-page .dc-tab{padding:8px 3px 11px;border:none;border-bottom:2px solid transparent;background:transparent;cursor:pointer;color:inherit;font:inherit;white-space:nowrap}
      .dsh-companion-page .dc-tab[aria-pressed=true]{border-bottom-color:var(--dsw-alias-brand-primary,#4d6bfe);font-weight:650}
      .dsh-companion-page .dc-section{display:grid;gap:12px;padding:18px 0;border-bottom:1px solid var(--dsw-alias-border-l3,#7774)}
      .dsh-companion-page .dc-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(185px,100%),1fr))}
      .dsh-companion-page .dc-stack{display:grid;gap:8px;min-width:0}.dsh-companion-page .dc-muted{margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.55}
      .dsh-companion-page .dc-alert,.dsh-companion-page .dc-notice{padding:9px 12px;margin:12px 0 0;border-left:3px solid #c95244;background:var(--dsw-alias-bg-container,#7771);overflow-wrap:anywhere}
      .dsh-companion-page .dc-notice{border-color:#42a679}.dsh-companion-page .dc-code{font:12px/1.5 ui-monospace,monospace;overflow-wrap:anywhere}
      .dsh-companion-page .dc-action{border:1px solid var(--dsw-alias-border-l2,#7776);border-radius:8px;padding:7px 12px;background:var(--dsw-alias-bg-container,#7771);color:inherit;font:inherit;cursor:pointer;max-width:100%}
      .dsh-companion-page .dc-action[data-primary=true]{background:var(--dsw-alias-brand-primary,#445fe4);border-color:transparent;color:white}
      .dsh-companion-page .dc-action:disabled{opacity:.6;cursor:default}.dsh-companion-page .dc-action:focus-visible,.dsh-companion-page :is(input,textarea,select,button):focus-visible{outline:2px solid #537aff;outline-offset:2px}
      .dsh-companion-page .dc-field{display:grid;gap:5px;font-size:13px;font-weight:550;min-width:0}
      .dsh-companion-page .dc-field :is(input:not([type=checkbox]),select,textarea){box-sizing:border-box;font:inherit;width:100%;padding:7px 9px;border:1px solid var(--dsw-alias-border-l2,#7776);border-radius:8px;background:var(--dsw-alias-bg-base);color:inherit}
      .dsh-companion-page textarea{resize:vertical;min-height:64px}.dsh-companion-page dd{margin:0}
      .dsh-companion-page .dc-device,.dsh-companion-page .dc-file{min-width:0;padding:8px 0;border-bottom:1px solid var(--dsw-alias-border-l3,#7774);overflow-wrap:anywhere}
      .dsh-companion-page .dc-file-list{max-height:260px;overflow:auto}.dsh-companion-page .dc-check{display:flex;align-items:center;gap:8px;font-size:13px}
      .dsh-companion-page .dc-qr-dialog{position:fixed;inset:0;margin:auto;padding:16px;border:0;border-radius:8px;box-sizing:border-box;width:max-content;max-width:calc(100vw - 24px);max-height:calc(100vh - 16px);overflow:auto;background:var(--dsw-alias-bg-base,#fff);color:inherit}
      .dsh-companion-page .dc-qr-dialog::backdrop{background:rgba(0,0,0,.48)}
      .dsh-companion-page .dc-qr-dialog .dc-row{margin-bottom:12px}
      .dsh-companion-page .dc-qr{display:block;height:auto;margin:auto;max-width:100%;image-rendering:pixelated;background:#fff}
      @media(max-width:380px){.dsh-companion-page .dc-qr-dialog{max-width:100vw;padding:0}.dsh-companion-page .dc-qr-dialog .dc-row{margin:8px}}
      .dsh-companion-page .dc-events{max-height:42vh;overflow:auto;display:grid;gap:10px;padding-right:4px}
      .dsh-companion-page .dc-event{background:var(--dsw-alias-bg-container,#7771);border:1px solid var(--dsw-alias-border-l3,#7774);border-radius:8px;padding:9px 11px;overflow-wrap:anywhere}
      .dsh-companion-page .dc-event p{margin:5px 0 0;white-space:pre-wrap}.dsh-companion-page .dc-event strong{font-size:12px}
      .dsh-companion-page .dc-event[data-approval=true]{border-left:3px solid #bc8534}
      .dsh-companion-page .dc-shell-output{max-height:34vh;overflow:auto;margin:0;padding:10px;background:var(--dsw-alias-bg-container,#7771);white-space:pre-wrap;overflow-wrap:anywhere}
    `

    const tabs = [['devices', '设备'], ['sessions', '会话'], ['files', '工作区']]
    const errorMessages = {
      FORBIDDEN: '当前设备没有这项协同权限。',
      UNAUTHORIZED: '请在本机 DSH 中打开设备协同。',
      DEVICE_OFFLINE: '对端设备已离线，请检查设备连接。',
      INVALID_DEVICE: '设备配对已变化，请刷新连接。',
      DEVICE_NOT_PAIRED: '设备配对已变化，请刷新连接。',
      ACCESS_REVOKED: '原设备已更改授权，请重新打开。',
      SESSION_DENIED: '请在原设备共享此会话。',
      SESSION_BUSY: '原会话正在处理消息，请稍后再发送。',
      WORKSPACE_DENIED: '请在原设备确认此会话的工作区权限。',
      WORKSPACE_UNAVAILABLE: '请选择独立于 DSH 运行数据和投递区的项目目录。',
      TRANSFER_UNAVAILABLE: '授权已变化或传输已过期，请重新读取。',
      PATH_INVALID: '请选择已授权目录中的有效相对路径。',
      FILE_CHANGED: '原文件已经更新。请重新读取后再提交修改。',
      FILE_TOO_LARGE: '请选择不超过 2 MiB 的 UTF-8 文本文件。',
      PEER_TIMEOUT: '等待对端回执超时，请核对原设备上的状态。',
      COMPANION_BUSY: '本机协同网关繁忙，请稍后重试。',
      RPC_BUSY: '对端协同请求较多，请稍后重试。',
      COMPANION_NETWORK_UNAVAILABLE: '连接已中断，请检查所选线路和设备状态。',
      COMPANION_TLS_FAILED: '设备证书校验失败，请核对配对信息。',
      RESYNC_REQUIRED: '会话进度已变更，请重新打开会话。',
      FILE_CONFLICT: '原文件已经更新。请重新读取后再提交修改。',
      FILE_NOT_FOUND: '已授权的工作区中找不到此文件。',
      FILE_AMBIGUOUS: '多个已授权工作区含同名文件，请选择实际工作区。',
      CONFLICT: '原文件已经更新。请重新读取后再提交修改。',
      NOT_IMPLEMENTED: '当前网关尚未提供这项能力。',
      UNSUPPORTED_METHOD: '当前网关尚未提供这项能力。',
      SHELL_DENIED: '请在执行设备上允许此会话的远端命令。',
      SHELL_BUSY: '执行设备正在处理其他命令，请稍后再试。',
      SHELL_INVALID: '请检查命令和操作说明。命令最多 16 KiB。',
      SHELL_REQUEST_EXPIRED: '命令请求已过期，请核对两端系统时间再提交。',
      SHELL_REQUEST_CONFLICT: '任务标识已用于其他命令，请检查原任务。',
      SHELL_UNAVAILABLE: '执行设备没有可用的协同命令执行器。',
      SHELL_TIMEOUT: '执行设备等待命令结束超时。',
      SHELL_JOB_UNKNOWN: '执行设备没有此命令的回执，请核对设备状态。',
      SHELL_CLEANUP_UNCONFIRMED: '已请求停止，执行设备未能确认子进程退出。',
      DEVICE_SHELL_DISABLED: '请在安卓上开启可用的设备 Shell 通道。',
      ROOT_APPROVAL_REJECTED: '执行设备拒绝了本次命令。',
      ROOT_APPROVAL_TIMEOUT: '执行设备等待批准超时。',
    }

    function failure(code, message) {
      const error = new Error(errorMessages[code] || message || '协同请求未完成，请检查连接后重试。')
      error.code = code
      return error
    }

    function action(label, handler, { primary = false, disabled = false } = {}) {
      return h('button', { type: 'button', className: 'dc-action', 'data-primary': primary, disabled, onClick: handler }, label)
    }

    function field(label, child) {
      return h('label', { className: 'dc-field' }, label, child)
    }

    function picker(label, rows, value, onChange, empty = '请选择', disabled = false) {
      return field(label, h('select', { value, disabled, onChange: (event) => onChange(event.target.value) },
        h('option', { value: '' }, empty), rows.map(({ id, name }) => h('option', { key: id, value: id }, name))))
    }

    function section(title, key, ...children) {
      return h('section', { className: 'dc-section', key }, h('h2', null, title), ...children)
    }

    function fromRows(value, fieldName, idName) {
      const rows = Array.isArray(value?.[fieldName]) ? value[fieldName] : []
      return rows.filter((row) => typeof row?.[idName] === 'string' && row[idName].length <= 256).map((row) => ({
        ...row, id: row[idName], name: String(row.title || row.name || row[idName]).slice(0, 240),
      }))
    }

    function useAction() {
      const [status, setStatus] = useState({ pending: false, error: '', notice: '' })
      const active = useRef(false)
      function run(work) {
        return async () => {
          if (active.current) return
          active.current = true
          setStatus({ pending: true, error: '', notice: '' })
          try {
            setStatus({ pending: false, error: '', notice: await work() || '' })
          } catch (cause) {
            setStatus({ pending: false, error: cause instanceof Error ? cause.message : '协同请求未完成', notice: '' })
          } finally {
            active.current = false
          }
        }
      }
      return { ...status, run }
    }

    function actionStatus(state) {
      if (state.error) return h('p', { className: 'dc-alert', role: 'alert' }, state.error)
      if (state.notice) return h('p', { className: 'dc-notice', role: 'status' }, state.notice)
      return null
    }

    function PairingCode({ src }) {
      const dialog = useRef(null)
      const image = useRef(null)
      function fit() {
        const code = image.current
        if (!code?.naturalWidth) return
        // 网关按每模块四像素编码。保留原图或按整模块缩放，减少非整数采样对定位图案的影响。
        const available = Math.min(window.innerWidth - 56, window.innerHeight - 104)
        const modules = code.naturalWidth / 4
        const ratio = window.devicePixelRatio || 1
        const pixels = Math.floor(available * ratio / modules)
        code.style.width = Math.min(code.naturalWidth, Math.max(320, modules * pixels / ratio)) + 'px'
      }
      function show() {
        const modal = dialog.current
        if (modal.open) return
        fit()
        if (typeof modal.showModal === 'function') modal.showModal()
        else modal.setAttribute('open', '')
      }
      function close() {
        const modal = dialog.current
        if (typeof modal.close === 'function') modal.close()
        else modal.removeAttribute('open')
      }
      // 原图包含四模块静区，放入浏览器顶层，避免侧栏宽度压缩二维码。
      useEffect(() => {
        show()
        window.addEventListener('resize', fit)
        return () => window.removeEventListener('resize', fit)
      }, [src])
      return h('div', { className: 'dc-stack' },
        action('显示配对二维码', show),
        h('dialog', { ref: dialog, className: 'dc-qr-dialog', 'aria-label': '扫码配对',
          onKeyDown: event => { if (event.key === 'Escape') event.stopPropagation() } },
        h('div', { className: 'dc-row' }, h('h2', null, '扫码配对'), action('关闭', close)),
        h('img', { src, ref: image, onLoad: fit, alt: '一次性配对二维码', className: 'dc-qr' })))
    }

    function DevicePanel({ call, status, peers, refresh }) {
      const [lanHost, setLanHost] = useState(null)
      const [relayUrl, setRelayUrl] = useState(null)
      const [offer, setOffer] = useState(null)
      const offerRequest = useRef(null)
      const [revokePeer, setRevokePeer] = useState('')
      const activity = useAction()
      const interfaces = (Array.isArray(status?.interfaces) ? status.interfaces : []).map((address) => ({ id: address, name: address }))
      const currentLan = lanHost ?? (interfaces.some(({ id }) => id === status?.lan_host) ? status.lan_host : interfaces.length === 1 ? interfaces[0].id : '')
      const currentRelay = relayUrl ?? status?.relay_url ?? ''
      useEffect(() => () => offerRequest.current?.abort(), [])
      async function generateOffer() {
        offerRequest.current?.abort()
        offerRequest.current = new AbortController()
        const { signal } = offerRequest.current
        setOffer(null)
        // 旧版网关没有邀请标识，只能按发码前后的设备列表识别新设备。
        const known = status?.offer_id === undefined ? await call('gateway.peers', {}, signal) : null
        if (signal.aborted) return
        const result = await call('gateway.pair.offer', {}, signal)
        if (signal.aborted) return
        const id = result?.offer_id
        const expiresAt = typeof result?.expires_at === 'number' ? result.expires_at : Date.parse(result?.expires_at || '')
        if (typeof result?.invitation !== 'string' || !result.invitation || result.invitation.length > 8_192 ||
            !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt - Date.now() > 2_147_483_647) throw failure('INVALID_RESPONSE')
        if ((!known || id !== undefined) && (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id))) {
          throw failure('INVALID_RESPONSE')
        }
        const qrPng = /^data:image\/png;base64,[A-Za-z0-9+/=]{1,262144}$/u.test(result.qr_png || '') ? result.qr_png : null
        setOffer({ invitation: result.invitation, id, expiresAt, qrPng,
          knownPeers: known && new Set(fromRows(known, 'peers', 'device_id').map(peer => peer.id)) })
      }
      useEffect(() => {
        if (!offer?.invitation) return undefined
        const controller = new AbortController()
        const { signal } = controller
        const expire = () => {
          if (Date.now() < offer.expiresAt) return false
          setOffer(current => current === offer ? { expired: true } : current)
          return true
        }
        const timeout = setTimeout(expire, Math.max(0, offer.expiresAt - Date.now()))
        let retry
        let checking = false
        async function checkPairing() {
          if (signal.aborted || expire() || checking) return
          clearTimeout(retry)
          checking = true
          try {
            const result = await call(offer.id ? 'gateway.status' : 'gateway.peers', {}, signal)
            if (signal.aborted || expire()) return
            const changed = offer.id ? result.offer_id !== offer.id :
              fromRows(result, 'peers', 'device_id').some(peer => !offer.knownPeers.has(peer.id))
            if (changed) {
              setOffer(current => current === offer ? null : current)
              await refresh(offerRequest.current.signal)
              return
            }
          } catch {
            // 短暂离线时仍按原截止时间清理邀请。
          } finally {
            checking = false
          }
          if (!signal.aborted) retry = setTimeout(checkPairing, 2_000)
        }
        // 刷新连接时重新取样，避免发码前已发出的状态请求迟到，误清新邀请。
        void checkPairing()
        document.addEventListener('visibilitychange', checkPairing)
        return () => {
          controller.abort()
          clearTimeout(retry)
          clearTimeout(timeout)
          document.removeEventListener('visibilitychange', checkPairing)
        }
      }, [offer, status, call])
      return [
        section('连接线路', 'trace', h('dl', { className: 'dc-stack' },
          h('div', { className: 'dc-row' }, h('dt', null, '当前线路'), h('dd', null,
            { lan: '局域网直连', relay: '公网 HTTPS 中转', local: '本机网关' }[status?.mode] || '未连接')),
          status?.device_id && h('div', { className: 'dc-row' }, h('dt', null, '本机设备标识'),
            h('dd', { className: 'dc-code' }, status.device_id))),
          status?.can_configure_lan && h('div', { className: 'dc-stack' },
            picker('局域网 IP', interfaces, currentLan, setLanHost, '选择和手机同网的网卡', activity.pending),
            status.lan_error && h('p', { className: 'dc-alert', role: 'alert' }, '无法使用已选网卡，请确认电脑已连接局域网。'),
            action('应用局域网设置', activity.run(async () => {
              await call('gateway.lan.start', { host: currentLan })
              setLanHost(null)
              setOffer(null)
              await refresh()
              return '已启用局域网地址。'
            }), { disabled: activity.pending || !currentLan })),
          status?.can_configure_relay && h('div', { className: 'dc-stack' },
            field('公网 HTTPS 中转地址', h('input', { type: 'url', autoComplete: 'off', maxLength: 240,
              placeholder: 'https://relay.example.com', value: currentRelay, onChange: (event) => setRelayUrl(event.target.value) })),
            status.relay_error && h('p', { className: 'dc-alert', role: 'alert' }, '无法连接中转，请核对地址和服务状态。'),
            h('div', { className: 'dc-row' }, action('启用中转', activity.run(async () => {
              await call('gateway.relay.configure', { endpoint: currentRelay.trim() })
              setRelayUrl(null)
              await refresh()
              return '已启用 HTTPS 中转。'
            }), { disabled: activity.pending || !currentRelay.trim() }), status.relay_url && action('停用中转', activity.run(async () => {
              await call('gateway.relay.configure', { endpoint: null })
              setRelayUrl(null)
              await refresh()
              return '已切换到局域网。'
            }), { disabled: activity.pending }), action('复制中转登记信息', activity.run(async () => {
              const registration = await call('gateway.relay.registration')
              await navigator.clipboard.writeText(JSON.stringify(registration.peers, null, 2))
              return '已复制设备登记信息。'
            }), { disabled: activity.pending || peers.length === 0 }))),
          status?.platform === 'android' && h('p', { className: 'dc-muted' }, '在安卓应用「设置 → 设备协同」中更改连接线路或保活设置。')),
        section('配对设备', 'pair', status?.platform === 'android'
          ? h('p', { className: 'dc-muted' }, '从电脑生成配对邀请，在安卓应用「设置 → 设备协同」中扫码。')
          : h('div', { className: 'dc-stack' },
            h('p', { className: 'dc-muted' }, '生成一次性邀请后，用手机扫码或填入邀请。'),
            action('生成配对邀请', activity.run(generateOffer), { disabled: activity.pending || !status?.can_offer }),
            offer?.invitation && h('div', { className: 'dc-stack' },
              offer.qrPng && h(PairingCode, { src: offer.qrPng }),
              field('一次性邀请', h('input', { value: offer.invitation, readOnly: true, type: 'password', autoComplete: 'off' })),
              action('复制邀请', activity.run(async () => {
                if (Date.now() >= offer.expiresAt) { setOffer({ expired: true }); return }
                await navigator.clipboard.writeText(offer.invitation)
                return '已复制配对邀请。'
              }))),
            offer?.expired && h('p', { className: 'dc-muted', role: 'status' }, '邀请已过期，可以重新生成。'))),
        section('已配对设备', 'peers', peers.length === 0
          ? h('p', { className: 'dc-muted' }, '配对后可在这里选择对端设备。')
          : peers.map((peer) => h('div', { className: 'dc-row dc-device', key: peer.id },
            h('div', { className: 'dc-stack' }, h('strong', null, peer.name), h('span', { className: 'dc-code' }, peer.id)),
            status?.platform === 'android' ? h('span', { className: 'dc-muted' }, peer.online ? '在线' : '离线') : revokePeer === peer.id ? h('div', { className: 'dc-row' }, action('确认解除配对', activity.run(async () => {
              await call('gateway.revoke', { peer_id: peer.id })
              setRevokePeer('')
              await refresh()
              return '已解除设备配对。'
            }), { disabled: activity.pending }), action('取消', () => setRevokePeer(''))) :
              action('解除配对', () => setRevokePeer(peer.id), { disabled: activity.pending })))),
        h('div', { key: 'activity' }, actionStatus(activity)),
      ]
    }

    function useRemoteSessions(call, peerId) {
      const [rows, setRows] = useState([])
      const [error, setError] = useState('')
      const [revision, refresh] = useState(0)
      useEffect(() => {
        const controller = new AbortController()
        setRows([])
        setError('')
        if (peerId) {
          call('session.remote.list', { peer_id: peerId }, controller.signal).then((result) => {
            if (!controller.signal.aborted) setRows(fromRows(result, 'sessions', 'session_id'))
          }).catch((cause) => {
            if (!controller.signal.aborted) setError(cause.message)
          })
        }
        return () => controller.abort()
      }, [call, peerId, revision])
      return { rows, error, refresh: () => refresh((previous) => previous + 1) }
    }

    function eventText(event) {
      const content = event.text ?? event.delta ?? event.summary ?? event.title ?? ''
      return typeof content === 'string' ? content : ''
    }

    function projectEvents(previous, events) {
      const rows = previous.slice()
      const byMessage = new Map(rows.map((row, index) => [row.id, index]))
      for (const event of events) {
        const type = String(event.type || '')
        const role = event.role === 'user' ? '你' : 'DSH'
        const content = eventText(event)
        if (!content) continue
        if (/approval|permission/u.test(type)) {
          rows.push({ id: `event-${event.seq}`, title: '原设备审批', text: content, approval: true })
          continue
        }
        if (/tool/u.test(type)) {
          rows.push({ id: `event-${event.seq}`, title: '工具状态', text: content })
          continue
        }
        const messageKey = event.message_id
        if (typeof messageKey !== 'string') {
          rows.push({ id: `event-${event.seq}`, title: role, text: content })
          continue
        }
        const id = `message-${messageKey}`
        const index = byMessage.get(id)
        if (index !== undefined) {
          const value = /delta/u.test(type) ? rows[index].text + content : content
          rows[index] = { id, title: role, text: value }
        } else {
          byMessage.set(id, rows.length)
          rows.push({ id, title: role, text: content })
        }
      }
      return rows.slice(-512)
    }

    function RemoteConversation({ call, peerId, sessionId }) {
      const [messages, setMessages] = useState([])
      const [state, setState] = useState({ loading: true, running: false, error: '' })
      const [prompt, setPrompt] = useState('')
      const [revision, refresh] = useState(0)
      const activity = useAction()
      useEffect(() => {
        const controller = new AbortController()
        let streamId
        let lastSeq = 0
        let timer
        setMessages([])
        setState({ loading: true, running: false, error: '' })
        async function poll() {
          let nextPoll = 1200
          try {
            const result = await call('session.remote.open', {
              peer_id: peerId, session_id: sessionId, ...(streamId && { stream_id: streamId, last_seq: lastSeq }),
            }, controller.signal)
            if (controller.signal.aborted) return
            const reset = result.reset || streamId !== result.stream_id
            if (typeof result.stream_id !== 'string' || !Array.isArray(result.events)) throw failure('INVALID_RESPONSE')
            streamId = result.stream_id
            const batch = result.events.filter((event) => Number.isSafeInteger(event?.seq) && event.seq > (reset ? 0 : lastSeq))
            const unique = [...new Map(batch.map((event) => [event.seq, event])).values()].sort((left, right) => left.seq - right.seq)
            // 只有完整投影可跳到较新基线。增量中出现缺号时保留原游标以供重放。
            if (reset) lastSeq = unique[0] ? unique[0].seq - 1 : 0
            const continuous = unique.findIndex((event, index) => event.seq !== lastSeq + index + 1)
            const ready = continuous < 0 ? unique : unique.slice(0, continuous)
            if (ready.length) lastSeq = ready[ready.length - 1].seq
            else if (Number.isSafeInteger(result.last_seq) && reset && unique.length === 0) lastSeq = result.last_seq
            if (continuous >= 0 || result.last_seq !== lastSeq) throw failure('RESYNC_REQUIRED')
            if (reset || ready.length) setMessages((previous) => projectEvents(reset ? [] : previous, ready))
            if (result.has_more && ready.length) nextPoll = 0
            setState({ loading: false, running: result.running === true, canPrompt: result.can_prompt === true, error: '' })
          } catch (cause) {
            if (controller.signal.aborted) return
            if (['SESSION_DENIED', 'ACCESS_REVOKED', 'DEVICE_NOT_PAIRED', 'INVALID_DEVICE'].includes(cause.code)) {
              setMessages([])
              streamId = undefined
              lastSeq = 0
            }
            if (cause.code === 'RESYNC_REQUIRED') {
              streamId = undefined
              lastSeq = 0
            }
            if (!controller.signal.aborted) setState({ loading: false, running: false, error: cause.message })
          } finally {
            if (!controller.signal.aborted) timer = setTimeout(poll, nextPoll)
          }
        }
        void poll()
        return () => {
          controller.abort()
          clearTimeout(timer)
        }
      }, [call, peerId, sessionId, revision])
      return h('div', { className: 'dc-stack' },
        state.loading && h('p', { className: 'dc-muted', role: 'status' }, '正在打开原会话…'),
        state.error && h('div', { className: 'dc-row' }, h('p', { className: 'dc-alert', role: 'alert' }, state.error),
          action('重新打开', () => refresh((value) => value + 1))),
        h('div', { className: 'dc-events', role: 'log', 'aria-live': 'polite' }, messages.map((message) => h('div', {
          key: message.id, className: 'dc-event', 'data-approval': message.approval === true,
        }, h('strong', null, message.title), h('p', null, message.text)))),
        state.running && h('p', { className: 'dc-muted', role: 'status' }, '原设备正在处理…'),
        state.canPrompt && field('续发消息', h('textarea', { value: prompt, disabled: activity.pending, maxLength: 4096, onChange: (event) => setPrompt(event.target.value) })),
        state.canPrompt && h('div', { className: 'dc-row' }, action('发送到原设备', activity.run(async () => {
          await call('session.remote.prompt', { peer_id: peerId, session_id: sessionId, text: prompt.trim() })
          setPrompt('')
          return '消息已提交到原设备。'
        }), { primary: true, disabled: !prompt.trim() || activity.pending || state.loading || state.running || Boolean(state.error) })),
        actionStatus(activity))
    }

    function newShellJobId() {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
      return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
    }

    const shellJobIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u
    const uncertainShellStates = new Set(['submitting', 'running', 'cancelling', 'unknown'])
    const rejectedShellCodes = new Set(['SHELL_DENIED', 'SHELL_BUSY', 'SHELL_INVALID', 'SHELL_REQUEST_EXPIRED',
      'SHELL_REQUEST_CONFLICT', 'SHELL_UNAVAILABLE', 'INVALID_DEVICE', 'DEVICE_NOT_PAIRED', 'UNAUTHORIZED'])
    const shellRecoveryKey = 'dsh-companion-pending-shell-v1'

    function shellRecovery() {
      try {
        const records = JSON.parse(sessionStorage.getItem(shellRecoveryKey) || '[]')
        return Array.isArray(records) ? records.filter(record => Array.isArray(record) &&
          typeof record[0] === 'string' && typeof record[1] === 'string' && shellJobIdPattern.test(record[1]) &&
          Number.isSafeInteger(record[2]) && record[2] > Date.now()).slice(-32) : []
      } catch {
        return []
      }
    }

    function saveShellRecovery(key, job, recoverUntil) {
      try {
        const next = shellRecovery().filter(record => record[0] !== key)
        if (uncertainShellStates.has(job.state) && recoverUntil > Date.now()) next.push([key, job.job_id, recoverUntil])
        sessionStorage.setItem(shellRecoveryKey, JSON.stringify(next.slice(-32)))
      } catch {
        // 宿主仍可按会话恢复最近任务，部分 WebView 禁止页面存储。
      }
    }

    function RemoteShell({ call, peerId, sessionId, name }) {
      const receiptKey = JSON.stringify([peerId, sessionId])
      const target = { peer_id: peerId, session_id: sessionId }
      const [open, setOpen] = useState(false)
      const [job, setJob] = useState(() => {
        const pending = shellRecovery().find(record => record[0] === receiptKey)
        return pending && { job_id: pending[1], state: 'unknown', recoverUntil: pending[2] }
      })
      const [grant, setGrant] = useState('')
      const [verified, setVerified] = useState(false)
      const [script, setScript] = useState('')
      const [description, setDescription] = useState('')
      const [pollError, setPollError] = useState('')
      const activity = useAction()
      const jobId = job?.job_id
      const active = ['submitting', 'running', 'cancelling'].includes(job?.state)
      const awaitingReceipt = uncertainShellStates.has(job?.state)
      const permitted = open && verified && Boolean(grant)

      function remember(reply, id, recoverUntil = jobId === id ? job.recoverUntil : Date.now() + 300_000) {
        if (typeof id !== 'string' || !shellJobIdPattern.test(id) || reply?.job_id !== id ||
          !['submitting', 'running', 'cancelling', 'succeeded', 'failed', 'cancelled', 'unknown', 'rejected'].includes(reply.state)) {
          throw failure('INVALID_RESPONSE')
        }
        // 提交、轮询和刷新沿用首次记录的截止时间，避免未知回执在过期后反复续期。
        saveShellRecovery(receiptKey, reply, recoverUntil)
        setJob({ ...reply, recoverUntil })
        return recoverUntil
      }

      useEffect(() => {
        if (!open || activity.pending) return undefined
        const controller = new AbortController()
        let timer
        async function poll() {
          let lookupId = awaitingReceipt ? jobId : undefined
          let checkedPermission = false
          try {
            const permission = await call('shell.remote.info', target, controller.signal)
            if (controller.signal.aborted) return
            const grantId = permission.enabled === true && typeof permission.grant_id === 'string' ? permission.grant_id : ''
            checkedPermission = true
            setVerified(true)
            setGrant(grantId)
            if (!grantId || grant && grant !== grantId || job?.state === 'unknown' && job.recoverUntil <= Date.now()) {
              if (jobId) saveShellRecovery(receiptKey, { job_id: jobId, state: 'rejected' })
              setJob(undefined)
              setPollError('')
              return
            }
            const latestId = permission.latest_job_id
            if (!awaitingReceipt && latestId !== jobId && typeof latestId === 'string' && shellJobIdPattern.test(latestId)) lookupId = latestId
            if (lookupId) {
              const reply = await call('shell.remote.status', { ...target, job_id: lookupId }, controller.signal)
              if (!controller.signal.aborted) remember(reply, lookupId)
            } else if (!latestId && job?.result) {
              setJob(undefined)
            }
            setPollError('')
          } catch (error) {
            if (controller.signal.aborted) return
            if (!checkedPermission) setVerified(false)
            if (checkedPermission && lookupId && error.code === 'SHELL_JOB_UNKNOWN') remember({ job_id: lookupId, state: 'unknown' }, lookupId)
            if (['SHELL_DENIED', 'SESSION_DENIED', 'ACCESS_REVOKED', 'INVALID_DEVICE', 'DEVICE_NOT_PAIRED', 'UNAUTHORIZED', 'FORBIDDEN'].includes(error.code)) {
              if (jobId) saveShellRecovery(receiptKey, { job_id: jobId, state: 'rejected' })
              setGrant('')
              setJob(undefined)
            }
            setPollError(error.message)
          } finally {
            if (!controller.signal.aborted) timer = setTimeout(poll, active ? 1800 : 6000)
          }
        }
        void poll()
        return () => { controller.abort(); clearTimeout(timer) }
      }, [call, peerId, sessionId, open, jobId, active, awaitingReceipt, grant, activity.pending])

      const result = permitted && job?.state === 'succeeded' && Number.isInteger(job.result?.exit_code) &&
        typeof job.result?.text === 'string' ? job.result : null
      return h('details', { className: 'dc-section', onToggle: event => {
        setOpen(event.currentTarget.open)
        setVerified(false)
      } },
        h('summary', null, '在所选设备运行命令'),
        h('div', { className: 'dc-stack' },
          h('p', { className: 'dc-muted' }, '执行设备 · ' + name),
          verified && !grant && h('p', { className: 'dc-muted' }, '请在执行设备的「共享本机会话」中开启远端命令权限。'),
          field('Shell 命令', h('textarea', { value: script, maxLength: 16384, spellCheck: false,
            disabled: !permitted || active || activity.pending, onChange: event => setScript(event.target.value) })),
          field('操作说明（选填）', h('input', { maxLength: 160, value: description,
            disabled: !permitted || active || activity.pending, onChange: event => setDescription(event.target.value) })),
          h('div', { className: 'dc-row' }, action('在所选设备运行', activity.run(async () => {
            const id = newShellJobId()
            const recoverUntil = remember({ job_id: id, state: 'submitting' }, id)
            try {
              const reply = await call('shell.remote.submit', { ...target, grant_id: grant, job_id: id,
                issued_at: Date.now(), script, justification: description.trim() })
              remember(reply, id, recoverUntil)
              setScript('')
              setDescription('')
            } catch (error) {
              remember({ job_id: id, state: rejectedShellCodes.has(error.code) ? 'rejected' : 'unknown' }, id, recoverUntil)
              throw error
            }
          }), { primary: true, disabled: !permitted || awaitingReceipt || activity.pending || !script.trim() }),
          active && job.state !== 'cancelling' && action('取消运行', activity.run(async () => {
            remember(await call('shell.remote.cancel', { ...target, job_id: jobId }), jobId)
          }), { disabled: !permitted || activity.pending })),
          active && h('p', { className: 'dc-muted', role: 'status' }, job.state === 'cancelling'
            ? '等待命令停止…' : '等待执行设备返回结果或完成本地审批…'),
          job?.state === 'cancelled' && h('p', { role: 'status' }, '命令已取消。'),
          job?.state === 'unknown' && h('p', { role: 'status' }, '命令结果暂不可确认。面板会继续查询原任务，也可在执行设备核对。'),
          job?.state === 'failed' && h('p', { className: 'dc-alert', role: 'alert' }, failure(job.error_code, '执行设备未能运行命令。').message),
          result && h('div', { className: 'dc-stack', role: 'status' },
            h('strong', null, '退出码 ' + result.exit_code),
            h('pre', { className: 'dc-shell-output' }, result.text.slice(0, 12288)),
            result.truncated && h('p', { className: 'dc-muted' }, '输出已截断。')),
          pollError && h('p', { className: 'dc-alert', role: 'alert' }, pollError), actionStatus(activity)))
    }

    function LocalPermission({ call, peerId, sessionId, platform }) {
      const [permission, setPermission] = useState()
      const [statusError, setStatusError] = useState('')
      const activity = useAction()
      const [revision, refresh] = useState(0)
      const params = { peer_id: peerId, session_id: sessionId }
      useEffect(() => {
        const controller = new AbortController()
        call('shell.local.status', params, controller.signal)
          .then(value => {
            if (controller.signal.aborted) return
            setPermission(value)
            setStatusError('')
          }).catch(error => { if (!controller.signal.aborted) setStatusError(error.message) })
        return () => controller.abort()
      }, [call, peerId, sessionId, revision])
      if (statusError) return h('div', { className: 'dc-row' }, h('p', { className: 'dc-alert', role: 'alert' }, statusError),
        action('重试', () => refresh(value => value + 1)))
      if (!permission) return h('p', { role: 'status' }, '正在读取授权…')
      const shared = permission.session_shared === true
      return h('div', { className: 'dc-stack' },
        h('div', { className: 'dc-row' }, action(shared ? '停止共享' : '允许所选设备打开', activity.run(async () => {
          await call(shared ? 'session.revoke' : 'session.share', params)
          setPermission(undefined)
          refresh(value => value + 1)
          return shared ? '已停止共享，并撤销此设备的工作区和命令权限。' : '会话已共享给所选设备。'
        }), { primary: !shared, disabled: activity.pending }),
        shared && h('span', { className: 'dc-muted' }, '已共享 · 停止共享将同时撤销工作区和命令权限')),
        !shared && h('p', { className: 'dc-muted' }, '共享此会话后可授予远端命令权限。'),
        shared && !permission.available && h('p', { className: 'dc-muted' }, '当前设备没有可用的协同命令执行器。'),
        shared && permission.available && h('p', { className: 'dc-muted' }, platform === 'android'
          ? '协同命令使用本机已启用的设备 Shell。高风险命令由本机确认。'
          : '协同命令在本机会话工作区运行。Windows 沙箱限制写入，读取沿用本机用户权限。'),
        shared && permission.available && h('div', { className: 'dc-row' }, action(permission.enabled ? '撤销此会话的远端命令权限' : '允许此会话的远端命令', activity.run(async () => {
          setPermission(await call(permission.enabled ? 'shell.local.revoke' : 'shell.local.grant', params))
        }), { disabled: activity.pending })), actionStatus(activity))
    }

    function SessionPanel({ call, peers, selection, status }) {
      const [activePeer, setActivePeer] = useState('')
      const [remoteSession, setRemoteSession] = useState('')
      const [local, setLocal] = useState([])
      const [session, setSession] = useState(selection?.id || '')
      const remote = useRemoteSessions(call, activePeer)
      const isSelected = remote.rows.some((row) => row.id === remoteSession)
      useEffect(() => {
        const controller = new AbortController()
        call('session.local.list', {}, controller.signal).then((result) => {
          if (!controller.signal.aborted) setLocal(fromRows(result, 'sessions', 'session_id'))
        }).catch(() => {})
        return () => controller.abort()
      }, [call])
      const choices = selection && !local.some((row) => row.id === selection.id) ? [selection, ...local] : local
      return [
        section('共享本机会话', 'share', h('div', { className: 'dc-grid' }, picker('本机会话', choices, session, setSession),
          picker('接收设备', peers, activePeer, (id) => { setActivePeer(id); setRemoteSession('') })),
          session && activePeer && h(LocalPermission, { key: JSON.stringify([session, activePeer]), call,
            peerId: activePeer, sessionId: session, platform: status?.platform })),
        section('打开远端会话', 'open', !activePeer && h('p', { className: 'dc-muted' }, '先选择已配对设备。'),
          activePeer && h('div', { className: 'dc-grid' }, picker('已共享的会话', remote.rows, remoteSession, setRemoteSession,
            remote.rows.length ? '选择会话' : '目前没有共享会话'), h('div', { className: 'dc-row' }, action('刷新列表', remote.refresh))),
          remote.error && h('p', { className: 'dc-alert', role: 'alert' }, remote.error),
          isSelected && h(RemoteConversation, { key: 'conversation:' + remoteSession, call, peerId: activePeer, sessionId: remoteSession }),
          isSelected && h(RemoteShell, { key: 'shell:' + activePeer + ':' + remoteSession, call, peerId: activePeer,
            sessionId: remoteSession, name: peers.find(peer => peer.id === activePeer)?.name || activePeer })),
      ]
    }

    function RemoteFiles({ call, peers }) {
      const [peerId, setPeerId] = useState('')
      const [sessionId, setSessionId] = useState('')
      const [workspaceId, setWorkspaceId] = useState('')
      const [directories, setDirectories] = useState([])
      const [path, setPath] = useState('')
      const [listedAt, setListedAt] = useState('')
      const [entries, setEntries] = useState([])
      const [truncated, setTruncated] = useState(false)
      const [file, setFile] = useState(null)
      const [text, setText] = useState('')
      const activity = useAction()
      const sessions = useRemoteSessions(call, peerId)
      const workspace = directories.find((entry) => entry.id === workspaceId)
      const canWrite = workspace?.writable === true || workspace?.write === true
      const input = { peer_id: peerId, session_id: sessionId, workspace_id: workspaceId, path: path.trim() }
      useEffect(() => {
        const controller = new AbortController()
        setDirectories([])
        if (peerId && sessionId) call('workspace.remote.list', { peer_id: peerId, session_id: sessionId }, controller.signal).then((result) => {
          if (!controller.signal.aborted) setDirectories(fromRows(result, 'workspaces', 'workspace_id'))
        }).catch(() => {})
        return () => controller.abort()
      }, [call, peerId, sessionId])
      function selectWorkspace(id) {
        setWorkspaceId(id)
        setPath('')
        setEntries([])
        setTruncated(false)
        setFile(null)
      }
      const loadList = (target) => activity.run(async () => {
        const result = await call('file.remote.list', { ...input, path: target })
        setPath(target)
        setListedAt(target)
        setTruncated(result?.truncated === true)
        setEntries(Array.isArray(result?.entries) ? result.entries.filter((entry) => typeof entry?.path === 'string') : [])
        setFile(null)
      })
      const loadFile = (target) => activity.run(async () => {
        const result = await call('file.remote.read', { ...input, path: target, read_fallback: true })
        if (typeof result?.text !== 'string' || !/^[0-9a-f]{64}$/u.test(result.sha256 || '')) throw failure('INVALID_RESPONSE')
        setPath(target)
        setFile({ path: target, text: result.text, sha256: result.sha256,
          fallback: typeof result.fallback_workspace === 'string' ? result.fallback_workspace : '' })
        setText(result.text)
      })
      const canSave = canWrite && !file?.fallback
      return section('打开远端工作区', 'remote-files', h('div', { className: 'dc-grid' },
        picker('目标设备', peers, peerId, (id) => { setPeerId(id); setSessionId(''); selectWorkspace('') }, '请选择', activity.pending),
        picker('远端会话', sessions.rows, sessionId, (id) => { setSessionId(id); selectWorkspace('') }, '请选择', activity.pending),
        picker('已授权工作区', directories.map((item) => ({ ...item, name: `${item.name} · ${item.writable || item.write ? '可修改' : '只读'}` })), workspaceId, selectWorkspace, '请选择', activity.pending)),
      sessions.error && h('p', { role: 'alert', className: 'dc-alert' }, sessions.error),
      workspace && h('div', { className: 'dc-stack' }, field('相对路径', h('input', {
        value: path, disabled: activity.pending, maxLength: 1024, placeholder: '留空可列出工作区根目录', onChange: (event) => { setPath(event.target.value); setFile(null) },
      })), h('div', { className: 'dc-row' }, action('查看目录', loadList(input.path), { disabled: activity.pending }),
        action('读取文件', loadFile(input.path), { primary: true, disabled: !input.path || activity.pending })),
      truncated && h('p', { className: 'dc-muted', role: 'status' }, '目录条目较多，此处仅显示部分结果。可直接输入子目录或文件的相对路径。'),
      entries.length > 0 && h('div', { className: 'dc-file-list' }, entries.map((entry) => h('div', {
        key: `${listedAt}/${entry.path}`, className: 'dc-row dc-file',
      }, h('span', null, entry.name || entry.path), action(entry.kind === 'directory' ? '打开目录' : '读取',
        entry.kind === 'directory' ? loadList(entry.path) : loadFile(entry.path), { disabled: activity.pending })))),
      file && h('div', { className: 'dc-stack' },
        file.fallback && h('p', { className: 'dc-muted', role: 'status' }, '已从同一设备的其他工作区只读打开。请显式选择源工作区后再修改。'),
        field((file.fallback || workspace.name) + ' / ' + file.path, h('textarea', {
        value: text, readOnly: !canSave || activity.pending, maxLength: 262144, onChange: (event) => setText(event.target.value),
      })), canSave && h('div', { className: 'dc-row' }, action('保存到所选设备', activity.run(async () => {
        await call('file.remote.write', { ...input, path: file.path, text, expected_sha256: file.sha256 })
        setFile(null)
        return '已写入原设备。'
      }), { disabled: activity.pending || text === file.text, primary: true })))), actionStatus(activity))
    }

    function WorkspacesPanel({ call, peers, selection }) {
      const [authorization, setAuthorization] = useState({ peerId: '', sessionId: selection?.id || '', workspaceId: '', write: false })
      const [sessions, setSessions] = useState([])
      const [workspaces, setWorkspaces] = useState([])
      const [bound, setBound] = useState(null)
      const [listingError, setListingError] = useState('')
      const activity = useAction()
      useEffect(() => {
        const controller = new AbortController()
        call('session.local.list', {}, controller.signal).then((reply) => {
          if (!controller.signal.aborted) setSessions(fromRows(reply, 'sessions', 'session_id'))
        }).catch(error => { if (!controller.signal.aborted) setListingError(error.message) })
        return () => controller.abort()
      }, [call])
      const { peerId, sessionId, workspaceId, write } = authorization
      const target = { peer_id: peerId, session_id: sessionId }
      useEffect(() => {
        const controller = new AbortController()
        setListingError('')
        setBound(null)
        const failed = error => { if (!controller.signal.aborted) setListingError(error.message) }
        if (sessionId) call('workspace.local.list', { session_id: sessionId }, controller.signal).then((reply) => {
          if (!controller.signal.aborted) setWorkspaces(fromRows(reply, 'workspaces', 'workspace_id'))
        }).catch(failed)
        if (sessionId && peerId) call('workspace.local.status', target, controller.signal).then(reply => {
          if (!controller.signal.aborted) setBound(fromRows(reply, 'workspaces', 'workspace_id')[0] || null)
        }).catch(failed)
        return () => controller.abort()
      }, [call, sessionId, peerId])
      const update = (changes) => setAuthorization((previous) => ({ ...previous, ...changes }))
      const choices = selection && !sessions.some((row) => row.id === selection.id) ? [selection, ...sessions] : sessions
      return [
        section('授权本机会话的工作区', 'local-files', h('div', { className: 'dc-grid' },
          picker('接收设备', peers, peerId, (value) => update({ peerId: value, write: false }), '请选择', activity.pending),
          picker('本机会话', choices, sessionId, (value) => { setWorkspaces([]); update({ sessionId: value, workspaceId: '', write: false }) }, '请选择', activity.pending),
          picker('本机工作区', workspaces, workspaceId, (value) => update({ workspaceId: value, write: false }), '请选择', activity.pending)),
        listingError && h('p', { className: 'dc-alert', role: 'alert' }, listingError),
        bound && h('div', { className: 'dc-row' }, h('span', null, `${bound.name} · ${bound.writable ? '可修改' : '只读'}`),
          action('撤销工作区授权', activity.run(async () => {
            await call('workspace.unbind', target)
            setBound(null)
            update({ write: false })
            return '已撤销此设备的工作区授权。'
          }), { disabled: activity.pending })),
        h('label', { className: 'dc-check' }, h('input', { type: 'checkbox', checked: write, disabled: activity.pending || !workspaceId || !peerId,
          onChange: (event) => update({ write: event.target.checked }) }), '允许所选设备修改此工作区'),
        h('div', { className: 'dc-row' }, action('保存授权', activity.run(async () => {
          await call('workspace.bind', { ...target, workspace_id: workspaceId, write })
          setBound({ ...workspaces.find(item => item.id === workspaceId), writable: write })
          return '已保存工作区授权。'
        }), { primary: true, disabled: !peerId || !sessionId || !workspaceId || activity.pending })), actionStatus(activity)),
        h(RemoteFiles, { key: 'workspace-browser', call, peers }),
      ]
    }

    function CompanionPanel({ call, selectionStore }) {
      const selection = useSyncExternalStore(selectionStore.subscribe, selectionStore.getSnapshot)
      const [tab, setTab] = useState(selection ? 'sessions' : 'devices')
      const [status, setStatus] = useState(null)
      const [peers, setPeers] = useState([])
      const activity = useAction()
      const { run } = activity
      useEffect(() => { if (selection) setTab('sessions') }, [selection])
      async function refresh(signal) {
        const next = await call('gateway.status', {}, signal)
        if (signal?.aborted) return
        setStatus(next)
        const result = await call('gateway.peers', {}, signal)
        if (!signal?.aborted) setPeers(fromRows(result, 'peers', 'device_id'))
      }
      useEffect(() => {
        const controller = new AbortController()
        void run(() => refresh(controller.signal))()
        return () => controller.abort()
      }, [call])
      const shared = { call, peers, selection, status }
      const body = { devices: h(DevicePanel, { ...shared, status, refresh }), sessions: h(SessionPanel, { ...shared,
        key: selection?.revision || 0 }), files: h(WorkspacesPanel, shared) }[tab]
      return h('main', { className: 'dsh-companion-page' }, h('div', { className: 'dc-body' },
        h('header', { className: 'dc-heading' }, h('div', { className: 'dc-stack' }, h('h1', null, '设备协同'),
          h('span', { className: 'dc-status', 'data-online': status?.online === true }, status?.online ? '网关在线' : '网关未连接')),
        action('刷新连接', run(() => refresh()), { disabled: activity.pending })),
        h('nav', { className: 'dc-tabs', 'aria-label': '设备协同' }, tabs.map(([id, label]) => h('button', {
          key: id, type: 'button', className: 'dc-tab', 'aria-pressed': tab === id, onClick: () => setTab(id),
        }, label))), actionStatus(activity), body))
    }

    function DeviceIcon() {
      return h('span', { 'aria-hidden': true, style: { fontSize: '19px', lineHeight: 1 } }, '⇄')
    }

    function apply(ctx) {
      const listeners = new Set()
      let selected
      const selectionStore = {
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
        getSnapshot() { return selected },
      }

      // 浏览器仅通过 DSH 已鉴权的当前宿主调用固定路由。
      async function call(method, params, signal) {
        const response = await ctx.connection.rpc.call('/api', 'companion/call', { args: { method, params } }, signal)
        if (!response?.ok) throw failure(response?.error?.code, '本机协同服务未就绪，请检查插件和网关。')
        const outcome = response.value
        if (!outcome?.ok) throw failure(outcome?.error?.code, typeof outcome?.error?.message === 'string' ? outcome.error.message.slice(0, 180) : '')
        return outcome.result ?? {}
      }
      ctx.effect(() => {
        const tag = document.createElement('style')
        tag.dataset.plugin = '@deepseek-harness/dsh-companion'
        tag.textContent = style
        document.head.appendChild(tag)
        return () => tag.remove()
      })
      ctx.slots.inject('main', function* () {
        yield ctx.slots.register({
        name: 'main', key: panelId, inject: () => ({ call, selectionStore }),
        }, CompanionPanel)
      })
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: panelId, order: 100, label: '设备协同',
      }, DeviceIcon))
      ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
        name: 'sidebar.workspaces.session.menu.item', id: 'dsh-companion.share-session', order: 550,
      }, function ShareSession({ sessionId, displayTitle, useMenuOpenState }) {
        const [, setMenuOpen] = useMenuOpenState()
        return h('button', {
          type: 'button', role: 'menuitem', onClick() {
            selected = { id: sessionId, name: displayTitle || sessionId, revision: (selected?.revision || 0) + 1 }
            for (const listener of listeners) listener()
            setMenuOpen(false)
            ctx.layout.selectPanel(panelId)
          },
        }, '共享到已配对设备')
      }))
    }

    return { inject: ['connection', 'layout', 'slots'], apply }
  },
})
