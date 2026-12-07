// FR-715, FR-716: Tell the Director clears the draft only when the Director took it, and a refusal keeps it.
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Store modules touch `window`/`document` at import time, so the stubs must exist before the imports run.
const api = vi.hoisted(() => {
  const noop = (): undefined => undefined
  const refract = { sessions: { tellDirector: vi.fn() } }
  vi.stubGlobal('window', { addEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop }), refract, setTimeout: () => 0, clearTimeout: noop })
  vi.stubGlobal('document', { addEventListener: noop, hidden: false, visibilityState: 'visible', activeElement: null, body: {}, querySelector: () => null, getElementById: () => null, documentElement: { dataset: {}, style: { setProperty: noop, removeProperty: noop }, classList: { toggle: noop, add: noop, remove: noop } } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop })
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  vi.stubGlobal('requestAnimationFrame', () => 0)
  return refract
})
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn() }) }))
vi.mock('@/state', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), notify: vi.fn() }))
import { toast } from 'sonner'
import { notify, useDraftStore, useSessionsStore, useSplitStore } from '@/state'
import { tellDirector } from './tellDirector'

const open = vi.fn()
const replaceFocused = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  open.mockResolvedValue(null)
  useSessionsStore.setState({ open } as never)
  useSplitStore.setState({ replaceFocused } as never)
  useDraftStore.getState().setText('m1', 'Stop touching the schema.')
})

describe('Feature: Tell the Director', () => {
  it('Scenario: Given the Director takes the instruction, Then the draft is cleared and the text was sent as written', async () => {
    api.sessions.tellDirector.mockResolvedValue({ ok: true, value: null })
    expect(await tellDirector('m1', 'd1', 'Stop touching the schema.')).toBe(true)
    expect(api.sessions.tellDirector).toHaveBeenCalledWith('m1', 'Stop touching the schema.')
    expect(useDraftStore.getState().bySession.m1?.text ?? '').toBe('')
  })

  it('Scenario: Given success, Then a toast stays until dismissed and offers Open Director, which opens that Director', async () => {
    api.sessions.tellDirector.mockResolvedValue({ ok: true, value: null })
    await tellDirector('m1', 'd1', 'Stop touching the schema.')
    expect(toast.success).toHaveBeenCalledTimes(1)
    const [message, options] = vi.mocked(toast.success).mock.calls[0] ?? []
    expect(message).toBe('Sent to the Director.')
    expect(options).toMatchObject({ duration: Infinity, closeButton: true, action: { label: 'Open Director' } })
    const onClick: unknown = Reflect.get(options?.action ?? {}, 'onClick')
    if (typeof onClick !== 'function') throw new Error('Open Director has no click handler')
    onClick()
    expect(replaceFocused).toHaveBeenCalledWith('d1')
    expect(open).toHaveBeenCalledWith('d1', true)
  })

  it('Scenario: Given success and no known Director, Then the toast has no Open Director action', async () => {
    api.sessions.tellDirector.mockResolvedValue({ ok: true, value: null })
    await tellDirector('m1', null, 'Stop touching the schema.')
    expect(vi.mocked(toast.success).mock.calls[0]?.[1]).toMatchObject({ action: undefined })
  })

  it('Scenario: Given the developer kept typing during the send, Then the newer draft is not cleared', async () => {
    api.sessions.tellDirector.mockImplementation(async () => {
      useDraftStore.getState().setText('m1', 'Stop touching the schema. And the API.')
      return { ok: true, value: null }
    })
    await tellDirector('m1', 'd1', 'Stop touching the schema.')
    expect(useDraftStore.getState().bySession.m1?.text).toBe('Stop touching the schema. And the API.')
  })

  it('Scenario: Given session_not_running, Then the refusal is shown in words for the Manager and the draft is kept', async () => {
    const error = { code: 'session_not_running', message: 'The Director is not running. Start it, then tell it again.' }
    api.sessions.tellDirector.mockResolvedValue({ ok: false, error })
    expect(await tellDirector('m1', 'd1', 'Stop touching the schema.')).toBe(false)
    expect(notify).toHaveBeenCalledWith(error, 'm1')
    expect(toast.success).not.toHaveBeenCalled()
    expect(useDraftStore.getState().bySession.m1?.text).toBe('Stop touching the schema.')
  })
})
