import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  onConversationSwitch: vi.fn(),
  clear: vi.fn(),
  setInFlight: vi.fn(),
  open: vi.fn(),
  startNew: vi.fn()
}))

vi.mock('@/state', () => ({
  notify: vi.fn(),
  useChatScrollStore: { getState: () => ({ bySession: {}, clear: mocks.clear, setInFlight: mocks.setInFlight, restoreIfAbsent: vi.fn() }) }
}))
vi.mock('@/state/first-message-announcer', () => ({ firstMessageAnnouncer: { onConversationSwitch: mocks.onConversationSwitch } }))
vi.mock('./applySnapshot', () => ({ applySnapshot: vi.fn() }))
vi.mock('./conversationChanges', () => ({ emitConversationsChanged: vi.fn() }))

import { startNewConversation, switchToConversation } from './conversationActions'

afterEach(() => {
  vi.clearAllMocks()
  mocks.order.length = 0
})

function stubRefract(): void {
  vi.stubGlobal('window', {
    refract: {
      conversations: {
        open: mocks.open.mockImplementation(async () => {
          mocks.order.push('open')
          return { ok: true, value: [] }
        }),
        startNew: mocks.startNew.mockResolvedValue({ ok: true, value: [] })
      }
    }
  })
}

describe('switchToConversation', () => {
  it('Given the user opens an earlier Conversation, Then the first-message announcer hears of the switch before the open request goes out', async () => {
    stubRefract()
    mocks.onConversationSwitch.mockImplementation(() => void mocks.order.push('announcer'))
    await switchToConversation('s1', 'earlier.jsonl')
    expect(mocks.onConversationSwitch).toHaveBeenCalledWith('s1')
    expect(mocks.order).toEqual(['announcer', 'open'])
  })
})

describe('startNewConversation', () => {
  it('Given the user starts a new Conversation, Then it is not reported to the announcer as a switch to an existing one', async () => {
    stubRefract()
    await startNewConversation('s1')
    expect(mocks.onConversationSwitch).not.toHaveBeenCalled()
  })
})
