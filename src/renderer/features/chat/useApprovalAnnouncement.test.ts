import { describe, expect, it } from 'vitest'
import type { PendingRequest } from '../../../shared/model'
import { detectNewApprovals } from './useApprovalAnnouncement'

const approval = (requestId: string, tool: string): PendingRequest => ({ kind: 'approval', requestId, tool, target: 't', details: [] })
const question = (requestId: string): PendingRequest => ({ kind: 'question', requestId, title: 'Q', options: [], inputKind: 'text' })

describe('detectNewApprovals', () => {
  it('announces an approval that appears after the first pass, naming its tool', () => {
    // Mutation: drop the tool name, or announce on the first pass too.
    const first = detectNewApprovals(null, [])
    const second = detectNewApprovals(first.seen, [approval('r1', 'bash')])
    expect(first.announcement).toBeUndefined()
    expect(second.announcement).toBe('Approval needed: bash')
  })

  it('stays silent for an approval already pending when the Session is first seen', () => {
    // Mutation: treat the first pass like a later one.
    expect(detectNewApprovals(null, [approval('r1', 'bash')]).announcement).toBeUndefined()
  })

  it('announces each approval once while it stays pending', () => {
    // Mutation: compare against the previous list's length instead of its ids.
    const first = detectNewApprovals(new Set(), [approval('r1', 'bash')])
    const again = detectNewApprovals(first.seen, [approval('r1', 'bash')])
    expect(first.announcement).toBe('Approval needed: bash')
    expect(again.announcement).toBeUndefined()
  })

  it('ignores questions, asks and forms', () => {
    expect(detectNewApprovals(new Set(), [question('q1')]).announcement).toBeUndefined()
  })

  it('announces every approval that arrived together', () => {
    const result = detectNewApprovals(new Set(), [approval('r1', 'bash'), approval('r2', 'edit')])
    expect(result.announcement).toBe('Approval needed: bash. Approval needed: edit')
  })

  it('forgets a resolved approval so a later request with the same id announces again', () => {
    // Mutation: keep every id ever seen.
    const first = detectNewApprovals(new Set(), [approval('r1', 'bash')])
    const resolved = detectNewApprovals(first.seen, [])
    const reused = detectNewApprovals(resolved.seen, [approval('r1', 'bash')])
    expect(reused.announcement).toBe('Approval needed: bash')
  })
})
