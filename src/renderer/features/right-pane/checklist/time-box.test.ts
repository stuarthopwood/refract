import fixtureJson from '../../../../../src-tauri/src/checklist/fixtures/time-box.json?raw'
import { describe, expect, it } from 'vitest'
import type { ChecklistItem } from '../../../../shared/checklist'
import { dueAt, isOverdue, msToNextChange, timeLabel, timeState, timeTakenSeconds, warnAt } from './time-box'

interface Case {
  name: string
  item: Partial<ChecklistItem>
  now: string
  expect: { dueAt: string | null; warnAt: string | null; state: string; label: string | null; timeTakenSeconds: number | null }
}

// The same file the Rust tests read, so the two engines cannot drift apart.
const fixture = JSON.parse(fixtureJson) as { cases: Case[] }
const cases = fixture.cases
// Only the renderer builds labels (Rust reads the other fields), so a fixture label of an hour or more is rewritten here rather than in the shared file.
const RENDERER_LABEL: Record<string, string> = { '420 min left': '7h left' }

const toItem = (partial: Partial<ChecklistItem>): ChecklistItem => ({ id: 'i1', text: 'step', ...partial }) as ChecklistItem
const ms = (iso: string | null): number | null => (iso === null ? null : Date.parse(iso))

describe('time box golden fixture', () => {
  it.each(cases)('$name', ({ item, now, expect: want }) => {
    const full = toItem(item)
    const at = Date.parse(now)
    expect(dueAt(full)).toBe(ms(want.dueAt))
    expect(warnAt(full)).toBe(ms(want.warnAt))
    expect(timeState(full, at)).toBe(want.state)
    expect(timeLabel(full, at)).toBe(want.label === null ? null : (RENDERER_LABEL[want.label] ?? want.label))
    expect(timeTakenSeconds(full)).toBe(want.timeTakenSeconds)
  })
})

describe('overdue and change timing', () => {
  const running = toItem({ status: 'in_progress', timeBox: { kind: 'duration', minutes: 15 }, startedAt: '2026-12-04T10:00:00Z' })
  const start = Date.parse('2026-12-04T10:00:00Z')

  it('overdue_counts_only_unfinished_steps_past_due', () => {
    expect(isOverdue(running, start + 16 * 60_000)).toBe(true)
    expect(isOverdue(running, start + 14 * 60_000)).toBe(false)
    expect(isOverdue({ ...running, status: 'complete' }, start + 16 * 60_000)).toBe(false)
  })

  it('next_change_is_the_nearest_boundary_ahead', () => {
    expect(msToNextChange(running, start)).toBe(10 * 60_000)
    expect(msToNextChange(running, start + 11 * 60_000)).toBe(4 * 60_000)
    expect(msToNextChange(running, start + 16 * 60_000)).toBeNull()
    expect(msToNextChange(toItem({ status: 'next' }), start)).toBeNull()
  })
})

describe('timeLabel durations', () => {
  const startedAt = '2026-12-04T10:00:00Z'
  const start = Date.parse(startedAt)
  const minute = (n: number): number => start + n * 60_000
  const running = (minutes: number) => toItem({ status: 'in_progress', timeBox: { kind: 'duration', minutes }, startedAt })
  const windowItem = toItem({ status: 'next', timeBox: { kind: 'window', start: new Date(minute(0)).toISOString(), end: new Date(minute(2880)).toISOString() } })

  it('overdue_by_3381_minutes_reads_2d_8h', () => {
    // Mutation: print raw minutes again, or drop the two-unit rule.
    expect(timeLabel(running(15), minute(15 + 3381))).toBe('Overdue 2d 8h')
    expect(timeLabel(running(15), minute(15 + 59))).toBe('Overdue 59 min')
    expect(timeLabel(running(15), minute(15 + 60))).toBe('Overdue 1h')
  })

  it('time_left_uses_the_same_format', () => {
    expect(timeLabel(running(120), minute(25))).toBe('1h 35m left')
    expect(timeLabel(running(2880), minute(0))).toBe('2d left')
    expect(timeLabel(running(60), minute(1))).toBe('59 min left')
  })

  it('a_window_starts_in_and_ends_in_with_the_same_format', () => {
    expect(timeLabel(windowItem, minute(-60))).toBe('Starts in 1h')
    expect(timeLabel(windowItem, minute(0))).toBe('Ends in 2d')
    expect(timeLabel(windowItem, minute(2880 - 95))).toBe('Ends in 1h 35m')
  })

  it('a_not_started_duration_step_reads_its_length_in_the_same_format', () => {
    expect(timeLabel(toItem({ status: 'next', timeBox: { kind: 'duration', minutes: 95 } }), start)).toBe('1h 35m')
    expect(timeLabel(toItem({ status: 'next', timeBox: { kind: 'duration', minutes: 45 } }), start)).toBe('45 min')
  })
})
