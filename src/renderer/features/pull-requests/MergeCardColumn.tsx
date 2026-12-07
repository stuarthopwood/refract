import { ChevronRightIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { INSET_FOCUS_OUTLINE_CLASS } from '@/components/ui/focus-classes'
import { cn } from '@/lib/utils'
import type { ColumnSummary } from './merge-card-columns'

export interface MergeCardColumnProps {
  summary: ColumnSummary
  /** The full list; mounted only while the column is open. */
  children: ReactNode
  defaultOpen?: boolean
}

function SummaryLine({ summary }: { summary: ColumnSummary }) {
  const Icon = summary.icon
  return (
    <span className="flex min-w-0 flex-col">
      <span className="text-sm font-medium">{summary.title}</span>
      <span className="flex flex-wrap items-center gap-x-2 text-xs">
        <span className={cn('flex items-center gap-1', summary.colorClass)}>
          <Icon aria-hidden className="size-4" />
          {summary.state}
        </span>
        {summary.count && <span className="text-muted-foreground">{summary.count}</span>}
      </span>
    </span>
  )
}

/**
 * One summary column of the merge card. A column with a list is a disclosure that opens to the full list
 * across the card's width (its parent is a grid, so an open column spans every track); one without shows
 * its "None" summary and is not a control. Open state is the column's own so a refreshed detail keeps it.
 */
export function MergeCardColumn({ summary, children, defaultOpen = false }: MergeCardColumnProps) {
  if (!summary.expandable) {
    return (
      <div data-slot="merge-card-column" className="flex items-start gap-2 p-2 pl-8">
        <SummaryLine summary={summary} />
      </div>
    )
  }
  return (
    <Collapsible data-slot="merge-card-column" defaultOpen={defaultOpen} className="data-[state=open]:col-span-full">
      <CollapsibleTrigger
        className={cn('group flex w-full items-start gap-2 rounded-sm p-2 text-left', INSET_FOCUS_OUTLINE_CLASS)}
      >
        <ChevronRightIcon aria-hidden className="mt-1 size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
        <SummaryLine summary={summary} />
      </CollapsibleTrigger>
      <CollapsibleContent className="px-2 pb-2">{children}</CollapsibleContent>
    </Collapsible>
  )
}
