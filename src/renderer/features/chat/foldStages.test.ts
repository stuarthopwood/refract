import { describe, expect, it } from 'vitest'
import type { SubagentSummary } from '../../../shared/model'
import { assistantText, subagentItem, subagentSummary } from '../subagents/viewModel/testFixtures'
import { FOLD_ABOVE, foldLabel, foldStages, isStageAllDone, RECENT_STAGES } from './foldStages'
import { groupSubagentStages, isStageGroup, type StageGroup } from './groupSubagentStages'

function stagesFor(statuses: SubagentSummary['status'][]): StageGroup[] {
  const items = statuses.flatMap((status, index) => [
    assistantText(`t${index}`),
    subagentItem({ name: `A${index}`, id: `call${index}:A${index}`, toolCallId: `call${index}`, messageId: `m${index}`, status: status === 'running' ? 'running' : 'done' })
  ])
  const summaries = statuses.map((status, index) => subagentSummary({ nameOrTask: `A${index}`, id: `call${index}:A${index}`, toolCallId: `call${index}`, status }))
  return groupSubagentStages(items, summaries).filter(isStageGroup)
}

const shape = (stages: StageGroup[]) =>
  foldStages(stages).map((entry) => (entry.kind === 'fold' ? `fold(${entry.stages.length})` : String(stages.indexOf(entry.stage))))

describe('foldStages', () => {
  it('shows every Stage at the threshold or below', () => {
    // Mutation: fold at `<` instead of `<=`.
    const stages = stagesFor(Array.from({ length: FOLD_ABOVE }, () => 'finished'))
    expect(foldStages(stages).every((entry) => entry.kind === 'stage')).toBe(true)
  })

  it('folds the older all-done Stages into one entry and keeps the newest five', () => {
    // Mutation: keep a different number of recent Stages, or fold one entry per Stage.
    const stages = stagesFor(Array.from({ length: 121 }, () => 'finished'))
    const entries = foldStages(stages)
    expect(entries).toHaveLength(1 + RECENT_STAGES)
    const [first] = entries
    expect(first?.kind).toBe('fold')
    expect(first?.kind === 'fold' ? first.stages : []).toHaveLength(121 - RECENT_STAGES)
  })

  it('never folds a failed or running Stage, and splits the fold around it', () => {
    // Mutation: fold by index only, ignoring status.
    const statuses: SubagentSummary['status'][] = Array.from({ length: 20 }, () => 'finished')
    statuses[3] = 'failed'
    statuses[10] = 'running'
    expect(shape(stagesFor(statuses))).toEqual(['fold(3)', '3', 'fold(6)', '10', 'fold(4)', '15', '16', '17', '18', '19'])
  })

  it('keeps an unfinished Stage inside the newest five as itself', () => {
    // Mutation: fold the recent window too.
    const statuses: SubagentSummary['status'][] = Array.from({ length: 12 }, () => 'finished')
    statuses[11] = 'running'
    expect(shape(stagesFor(statuses))).toEqual(['fold(7)', '7', '8', '9', '10', '11'])
  })

  it('folds the first four of nine Stages, just past the threshold, and keeps the newest five', () => {
    // Mutation: fold at `>=` FOLD_ABOVE + 1, or miscount the recent window.
    expect(shape(stagesFor(Array.from({ length: FOLD_ABOVE + 1 }, () => 'finished')))).toEqual(['fold(4)', '4', '5', '6', '7', '8'])
  })
})

describe('isStageAllDone', () => {
  const [finished] = stagesFor(['finished'])
  const withCounts = (counts: Partial<Record<'failed' | 'cancelled' | 'exited', number>>): StageGroup => ({
    ...finished!,
    view: { ...finished!.view, status: 'finished', counts: { ...finished!.view.counts, ...counts } }
  })

  it('is true for a settled Stage with every agent succeeded', () => {
    expect(isStageAllDone(withCounts({}))).toBe(true)
  })

  it.each(['failed', 'cancelled', 'exited'] as const)('is false while a %s agent is counted, even on a settled Stage', (key) => {
    // Mutation: drop one of the three counts from the check, so that Stage folds out of sight.
    expect(isStageAllDone(withCounts({ [key]: 1 }))).toBe(false)
  })
})

describe('foldLabel', () => {
  const timed = (durations: (number | undefined)[]): StageGroup[] => {
    const [base] = stagesFor(['finished'])
    return durations.map((durationMs) => ({ ...base!, view: { ...base!.view, durationMs } }))
  }

  it('names the count and the summed time exactly', () => {
    // Mutation: swap the separator, drop the sum, or format the time differently.
    expect(foldLabel(timed([3_600_000, 4_200_000]))).toBe('2 earlier stages done \u00b7 2h 10m')
    expect(foldLabel(timed([90_000]))).toBe('1 earlier stage done \u00b7 1m 30s')
  })

  it('sums only the Stages that have a duration', () => {
    expect(foldLabel(timed([undefined, 5_000, undefined]))).toBe('3 earlier stages done \u00b7 5s')
  })

  it('drops the time when no Stage has one, or the sum is 0', () => {
    expect(foldLabel(timed([undefined, undefined]))).toBe('2 earlier stages done')
    expect(foldLabel(timed([0]))).toBe('1 earlier stage done')
  })
})
