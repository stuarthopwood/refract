import { describe, expect, it } from 'vitest'
import { CHECKLIST_CAPS } from '../../../../shared/checklist'
import { makeItem } from './checklist-fixtures'
import { draftFromItem, localInstant, resolveTimeBox, showsBell, toggledAlarm, type TimeBoxDraft } from './time-box-input'

const at = (y: number, mo: number, d: number, h: number, mi: number): number => new Date(y, mo - 1, d, h, mi).getTime()
const NOW = at(2026, 12, 4, 12, 0)
const blank: TimeBoxDraft = { kind: 'none', minutes: '', dueDate: '', dueTime: '', startDate: '', startTime: '', endDate: '', endTime: '', bell: true, warn: '5' }

describe('localInstant', () => {
  it('a_bare_clock_time_later_today_is_today', () => {
    expect(localInstant('', '14:30', NOW)).toBe(at(2026, 12, 4, 14, 30))
  })

  it('a_bare_clock_time_already_past_is_tomorrow', () => {
    expect(localInstant('', '09:15', NOW)).toBe(at(2026, 12, 5, 9, 15))
    expect(localInstant('', '12:00', NOW)).toBe(at(2026, 12, 5, 12, 0))
  })

  it('a_date_pins_the_moment_even_in_the_past', () => {
    expect(localInstant('2026-12-01', '08:00', NOW)).toBe(at(2026, 12, 1, 8, 0))
  })

  it('a_date_that_does_not_exist_or_a_bad_clock_is_null', () => {
    expect(localInstant('2026-02-30', '08:00', NOW)).toBeNull()
    expect(localInstant('', '', NOW)).toBeNull()
    expect(localInstant('04/12/2026', '08:00', NOW)).toBeNull()
  })
})

describe('resolveTimeBox', () => {
  it('none_clears_the_box_and_sends_no_bell', () => {
    expect(resolveTimeBox(blank, NOW)).toEqual({ ok: true, change: { timeBox: { kind: 'none' } } })
  })

  it('a_duration_keeps_whole_minutes_and_the_explicit_bell', () => {
    expect(resolveTimeBox({ ...blank, kind: 'duration', minutes: '25', bell: false, warn: '10' }, NOW)).toEqual({
      ok: true,
      change: { timeBox: { kind: 'duration', minutes: 25 }, alarm: { on: false, warnMinutes: 10 } }
    })
  })

  it.each(['', '0', '1.5', '-3', 'abc', String(CHECKLIST_CAPS.maxDurationMinutes + 1)])('duration_%j_is_refused_with_nothing_to_send', (minutes) => {
    const result = resolveTimeBox({ ...blank, kind: 'duration', minutes }, NOW)
    expect(result.ok).toBe(false)
  })

  it('a_due_time_resolves_to_a_utc_instant_without_milliseconds', () => {
    const result = resolveTimeBox({ ...blank, kind: 'due', dueTime: '14:30' }, NOW)
    expect(result).toEqual({ ok: true, change: { timeBox: { kind: 'due', at: new Date(at(2026, 12, 4, 14, 30)).toISOString().replace('.000Z', 'Z') }, alarm: { on: true, warnMinutes: 5 } } })
  })

  it('a_due_with_no_time_is_refused', () => {
    expect(resolveTimeBox({ ...blank, kind: 'due', dueDate: '2026-12-05' }, NOW).ok).toBe(false)
  })

  it('a_window_end_with_no_date_follows_the_start', () => {
    const result = resolveTimeBox({ ...blank, kind: 'window', startTime: '23:00', endTime: '01:00' }, NOW)
    expect(result.ok && result.change.timeBox).toEqual({
      kind: 'window',
      start: new Date(at(2026, 12, 4, 23, 0)).toISOString().replace('.000Z', 'Z'),
      end: new Date(at(2026, 12, 5, 1, 0)).toISOString().replace('.000Z', 'Z')
    })
  })

  it('a_window_that_ends_before_it_starts_is_refused', () => {
    const result = resolveTimeBox({ ...blank, kind: 'window', startDate: '2026-12-06', startTime: '10:00', endDate: '2026-12-06', endTime: '09:00' }, NOW)
    expect(result).toEqual({ ok: false, message: 'The window must end after it starts.' })
  })

  it('warn_me_outside_zero_to_the_cap_is_refused_and_zero_is_allowed', () => {
    expect(resolveTimeBox({ ...blank, kind: 'duration', minutes: '5', warn: String(CHECKLIST_CAPS.maxWarnMinutes + 1) }, NOW).ok).toBe(false)
    expect(resolveTimeBox({ ...blank, kind: 'duration', minutes: '5', warn: '0' }, NOW).ok).toBe(true)
  })
})

