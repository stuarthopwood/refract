import { describe, expect, it } from 'vitest'
import { appliesToNewSessionsOnly, describePrewalkAuto, MAX_USD, parseUsd, PREWALK_AUTO_KEY, PREWALK_AUTO_VALUES, TOKEN_GUARD_KEYS, toPrewalkAuto } from './tokenGuard'

// The keys OMP reloads into a running Session (#1765, #1935 probes); every other key waits for a new one.
const LIVE_KEYS = [
  'compaction.thresholdPercent',
  'compaction.modelThresholds',
  'compaction.methodOrder',
  'tools.commands',
  'snapcompact.toolResults',
  'snapcompact.systemPrompt',
  'task.softRequestBudget',
  'task.maxConcurrency',
  'advisor.reviewMode',
  'grep.contextBefore',
  'grep.contextAfter',
  'read.defaultLimit',
  'read.summarize.enabled',
  'tools.artifactSpillThreshold',
  'prewalk.enabled',
  'autolearn.autoContinue',
  'session.maxCost',
  'session.warnCost'
]

describe('appliesToNewSessionsOnly', () => {
  it('is false for exactly the live keys', () => {
    const live = TOKEN_GUARD_KEYS.filter((info) => !appliesToNewSessionsOnly(info.key)).map((info) => info.key)
    expect(live.sort()).toEqual([...LIVE_KEYS].sort())
  })

  it('is true for every other key in the table', () => {
    for (const info of TOKEN_GUARD_KEYS) {
      if (!LIVE_KEYS.includes(info.key)) expect(appliesToNewSessionsOnly(info.key), info.key).toBe(true)
    }
  })

  it('is true for a key the table does not know', () => {
    expect(appliesToNewSessionsOnly('no.such.key')).toBe(true)
  })
})

describe('the rare-tools row', () => {
  // Refract's own name for it: omp 19 calls it tools.commands and omp 18.x tools.xdev, which the backend picks by version.
  it('is keyed tools.commands, keeps its label, and no row still names tools.xdev', () => {
    const row = TOKEN_GUARD_KEYS.find((info) => info.key === 'tools.commands')
    expect(row?.label).toBe('Load rare tools on demand')
    expect(row?.kind).toBe('toggle')
    expect(TOKEN_GUARD_KEYS.some((info) => info.key === 'tools.xdev')).toBe(false)
    expect(TOKEN_GUARD_KEYS.some((info) => info.key === 'plan.defaultOnStartup')).toBe(false)
  })

  it('has no row for the omp todo: Refract holds it off and the retired eager choice is gone', () => {
    expect(TOKEN_GUARD_KEYS.some((info) => info.key.startsWith('todo.'))).toBe(false)
  })
})

describe('parseUsd', () => {
  it('reads an empty draft as unset, so clearing the field removes the limit', () => {
    expect(parseUsd('')).toBeNull()
    expect(parseUsd('  ')).toBeNull()
  })

  it.each([
    ['5', 5],
    ['12.5', 12.5],
    ['0.01', 0.01],
    [' 7.25 ', 7.25],
    [String(MAX_USD), MAX_USD]
  ])('reads %s as %s', (draft, amount) => {
    expect(parseUsd(draft)).toBe(amount)
  })

  it.each(['0', '0.00', '-3', '1e3', '1.234', 'abc', '1,000', String(MAX_USD + 1)])('refuses %s, which the backend would reject or round', (draft) => {
    expect(parseUsd(draft)).toBeUndefined()
  })
})

describe('prewalk.auto', () => {
  it('is not an Advanced row, and waits for a new Session', () => {
    expect(TOKEN_GUARD_KEYS.some((info) => info.key === PREWALK_AUTO_KEY)).toBe(false)
    expect(appliesToNewSessionsOnly(PREWALK_AUTO_KEY)).toBe(true)
  })

  it('reads every stored choice as itself and an unset or unknown value as On', () => {
    for (const value of PREWALK_AUTO_VALUES) expect(toPrewalkAuto(value)).toBe(value)
    expect(toPrewalkAuto(undefined)).toBe('on')
    expect(toPrewalkAuto('maybe')).toBe('on')
    expect(toPrewalkAuto(true)).toBe('on')
  })

  it('names a stored escalate, which the row never offers', () => {
    expect(describePrewalkAuto('escalate')).toBe('Escalate')
    expect(describePrewalkAuto('suggest')).toBe('Suggest')
  })
})
