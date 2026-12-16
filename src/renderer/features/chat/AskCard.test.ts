// The repo has no jsdom: the card is rendered to a string and the markup is asserted on.
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AskQuestion, PendingRequest, Repository } from '../../../shared/model'
import { EMPTY_ASK_QUESTION_DRAFT } from '@/state/ask-picks-store'
import { AskCard, buildAnswers, formatDeadlineText, runUnlessBusy } from './AskCard'

const REPOSITORY = { id: 'repo-1', remote: { kind: 'has', owner: 'me', repo: 'app' } } as Repository

// The state barrel needs a browser `window` at import and is not under test; the card's references read the Session's Project from it.
vi.mock('@/state', () => ({
  notify: vi.fn(),
  notifyPersistentError: vi.fn(),
  useSyntaxTheme: () => 'github-dark',
  usePinnedPanelsStore: { getState: () => ({}) },
  useSessionsStore: (select: (state: unknown) => unknown) => select({ sessions: [{ id: 's1', repositoryId: 'repo-1' }] }),
  useRepositoriesStore: (select: (state: unknown) => unknown) => select({ repositories: [REPOSITORY] })
}))

type AskRequest = Extract<PendingRequest, { kind: 'ask' }>

// Option labels render item references, whose hover card needs a tooltip provider.
const markup = (element: ReactElement) => renderToStaticMarkup(createElement(TooltipProvider, null, element))

function question(overrides: Partial<AskQuestion> = {}): AskQuestion {
  return { id: 'q1', question: 'Which checks?', multi: true, options: [{ label: 'Lint, fast', recommended: true }, { label: 'Tests', recommended: true }, { label: 'Docs' }], ...overrides }
}

function render(q: AskQuestion): string {
  const request = { kind: 'ask', requestId: 'r1', questions: [q] } as AskRequest
  return markup(createElement(AskCard, { sessionId: 's1', request }))
}

describe('AskCard Use Recommended (#1985 rest)', () => {
  it('names every recommended option in the accessible name, joined with "; " so a label with a comma stays one name', () => {
    expect(render(question())).toContain('aria-label="Use recommended: Lint, fast; Tests"')
  })

  it('shows no Use Recommended button when nothing is recommended', () => {
    expect(render(question({ options: [{ label: 'Lint' }, { label: 'Tests' }] }))).not.toContain('Use Recommended')
  })
})

describe('formatDeadlineText', () => {
  const DEADLINE = Date.UTC(2026, 10, 23, 9, 30)

  it('says the recommended answers are used when options carry per-option flags', () => {
    expect(formatDeadlineText(DEADLINE, [question()])).toContain('the agent uses the recommended answers.')
  })

  it('says the first option is used when nothing is recommended', () => {
    expect(formatDeadlineText(DEADLINE, [question({ options: [{ label: 'Lint' }, { label: 'Tests' }] })])).toContain('the agent uses the first option for each question.')
  })
})

describe('AskCard option notes (#1987)', () => {
  function renderHost(q: AskQuestion, hostCall: boolean): string {
    const request = { kind: 'ask', requestId: 'r1', questions: [q], hostCall } as AskRequest
    return markup(createElement(AskCard, { sessionId: 's1', request }))
  }

  it('shows the "Press N" hint on a refract_ask card only', () => {
    expect(renderHost(question(), true)).toContain('to add a note to selected option')
    expect(renderHost(question(), false)).not.toContain('to add a note to selected option')
  })
})

describe('AskCard blocks inside the card', () => {
  it('draws a code block and a table in the question body with a hairline, not the card fill', () => {
    const html = render(question({ question: 'Pick one\n\nWhich plan?\n\n```js\nconst a = 1\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |' }))
    expect(html).toContain('<table')
    expect(html).toContain('const a')
    expect(html).toContain('border-divider')
    expect(html).not.toContain('bg-chat-card-bg')
  })
})

