import { describe, expect, it } from 'vitest'
import type { SubagentSummary } from '../../../shared/model'
import { assistantText, subagentItem, subagentSummary } from '../subagents/viewModel/testFixtures'
import { FOLD_ABOVE, foldAccessibleName, foldLabel, foldStages, RECENT_STAGES } from './foldStages'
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
})

describe('foldLabel', () => {
  it('names the count and the summed time, and drops the time when no Stage has one', () => {
    const stages = stagesFor(['finished', 'finished'])
    expect(foldLabel(stages)).toMatch(/^2 earlier stages done/)
    expect(foldLabel(stages.slice(0, 1))).toMatch(/^1 earlier stage done/)
  })

  it('names the button the same open or closed', () => {
    expect(foldAccessibleName(115)).toBe('Show 115 earlier stages, all done')
    expect(foldAccessibleName(1)).toBe('Show 1 earlier stage, all done')
  })
})
