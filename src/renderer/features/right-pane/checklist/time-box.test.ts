import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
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
const cases = (
  JSON.parse(
    readFileSync(fileURLToPath(new URL('../../../../../src-tauri/src/checklist/fixtures/time-box.json', import.meta.url)), 'utf8')
  ) as { cases: Case[] }
).cases

const toItem = (partial: Partial<ChecklistItem>): ChecklistItem => ({ id: 'i1', text: 'step', ...partial }) as ChecklistItem
const ms = (iso: string | null): number | null => (iso === null ? null : Date.parse(iso))

describe('time box golden fixture', () => {
  it.each(cases)('$name', ({ item, now, expect: want }) => {
    const full = toItem(item)
    const at = Date.parse(now)
    expect(dueAt(full)).toBe(ms(want.dueAt))
    expect(warnAt(full)).toBe(ms(want.warnAt))
    expect(timeState(full, at)).toBe(want.state)
    expect(timeLabel(full, at)).toBe(want.label)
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
