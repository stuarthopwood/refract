// The Subagents card's Goal strip (FR-146 b): the view-model's `overallGoal` under the header, or nothing.
// It never derives a fallback; the view-model owns that (FR-145), so an absent goal leaves no gap.
import { TargetIcon } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SessionRefText } from '@/components/SessionRefText'
import { cn } from '@/lib/utils'
import { ICON_SLOT_CLASS } from '../../chat/CollapsedLine'

/** `sessionId` resolves a bare `#123` in the goal against that Session's Project (#1864); the strip is not a button, so the link is a real one. */
export function GoalStrip({ goal, sessionId = null, className }: { goal: string | undefined; sessionId?: string | null; className?: string }) {
  if (!goal) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild aria-describedby={undefined}>
        <div data-slot="goal-strip" className={cn('flex items-start gap-2 border-t border-divider bg-surface-1 px-2 py-2 text-xs', className)}>
          <span aria-hidden="true" className={cn(ICON_SLOT_CLASS, 'text-muted-foreground')}>
            <TargetIcon className="size-3.5" />
          </span>
          <span data-search-skip="" className="shrink-0 font-medium text-muted-foreground">Goal:</span>
          {/* The clamp only hides overflow visually; the whole text stays in the DOM for a screen reader. */}
          <span className="line-clamp-2 min-w-0 break-words text-foreground">
            <SessionRefText text={goal} sessionId={sessionId} />
          </span>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        <span className="break-words">{goal}</span>
      </TooltipContent>
    </Tooltip>
  )
}
