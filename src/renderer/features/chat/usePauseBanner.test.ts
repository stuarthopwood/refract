import { describe, expect, it, vi } from 'vitest'

// The hook's store and focus imports touch `window` at load; the entry builder under test needs none of them.
vi.mock('@/state', () => ({ useSessionsStore: () => undefined }))
vi.mock('@/lib/focus', () => ({ focusSessionPane: () => {} }))
vi.mock('./pauseActions', () => ({ setSessionPaused: () => Promise.resolve(true) }))

import { pauseBannerEntry } from './usePauseBanner'

describe('pauseBannerEntry', () => {
  it('builds the paused-tone region entry with Cancel pause for a Pausing Session', () => {
    const entry = pauseBannerEntry('pausing', () => {})
    expect(entry).toMatchObject({ severity: 'paused', title: 'Pausing after this turn', role: 'region', label: 'Pausing' })
    expect(entry?.actions?.map((a) => a.label)).toEqual(['Cancel pause'])
  })

  it('runs the cancel callback from the Cancel pause button', () => {
    const cancel = vi.fn()
    pauseBannerEntry('pausing', cancel)?.actions?.[0]?.onClick()
    expect(cancel).toHaveBeenCalledOnce()
  })

  it.each([undefined, 'paused'])('has no entry when the pause state is %s', (pause) => {
    expect(pauseBannerEntry(pause, () => {})).toBeNull()
  })
})
