// The repo has no jsdom, so the fields render to a string and the Enter rule is tested as a pure helper.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CHECKLIST_CAPS } from '../../../../shared/checklist'
import { markupText } from '@/features/settings/markupText'
import { savesOnEnter, TimeBoxFieldsView } from './TimeBoxFields'
import type { TimeBoxDraft } from './time-box-input'

const blank: TimeBoxDraft = { kind: 'none', minutes: '', dueDate: '', dueTime: '', startDate: '', startTime: '', endDate: '', endTime: '', bell: false, warn: '5' }

interface RenderOptions {
  draft?: Partial<TimeBoxDraft>
  error?: string | null
  saving?: boolean
}

const render = ({ draft = {}, error = null, saving = false }: RenderOptions = {}): string =>
  renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TimeBoxFieldsView, { itemText: 'Write the spec', draft: { ...blank, ...draft }, error, saving, onDraftChange: vi.fn(), onSave: vi.fn() })))

const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const buttons = (html: string): string[] => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((match) => textOf(match[1] ?? '').trim()).filter((label) => !['None', 'Duration', 'Due', 'Window'].includes(label))
const labels = (html: string): string[] => [...html.matchAll(/aria-label="([^"]*)"/g)].map((match) => match[1] ?? '')
const classesOf = (html: string, slot: string): string[] => {
  const tag = new RegExp(`<[^>]*data-slot="${slot}"[^>]*>`).exec(html)?.[0] ?? ''
  expect(tag).not.toBe('')
  return (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/)
}

