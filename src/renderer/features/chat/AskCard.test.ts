// #1864 (FR-253): item references in an Ask card's option labels and question tabs. Renders to a string (no jsdom).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PendingRequest, Repository } from '../../../shared/model'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

vi.mock('@/state', () => ({
  notifyPersistentError: vi.fn(),
  usePinnedPanelsStore: { getState: () => ({}) },
  useSessionsStore: (select: (state: unknown) => unknown) => select({ sessions: [{ id: 's1', repositoryId: 'repo-1' }] }),
  useRepositoriesStore: (select: (state: unknown) => unknown) => select({ repositories: [REPOSITORY] })
}))

import { AskCard } from './AskCard'

type AskRequest = Extract<PendingRequest, { kind: 'ask' }>

const render = (questions: AskRequest['questions']) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AskCard, { sessionId: 's1', request: { kind: 'ask', requestId: 'r1', questions } })))

const SINGLE: AskRequest['questions'] = [
  { id: 'q1', question: 'Which one?', multi: false, options: [{ label: 'Fix #12 first' }, { label: 'Plain choice' }] }
]

describe('AskCard item references', () => {
  it('Given an option label with #123, Then the label shows a non-focusable reference inside the row button', () => {
    const html = render(SINGLE)
    const row = html.match(/<button[^>]*aria-labelledby="[^"]*-opt-0-label"[^>]*>([\s\S]*?)<\/button>/)?.[1]
    expect(row).toContain('#12')
    expect(row).toContain('data-item-type="unknown"')
    // A second interactive element inside the row would be a second tab stop (FR-258).
    expect(row).not.toMatch(/<button|<a[ >]|tabindex/i)
  })

  it('Given an option label with no reference, Then it renders as before', () => {
    const html = render(SINGLE)
    const row = html.match(/<button[^>]*aria-labelledby="[^"]*-opt-1-label"[^>]*>([\s\S]*?)<\/button>/)?.[1]
    expect(row).toContain('Plain choice')
    expect(row).not.toContain('data-item-type')
  })

  it('Given several questions, Then a tab header with a reference stays one button', () => {
    const html = render([
      { id: 'q1', header: 'Issue #7', question: 'First?', multi: false, options: [{ label: 'A' }] },
      { id: 'q2', header: 'Second', question: 'Second?', multi: false, options: [{ label: 'B' }] }
    ])
    const tab = html.match(/<button[^>]*role="tab"[^>]*>([\s\S]*?)<\/button>/)?.[1]
    expect(tab).toContain('#7')
    expect(tab).not.toMatch(/<button|<a[ >]|tabindex/i)
  })
})
