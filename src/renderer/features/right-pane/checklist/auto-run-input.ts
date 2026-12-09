import type { AutoRun, AutoRunWhen, ChecklistItem } from '../../../../shared/checklist'
import { showsRunWithAgent } from './item-controls'
import { localInstant, localParts, wire } from './time-box-input'

export const PAST_RUN_MESSAGE = 'That time has passed. Use Run with agent to start the step now.'

const WHEN_LABEL: Readonly<Record<AutoRunWhen, string>> = {
  due: 'Due time',
  windowStart: 'Window start',
  at: 'Set time'
}

/** What the form holds for a step's scheduled run: text, so a half-typed time is never lost. */
export interface AutoRunDraft {
  on: boolean
  when: AutoRunWhen
  date: string
  time: string
}

export type AutoRunResolution = { ok: true; autoRun: AutoRun | null } | { ok: false; message: string }

/** Only a step the agent can do, that the developer has not kept, and that has a time box to run against. */
export const showsAutoRun = (item: ChecklistItem): boolean => showsRunWithAgent(item) && item.timeBox !== undefined

/** What the polite region says when the run switch is used: the new state, why a change made during a save was not taken, or that a refused turn-off left the run on. */
export function autoRunToggleAnnouncement(itemText: string, change: 'on' | 'off' | 'kept' | 'saving'): string {
  if (change === 'saving') return `Still saving the scheduled run for ${itemText}; try again in a moment`
  if (change === 'kept') return `Could not turn off the scheduled run for ${itemText}; it stays on`
  return change === 'on' ? `Scheduled run on for ${itemText}; choose when, then save` : `Scheduled run turned off for ${itemText}`
}

/** The moments a run may wait for, by the step's saved time box: a duration box has no fixed instant, so only a set time fits. */
export function autoRunChoices(item: ChecklistItem): readonly { value: AutoRunWhen; label: string }[] {
  const kind = item.timeBox?.kind
  const offered: readonly AutoRunWhen[] = kind === 'window' ? ['due', 'windowStart', 'at'] : kind === 'due' ? ['due', 'at'] : kind === 'duration' ? ['at'] : []
  return offered.map((value) => ({ value, label: WHEN_LABEL[value] }))
}

/** The form's starting values from the step's armed run, or its first choice while off. */
export function draftFromAutoRun(item: ChecklistItem): AutoRunDraft {
  const choices = autoRunChoices(item)
  const run = item.autoRun
  const when = run !== undefined && choices.some((choice) => choice.value === run.when) ? run.when : (choices[0]?.value ?? 'at')
  const at = localParts(run?.when === 'at' ? run.at : undefined)
  return { on: run !== undefined, when, date: at.date, time: at.time }
}

/**
 * The form's answer as the run to send (`null` turns it off), or the sentence that says what to fix. A set time that
 * is not in the future is refused here, so it never reaches the bridge; `now` anchors a bare clock time's next occurrence.
 */
export function resolveAutoRun(draft: AutoRunDraft, now: number): AutoRunResolution {
  if (!draft.on) return { ok: true, autoRun: null }
  if (draft.when !== 'at') return { ok: true, autoRun: { when: draft.when } }
  const at = localInstant(draft.date, draft.time, now)
  if (at === null) return { ok: false, message: 'Enter the run time as HH:MM, and a date that exists as YYYY-MM-DD or leave it empty.' }
  if (at <= now) return { ok: false, message: PAST_RUN_MESSAGE }
  return { ok: true, autoRun: { when: 'at', at: wire(at) } }
}
