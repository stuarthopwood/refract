// The repo has no jsdom or axe runner, so the row renders to a string. Contrast across every theme is gated by
// `check:theme-contrast`, whose table pairs each chip tone (muted, warning, error) with the right pane surface.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useChecklistClockStore } from '@/state/checklist-clock'
import type { ChecklistItem } from '../../../../shared/checklist'
import { ChecklistRow } from './ChecklistRow'
import { makeItem } from './checklist-fixtures'

// Server rendering reads the store's initial snapshot, so each item is dated relative to it.
const base = useChecklistClockStore.getInitialState().now
const minutesAgo = (n: number): string => new Date(base - n * 60_000).toISOString()
const running = (started: number): ChecklistItem =>
  makeItem({ id: 'a', text: 'Write the spec', status: 'in_progress', startedAt: minutesAgo(started), timeBox: { kind: 'duration', minutes: 15 } })

const row = (item: ChecklistItem): string =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement('ol', null, createElement(ChecklistRow, { item, sessionId: 's1', checklistId: 'p1', agentRunning: true, isNext: false, agentName: 'Refract', pending: false, onTick: () => {} }))
    )
  )

const chip = (html: string): string => /<button[^>]*data-slot="checklist-time-chip"[\s\S]*?<\/button>/.exec(html)?.[0] ?? ''
// The chip's trailing sr-only schedule target is part of its name; the visible words come before it.
const textOf = (markup: string): string => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
const visible = (markup: string): string => textOf(markup.replace(/<span class="sr-only">[\s\S]*?<\/span>/g, ''))

describe('TimeChip accessibility', () => {
  it('the_chip_says_its_state_in_words_and_its_name_is_that_text', () => {
    const markup = chip(row(running(11)))
    expect(visible(markup)).toBe('4 min left')
    expect(textOf(markup)).toBe('4 min left , schedule for Write the spec')
    expect(markup).not.toMatch(/aria-label|aria-labelledby/)
  })

  it('the_icon_is_hidden_so_colour_and_glyph_never_carry_the_state_alone', () => {
    const markup = chip(row(running(11)))
    expect(markup).toMatch(/<svg[^>]*aria-hidden="true"/)
    expect(markup.replace(/<svg[\s\S]*?<\/svg>/, '')).not.toContain('<svg')
  })

  it('warning_and_overdue_use_theme_tokens_never_a_literal_colour', () => {
    expect(chip(row(running(11)))).toContain('text-severity-warning')
    const overdue = chip(row(running(20)))
    expect(overdue).toContain('text-severity-error')
    expect(visible(overdue)).toBe('Overdue 5 min')
    expect(overdue).not.toMatch(/#[0-9a-f]{3,8}|rgb\(|oklch\(/i)
  })

  it('a_timed_row_has_the_chip_and_the_bell_as_schedule_stops_and_an_untimed_one_a_single_schedule_button', () => {
    const withChip = row(running(11))
    const without = row(makeItem({ id: 'a', text: 'Write the spec', status: 'in_progress' }))
    const stops = (markup: string): number => (markup.match(/<(button|input|textarea|a)\b/g) ?? []).length
    expect(stops(withChip)).toBe(stops(without) + 1)
    expect(withChip).toContain('data-slot="checklist-alarm-bell"')
    expect(without).toContain('aria-label="Schedule for Write the spec"')
    expect(without).not.toContain('data-slot="checklist-alarm-bell"')
    expect(chip(withChip)).not.toContain('tabindex')
  })
})
