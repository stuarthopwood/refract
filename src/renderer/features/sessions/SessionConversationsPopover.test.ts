// No jsdom in this repo: the closed button renders to a string; the count's rules live in useConversationCount.test.ts
// and the helpers in sessionConversationsModel.test.ts.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SessionSummary } from '../../../shared/ipc'
import { SessionConversationsPopover } from './SessionConversationsPopover'

vi.mock('@/state', () => ({
  isOpening: () => false,
  notifyPersistentError: () => undefined,
  useSessionsStore: Object.assign((select: (state: unknown) => unknown) => select({}), { subscribe: () => () => undefined })
}))

const session: Pick<SessionSummary, 'id' | 'name' | 'status'> = { id: 's1', name: 'Session s1', status: 'idle' }

function render(): string {
  const props = { session: session as SessionSummary, onSelect: () => undefined }
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(SessionConversationsPopover, props)))
}

describe('the History button', () => {
  it('Given an untouched row, When it renders, Then it is a closed popover trigger named Conversations with no description and reads no Conversations', () => {
    const html = render()
    expect(html).toMatch(/<button[^>]*aria-label="Conversations"/)
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('aria-describedby')
  })

  it('Given the popover is closed, When it renders, Then the list body is not mounted', () => {
    expect(render()).not.toContain('New conversation')
  })
})
