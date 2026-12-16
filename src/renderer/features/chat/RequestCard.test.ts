// The repo has no DOM, so the card renders to a string; the form card is stubbed to see which request reaches it.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PendingRequest } from '../../../shared/model'
import { RequestCard } from './RequestCard'

// The real `@/state` wires stores to `window` at import time, which this node-environment suite lacks.
vi.mock('@/state', () => ({
  notify: vi.fn(),
  notifyPersistentError: vi.fn(),
  useSyntaxTheme: () => 'github-dark',
  useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} }),
  useSessionsStore: (select: (state: { sessions: [] }) => unknown) => select({ sessions: [] })
}))
vi.mock('./askForm/FormRequestCard', () => ({
  FormRequestCard: ({ sessionId, request }: { sessionId: string; request: { requestId: string } }) => `form-card:${sessionId}:${request.requestId}`
}))

// The code blocks' copy buttons need a tooltip provider.
const render = (request: PendingRequest): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(RequestCard, { sessionId: 's1', request })))

describe('RequestCard', () => {
  test("Given a request of kind 'form', When the card renders, Then the form card gets it and no approval or question chrome shows", () => {
    const html = render({ kind: 'form', requestId: 'r9', html: '<form></form>', deadlineAt: 0 } as PendingRequest)
    expect(html).toBe('form-card:s1:r9')
  })
})

describe('RequestCard edges', () => {
  const rootTag = (request: PendingRequest): string => {
    const html = render(request)
    return html.slice(0, html.indexOf('>') + 1)
  }

  test('Given a tool approval, When the card renders, Then it keeps its ring because the ring means needs you', () => {
    const root = rootTag({ kind: 'approval', requestId: 'r1', tool: 'bash', target: 'ls', details: [] })
    expect(root).toContain('ring-approval-card-border')
    expect(root).not.toContain('data-edge="none"')
  })

  test('Given a question, When the card renders, Then it is borderless on the opaque card fill', () => {
    const root = rootTag({ kind: 'question', requestId: 'r2', title: 'Pick one', options: ['a'], inputKind: 'choice' })
    expect(root).toContain('data-edge="none"')
    expect(root).toContain('bg-card')
    expect(root).not.toContain('bg-chat-card-bg')
    expect(root).not.toContain('ring-approval-card-border')
  })
})

describe('RequestCard fills', () => {
  const BLOCKS = 'Pick one\n\nWhich plan?\n\n```js\nconst a = 1\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |'
  const QUESTION = { kind: 'question', requestId: 'r3', title: BLOCKS, options: ['a'], inputKind: 'choice' } as PendingRequest

  test('Given an approval with details, When the card renders, Then its details block has a hairline, not the chat card fill', () => {
    const html = render({ kind: 'approval', requestId: 'r1', tool: 'bash', target: 'ls', details: ['ls -la'] })
    expect(html).toContain('border-divider')
    expect(html).not.toContain('bg-chat-card-bg')
  })

  test('Given a question with a code block and a table, When the card renders, Then both blocks have a hairline', () => {
    const html = render(QUESTION)
    expect(html).toContain('<table')
    expect(html).toContain('const a')
    expect(html).toContain('border-divider')
    expect(html).not.toContain('bg-chat-card-bg')
  })
})
