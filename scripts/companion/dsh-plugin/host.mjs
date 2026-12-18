import { assert, createRpcLink, deviceId, errorData, object, requestId } from './rpc.mjs'
import { installSessions } from './sessions.mjs'
import { createCompanionShell, shellInput } from './shell.mjs'
import { createWorkspaces, remoteFile } from './workspaces.mjs'

const FILE_METHODS = new Set(['file.list', 'file.stat', 'file.read', 'file.write'])
const TRANSFER_METHODS = new Set(['transfer.read', 'transfer.write', 'transfer.commit', 'transfer.close'])
const SESSION_METHODS = new Set(['session.list', 'session.open', 'session.prompt'])
const SHELL_METHODS = new Set(['shell.info', 'shell.submit', 'shell.status', 'shell.cancel'])
const GRANTS = new Map([['session.share', 'session'], ['workspace.bind', 'workspace'], ['shell.local.grant', 'shell']])

export function installCompanionHost(ctx, createGateway, { executeShell, createShellExecutor } = {}) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['connection', 'sessionController', 'tools'], child => {
    const controller = new AbortController()
    const { signal } = controller
    const gateway = createGateway(signal)
    const sessions = installSessions(child, signal)
    const workspaces = createWorkspaces()
    const shell = createCompanionShell({ executeShell: createShellExecutor?.(child) ?? executeShell, sessions, signal })

    const remote = createRpcLink(gateway, async (peer, method, params, incoming, id) => {
      assert(deviceId.test(peer), 'INVALID_DEVICE', '设备身份无效')
      if (SESSION_METHODS.has(method)) return sessions.remote(peer, method, params, incoming, id)
      if (SHELL_METHODS.has(method)) return shell.remote(peer, method, params)
      if (TRANSFER_METHODS.has(method)) return workspaces.transfer(peer, method, params, incoming)
      assert(sessions.approved(peer, params.session_id), 'SESSION_DENIED', '原设备未授权此会话')
      if (method === 'workspace.list') return workspaces.list(peer, params.session_id)
      if (method === 'workspace.findRead') return workspaces.findRead(peer, params, sessions.approved)
      assert(FILE_METHODS.has(method), 'METHOD_UNAVAILABLE', '协同操作不可用')
      return workspaces.file(peer, method, params, incoming)
    }, signal, workspaces.transferSession)

    // 先登记本机的授权意图。即使设备列表或会话查询晚于撤销返回，也不能重建权限。
    const granting = new Set()
    function invalidate(peer, session, scope) {
      for (const item of granting) {
        if (item.peer === peer && (scope === 'peer' || item.session === session && (scope === 'session' || scope === item.scope))) {
          granting.delete(item)
        }
      }
      if (scope !== 'peer') remote.revokeAccess(peer, session, scope)
    }

    const revokePeer = id => {
      invalidate(id, undefined, 'peer')
      sessions.revokePeer(id)
      workspaces.revokePeer(id)
      shell.revokePeer(id)
      remote.revokePeer(id)
    }
    gateway.onPeerChange?.(revokePeer)

    const device = async id => {
      assert(deviceId.test(id ?? '') && (await gateway.peers()).some(peer => peer.device_id === id), 'INVALID_DEVICE', '请选择已配对设备')
      return id
    }

    async function local(method, params, requestSignal) {
      assert(object(params), 'INVALID_REQUEST', '协同参数必须是对象')
      if (GRANTS.has(method)) {
        const item = { peer: params.peer_id, session: params.session_id, scope: GRANTS.get(method) }
        const verifyGrant = () => {
          requestSignal.throwIfAborted()
          assert(granting.has(item), 'ACCESS_REVOKED', '授权已撤销或更换')
        }
        for (const previous of granting) {
          if (previous.peer === item.peer && previous.session === item.session && previous.scope === item.scope) granting.delete(previous)
        }
        granting.add(item)
        try {
          const peer = await device(item.peer)
          verifyGrant()
          const generation = gateway.pairingGeneration?.(peer)
          const verify = () => {
            verifyGrant()
            assert(generation === gateway.pairingGeneration?.(peer), 'DEVICE_NOT_PAIRED', '设备配对已更换，请重新选择')
          }
          if (method === 'session.share') return await sessions.share(peer, item.session, requestSignal, verify)
          assert(sessions.approved(peer, item.session), 'SESSION_DENIED', '请先共享这一条会话')
          const row = await sessions.lookup(item.session, requestSignal)
          verify()
          if (method === 'shell.local.grant') return shell.grant(peer, row)
          return await workspaces.bind(peer, row, params, () => {
            verify()
            remote.revokeAccess(peer, item.session, 'workspace')
          })
        } finally {
          granting.delete(item)
        }
      }
      if (method === 'gateway.status') return gateway.status()
      if (method === 'gateway.peers') return { peers: await gateway.peers() }
      if (method === 'gateway.pair.offer') return gateway.offer()
      if (method === 'gateway.revoke' && gateway.revoke) {
        const id = await device(params.peer_id)
        const result = await gateway.revoke(id)
        revokePeer(id)
        return result
      }
      if (method === 'gateway.pair.accept' && gateway.accept) return gateway.accept(params.invitation)
      if (method === 'gateway.lan.interfaces' && gateway.interfaces) return { interfaces: gateway.interfaces() }
      if (method === 'gateway.lan.start' && gateway.startLan) return gateway.startLan(params.host)
      if (method === 'gateway.relay.configure' && gateway.configureRelay) return gateway.configureRelay(params.endpoint)
      if (method === 'gateway.relay.registration' && gateway.relayRegistration) return { peers: gateway.relayRegistration() }
      if (method === 'session.local.list') return sessions.local(requestSignal)
      if (method === 'workspace.local.list') return workspaces.available(await sessions.lookup(params.session_id, requestSignal))
      const peer = await device(params.peer_id)
      if (method === 'session.revoke') {
        invalidate(peer, params.session_id, 'session')
        sessions.revoke(peer, params.session_id)
        workspaces.revoke(peer, params.session_id)
        shell.revoke(peer, params.session_id)
        return {}
      }
      if (method === 'shell.local.status') return shell.localStatus(peer, params.session_id)
      if (method === 'shell.local.revoke') {
        invalidate(peer, params.session_id, 'shell')
        shell.revoke(peer, params.session_id)
        return shell.localStatus(peer, params.session_id)
      }
      if (method.startsWith('shell.remote.')) {
        const operation = 'shell.' + method.slice('shell.remote.'.length)
        assert(SHELL_METHODS.has(operation), 'METHOD_UNAVAILABLE', '协同命令操作不可用')
        const { peer_id: _peer, ...input } = params
        return remote(peer, operation, shellInput(operation, input), requestSignal)
      }
      if (method === 'workspace.unbind') {
        invalidate(peer, params.session_id, 'workspace')
        workspaces.revoke(peer, params.session_id)
        return {}
      }
      if (method === 'workspace.local.status') return workspaces.list(peer, params.session_id)
      if (method === 'workspace.remote.list') return remote(peer, 'workspace.list', { session_id: params.session_id }, requestSignal)
      if (method === 'session.remote.list') return remote(peer, 'session.list', {}, requestSignal)
      if (method === 'session.remote.open') return remote(peer, 'session.open',
        { session_id: params.session_id, stream_id: params.stream_id, last_seq: params.last_seq }, requestSignal)
      if (method === 'session.remote.prompt') return remote(peer, 'session.prompt', { session_id: params.session_id, text: params.text }, requestSignal)
      if (method.startsWith('file.remote.')) {
        const operation = 'file.' + method.slice(12)
        assert(FILE_METHODS.has(operation), 'METHOD_UNAVAILABLE', '文件操作不可用')
        try {
          return await remoteFile(remote, peer, operation, params, requestSignal)
        } catch (error) {
          if (operation !== 'file.read' || params.read_fallback !== true || error.code !== 'FILE_NOT_FOUND') throw error
          const { session_id, workspace_id, path } = params
          const source = await remote(peer, 'workspace.findRead', { session_id, workspace_id, path }, requestSignal)
          assert(typeof source?.session_id === 'string' && source.session_id.length <= 198 &&
            typeof source.workspace_id === 'string' && /^ws_[0-9a-f]{32}$/u.test(source.workspace_id),
          'INVALID_RESPONSE', '对端返回了无效的工作区标识')
          const file = await remoteFile(remote, peer, 'file.read', { session_id: source.session_id, workspace_id: source.workspace_id, path }, requestSignal)
          return { ...file, fallback_workspace: typeof source.name === 'string' && source.name ? source.name.slice(0, 256) : source.workspace_id }
        }
      }
      assert(false, 'METHOD_UNAVAILABLE', '协同操作不可用')
    }

    const endpoint = 'companion/call'
    const disposeRpc = child.connection.fetch.register({ path: '/api/' + endpoint, methods: ['POST'], requestBody: 'buffered', async fetch(request) {
      // 官方 Connection 在路由分发前校验来源、令牌及所有者权限。
      if (request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
        return new Response(null, { status: 415 })
      }
      const envelope = await request.json().catch(() => null)
      if (envelope?.type !== 'client-request' || envelope.method !== endpoint ||
          typeof envelope.rpcId !== 'string' || !requestId.test(envelope.rpcId)) return new Response(null, { status: 400 })
      let value
      try {
        const { method, params = {} } = envelope.payload?.args ?? {}
        assert(typeof method === 'string' && method.length <= 64, 'INVALID_REQUEST', '协同方法无效')
        value = { ok: true, result: await local(method, params, AbortSignal.any([signal, request.signal])) }
      } catch (error) {
        value = { ok: false, error: errorData(error) }
      }
      return Response.json({ type: 'server-response', rpcId: envelope.rpcId, result: { ok: true, value } },
        { headers: { 'cache-control': 'no-store' } })
    } })
    child.effect(() => () => {
      controller.abort()
      void Promise.resolve(disposeRpc()).catch(() => {})
      void Promise.resolve(gateway.close?.()).catch(() => {})
    })
  })
}
