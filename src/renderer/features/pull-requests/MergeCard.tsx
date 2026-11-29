import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { cn } from '@/lib/utils'
import type { PullRequestDetail } from '../../../shared/github'
import { ChecksList } from './ChecksSection'
import { MergeCardActions } from './MergeCardActions'
import { MergeCardColumn } from './MergeCardColumn'
import type { MergeEntryId, UpdateMethod } from './merge-card-actions'
import { approvalsColumn, checksColumn, commentsColumn, REVIEWER_VERDICT_LABEL } from './merge-card-columns'
import type { MergeCardStatus, MergeCardStatusId } from './merge-card-status'
import { statusAnnouncement, submitUpdateBranch, type UpdateBranchOutcome } from './merge-card-update'

export interface MergeCardProps {
  repositoryId: string
  number: number
  detail: PullRequestDetail
  status: MergeCardStatus
  /** A layer of a stack that `gh stack` can merge, so Merge offers only the stack merge. */
  stacked: boolean
  mergeDisabled: boolean
  mergeButtonRef?: Ref<HTMLButtonElement>
  /** The review threads the Comments column expands to; the detail view keeps no second copy of them. */
  comments: ReactNode
  onMerge(entry: MergeEntryId): void
  /** Fetches the detail again after Update branch succeeds or reports the view stale. */
  onChanged(): void
}

function ApprovalsList({ verdicts }: { verdicts: PullRequestDetail['reviewerVerdicts'] }) {
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {verdicts.map(({ reviewer, verdict }, index) => (
        <li key={`${index}-${reviewer.login}`} className="flex flex-wrap items-center gap-x-2">
          <span>{reviewer.name ?? reviewer.login}</span>
          <span className="text-xs text-muted-foreground">{REVIEWER_VERDICT_LABEL[verdict]}</span>
        </li>
      ))}
    </ul>
  )
}

/** The merge card (#1880): one bordered block with the status, its actions and the three summary columns. */
export function MergeCard({ repositoryId, number, detail, status, stacked, mergeDisabled, mergeButtonRef, comments, onMerge, onChanged }: MergeCardProps) {
  const [updateBusy, setUpdateBusy] = useState(false)
  const [outcome, setOutcome] = useState<UpdateBranchOutcome | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const updatingRef = useRef(false)
  const previousStatusRef = useRef<MergeCardStatusId | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const reasonId = useId()
  const Icon = status.icon

  useEffect(() => {
    const text = statusAnnouncement(previousStatusRef.current, status)
    previousStatusRef.current = status.id
    if (text !== null) setAnnouncement(text)
  }, [status])

  async function handleUpdateBranch(method: UpdateMethod): Promise<void> {
    if (updatingRef.current) return
    setUpdateBusy(true)
    setOutcome(null)
    const next = await submitUpdateBranch({
      busy: updatingRef,
      method,
      headSha: detail.headSha,
      send: (request) => window.refract.pullRequests.updateBranch(repositoryId, number, request),
      onChanged
    })
    setUpdateBusy(false)
    if (next === null) return
    setOutcome(next)
    // The refetch drops Update branch once the pull request is no longer behind, which would strand focus on a removed button.
    if (next.tone === 'notice') headingRef.current?.focus()
  }

  function handleMerge(entry: MergeEntryId): void {
    setOutcome(null)
    onMerge(entry)
  }

  const checks = checksColumn(detail)
  const comment = commentsColumn(detail)
  const approvals = approvalsColumn(detail)

  return (
    <section aria-label="Merge status" data-slot="merge-card" className="mb-4 overflow-hidden rounded-lg border">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-subtle p-4">
        <div className="flex min-w-0 items-center gap-2">
          <Icon aria-hidden className={cn('size-5 shrink-0', status.colorClass)} />
          <div className="min-w-0">
            <h3 ref={headingRef} tabIndex={-1} className="text-base font-semibold outline-none">
              {status.headline}
            </h3>
            <p id={reasonId} className="text-sm text-muted-foreground">
              {status.reason}
            </p>
          </div>
        </div>
        <MergeCardActions
          behindBase={detail.behindBase}
          allowedMergeMethods={detail.allowedMergeMethods}
          viewerDefaultMergeMethod={detail.viewerDefaultMergeMethod}
          stacked={stacked}
          mergeDisabled={mergeDisabled}
          reasonId={reasonId}
          updateBusy={updateBusy}
          onUpdateBranch={(method) => void handleUpdateBranch(method)}
          onMerge={handleMerge}
          mergeButtonRef={mergeButtonRef}
        />
      </div>
      {/* Mounted from the first render: a live region added together with its text is often not announced. */}
      <div role="status">
        {outcome?.tone === 'notice' && (
          <InlineStatus density="compact" className="bg-surface-subtle px-4">
            {outcome.message}
          </InlineStatus>
        )}
      </div>
      {outcome?.tone === 'error' && (
        <InlineStatus tone="error" density="compact" className="bg-surface-subtle px-4">
          {outcome.message}
        </InlineStatus>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-2 p-2">
        <MergeCardColumn summary={checks} defaultOpen={detail.checkState === 'failed'}>
          <ChecksList checks={detail.checks} />
        </MergeCardColumn>
        <MergeCardColumn summary={comment}>{comments}</MergeCardColumn>
        <MergeCardColumn summary={approvals}>
          <ApprovalsList verdicts={detail.reviewerVerdicts} />
        </MergeCardColumn>
      </div>
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </section>
  )
}
