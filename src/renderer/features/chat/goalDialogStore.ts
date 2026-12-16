import { create } from 'zustand'

interface GoalDialogStore {
  /** The Session whose objective dialog is open, or null. One at a time: the dialog is modal. */
  askingSessionId: string | null
  /** Where focus goes when the dialog closes; unset means the merged mode pill. */
  returnFocus: (() => void) | null
  ask(sessionId: string, returnFocus?: () => void): void
  close(): void
}

/** Lives outside the pills so the Goal choice in the merged menu can open the dialog while the Goal pill is hidden. */
export const useGoalDialogStore = create<GoalDialogStore>((set) => ({
  askingSessionId: null,
  returnFocus: null,
  ask: (sessionId, returnFocus) => set({ askingSessionId: sessionId, returnFocus: returnFocus ?? null }),
  close: () => set({ askingSessionId: null })
}))

/** Opens the "Set a goal" dialog for a Session. */
export function askForGoalObjective(sessionId: string, returnFocus?: () => void): void {
  useGoalDialogStore.getState().ask(sessionId, returnFocus)
}
