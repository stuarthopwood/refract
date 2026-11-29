// #1169 (FR-318 to FR-320): **Pull (n)** shows in the Git changes header and beside the composer branch label while
// the Session's branch is behind `origin/<default>`. The count, the timer and the window-focus trigger live in
// `sync-store.ts`; results are announced there, once, whichever of the two buttons ran the Pull.
import { useEffect, useId } from 'react'
import { ArrowDownToLineIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useGitChangesStore, useSessionsStore } from '@/state'
import { acquireSyncTriggers, useSyncStore } from '@/state/sync-store'
import { EMPTY_SYNC_ENTRY, effectiveBlockedReason, pullDisabledReason, pullLabel, pullTooltip, pullVisible } from '@/state/sync-logic'
import type { SyncBlockedReason } from '../../../../shared/ipc-session-sync'

interface PullButtonViewProps {
  behind: number
  defaultBranch: string
  pulling: boolean
  blockedReason: SyncBlockedReason | null
  onPull: () => void
}

/** Presentational half, so the markup is testable without stores. A blocked button stays focusable (`aria-disabled`) so its reason is reachable. */
export function PullButtonView({ behind, defaultBranch, pulling, blockedReason, onPull }: PullButtonViewProps) {
  const reasonId = useId()
  const reason = pullDisabledReason(blockedReason)
  const inert = pulling || reason !== null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs"
          data-pull-button
          className="aria-disabled:opacity-50"
          loading={pulling}
          aria-disabled={inert || undefined}
          // The tooltip is hover/focus only and not in the accessibility tree, so the reason is also a hidden description.
          aria-describedby={reason === null ? undefined : reasonId}
          onClick={inert ? undefined : onPull}
        >
          {!pulling && <ArrowDownToLineIcon aria-hidden />}
          {pullLabel({ behind, pulling })}
          {reason !== null && (
            <span id={reasonId} className="sr-only">
              {reason}
            </span>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{pullTooltip({ behind, defaultBranch, blockedReason })}</TooltipContent>
    </Tooltip>
  )
}

export function PullButton({ sessionId }: { sessionId: string }) {
  // Hold the triggers even while hidden: the count that reveals the button comes from them.
  useEffect(() => acquireSyncTriggers(sessionId), [sessionId])
  const entry = useSyncStore((s) => s.bySession[sessionId] ?? EMPTY_SYNC_ENTRY)
  const sessionStatus = useSessionsStore((s) => s.sessions.find((x) => x.id === sessionId)?.status)
  const trackedChanges = useGitChangesStore((s) => {
    const groups = s.bySession[sessionId]?.snapshot?.groups
    return groups ? groups.conflicts.length + groups.staged.length + groups.changes.length : null
  })
  if (!pullVisible(entry) || entry.behind === null) return null
  return (
    <PullButtonView
      behind={entry.behind}
      defaultBranch={entry.defaultBranch ?? 'the default branch'}
      pulling={entry.pulling}
      blockedReason={effectiveBlockedReason({ entryBlocked: entry.blockedReason, sessionStatus, trackedChanges })}
      onPull={() => void useSyncStore.getState().pull(sessionId)}
    />
  )
}
