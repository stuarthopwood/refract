import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PERSONAL_AGENT_NAME } from '../../../shared/personal-agent-name'
import { personalAgentNameOf, usePersonalAgentName } from './usePersonalAgentName'

const mocks = vi.hoisted(() => ({ sessions: [] as { kind: string; name: string }[] }))
vi.mock('@/state', () => ({ useSessionsStore: (select: (state: object) => unknown) => select({ sessions: mocks.sessions }) }))

const project = { kind: 'project' as const, name: 'Fix login' }

function NameProbe() {
  return createElement('span', null, usePersonalAgentName())
}

describe('personalAgentNameOf', () => {
  it('Given no Personal Agent Session yet, Then it falls back to the default name', () => {
    expect(personalAgentNameOf([project])).toBe(DEFAULT_PERSONAL_AGENT_NAME)
    expect(personalAgentNameOf([])).toBe('My Agent')
  })

  it("Given a Personal Agent Session, Then it is that Session's name, not a Project Session's", () => {
    expect(personalAgentNameOf([project, { kind: 'personal' as const, name: 'Skippy' }])).toBe('Skippy')
  })
})

describe('usePersonalAgentName', () => {
  it('Given a rename, When the component renders again, Then it shows the new name', () => {
    mocks.sessions = [{ kind: 'personal', name: 'Skippy' }]
    expect(renderToStaticMarkup(createElement(NameProbe))).toBe('<span>Skippy</span>')
    mocks.sessions = [{ kind: 'personal', name: 'Pip' }]
    expect(renderToStaticMarkup(createElement(NameProbe))).toBe('<span>Pip</span>')
  })
})
