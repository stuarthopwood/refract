import * as React from 'react'
import { CheckIcon, ChevronRightIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { foldLabel } from './foldStages'
import type { StageGroup } from './groupSubagentStages'
import { SpineItem, SpineList } from './SpineList'
import { useStickyDisclosure } from './useStickyDisclosure'

/** One unboxed row standing for a run of older all-done Stages; opening it inserts their lines in place, below the button, which keeps focus. */
export function StageFoldRow({ id, stages, sessionId, renderStage }: { id: string; stages: StageGroup[]; sessionId: string | null; renderStage: (stage: StageGroup) => React.ReactNode }) {
  // Never auto-opens: a folded Stage is all done by definition, so only the developer's own toggle opens it.
  const { open, onOpenChange } = useStickyDisclosure(sessionId, id, false, { latch: false })
  const listId = React.useId()
  return (
    <div>
      <Button
        variant="ghost"
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        // No aria-label: the name is the visible text (WCAG 2.5.3), and `aria-expanded` carries the open state.
        onClick={() => onOpenChange(!open)}
        className="h-auto min-h-8 w-full min-w-0 justify-start gap-2 rounded-lg px-4 text-left text-xs font-normal text-muted-foreground"
      >
        <CheckIcon aria-hidden className="size-4 shrink-0 text-severity-success" />
        <span className="min-w-0 flex-1 truncate tabular-nums">{foldLabel(stages)}</span>
        <ChevronRightIcon aria-hidden className={cn('size-4 shrink-0 transition-transform motion-reduce:transition-none', open && 'rotate-90')} />
      </Button>
      <div id={listId}>
        {open && (
          <SpineList gap="stage" bare>
            {stages.map((stage) => (
              <SpineItem key={stage.id} isNew={false}>
                {renderStage(stage)}
              </SpineItem>
            ))}
          </SpineList>
        )}
      </div>
    </div>
  )
}
