// A long chain would bury the Stages that need a look under finished ones, so past `FOLD_ABOVE` Stages the old all-done ones fold into one row.
import { formatElapsed } from './formatElapsed'
import type { StageGroup } from './groupSubagentStages'

/** The newest Stages that always stay in the list. */
export const RECENT_STAGES = 5
/** A chain of this many Stages or fewer shows every one. */
export const FOLD_ABOVE = 8

export type StageListEntry = { kind: 'stage'; stage: StageGroup } | { kind: 'fold'; id: string; stages: StageGroup[] }

/** Settled with every agent succeeded; a running, queued, failed, cancelled or exited Stage is never "done". */
export function isStageAllDone({ view }: StageGroup): boolean {
  return view.status === 'finished' && view.counts.failed + view.counts.cancelled + view.counts.exited === 0
}

/** The list in order: each run of consecutive older all-done Stages becomes one fold entry, and any other Stage splits the run. */
export function foldStages(stages: readonly StageGroup[]): StageListEntry[] {
  if (stages.length <= FOLD_ABOVE) return stages.map((stage) => ({ kind: 'stage', stage }))
  const entries: StageListEntry[] = []
  let run: StageGroup[] = []
  const flush = () => {
    if (run.length > 0) entries.push({ kind: 'fold', id: `fold:${run[0]!.id}`, stages: run })
    run = []
  }
  const recentFrom = stages.length - RECENT_STAGES
  stages.forEach((stage, index) => {
    if (index < recentFrom && isStageAllDone(stage)) {
      run.push(stage)
      return
    }
    flush()
    entries.push({ kind: 'stage', stage })
  })
  flush()
  return entries
}

/** "115 earlier stages done · 2h 10m"; the time is the sum of the folded Stages' own durations and is left out when none has one. */
export function foldLabel(stages: readonly StageGroup[]): string {
  const total = stages.reduce((sum, { view }) => sum + (view.durationMs ?? 0), 0)
  const text = `${stages.length} earlier ${stages.length === 1 ? 'stage' : 'stages'} done`
  return total > 0 ? `${text} \u00b7 ${formatElapsed(total)}` : text
}

/** The fold button's accessible name; it stays the same open or closed, `aria-expanded` carries the state. */
export function foldAccessibleName(count: number): string {
  return `Show ${count} earlier ${count === 1 ? 'stage' : 'stages'}, all done`
}
