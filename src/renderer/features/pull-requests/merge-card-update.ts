import type { Result, UpdateBranchInput } from '../../../shared/ipc'
import type { UpdateMethod } from './merge-card-actions'
import type { MergeCardStatus, MergeCardStatusId } from './merge-card-status'

/** What the card shows after an Update branch call. */
export interface UpdateBranchOutcome {
  message: string
  tone: 'notice' | 'error'
  refetch: boolean
}

/** `stale` means the head moved after the view loaded, so the refreshed detail is the explanation. */
export function updateBranchOutcome(result: Result<void>): UpdateBranchOutcome {
  if (result.ok) return { message: 'Branch updated.', tone: 'notice', refetch: true }
  if (result.error.code === 'stale') {
    return {
      message: 'This pull request changed since it was loaded, so nothing was updated. It has been refreshed; try again.',
      tone: 'error',
      refetch: true
    }
  }
  return { message: result.error.message, tone: 'error', refetch: false }
}

/** `busy` is a ref, not state: two clicks in one tick both read the stale `false`. Null: a call was running. */
export async function runUpdateBranch(busy: { current: boolean }, call: () => Promise<Result<void>>): Promise<UpdateBranchOutcome | null> {
  if (busy.current) return null
  busy.current = true
  try {
    return updateBranchOutcome(await call())
  } finally {
    busy.current = false
  }
}

/**
 * One Update branch click: sends the method with the head the viewer saw (so a moved head is rejected as
 * stale) and asks the caller to refetch when the outcome says the view is out of date. Null: a call was running.
 */
export async function submitUpdateBranch(input: {
  busy: { current: boolean }
  method: UpdateMethod
  headSha: string
  send(request: UpdateBranchInput): Promise<Result<void>>
  onChanged(): void
}): Promise<UpdateBranchOutcome | null> {
  const outcome = await runUpdateBranch(input.busy, () => input.send({ method: input.method, expectedHeadSha: input.headSha }))
  if (outcome?.refetch) input.onChanged()
  return outcome
}

/** Null on the first render and while the status is unchanged, so a poll that changes nothing announces nothing. */
export function statusAnnouncement(previous: MergeCardStatusId | null, status: MergeCardStatus): string | null {
  if (previous === null || previous === status.id) return null
  return `${status.headline}. ${status.reason}`
}
