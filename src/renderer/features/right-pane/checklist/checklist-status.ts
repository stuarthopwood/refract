import { CircleAlertIcon, CircleArrowRightIcon, CircleDotIcon, CircleIcon, type LucideProps } from 'lucide-react'
import type { ComponentType } from 'react'
import type { ChecklistItem, ItemStatus } from '../../../../shared/checklist'
import { COMPLETE_LOOK } from '@/components/NodeStatusIcon'
import { autoRunState, runInstant } from './auto-run'

/** What a Checklist item status looks like: an icon, a colour class and a word; `showWord` says whether the word is visible or screen-reader-only. */
export interface ChecklistStatusGlyph {
  Icon: ComponentType<LucideProps>
  className: string
  word: string
  showWord: boolean
}

// Feature-local on purpose: a Checklist item is not a Todo task, so `TodoTree`'s map is not shared.
// `complete` and `in_progress` share a colour in dark presets, so their icon shape and word must differ.
// A complete item's circle-check is `COMPLETE_LOOK` (the Graph's too); the row shows it in the tick slot, never again beside the status text.
export const CHECKLIST_STATUS_GLYPH: Record<ItemStatus, ChecklistStatusGlyph> = {
  upcoming: { Icon: CircleIcon, className: 'text-muted-foreground', word: 'Upcoming', showWord: false },
  next: { Icon: CircleArrowRightIcon, className: 'text-accent-text', word: 'Next', showWord: true },
  in_progress: { Icon: CircleDotIcon, className: 'text-state-working', word: 'In progress', showWord: true },
  blocked: { Icon: CircleAlertIcon, className: 'text-severity-warning', word: 'Blocked', showWord: true },
  complete: { ...COMPLETE_LOOK, word: 'Complete', showWord: false }
}

/** The step's run chip: words that stand alone without colour, and the sentence the row's accessible name carries after a comma. */
export interface AutoRunChip {
  state: 'armed' | 'ran' | 'missed'
  /** The visible chip text: "Runs at 14:00", "Ran 14:00" or "Missed". */
  text: string
  /** The same news as a sentence: "runs automatically at 14:00". The row name appends it as `, ${sentence}`. */
  sentence: string
}

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

/** A clock time in the user's own format. */
export const formatRunTime = (at: number): string => TIME_FORMAT.format(at)

/** The run chip for a step at `now`, or null when it has no run. `format` is for the moment shown; tests pass a fixed one. */
export function autoRunChip(item: ChecklistItem, now: number, format: (at: number) => string = formatRunTime): AutoRunChip | null {
  const state = autoRunState(item, now)
  if (state === 'off') return null
  if (state === 'missed') return { state, text: 'Missed', sentence: 'missed, Run now available' }
  const instant = runInstant(item)
  const at = instant === null ? null : format(instant)
  if (state === 'ran') return { state, text: at === null ? 'Ran' : `Ran ${at}`, sentence: at === null ? 'ran automatically' : `ran automatically at ${at}` }
  return { state, text: at === null ? 'Runs automatically' : `Runs at ${at}`, sentence: at === null ? 'runs automatically' : `runs automatically at ${at}` }
}
