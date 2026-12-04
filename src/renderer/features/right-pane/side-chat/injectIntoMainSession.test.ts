import { beforeEach, describe, expect, it, vi } from 'vitest'

const notify = vi.fn()
vi.mock('@/state', () => ({ notify: (...args: unknown[]) => notify(...args) }))

import { injectIntoMainSession } from './injectIntoMainSession'

const send = vi.fn()
const sendNow = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { refract: { chat: { send, sendNow } } })
})

describe('injectIntoMainSession', () => {
  it('starts a new turn when the agent is idle, without promoting', async () => {
    send.mockResolvedValue({ ok: true, value: { queued: false } })
    expect(await injectIntoMainSession('s1', 'do it')).toBe('sent')
    expect(send).toHaveBeenCalledWith('s1', 'do it')
    expect(sendNow).not.toHaveBeenCalled()
  })

  it('steers when the send queued behind a running turn', async () => {
    send.mockResolvedValue({ ok: true, value: { queued: true } })
    sendNow.mockResolvedValue({ ok: true, value: { promoted: true } })
    expect(await injectIntoMainSession('s1', 'do it')).toBe('steered')
  })

  it('reports queued when the promote finds nothing to move', async () => {
    send.mockResolvedValue({ ok: true, value: { queued: true } })
    sendNow.mockResolvedValue({ ok: true, value: { promoted: false } })
    expect(await injectIntoMainSession('s1', 'do it')).toBe('queued')
  })

  it('surfaces a failed send and returns null', async () => {
    const error = { code: 'x', message: 'nope' }
    send.mockResolvedValue({ ok: false, error })
    expect(await injectIntoMainSession('s1', 'do it')).toBeNull()
    expect(notify).toHaveBeenCalledWith(error, 's1')
  })
})
