// The pull request detail view: header, the merge card and description, Overview/Changes tabs, check-status chip
// (polled while pending), action row and comment composer. Action results show inline; an open pull request's
// merge state, reason and Merge/Update branch actions live in the merge card (#1880).
import { useEffect, useId, useRef, useState } from 'react'
import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { InlineStatus } from '@/components/InlineStatus'
import { DetailPaneSkeleton } from '@/components/LoadingSkeletons'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/copy-button'
import { OpenOnGitHubButton } from '@/components/OpenOnGitHubButton'
import { RepositoryRefText } from '@/components/RepositoryRefText'
import { Markdown } from '@/features/chat/Markdown'
import { usePinnedPanelsStore } from '@/state'
import { createSessionFromItem, findExistingSession } from '@/features/sessions/startSessionFromItem'
import { requestSessionFromItem } from '@/features/sessions/startSessionRequest'
import { cn } from '@/lib/utils'
import type { MergeMethod, PullRequestDetail as PullRequestDetailData } from '../../../shared/github'
import { CHECK_STATE_DISPLAY } from './PullRequestRow'
import { Timeline } from './Timeline'
import { CommentBox } from './CommentBox'
import { MergeCard } from './MergeCard'
import { dialogMethodForEntry, type MergeEntryId } from './merge-card-actions'
import { mergeCardStatus } from './merge-card-status'
import { resolvePullRequestImage } from './prImages'
import { ChangesTab } from './ChangesTab'
import { ReviewDialog } from './ReviewDialog'
import { MergeDialog } from './MergeDialog'
import { StatePill } from './StatePill'
import { StackSection } from './StackSection'
import { useStackFeatureOn, useStackPosition } from './useStack'
import { RefreshButton } from './RefreshButton'
import { ReviewConsensus } from './ReviewConsensus'

// Re-calls `detail()` every 15s while `checkState === 'pending'`; `list()` is never polled (4.8% of the rate-limit budget, docs/spike/FINDINGS.md).
const POLL_INTERVAL_MS = 15_000

interface PullRequestDetailProps {
  repositoryId: string
  number: number
  /** Wraps the header actions so the view fits a narrow right-pane panel. */
  compact?: boolean
}

/** The heading text: GitHub title with `#123` references as links; the pull request's own number stays plain. */
export function PullRequestTitleText({ title, number, repositoryId }: { title: string; number: number; repositoryId: string }) {
  return (
    <>
      <RepositoryRefText text={title} repositoryId={repositoryId} /> <span className="font-normal text-muted-foreground">#{number}</span>
    </>
  )
}

/** The Overview description: GitHub Markdown whose `#123` references resolve against the repository (no Session here, FR-254). */
export function PullRequestDescription({ number, description, repositoryId }: { number: number; description: string; repositoryId: string }) {
  return <Markdown id={`pr-${number}-description`} text={description || '_No description._'} githubStyle resolveImage={resolvePullRequestImage} repositoryId={repositoryId} />
}

