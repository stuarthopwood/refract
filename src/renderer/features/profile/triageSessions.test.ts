import { describe, expect, it } from 'vitest'
import { countIdleStoppable, countPausedIdle, isIdleStoppable, pausedSkippedLine } from './triageSessions'

const idle = { status: 'idle', archivedAt: null } as const

describe('isIdleStoppable', () => {
  it('accepts an idle, unpaused, unarchived Session', () => {
    expect(isIdleStoppable(idle)).toBe(true)
  })

  it('refuses a paused Session even though its turn finished', () => {
    expect(isIdleStoppable({ ...idle, pause: 'paused' })).toBe(false)
  })

  it('refuses a working, stopped or archived Session', () => {
    expect(isIdleStoppable({ ...idle, status: 'working' })).toBe(false)
    expect(isIdleStoppable({ ...idle, status: 'stopped' })).toBe(false)
    expect(isIdleStoppable({ ...idle, archivedAt: '2026-11-12T00:00:00Z' })).toBe(false)
  })
})

describe('countIdleStoppable', () => {
  it('is zero with no Sessions or only Sessions Triage cannot stop', () => {
    expect(countIdleStoppable([])).toBe(0)
    expect(countIdleStoppable([{ ...idle, status: 'working' }, { ...idle, archivedAt: '2026-11-12T00:00:00Z' }, { ...idle, pause: 'paused' }])).toBe(0)
  })

  it('counts exactly the Sessions isIdleStoppable accepts', () => {
    expect(countIdleStoppable([idle, idle, { ...idle, status: 'stopped' }])).toBe(2)
  })
})

describe('countPausedIdle', () => {
  it('counts only idle, unarchived, paused Sessions', () => {
    const sessions = [
      idle,
      { ...idle, pause: 'paused' as const },
      { ...idle, pause: 'paused' as const },
      { ...idle, status: 'stopped' as const, pause: 'paused' as const },
      { ...idle, archivedAt: '2026-11-12T00:00:00Z', pause: 'paused' as const }
    ]
    expect(countPausedIdle(sessions)).toBe(2)
  })

  it('is zero when nothing is paused', () => {
    expect(countPausedIdle([idle])).toBe(0)
  })

  it('splits the idle, unarchived Sessions exactly between stoppable and paused', () => {
    const sessions = [idle, { ...idle, pause: 'paused' as const }, { ...idle, status: 'working' as const }, { ...idle, archivedAt: '2026-11-12T00:00:00Z' }]
    expect(countIdleStoppable(sessions) + countPausedIdle(sessions)).toBe(2)
  })
})

describe('pausedSkippedLine', () => {
  it('says nothing when no paused Session was skipped', () => {
    expect(pausedSkippedLine(0)).toBeNull()
  })

  it('uses the singular for one Session', () => {
    expect(pausedSkippedLine(1)).toBe('Skipped 1 paused Session.')
  })

  it('uses the plural for several Sessions', () => {
    expect(pausedSkippedLine(2)).toBe('Skipped 2 paused Sessions.')
  })
})