describe('TimeBoxFieldsView', () => {
  it('offers_the_four_kinds_as_one_labelled_segmented_choice_with_the_current_one_pressed', () => {
    const html = render({ draft: { kind: 'due' } })
    expect(html).toContain('aria-label="Time box for Write the spec"')
    const radio = (label: string): string => new RegExp(`<button[^>]*role="radio"[^>]*>(?=\\s*${label}\\s*<)`).exec(html)?.[0] ?? ''
    expect(['None', 'Duration', 'Due', 'Window'].map((label) => radio(label) !== '')).toEqual([true, true, true, true])
    expect(radio('Due')).toContain('aria-checked="true"')
    expect(radio('Window')).toContain('aria-checked="false"')
  })

  it('none_shows_no_inputs_bell_or_warning', () => {
    const html = render()
    expect(labels(html).filter((label) => !label.startsWith('Time box for'))).toEqual([])
    expect(textOf(html)).not.toContain('Warn me')
    expect(buttons(html)).toEqual(['Save'])
  })

  it('a_duration_asks_for_minutes_up_to_the_cap_and_says_when_it_starts', () => {
    const html = render({ draft: { kind: 'duration', minutes: '25' } })
    expect(labels(html)).toContain('Minutes for Write the spec')
    expect(html).toContain(`max="${CHECKLIST_CAPS.maxDurationMinutes}"`)
    expect(textOf(html)).toContain('The clock starts when the step is in progress.')
  })

  it('a_due_time_has_one_date_and_time_pair_named_for_the_step', () => {
    const html = render({ draft: { kind: 'due' } })
    expect(labels(html)).toEqual(expect.arrayContaining(['Due date for Write the spec', 'Due time for Write the spec']))
    expect(labels(html)).not.toContain('Start time for Write the spec')
  })

  it('a_window_has_a_start_and_an_end_pair', () => {
    const html = render({ draft: { kind: 'window' } })
    expect(labels(html)).toEqual(
      expect.arrayContaining(['Start date for Write the spec', 'Start time for Write the spec', 'End date for Write the spec', 'End time for Write the spec'])
    )
  })

  it('a_timed_step_shows_the_bell_toggle_and_warn_me_minutes_within_the_cap', () => {
    const html = render({ draft: { kind: 'due', bell: true, warn: '10' } })
    expect(labels(html)).toEqual(expect.arrayContaining(['Bell for Write the spec', 'Warn me (minutes before, 0 for off) for Write the spec']))
    expect(html).toContain(`max="${CHECKLIST_CAPS.maxWarnMinutes}"`)
    expect(/<button[^>]*role="switch"[^>]*>/.exec(html)?.[0]).toContain('aria-checked="true"')
  })

  it('a_refusal_is_inline_and_described_by_the_save_button', () => {
    const html = render({ draft: { kind: 'duration' }, error: 'A duration needs a whole number of minutes from 1 to 10080.' })
    const errorId = /<[^>]*id="([^"]+-error)"/.exec(html)?.[1]
    expect(errorId).toBeDefined()
    expect(textOf(html)).toContain('A duration needs a whole number of minutes')
    expect(/<button[^>]*type="button"[^>]*aria-describedby="[^"]*"[^>]*>|<button[^>]*aria-describedby="[^"]*"[^>]*type="button"[^>]*>/.exec(html)?.[0]).toContain(`aria-describedby="${errorId}"`)
  })

  it('save_is_busy_and_still_focusable_while_the_store_is_working', () => {
    const button = /<button[^>]*aria-busy="true"[^>]*>/.exec(render({ saving: true }))?.[0] ?? ''
    expect(button).toContain('aria-busy="true"')
    expect(button).not.toMatch(/\sdisabled=""/)
  })

  it('the_warn_group_wraps_inside_the_drawer_instead_of_forcing_a_sideways_scroll', () => {
    // Mutation: drop flex-wrap or min-w-0 and the 171px group overflows a 166px drawer.
    const classes = classesOf(render({ draft: { kind: 'due' } }), 'checklist-time-box-warn')
    expect(classes).toEqual(expect.arrayContaining(['flex', 'flex-wrap', 'min-w-0', 'max-w-full']))
  })

  it('the_footer_reads_bell_then_warn_then_save_and_save_is_the_one_primary_action', () => {
    // Mutation: Save as an outline button, or moved ahead of the Warn group.
    const html = render({ draft: { kind: 'due' } })
    const bell = html.indexOf('Bell for Write the spec')
    const warn = html.indexOf('checklist-time-box-warn')
    const save = html.indexOf('>Save<')
    expect(bell).toBeGreaterThan(-1)
    expect(bell).toBeLessThan(warn)
    expect(warn).toBeLessThan(save)
    const saveTag = /<button[^>]*>(?=\s*Save\s*<)/.exec(html)?.[0] ?? ''
    expect(saveTag).toContain('bg-primary')
    expect(saveTag).not.toContain('bg-background')
    expect(saveTag).toMatch(/class="[^"]*\bml-auto\b/)
  })

  it('the_bell_switch_has_a_24px_hit_area_and_the_footer_text_stays_on_the_compact_scale', () => {
    // Mutation: drop the hit-area outset, or return the units to text-sm.
    const html = render({ draft: { kind: 'due' } })
    const switchTag = /<button[^>]*role="switch"[^>]*>/.exec(html)?.[0] ?? ''
    expect(switchTag).toContain('after:-inset-y-1')
    expect(markupText(html.slice(html.indexOf('checklist-time-box-warn')))).toContain('min before')
    expect(/<span class="text-xs">min before<\/span>/.test(html)).toBe(true)
  })
})

describe('savesOnEnter', () => {
  it('enter_inside_a_text_field_saves_the_box', () => {
    expect(savesOnEnter({ key: 'Enter', target: { tagName: 'INPUT' } as HTMLElement })).toBe(true)
  })

  it('enter_on_a_button_or_another_key_is_left_alone', () => {
    expect(savesOnEnter({ key: 'Enter', target: { tagName: 'BUTTON' } as HTMLElement })).toBe(false)
    expect(savesOnEnter({ key: 'a', target: { tagName: 'INPUT' } as HTMLElement })).toBe(false)
  })
})
