import type { LeftoverSummary } from '../../../shared/ipc'

export interface LeftoverListing {
  loading: boolean
  error: boolean
  summary: LeftoverSummary | null
}

export type LeftoverListingAction =
  | { type: 'seed'; summary: LeftoverSummary | null }
  | { type: 'start' }
  | { type: 'loaded'; summary: LeftoverSummary }
  | { type: 'failed' }

export const initialLeftoverListing = (summary: LeftoverSummary | null): LeftoverListing => ({ loading: false, error: false, summary })

/** A new listing attempt clears the previous failure, so the failure text only ever describes the current attempt. */
export function leftoverListingReducer(state: LeftoverListing, action: LeftoverListingAction): LeftoverListing {
  switch (action.type) {
    case 'seed':
      return { loading: false, error: false, summary: action.summary }
    case 'start':
      return { ...state, loading: true, error: false }
    case 'loaded':
      return { loading: false, error: false, summary: action.summary }
    case 'failed':
      return { loading: false, error: true, summary: null }
  }
}
