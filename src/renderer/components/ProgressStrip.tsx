// The shared progress strip (spec 060 S2-04, ADR 0003): a labelled `role="progressbar"` with a numeric value,
// plus a polite live region that announces `doneText` once when it completes. The label is the visible text; the
// bar is a shape cue (fill over a bordered track), or, with `segments`, a slim row of aria-hidden blocks (FR-146, FR-175).
// Above `MERGE_ABOVE` segments each run of done ones merges into one block that grows with its count and is the only block allowed to compress.
// `segmentLabels` adds a Tooltip per block and one sr-only list the bar points to with `aria-describedby`.
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export type ProgressSegmentState = 'done' | 'running' | 'queued'

export interface ProgressStripProps {
  value: number
  max: number
  /** Visible line, for example "Counting your sins: 4 of 12 sessions". */
  label: string
  /** Announced (and shown nowhere) when `value` reaches `max` after being below it; omit when a screen owns the announcement. */
  doneText?: string
  /** Fill colour role: ok (default), warning near a limit, error at it. The label must also say so; colour is never the only cue. */
  state?: 'ok' | 'warning' | 'error'
  /** One block per step instead of the continuous fill; `value` and `max` still drive the progressbar values. */
  segments?: readonly ProgressSegmentState[]
  /** One line per entry in `segments`, same order, for example "Stage 3 · Fix · Done · 13m 53s"; needs `segments`. A missing entry leaves that block without a tooltip. */
  segmentLabels?: readonly string[]
  /** Replaces the default "{percent}%" `aria-valuetext`, for example "2 of 4 stages done". */
  valueText?: string
  /** Tooltip of a merged run of done blocks, from its count; the default reads "12 done". */
  runLabel?: (count: number) => string
  /** A 3 px borderless continuous bar for a header; ignored with `segments`. */
  thin?: boolean
  className?: string
}

const FILL_CLASS = { ok: 'bg-foreground', warning: 'bg-severity-warning', error: 'bg-severity-error' } as const

// Solid fill, hairline edge and outlined-and-pulsing are three different shapes, so state never rides on colour alone (WCAG 1.4.1).
// The queued edge is `muted-foreground` (3:1 against the card, unlike the `divider` hairline). Forced colours drop the fills, so there
// the same three states read by border: a thick solid block, a thin dashed outline and a medium outline in the highlight colour.
export const SEGMENT_CLASS: Record<ProgressSegmentState, string> = {
  done: 'border border-severity-success bg-severity-success-fill forced-colors:border-4 forced-colors:border-solid forced-colors:border-[CanvasText]',
  queued: 'border border-muted-foreground bg-muted forced-colors:border-dashed forced-colors:border-[CanvasText]',
  running: 'animate-pulse border-2 border-accent-text bg-transparent motion-reduce:animate-none forced-colors:border-solid forced-colors:border-[Highlight]'
}

/** Beyond this many segments, runs of done ones merge. */
export const MERGE_ABOVE = 24

export interface SegmentBlock {
  state: ProgressSegmentState
  /** Segments the block stands for; it takes that share of the bar's width. */
  count: number
  label?: string
}

/** One block per segment up to `limit`; above it each run of consecutive done segments is one block. Queued and running segments never merge. */
export function mergeDoneRuns(segments: readonly ProgressSegmentState[], labels: readonly string[] | undefined, runLabel: (count: number) => string, limit = MERGE_ABOVE): SegmentBlock[] {
  const merge = segments.length > limit
  const blocks: SegmentBlock[] = []
  segments.forEach((state, index) => {
    const last = blocks.at(-1)
    if (merge && state === 'done' && last?.state === 'done') {
      last.count += 1
      last.label = runLabel(last.count)
      return
    }
    blocks.push({ state, count: 1, label: labels?.[index] })
  })
  return blocks
}

