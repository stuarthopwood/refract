import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ChecklistItem } from '../../../../shared/checklist'
import { AutoRunFieldsView } from './TimeBoxFields'
import { autoRunChoices, autoRunToggleAnnouncement, draftFromAutoRun, PAST_RUN_MESSAGE, resolveAutoRun, showsAutoRun, type AutoRunDraft } from './auto-run-input'
import { makeItem } from './checklist-fixtures'
import { showsRunWithAgent } from './item-controls'

const due = { kind: 'due', at: '2026-12-04T10:00:00Z' } as const
const windowBox = { kind: 'window', start: '2026-12-04T09:00:00Z', end: '2026-12-04T11:00:00Z' } as const
const duration = { kind: 'duration', minutes: 25 } as const
const step = (overrides: Partial<ChecklistItem> = {}): ChecklistItem => makeItem({ id: 'a', owner: 'agent', timeBox: due, ...overrides })

describe('showsAutoRun', () => {
  it('is_hidden_for_a_human_owned_a_non_agent_capable_a_no_time_box_and_a_complete_step', () => {
    expect(showsAutoRun(step())).toBe(true)
    expect(showsAutoRun(step({ owner: 'human' }))).toBe(false)
    expect(showsAutoRun(step({ agentCompletable: false }))).toBe(false)
    expect(showsAutoRun(makeItem({ id: 'a', owner: 'agent' }))).toBe(false)
    expect(showsAutoRun(step({ status: 'complete' }))).toBe(false)
  })

  // The past-time message points at Run with agent, so every step that shows the run fields must show that button too.
  it('every_step_that_shows_the_run_fields_also_shows_run_with_agent', () => {
    const steps = [step(), step({ timeBox: windowBox }), step({ timeBox: duration }), step({ owner: 'either' }), step({ status: 'in_progress' }), step({ owner: 'human' }), step({ agentCompletable: false }), step({ status: 'complete' }), makeItem({ id: 'a', owner: 'agent' })]
    for (const candidate of steps) if (showsAutoRun(candidate)) expect(showsRunWithAgent(candidate)).toBe(true)
    expect(steps.filter(showsAutoRun).length).toBeGreaterThan(0)
  })
})

describe('autoRunChoices', () => {
  it('follow_the_time_box_kind', () => {
    const values = (item: ChecklistItem): string[] => autoRunChoices(item).map((choice) => choice.value)
    expect(values(step({ timeBox: due }))).toEqual(['due', 'at'])
    expect(values(step({ timeBox: windowBox }))).toEqual(['due', 'windowStart', 'at'])
    expect(values(step({ timeBox: duration }))).toEqual(['at'])
  })
})

describe('resolveAutoRun', () => {
  const NOW = new Date(2026, 11, 4, 9, 0, 0).getTime()
  const at = (date: string, time: string): AutoRunDraft => ({ on: true, when: 'at', date, time })

  it('a_past_set_time_is_refused_with_the_run_with_agent_sentence_and_nothing_is_sent', () => {
    expect(resolveAutoRun(at('2026-12-04', '08:00'), NOW)).toEqual({ ok: false, message: PAST_RUN_MESSAGE })
    expect(PAST_RUN_MESSAGE).toBe('That time has passed. Use Run with agent to start the step now.')
  })

  it('a_future_set_time_becomes_a_utc_instant', () => {
    const resolved = resolveAutoRun(at('2026-12-04', '14:00'), NOW)
    expect(resolved).toEqual({ ok: true, autoRun: { when: 'at', at: new Date(2026, 11, 4, 14, 0).toISOString().replace(/\.\d{3}Z$/, 'Z') } })
  })

  it('turning_it_off_sends_null_and_a_box_relative_choice_needs_no_time', () => {
    expect(resolveAutoRun({ on: false, when: 'due', date: '', time: '' }, NOW)).toEqual({ ok: true, autoRun: null })
    expect(resolveAutoRun({ on: true, when: 'windowStart', date: '', time: '' }, NOW)).toEqual({ ok: true, autoRun: { when: 'windowStart' } })
  })

  it('an_unreadable_time_asks_for_a_fix_rather_than_a_past_moment', () => {
    const resolved = resolveAutoRun(at('2026-12-04', 'noon'), NOW)
    expect(resolved.ok).toBe(false)
    expect(resolved.ok === false && resolved.message).not.toBe(PAST_RUN_MESSAGE)
  })
})

