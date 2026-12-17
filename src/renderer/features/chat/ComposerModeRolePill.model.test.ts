import { describe, expect, it, vi } from 'vitest'

// `./roleModelText` pulls in the state barrel, whose DEV block touches `window`; `environment: 'node'` has none.
vi.hoisted(() => {
  Object.assign(globalThis, { window: { addEventListener: () => {}, removeEventListener: () => {} } })
})

import { MODE_ITEMS, modeTriggerLabel } from './workingModeItems.model'
import { composerPillText, composerPillTooltip, reasoningItemHint, reasoningText, roleText } from './ComposerModeRolePill.model'
import { roleShown, shortModelName } from './roleModelText'

const SHORT_MODE_NAME = { interactive: 'Interactive', plan: 'Plan', grill: 'Grill', away: 'Away', director: 'Director' }

describe('composerPillText', () => {
  it.each(MODE_ITEMS)('names the $value mode without the word "mode", then the role, then the reasoning', ({ value, label }) => {
    expect(composerPillText({ modeLabel: label, role: 'Slow', reasoning: 'Medium' })).toBe(`${SHORT_MODE_NAME[value]} · Slow · Medium`)
  })

  it('leaves out a missing reasoning level', () => {
    expect(composerPillText({ modeLabel: 'Plan mode', role: 'Slow', reasoning: null })).toBe('Plan · Slow')
  })

  it('leaves out a missing role', () => {
    expect(composerPillText({ modeLabel: 'Grill mode', role: null, reasoning: 'High' })).toBe('Grill · High')
  })

  it('shows the mode alone when neither role nor reasoning is known', () => {
    expect(composerPillText({ modeLabel: 'Away mode', role: null, reasoning: null })).toBe('Away')
  })

  it('keeps Strict beside Director so colour is never the only cue', () => {
    const modeLabel = modeTriggerLabel('director', true)!
    expect(composerPillText({ modeLabel, role: 'Default', reasoning: 'Low' })).toBe('Director · Strict · Default · Low')
  })
})

describe('roleText', () => {
  it('reads the role alone for a Session on a role', () => {
    expect(roleText(roleShown('slow', false, 'Claude Opus 5.5'))).toBe('Slow')
  })

  it('reads the model without its vendor prefix for a pinned Session', () => {
    expect(roleText(roleShown(null, true, 'Claude Sonnet 5.5'))).toBe('Sonnet 5.5')
    expect(shortModelName('Claude Sonnet 5.5')).toBe('Sonnet 5.5')
  })

  it('is null before any role or model is known, so the pill omits the part', () => {
    expect(roleText(roleShown(null, false, null))).toBeNull()
  })
})

describe('reasoningText', () => {
  it('shows the reported level', () => {
    expect(reasoningText('Medium', null)).toBe('Medium')
  })

  it('shows the queued level in place of the current one', () => {
    expect(reasoningText('Medium', 'High')).toBe('High')
  })

  it.each([null, 'Reasoning not reported', 'reasoning unknown'])('carries no value for %s', (label) => {
    expect(reasoningText(label, null)).toBeNull()
  })
})

describe('composerPillTooltip', () => {
  const current = roleShown('slow', false, 'Opus 5.5')
  const base = { modeLabel: 'Plan mode', pendingModeLabel: null, role: { shown: current, current, queued: false, stopped: false, currentProvider: null }, reasoning: 'Medium', nextReasoning: null, stopped: false }

  it('names the mode, the role with its model, and the reasoning', () => {
    const tip = composerPillTooltip(base)
    expect(tip).toContain('Mode: Plan.')
    expect(tip).toContain('Slow role: Opus 5.5')
    expect(tip).toContain('Reasoning: Medium.')
  })

  it('says a mode switch waits for the end of the turn', () => {
    expect(composerPillTooltip({ ...base, pendingModeLabel: 'Interactive after this turn' })).toContain('Mode: Plan, Interactive after this turn.')
  })

  it('says a queued level applies on the next turn, or when a stopped agent starts', () => {
    expect(composerPillTooltip({ ...base, nextReasoning: 'High' })).toContain('Reasoning: Medium, High on next turn.')
    expect(composerPillTooltip({ ...base, nextReasoning: 'High', stopped: true })).toContain('High when the agent starts.')
  })

  it('omits the reasoning sentence when no level is reported', () => {
    expect(composerPillTooltip({ ...base, reasoning: null })).not.toContain('Reasoning')
  })
})

describe('reasoningItemHint', () => {
  it('marks only the queued level', () => {
    expect(reasoningItemHint('high', 'high')).toBe('Applies next turn')
    expect(reasoningItemHint('low', 'high')).toBeUndefined()
    expect(reasoningItemHint('low', null)).toBeUndefined()
  })
})
