import { describe, expect, it } from 'vitest'
import { ITEM_STATUSES, type AutoRun, type AutoRunState, type TimeBox } from '../../../../shared/checklist'
import { STATUS_GLYPH } from '../../chat/statusGlyph'
import { makeItem } from './checklist-fixtures'
import { autoRunChip, CHECKLIST_STATUS_GLYPH } from './checklist-status'

describe('CHECKLIST_STATUS_GLYPH', () => {
  it('has_entry_for_every_item_status', () => {
    expect(Object.keys(CHECKLIST_STATUS_GLYPH).sort()).toEqual([...ITEM_STATUSES].sort())
  })

  it('visible_word_only_for_next_in_progress_blocked', () => {
    const visible = ITEM_STATUSES.filter((status) => CHECKLIST_STATUS_GLYPH[status].showWord)
    expect(visible).toEqual(['next', 'in_progress', 'blocked'])
  })

  it('complete_reuses_the_success_done_icon_in_the_muted_colour', () => {
    expect(CHECKLIST_STATUS_GLYPH.complete.Icon).toBe(STATUS_GLYPH['success-done'].Icon)
    expect(CHECKLIST_STATUS_GLYPH.complete.className).toBe('text-muted-foreground')
  })

  it('in_progress_and_complete_differ_by_icon', () => {
    // They can share a colour on some presets, so the shape is what tells them apart.
    expect(CHECKLIST_STATUS_GLYPH.in_progress.Icon).not.toBe(CHECKLIST_STATUS_GLYPH.complete.Icon)
  })
})

describe('autoRunChip', () => {
  const T = 1_800_000_000_000
  const hhmm = (at: number): string => `t${at - T}`
  const dueBox: TimeBox = { kind: 'due', at: new Date(T).toISOString() }
  const item = (autoRun: AutoRun | undefined, autoRunState?: AutoRunState, timeBox: TimeBox = dueBox) =>
    makeItem({ id: 'i1', timeBox, ...(autoRun === undefined ? {} : { autoRun }), ...(autoRunState === undefined ? {} : { autoRunState }) })

  it('armed_says_runs_at_the_moment_and_the_row_name_says_runs_automatically', () => {
    expect(autoRunChip(item({ when: 'due' }, 'armed'), T - 60_000, hhmm)).toEqual({ state: 'armed', text: 'Runs at t0', sentence: 'runs automatically at t0' })
  })

  it('a_set_time_shows_that_time', () => {
    const chip = autoRunChip(item({ when: 'at', at: new Date(T + 900_000).toISOString() }, 'armed'), T, hhmm)
    expect(chip).toMatchObject({ text: 'Runs at t900000', sentence: 'runs automatically at t900000' })
  })

  it('missed_says_missed_and_offers_run_now', () => {
    expect(autoRunChip(item({ when: 'due' }, 'missed'), T + 5_000, hhmm)).toEqual({ state: 'missed', text: 'Missed', sentence: 'missed, Run now available' })
  })

  it('an_armed_run_more_than_two_minutes_late_turns_missed_locally', () => {
    expect(autoRunChip(item({ when: 'due' }, 'armed'), T + 121_000, hhmm)?.state).toBe('missed')
  })

  it('ran_says_ran_and_when', () => {
    expect(autoRunChip(item({ when: 'due' }, 'ran'), T + 500_000, hhmm)).toEqual({ state: 'ran', text: 'Ran t0', sentence: 'ran automatically at t0' })
  })

  it('no_run_gives_no_chip', () => {
    expect(autoRunChip(item(undefined), T, hhmm)).toBeNull()
  })

  it('a_run_whose_moment_is_not_known_still_says_it_is_armed', () => {
    expect(autoRunChip(item({ when: 'due' }, 'armed', { kind: 'duration', minutes: 10 }), T, hhmm)).toEqual({ state: 'armed', text: 'Runs automatically', sentence: 'runs automatically' })
  })
})
