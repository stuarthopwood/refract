// The repo has no jsdom, so the drawer renders to a string; the store is read at its initial state, so no save is pending.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ChecklistItem } from '../../../../shared/checklist'
import { makeItem } from './checklist-fixtures'
import { ScheduleDrawer } from './ScheduleDrawer'

const BELL = 'Bell for Write the spec'
const WARN = 'Warn me (minutes before, 0 for off) for Write the spec'

const render = (item: ChecklistItem): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ScheduleDrawer, { sessionId: 's1', checklistId: 'p1', item })))

// The time field's own picker button is not one of the inputs the kind decides.
const labels = (html: string): string[] => [...html.matchAll(/aria-label="([^"]*)"/g)].map((match) => match[1] ?? '').filter((label) => !label.startsWith('Time box for') && label !== 'Choose time')

const boxed = (timeBox: ChecklistItem['timeBox']): ChecklistItem => makeItem({ id: 'a', text: 'Write the spec', owner: 'human', timeBox })

describe('ScheduleDrawer per-kind inputs', () => {
  it.each([
    ['none', boxed(undefined), []],
    ['duration', boxed({ kind: 'duration', minutes: 15 }), ['Minutes for Write the spec', BELL, WARN]],
    ['due', boxed({ kind: 'due', at: '2026-12-08T15:00:00Z' }), ['Due date for Write the spec', 'Due time for Write the spec', BELL, WARN]],
    [
      'window',
      boxed({ kind: 'window', start: '2026-12-08T15:00:00Z', end: '2026-12-08T16:00:00Z' }),
      ['Start date for Write the spec', 'Start time for Write the spec', 'End date for Write the spec', 'End time for Write the spec', BELL, WARN]
    ]
  ] as const)('a_%s_box_shows_exactly_its_own_inputs', (_kind, item, expected) => {
    expect(labels(render(item))).toEqual(expected)
  })

  it('the_footer_holds_the_bell_the_warn_field_and_save_in_that_order', () => {
    const html = render(boxed({ kind: 'duration', minutes: 15 }))
    const at = (needle: string): number => html.indexOf(needle)
    expect(at(BELL)).toBeGreaterThan(at('Minutes for Write the spec'))
    expect(at(WARN)).toBeGreaterThan(at(BELL))
    expect(at('>Save<')).toBeGreaterThan(at(WARN))
    expect(html.slice(at('>Save<')).match(/<button/g) ?? []).toHaveLength(0)
  })

  it('a_step_without_a_box_has_only_save_in_the_footer', () => {
    const html = render(boxed(undefined))
    expect(html).not.toContain('Bell')
    expect(html).not.toContain('Warn')
    expect(html).toContain('>Save<')
  })
})
