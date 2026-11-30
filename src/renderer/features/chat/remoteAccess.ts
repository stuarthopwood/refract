import type { SessionSummaryFields } from '../../../shared/ipc'

/** The header's gate: the Remote access button is absent, not disabled, unless omp reports a collab host (FR-341). */
export function showRemoteAccess(state: Pick<SessionSummaryFields, 'collabHostAvailable'>): boolean {
  return state.collabHostAvailable === true
}
