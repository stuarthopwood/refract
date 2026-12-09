// No jsdom in this repo: the closed button renders to a string; the count's read and stale rules are covered through the shared guard.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SessionSummary } from '../../../shared/ipc'
import { SessionConversationsPopover } from './SessionConversationsPopover'

vi.mock('@/state', () => ({ isOpening: () => false, useSessionsStore: (select: (state: unknown) => unknown) => select({}) }))
vi.mock('../chat/conversationActions', () => ({ startNewConversation: vi.fn(), switchToConversation: vi.fn() }))

const list = vi.fn()
const session: Pick<SessionSummary, 'id' | 'name' | 'status'> = { id: 's1', name: 'Session s1', status: 'idle' }

function render(): string {
  const props = { session: session as SessionSummary, onSelect: () => undefined }
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SessionConversationsPopover, props)))
}

afterEach(() => {
  list.mockReset()
  vi.unstubAllGlobals()
})

describe('the History button', () => {
  it('Given an untouched row, When it renders, Then it is a closed popover trigger named Conversations and reads no Conversations', () => {
    vi.stubGlobal('window', { refract: { conversations: { list } } })
    const html = render()
    expect(html).toMatch(/<button[^>]*aria-label="Conversations"/)
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain('aria-expanded="false"')
    expect(list).not.toHaveBeenCalled()
  })

  it('Given the popover is closed, When it renders, Then the list body is not mounted', () => {
    vi.stubGlobal('window', { refract: { conversations: { list } } })
    expect(render()).not.toContain('New conversation')
  })
})
