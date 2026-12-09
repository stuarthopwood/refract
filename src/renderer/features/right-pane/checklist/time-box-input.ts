import { CHECKLIST_CAPS, type Alarm, type ChecklistItem } from '../../../../shared/checklist'
import type { TimeBoxInput } from '../../../../shared/ipc-checklist'

export type TimeBoxKind = 'none' | 'duration' | 'due' | 'window'

/** What the form holds while the developer types: text, so a half-typed value is never lost. */
export interface TimeBoxDraft {
  kind: TimeBoxKind
  minutes: string
  dueDate: string
  dueTime: string
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  bell: boolean
  warn: string
}

/** What a save sends: the box, and the bell stored explicitly whenever there is a box. */
export interface TimeBoxChange {
  timeBox: TimeBoxInput
  alarm?: Alarm
}

export type TimeBoxResolution = { ok: true; change: TimeBoxChange } | { ok: false; message: string }

const pad = (n: number): string => String(n).padStart(2, '0')

export function localParts(iso: string | undefined): { date: string; time: string } {
  const parsed = iso === undefined ? Number.NaN : Date.parse(iso)
  if (Number.isNaN(parsed)) return { date: '', time: '' }
  const at = new Date(parsed)
  return { date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, time: `${pad(at.getHours())}:${pad(at.getMinutes())}` }
}

/** The bell as the item holds it; a box not yet set follows who made the step. */
export function bellOf(item: ChecklistItem): { on: boolean; warn: number } {
  return { on: item.alarm?.on ?? item.createdBy === 'developer', warn: item.alarm?.warnMinutes ?? CHECKLIST_CAPS.defaultWarnMinutes }
}

/** The row's bell belongs on a timed step that is still open: a complete step's alarm is cancelled, so there is nothing to toggle. */
export function showsBell(item: ChecklistItem): boolean {
  return item.timeBox !== undefined && item.status !== 'complete'
}

/** What a bell press sends: the opposite state, with the warning time the step already has. */
export function toggledAlarm(item: ChecklistItem): Alarm {
  const bell = bellOf(item)
  return { on: !bell.on, warnMinutes: bell.warn }
}

/** The form's starting values from the step's stored box and bell, in the local time zone. */
export function draftFromItem(item: ChecklistItem): TimeBoxDraft {
  const box = item.timeBox
  const bell = bellOf(item)
  const due = localParts(box?.kind === 'due' ? box.at : undefined)
  const start = localParts(box?.kind === 'window' ? box.start : undefined)
  const end = localParts(box?.kind === 'window' ? box.end : undefined)
  return {
    kind: box?.kind ?? 'none',
    minutes: box?.kind === 'duration' ? String(box.minutes) : '',
    dueDate: due.date,
    dueTime: due.time,
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
    bell: bell.on,
    warn: String(bell.warn)
  }
}

/**
 * A local clock time and optional date as an instant. With no date a bare "14:30" is its next occurrence after
 * `after`; with a date it is exactly that moment. Null when the date does not exist.
 */
export function localInstant(date: string, time: string, after: number): number | null {
  const clock = /^(\d{2}):(\d{2})$/.exec(time)
  if (clock === null) return null
  const hour = Number(clock[1])
  const minute = Number(clock[2])
  if (date === '') {
    const base = new Date(after)
    const today = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute)
    // Calendar arithmetic, not +24 h, so the next occurrence stays at the same clock time across a DST change.
    return today.getTime() > after ? today.getTime() : new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, hour, minute).getTime()
  }
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (parts === null) return null
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])]
  const at = new Date(year, month - 1, day, hour, minute)
  return at.getMonth() === month - 1 && at.getDate() === day ? at.getTime() : null
}

export const wire = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

function wholeNumber(text: string): number | null {
  return /^\d+$/.test(text.trim()) ? Number(text) : null
}

function resolveBell(draft: TimeBoxDraft): { alarm: Alarm } | { message: string } {
  const warn = wholeNumber(draft.warn)
  if (warn === null || warn > CHECKLIST_CAPS.maxWarnMinutes) {
    return { message: `Warn me needs a whole number of minutes from 0 to ${CHECKLIST_CAPS.maxWarnMinutes}.` }
  }
  return { alarm: { on: draft.bell, warnMinutes: warn } }
}

/**
 * The form's answer as the change to send, or the sentence that says what to fix. Nothing is sent for an invalid
 * entry. `now` anchors a bare clock time's next occurrence.
 */
export function resolveTimeBox(draft: TimeBoxDraft, now: number): TimeBoxResolution {
  if (draft.kind === 'none') return { ok: true, change: { timeBox: { kind: 'none' } } }
  const bell = resolveBell(draft)
  if ('message' in bell) return { ok: false, message: bell.message }
  const withBell = (timeBox: TimeBoxInput): TimeBoxResolution => ({ ok: true, change: { timeBox, alarm: bell.alarm } })

  if (draft.kind === 'duration') {
    const minutes = wholeNumber(draft.minutes)
    if (minutes === null || minutes < 1 || minutes > CHECKLIST_CAPS.maxDurationMinutes) {
      return { ok: false, message: `A duration needs a whole number of minutes from 1 to ${CHECKLIST_CAPS.maxDurationMinutes}.` }
    }
    return withBell({ kind: 'duration', minutes })
  }
  if (draft.kind === 'due') {
    const at = localInstant(draft.dueDate, draft.dueTime, now)
    return at === null ? { ok: false, message: 'Enter the due time as HH:MM, and a date that exists as YYYY-MM-DD or leave it empty.' } : withBell({ kind: 'due', at: wire(at) })
  }
  const start = localInstant(draft.startDate, draft.startTime, now)
  if (start === null) return { ok: false, message: 'Enter the start time as HH:MM, and a date that exists as YYYY-MM-DD or leave it empty.' }
  const end = localInstant(draft.endDate, draft.endTime, start)
  if (end === null) return { ok: false, message: 'Enter the end time as HH:MM, and a date that exists as YYYY-MM-DD or leave it empty.' }
  if (end <= start) return { ok: false, message: 'The window must end after it starts.' }
  return withBell({ kind: 'window', start: wire(start), end: wire(end) })
}
