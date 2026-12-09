// The repo has no jsdom, so rows render to a string.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'

// Server rendering reads a zustand store's initial state, so the clock hook is replaced by one that reads the instant under test.
const clock = vi.hoisted(() => ({ now: 0 }))
vi.mock('@/state/checklist-clock', () => ({ useChecklistClockStore: (select: (state: { now: number }) => unknown) => select({ now: clock.now }) }))
import { CHECKLIST_CAPS, type ChecklistItem } from '../../../../shared/checklist'
import { ChecklistRow } from './ChecklistRow'
import { formatRunTime } from './checklist-status'
import { makeItem } from './checklist-fixtures'

const DUE = Date.parse('2026-12-04T10:00:00Z')

const step = (overrides: Partial<ChecklistItem> = {}): ChecklistItem =>
  makeItem({ id: 'a', owner: 'agent', timeBox: { kind: 'due', at: '2026-12-04T10:00:00Z' }, autoRun: { when: 'due' }, autoRunState: 'armed', ...overrides })

const render = (item: ChecklistItem, now: number): string => {
  clock.now = now
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement('ol', null, createElement(ChecklistRow, { sessionId: 's1', checklistId: 'p1', agentRunning: true, isNext: false, agentName: 'Refract', item, pending: false, onTick: () => {}, refusal: undefined }))
    )
  )
}

const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const tick = (html: string): string => /<button[^>]*role="checkbox"[^>]*>/.exec(html)?.[0] ?? ''

describe('ChecklistRow scheduled run', () => {
  it('an_armed_step_shows_the_moment_in_the_users_format_and_names_it_in_the_row_name', () => {
    const html = render(step(), DUE - 60_000)
    const at = formatRunTime(DUE)
    expect(html).toMatch(/data-slot="checklist-run-chip" data-run-state="armed"/)
    expect(textOf(html)).toContain(`Runs at ${at}`)
    const runId = /id="([^"]+-run)"/.exec(html)?.[1]
    expect(runId).toBeDefined()
    expect(tick(html)).toContain(`aria-labelledby="`)
    expect(/aria-labelledby="([^"]*)"/.exec(tick(html))?.[1]).toContain(runId ?? 'missing')
    expect(textOf(html)).toContain(`, runs automatically at ${at}`)
  })

  it('a_run_that_is_late_by_more_than_the_limit_reads_missed_without_waiting_for_a_snapshot', () => {
    expect(textOf(render(step(), DUE + CHECKLIST_CAPS.autoRunLateMs))).not.toContain('Missed')
    const html = render(step(), DUE + CHECKLIST_CAPS.autoRunLateMs + 1000)
    expect(html).toContain('data-run-state="missed"')
    expect(textOf(html)).toContain('Missed')
    expect(textOf(html)).toContain(', missed, Run now available')
  })

  it('a_ran_step_says_ran_with_its_moment', () => {
    const html = render(step({ autoRunState: 'ran' }), DUE + 5000)
    expect(textOf(html)).toContain(`Ran ${formatRunTime(DUE)}`)
    expect(html).toContain('data-run-state="ran"')
  })

  it('a_step_with_no_run_has_no_chip_and_keeps_its_two_part_name', () => {
    const html = render(makeItem({ id: 'a', owner: 'agent', timeBox: { kind: 'due', at: '2026-12-04T10:00:00Z' } }), DUE)
    expect(html).not.toContain('checklist-run-chip')
    expect(/aria-labelledby="([^"]*)"/.exec(tick(html))?.[1]?.split(' ')).toHaveLength(2)
  })

  it('the_chip_never_animates', () => {
    const chip = /<span data-slot="checklist-run-chip"[^>]*>/.exec(render(step(), DUE - 1000))?.[0]
    expect(chip).toBeDefined()
    expect(chip).not.toMatch(/animate-|transition/)
  })
})
