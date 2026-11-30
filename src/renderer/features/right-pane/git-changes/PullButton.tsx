// #1169 (FR-318 to FR-320): **Pull (n)** shows in the Git changes header and beside the composer branch label while
// the Session's branch is behind `origin/<default>`. The count, the timer and the window-focus trigger live in
// `sync-store.ts`; results are announced there, once, whichever of the two buttons ran the Pull.
import { useEffect, useId } from 'react'
import { ArrowDownToLineIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { GHOST_BUTTON_FOCUS_CLASS, PICKER_TRIGGER_CLASS } from '@/features/chat/pickerShared'
import { cn } from '@/lib/utils'
import { useGitChangesStore, useSessionsStore } from '@/state'
import { acquireSyncTriggers, useSyncStore } from '@/state/sync-store'
import {
  EMPTY_SYNC_ENTRY,
  effectiveBlockedReason,
  pullAriaLabel,
  pullLabel,
  pullTooltip,
  pullVisible
} from '@/state/sync-logic'
import type { SyncBlockedReason } from '../../../../shared/ipc-session-sync'
import { focusAfterPull } from './focus'

interface PullButtonViewProps {
  behind: number
  /** `null` until a status call has named it. */
  defaultBranch: string | null
  /** The branch the merge lands on, for the accessible name. */
  branch: string
  pulling: boolean
  blockedReason: SyncBlockedReason | null
  onPull: () => void
  /** The composer row passes its picker look, so Pull sits flush with its neighbours there. */
  appearance?: 'panel' | 'composer'
}

/** Presentational half, so the markup is testable without stores. A blocked button stays focusable (`aria-disabled`) so its reason is reachable. */
export function PullButtonView({ behind, defaultBranch, branch, pulling, blockedReason, onPull, appearance = 'panel' }: PullButtonViewProps) {
  const descriptionId = useId()
  const inert = pulling || blockedReason !== null
  const description = pullTooltip({ behind, defaultBranch, blockedReason })
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant={appearance === 'composer' ? 'ghost' : 'outline'}
            size="xs"
            data-pull-button
            className={appearance === 'composer' ? cn(PICKER_TRIGGER_CLASS, GHOST_BUTTON_FOCUS_CLASS) : 'aria-disabled:opacity-50'}
            loading={pulling}
            aria-label={pulling ? undefined : pullAriaLabel({ behind, defaultBranch, branch })}
            aria-disabled={inert || undefined}
            // The tooltip is hover/focus only and not in the accessibility tree, so the same text is a hidden description beside the button.
            aria-describedby={descriptionId}
            onClick={inert ? undefined : onPull}
          >
            {!pulling && <ArrowDownToLineIcon aria-hidden />}
            {pullLabel({ behind, pulling })}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{description}</TooltipContent>
      </Tooltip>
      <span id={descriptionId} className="sr-only">
        {description}
      </span>
    </>
  )
}

/** A successful Pull zeroes the count and removes the button; focus would fall to the document body, so it goes to the panel instead. */
async function pullAndKeepFocus(sessionId: string): Promise<void> {
  const hadFocus = document.activeElement?.hasAttribute('data-pull-button') ?? false
  const outcome = await useSyncStore.getState().pull(sessionId)
  if (!hadFocus || (outcome.status !== 'merged' && outcome.status !== 'up-to-date')) return
  // The button unmounts on the next render, so look after it has.
  setTimeout(() => {
    if (!document.activeElement || document.activeElement === document.body) focusAfterPull(sessionId)
  }, 0)
}

export function PullButton({ sessionId, branch, appearance }: { sessionId: string; branch: string; appearance?: 'panel' | 'composer' }) {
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
      defaultBranch={entry.defaultBranch}
      branch={branch}
      pulling={entry.pulling}
      blockedReason={effectiveBlockedReason({ entryBlocked: entry.blockedReason, sessionStatus, trackedChanges })}
      onPull={() => void pullAndKeepFocus(sessionId)}
      appearance={appearance}
    />
  )
}