describe('draftFromItem', () => {
  it('an_untimed_agent_step_starts_with_the_bell_off_and_a_developer_step_with_it_on', () => {
    expect(draftFromItem(makeItem({ id: 'a', createdBy: 'agent' })).bell).toBe(false)
    expect(draftFromItem(makeItem({ id: 'b', createdBy: 'developer' })).bell).toBe(true)
  })

  it('a_stored_bell_wins_over_who_created_the_step', () => {
    const draft = draftFromItem(makeItem({ id: 'a', createdBy: 'developer', alarm: { on: false, warnMinutes: 0 } }))
    expect(draft).toMatchObject({ bell: false, warn: '0' })
  })

  it('a_stored_window_round_trips_through_the_form', () => {
    const start = new Date(at(2026, 12, 4, 9, 0)).toISOString()
    const end = new Date(at(2026, 12, 4, 10, 30)).toISOString()
    const draft = draftFromItem(makeItem({ id: 'a', timeBox: { kind: 'window', start, end } }))
    expect(draft).toMatchObject({ kind: 'window', startDate: '2026-12-04', startTime: '09:00', endDate: '2026-12-04', endTime: '10:30' })
    const result = resolveTimeBox(draft, NOW)
    expect(result.ok && result.change.timeBox).toEqual({ kind: 'window', start: start.replace('.000Z', 'Z'), end: end.replace('.000Z', 'Z') })
  })
})

describe('toggledAlarm', () => {
  it('turns_a_stored_bell_off_and_keeps_its_warning_time', () => {
    expect(toggledAlarm(makeItem({ id: 'a', alarm: { on: true, warnMinutes: 12 } }))).toEqual({ on: false, warnMinutes: 12 })
  })

  it('turns_a_stored_bell_on_and_keeps_a_zero_warning', () => {
    expect(toggledAlarm(makeItem({ id: 'a', alarm: { on: false, warnMinutes: 0 } }))).toEqual({ on: true, warnMinutes: 0 })
  })

  it('a_bell_never_stored_flips_from_what_the_row_showed_with_the_default_warning', () => {
    expect(toggledAlarm(makeItem({ id: 'a', createdBy: 'developer' }))).toEqual({ on: false, warnMinutes: CHECKLIST_CAPS.defaultWarnMinutes })
    expect(toggledAlarm(makeItem({ id: 'b', createdBy: 'agent' }))).toEqual({ on: true, warnMinutes: CHECKLIST_CAPS.defaultWarnMinutes })
  })
})

describe('showsBell', () => {
  const timeBox = { kind: 'duration', minutes: 15 } as const

  it.each(['upcoming', 'next', 'in_progress', 'blocked'] as const)('a_timed_%s_step_shows_the_bell', (status) => {
    expect(showsBell(makeItem({ id: 'a', status, timeBox }))).toBe(true)
  })

  it('an_untimed_step_has_no_bell_whatever_its_stored_alarm_says', () => {
    expect(showsBell(makeItem({ id: 'a', alarm: { on: true, warnMinutes: 5 } }))).toBe(false)
  })

  it('a_complete_timed_step_has_no_bell_because_completing_cancels_its_alarm', () => {
    expect(showsBell(makeItem({ id: 'a', status: 'complete', timeBox }))).toBe(false)
  })
})
