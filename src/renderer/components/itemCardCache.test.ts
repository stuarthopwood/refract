// Issue #1950 / #610: render may read the cache but never starts a lookup; failures never stick.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ItemCard } from '../../shared/ipc-item-refs'
import { clearCardCache, lookupCard, peekCard } from './itemCardCache'
import type { ItemRefTarget } from './itemRefs'

const TARGET: ItemRefTarget = { repositoryId: 'repo-1', owner: null, repo: null, number: 7, inProject: true }
const CARD: ItemCard = {
  ownerRepo: 'me/app',
  number: 7,
  kind: 'pull-request',
  title: 'T',
  state: 'open',
  draft: false,
  url: 'https://github.com/me/app/pull/7',
  createdAt: '2026-11-01T00:00:00Z',
  authorLogin: 'me',
  avatarDataUrl: null,
  labels: [],
  baseRef: 'main',
  headRef: 'feat',
  checks: null,
  reviewState: null
}

const lookup = vi.fn()

beforeEach(() => {
  clearCardCache()
  lookup.mockReset()
  vi.stubGlobal('window', { refract: { itemRefs: { lookup } } })
})
afterEach(() => vi.unstubAllGlobals())

describe('peekCard', () => {
  it('is undefined and starts no lookup before anything was looked up', () => {
    expect(peekCard(TARGET)).toBeUndefined()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('returns the resolved card without a second lookup', async () => {
    lookup.mockResolvedValue({ ok: true, value: CARD })
    await lookupCard(TARGET)
    expect(peekCard(TARGET)).toEqual(CARD)
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('keys the cache per repository and number, so another one is a separate lookup', async () => {
    lookup.mockResolvedValue({ ok: true, value: CARD })
    await lookupCard(TARGET)
    expect(peekCard({ ...TARGET, number: 8 })).toBeUndefined()
    expect(peekCard({ ...TARGET, repositoryId: 'repo-2' })).toBeUndefined()
    await lookupCard({ ...TARGET, number: 8 })
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('is undefined for a failed lookup, which is not cached', async () => {
    lookup.mockResolvedValue({ ok: false, error: 'no access' })
    await lookupCard(TARGET)
    expect(peekCard(TARGET)).toBeUndefined()
    lookup.mockResolvedValue({ ok: true, value: CARD })
    await lookupCard(TARGET)
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('is undefined once the five-minute window has passed', async () => {
    vi.useFakeTimers()
    try {
      lookup.mockResolvedValue({ ok: true, value: CARD })
      await lookupCard(TARGET)
      vi.advanceTimersByTime(5 * 60 * 1000 + 1)
      expect(peekCard(TARGET)).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('lookupCard', () => {
  it('serves a repeat lookup inside the window from the cache, one IPC call', async () => {
    lookup.mockResolvedValue({ ok: true, value: CARD })
    await lookupCard(TARGET)
    await lookupCard(TARGET)
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('looks up again once the five-minute window has passed', async () => {
    vi.useFakeTimers()
    try {
      lookup.mockResolvedValue({ ok: true, value: CARD })
      await lookupCard(TARGET)
      vi.advanceTimersByTime(5 * 60 * 1000 + 1)
      await lookupCard(TARGET)
      expect(lookup).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('evicts the oldest entry past 200 so the cache cannot grow without bound', async () => {
    lookup.mockResolvedValue({ ok: true, value: CARD })
    for (let number = 1; number <= 201; number++) await lookupCard({ ...TARGET, number })
    expect(peekCard({ ...TARGET, number: 1 })).toBeUndefined()
    expect(peekCard({ ...TARGET, number: 201 })).toEqual(CARD)
  })

  it('keeps a recently used entry when the cap evicts', async () => {
    lookup.mockResolvedValue({ ok: true, value: CARD })
    for (let number = 1; number <= 200; number++) await lookupCard({ ...TARGET, number })
    await lookupCard({ ...TARGET, number: 1 })
    await lookupCard({ ...TARGET, number: 201 })
    expect(peekCard({ ...TARGET, number: 1 })).toEqual(CARD)
    expect(peekCard({ ...TARGET, number: 2 })).toBeUndefined()
  })

  it('resolves null, never rejects, when the IPC call throws', async () => {
    lookup.mockRejectedValue(new Error('ipc down'))
    await expect(lookupCard(TARGET)).resolves.toBeNull()
    expect(peekCard(TARGET)).toBeUndefined()
  })

  it('should resolve null without an IPC call for a reference with no Project', async () => {
    const noProject: ItemRefTarget = { repositoryId: null, owner: 'other', repo: 'lib', number: 7, inProject: false }
    await expect(lookupCard(noProject)).resolves.toBeNull()
    expect(peekCard(noProject)).toBeUndefined()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('lets a slow failure not delete the entry that replaced it', async () => {
    vi.useFakeTimers()
    try {
      let failSlow: (value: { ok: false; error: string }) => void = () => {}
      lookup.mockReturnValueOnce(new Promise((resolve) => (failSlow = resolve)))
      const first = lookupCard(TARGET)
      vi.advanceTimersByTime(5 * 60 * 1000 + 1)
      lookup.mockResolvedValueOnce({ ok: true, value: CARD })
      await lookupCard(TARGET)
      failSlow({ ok: false, error: 'late' })
      await first
      expect(peekCard(TARGET)).toEqual(CARD)
    } finally {
      vi.useRealTimers()
    }
  })
})
