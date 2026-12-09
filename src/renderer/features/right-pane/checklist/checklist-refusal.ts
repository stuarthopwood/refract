import { AUTO_RUN_CLEARED_CODE } from './auto-run'
import type { ItemRefusal } from '@/state/checklist-store'
import { PAST_RUN_MESSAGE } from './auto-run-input'
import { CHECKLIST_STATUS_GLYPH } from './checklist-status'

/** `item_changed` is a notice and anything else an error. A cleared scheduled run is plain text: the panel's live region already speaks it, so a status role here would read it twice. */
export const refusalTone = (refusal: ItemRefusal): 'info' | 'notice' | 'error' => (refusal.code === AUTO_RUN_CLEARED_CODE ? 'info' : refusal.code === 'item_changed' ? 'notice' : 'error')

/**
 * The line shown under a refused item. `item_changed` follows what the agent holds the item at now:
 * already complete means the developer's intent is met, anything else can be ticked again.
 * Any other refusal shows Rust's own message.
 */
export function refusalMessage(refusal: ItemRefusal): string {
  if (refusal.code === 'invalid_time_box') return 'That time box was not accepted. Check the minutes, times and dates, then try again.'
  if (refusal.code === 'invalid_alarm') return 'That alarm was not accepted. Warn me needs a whole number of minutes within the limit.'
  if (refusal.code === 'no_time_box') return 'Give this step a time box before it can run automatically.'
  if (refusal.code === 'moment_passed') return PAST_RUN_MESSAGE
  if (refusal.code !== 'item_changed') return refusal.message
  if (refusal.op === 'dependencies') return 'The agent changed this item. Check its dependencies, then try again if you still want to.'
  if (refusal.op === 'time') return 'The agent changed this item. Check its time box, then try again if you still want to.'
  if (refusal.status === undefined) return 'The agent changed this item. Check it, then try again if you still want to.'
  const untick = refusal.op === 'untick'
  if (untick ? refusal.status !== 'complete' : refusal.status === 'complete') {
    return untick ? 'The agent already reopened this item.' : 'The agent already marked this item complete.'
  }
  return `The agent changed this item to ${CHECKLIST_STATUS_GLYPH[refusal.status].word.toLowerCase()}. ${untick ? 'Untick' : 'Tick'} again if you still want it.`
}
