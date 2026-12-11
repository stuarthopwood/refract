// The composer's send round trip (`submitPrompt`, the tail of `sendOnce`): what happens to the draft and the toast once
// `chat.send` answers, and the in-flight mark the Conversation tree read waits on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatScrollStore } from '@/state/scroll-store'
import { useQueueStore } from '@/state/queue-store'
import { useDraftStore } from '@/state/draft-store'
import { notify } from '@/state/notify'
import { EMPTY_ATTACHMENTS, type PendingTextChip } from './attachments'
import { NEW_PROMPT_SEND_FAILED } from './newPromptCommand'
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
  useQueueStore.setState({ imageOnlyBySession: {} })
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

describe('Given the user changed the draft while the prompt was in flight', () => {
  const chip: PendingTextChip = { kind: 'text-chip', id: 'c1', text: 'pasted', label: '[Pasted text #1]' }

  const deferredSend = () => {
    let resolve: (result: unknown) => void = () => undefined
    send.mockReturnValue(new Promise<unknown>((r) => (resolve = r)))
    return (result: unknown) => resolve(result)
  }

  it('When only an attachment was added and send is accepted, Then the draft is not cleared', async () => {
    const answer = deferredSend()

    const sent = submitPrompt(input())
    useDraftStore.getState().setAttachments('s1', (current) => ({ ...current, textChips: [chip] }))
    answer({ ok: true, value: { queued: false } })
    await sent

    expect(useDraftStore.getState().bySession.s1?.attachments.textChips).toEqual([chip])
    expect(draftText()).toBe('fix the bug')
  })

  it('When /new failed after the new Conversation began and the text was edited, Then the edit is not overwritten', async () => {
    const answer = deferredSend()

    const sent = submitPrompt(input({ draftText: '/new fix the bug', newConversation: true }))
    useDraftStore.getState().setText('s1', 'something else entirely')
    answer({ ok: false, error: { code: NEW_PROMPT_SEND_FAILED, message: 'no' } })
    await sent

    expect(draftText()).toBe('something else entirely')
  })
})

describe('Given an image-only prompt', () => {
  it.each([
    [true, ['a.png', 'b.png']],
    [false, undefined]
  ])('When send answers with queued %s, Then the queued chip shows %j', async (queued, shown) => {
    send.mockResolvedValue({ ok: true, value: { queued } })

    await submitPrompt(input({ imageOnly: true, imageNames: () => ['a.png', 'b.png'] }))

    expect(useQueueStore.getState().imageOnlyBySession.s1).toEqual(shown)
  })

  it('When the prompt carries text, Then the queued chip is left alone', async () => {
    send.mockResolvedValue({ ok: true, value: { queued: true } })

    await submitPrompt(input({ imageOnly: false, imageNames: () => ['a.png'] }))

    expect(useQueueStore.getState().imageOnlyBySession.s1).toBeUndefined()
  })
})

describe('Given a /new prompt', () => {
  const scrolled = { atEnd: false, scrollTop: 480 }
  const inFlight = () => useChatScrollStore.getState().inFlight.s1
  const scrollMemory = () => useChatScrollStore.getState().bySession.s1

  beforeEach(() => useChatScrollStore.getState().record('s1', scrolled))

  it('When send is pending, Then scroll recording is held and the old position is dropped, until send settles', async () => {
    let resolve: (result: unknown) => void = () => undefined
    send.mockReturnValue(new Promise<unknown>((r) => (resolve = r)))

    const sent = submitPrompt(input({ newConversation: true }))
    useChatScrollStore.getState().record('s1', { atEnd: false, scrollTop: 999 })
    expect(scrollMemory()).toBeUndefined()
    expect(inFlight()).toBe(1)

    resolve({ ok: true, value: { queued: false } })
    await sent

    expect(inFlight()).toBeUndefined()
    useChatScrollStore.getState().record('s1', { atEnd: true, scrollTop: 0 })
    expect(scrollMemory()).toEqual({ atEnd: true, scrollTop: 0 })
  })

  it('When send rejects, Then scroll recording is released', async () => {
    send.mockRejectedValue(new Error('ipc closed'))

    await expect(submitPrompt(input({ newConversation: true }))).rejects.toThrow('ipc closed')

    expect(inFlight()).toBeUndefined()
  })

  it('When it fails and the old Conversation is still there, Then its scroll position comes back', async () => {
    send.mockResolvedValue({ ok: false, error: { code: 'not-idle', message: 'busy' } })

    await submitPrompt(input({ newConversation: true }))

    expect(scrollMemory()).toEqual(scrolled)
    expect(inFlight()).toBeUndefined()
  })

  it('When it fails after the new Conversation began, Then the bare prompt returns and the old scroll stays gone', async () => {
    send.mockResolvedValue({ ok: false, error: { code: NEW_PROMPT_SEND_FAILED, message: 'no' } })

    useDraftStore.getState().setText('s1', '/new fix the bug')
    await submitPrompt(input({ draftText: '/new fix the bug', newConversation: true }))

    expect(draftText()).toBe('fix the bug')
    expect(scrollMemory()).toBeUndefined()
  })

  it('When a plain prompt fails, Then the scroll position is untouched', async () => {
    send.mockResolvedValue({ ok: false, error: { code: 'not-idle', message: 'busy' } })

    await submitPrompt(input())

    expect(scrollMemory()).toEqual(scrolled)
  })
})
