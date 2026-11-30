// #746: the ChatPane stop/failure banner (Terminated unexpectedly, The agent stopped, start-failed,
// Worktree missing) on the shared `PaneBanner`. `data-pane-banner` sits on the wrapper so
// `focusPaneContent` (lib/focus.ts) focuses the first enabled button, which is always the primary.
import { useId } from 'react'
import type { Ref } from 'react'
import { PaneBanner } from '@/components/PaneBanner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { disclosureToggleClassName } from './linkStyles'
import type { PaneActionState } from './paneAction'

type StopReason = string | undefined

interface StopBannerProps {
  stopReason: StopReason
  stopDetail?: string
  showTerminatedTitle: boolean
  pendingToolNames?: string[]
  canResume: boolean
  /** The pane's single action state (`paneAction.ts`): replaces the three separate busy flags. */
  action: PaneActionState
  startFailureDetails?: string
  detailsOpen: boolean
  detailsId: string
  onToggleDetails: () => void
  onRecover: () => void
  onResume: () => void
  onStartNew: () => void
  /** Absent for a Personal Agent, which has no worktree to recreate. */
  onRecreateWorktree?: () => void
  onArchive: () => void
  onDelete: () => void
  startNewButtonRef: Ref<HTMLButtonElement>
  deleteButtonRef: Ref<HTMLButtonElement>
  /** True while the Session is being deleted in the background: no second delete, and no recover/resume/restart against its worktree. */
  deleting: boolean
}

function bannerText(
  reason: StopReason,
  detail: string | undefined,
  terminated: boolean,
  pending?: string[]
): { title: string; detail?: string; prose?: boolean } {
  if (terminated) {
    const waiting = pending && pending.length > 0 ? ` Still waiting on ${pending.join(', ')}.` : ''
    return { title: 'Terminated unexpectedly', detail: `Its Conversation ended mid-turn, not a clean stop.${waiting}`, prose: true }
  }
  switch (reason) {
    case 'agent-exited':
      return { title: 'The agent stopped', detail: `Exit code: ${detail ?? 'unknown'}` }
    case 'worktree-missing':
      return { title: "This Session's worktree is missing", detail: detail ?? 'The worktree folder is gone' }
    case 'start-failed':
      // Only the first line is the title; the rest is the Details disclosure.
      return { title: detail?.split('\n', 1)[0] || 'The agent failed to start' }
    default:
      return { title: 'The agent is stopped' }
  }
}

// The running action keeps full opacity (its spinner says it is busy); only the blocked others dim.
const BUSY_CLASS = 'aria-disabled:opacity-50'
const RUNNING_CLASS = 'aria-disabled:opacity-100'
const guard = (busy: boolean, fn: () => void) => () => {
  if (!busy) fn()
}

export function StopBanner(p: StopBannerProps) {
  const { action } = p
  const recovering = action === 'recovering'
  const startingNew = action === 'starting-new'
  const resuming = action === 'resuming'
  // One pane action state: while any action runs or an open is in flight, every action button is disabled (FR-381, FR-387).
  const busyAny = action !== 'idle' || p.deleting
  const text = bannerText(p.stopReason, p.stopDetail, p.showTerminatedTitle, p.pendingToolNames)
  const titleId = useId()
  return (
    <div
      data-pane-banner
      role="group"
      tabIndex={-1}
      aria-labelledby={titleId}
      className={cn(
        'shrink-0 px-4 pt-4 outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring focus-visible:ring-inset forced-colors:focus-visible:outline-(length:--focus-ring-width) forced-colors:focus-visible:outline-solid forced-colors:focus-visible:-outline-offset-2',
        // Without the details block the banner has no bottom content to supply spacing.
        !p.startFailureDetails && 'pb-2'
      )}
    >
      <PaneBanner title={text.title} titleId={titleId} detail={text.detail} detailMono={!text.prose}>
        {p.canResume && (
          <>
            {p.stopReason === 'agent-exited' && (
              <Button
                size="xs"
                variant="ghost"
                loading={recovering}
                aria-disabled={busyAny || undefined}
                className={recovering ? RUNNING_CLASS : BUSY_CLASS}
                onClick={guard(busyAny, p.onRecover)}
              >
                {recovering ? 'Recovering…' : 'Recover'}
              </Button>
            )}
            <Button
              size="xs"
              variant={p.stopReason === 'agent-exited' ? 'text' : 'ghost'}
              loading={resuming}
              aria-disabled={busyAny || undefined}
              className={resuming ? RUNNING_CLASS : BUSY_CLASS}
              onClick={guard(busyAny, p.onResume)}
            >
              {resuming ? 'Resuming…' : 'Resume'}
            </Button>
          </>
        )}
        {p.stopReason === 'start-failed' && (
          <>
            <Button
              size="xs"
              variant="ghost"
              loading={recovering}
              aria-disabled={busyAny || undefined}
              className={recovering ? RUNNING_CLASS : BUSY_CLASS}
              onClick={guard(busyAny, p.onRecover)}
            >
              {recovering ? 'Retrying…' : 'Retry'}
            </Button>
            <Button
              ref={p.startNewButtonRef}
              size="xs"
              variant="text"
              loading={startingNew}
              aria-disabled={busyAny || undefined}
              className={startingNew ? RUNNING_CLASS : BUSY_CLASS}
              onClick={guard(busyAny, p.onStartNew)}
            >
              {startingNew ? 'Starting…' : 'Start new conversation'}
            </Button>
          </>
        )}
        {p.stopReason === 'worktree-missing' && (
          <>
            {p.onRecreateWorktree && (
              <Button size="xs" variant="ghost" aria-disabled={p.deleting || undefined} className={BUSY_CLASS} onClick={guard(p.deleting, p.onRecreateWorktree)}>
                Recreate worktree
              </Button>
            )}
            <Button size="xs" variant="text" aria-disabled={p.deleting || undefined} className={BUSY_CLASS} onClick={guard(p.deleting, p.onArchive)}>
              Archive
            </Button>
            <Button
              ref={p.deleteButtonRef}
              size="xs"
              variant="text-destructive"
              aria-disabled={p.deleting || undefined}
              className={BUSY_CLASS}
              onClick={guard(p.deleting, p.onDelete)}
            >
              Delete
            </Button>
          </>
        )}
      </PaneBanner>
      {/* Outside the alert: toggling must not re-announce it (a11y cycle 6). */}
      {p.startFailureDetails && (
        <div className="mt-2 pl-6 pb-4">
          <button
            type="button"
            aria-expanded={p.detailsOpen}
            aria-controls={p.detailsId}
            onClick={p.onToggleDetails}
            className={disclosureToggleClassName}
          >
            Details
          </button>
          {/* Always mounted so aria-controls never dangles; role=region makes the aria-label valid. */}
          <pre
            id={p.detailsId}
            hidden={!p.detailsOpen}
            role="region"
            tabIndex={0}
            aria-label="Start failure details"
            className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words p-1 text-xs text-muted-foreground outline-none focus-visible:outline-hidden focus-visible:outline-offset-[-2px] focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring focus-visible:ring-inset"
          >
            {p.startFailureDetails}
          </pre>
        </div>
      )}
    </div>
  )
}
