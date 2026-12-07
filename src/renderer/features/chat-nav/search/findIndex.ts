import type { SubagentSummary, TranscriptDisplaySettings, TranscriptItem } from '../../../../shared/model'
import { isAdvisoryRun, type AdvisoryGroupedTranscriptItem } from '../../chat/groupAdvisoryItems'
import { foldStages } from '../../chat/foldStages'
import { isMidTurnProse } from '../../chat/groupMidTurnProse'
import { isStageGroup, type StageGroup } from '../../chat/groupSubagentStages'
import { groupTurnStages } from '../../chat/groupTurnStages'
import { reuseUnchangedTurns, splitIntoTurns, type Turn } from '../../chat/splitIntoTurns'
import { stageHeading } from '../../chat/stageMeta'
import { rowVisibility } from '../../chat/transcriptRowVisibility'
import { deriveHeader } from '../../subagents/viewModel/derive'
import type { StageNumbers } from '../../subagents/viewModel/numbering'
import type { FindKind } from './findKind'
import { chainToggleRowId, stageToggleRowId, toolCallToggleRowId, toolGroupToggleRowId } from '../../chat/toolToggleRowId'
import { isThoughtRun, isToolGroup } from '../../chat/groupToolItems'
import { itemSearchText } from './sourceText'

/** One searchable row of the chat: what Find matches against and where a match leads. */
export interface FindRow {
  /** The transcript row's message id, or the card's disclosure id for the Subagents card. */
  rowId: string
  kind: FindKind
  text: string
  /** Index of the turn the row belongs to, counted as `splitIntoTurns` does. */
  turnIndex: number
  /** The disclosure that must be open for the text to be on screen. */
  revealToggleId?: string
  /** Further disclosures inside `revealToggleId` that also hide match text (the calls of a tool group). */
  revealNestedToggleIds?: readonly string[]
  /** The row to scroll to when `rowId` is not itself a message row (the card sits under its turn's last row). */
  jumpId?: string
}

interface TurnRows {
  display: TranscriptDisplaySettings
  summaries: readonly SubagentSummary[]
  numbers: StageNumbers | undefined
  turnIndex: number
  rows: FindRow[]
}

interface BuiltIndex {
  items: readonly TranscriptItem[]
  display: TranscriptDisplaySettings
  summaries: readonly SubagentSummary[]
  numbers: StageNumbers | undefined
  turns: Turn[]
  rows: FindRow[]
}

// Both caches hold only the latest inputs: a repeated search over an unchanged transcript reuses the whole index, and a streaming
// delta rebuilds the growing turn alone because `reuseUnchangedTurns` keeps every other turn's items array.
let turnCache = new WeakMap<readonly TranscriptItem[], TurnRows>()
let built: BuiltIndex | null = null

/** Drops both caches so a test starts from a cold index. */
export function resetFindIndexCachesForTests(): void {
  turnCache = new WeakMap()
  built = null
}

function rowMembers(row: AdvisoryGroupedTranscriptItem): readonly TranscriptItem[] {
  if (isStageGroup(row)) return []
  if (isToolGroup(row) || isThoughtRun(row) || isAdvisoryRun(row) || isMidTurnProse(row)) return row.items
  return [row]
}

function rowSearchText(row: AdvisoryGroupedTranscriptItem, showThinking: boolean): { kind: FindKind; text: string } | null {
  let kind: FindKind | undefined
  const texts: string[] = []
  for (const member of rowMembers(row)) {
    const found = itemSearchText(member, { showThinking })
    if (!found) continue
    kind ??= found.kind
    texts.push(found.text)
  }
  return kind ? { kind, text: texts.join('\n') } : null
}

/** The disclosures a tool row keeps shut until opened: the row itself and, for a group, each call inside it. */
function toolReveal(row: AdvisoryGroupedTranscriptItem): Pick<FindRow, 'revealToggleId' | 'revealNestedToggleIds'> {
  if (row.kind === 'tool') return { revealToggleId: toolCallToggleRowId(row.id) }
  if (!isToolGroup(row)) return {}
  const nested = row.items.length > 1 ? { revealNestedToggleIds: row.items.map((item) => toolCallToggleRowId(item.id)) } : {}
  return { revealToggleId: toolGroupToggleRowId(row.id), ...nested }
}

function subagentsCardText(stages: readonly StageGroup[]): string {
  const views = stages.map((stage) => stage.view)
  const header = deriveHeader(views)
  const lines: Array<string | undefined> = ['Subagents', header.headerStats, header.overallGoal]
  for (const view of views) {
    lines.push(stageHeading(view.number, view.cleanTitle), view.outcomeSummary)
    for (const agent of view.agents) lines.push(agent.displayName, agent.whatItDid)
  }
  return lines.filter((line): line is string => !!line).join('\n')
}

/** Every Stage card (and fold row) the Subagents card keeps shut, so a match inside a settled Stage's agents is on screen. */
function subagentsNestedToggleIds(stages: readonly StageGroup[]): string[] {
  return foldStages(stages).flatMap((entry) =>
    entry.kind === 'fold' ? [entry.id, ...entry.stages.map((stage) => stageToggleRowId(stage.id))] : [stageToggleRowId(entry.stage.id)]
  )
}

function turnRows(
  turn: Turn,
  turnIndex: number,
  display: TranscriptDisplaySettings,
  summaries: readonly SubagentSummary[],
  numbers: StageNumbers | undefined
): FindRow[] {
  const hit = turnCache.get(turn.items)
  if (hit && hit.display === display && hit.summaries === summaries && hit.numbers === numbers && hit.turnIndex === turnIndex) return hit.rows
  const { groupedWithStages, stages } = groupTurnStages(turn.items, display.thinking, summaries, numbers)
  const rows: FindRow[] = []
  for (const row of groupedWithStages) {
    // The Subagents card draws every Stage, so a Stage row is never a transcript row of its own.
    if (isStageGroup(row) || rowVisibility(row, display) !== 'visible') continue
    const found = rowSearchText(row, display.thinking)
    if (found) rows.push({ rowId: row.id, kind: found.kind, text: found.text, turnIndex, ...(found.kind === 'tool' ? toolReveal(row) : {}) })
  }
  if (stages.length > 0) {
    const first = stages[0]!.id
    const jumpId = rows[rows.length - 1]?.rowId ?? turn.userItem?.id ?? turn.items[0]?.id
    rows.push({
      rowId: chainToggleRowId(first),
      kind: 'subagents',
      text: subagentsCardText(stages),
      turnIndex,
      revealToggleId: chainToggleRowId(first),
      revealNestedToggleIds: subagentsNestedToggleIds(stages),
      ...(jumpId !== undefined ? { jumpId } : {})
    })
  }
  turnCache.set(turn.items, { display, summaries, numbers, turnIndex, rows })
  return rows
}

/** Every row the chat can show, in reading order, with the words it shows; hidden rows are left out. Memoised on its inputs. */
export function buildFindIndex(
  items: readonly TranscriptItem[],
  display: TranscriptDisplaySettings,
  summaries: readonly SubagentSummary[],
  numbers?: StageNumbers
): readonly FindRow[] {
  if (built && built.items === items && built.display === display && built.summaries === summaries && built.numbers === numbers) return built.rows
  const turns = reuseUnchangedTurns(built?.turns ?? [], splitIntoTurns(items))
  const rows = turns.flatMap((turn, turnIndex) => turnRows(turn, turnIndex, display, summaries, numbers))
  built = { items, display, summaries, numbers, turns, rows }
  return rows
}
