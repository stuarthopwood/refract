import { cn } from '@/lib/utils'
import * as React from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { FadeCollapse } from '@/components/FadeCollapse'
import { StageHeader } from '../subagents/card/StageHeader'
import { stageAccessibleName } from '../subagents/card/stageRowModel'
import { AgentShowButton } from './AgentShowButton'
import { StageContextBrief } from './StageContextBrief'
import { StageUsesLine } from './StageDependencies'
import { SpineItem, SpineList } from './SpineList'
import { SubagentGoalPreview } from './SubagentGoalPreview'
import { SubagentCardButton } from './SubagentRow'
import { stageHeading } from './stageMeta'
import { useStickyDisclosure } from './useStickyDisclosure'
import type { StageGroup } from './groupSubagentStages'
import type { SubagentRowStatus } from '../subagents/subagentStatus'

/** The Stage's own toggle key; `card:` keeps it apart from the panel's `panel:` keys (FR-150 d). */
export const stageToggleRowId = (stageId: string): string => `card:${stageId}`

// A labelled `role="group"` per stage: `SpineList`'s `<ol>` only gives an unlabelled "1 of 2".
// A running Stage opens, a settled all-succeeded one collapses, and one with a failed, cancelled or exited agent stays open so a failure is never hidden;
// the developer's own toggle wins for the Session (FR-149).
// The header and outcome always show, and the chevron is a plain button so automatic changes never move focus,
// except an auto-collapse that would strand focus in the content, which hands it to the chevron.

/** True when a Stage should be open without the developer's say: it is running, or an agent in it did not succeed. */
export function stageOpensByDefault(status: SubagentRowStatus, counts: Pick<Record<SubagentRowStatus, number>, 'failed' | 'cancelled' | 'exited'>): boolean {
  return status === 'running' || counts.failed > 0 || counts.cancelled > 0 || counts.exited > 0
}

/** True when an auto-collapse is about to make the content inert while focus sits inside it (WCAG 2.4.3); the chevron then takes focus. */
export function shouldMoveFocusToChevron(wasExpanded: boolean, expanded: boolean, focusInsideContent: boolean): boolean {
  return wasExpanded && !expanded && focusInsideContent
}

export const ChainStageLine = React.memo(function ChainStageLine({ stage, sessionId }: { stage: StageGroup; sessionId: string | null }) {
  const { status, counts } = stage.view
  const { open: expanded, onOpenChange } = useStickyDisclosure(sessionId, stageToggleRowId(stage.id), stageOpensByDefault(status, counts), { latch: false })
  const speechHeading = stageHeading(stage.stageIndex, stage.view.cleanTitle, true)
  const contentRef = React.useRef<HTMLDivElement>(null)
  const chevronRef = React.useRef<HTMLButtonElement>(null)
  const wasExpandedRef = React.useRef(expanded)
  // A layout effect: it runs after the commit that makes `FadeCollapse` inert but before the browser drops focus to <body>.
  React.useLayoutEffect(() => {
    const wasExpanded = wasExpandedRef.current
    wasExpandedRef.current = expanded
    const active = document.activeElement
    if (shouldMoveFocusToChevron(wasExpanded, expanded, active != null && contentRef.current?.contains(active) === true)) chevronRef.current?.focus({ preventScroll: true })
  }, [expanded])
  const soloItem = stage.items.length === 1 ? stage.items[0]! : undefined
  // pl-10 = the row's px-4 (16px), the 16px status column and its 8px gap, so the brief, "Uses:" and the agents start under the title.
  const columnClassName = 'pl-10 pr-4'
  return (
    // aria-live="off": the running Stage's outcome line changes often and must not be announced; the settle announcer speaks for it.
    <div role="group" aria-label={stageAccessibleName(stage.view)} aria-live="off" className="@container text-sm" data-status={status}>
      <StageHeader
        stage={stage.view}
        expanded={expanded}
        columnFocusable
        trailing={
          <IconButton
            ref={chevronRef}
            variant="ghost"
            size="icon-xs"
            aria-expanded={expanded}
            label={`${speechHeading} agents`}
            onClick={() => onOpenChange(!expanded)}
          >
            <ChevronRightIcon aria-hidden className={cn('size-4 transition-transform motion-reduce:transition-none', expanded && 'rotate-90')} />
          </IconButton>
        }
      />
      <FadeCollapse show={expanded}>
        <div ref={contentRef} className="space-y-1 pb-2">
          {stage.context && <StageContextBrief id={`${stage.id}-context`} context={stage.context} className={columnClassName} />}
          {/* A context-less solo Stage's goal renders here, before "Uses:", matching the context-bearing order. */}
          {!stage.context && soloItem && (
            <div className={columnClassName}>
              <SubagentGoalPreview task={soloItem.task} sessionId={sessionId} />
            </div>
          )}
          <StageUsesLine dependencies={stage.view.dependencies} sessionId={sessionId} className={columnClassName} />
          {/* No rail or elbows (#2235); the agents are divider rows, one box (the card) around the lot (#2668). */}
          <SpineList bare className={columnClassName}>
            {stage.items.map((item, index) => {
              const agent = stage.view.agents[index]!
              return (
                <SpineItem key={item.id} isNew={false} className="group/agent border-t border-divider first:border-t-0">
                  {/* The row is one button, so Show sits beside it, never inside it; it appears on hover or focus and stays out of sight otherwise. */}
                  <div className="flex items-start gap-1">
                    <div className="min-w-0 flex-1">
                      <SubagentCardButton item={item} agent={agent} sessionId={sessionId} flat={soloItem != null} stageTitle={stage.view.cleanTitle} />
                    </div>
                    <div className="shrink-0 pt-1 opacity-0 focus-within:opacity-100 group-focus-within/agent:opacity-100 group-hover/agent:opacity-100 pointer-coarse:opacity-100 forced-colors:opacity-100">
                      <AgentShowButton item={item} name={agent.name ?? item.name} sessionId={sessionId} />
                    </div>
                  </div>
                </SpineItem>
              )
            })}
          </SpineList>
        </div>
      </FadeCollapse>
    </div>
  )
})
