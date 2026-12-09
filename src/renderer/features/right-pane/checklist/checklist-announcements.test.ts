import { describe, expect, it } from 'vitest'
import { makeChecklist, makeItem } from './checklist-fixtures'
import { describeAgentChange, followAutoRunStates, openedAnnouncement, REPLACED_ANNOUNCEMENT } from './checklist-announcements'

describe('openedAnnouncement', () => {
  it('names_title_and_count_with_plural', () => {
    const checklist = makeChecklist({ title: 'Plan', items: [makeItem({ id: 'a' }), makeItem({ id: 'b' })] })
    expect(openedAnnouncement(checklist)).toBe('Checklist opened: Plan, 2 items')
  })

  it('uses_singular_for_one_item', () => {
    expect(openedAnnouncement(makeChecklist({ title: 'Plan' }))).toBe('Checklist opened: Plan, 1 item')
  })

  it('replaced_line_is_stable', () => {
    expect(REPLACED_ANNOUNCEMENT).toBe('Checklist replaced')
  })
})

describe('describeAgentChange', () => {
  const base = makeChecklist({ items: [makeItem({ id: 'a', text: 'Write' }), makeItem({ id: 'b', text: 'Ship' })] })

  it('returns_null_when_nothing_user_visible_changed', () => {
    expect(describeAgentChange(base, makeChecklist({ rev: 2, items: base.items }))).toBeNull()
  })

  it('reports_a_status_change_with_the_status_word', () => {
    const next = makeChecklist({ rev: 2, items: [makeItem({ id: 'a', text: 'Write', status: 'complete' }), makeItem({ id: 'b', text: 'Ship' })] })
    expect(describeAgentChange(base, next)).toBe('Write is now complete')
  })

  it('reports_added_and_removed_items', () => {
    const next = makeChecklist({ rev: 2, items: [makeItem({ id: 'a', text: 'Write' }), makeItem({ id: 'c', text: 'Test' })] })
    expect(describeAgentChange(base, next)).toBe('Item added: Test. Item removed: Ship')
  })

  it('summarises_more_than_three_changes', () => {
    const next = makeChecklist({
      rev: 2,
      items: ['w', 'x', 'y', 'z'].map((id) => makeItem({ id, text: id }))
    })
    expect(describeAgentChange(base, next)).toBe('6 items changed')
  })
})

describe('followAutoRunStates', () => {
  const T = 1_800_000_000_000
  const format = (at: number): string => `t${at - T}`
  const due = { kind: 'due', at: new Date(T).toISOString() } as const
  const armed = makeItem({ id: 'a', text: 'Deploy', timeBox: due, autoRun: { when: 'due' }, autoRunState: 'armed' })

  it('speaks_nothing_the_first_time_a_checklist_is_seen', () => {
    const done = { ...armed, autoRunState: 'ran' as const }
    expect(followAutoRunStates(null, [done], T + 1_000, format).message).toBeNull()
  })

  it('says_which_step_ran_when_it_turns_ran', () => {
    const { states } = followAutoRunStates(null, [armed], T - 1_000, format)
    const next = followAutoRunStates(states, [{ ...armed, autoRunState: 'ran' }], T + 1_000, format)
    expect(next.message).toBe('Deploy: ran automatically at t0')
  })

  it('says_which_step_missed_when_the_clock_passes_the_late_limit', () => {
    const { states } = followAutoRunStates(null, [armed], T + 100_000, format)
    expect(followAutoRunStates(states, [armed], T + 121_000, format).message).toBe('Deploy: missed, Run now available')
  })

  it('is_silent_while_armed_and_when_nothing_changes', () => {
    const { states } = followAutoRunStates(null, [armed], T - 60_000, format)
    expect(followAutoRunStates(states, [armed], T - 30_000, format).message).toBeNull()
    const missed = { ...armed, autoRunState: 'missed' as const }
    const after = followAutoRunStates(null, [missed], T + 200_000, format).states
    expect(followAutoRunStates(after, [missed], T + 260_000, format).message).toBeNull()
  })

  it('does_not_announce_a_step_first_seen_already_ran', () => {
    const { states } = followAutoRunStates(null, [], T, format)
    expect(followAutoRunStates(states, [{ ...armed, autoRunState: 'ran' }], T + 5_000, format).message).toBeNull()
  })
})
