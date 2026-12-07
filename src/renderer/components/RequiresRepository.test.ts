// No jsdom: renders to static markup against a stubbed Session list.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ sessions: [] as { id: string; kind: string; name: string }[] }))
vi.mock('@/state', () => ({ useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }) }))

import { RequiresRepository } from './RequiresRepository'

const render = (sessionId: string): string => renderToStaticMarkup(createElement(RequiresRepository, { sessionId, children: createElement('p', null, 'panel') }))

describe('RequiresRepository', () => {
  it("Given the Personal Agent, Then the empty state names it, and the Project's panel is not mounted", () => {
    mocks.sessions = [{ id: 'p', kind: 'personal', name: 'My Agent' }]
    const html = render('p')
    expect(html).toContain('My Agent isn&#x27;t linked to a Project')
    expect(html).not.toContain('panel')
  })

  it('Given a rename, Then the empty state shows the new name', () => {
    mocks.sessions = [{ id: 'p', kind: 'personal', name: 'Skippy' }]
    expect(render('p')).toContain('Skippy isn&#x27;t linked to a Project')
  })

  it('Given a Project Session, Then its panel renders', () => {
    mocks.sessions = [
      { id: 'p', kind: 'personal', name: 'Skippy' },
      { id: 'a', kind: 'project', name: 'Fix login' }
    ]
    expect(render('a')).toBe('<p>panel</p>')
  })
})
