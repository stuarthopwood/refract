// A Stage is a run of subagent items sharing a messageId with nothing between them but a hidden-tool
// failure notice (grouping in groupSubagentStages.ts). SubagentChainRow is the one Subagents card: it renders once per turn, at the
// end, for one Stage or many, so a turn never has a second style (#2668).
import * as React from 'react'
import { BotIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { openHostedPanel } from '../right-pane/hosted-panel-actions'
import { ChainStageLine } from './ChainStageLine'
import { foldStages } from './foldStages'
import { SpineList, SpineItem, SPINE_HOST_CONTENT_CLASS } from './SpineList'
import { StageFoldRow } from './StageFoldRow'
import type { StageGroup } from './groupSubagentStages'
import { deriveHeader } from '../subagents/viewModel/derive'
import { SubagentsCardHeader } from '../subagents/card/SubagentsCardHeader'
import { chainToggleRowId } from './toolToggleRowId'
import { useStickyDisclosure } from './useStickyDisclosure'
import { summarizeSubagentStatuses } from '../subagents/subagentStatus'
import { overallStatus } from './subagentChainStatus'

/** A ghost icon-only button opening the subagents panel: the card's one such link, in the header's action slot. */
function ChainShowPanelButton({ sessionId }: { sessionId: string | null }) {
  if (!sessionId) return null
  return (
    <Tooltip>
      {/* aria-describedby={undefined}: aria-label is already the full description. */}
      <TooltipTrigger asChild aria-describedby={undefined}>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="shrink-0"
          aria-label="Show subagents panel"
          onClick={(event) => openHostedPanel('subagents', sessionId, { opener: event.currentTarget })}
        >
          <BotIcon aria-hidden className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Show subagents panel</TooltipContent>
    </Tooltip>
  )
}

/** The per-turn Subagents card, for one Stage or more; `mt-6` matches `TurnTotalLine`'s turn rhythm. */
export function SubagentChainRow({ stages, sessionId }: { stages: StageGroup[]; sessionId: string | null }) {
  // Stages mounting while the chain is live fade in; seeded during render, and before the early return (hooks rule).
  const seenStageIdsRef = React.useRef<Set<string> | null>(null)
  // The 1s tick re-renders this row while a chain runs; everything derived from `stages` alone is kept across ticks.
  const views = React.useMemo(() => stages.map((stage) => stage.view), [stages])
  const header = React.useMemo(() => deriveHeader(views), [views])
  const entries = React.useMemo(() => foldStages(stages), [stages])
  const counts = React.useMemo(() => summarizeSubagentStatuses(views.flatMap((view) => view.agents).map((agent) => agent.status)), [views])
  const status = overallStatus(counts)
  const isRunning = status === 'running'

  if (seenStageIdsRef.current === null) {
    const seen = new Set<string>()
    if (!isRunning) for (const stage of stages) seen.add(stage.id)
    seenStageIdsRef.current = seen
  }
  const seenStageIds = seenStageIdsRef.current
  React.useEffect(() => {
    for (const stage of stages) seenStageIds.add(stage.id)
  }, [stages, seenStageIds])

  // Hooks must precede the early return; tick once a second only while the chain is rendered and running.
  const [, forceTick] = React.useReducer((count: number) => count + 1, 0)
  React.useEffect(() => {
    if (!isRunning || stages.length < 1) return
    const interval = setInterval(forceTick, 1000)
    return () => clearInterval(interval)
  }, [isRunning, stages.length])

  // Fully controlled so a Stage failing after first mount still opens the row; sync upward only, never auto-close an untouched row.
  const isUnsettled = counts.running > 0 || counts.failed > 0 || counts.cancelled > 0 || counts.exited > 0
  // `turnKey` is undefined only with no Stages, where useStickyDisclosure falls back to local state.
  const turnKey = stages[0]?.id
  const toggleRowId = turnKey ? chainToggleRowId(turnKey) : null
  const { open, onOpenChange } = useStickyDisclosure(sessionId, toggleRowId, isUnsettled)

  if (stages.length < 1) return null

  const { startedAt, totalDurationMs, headerStats, overallGoal } = header
  // Wall-clock from the first Stage's start while running, so the visible duration ticks; settled, the total.
  const durationMs = startedAt == null ? undefined : isRunning ? Date.now() - startedAt : totalDurationMs
  const renderStage = (stage: StageGroup) => <ChainStageLine stage={stage} sessionId={sessionId} />

  return (
    <SubagentsCardHeader
      status={status}
      headerStats={headerStats}
      stages={views}
      goal={overallGoal}
      sessionId={sessionId}
      durationMs={durationMs}
      open={open}
      onOpenChange={onOpenChange}
      action={<ChainShowPanelButton sessionId={sessionId} />}
      className="mt-6"
      contentClassName={cn(SPINE_HOST_CONTENT_CLASS, 'pb-1')}
    >
      <SpineList gap="stage" bare>
        {entries.map((entry) =>
          entry.kind === 'fold' ? (
            <SpineItem key={entry.id} isNew={false}>
              <StageFoldRow id={entry.id} stages={entry.stages} sessionId={sessionId} renderStage={renderStage} />
            </SpineItem>
          ) : (
            <SpineItem key={entry.stage.id} isNew={!seenStageIds.has(entry.stage.id) && isRunning}>
              {renderStage(entry.stage)}
            </SpineItem>
          )
        )}
      </SpineList>
    </SubagentsCardHeader>
  )
}
