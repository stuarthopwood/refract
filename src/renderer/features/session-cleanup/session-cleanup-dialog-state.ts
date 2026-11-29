// The Clean up now dialog as a pure state machine (#476, FR-274, FR-277): closed, loading the dry-run
// listing, ready (rows ticked or not), running the confirmed run, then done with the summary.
import type { CleanupPlan, CleanupSummary } from '../../../shared/session-cleanup'

export type CleanupDialogState =
  | { phase: 'closed' }
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; plan: CleanupPlan; unticked: string[]; error: string | null }
  | { phase: 'running'; plan: CleanupPlan; unticked: string[] }
  | { phase: 'done'; summary: CleanupSummary }

export type CleanupDialogAction =
  | { type: 'open' }
  | { type: 'loaded'; plan: CleanupPlan }
  | { type: 'load-failed'; message: string }
  | { type: 'toggle'; id: string }
  | { type: 'run' }
  | { type: 'run-failed'; message: string }
  | { type: 'ran'; summary: CleanupSummary }
  | { type: 'close' }

export const CLOSED: CleanupDialogState = { phase: 'closed' }

export function cleanupDialogReducer(state: CleanupDialogState, action: CleanupDialogAction): CleanupDialogState {
  switch (action.type) {
    case 'open':
      return { phase: 'loading' }
    case 'loaded':
      return state.phase === 'loading' ? { phase: 'ready', plan: action.plan, unticked: [], error: null } : state
    case 'load-failed':
      return state.phase === 'loading' ? { phase: 'error', message: action.message } : state
    case 'toggle':
      if (state.phase !== 'ready') return state
      return { ...state, unticked: state.unticked.includes(action.id) ? state.unticked.filter((id) => id !== action.id) : [...state.unticked, action.id] }
    case 'run':
      return state.phase === 'ready' ? { phase: 'running', plan: state.plan, unticked: state.unticked } : state
    case 'run-failed':
      return state.phase === 'running' ? { phase: 'ready', plan: state.plan, unticked: state.unticked, error: action.message } : state
    case 'ran':
      return state.phase === 'running' ? { phase: 'done', summary: action.summary } : state
    case 'close':
      return CLOSED
  }
}
