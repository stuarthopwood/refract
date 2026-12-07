// Solid-fill state pill for an item's open/draft/closed/merged state (#568 decision 5). The label and
// fill colour come from `PULL_REQUEST_STATE_DISPLAY`; an issue takes its icon from `IssueIcon`, so a
// pull-request icon never labels an issue (#2469).
import { PULL_REQUEST_STATE_DISPLAY } from './PullRequestRow'
import { IssueIcon } from '@/features/chat/header/IssueIcon'
import type { PullRequestState } from '../../../shared/github'
import { cn } from '@/lib/utils'

const STATE_PILL_CLASS: Record<PullRequestState, string> = {
  open: 'bg-pr-open text-pr-open-foreground',
  draft: 'bg-pr-draft text-pr-draft-foreground',
  closed: 'bg-pr-closed text-pr-closed-foreground',
  merged: 'bg-pr-merged text-pr-merged-foreground'
}

export interface StatePillProps {
  state: PullRequestState
  /** Required so a caller cannot fall back to the pull-request icon for an issue. */
  kind: 'issue' | 'pull-request'
  className?: string
}

export function StatePill({ state, kind, className }: StatePillProps) {
  const display = PULL_REQUEST_STATE_DISPLAY[state]
  const Icon = display.icon

  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs',
        'forced-color-adjust-none forced-colors:border forced-colors:border-[ButtonText]',
        STATE_PILL_CLASS[state],
        className
      )}
    >
      {kind === 'issue' ? <IssueIcon state={state} /> : <Icon aria-hidden className="size-4" />}
      <span>{display.label}</span>
    </span>
  )
}
