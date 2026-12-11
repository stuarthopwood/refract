import { useEffect, useRef, useState } from 'react'
import { useChecklistClockStore } from '@/state/checklist-clock'
import { selectSessionChecklist, useChecklistStore, type ChecklistAnnouncement } from '@/state/checklist-store'
import { autoRunState } from './auto-run'
import { followAutoRunStates } from './checklist-announcements'
import { followTimeStates, timeStatesKey } from './checklist-time-announcements'
import type { TimeState } from './time-box'
import type { AutoRunState } from '../../../../shared/checklist'

/** How old a line may be and still count as news; the panel mounts a moment after the update that opened it. */
export const ANNOUNCEMENT_FRESH_MS = 2000

/** What the live region shows; `serial` changes on every line so an identical sentence is read again. */
export interface AnnouncerLine {
  message: string
  serial: number
}

export const SILENT_LINE: AnnouncerLine = { message: '', serial: 0 }

/** The line after a taken announcement; unchanged when there is none or it is too old to be news. */
export function nextLine(line: AnnouncerLine, announcement: ChecklistAnnouncement | null, now: number): AnnouncerLine {
  if (announcement === null || now - announcement.at > ANNOUNCEMENT_FRESH_MS) return line
  return { message: announcement.message, serial: line.serial + 1 }
}

/** Drains the Session's announcements, and the time states the shared clock moves into, into a line for a mounted polite live region. */
export function useChecklistAnnouncer(sessionId: string | null): AnnouncerLine {
  const pending = useChecklistStore((state) => selectSessionChecklist(state, sessionId).announcement)
  const items = useChecklistStore((state) => selectSessionChecklist(state, sessionId).checklist?.items)
  // The key, not `now`: the effect needs the clock only when a step has entered another state, so a tick that moves none leaves the panel alone.
  const statesKey = useChecklistClockStore((state) => (items === undefined ? '' : timeStatesKey(items, state.now)))
  // The same for scheduled runs: the clock flips an armed run to missed, and a snapshot moves it to ran.
  const runStatesKey = useChecklistClockStore((state) => (items === undefined ? '' : items.map((item) => autoRunState(item, state.now)).join()))
  const [line, setLine] = useState(SILENT_LINE)
  const seenStates = useRef<ReadonlyMap<string, TimeState> | null>(null)
  const seenRunStates = useRef<ReadonlyMap<string, AutoRunState> | null>(null)
  useEffect(() => {
    if (sessionId === null || pending === null) return
    // Taking is the source of truth: a repeated effect run finds nothing left to say.
    const taken = useChecklistStore.getState().takeAnnouncement(sessionId)
    if (taken !== null) setLine((previous) => nextLine(previous, taken, Date.now()))
  }, [pending, sessionId])
  // A line from another Session must not linger in this one's live region.
  useEffect(() => {
    setLine(SILENT_LINE)
    seenStates.current = null
    seenRunStates.current = null
  }, [sessionId])
  useEffect(() => {
    if (items === undefined) return
    // The wall clock, not the store's `now`: the store may still hold the instant before the panel opened, which would read old alarms as news.
    const followed = followTimeStates(seenStates.current, items, Date.now())
    seenStates.current = followed.states
    const { message } = followed
    if (message !== null) setLine((previous) => ({ message, serial: previous.serial + 1 }))
  }, [items, statesKey, sessionId])
  useEffect(() => {
    if (items === undefined) return
    const followed = followAutoRunStates(seenRunStates.current, items, Date.now())
    seenRunStates.current = followed.states
    const { message } = followed
    if (message !== null) setLine((previous) => ({ message, serial: previous.serial + 1 }))
  }, [items, runStatesKey, sessionId])
  return line
}
