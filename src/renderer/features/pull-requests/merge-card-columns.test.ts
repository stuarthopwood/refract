import { describe, expect, it } from 'vitest'
import type { PullRequestActor, PullRequestCheck, ReviewerVerdict, TimelineEntry } from '../../../shared/github'
import { approvalsColumn, checksColumn, commentsColumn } from './merge-card-columns'

const ACTOR: PullRequestActor = { login: 'octo', name: null, kind: 'user', avatarUrl: null }

function check(outcome: PullRequestCheck['outcome']): PullRequestCheck {
  return { name: outcome, outcome, startedAt: null, completedAt: null, detailsUrl: null }
}

function thread(id: string, resolved: boolean): TimelineEntry {
  return { kind: 'review-thread', thread: { id, path: 'a.ts', line: 1, diffSide: 'right', resolved, comments: [] } }
}

function verdict(kind: ReviewerVerdict['verdict']): ReviewerVerdict {
  return { reviewer: ACTOR, verdict: kind }
}

describe('checksColumn', () => {
  it('should show None and not expand when there are no checks', () => {
    const summary = checksColumn({ checks: [], checkState: 'none' })
    expect(summary).toMatchObject({ state: 'None', count: '', expandable: false })
  })

  it('should count the passing checks out of the total next to the roll-up state', () => {
    const summary = checksColumn({ checks: [check('successful'), check('failing'), check('pending'), check('successful')], checkState: 'failed' })
    expect(summary).toMatchObject({ state: 'Failing', count: '2 of 4 passing', expandable: true })
  })

  it('should count neutral and skipped checks as passing', () => {
    const summary = checksColumn({ checks: [check('neutral'), check('skipped'), check('successful')], checkState: 'passed' })
    expect(summary.count).toBe('3 of 3 passing')
  })

  it('should not count action-required checks as passing', () => {
    expect(checksColumn({ checks: [check('action-required')], checkState: 'failed' }).count).toBe('0 of 1 passing')
  })
})

describe('commentsColumn', () => {
  it('should show None and not expand when there are no review threads', () => {
    const summary = commentsColumn({ timeline: [] })
    expect(summary).toMatchObject({ state: 'None', count: '', expandable: false })
  })

  it('should count unresolved threads out of all threads', () => {
    const summary = commentsColumn({ timeline: [thread('1', true), thread('2', false), thread('3', false)] })
    expect(summary).toMatchObject({ state: 'Unresolved', count: '2 of 3 unresolved', expandable: true })
  })

  it('should read Resolved when every thread is resolved', () => {
    const summary = commentsColumn({ timeline: [thread('1', true), thread('2', true)] })
    expect(summary).toMatchObject({ state: 'Resolved', count: '0 of 2 unresolved', expandable: true })
  })

  it('should ignore timeline entries that are not review threads', () => {
    const comment: TimelineEntry = { kind: 'comment', id: 'c', author: ACTOR, body: '', createdAt: '', edited: false }
    expect(commentsColumn({ timeline: [comment] }).expandable).toBe(false)
  })
})

describe('approvalsColumn', () => {
  it('should show None and not expand with no reviewers and no review decision', () => {
    const summary = approvalsColumn({ reviewDecision: null, reviewerVerdicts: [] })
    expect(summary).toMatchObject({ state: 'None', count: '', expandable: false })
  })

  it('should show the review decision and the approvals out of the reviewers', () => {
    const summary = approvalsColumn({ reviewDecision: 'approved', reviewerVerdicts: [verdict('approved'), verdict('pending')] })
    expect(summary).toMatchObject({ state: 'Approved', count: '1 of 2 approved', expandable: true })
  })

  it.each([
    ['changes-requested', 'Changes requested'],
    ['review-required', 'Review required']
  ] as const)('should name the %s decision', (decision, state) => {
    expect(approvalsColumn({ reviewDecision: decision, reviewerVerdicts: [verdict('commented')] }).state).toBe(state)
  })

  it('should keep a required review visible when nobody has been asked yet', () => {
    const summary = approvalsColumn({ reviewDecision: 'review-required', reviewerVerdicts: [] })
    expect(summary).toMatchObject({ state: 'Review required', count: '', expandable: false })
  })
})
