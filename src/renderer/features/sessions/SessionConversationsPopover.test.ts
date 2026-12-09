// No jsdom in this repo: the closed button renders to a string; the count's rules live in useConversationCount.test.ts
// and the helpers in sessionConversationsModel.test.ts.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { SessionSummary } from '../../../shared/ipc'
import { POPOVER_PANEL_CLASS, POPOVER_PANEL_PROPS, STOP_AT_POPOVER, SessionConversationsPopover } from './SessionConversationsPopover'

vi.mock('@/state', () => ({
  isOpening: () => false,
  notifyInfo: () => undefined,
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
    const trigger = html.match(/<button[^>]*aria-label="Conversations"[^>]*>/)?.[0] ?? ''
    expect(trigger).toContain('aria-haspopup="dialog"')
    expect(trigger).toContain('aria-expanded="false"')
    expect(trigger).not.toContain('aria-describedby')
    expect(html).not.toContain('aria-describedby')
  })

  it('Given the popover is closed, When it renders, Then the list body is not mounted', () => {
    expect(render()).not.toContain('New conversation')
  })
})

describe('the popover panel', () => {
  // The panel is portaled and cannot render to a string, so its size contract is pinned on the class it is given;
  // the live check (verify-tauri-2483.mjs, "height") measures it in a real window.
  it('Given a long list, When the panel is sized, Then it is capped by the available height and scrolls inside', () => {
    const classes = POPOVER_PANEL_CLASS.split(' ')
    expect(classes).toContain('max-h-[min(30rem,var(--radix-popover-content-available-height))]')
    expect(classes).toContain('overflow-y-auto')
    expect(classes).toContain('w-[min(20rem,var(--radix-popover-content-available-width))]')
    expect(classes).toContain('p-0')
  })

  it('Given the panel props, Then the panel hugs the window edge and stops events itself, outside the inner wrapper', () => {
    expect(POPOVER_PANEL_PROPS).toMatchObject({ align: 'end', collisionPadding: 8, className: POPOVER_PANEL_CLASS })
    for (const [name, handler] of Object.entries(STOP_AT_POPOVER)) expect(POPOVER_PANEL_PROPS[name as keyof typeof STOP_AT_POPOVER]).toBe(handler)
  })
})

describe('events leaving the popover', () => {
  const handlers = Object.entries(STOP_AT_POPOVER)

  it('Given the handlers on the popover content, Then they cover the context menu, click, pointer and key events', () => {
    expect(Object.keys(STOP_AT_POPOVER).sort()).toEqual(['onClick', 'onContextMenu', 'onKeyDown', 'onPointerDown'])
  })

  it.each(handlers)('Given %s, When it fires, Then it stops propagation to the Session row and leaves the default action alone', (_name, handler) => {
    const event = { stopPropagation: vi.fn(), preventDefault: vi.fn() }
    ;(handler as (event: Pick<Event, 'stopPropagation' | 'preventDefault'>) => void)(event)
    expect(event.stopPropagation).toHaveBeenCalledTimes(1)
    expect(event.preventDefault).not.toHaveBeenCalled()
  })
})