describe('draftFromAutoRun', () => {
  it('starts_off_on_the_first_choice_and_reads_back_a_saved_run', () => {
    expect(draftFromAutoRun(step({ timeBox: windowBox }))).toMatchObject({ on: false, when: 'due' })
    expect(draftFromAutoRun(step({ timeBox: windowBox, autoRun: { when: 'windowStart' } }))).toMatchObject({ on: true, when: 'windowStart' })
    expect(draftFromAutoRun(step({ timeBox: duration }))).toMatchObject({ on: false, when: 'at' })
  })
})

describe('AutoRunFieldsView', () => {
  const render = (item: ChecklistItem, draft: AutoRunDraft, error: string | null = null, saving = false): string =>
    renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(AutoRunFieldsView, { itemText: item.text, choices: autoRunChoices(item), draft, error, saving, onToggle: vi.fn(), onDraftChange: vi.fn(), onSave: vi.fn() })
      )
    )
  const textOf = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

  it('off_shows_only_the_switch_named_by_its_visible_label_then_the_step', () => {
    const html = render(step(), { on: false, when: 'due', date: '', time: '' })
    const visible = 'Send this step to the agent by itself'
    expect(textOf(html)).toContain(visible)
    const switchTag = /<button[^>]*role="switch"[^>]*>/.exec(html)?.[0] ?? ''
    const switchId = /\bid="([^"]+)"/.exec(switchTag)?.[1]
    expect(switchId).toBeDefined()
    expect(switchTag).not.toContain('aria-label')
    expect(new RegExp(`<label[^>]*for="${switchId}"[^>]*>\\s*${visible}\\s*</label>`).test(html)).toBe(true)
    expect(textOf(html)).not.toContain('Save run')
  })

  it('a_save_in_flight_shows_the_switch_as_busy_and_otherwise_it_is_not', () => {
    const draft = { on: true, when: 'due', date: '', time: '' } as const
    expect(/<button[^>]*role="switch"[^>]*>/.exec(render(step(), draft, null, true))?.[0]).toContain('aria-busy="true"')
    expect(/<button[^>]*role="switch"[^>]*>/.exec(render(step(), draft))?.[0]).not.toContain('aria-busy')
  })

  it('each_switch_use_has_its_own_spoken_line_that_names_the_step', () => {
    const lines = (['on', 'off', 'saving'] as const).map((change) => autoRunToggleAnnouncement('Deploy', change))
    expect(new Set(lines).size).toBe(3)
    for (const line of lines) expect(line).toContain('Deploy')
  })

  it('on_lists_the_choices_for_the_box_and_the_past_time_refusal_is_announced_with_the_save_button', () => {
    const item = step({ timeBox: windowBox })
    const html = render(item, { on: true, when: 'at', date: '2026-12-04', time: '08:00' }, PAST_RUN_MESSAGE)
    for (const label of ['Due time', 'Window start', 'Set time']) expect(textOf(html)).toContain(label)
    expect(textOf(html)).toContain(PAST_RUN_MESSAGE)
    const choice = /<button([^>]*)>Set time/.exec(html)?.[1]
    expect(choice).toContain('role="radio"')
    expect(choice).toContain('aria-checked="true"')
    expect(html).toContain('data-variant="segmented"')
    const errorId = /id="([^"]+-error)"/.exec(html)?.[1]
    expect(errorId).toBeDefined()
    expect(html).toContain(`aria-describedby="${errorId}"`)
  })
})
