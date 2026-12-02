import { CircleCheckIcon } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import type { Result } from '../../../shared/ipc'
import type { MergeCardStatus } from './merge-card-status'
import { runUpdateBranch, statusAnnouncement, submitUpdateBranch, updateBranchOutcome } from './merge-card-update'

function failure(code: 'stale' | 'not-mergeable' | 'invalid-argument', message: string): Result<void> {
  return { ok: false, error: { code, message } }
}

const READY: MergeCardStatus = { id: 'ready', headline: 'Ready to merge', reason: 'All checks passed.', icon: CircleCheckIcon, colorClass: 'text-severity-success' }

describe('updateBranchOutcome', () => {
  it('should refetch the detail and show a notice when the update succeeded', () => {
    expect(updateBranchOutcome({ ok: true, value: undefined })).toEqual({ message: 'Branch updated.', tone: 'notice', refetch: true })
  })

  it('should refetch the detail and explain it when the head moved (stale)', () => {
    const outcome = updateBranchOutcome(failure('stale', 'head moved'))
    expect(outcome.refetch).toBe(true)
    expect(outcome.tone).toBe('error')
    expect(outcome.message).toContain('refreshed')
  })

  it('should show GitHub\'s reason without refetching when the branch is not mergeable', () => {
    expect(updateBranchOutcome(failure('not-mergeable', 'Merge conflict'))).toEqual({ message: 'Merge conflict', tone: 'error', refetch: false })
  })

  it('should show the message without refetching on an invalid argument', () => {
    expect(updateBranchOutcome(failure('invalid-argument', 'Bad method'))).toEqual({ message: 'Bad method', tone: 'error', refetch: false })
  })
})

describe('statusAnnouncement', () => {
  it('should stay silent on the first render', () => {
    expect(statusAnnouncement(null, READY)).toBeNull()
  })

  it('should stay silent while the status is unchanged', () => {
    expect(statusAnnouncement('ready', READY)).toBeNull()
  })

  it('should announce the headline and reason once the status changes', () => {
    expect(statusAnnouncement('blocked', READY)).toBe('Ready to merge. All checks passed.')
  })
})

describe('runUpdateBranch', () => {
  it('should send the call once when a second click lands while the first is running', async () => {
    const busy = { current: false }
    let finish: (result: Result<void>) => void = () => undefined
    const call = vi.fn(() => new Promise<Result<void>>((resolve) => (finish = resolve)))
    const first = runUpdateBranch(busy, call)
    const second = await runUpdateBranch(busy, call)
    finish({ ok: true, value: undefined })
    expect(second).toBeNull()
    expect((await first)?.refetch).toBe(true)
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('should accept a new call once the previous one settled', async () => {
    const busy = { current: false }
    const call = vi.fn(async (): Promise<Result<void>> => failure('not-mergeable', 'Conflict'))
    await runUpdateBranch(busy, call)
    expect((await runUpdateBranch(busy, call))?.message).toBe('Conflict')
    expect(call).toHaveBeenCalledTimes(2)
  })
})

describe('submitUpdateBranch', () => {
  const ok = async (): Promise<Result<void>> => ({ ok: true, value: undefined })

  it('should send the chosen method with the loaded head sha as expectedHeadSha', async () => {
    const send = vi.fn(ok)
    await submitUpdateBranch({ busy: { current: false }, method: 'merge', headSha: 'abc123', send, onChanged: () => undefined })
    expect(send).toHaveBeenCalledWith({ method: 'merge', expectedHeadSha: 'abc123' })
  })

  it('should send rebase when Update with rebase is chosen', async () => {
    const send = vi.fn(ok)
    await submitUpdateBranch({ busy: { current: false }, method: 'rebase', headSha: 'abc123', send, onChanged: () => undefined })
    expect(send).toHaveBeenCalledWith({ method: 'rebase', expectedHeadSha: 'abc123' })
  })

  it('should call onChanged once when the outcome asks for a refetch', async () => {
    const onChanged = vi.fn()
    const outcome = await submitUpdateBranch({ busy: { current: false }, method: 'merge', headSha: 'abc', send: ok, onChanged })
    expect(outcome?.tone).toBe('notice')
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('should not call onChanged when GitHub refuses the update', async () => {
    const onChanged = vi.fn()
    const send = async (): Promise<Result<void>> => failure('not-mergeable', 'Conflict')
    const outcome = await submitUpdateBranch({ busy: { current: false }, method: 'merge', headSha: 'abc', send, onChanged })
    expect(outcome?.message).toBe('Conflict')
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('should send nothing and return null while an update is already running', async () => {
    const send = vi.fn(ok)
    const outcome = await submitUpdateBranch({ busy: { current: true }, method: 'merge', headSha: 'abc', send, onChanged: () => undefined })
    expect(outcome).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })
})
