// No jsdom: the placeholder state renders to static markup against a stubbed Session list.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ sessions: [] as { id: string; kind: string; name: string }[] }))
vi.mock('@/state', () => ({
  notify: () => undefined,
  useSplitStore: { getState: () => ({}) },
  useSessionsStore: Object.assign((select: (state: object) => unknown) => select({ sessions: mocks.sessions }), { getState: () => ({}) })
}))
vi.mock('@/features/chat/chatAreaAnnouncer', () => ({ useChatAreaAnnouncer: { getState: () => ({ announce: () => undefined }) } }))
vi.mock('./SessionRow', () => ({ SessionRow: ({ session }: { session: { name: string } }) => createElement('li', null, session.name) }))
vi.mock('./CharacterSlot', () => ({ CharacterSlot: ({ placement }: { placement: string }) => createElement('div', { 'data-slot-mock': placement }) }))

import { PersonalAgentRow } from './PersonalAgentRow'

const render = () => renderToStaticMarkup(createElement(PersonalAgentRow))

describe('PersonalAgentRow placeholder', () => {
  it('Given no Personal Agent Session yet, Then the placeholder button reads "My Agent"', () => {
    mocks.sessions = []
    const html = render()
    expect(html).toContain('aria-label="Personal Agent"')
    expect(html).toMatch(/<button[^>]*>My Agent<\/button>/)
  })

  it('Given a renamed Personal Agent Session, Then the placeholder is replaced by its row, not the old default', () => {
    mocks.sessions = [{ id: 'p', kind: 'personal', name: 'Skippy' }]
    const html = render()
    expect(html).toContain('<li>Skippy</li>')
    expect(html).not.toContain('My Agent')
  })

  it('Given the Personal Agent Session, Then the row character slot follows its list; the placeholder has none', () => {
    mocks.sessions = [{ id: 'p', kind: 'personal', name: 'Skippy' }]
    expect(render()).toContain('data-slot-mock="row"')
    mocks.sessions = []
    expect(render()).not.toContain('data-slot-mock')
  })
})