/** The live region's text after a render: `doneText` on a below-max to max change, empty while unfinished, otherwise unchanged. */
export function nextAnnouncement(done: boolean, wasDone: boolean, doneText: string | undefined, current: string): string {
  if (done && !wasDone) return doneText ?? ''
  return done ? current : ''
}

const defaultRunLabel = (count: number): string => `${count} done`

export function ProgressStrip({ value, max, label, doneText, state = 'ok', segments, segmentLabels, valueText, runLabel = defaultRunLabel, thin = false, className }: ProgressStripProps) {
  const labelId = useId()
  const detailId = useId()
  const hasLabels = segments != null && segmentLabels != null && segmentLabels.length > 0
  const done = max > 0 && value >= max
  const [announce, setAnnounce] = useState('')
  const wasDone = useRef(done)
  useEffect(() => {
    // Only a below-max to max change announces; a bar that first renders full stays silent.
    setAnnounce((current) => nextAnnouncement(done, wasDone.current, doneText, current))
    wasDone.current = done
  }, [done, doneText])
  const percent = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0
  const blocks = useMemo(() => (segments ? mergeDoneRuns(segments, segmentLabels, runLabel) : []), [segments, segmentLabels, runLabel])
  const bar = (
    <div
      role="progressbar"
      aria-labelledby={labelId}
      aria-describedby={hasLabels ? detailId : undefined}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      aria-valuetext={valueText ?? `${percent}%`}
      // overflow-x-clip, not overflow-hidden: the block's hover target extends below the bar and must not be clipped.
      className={segments ? 'flex h-1 min-w-0 flex-1 gap-1 overflow-x-clip' : cn('w-full overflow-hidden rounded-full bg-muted', thin ? 'h-[3px]' : 'h-2 border border-foreground/60')}
    >
      {segments ? (
        blocks.map((segment, index) => {
          const block = (
            <span
              aria-hidden="true"
              data-segment={segment.state}
              data-count={segment.count > 1 ? segment.count : undefined}
              style={segment.count > 1 ? { flexGrow: segment.count } : undefined}
              // Only a merged run of done blocks may shrink to nothing; every other block keeps a 1px floor so a failed or running Stage
              // never vanishes in a long chain, and the strip clips whatever still does not fit rather than overflowing the card.
              // The pseudo-element lifts the 4px block's hover target 8px down, into the strip's own bottom padding; nothing above it, so it never covers the header trigger.
              className={cn(
                'h-full flex-1 rounded-full',
                segment.count > 1 ? 'min-w-0' : 'min-w-px',
                SEGMENT_CLASS[segment.state],
                segment.label && 'relative before:absolute before:inset-x-0 before:top-0 before:-bottom-2 before:content-[""]'
              )}
            />
          )
          if (!segment.label) return <Fragment key={index}>{block}</Fragment>
          return (
            <Tooltip key={index}>
              <TooltipTrigger asChild>{block}</TooltipTrigger>
              <TooltipContent className="break-words">{segment.label}</TooltipContent>
            </Tooltip>
          )
        })
      ) : (
        <div className={`h-full ${FILL_CLASS[state]} transition-[width] motion-reduce:transition-none`} style={{ width: `${percent}%` }} />
      )}
    </div>
  )
  return (
    // Segmented: the label and the slim bar share one row so the header stays one calm line; the continuous bar keeps the stacked layout.
    <div className={cn(segments ? 'flex items-center gap-2' : 'flex flex-col gap-1', className)}>
      <p id={labelId} className={cn('text-xs text-muted-foreground', segments && 'shrink-0 tabular-nums')}>
        {label}
      </p>
      {bar}
      {hasLabels && (
        <ul id={detailId} aria-hidden="true" className="sr-only">
          {segmentLabels.map((segmentLabel, index) => (
            <li key={index}>{segmentLabel}</li>
          ))}
        </ul>
      )}
      <div role="status" aria-live="polite" className="sr-only">
        {announce}
      </div>
    </div>
  )
}
