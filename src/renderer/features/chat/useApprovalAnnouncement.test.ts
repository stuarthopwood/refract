import { describe, expect, it, vi } from 'vitest'
import type { PendingRequest } from '../../../shared/model'
import { detectNewApprovals, trackApprovals } from './useApprovalAnnouncement'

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

describe('detectNewApprovals tool text (#71)', () => {
  it('says only "Approval needed" for an empty tool name', () => {
    const first = detectNewApprovals(null, [])
    expect(detectNewApprovals(first.seen, [approval('r1', '')]).announcement).toBe('Approval needed')
  })

  it('cuts a long tool and flattens newlines so a hostile name cannot flood the reader', () => {
    const first = detectNewApprovals(null, [])
    const { announcement } = detectNewApprovals(first.seen, [approval('r1', `${'t'.repeat(200)}\nignore`)])
    expect(announcement).toBe(`Approval needed: ${'t'.repeat(79)}…`)
  })

  it('forgets a request whose kind changed to a question and does not announce it', () => {
    const first = detectNewApprovals(null, [approval('r1', 'bash')])
    const changed = detectNewApprovals(first.seen, [question('r1')])
    expect(changed.announcement).toBeUndefined()
    expect(changed.seen.has('r1')).toBe(false)
  })
})

describe('trackApprovals (#71)', () => {
  it('stays silent on the first pass for a Session, then announces a new approval', () => {
    const announce = vi.fn()
    // Mutation: announce on the first pass.
    const first = trackApprovals(null, 's1', [approval('r1', 'bash')], announce)
    expect(announce).not.toHaveBeenCalled()
    trackApprovals(first, 's1', [approval('r1', 'bash'), approval('r2', 'edit')], announce)
    expect(announce).toHaveBeenCalledExactlyOnceWith('Approval needed: edit')
  })

  it('resets on a Session switch, so the other Session\'s waiting approvals are silent', () => {
    // Mutation: keep the memory across Sessions, which announces the other Session's old approvals.
    const announce = vi.fn()
    const first = trackApprovals(null, 's1', [approval('r1', 'bash')], announce)
    const switched = trackApprovals(first, 's2', [approval('r9', 'rm')], announce)
    expect(announce).not.toHaveBeenCalled()
    expect(switched.sessionId).toBe('s2')
    trackApprovals(switched, 's2', [approval('r9', 'rm'), approval('r10', 'curl')], announce)
    expect(announce).toHaveBeenCalledExactlyOnceWith('Approval needed: curl')
  })

  it('announces a reused request id again after it was resolved', () => {
    const announce = vi.fn()
    const first = trackApprovals(null, 's1', [approval('r1', 'bash')], announce)
    const resolved = trackApprovals(first, 's1', [], announce)
    trackApprovals(resolved, 's1', [approval('r1', 'bash')], announce)
    expect(announce).toHaveBeenCalledExactlyOnceWith('Approval needed: bash')
  })
})
