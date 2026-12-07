// #1864 (FR-256): the Project a Session belongs to; an explicit repositoryId wins. Renders a probe to a string (no jsdom).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const sessions = [{ id: 's1', repositoryId: 'repo-session' }]
const repositories = [{ id: 'repo-session' }, { id: 'repo-explicit' }]
vi.mock('@/state', () => ({
  useSessionsStore: (select: (state: unknown) => unknown) => select({ sessions }),
  useRepositoriesStore: (select: (state: unknown) => unknown) => select({ repositories })
}))

import { useSessionRepository } from './useSessionRepository'

function resolve(sessionId: string | null, repositoryId?: string): { repositoryId?: string; repository?: { id: string } } {
  const Probe = () => createElement('i', null, JSON.stringify(useSessionRepository(sessionId, repositoryId)))
  const html = renderToStaticMarkup(createElement(Probe))
  return JSON.parse(html.replace(/<\/?i>/g, '').replace(/&quot;/g, '"'))
}

describe('useSessionRepository', () => {
  it('should prefer an explicit repositoryId over the session one', () => {
    expect(resolve('s1', 'repo-explicit')).toEqual({ repositoryId: 'repo-explicit', repository: { id: 'repo-explicit' } })
  })

  it('should fall back to the session repository when no repositoryId is given', () => {
    expect(resolve('s1')).toEqual({ repositoryId: 'repo-session', repository: { id: 'repo-session' } })
  })

  it('should return undefined when neither the session nor the repositoryId resolves', () => {
    expect(resolve('missing')).toEqual({})
    expect(resolve(null, 'unknown')).toEqual({ repositoryId: 'unknown' })
  })
})
