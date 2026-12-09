import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { companion } from './client'

vi.mock('../platform/native', () => ({ nativeCompanion: null }))

const endpoint = 'http://127.0.0.1:8787'
const registrationToken = 'local-test-token-123456'
const deviceToken = 'a'.repeat(43)

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

describe('companion 浏览器客户端', () => {
  beforeEach(async () => {
    await companion.disconnect()
    vi.unstubAllGlobals()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('重复连接同一服务时续租已有浏览器设备，不重复登记', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply({ device: { id: 'dev-browser' }, deviceToken, leaseMs: 45_000 }))
      .mockResolvedValueOnce(reply({ device: { id: 'dev-browser' }, leaseMs: 45_000 }))
    vi.stubGlobal('fetch', fetchMock)

    await companion.connect(endpoint, registrationToken)
    await companion.connect(endpoint, '')

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0][0]).toBe(`${endpoint}/v1/devices/register`)
    expect(fetchMock.mock.calls[1][0]).toBe(`${endpoint}/v1/devices/dev-browser/heartbeat`)
  })

  it('可以从会话快照恢复任务摘要和进度', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply({ device: { id: 'dev-browser' }, deviceToken, leaseMs: 45_000 }))
      .mockResolvedValueOnce(reply({
        session: { id: 'ses-1', title: '协同任务', creatorId: 'dev-browser', memberDeviceIds: ['dev-browser', 'dev-pc'], updatedAt: '2026-12-02T00:00:00.000Z', eventSeq: 3 },
        tasks: [{ id: 'task-1', requestId: 'ui-1', sourceDeviceId: 'dev-browser', targetDeviceId: 'dev-pc', operation: 'files.read', status: 'running', progress: 50, updatedAt: '2026-12-02T00:00:01.000Z' }],
        nextBefore: 'task-1',
      }))
    vi.stubGlobal('fetch', fetchMock)

    await companion.connect(endpoint, registrationToken)
    await expect(companion.sessionSnapshot('ses-1', { limit: 1, before: 'task-2' })).resolves.toEqual({
      session: { id: 'ses-1', title: '协同任务', creatorId: 'dev-browser', memberDeviceIds: ['dev-browser', 'dev-pc'], updatedAt: '2026-12-02T00:00:00.000Z', eventSeq: 3 },
      tasks: [{ id: 'task-1', requestId: 'ui-1', sourceDeviceId: 'dev-browser', targetDeviceId: 'dev-pc', operation: 'files.read', status: 'running', progress: 50, updatedAt: '2026-12-02T00:00:01.000Z', result: null, error: null }],
      nextBefore: 'task-1',
    })
    expect(fetchMock.mock.calls[1][0]).toBe(`${endpoint}/v1/sessions/ses-1?limit=1&before=task-2`)
  })
})
