import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDraftStore } from '@/state/draft-store'
import { usePrewalkStore } from '@/state/prewalk-store'
import type { TranscriptItem } from '../../../shared/model'
import { GOAL_STOPPED_REASON, PREWALK_BLOCKED_BY_GOAL_REASON } from './GoalPrewalkMenu.model'
import { planFirst, REATTACH_REASON, runPlanFirst, suggestAskDisabledReason, TURN_FINISHED_REASON } from './prewalkSuggestAsk'

const { calls, stop, send, setPrewalk, notify } = vi.hoisted(() => ({
  calls: [] as string[],
  stop: vi.fn(),
  send: vi.fn(),
  setPrewalk: vi.fn(),
  notify: vi.fn()
}))

// The real `@/state` wires stores to `window` at import time, which this node-environment suite lacks; the draft store stays real.
vi.mock('@/state', async () => ({ notify, useDraftStore: (await vi.importActual<{ useDraftStore: typeof useDraftStore }>('@/state/draft-store')).useDraftStore }))
vi.mock('../sessions/prewalkActions', () => ({ setPrewalk }))
vi.mock('./restoreQueue', () => ({ restoreQueuedMessages: vi.fn() }))

const user = (id: string, text: string, extra: Partial<Extract<TranscriptItem, { kind: 'user' }>> = {}): TranscriptItem => ({ kind: 'user', id, text, at: 0, ...extra })
const notice: TranscriptItem = { kind: 'notice', id: 'n1', level: 'info', text: 'Auto-prewalk: prewalk 0.55', source: 'prewalk' }
const RUNNABLE = { stopped: false, goal: false, working: true, items: [user('u1', 'build it'), notice], index: 1 }

describe('suggestAskDisabledReason', () => {
  it('is undefined when the turn is running and the prompt can be resent', () => {
    expect(suggestAskDisabledReason(RUNNABLE)).toBeUndefined()
  })

  it('checks stopped, then goal, then finished, then attachments', () => {
    const everything = { ...RUNNABLE, stopped: true, goal: true, working: false, items: [user('u1', ''), notice] }
    expect(suggestAskDisabledReason(everything)).toBe(GOAL_STOPPED_REASON)
    expect(suggestAskDisabledReason({ ...everything, stopped: false })).toBe(PREWALK_BLOCKED_BY_GOAL_REASON)
    expect(suggestAskDisabledReason({ ...everything, stopped: false, goal: false })).toBe(TURN_FINISHED_REASON)
    expect(suggestAskDisabledReason({ ...everything, stopped: false, goal: false, working: true })).toBe(REATTACH_REASON)
  })

  it('treats a later user message as a finished turn', () => {
    expect(suggestAskDisabledReason({ ...RUNNABLE, items: [...RUNNABLE.items, user('u2', 'next')] })).toBe(TURN_FINISHED_REASON)
  })

  it('asks to re-attach when the prompt carried an image or a file', () => {
    const image = { mimeType: 'image/png', name: 'a.png', size: 1 } as never
    expect(suggestAskDisabledReason({ ...RUNNABLE, items: [user('u1', 'look', { images: [image] }), notice] })).toBe(REATTACH_REASON)
    expect(suggestAskDisabledReason({ ...RUNNABLE, items: [user('u1', 'look', { fileAttachments: [{ name: 'a.ts' } as never] }), notice] })).toBe(REATTACH_REASON)
  })
})

function steps(results: { stop?: boolean; arm?: boolean; send?: boolean }) {
  calls.length = 0
  return {
    stop: async () => (calls.push('stop'), results.stop ?? true),
    arm: async () => (calls.push('arm'), results.arm ?? true),
    send: async () => (calls.push('send'), results.send ?? true),
    restorePrompt: () => void calls.push('restore')
  }
}

describe('runPlanFirst', () => {
  it('stops, arms, then resends, and reports the stop once it succeeded', async () => {
    const onStopped = vi.fn(() => void calls.push('stopped'))
    expect(await runPlanFirst(steps({}), false, onStopped)).toBe(true)
    expect(calls).toEqual(['stop', 'stopped', 'arm', 'send'])
  })

  it('skips arming when Prewalk is already armed', async () => {
    expect(await runPlanFirst(steps({}), true, vi.fn())).toBe(true)
    expect(calls).toEqual(['stop', 'send'])
  })

  it('sends nothing and leaves the row unanswered when the stop fails', async () => {
    const onStopped = vi.fn()
    expect(await runPlanFirst(steps({ stop: false }), false, onStopped)).toBe(false)
    expect(calls).toEqual(['stop'])
    expect(onStopped).not.toHaveBeenCalled()
  })

  it('puts the prompt back when arming or the resend fails after the stop', async () => {
    expect(await runPlanFirst(steps({ arm: false }), false, vi.fn())).toBe(false)
    expect(calls).toEqual(['stop', 'arm', 'restore'])
    expect(await runPlanFirst(steps({ send: false }), false, vi.fn())).toBe(false)
    expect(calls).toEqual(['stop', 'arm', 'send', 'restore'])
  })
})

describe('planFirst', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useDraftStore.setState({ bySession: {} })
    usePrewalkStore.setState({ bySession: {} })
    vi.stubGlobal('window', { refract: { chat: { stop, send } } })
    stop.mockResolvedValue({ ok: true, value: { messages: [] } })
    send.mockResolvedValue({ ok: true, value: { queued: false } })
    setPrewalk.mockResolvedValue(true)
  })

  it('stops the turn, arms through the pill path and resends the prompt unchanged', async () => {
    const onStopped = vi.fn()
    expect(await planFirst('s1', 'build it', onStopped)).toBe(true)
    expect(stop).toHaveBeenCalledWith('s1')
    expect(setPrewalk).toHaveBeenCalledWith('s1', true)
    expect(send).toHaveBeenCalledWith('s1', 'build it')
    expect(onStopped).toHaveBeenCalledTimes(1)
  })

  it('does not arm again when the Prewalk store says armed', async () => {
    usePrewalkStore.setState({ bySession: { s1: 'armed' } })
    await planFirst('s1', 'build it', vi.fn())
    expect(setPrewalk).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledOnce()
  })

  it('shows the error and sends nothing when the stop fails', async () => {
    stop.mockResolvedValue({ ok: false, error: { code: 'x', message: 'no stop' } })
    expect(await planFirst('s1', 'build it', vi.fn())).toBe(false)
    expect(notify).toHaveBeenCalledWith({ code: 'x', message: 'no stop' }, 's1')
    expect(send).not.toHaveBeenCalled()
    expect(useDraftStore.getState().bySession.s1?.text).toBeUndefined()
  })

  it('returns the prompt below what is already typed when the resend fails', async () => {
    useDraftStore.getState().setText('s1', 'half typed')
    send.mockResolvedValue({ ok: false, error: { code: 'y', message: 'no send' } })
    expect(await planFirst('s1', 'build it', vi.fn())).toBe(false)
    expect(notify).toHaveBeenCalledWith({ code: 'y', message: 'no send' }, 's1')
    expect(useDraftStore.getState().bySession.s1?.text).toBe('half typed\n\nbuild it')
  })
})
