import { describe, expect, it } from 'vitest'
import { PAST_RUN_MESSAGE, resolveAutoRun } from './auto-run-input'
import { makeItem } from './checklist-fixtures'
import { refusalMessage, refusalTone } from './checklist-refusal'
import { autoRunChip } from './checklist-status'

describe('refusalMessage', () => {
  it('item_changed_on_tick_names_the_status_and_says_tick_again', () => {
    expect(refusalMessage({ code: 'item_changed', message: 'raw', op: 'tick', status: 'blocked' })).toBe(
      'The agent changed this item to blocked. Tick again if you still want it.'
    )
  })

  it('item_changed_on_untick_names_the_status_and_says_untick_again', () => {
    expect(refusalMessage({ code: 'item_changed', message: 'raw', op: 'untick', status: 'complete' })).toBe(
      'The agent changed this item to complete. Untick again if you still want it.'
    )
  })

  it('tick_refused_because_the_agent_already_completed_it_says_so', () => {
    expect(refusalMessage({ code: 'item_changed', message: 'raw', op: 'tick', status: 'complete' })).toBe('The agent already marked this item complete.')
  })

  it('untick_refused_because_the_agent_already_reopened_it_says_so', () => {
    expect(refusalMessage({ code: 'item_changed', message: 'raw', op: 'untick', status: 'next' })).toBe('The agent already reopened this item.')
  })

  it('item_changed_without_a_status_gives_no_tick_instruction', () => {
    expect(refusalMessage({ code: 'item_changed', message: 'raw', op: 'tick' })).toBe('The agent changed this item. Check it, then try again if you still want to.')
  })

  it('other_refusals_show_their_own_message', () => {
    expect(refusalMessage({ code: 'unknown_session', message: 'gone', op: 'tick' })).toBe('gone')
  })

  it('no_time_box_and_moment_passed_say_what_to_do_in_plain_words', () => {
    expect(refusalMessage({ code: 'no_time_box', message: 'raw', op: 'time' })).toBe('Give this step a time box before it can run automatically.')
    expect(refusalMessage({ code: 'moment_passed', message: 'raw', op: 'time' })).toBe('That time has passed. Use Run with agent to start the step now.')
  })
})

describe('which button a stale time points at', () => {
  const NOW = new Date(2026, 11, 4, 9, 0, 0).getTime()

  // A past time chosen in setup has not started anything, so Run with agent is the way forward; a run that already missed is started with Run now.
  it('a_past_time_chosen_in_setup_says_run_with_agent_and_a_missed_run_says_run_now', () => {
    const setup = resolveAutoRun({ on: true, when: 'at', date: '2026-12-04', time: '08:00' }, NOW)
    const refused = refusalMessage({ code: 'moment_passed', message: 'raw', op: 'time' })
    for (const message of [setup.ok ? '' : setup.message, refused, PAST_RUN_MESSAGE]) {
      expect(message).toContain('Run with agent')
      expect(message).not.toContain('Run now')
    }

    const due = { kind: 'due', at: new Date(NOW).toISOString() } as const
    const chip = autoRunChip(makeItem({ id: 'a', timeBox: due, autoRun: { when: 'due' }, autoRunState: 'missed' }), NOW + 5_000, () => 't')
    expect(chip?.state).toBe('missed')
    expect(chip?.sentence).toContain('Run now')
    expect(chip?.sentence).not.toContain('Run with agent')
  })
})

describe('refusalTone', () => {
  it('item_changed_is_a_notice_a_cleared_run_is_plain_text_and_everything_else_an_error', () => {
    expect(refusalTone({ code: 'item_changed', message: 'm', op: 'tick' })).toBe('notice')
    expect(refusalTone({ code: 'auto_run_cleared', message: 'm', op: 'time' })).toBe('info')
    expect(refusalTone({ code: 'unknown_session', message: 'm', op: 'tick' })).toBe('error')
  })
})
