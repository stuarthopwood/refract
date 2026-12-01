import { useId, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { SparklesIcon, TriangleAlertIcon } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useGitChangesStore, useModelRolesStore, useSessionsStore, useSettingsStore } from '@/state'
import { COMPOSER_INPUT_SURFACE_CLASS } from '@/features/chat/pickerShared'
import { describeRoleCurrent } from '@/features/settings/modelRoleCurrent'
import { DEFAULT_COMMIT_DRAFT } from '@/state/git-changes-store'
import { doneText, generateDisabledReason, generatedAnnouncement, runningText, SKIPPED_PREFIX } from './commit-message-text'
import { AmendLastCommit } from './AmendLastCommit'
import { amendNeedsConfirmation } from './amend-confirmation'
import { AmendPushedDialog } from './AmendPushedDialog'
import { OpenPullRequest } from './OpenPullRequest'

export function GitCommitBox({ sessionId }: { sessionId: string }) {
  const entry = useGitChangesStore((s) => s.bySession[sessionId])
  const draft = useGitChangesStore((s) => s.commitDraftsBySession[sessionId] ?? DEFAULT_COMMIT_DRAFT)
  const sessionStatus = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status)
  const subject = draft.subject
  const body = draft.body
  const [committing, setCommitting] = useState(false)
  const [confirmingAmend, setConfirmingAmend] = useState(false)
  const amending = useGitChangesStore((s) => sessionId in s.amendBySession)
  const commitRef = useRef<HTMLButtonElement>(null)
  const committedRef = useRef(false)
  const [announcement, setAnnouncement] = useState('')
  const aiCommitMessage = useSettingsStore((s) => s.settings.aiCommitMessage === true)
  const generation = useGitChangesStore((s) => s.commitGenerationBySession[sessionId])
  const generating = generation?.status === 'running'
  const subjectId = useId()
  const counterId = useId()
  const bodyId = useId()
  const warningId = useId()
  const reasonId = useId()
  const generateReasonId = useId()
  const noticeId = useId()
  const generateRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  function updateDraft(partial: Partial<{ subject: string; body: string }>): void {
    useGitChangesStore.getState().setCommitDraft(sessionId, { subject, body, ...partial })
  }

  function announce(text: string): void {
    setAnnouncement('')
    requestAnimationFrame(() => setAnnouncement(text))
  }

  const conflictCount = entry?.snapshot?.groups.conflicts.length ?? 0
  const stagedCount = entry?.snapshot?.groups.staged.length ?? 0
  const totalChanges =
    conflictCount + stagedCount + (entry?.snapshot?.groups.changes.length ?? 0) + (entry?.snapshot?.groups.untracked.length ?? 0)
  const generateReason = generateDisabledReason({ hasSnapshot: Boolean(entry?.snapshot), changeCount: totalChanges, committing })
  const trimmedSubject = subject.trim()
  const trimmedBody = body.trim()
  const message = trimmedSubject && trimmedBody ? `${trimmedSubject}\n\n${trimmedBody}` : trimmedSubject || trimmedBody
  const openPrDisabledReason = !entry?.snapshot ? 'Git status unavailable' : conflictCount > 0 ? 'Resolve conflicts first' : committing ? 'A commit is running' : null
  const disabledReason = !entry?.snapshot
    ? 'Git status unavailable'
    : conflictCount > 0
      ? 'Resolve conflicts first'
      : stagedCount === 0 && !amending
        ? 'Nothing staged'
        : message.length === 0
          ? 'Write a message'
          : null

  async function handleCommit(): Promise<void> {
    if (disabledReason || committing) return
    // HEAD already on the remote: the amend rewrites it, so ask first.
    if (amendNeedsConfirmation(amending, useGitChangesStore.getState().headCommitBySession[sessionId])) {
      setConfirmingAmend(true)
      return
    }
    await runCommit()
  }

  async function runCommit(): Promise<void> {
    const committedSubject = trimmedSubject || trimmedBody
    const submittedDraft = { subject, body }
    committedRef.current = false
    setCommitting(true)
    const result = await useGitChangesStore.getState().commit(sessionId, message, amending)
    setCommitting(false)
    // Closes on failure too: the error is shown once, in the alert below, not copied into the dialog.
    setConfirmingAmend(false)
    if (!result.ok) return
    committedRef.current = true
    // An amend's draft is restored by the store; a plain commit clears it only if it still equals what was submitted --
    // a developer may have started typing a NEW message during the async commit window, and that must survive.
    const currentDraft = useGitChangesStore.getState().commitDraftsBySession[sessionId]
    if (!amending && currentDraft && currentDraft.subject === submittedDraft.subject && currentDraft.body === submittedDraft.body) {
      useGitChangesStore.getState().setCommitDraft(sessionId, { subject: '', body: '' })
    }
    announce(`${amending ? 'Amended' : 'Committed'}: ${committedSubject}`)
    document.getElementById(subjectId)?.focus()
  }

  // After a cancel or a finished run the focused control may have just unmounted; only steal focus from those, never from a field the developer moved to.
  function focusIsIdle(): boolean {
    const active = document.activeElement
    return !active || active === document.body || active === generateRef.current || active === cancelRef.current
  }

  async function handleGenerate(): Promise<void> {
    if (generateReason || generating) return
    const { roles, catalogs } = useModelRolesStore.getState()
    const current = describeRoleCurrent('commit', undefined, roles, catalogs.chat)
    const model = current.status === 'unset' ? null : current.name
    announce(runningText(model))
    const result = await useGitChangesStore.getState().generateCommitMessage(sessionId, model)
    if (!result.ok) {
      if (focusIsIdle()) generateRef.current?.focus()
      return
    }
    const done = useGitChangesStore.getState().commitGenerationBySession[sessionId]
    if (done?.status === 'done') announce(generatedAnnouncement(done))
    if (focusIsIdle()) document.getElementById(subjectId)?.focus()
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement | HTMLInputElement>): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void handleCommit()
    }
  }

  const describedBy = [sessionStatus === 'working' ? warningId : null, disabledReason ? reasonId : null].filter(Boolean).join(' ') || undefined
  const generateDescribedBy =
    [generateReason ? generateReasonId : null, generation?.status === 'done' ? noticeId : null].filter(Boolean).join(' ') || undefined

  return (
    <div className="no-drag-region flex shrink-0 flex-col gap-2 border-t border-divider p-2">
      {sessionStatus === 'working' && (
        <p id={warningId} role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
          Agent is working — review before committing
        </p>
      )}
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <label htmlFor={subjectId} className="sr-only">
            Commit subject
          </label>
          {/* Gate round 1 UI review (#1101): the counter used to be a flex SIBLING of the input,
              narrowing it by its own width (~37px) the instant typing started. It now sits
              absolutely positioned INSIDE the input's own box (over its `pr-12` right padding),
              so the field's own width never changes. */}
          <div className="relative flex-1">
            <Input
              id={subjectId}
              value={subject}
              onChange={(event) => updateDraft({ subject: event.target.value })}
              onKeyDown={handleKeyDown}
              placeholder="Commit subject"
              aria-describedby={subject.length > 0 ? counterId : undefined}
              className={cn('pr-12', COMPOSER_INPUT_SURFACE_CLASS)}
            />
            {/* Colour alone is not enough, so the sr-only prefix names each length tier in words; the input's aria-describedby
                points here. The over-72 tier is advisory and never blocks Commit. */}
            {subject.length > 0 && (
              <span
                id={counterId}
                className={cn(
                  'pointer-events-none absolute right-2 top-1/2 shrink-0 -translate-y-1/2 text-xs tabular-nums',
                  subject.length > 72 ? 'text-severity-error' : subject.length > 50 ? 'text-severity-warning' : 'text-muted-foreground'
                )}
              >
                <span className="sr-only">
                  Subject length{' '}
                  {subject.length > 72
                    ? '(over the recommended limit — the commit still goes through) '
                    : subject.length > 50
                      ? '(approaching the recommended limit) '
                      : ''}
                </span>
                {subject.length}/72
              </span>
            )}
          </div>
          {aiCommitMessage && (
            <div className="flex shrink-0 items-center gap-1">
              <Button
                ref={generateRef}
                type="button"
                variant="ghost"
                size="sm"
                aria-disabled={generateReason !== null || generating}
                aria-busy={generating}
                aria-describedby={generateDescribedBy}
                title={generateReason ?? undefined}
                className="shrink-0 aria-disabled:opacity-50"
                onClick={() => void handleGenerate()}
              >
                {generating ? <Spinner /> : <SparklesIcon aria-hidden />}
                Generate
              </Button>
              {generateReason && (
                <span id={generateReasonId} className="sr-only">
                  {generateReason}
                </span>
              )}
              {generating && (
                <Button
                  ref={cancelRef}
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => void useGitChangesStore.getState().cancelCommitMessage(sessionId)}
                >
                  Cancel
                </Button>
              )}
            </div>
          )}
        </div>
        {/* #1111 gate round 2 LOW: `text-muted-foreground`, not `text-severity-error` -- this
            note is advisory (the commit still goes through), never a blocking error; the
            counter's OWN digits above still use the error tier colour for the over-72 figure
            itself, unchanged. */}
        {subject.length > 72 && <p className="text-xs text-muted-foreground">Over 72 characters — the commit still goes through.</p>}
      </div>
      <label htmlFor={bodyId} className="sr-only">
        Commit description
      </label>
      <Textarea
        id={bodyId}
        data-git-commit-body
        value={body}
        onChange={(event) => updateDraft({ body: event.target.value })}
        onKeyDown={handleKeyDown}
        placeholder="Description (optional)"
        className={cn('max-h-32 min-h-12 overflow-y-auto text-sm', COMPOSER_INPUT_SURFACE_CLASS)}
      />
      {aiCommitMessage && generation?.status === 'running' && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-4 shrink-0" />
          <span>{runningText(generation.model)}</span>
        </div>
      )}
      {aiCommitMessage && generation?.status === 'done' && (
        <div id={noticeId} className="flex items-start gap-2 text-xs text-muted-foreground">
          <div className="flex-1">
            <p>{doneText(generation)}</p>
            {generation.skipped.length > 0 && (
              <p>
                {SKIPPED_PREFIX}{' '}
                {generation.skipped.map((path, i) => (
                  <span key={path}>
                    <span className="[overflow-wrap:anywhere]">{path}</span>
                    {i < generation.skipped.length - 1 ? ', ' : ''}
                  </span>
                ))}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => {
              useGitChangesStore.getState().dismissCommitGeneration(sessionId)
              generateRef.current?.focus()
            }}
          >
            Dismiss
          </Button>
        </div>
      )}
      {entry?.actionError && (
        <div className="flex items-start gap-2">
          <p role="alert" className="max-h-24 flex-1 overflow-y-auto whitespace-pre-wrap text-xs text-destructive">
            {entry.actionError}
          </p>
          <button
            type="button"
            className="shrink-0 text-xs text-muted-foreground underline-offset-2 hover:underline"
            onClick={() => {
              useGitChangesStore.getState().dismissActionError(sessionId)
              document.getElementById(subjectId)?.focus()
            }}
          >
            Dismiss error
          </button>
        </div>
      )}
      {/* Item 8: a commit success is announced once, same `role="status"` pattern as the
          agent-working warning above -- visually empty (`sr-only`), so it never shifts layout.
          Gate round 3 fix (#1076 LOW 5, Main's correction): a single ALWAYS-MOUNTED node, never
          `key`-remounted -- a screen reader can skip a live region whose text is already present
          the instant it mounts. `announce()` above clears then sets on the next frame instead,
          a genuine two-step mutation of this SAME node. */}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AmendLastCommit sessionId={sessionId} disabled={committing || generating || !entry?.snapshot} />
        <div className="flex items-center justify-end gap-2">
          {disabledReason && (
            <span id={reasonId} className="text-xs text-muted-foreground">
              {disabledReason}
            </span>
          )}
          <OpenPullRequest sessionId={sessionId} base={entry?.snapshot?.header.baseBranch ?? null} disabledReason={openPrDisabledReason} />
          <Button
            ref={commitRef}
            size="sm"
            aria-disabled={disabledReason !== null || committing}
            aria-describedby={describedBy}
            className="aria-disabled:opacity-50"
            title={disabledReason ?? undefined}
            onClick={() => void handleCommit()}
          >
            {committing ? (amending ? 'Amending…' : 'Committing…') : amending ? 'Amend commit' : 'Commit'}
          </Button>
        </div>
      </div>
      <AmendPushedDialog
        open={confirmingAmend}
        busy={committing}
        branch={entry?.snapshot?.header.branch ?? ''}
        onCancel={() => setConfirmingAmend(false)}
        onConfirm={() => void runCommit()}
        // Same target as a plain commit after success; a cancel or failure returns to the button that asked.
        onCloseAutoFocus={() => (committedRef.current ? document.getElementById(subjectId) : commitRef.current)?.focus()}
      />
    </div>
  )
}
