// The repo has no jsdom, so the bell renders to a string and the assertions read that markup.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ChecklistItem } from '../../../../shared/checklist'
import { AlarmBell } from './AlarmBell'
import { ChecklistRow } from './ChecklistRow'
import { makeItem } from './checklist-fixtures'

const timed = makeItem({ id: 'a', text: 'Write the spec', status: 'in_progress', timeBox: { kind: 'duration', minutes: 15 }, alarm: { on: true, warnMinutes: 5 } })

const bell = (item: ChecklistItem): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AlarmBell, { item, trigger: { id: 'bell-a', expanded: false, controls: undefined, onOpen: () => {} } })))

const row = (item: ChecklistItem): string =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement('ol', null, createElement(ChecklistRow, { item, sessionId: 's1', checklistId: 'p1', agentRunning: true, isNext: false, agentName: 'Refract', pending: false, onTick: () => {} }))
    )
  )

describe('AlarmBell', () => {
  it('a_bell_that_is_on_is_a_schedule_trigger_named_for_its_state_and_step', () => {
    const html = bell(timed)
    expect(html).toContain('aria-label="Bell on, schedule for Write the spec"')
    expect(html).not.toContain('aria-pressed')
  })

  it('a_bell_that_is_off_says_so_in_its_name_and_swaps_the_glyph_so_colour_is_not_the_only_cue', () => {
    const off = bell({ ...timed, alarm: { on: false, warnMinutes: 5 } })
    expect(off).toContain('aria-label="Bell off, schedule for Write the spec"')
    expect(off).toContain('lucide-bell-off')
    expect(bell(timed)).not.toContain('lucide-bell-off')
  })

  it('a_step_with_no_stored_bell_shows_what_the_form_would_on_for_the_developer_off_for_the_agent', () => {
    const { alarm: _alarm, ...unset } = timed
    expect(bell({ ...unset, createdBy: 'developer' })).toContain('aria-label="Bell on,')
    expect(bell({ ...unset, createdBy: 'agent' })).toContain('aria-label="Bell off,')
  })

  it('the_bell_carries_its_own_id_and_the_drawer_state_it_was_given', () => {
    const html = renderToStaticMarkup(
      createElement(TooltipProvider, null, createElement(AlarmBell, { item: timed, trigger: { id: 'bell-a', expanded: true, controls: 'checklist-drawer-schedule-a', onOpen: () => {} } }))
    )
    expect(html).toContain('id="bell-a"')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-controls="checklist-drawer-schedule-a"')
  })
})

describe('the bell in a checklist row', () => {
  it('a_timed_open_step_shows_one_bell_after_its_chip', () => {
    const html = row(timed)
    expect(html.match(/data-slot="checklist-alarm-bell"/g)).toHaveLength(1)
    expect(html.indexOf('checklist-time-chip')).toBeLessThan(html.indexOf('checklist-alarm-bell'))
  })

  it('an_untimed_step_shows_no_bell', () => {
    expect(row(makeItem({ id: 'b', text: 'Plain', alarm: { on: true, warnMinutes: 5 } }))).not.toContain('checklist-alarm-bell')
  })

  it('a_complete_timed_step_shows_no_bell', () => {
    expect(row({ ...timed, status: 'complete' })).not.toContain('checklist-alarm-bell')
  })
})
