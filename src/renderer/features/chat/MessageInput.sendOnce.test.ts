// The composer's send round trip (`submitPrompt`, the tail of `sendOnce`): what happens to the draft and the toast once
// `chat.send` answers, and the in-flight mark the Conversation tree read waits on (FR-939).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatScrollStore } from '@/state/scroll-store'
import { useDraftStore } from '@/state/draft-store'
import { notify } from '@/state/notify'
import { EMPTY_ATTACHMENTS } from './attachments'
import { submitPrompt, type SubmitPromptInput } from './submitPrompt'

vi.mock('@/state/notify', () => ({ notify: vi.fn(), dismissSlashCommandRefusalToast: vi.fn() }))

const send = vi.fn()
const promptsInFlight = () => useDraftStore.getState().bySession.s1?.promptsInFlight ?? 0
const draftText = () => useDraftStore.getState().bySession.s1?.text

function input(overrides: Partial<SubmitPromptInput> = {}): SubmitPromptInput {
  const attachments = useDraftStore.getState().bySession.s1?.attachments ?? EMPTY_ATTACHMENTS
  return {
    sessionId: 's1',
    draftText: 'fix the bug',
    attachments,
    outgoingMessage: 'fix the bug',
    images: undefined,
    newConversation: false,
    imageOnly: false,
    imageNames: () => [],
    ...overrides
  }
}

beforeEach(() => {
  send.mockReset()
  vi.mocked(notify).mockReset()
  useDraftStore.setState({ bySession: {} })
  useChatScrollStore.setState({ bySession: {}, inFlight: {} })
  useDraftStore.getState().setText('s1', 'fix the bug')
  vi.stubGlobal('window', { refract: { chat: { send } } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Given a prompt the agent accepted', () => {
  it('When send answers ok, Then the draft is cleared and no error is shown', async () => {
    send.mockResolvedValue({ ok: true, value: { queued: false } })

    expect(await submitPrompt(input())).toBe(true)

    expect(draftText()).toBe('')
    expect(notify).not.toHaveBeenCalled()
  })

  it('When the user typed more during the await, Then that text is kept', async () => {
    let answer: (result: unknown) => void = () => undefined
    const promise = new Promise<unknown>((resolve) => (answer = resolve))
    send.mockReturnValue(promise)

    const sent = submitPrompt(input())
    useDraftStore.getState().setText('s1', 'fix the bug and the typo')
    answer({ ok: true, value: { queued: false } })

    expect(await sent).toBe(true)
    expect(draftText()).toBe('fix the bug and the typo')
  })
})

describe('Given a prompt that really failed', () => {
  it('When send answers with an error, Then the draft stays and the error is shown', async () => {
    const error = { code: 'prompt-failed', message: 'The agent did not take the prompt.' }
    send.mockResolvedValue({ ok: false, error })

    expect(await submitPrompt(input())).toBe(false)

    expect(draftText()).toBe('fix the bug')
    expect(notify).toHaveBeenCalledExactlyOnceWith(error, 's1')
  })
})

describe('Given a prompt on its way to the agent', () => {
  it.each([
    ['accepted', { ok: true, value: { queued: false } }],
    ['failed', { ok: false, error: { code: 'prompt-failed', message: 'no' } }]
  ])('When it is %s, Then the session is marked in flight until send settles and not after', async (_label, result) => {
    let answer: (result: unknown) => void = () => undefined
    const promise = new Promise<unknown>((resolve) => (answer = resolve))
    send.mockReturnValue(promise)

    const sent = submitPrompt(input())
    expect(promptsInFlight()).toBe(1)
    answer(result)
    await sent

    expect(promptsInFlight()).toBe(0)
  })

  it('When send rejects, Then the mark is still released', async () => {
    send.mockRejectedValue(new Error('ipc closed'))

    await expect(submitPrompt(input())).rejects.toThrow('ipc closed')

    expect(promptsInFlight()).toBe(0)
  })

  it('When the draft is cleared by the accepted send, Then a second prompt in flight keeps the mark', async () => {
    useDraftStore.getState().incrementPromptsInFlight('s1')
    send.mockResolvedValue({ ok: true, value: { queued: false } })

    await submitPrompt(input())

    expect(promptsInFlight()).toBe(1)
  })
})