describe('buildAnswers notes (#1987)', () => {
  const multi = question({ options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] })
  const single = question({ id: 'q2', multi: false, options: [{ label: 'A' }, { label: 'B' }] })

  it('sends only the notes on picked options of a multi-select', () => {
    const draft = { ...EMPTY_ASK_QUESTION_DRAFT, selectedOptions: ['A', 'B'], notes: { A: 'one', B: 'two', C: 'hidden' } }
    expect(buildAnswers([multi], { q1: draft }, true)).toEqual([
      { id: 'q1', selectedOptions: ['A', 'B'], notes: [{ option: 'A', text: 'one' }, { option: 'B', text: 'two' }] }
    ])
  })

  it('sends the note on a single-choice pick, and drops a note left on the option no longer picked', () => {
    const draft = { ...EMPTY_ASK_QUESTION_DRAFT, selectedOptions: ['B'], notes: { A: 'old', B: 'why' } }
    expect(buildAnswers([single], { q2: draft }, true)).toEqual([{ id: 'q2', selectedOptions: ['B'], notes: [{ option: 'B', text: 'why' }] }])
  })

  it('never puts a note on a typed Other answer', () => {
    const draft = { ...EMPTY_ASK_QUESTION_DRAFT, otherSelected: true, customInput: 'mine', notes: { A: 'hidden' } }
    expect(buildAnswers([single], { q2: draft }, true)).toEqual([{ id: 'q2', selectedOptions: [], customInput: 'mine' }])
  })

  it('sends no notes field when there are none, or when the card is not a refract_ask card', () => {
    const draft = { ...EMPTY_ASK_QUESTION_DRAFT, selectedOptions: ['A'], notes: { A: 'x' } }
    expect(buildAnswers([multi], { q1: draft }, false)).toEqual([{ id: 'q1', selectedOptions: ['A'] }])
    expect(buildAnswers([multi], { q1: { ...draft, notes: {} } }, true)).toEqual([{ id: 'q1', selectedOptions: ['A'] }])
  })
})

describe('runUnlessBusy', () => {
  it('does not run the action while a send or cancel is in flight, so a busy card cannot resubmit', () => {
    const submit = vi.fn()
    runUnlessBusy(true, submit)
    expect(submit).not.toHaveBeenCalled()
  })

  it('runs the action once the card is idle', () => {
    const submit = vi.fn()
    runUnlessBusy(false, submit)
    expect(submit).toHaveBeenCalledTimes(1)
  })
})

describe('AskCard item references (#1864, FR-253)', () => {
  const SINGLE = question({ multi: false, question: 'Which one?', options: [{ label: 'Fix #12 first' }, { label: 'Plain choice' }] })
  const rowOf = (html: string, index: number) => html.match(new RegExp(`<button[^>]*aria-labelledby="[^"]*-opt-${index}-label"[^>]*>([\\s\\S]*?)</button>`))?.[1]

  it('Given an option label with #123, Then the label shows a non-focusable reference inside the row button', () => {
    const row = rowOf(render(SINGLE), 0)
    expect(row).toContain('<span class="sr-only">#</span>12')
    expect(row).toContain('data-item-type="unknown"')
    // A second interactive element inside the row would be a second tab stop (FR-258).
    expect(row).not.toMatch(/<button|<a[ >]|tabindex/i)
  })

  it('Given an option label with no reference, Then it renders as before', () => {
    const row = rowOf(render(SINGLE), 1)
    expect(row).toContain('Plain choice')
    expect(row).not.toContain('data-item-type')
  })

  it('Given a #123 in the question text, Then the question links it, resolved against the Session Project', () => {
    const html = render(question({ multi: false, question: 'Should we close #34?', options: [{ label: 'Yes' }] }))
    const body = html.match(/aria-label="Question"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? html
    expect(body).toContain('<span class="sr-only">#</span>34')
    expect(html).toMatch(/data-item-type="unknown"[^>]*>[^<]*(<[^>]*>)*[^<]*<span class="sr-only">#<\/span>34/)
  })

  it('Given several questions, Then a tab header with a reference stays one button', () => {
    const request = {
      kind: 'ask',
      requestId: 'r1',
      questions: [
        { id: 'q1', header: 'Issue #7', question: 'First?', multi: false, options: [{ label: 'A' }] },
        { id: 'q2', header: 'Second', question: 'Second?', multi: false, options: [{ label: 'B' }] }
      ]
    } as AskRequest
    const tab = markup(createElement(AskCard, { sessionId: 's1', request })).match(/<button[^>]*role="tab"[^>]*>([\s\S]*?)<\/button>/)?.[1]
    expect(tab).toContain('<span class="sr-only">#</span>7')
    expect(tab).not.toMatch(/<button|<a[ >]|tabindex/i)
  })
})
