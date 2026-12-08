// The hook's IPC round trips are plain functions, so they run here against a stubbed `window.refract` and the real
// draft and scroll stores (the repo has no jsdom).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcError, RewindResult, SessionSnapshot } from '../../../shared/ipc'
import { useDraftStore } from '@/state/draft-store'
import { useChatScrollStore } from '@/state/scroll-store'
import { notifyInfo } from '@/state/notify'
import { applySnapshot } from './applySnapshot'
import { subscribeConversationsChanged } from './conversationChanges'
import { NOT_IDLE_TREE_REASON } from './conversationTree'
import { FORKED_NOTICE, composerFocusHandoff, refusalReason, runFork, runRewind } from './useConversationActions'

vi.mock('./applySnapshot', () => ({ applySnapshot: vi.fn() }))
vi.mock('@/state/notify', () => ({ notifyInfo: vi.fn() }))

const SNAPSHOT = { runtime: { transcript: [] } } as unknown as SessionSnapshot
const rewind = vi.fn()
const fork = vi.fn()
const changed = vi.fn()

function refused(code: IpcError['code'], message = 'refused'): { ok: false; error: IpcError } {
  return { ok: false, error: { code, message } }
}

function rewound(over: Partial<RewindResult> = {}): { ok: true; value: RewindResult } {
  return { ok: true, value: { cancelled: false, editorText: 'Fix the build', snapshot: SNAPSHOT, ...over } }
}

function draftText(): string {
  return useDraftStore.getState().bySession.s1?.text ?? ''
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { refract: { conversations: { rewind, fork } } })
  useDraftStore.setState({ bySession: {} })
  useChatScrollStore.setState({ bySession: { s1: { atEnd: false, scrollTop: 120 } }, inFlight: {} })
  subscribeConversationsChanged(changed)
})

describe('Gate for Rewind and Fork', () => {
  it('Given an idle Session that is not reattaching, When the gate is read, Then there is no reason', () => {
    expect(refusalReason('idle', false)).toBeNull()
  })

  it.each([
    ['working', false],
    ['idle', true],
    [undefined, false]
  ])('Given status %s and opening %s, When the gate is read, Then the not-idle reason shows', (status, opening) => {
    expect(refusalReason(status, opening)).toBe(NOT_IDLE_TREE_REASON)
  })
})

describe('Rewind to here', () => {
  it('Given a typed draft, When Rewind to here finishes, Then the draft is left alone and the transcript is replaced', async () => {
    rewind.mockResolvedValue(rewound())
    useDraftStore.getState().setText('s1', 'half a thought')
    expect(await runRewind('s1', 'e4', false, 'keep')).toEqual({ kind: 'done' })
    expect(draftText()).toBe('half a thought')
    expect(applySnapshot).toHaveBeenCalledWith('s1', SNAPSHOT)
    expect(rewind).toHaveBeenCalledWith('s1', 'e4', false)
  })

  it('Given the Summarise choice, When Rewind runs, Then the choice reaches the backend', async () => {
    rewind.mockResolvedValue(rewound())
    await runRewind('s1', 'e4', true, 'keep')
    expect(rewind).toHaveBeenCalledWith('s1', 'e4', true)
  })
})

describe('Edit and resend', () => {
  beforeEach(() => rewind.mockResolvedValue(rewound()))

  it('Given an empty composer, When a Rewind recovers the message, Then its text is the draft and nothing is sent', async () => {
    expect(await runRewind('s1', 'e5', false, 'recover')).toEqual({ kind: 'done' })
    expect(draftText()).toBe('Fix the build')
  })

  it('Given a typed draft, When a Rewind recovers the message, Then the message comes first and the draft is kept', async () => {
    useDraftStore.getState().setText('s1', 'half a thought')
    await runRewind('s1', 'e5', false, 'recover')
    expect(draftText()).toBe('Fix the build\n\nhalf a thought')
  })

  it('Given a Rewind that recovers no text, When it finishes, Then the draft is untouched', async () => {
    rewind.mockResolvedValue(rewound({ editorText: null }))
    useDraftStore.getState().setText('s1', 'half a thought')
    await runRewind('s1', 'e5', false, 'recover')
    expect(draftText()).toBe('half a thought')
  })
})

