import { beforeEach, describe, expect, it, vi } from 'vitest'

// The hook's store import touches `window` at load; the builders under test need only the two mocked collaborators.
const { focusSessionPane, setSessionPaused } = vi.hoisted(() => ({ focusSessionPane: vi.fn(), setSessionPaused: vi.fn() }))
vi.mock('@/state', () => ({ useSessionsStore: () => undefined }))
vi.mock('@/lib/focus', () => ({ focusSessionPane }))
vi.mock('./pauseActions', () => ({ setSessionPaused }))

import { cancelPause, pauseBannerEntry } from './usePauseBanner'

describe('pauseBannerEntry', () => {
  it('builds the paused-tone region entry with a ghost Cancel pause for a Pausing Session', () => {
    const entry = pauseBannerEntry('pausing', () => {})
    expect(entry).toMatchObject({ severity: 'paused', title: 'Pausing after this turn', role: 'region', label: 'Pausing' })
    expect(entry?.actions?.map((a) => [a.label, a.variant])).toEqual([['Cancel pause', 'ghost']])
  })

  it('overrides both the light and the dark ghost hover fill with one that differs from the paused frame', () => {
    const className = pauseBannerEntry('pausing', () => {})?.actions?.[0]?.className ?? ''
    // `--accent` equals `--muted` (the frame) in every theme, and the ghost's `dark:hover:` fill outranks a plain `hover:` one.
    expect(className).toContain('hover:bg-background')
    expect(className).toContain('dark:hover:bg-background')
    expect(className).not.toMatch(/bg-(accent|muted)/)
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

describe('cancelPause', () => {
  beforeEach(() => {
    focusSessionPane.mockClear()
    setSessionPaused.mockReset()
  })

  it('un-pauses the Session and moves focus to its pane once the pause is cancelled', async () => {
    setSessionPaused.mockResolvedValue(true)
    await cancelPause('s1')
    expect(setSessionPaused).toHaveBeenCalledWith('s1', false)
    expect(focusSessionPane).toHaveBeenCalledWith('s1')
  })

  it('leaves focus alone when the cancel did not go through', async () => {
    setSessionPaused.mockResolvedValue(false)
    await cancelPause('s1')
    expect(focusSessionPane).not.toHaveBeenCalled()
  })
})
