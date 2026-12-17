import { describe, expect, it, vi } from 'vitest'
import { WORKING_MODES, type WorkingMode } from '../../../shared/workingMode'
import { approvalChanged, composerControlVisibility, findComposerFocusTarget, goalArmingBlockedReason, pillVisibilityAnnouncement } from './composerControls.model'
import type { GoalPrewalkChoice } from './GoalPrewalkMenu.model'
import { goalPrewalkItems } from './GoalPrewalkMenu.model'

// The goal model imports the state barrel, which needs a window; the visibility rules never touch it.
vi.mock('@/state', () => ({ notify: vi.fn() }))

const HANDS_ON: WorkingMode[] = ['interactive', 'plan', 'grill']
const UNATTENDED: WorkingMode[] = ['director', 'away']
const CHOICES: GoalPrewalkChoice[] = ['none', 'goal', 'prewalk']

describe('composerControlVisibility', () => {
  it.each(HANDS_ON)('%s: Approval pill only when changed, sections always', (workingMode) => {
    expect(composerControlVisibility({ workingMode, approvalChanged: false, goalChoice: 'none' })).toEqual({ approvalPill: false, goalPill: false, approvalSection: true, goalSection: true })
    expect(composerControlVisibility({ workingMode, approvalChanged: true, goalChoice: 'none' })).toMatchObject({ approvalPill: true, approvalSection: true })
  })

  it.each(UNATTENDED)('%s: no Approval pill or section, however changed', (workingMode) => {
    for (const changed of [false, true]) {
      expect(composerControlVisibility({ workingMode, approvalChanged: changed, goalChoice: 'none' })).toMatchObject({ approvalPill: false, approvalSection: false, goalSection: false })
    }
  })

  it.each(WORKING_MODES.flatMap((mode) => CHOICES.map((choice) => [mode, choice] as const)))('%s with Goal/Prewalk %s', (workingMode, goalChoice) => {
    expect(composerControlVisibility({ workingMode, approvalChanged: false, goalChoice }).goalPill).toBe(goalChoice !== 'none')
  })
})

describe('approvalChanged', () => {
  it.each([
    ['ask', null, false],
    ['ask', 'ask', false],
    ['auto', null, true],
    ['ask', 'auto', true],
    ['auto', 'ask', true]
  ] as const)('launched %s pending %s -> %s', (launched, pending, expected) => {
    expect(approvalChanged(launched, pending)).toBe(expected)
  })
})

describe('arming Goal and Prewalk outside the hands-on modes', () => {
  it.each([
    ['director', 'Not available in Director mode'],
    ['away', 'Not available in Away mode']
  ] as const)('%s names the mode in the reason', (mode, reason) => {
    expect(goalArmingBlockedReason(mode)).toBe(reason)
  })

  it.each(HANDS_ON)('%s has no reason', (mode) => {
    expect(goalArmingBlockedReason(mode)).toBeUndefined()
  })

  it('disables Goal and Prewalk with the reason but leaves None enabled', () => {
    const items = goalPrewalkItems({ goal: null, prewalk: 'armed', plan: false, stopped: false, armingBlockedReason: goalArmingBlockedReason('director') })
    const byValue = new Map(items.map((item) => [item.value, item]))
    expect(byValue.get('goal')).toMatchObject({ disabled: true, disabledReason: 'Not available in Director mode' })
    expect(byValue.get('prewalk')).toMatchObject({ disabled: true })
    expect(byValue.get('none')?.disabled).toBeFalsy()
  })
})

describe('pillVisibilityAnnouncement', () => {
  const text = { approval: 'Auto', goal: 'Prewalk armed', goalEnded: false }
  const none = { approval: false, goal: false }

  it('is empty when nothing changed', () => {
    expect(pillVisibilityAnnouncement(none, none, text)).toBe('')
  })

  it('names a pill that appears and one that hides', () => {
    expect(pillVisibilityAnnouncement(none, { approval: true, goal: false }, text)).toBe('Approval mode pill shown: Auto')
    expect(pillVisibilityAnnouncement({ approval: true, goal: false }, none, text)).toBe('Approval mode pill hidden')
  })

  it('says Goal ended when the goal pill goes with a goal', () => {
    expect(pillVisibilityAnnouncement({ approval: false, goal: true }, none, { ...text, goalEnded: true })).toBe('Goal ended')
    expect(pillVisibilityAnnouncement({ approval: false, goal: true }, none, text)).toBe('Goal and prewalk pill hidden')
  })
})

describe('findComposerFocusTarget', () => {
  it('prefers the merged mode pill and falls back to the composer input', () => {
    const pill = {} as HTMLElement
    const input = {} as HTMLElement
    const root = (found: Record<string, HTMLElement>) => ({ querySelector: (selector: string) => found[selector] ?? null }) as never
    expect(findComposerFocusTarget(root({ '[data-composer-mode-trigger]': pill, '[data-composer-input]': input }))).toBe(pill)
    expect(findComposerFocusTarget(root({ '[data-composer-input]': input }))).toBe(input)
    expect(findComposerFocusTarget(root({}))).toBeNull()
  })
})
