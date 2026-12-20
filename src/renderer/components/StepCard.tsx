import { cn } from '@/lib/utils'
import { GROUP_HEADING_CLASS } from './groupHeadingClass'
import { DependencyLinks, type DependencyDetail } from './DependencyLinks'
import { NodeStatusIcon, type NodeState } from './NodeStatusIcon'
import { ParallelBracket } from './ParallelBracket'

export interface StepCardRow {
  id: string
  text: string
  state: NodeState
  /** What the step waits on, each with the short title the link shows. */
  waitsOn: ReadonlyArray<{ id: string; title: string; complete: boolean }>
  isNext: boolean
}

type Segment = { kind: 'row'; row: StepCardRow } | { kind: 'group'; ids: readonly string[]; rows: StepCardRow[] }

/** Splits the rows into single rows and the runs a parallel group covers; a group starts at its first id and takes the rows that follow. */
export function segmentRows(rows: readonly StepCardRow[], groups: ReadonlyArray<{ ids: readonly string[] }>): Segment[] {
  const segments: Segment[] = []
  let index = 0
  while (index < rows.length) {
    const row = rows[index] as StepCardRow
    const group = groups.find((entry) => entry.ids[0] === row.id)
    const run = group === undefined ? [] : rows.slice(index, index + group.ids.length)
    if (group !== undefined && run.length === group.ids.length && run.every((member, at) => member.id === group.ids[at])) {
      segments.push({ kind: 'group', ids: group.ids, rows: run })
      index += run.length
    } else {
      segments.push({ kind: 'row', row })
      index += 1
    }
  }
  return segments
}

const detailsOf = (row: StepCardRow): Record<string, DependencyDetail> =>
  Object.fromEntries(row.waitsOn.map((wait) => [wait.id, { title: wait.title, complete: wait.complete }]))

/** The text wraps in full, as in the list; the row's horizontal padding lines it up with the heading and the "Can run in parallel" label. */
function StepRow({ row, onOpen }: { row: StepCardRow; onOpen: (id: string) => void }) {
  return (
    <li className="min-w-0 border-b border-divider px-2 py-1 last:border-b-0" data-state={row.state}>
      <div className="flex min-w-0 items-start gap-2 text-xs">
        <span className="flex size-4 shrink-0 items-center justify-center">
          <NodeStatusIcon state={row.state} />
        </span>
        <span className="shrink-0 text-muted-foreground">#{row.id}</span>
        <span className={cn('min-w-0 flex-1 whitespace-pre-wrap break-words', row.state === 'complete' && 'text-muted-foreground')}>{row.text}</span>
        {row.isNext && <span className="shrink-0 font-medium">Next</span>}
      </div>
      {row.waitsOn.length > 0 && (
        <DependencyLinks lead="Waits on" ids={row.waitsOn.map((wait) => wait.id)} details={detailsOf(row)} onOpen={onOpen} className="ps-6 break-words" />
      )}
    </li>
  )
}

interface StepCardProps {
  /** The group's label; none for the one card of a checklist without groups. */
  heading: string | null
  rows: readonly StepCardRow[]
  /** The parallel groups inside this card, from `parallelGroups(allItems, cardItems)`. */
  groups: ReadonlyArray<{ ids: readonly string[] }>
  onOpen: (id: string) => void
}

/** A group's steps in dependency order, each with its state, title and what it waits on, under a plain heading and divider rows like the list; never wider than its parent. */
export function StepCard({ heading, rows, groups, onOpen }: StepCardProps) {
  return (
    <div data-slot="step-card" className="w-full min-w-0">
      {heading !== null && <h4 className={GROUP_HEADING_CLASS}>{heading}</h4>}
      <ol aria-label={heading ?? 'Steps'} className="min-w-0">
        {segmentRows(rows, groups).map((segment) =>
          segment.kind === 'row' ? (
            <StepRow key={segment.row.id} row={segment.row} onOpen={onOpen} />
          ) : (
            <li key={`group-${segment.ids[0]}`} className="border-b border-divider last:border-b-0">
              <ParallelBracket list ids={segment.ids}>
                {segment.rows.map((row) => (
                  <StepRow key={row.id} row={row} onOpen={onOpen} />
                ))}
              </ParallelBracket>
            </li>
          )
        )}
      </ol>
    </div>
  )
}
