import { describe, expect, it } from 'vitest'
import type { AutoRun, AutoRunState, ChecklistItem, TimeBox } from '../../../../shared/checklist'
import { autoRunClearedMessage, autoRunProgressed, autoRunState, msToNextRunChange, runInstant } from './auto-run'
import type { AutoRunClearedReason } from '../../../../shared/ipc-checklist'
import { makeItem } from './checklist-fixtures'

// The same instant and cases as `auto_run.test.rs` in lane R, so the local clock agrees with `auto_run::state`.
const T = 1_800_000_000_000
const iso = (ms: number): string => new Date(ms).toISOString()

function step(timeBox: TimeBox | undefined, autoRun: AutoRun | undefined, extra: Partial<ChecklistItem> = {}): ChecklistItem {
  return makeItem({ id: 'i1', ...(timeBox === undefined ? {} : { timeBox }), ...(autoRun === undefined ? {} : { autoRun }), ...extra })
}
const dueBox = (at: number): TimeBox => ({ kind: 'due', at: iso(at) })
const windowBox = (start: number, end: number): TimeBox => ({ kind: 'window', start: iso(start), end: iso(end) })
const durationBox: TimeBox = { kind: 'duration', minutes: 10 }

describe('runInstant', () => {
  it('follows_when_for_each_box_kind', () => {
    expect(runInstant(step(dueBox(T), { when: 'due' }))).toBe(T)
    expect(runInstant(step(dueBox(T), { when: 'at', at: iso(T - 5_000) }))).toBe(T - 5_000)
    expect(runInstant(step(windowBox(T, T + 60_000), { when: 'windowStart' }))).toBe(T)
    expect(runInstant(step(windowBox(T, T + 60_000), { when: 'due' }))).toBe(T + 60_000)
    expect(runInstant(step(windowBox(T, T + 60_000), { when: 'at', at: iso(T + 1_000) }))).toBe(T + 1_000)
    expect(runInstant(step(dueBox(T), undefined))).toBeNull()
  })

  it('window_start_on_a_due_box_has_no_instant', () => {
    expect(runInstant(step(dueBox(T), { when: 'windowStart' }))).toBeNull()
  })

  it('duration_step_has_a_due_instant_only_once_started', () => {
    const waiting = step(durationBox, { when: 'due' })
    expect(runInstant(waiting)).toBeNull()
    const started = { ...waiting, status: 'in_progress' as const, startedAt: iso(T) }
    expect(runInstant(started)).toBe(T + 600_000)
    expect(runInstant({ ...started, autoRun: { when: 'windowStart' } })).toBeNull()
    expect(runInstant(step(durationBox, { when: 'at', at: iso(T) }))).toBe(T)
  })
})

describe('autoRunState', () => {
  const armed = step(dueBox(T), { when: 'due' })
  const cases: [string, ChecklistItem, number, AutoRunState][] = [
    ['no run', step(dueBox(T), undefined), T, 'off'],
    ['future', armed, T - 1, 'armed'],
    ['about to fire', armed, T + 119_000, 'armed'],
    ['exactly at the limit', armed, T + 120_000, 'armed'],
    ['late and still armed in the payload', armed, T + 121_000, 'missed'],
    ['ran in the payload', { ...armed, autoRunState: 'ran' }, T + 500_000, 'ran'],
    ['missed in the payload', { ...armed, autoRunState: 'missed' }, T + 5_000, 'missed'],
    ['armed in the payload and not late', { ...armed, autoRunState: 'armed' }, T + 5_000, 'armed'],
    ['instant not known yet', step(durationBox, { when: 'due' }), T + 500_000, 'armed'],
    ['at the set time', step(dueBox(T + 900_000), { when: 'at', at: iso(T) }), T + 130_000, 'missed']
  ]
  it.each(cases)('%s', (_name, item, now, want) => {
    expect(autoRunState(item, now)).toBe(want)
  })
})

describe('msToNextRunChange', () => {
  const armed = step(dueBox(T), { when: 'due' })
  it('counts_to_the_run_instant_then_to_the_missed_limit', () => {
    expect(msToNextRunChange(armed, T - 30_000)).toBe(30_000)
    expect(msToNextRunChange(armed, T + 20_000)).toBe(100_000)
    expect(msToNextRunChange(armed, T + 120_000)).toBe(0)
  })

  it('is_null_once_the_run_is_settled_or_cannot_wait', () => {
    expect(msToNextRunChange(armed, T + 121_000)).toBeNull()
    expect(msToNextRunChange({ ...armed, autoRunState: 'ran' }, T - 5_000)).toBeNull()
    expect(msToNextRunChange(step(dueBox(T), undefined), T - 5_000)).toBeNull()
    expect(msToNextRunChange({ ...armed, status: 'complete' }, T - 5_000)).toBeNull()
    expect(msToNextRunChange(step(durationBox, { when: 'due' }), T)).toBeNull()
  })
})

describe('autoRunProgressed', () => {
  const armed = step(dueBox(T), { when: 'due' })
  it('is_true_when_a_step_moves_on_and_false_for_a_late_older_snapshot', () => {
    expect(autoRunProgressed([armed], [{ ...armed, autoRunState: 'ran' }])).toBe(true)
    expect(autoRunProgressed([{ ...armed, autoRunState: 'armed' }], [{ ...armed, autoRunState: 'missed' }])).toBe(true)
    expect(autoRunProgressed([{ ...armed, autoRunState: 'ran' }], [{ ...armed, autoRunState: 'armed' }])).toBe(false)
    expect(autoRunProgressed([armed], [{ ...armed, autoRunState: 'armed' }])).toBe(false)
  })
})

describe('autoRunClearedMessage', () => {
  it('gives_each_reason_its_own_plain_sentence', () => {
    const reasons: AutoRunClearedReason[] = ['owner_human', 'not_agent_completable', 'time_box_removed', 'time_box_changed', 'complete']
    const lines = reasons.map(autoRunClearedMessage)
    expect(new Set(lines).size).toBe(reasons.length)
    expect(lines).toEqual([
      'Scheduled run turned off because you now own it',
      'Scheduled run turned off because the agent can no longer complete it',
      'Scheduled run turned off because its time box was removed',
      'Scheduled run turned off because its time box changed',
      'Scheduled run turned off because it is complete'
    ])
  })
})
