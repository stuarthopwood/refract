import { create } from 'zustand'

/** The one shared `now` every time chip reads (FR-646), so a single timer ticks them all. */
export const useChecklistClockStore = create<{ now: number }>(() => ({ now: Date.now() }))