describe('Refused and cancelled Rewinds', () => {
  it('Given a Session that is not idle, When Rewind is refused, Then the not-idle reason is the failure and nothing changes', async () => {
    rewind.mockResolvedValue(refused('not-idle', 'session busy'))
    useDraftStore.getState().setText('s1', 'draft')
    expect(await runRewind('s1', 'e4', false, 'recover')).toEqual({ kind: 'failed', message: NOT_IDLE_TREE_REASON })
    expect(draftText()).toBe('draft')
    expect(applySnapshot).not.toHaveBeenCalled()
    expect(useChatScrollStore.getState().inFlight.s1).toBeUndefined()
  })

  it('Given another refusal, When Rewind fails, Then the backend message is the failure', async () => {
    rewind.mockResolvedValue(refused('entry-not-found', 'That message is gone.'))
    expect(await runRewind('s1', 'e4', false, 'keep')).toEqual({ kind: 'failed', message: 'That message is gone.' })
  })

  it('Given a summary the developer cancelled, When Rewind returns, Then the Conversation and draft are unchanged', async () => {
    rewind.mockResolvedValue(rewound({ cancelled: true }))
    useDraftStore.getState().setText('s1', 'draft')
    expect(await runRewind('s1', 'e4', true, 'recover')).toEqual({ kind: 'cancelled' })
    expect(draftText()).toBe('draft')
    expect(applySnapshot).not.toHaveBeenCalled()
    expect(useChatScrollStore.getState().bySession.s1).toBeDefined()
  })
})

describe('Fork from here', () => {
  it('Given a Fork that works, When it returns, Then the new transcript is applied, the lists refresh and the scroll is reset', async () => {
    fork.mockResolvedValue({ ok: true, value: { file: 'new.jsonl', snapshot: SNAPSHOT } })
    expect(await runFork('s1', 'e4')).toEqual({ kind: 'done' })
    expect(fork).toHaveBeenCalledWith('s1', 'e4')
    expect(applySnapshot).toHaveBeenCalledWith('s1', SNAPSHOT)
    expect(changed).toHaveBeenCalledWith('s1')
    expect(notifyInfo).toHaveBeenCalledWith(FORKED_NOTICE)
    expect(useChatScrollStore.getState().bySession.s1).toBeUndefined()
    expect(useChatScrollStore.getState().inFlight.s1).toBeUndefined()
  })

  it('Given a refused Fork, When it returns, Then the old scroll position is restored and its message is the failure', async () => {
    fork.mockResolvedValue(refused('not-idle'))
    expect(await runFork('s1', 'e4')).toEqual({ kind: 'failed', message: NOT_IDLE_TREE_REASON })
    expect(applySnapshot).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()
    expect(useChatScrollStore.getState().bySession.s1).toEqual({ atEnd: false, scrollTop: 120 })
    expect(useChatScrollStore.getState().inFlight.s1).toBeUndefined()
  })
})

describe('Composer focus after a Rewind', () => {
  // Radix fires each closing dialog's onCloseAutoFocus, in either order; a claim that fails lets Radix send focus to a trigger.
  it('Given a Rewind that took effect, When the confirmation and the Conversations dialog both close, Then both keep focus on the composer whichever closes first', () => {
    const handoff = composerFocusHandoff()
    const composer = vi.fn()
    handoff.arm()
    expect(handoff.claim(composer)).toBe(true)
    expect(handoff.claim(composer)).toBe(true)
    expect(composer).toHaveBeenCalledTimes(2)
  })

  it('Given no Rewind took effect, When a dialog closes, Then focus is left to Radix', () => {
    const composer = vi.fn()
    expect(composerFocusHandoff().claim(composer)).toBe(false)
    expect(composer).not.toHaveBeenCalled()
  })

  it('Given an earlier Rewind, When the handoff is reset, Then a later close leaves focus to Radix', () => {
    const handoff = composerFocusHandoff()
    handoff.arm()
    handoff.reset()
    expect(handoff.claim(vi.fn())).toBe(false)
  })
})
