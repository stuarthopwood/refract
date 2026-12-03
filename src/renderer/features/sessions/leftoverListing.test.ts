import { describe, expect, it } from 'vitest'
import type { LeftoverSummary } from '../../../shared/ipc'
import { initialLeftoverListing, leftoverListingReducer } from './leftoverListing'

const summary = { generatedFolders: [], otherFiles: ['a.txt'], moreCount: 0 } as unknown as LeftoverSummary

describe('leftoverListingReducer', () => {
  it('drops the failure when Check again starts, and keeps it dropped after the re-check succeeds', () => {
    let state = leftoverListingReducer(initialLeftoverListing(null), { type: 'failed' })
    expect(state.error).toBe(true)
    state = leftoverListingReducer(state, { type: 'start' })
    expect(state.error).toBe(false)
    state = leftoverListingReducer(state, { type: 'loaded', summary })
    expect(state).toEqual({ loading: false, error: false, summary })
  })

  it('shows a failure again when the re-check itself fails', () => {
    const state = [{ type: 'failed' }, { type: 'start' }, { type: 'failed' }].reduce(
      (acc, action) => leftoverListingReducer(acc, action as never),
      initialLeftoverListing(null)
    )
    expect(state).toEqual({ loading: false, error: true, summary: null })
  })
})
