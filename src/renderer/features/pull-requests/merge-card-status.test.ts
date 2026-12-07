import { describe, expect, it } from 'vitest'
import { mergeCardStatus, type MergeCardStatusInput } from './merge-card-status'

const READY: MergeCardStatusInput = {
  state: 'open',
  mergeableState: 'mergeable',
  checkState: 'passed',
  reviewDecision: 'approved',
  behindBase: false,
  mergeDisabledReason: null
}

function statusId(overrides: Partial<MergeCardStatusInput>): string | undefined {
  return mergeCardStatus({ ...READY, ...overrides })?.id
}

describe('mergeCardStatus', () => {
  it('should read ready with its reason when every requirement is met', () => {
    const status = mergeCardStatus(READY)
    expect(status?.headline).toBe('Ready to merge')
    expect(status?.reason).toBe('All requirements are met.')
  })

  it('should treat no checks and no required review as ready', () => {
    expect(statusId({ checkState: 'none', reviewDecision: null })).toBe('ready')
  })

  it('should show no card for a merged or a closed pull request', () => {
    expect(mergeCardStatus({ ...READY, state: 'merged' })).toBeNull()
    expect(mergeCardStatus({ ...READY, state: 'closed' })).toBeNull()
  })

  it.each([
    ['draft', { state: 'draft' }],
    ['conflicting', { mergeableState: 'conflicting' }],
    ['checks-failing', { checkState: 'failed' }],
    ['changes-requested', { reviewDecision: 'changes-requested' }],
    ['review-required', { reviewDecision: 'review-required' }],
    ['behind', { behindBase: true }],
    ['blocked', { mergeDisabledReason: 'Merging is blocked by a branch protection rule.' }],
    ['checking', { mergeableState: 'unknown' }],
    ['checks-pending', { checkState: 'pending' }]
  ] as const)('should read %s for its own state', (id, overrides) => {
    expect(statusId(overrides)).toBe(id)
  })

  it('should say the merge state is still being checked while GitHub computes it', () => {
    const status = mergeCardStatus({ ...READY, mergeableState: 'unknown' })
    expect(status?.headline).toBe('Still checking')
    expect(status?.reason).toContain('still checking')
  })

  it("should show GitHub's own reason for a blocked pull request", () => {
    const status = mergeCardStatus({ ...READY, mergeDisabledReason: 'Required status checks are expected.' })
    expect(status?.reason).toBe('Required status checks are expected.')
  })

  it('should name draft over conflicting when both are true', () => {
    expect(statusId({ state: 'draft', mergeableState: 'conflicting' })).toBe('draft')
  })

  it('should name conflicting over failing checks when both are true', () => {
    expect(statusId({ mergeableState: 'conflicting', checkState: 'failed' })).toBe('conflicting')
  })

  it('should name failing checks over a review decision when both are true', () => {
    expect(statusId({ checkState: 'failed', reviewDecision: 'changes-requested' })).toBe('checks-failing')
  })

  it('should name the review decision over behind when both are true', () => {
    expect(statusId({ reviewDecision: 'review-required', behindBase: true })).toBe('review-required')
  })

  it('should name behind over a blocked reason when both are true', () => {
    expect(statusId({ behindBase: true, mergeDisabledReason: 'Blocked.' })).toBe('behind')
  })

  it('should name a blocked reason over still checking and pending checks', () => {
    expect(statusId({ mergeDisabledReason: 'Blocked.', mergeableState: 'unknown', checkState: 'pending' })).toBe('blocked')
  })

  it('should name still checking over pending checks when both are true', () => {
    expect(statusId({ mergeableState: 'unknown', checkState: 'pending' })).toBe('checking')
  })

  it('should keep behind visible while checks are only pending', () => {
    expect(statusId({ behindBase: true, checkState: 'pending' })).toBe('behind')
  })
})