export function PullRequestDetail({ repositoryId, number, compact = false }: PullRequestDetailProps) {
  const [detail, setDetail] = useState<PullRequestDetailData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)
  // The method picked in the card's Merge menu; null opens the dialog on the repository default.
  const [mergeMethod, setMergeMethod] = useState<MergeMethod | null>(null)
  const reasonId = useId()
  const [forkWarningOpen, setForkWarningOpen] = useState(false)
  const [newSessionBusy, setNewSessionBusy] = useState(false)
  const [newSessionError, setNewSessionError] = useState<string | null>(null)
  // Unsent drafts live here, not in the tab content (which unmounts on an Overview/Changes switch);
  // they reset when the repository or pull request changes.
  const [commentDraft, setCommentDraft] = useState('')
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const reviewButtonRef = useRef<HTMLButtonElement>(null)
  const mergeButtonRef = useRef<HTMLButtonElement>(null)
  const newSessionButtonRef = useRef<HTMLButtonElement>(null)
  // Reassigned every render so a response for a previously selected pull request is recognised and dropped.
  const identityRef = useRef({ repositoryId, number })
  identityRef.current = { repositoryId, number }
  // Orders overlapping requests for the same pull request (poll, manual refresh, post-mutation reload) so a slower, older response cannot roll the view back.
  const loadSequenceRef = useRef(0)
  async function load(): Promise<void> {
    const requestedFor = { repositoryId, number }
    loadSequenceRef.current += 1
    const sequence = loadSequenceRef.current
    setLoading(true)
    setError(null)
    const result = await window.refract.pullRequests.detail(repositoryId, number)
    if (identityRef.current.repositoryId !== requestedFor.repositoryId || identityRef.current.number !== requestedFor.number) {
      return
    }
    // Drop a response that is no longer the newest request for this pull request.
    if (loadSequenceRef.current !== sequence) return
    setLoading(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setDetail(result.value)
    usePinnedPanelsStore.getState().publishPullRequestState(repositoryId, number, result.value.state)
  }

  useEffect(() => {
    setDetail(null)
    setCommentDraft('')
    setReplyDrafts({})
    void load()
    // Only the identity of the pull request being viewed should re-trigger the initial load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repositoryId, number])

  useEffect(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
    if (detail?.checkState === 'pending') {
      pollRef.current = setInterval(() => void load(), POLL_INTERVAL_MS)
    }
    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.checkState, repositoryId, number])

  // Creates a Session on the pull request's head branch and switches to it, then sends or prefills the kickoff (#1310).
  async function handleNewSession(): Promise<void> {
    setNewSessionBusy(true)
    setNewSessionError(null)
    const message = await createSessionFromItem({ kind: 'pull-request', repositoryId, number })
    setNewSessionBusy(false)
    if (message) setNewSessionError(message)
  }

  function handleNewSessionClick(): void {
    const ref = { kind: 'pull-request' as const, repositoryId, number }
    if (findExistingSession(ref)) {
      void requestSessionFromItem(ref)
      return
    }
    // A fork pull request's head branch runs its author's code and AGENTS.md/prompt content, so warn first.
    if (detail?.isFork) {
      setForkWarningOpen(true)
      return
    }
    void handleNewSession()
  }

  // Only an open or draft pull request can sit in a live stack; merged and closed ones read no refs.
  const stackState = detail?.state === 'open' || detail?.state === 'draft' ? detail.state : null
  const stack = useStackPosition(repositoryId, number, stackState)
  const stackFeatureOn = useStackFeatureOn()
  if (loading && !detail) {
    return <DetailPaneSkeleton />
  }
  if (error && !detail) {
    return (
      <div className="flex flex-col items-start gap-2">
        <InlineStatus tone="error">{error}</InlineStatus>
        <RefreshButton loading={loading} onClick={() => void load()} label="Retry loading this pull request" />
      </div>
    )
  }
  if (!detail) return null

  const title = `pull request #${detail.number}`
  const check = CHECK_STATE_DISPLAY[detail.checkState]
  const CheckIcon = check.icon
  // A disabled button is not focusable, so the card header carries the reason as visible text.
  const mergeBlocked = detail.mergeDisabledReason !== null || detail.mergeableState !== 'mergeable'
  // Merged and closed pull requests hide their actions and show no card; the StatePill says why (#1393). Draft keeps them.
  const cardStatus = mergeCardStatus(detail)
  const actionsHidden = detail.state === 'merged' || detail.state === 'closed'
  // A state-only disable already shows its reason via the StatePill; this line shows only while the
  // pull request is open (or draft) but Review is disabled (#1131).
  const showReviewReasonLine = detail.reviewDisabledReason !== null && !actionsHidden
  // The card expands to the review threads and the checks, so the Overview keeps no second copy of them.
  const overviewTimeline = cardStatus ? detail.timeline.filter((entry) => entry.kind !== 'review-thread') : detail.timeline
  const reviewThreads = detail.timeline.filter((entry) => entry.kind === 'review-thread')
  const renderTimeline = (entries: PullRequestDetailData['timeline']) => (
    <Timeline repositoryId={repositoryId} number={number} entries={entries} viewerLogin={detail.viewerLogin} replyDrafts={replyDrafts} onReplyDraftChange={(threadId, value) => setReplyDrafts((prev) => ({ ...prev, [threadId]: value }))} onChanged={() => void load()} />
  )
  function handleCardMerge(entry: MergeEntryId): void {
    setMergeMethod(dialogMethodForEntry(entry))
    setMergeOpen(true)
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* drag-regions-allow: renders right of PullRequestList, below PullRequestsView's own h-10 drag-region header, so it never touches App.tsx's strip despite the same shape. */}
      <div className="shrink-0 p-4">
        <div className={cn('flex justify-between gap-2', compact ? 'flex-col' : 'flex-wrap items-start')}>
          <div className="min-w-[200px] flex-1">
            <h2 ref={headingRef} tabIndex={-1} className="line-clamp-2 text-lg font-semibold outline-none">
              <PullRequestTitleText title={detail.title} number={detail.number} repositoryId={repositoryId} />
            </h2>
            <p className="text-xs text-muted-foreground">
              <span className="font-code">{detail.headBranch}</span> into <span className="font-code">{detail.baseBranch}</span> by{' '}
              {detail.author.name ?? detail.author.login}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <StatePill state={detail.state} kind="pull-request" />
              {/* Check status carries its own severity colour (`CHECK_STATE_DISPLAY.colorClass`, shared with `PullRequestRow.tsx`) (#1121). */}
              <span className={cn('flex items-center gap-1 text-xs', check.colorClass)}>
                <CheckIcon aria-hidden className="size-4" />
                {check.label}
              </span>
            </div>
            {stack && stackFeatureOn && <StackSection repositoryId={repositoryId} number={number} position={stack} />}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <RefreshButton loading={loading} onClick={() => void load()} label="Refresh this pull request" />
            <OpenOnGitHubButton url={detail.url} />
            <CopyButton getText={() => detail.url} label="Copy link" announcement="Pull request link copied" />
            {!actionsHidden && (
              <>
                <Button
                  ref={newSessionButtonRef}
                  size="sm"
                  variant="ghost"
                  onClick={handleNewSessionClick}
                  disabled={newSessionBusy || detail.state !== 'open'}
                >
                  {newSessionBusy ? 'Starting…' : 'New session'}
                </Button>
                <Button
                  ref={reviewButtonRef}
                  size="sm"
                  variant="ghost"
                  className="aria-disabled:opacity-50"
                  onClick={() => detail.reviewDisabledReason === null && setReviewOpen(true)}
                  aria-disabled={detail.reviewDisabledReason !== null || undefined}
                  aria-describedby={showReviewReasonLine ? `${reasonId}-review` : undefined}
                  title={detail.reviewDisabledReason ?? undefined}
                >
                  Review
                </Button>
                {/* Merge is in the merge card, with the reason it may be blocked. */}
              </>
            )}
          </div>
        </div>
        {detail.state === 'draft' && !actionsHidden && (
          <p data-draft-reason className="mt-1 text-xs text-muted-foreground">
            Draft pull requests cannot start a Session.
          </p>
        )}
        {showReviewReasonLine && (
          <p id={`${reasonId}-review`} data-review-reason className="mt-1 text-xs text-muted-foreground">
            Review: {detail.reviewDisabledReason}
          </p>
        )}
        {newSessionError && (
          <InlineStatus tone="error" density="compact" className="mt-1 p-0">
            {newSessionError}
          </InlineStatus>
        )}
        {error && detail && (
          // The refresh button covers recovery, but the failure itself still needs showing.
          <InlineStatus tone="error" density="compact" className="mt-1 p-0">
            {error}
          </InlineStatus>
        )}
        {detail.labels.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {detail.labels.map((label) => (
              <Badge key={label} variant="secondary">
                {label}
              </Badge>
            ))}
          </div>
        )}
        {(detail.reviewers.length > 0 || detail.assignees.length > 0) && (
          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {detail.reviewers.length > 0 && <span>Reviewers: {detail.reviewers.map((r) => r.name ?? r.login).join(', ')}</span>}
            {detail.assignees.length > 0 && <span>Assignees: {detail.assignees.map((a) => a.name ?? a.login).join(', ')}</span>}
          </div>
        )}
      </div>
      <Tabs defaultValue="overview" className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <TabsList className="mx-2 mt-2 h-auto shrink-0 gap-4">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="changes">
            Changes ({detail.changedFilesCount} file{detail.changedFilesCount === 1 ? '' : 's'})
          </TabsTrigger>
        </TabsList>
        {/* #1200: `relative` keeps the comment box's `sr-only` alert (absolute) inside this scroller. */}
        <TabsContent value="overview" className="relative min-h-0 flex-1 overflow-auto">
          <div className="p-4">
            {cardStatus && (
              <MergeCard
                repositoryId={repositoryId}
                number={number}
                detail={detail}
                status={cardStatus}
                stacked={stackFeatureOn && stack !== null}
                mergeDisabled={mergeBlocked}
                mergeButtonRef={mergeButtonRef}
                comments={renderTimeline(reviewThreads)}
                onMerge={handleCardMerge}
                onChanged={() => void load()}
              />
            )}
            <ReviewConsensus timeline={detail.timeline} authorLogin={detail.author.login} />
            <PullRequestDescription number={detail.number} description={detail.description} repositoryId={repositoryId} />
          </div>
          {renderTimeline(overviewTimeline)}
          <CommentBox
            repositoryId={repositoryId}
            number={number}
            state={detail.state}
            title={title}
            prTitle={detail.title}
            text={commentDraft}
            onTextChange={setCommentDraft}
            headingRef={headingRef}
            onChanged={() => void load()}
          />
        </TabsContent>
        <TabsContent value="changes" className="relative min-h-0 flex-1 overflow-auto">
          <ChangesTab
            additions={detail.additions}
            deletions={detail.deletions}
            changedFilesCount={detail.changedFilesCount}
            files={detail.files}
            url={detail.url}
          />
        </TabsContent>
      </Tabs>
      <ReviewDialog
        repositoryId={repositoryId}
        number={number}
        title={title}
        headSha={detail.headSha}
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        onSubmitted={() => void load()}
        restoreFocusTo={reviewButtonRef}
        restoreFocusFallbackTo={headingRef}
      />
      <MergeDialog
        repositoryId={repositoryId}
        number={number}
        title={title}
        headSha={detail.headSha}
        headBranch={detail.headBranch}
        stack={stack}
        allowedMergeMethods={detail.allowedMergeMethods}
        viewerDefaultMergeMethod={detail.viewerDefaultMergeMethod}
        initialMethod={mergeMethod}
        open={mergeOpen}
        onOpenChange={setMergeOpen}
        onMerged={() => void load()}
        restoreFocusTo={mergeButtonRef}
        restoreFocusFallbackTo={headingRef}
      />
      <ConfirmAlertDialog
        open={forkWarningOpen}
        busy={false}
        size="md"
        title="Start a Session on untrusted code?"
        description={
          <>
            <span className="block">
              {title} comes from a fork{detail.headRepositoryOwner ? ` owned by ${detail.headRepositoryOwner}` : ''}, not this project's GitHub repository.
            </span>
            <span className="mt-2 block">
              Its branch may contain code, commit messages, or an AGENTS.md written by someone you don't control, which an agent session would then read and could act on.
            </span>
            <span className="mt-2 block">Only continue if you trust this pull request's author.</span>
          </>
        }
        confirmLabel="Start Session anyway"
        onCancel={() => setForkWarningOpen(false)}
        onConfirm={() => {
          setForkWarningOpen(false)
          void handleNewSession()
        }}
        onCloseAutoFocus={() => {
          // Restore focus to the "New session" button (or the detail heading if it is now disabled), like `MergeDialog`.
          const button = newSessionButtonRef.current
          if (button && !button.disabled) button.focus()
          else headingRef.current?.focus()
        }}
      />
    </div>
  )
}
