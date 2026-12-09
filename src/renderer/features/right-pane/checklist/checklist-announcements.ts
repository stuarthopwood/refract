import type { AutoRunState, Checklist, ChecklistItem } from '../../../../shared/checklist'
import { autoRunState, autoRunStates } from './auto-run'
import { autoRunChip, CHECKLIST_STATUS_GLYPH, formatRunTime } from './checklist-status'

const MAX_LISTED_CHANGES = 3

/** Spoken when the agent creates a checklist in the front Session. */
export const openedAnnouncement = (checklist: Checklist): string => {
  const count = checklist.items.length
  return `Checklist opened: ${checklist.title}, ${count} ${count === 1 ? 'item' : 'items'}`
}

/** Spoken when the agent creates a checklist that retires the active one. */
export const REPLACED_ANNOUNCEMENT = 'Checklist replaced'

/** What changed between two revisions of one checklist, or null when no item was added, removed or re-statused. Long lists are summarised so a single announcement stays short. */
export function describeAgentChange(previous: Checklist, next: Checklist): string | null {
  const before = new Map(previous.items.map((item) => [item.id, item]))
  const kept = new Set(next.items.map((item) => item.id))
  const changes: string[] = []
  for (const item of next.items) {
    const old = before.get(item.id)
    if (old === undefined) changes.push(`Item added: ${item.text}`)
    else if (old.status !== item.status) changes.push(`${item.text} is now ${CHECKLIST_STATUS_GLYPH[item.status].word.toLowerCase()}`)
  }
  for (const item of previous.items) if (!kept.has(item.id)) changes.push(`Item removed: ${item.text}`)
  if (changes.length === 0) return null
  return changes.length > MAX_LISTED_CHANGES ? `${changes.length} items changed` : changes.join('. ')
}

/**
 * One clock or snapshot change: the sentence to speak (null when no step turned `ran` or `missed`) and the run states to
 * pass next time. With no `before`, and for a step first seen, the states are only recorded: opening the panel on an armed
 * or long-finished run speaks nothing, and an armed run is never announced.
 */
export function followAutoRunStates(
  before: ReadonlyMap<string, AutoRunState> | null,
  items: readonly ChecklistItem[],
  now: number,
  format: (at: number) => string = formatRunTime
): { message: string | null; states: Map<string, AutoRunState> } {
  const states = autoRunStates(items, now)
  if (before === null) return { message: null, states }
  const lines: string[] = []
  for (const item of items) {
    const was = before.get(item.id)
    const is = autoRunState(item, now)
    if (was === undefined || was === is || (is !== 'ran' && is !== 'missed')) continue
    const chip = autoRunChip(item, now, format)
    if (chip !== null) lines.push(`${item.text}: ${chip.sentence}`)
  }
  return { message: lines.length === 0 ? null : lines.join('. '), states }
}
