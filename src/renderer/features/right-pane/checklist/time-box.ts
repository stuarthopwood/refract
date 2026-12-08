import { CHECKLIST_CAPS, type ChecklistItem } from '../../../../shared/checklist'
import { exactMinutesTitle, formatDuration } from './duration-format'

/** Where a step stands against its time box, derived from the item and `now`, never stored. */
export type TimeState = 'none' | 'not_started' | 'starts_in' | 'running' | 'warning' | 'overdue' | 'done'

const MINUTE_MS = 60_000

function instant(value: string | undefined): number | null {
  if (value === undefined) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

/** The instant the box ends: a duration only counts while the step runs; a window ends at `end`. */
export function dueAt(item: ChecklistItem): number | null {
  const box = item.timeBox
  if (box === undefined) return null
  if (box.kind === 'due') return instant(box.at)
  if (box.kind === 'window') return instant(box.end)
  const started = instant(item.startedAt)
  if (item.status !== 'in_progress' || started === null) return null
  return started + box.minutes * MINUTE_MS
}

function boxStart(item: ChecklistItem): number | null {
  const box = item.timeBox
  if (box?.kind === 'window') return instant(box.start)
  if (box?.kind === 'duration') return instant(item.startedAt)
  return null
}

/** The instant the chip turns amber: due minus the warning, never before the box's own start; null for a warning of 0. */
export function warnAt(item: ChecklistItem): number | null {
  const due = dueAt(item)
  if (due === null) return null
  const minutes = item.alarm?.warnMinutes ?? CHECKLIST_CAPS.defaultWarnMinutes
  if (minutes <= 0) return null
  const start = boxStart(item)
  const at = due - minutes * MINUTE_MS
  return start === null ? at : Math.max(at, start)
}

/** Seconds from `startedAt` to `completedAt`; null unless the step was both started and completed. */
export function timeTakenSeconds(item: ChecklistItem): number | null {
  const started = instant(item.startedAt)
  const completed = instant(item.completedAt)
  if (started === null || completed === null || completed < started) return null
  return Math.round((completed - started) / 1000)
}

/** A `now` before a stamp counts as the stamp itself, so a clock moved back never shows negative time. */
export function timeState(item: ChecklistItem, now: number): TimeState {
  const box = item.timeBox
  if (box === undefined) return 'none'
  if (item.status === 'complete') return 'done'
  const due = dueAt(item)
  if (due === null) return 'not_started'
  const start = boxStart(item)
  if (box.kind === 'window' && start !== null && now < start) return 'starts_in'
  const effective = box.kind === 'duration' && start !== null ? Math.max(now, start) : now
  if (effective >= due) return 'overdue'
  const warn = warnAt(item)
  return warn !== null && effective >= warn ? 'warning' : 'running'
}

const minutesLeft = (ms: number): number => Math.max(1, Math.ceil(ms / MINUTE_MS))
const minutesPast = (ms: number): number => Math.floor(ms / MINUTE_MS)

function takenLabel(item: ChecklistItem): string | null {
  const seconds = timeTakenSeconds(item)
  if (seconds === null) return null
  const taken = Math.round(seconds / 60)
  const box = item.timeBox
  if (box?.kind === 'duration') {
    return taken <= box.minutes ? `Took ${formatDuration(taken)} of ${formatDuration(box.minutes)}` : `Took ${formatDuration(taken)}, ${formatDuration(taken - box.minutes)} over`
  }
  const due = dueAt(item)
  const completed = instant(item.completedAt)
  if (due !== null && completed !== null && completed > due) {
    return `Took ${formatDuration(taken)}, ${formatDuration(minutesPast(completed - due))} over`
  }
  return `Took ${formatDuration(taken)}`
}

interface TimeFigure {
  minutes: number
  kind: 'overdue' | 'left'
  /** Wraps the formatted duration in the chip's words. */
  say: (duration: string) => string
}

function timeFigure(item: ChecklistItem, now: number): TimeFigure | null {
  const state = timeState(item, now)
  if (state === 'none' || state === 'done') return null
  if (state === 'not_started') return item.timeBox?.kind === 'duration' ? { minutes: item.timeBox.minutes, kind: 'left', say: (duration) => duration } : null
  const due = dueAt(item)
  if (due === null) return null
  if (state === 'overdue') return { minutes: minutesPast(now - due), kind: 'overdue', say: (duration) => `Overdue ${duration}` }
  if (state === 'starts_in') return { minutes: minutesLeft((boxStart(item) ?? now) - now), kind: 'left', say: (duration) => `Starts in ${duration}` }
  const left = minutesLeft(due - Math.max(now, boxStart(item) ?? now))
  return { minutes: left, kind: 'left', say: (duration) => (item.timeBox?.kind === 'window' ? `Ends in ${duration}` : `${duration} left`) }
}

/** The chip's words, or null when the step has nothing to say about time. */
export function timeLabel(item: ChecklistItem, now: number): string | null {
  if (item.status === 'complete') return takenLabel(item)
  const figure = timeFigure(item, now)
  return figure === null ? null : figure.say(formatDuration(figure.minutes))
}

/** The chip's tooltip with the exact minutes; null whenever the chip has no words. */
export function timeTitle(item: ChecklistItem, now: number): string | null {
  if (item.status === 'complete') return null
  const figure = timeFigure(item, now)
  return figure === null ? null : exactMinutesTitle(figure.minutes, figure.kind)
}

/** Whether the step is timed, unfinished and past its due instant. */
export function isOverdue(item: ChecklistItem, now: number): boolean {
  return item.status !== 'complete' && timeState(item, now) === 'overdue'
}

/** How many steps are overdue at `now`: the figure the rail badge shows. */
export function overdueCount(items: readonly ChecklistItem[], now: number): number {
  let count = 0
  for (const item of items) if (isOverdue(item, now)) count += 1
  return count
}

/** Milliseconds until this step's next state change (start, warning or due), or null when none is ahead. */
export function msToNextChange(item: ChecklistItem, now: number): number | null {
  if (item.status === 'complete' || item.timeBox === undefined) return null
  const ahead = [boxStart(item), warnAt(item), dueAt(item)].filter((at): at is number => at !== null && at > now)
  return ahead.length === 0 ? null : Math.min(...ahead) - now
}
