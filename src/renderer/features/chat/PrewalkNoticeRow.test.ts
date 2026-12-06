import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useBinaryAnswerStore } from '@/state/binary-answer-store'
import { useGoalStore } from '@/state/goal-store'
import { EMPTY_TRANSCRIPT, useTranscriptStore } from '@/state/transcript-store'
import type { TranscriptItem } from '../../../shared/model'
import { NoticeRow } from './NoticeRow'
import { SUGGEST_QUESTION } from './prewalkNoticeText'
import { GOAL_STOPPED_REASON } from './GoalPrewalkMenu.model'

const fixture = vi.hoisted(() => ({ status: 'working' as 'working' | 'stopped' }))

// The real `@/state` wires stores to `window` at import time, which this node-environment suite lacks. Zustand's server render
// reads the initial state, so the two stores a test fills are wrapped to select from their live state instead.
vi.mock('@/state', async () => {
  const binary = await vi.importActual<{ useBinaryAnswerStore: typeof useBinaryAnswerStore }>('@/state/binary-answer-store')
  const transcript = await vi.importActual<{ useTranscriptStore: typeof useTranscriptStore; EMPTY_TRANSCRIPT: typeof EMPTY_TRANSCRIPT }>('@/state/transcript-store')
  const live = <S extends { getState(): unknown }>(store: S) =>
    Object.assign((select: (state: ReturnType<S['getState']>) => unknown) => select(store.getState() as ReturnType<S['getState']>), store)
  return {
    useBinaryAnswerStore: live(binary.useBinaryAnswerStore),
    useTranscriptStore: live(transcript.useTranscriptStore),
    EMPTY_TRANSCRIPT: transcript.EMPTY_TRANSCRIPT,
    useSessionsStore: (select: (state: { sessions: { id: string; status: string }[] }) => unknown) => select({ sessions: [{ id: 's1', status: fixture.status }] }),
    useSettingsStore: (select: (state: { settings: object }) => unknown) => select({ settings: {} })
  }
})

const user: TranscriptItem = { kind: 'user', id: 'u1', text: 'build it', at: 0 }
const suggested: TranscriptItem = { kind: 'notice', id: 'n1', level: 'info', text: 'Auto-prewalk: prewalk 0.55; escalate would plan on anthropic/claude-opus-4', source: 'prewalk' }

function render(text: string, extra: { source?: 'prewalk' | 'extension'; sessionId?: string | null; itemId?: string } = { source: 'prewalk' }): string {
  return renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(NoticeRow, { level: 'info', text, ...extra })))
}

describe('NoticeRow prewalk dispatch (#2563)', () => {
  it('draws an armed notice as Plan and Task chips with the sentence and OMP\'s text for a screen reader', () => {
    const html = render('Prewalk: armed for anthropic/claude-sonnet-4 \u2014 will switch at the first edit/write once the todo list exists.')
    expect(html).toContain('Plan')
    expect(html).toContain('Task')
    expect(html).toContain("I&#x27;ll plan this first, then hand the build to a cheaper model.")
    expect(html).toContain('Target: anthropic/claude-sonnet-4.')
    expect(html).toContain('OMP said: Prewalk: armed for')
  })

  it.each([
    ['Auto-prewalk: direct (prewalk 0.2)', "I&#x27;ll answer this myself."],
    ['Auto-prewalk: primary (prewalk 0.4)', "I&#x27;ll carry on with the main model."],
    ['Auto-prewalk: prewalk 0.5 (below threshold)', 'a plan wasn&#x27;t worth it here.']
  ])('draws "%s" with the Default chip, the score and the threshold', (text, sentence) => {
    const html = render(text)
    expect(html).toContain('Default')
    expect(html).not.toContain('Plan')
    expect(html).toContain(sentence)
    expect(html).toContain('arms at 0.7.')
  })

  it('draws an unknown prewalk wording as the generic info row with OMP\'s text unchanged', () => {
    const html = render('Prewalk: already armed')
    expect(html).toContain('Info:')
    expect(html).toContain('Prewalk: already armed')
    expect(html).not.toContain('Default')
    expect(html).not.toContain('Plan')
  })

  it('keeps an extension notice that happens to read like a prewalk line as an extension row', () => {
    const html = render('Auto-prewalk: direct (prewalk 0.2)', { source: 'extension' })
    expect(html).toContain('Extension:')
    expect(html).not.toContain('Default')
  })

  it('leaves a suggested notice without a Session or item as OMP\'s plain text, with no buttons', () => {
    const html = render(suggested.kind === 'notice' ? suggested.text : '')
    expect(html).not.toContain('<button')
    expect(html).toContain('Auto-prewalk: prewalk 0.55')
  })
})

describe('suggested prewalk row (#2563, FR-596, FR-601 to FR-603)', () => {
  const row = () => render(suggested.kind === 'notice' ? suggested.text : '', { source: 'prewalk', sessionId: 's1', itemId: 'n1' })

  beforeEach(() => {
    fixture.status = 'working'
    useGoalStore.setState({ bySession: {} })
    useBinaryAnswerStore.setState({ bySession: {} })
    useTranscriptStore.setState({ bySession: { s1: { items: [user, suggested], receivedAt: {}, generation: 1 } } })
  })

  it('asks the question with chips, a Yes and a No button and no reason', () => {
    const html = row()
    expect(html).toContain(SUGGEST_QUESTION)
    expect(html).toContain('Plan')
    expect(html).toContain('Task')
    expect(html).toMatch(/<button[^>]*>Yes<\/button>/)
    expect(html).toMatch(/<button[^>]*>No<\/button>/)
    expect(html).not.toContain('aria-disabled="true"')
    expect(html).toContain('Score 0.55, arms at 0.7. Target: anthropic/claude-opus-4.')
  })

  it('shows the reason as text and disables both buttons once the turn has finished', () => {
    fixture.status = 'stopped'
    const html = row()
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(html).toContain('aria-describedby')
    expect(html).toContain(GOAL_STOPPED_REASON.replaceAll("'", '&#x27;'))
  })

  it('shows "You chose Yes" with no buttons once answered', () => {
    useBinaryAnswerStore.getState().answer('s1', 'n1', 'yes')
    const html = row()
    expect(html).toContain('You chose Yes')
    expect(html).not.toContain('<button')
    expect(html).toContain(SUGGEST_QUESTION)
  })

  it('shows "You chose No" for a No', () => {
    useBinaryAnswerStore.getState().answer('s1', 'n1', 'no')
    expect(row()).toContain('You chose No')
  })
})
