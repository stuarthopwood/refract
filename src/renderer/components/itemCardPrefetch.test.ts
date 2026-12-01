// Issue #1947: cards arrive from idle prefetch and refresh-on-open without the hover ever waiting on a
// pending state; the queue and the prefetched-message memory stay bounded.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ItemCard } from '../../shared/ipc-item-refs'
import {
  cardKeyOf,
  clearCardCache,
  hasPrefetched,
  lookupCard,
  markPrefetched,
  peekCard,
  peekCardByKey,
  prefetchCards,
  refreshCard,
  subscribeCard
} from './itemCardCache'
import type { ItemRefTarget } from './itemRefs'

const REFRESH_FLOOR_MS = 10 * 1000
const FIVE_MINUTES_MS = 5 * 60 * 1000

function target(number: number, repositoryId = 'repo-1'): ItemRefTarget {
  return { repositoryId, owner: null, repo: null, number, inProject: true }
}

function noProject(number: number): ItemRefTarget {
  return { repositoryId: null, owner: 'other', repo: 'lib', number, inProject: false }
}

function cardOf(number: number, title = `Card ${number}`): ItemCard {
  return {
    ownerRepo: 'me/app',
    number,
    kind: 'issue',
    title,
    state: 'open',
    draft: false,
    url: `https://github.com/me/app/issues/${number}`,
    createdAt: '2026-11-01T00:00:00Z',
    authorLogin: 'me',
    avatarDataUrl: null,
    labels: [],
    baseRef: null,
    headRef: null,
    checks: null,
    reviewState: null
  }
}

type Reply<T> = { ok: true; value: T } | { ok: false; error: string }

interface Deferred<T> {
  promise: Promise<Reply<T>>
  resolve: (reply: Reply<T>) => void
}

// The web tsconfig's lib has no `Promise.withResolvers`.
function deferred<T>(): Deferred<T> {
  let resolve: (reply: Reply<T>) => void = () => {}
  const promise = new Promise<Reply<T>>((done) => (resolve = done))
  return { promise, resolve }
}

const lookup = vi.fn()
const lookupMany = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  clearCardCache()
  lookup.mockReset()
  lookupMany.mockReset()
  vi.stubGlobal('window', { refract: { itemRefs: { lookup, lookupMany } } })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function cachedCard(number: number): Promise<void> {
  lookup.mockResolvedValueOnce({ ok: true, value: cardOf(number) })
  await lookupCard(target(number))
}

describe('cardKeyOf and peekCardByKey', () => {
  it('has no key for a reference without a Project', () => {
    expect(cardKeyOf(noProject(1))).toBeNull()
  })

  it('keys a reference by Project, named repository and number', () => {
    const keys = [
      cardKeyOf(target(1)),
      cardKeyOf(target(2)),
      cardKeyOf(target(1, 'repo-2')),
      cardKeyOf({ repositoryId: 'repo-1', owner: 'other', repo: 'lib', number: 1, inProject: false })
    ]
    expect(new Set(keys).size).toBe(4)
  })

  it('reads the cached card by key and nothing for an unknown key', async () => {
    await cachedCard(1)
    expect(peekCardByKey(cardKeyOf(target(1)) ?? '')).toEqual(cardOf(1))
    expect(peekCardByKey(cardKeyOf(target(2)) ?? '')).toBeUndefined()
  })
})

describe('subscribeCard', () => {
  it('runs only the listeners of the key whose card arrived', async () => {
    const arrived = vi.fn()
    const other = vi.fn()
    subscribeCard(cardKeyOf(target(1)) ?? '', arrived)
    subscribeCard(cardKeyOf(target(2)) ?? '', other)
    await cachedCard(1)
    expect(arrived).toHaveBeenCalledTimes(1)
    expect(other).not.toHaveBeenCalled()
  })

  it('stops notifying once unsubscribed', async () => {
    const listener = vi.fn()
    const unsubscribe = subscribeCard(cardKeyOf(target(1)) ?? '', listener)
    unsubscribe()
    await cachedCard(1)
    expect(listener).not.toHaveBeenCalled()
  })

  it('still runs the next listener when one unsubscribes itself while being notified', async () => {
    const key = cardKeyOf(target(1)) ?? ''
    const second = vi.fn()
    const unsubscribeFirst = subscribeCard(key, () => unsubscribeFirst())
    subscribeCard(key, second)
    await cachedCard(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('does not notify for a lookup that failed', async () => {
    const listener = vi.fn()
    subscribeCard(cardKeyOf(target(1)) ?? '', listener)
    lookup.mockResolvedValueOnce({ ok: false, error: 'no access' })
    await lookupCard(target(1))
    await vi.runAllTimersAsync()
    expect(listener).not.toHaveBeenCalled()
  })

  it('notifies when a refresh replaces the card', async () => {
    await cachedCard(1)
    const listener = vi.fn()
    subscribeCard(cardKeyOf(target(1)) ?? '', listener)
    vi.advanceTimersByTime(REFRESH_FLOOR_MS)
    lookup.mockResolvedValueOnce({ ok: true, value: cardOf(1, 'Renamed') })
    await refreshCard(target(1))
    expect(listener).toHaveBeenCalledTimes(1)
    expect(peekCard(target(1))?.title).toBe('Renamed')
  })
})

describe('refreshCard', () => {
  it('does nothing for a reference that was never looked up', async () => {
    await expect(refreshCard(target(1))).resolves.toBeNull()
    await expect(refreshCard(noProject(2))).resolves.toBeNull()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('leaves a card younger than ten seconds alone and refreshes it at ten', async () => {
    await cachedCard(1)
    vi.advanceTimersByTime(REFRESH_FLOOR_MS - 1)
    await expect(refreshCard(target(1))).resolves.toBeNull()
    expect(lookup).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1)
    lookup.mockResolvedValueOnce({ ok: true, value: cardOf(1, 'Fresh') })
    await expect(refreshCard(target(1))).resolves.toEqual(cardOf(1, 'Fresh'))
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('does not refresh a card whose five minutes are up', async () => {
    await cachedCard(1)
    vi.advanceTimersByTime(FIVE_MINUTES_MS + 1)
    await expect(refreshCard(target(1))).resolves.toBeNull()
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('keeps showing the cached card, without a pending state, while the refresh is in flight', async () => {
    await cachedCard(1)
    vi.advanceTimersByTime(REFRESH_FLOOR_MS)
    const pending = deferred<ItemCard>()
    lookup.mockReturnValueOnce(pending.promise)

    const refreshing = refreshCard(target(1))

    expect(peekCard(target(1))).toEqual(cardOf(1))
    await expect(lookupCard(target(1))).resolves.toEqual(cardOf(1))
    expect(lookup).toHaveBeenCalledTimes(2)
    pending.resolve({ ok: true, value: cardOf(1, 'Fresh') })
    await refreshing
    expect(peekCard(target(1))?.title).toBe('Fresh')
    await expect(lookupCard(target(1))).resolves.toEqual(cardOf(1, 'Fresh'))
  })

  it('shares one lookup between callers while a refresh is in flight', async () => {
    await cachedCard(1)
    vi.advanceTimersByTime(REFRESH_FLOOR_MS)
    const pending = deferred<ItemCard>()
    lookup.mockReturnValueOnce(pending.promise)

    const first = refreshCard(target(1))
    const second = refreshCard(target(1))
    pending.resolve({ ok: true, value: cardOf(1, 'Fresh') })

    await expect(Promise.all([first, second])).resolves.toEqual([cardOf(1, 'Fresh'), cardOf(1, 'Fresh')])
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('keeps the stale card after a failed refresh and tries again on the next open', async () => {
    await cachedCard(1)
    vi.advanceTimersByTime(REFRESH_FLOOR_MS)
    lookup.mockResolvedValueOnce({ ok: false, error: 'offline' })
    await expect(refreshCard(target(1))).resolves.toBeNull()
    lookup.mockRejectedValueOnce(new Error('ipc down'))
    await expect(refreshCard(target(1))).resolves.toBeNull()
    expect(peekCard(target(1))).toEqual(cardOf(1))

    lookup.mockResolvedValueOnce({ ok: true, value: cardOf(1, 'Fresh') })
    await expect(refreshCard(target(1))).resolves.toEqual(cardOf(1, 'Fresh'))
    expect(lookup).toHaveBeenCalledTimes(4)
  })

  it('restarts the ten-second floor and the five-minute window on success', async () => {
    await cachedCard(1)
    vi.advanceTimersByTime(4 * 60 * 1000)
    lookup.mockResolvedValueOnce({ ok: true, value: cardOf(1, 'Fresh') })
    await refreshCard(target(1))

    await expect(refreshCard(target(1))).resolves.toBeNull()
    expect(lookup).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(4 * 60 * 1000)
    expect(peekCard(target(1))?.title).toBe('Fresh')
  })

  it('moves a refreshed entry to the newest slot so the cap evicts another one', async () => {
    lookup.mockResolvedValue({ ok: true, value: cardOf(1) })
    for (let number = 1; number <= 200; number++) await lookupCard(target(number))
    vi.advanceTimersByTime(REFRESH_FLOOR_MS)
    await refreshCard(target(1))

    await lookupCard(target(201))

    expect(peekCard(target(1))).toBeDefined()
    expect(peekCard(target(2))).toBeUndefined()
  })

  it('does not bring back an entry the cap evicted while its refresh was in flight', async () => {
    await cachedCard(1)
    vi.advanceTimersByTime(REFRESH_FLOOR_MS)
    const pending = deferred<ItemCard>()
    lookup.mockReturnValueOnce(pending.promise)
    const refreshing = refreshCard(target(1))
    lookup.mockResolvedValue({ ok: true, value: cardOf(2) })
    for (let number = 100; number < 300; number++) await lookupCard(target(number))

    pending.resolve({ ok: true, value: cardOf(1, 'Fresh') })

    await expect(refreshing).resolves.toBeNull()
    expect(peekCard(target(1))).toBeUndefined()
  })
})

describe('prefetchCards', () => {
  beforeEach(() => {
    lookupMany.mockImplementation((_id: string, refs: Array<{ number: number }>) =>
      Promise.resolve({ ok: true, value: refs.map((ref) => cardOf(ref.number)) })
    )
  })

  it('fills the cache from one batched call, so a later hover makes no lookup of its own', async () => {
    prefetchCards([target(1), target(2)])
    await vi.waitFor(() => expect(peekCard(target(2))).toEqual(cardOf(2)))

    expect(lookupMany).toHaveBeenCalledTimes(1)
    expect(lookupMany).toHaveBeenCalledWith('repo-1', [
      { owner: null, repo: null, number: 1 },
      { owner: null, repo: null, number: 2 }
    ])
    expect(peekCard(target(1))).toEqual(cardOf(1))
    expect(peekCard(target(2))).toEqual(cardOf(2))
    await expect(lookupCard(target(2))).resolves.toEqual(cardOf(2))
    expect(lookup).not.toHaveBeenCalled()
  })

  it('lets a hover during the batch wait for it instead of looking the item up again', async () => {
    const pending = deferred<ItemCard[]>()
    lookupMany.mockReturnValueOnce(pending.promise)
    prefetchCards([target(1)])

    const hovered = lookupCard(target(1))
    expect(peekCard(target(1))).toBeUndefined()
    pending.resolve({ ok: true, value: [cardOf(1)] })

    await expect(hovered).resolves.toEqual(cardOf(1))
    expect(lookup).not.toHaveBeenCalled()
  })

  it('skips cached, pending, duplicate, other-Project and Project-less references', async () => {
    await cachedCard(1)
    const pending = deferred<ItemCard[]>()
    lookupMany.mockReturnValueOnce(pending.promise)
    prefetchCards([target(5)])
    lookupMany.mockClear()

    prefetchCards([target(1), target(5), target(2), target(2), target(3, 'repo-2'), noProject(4)])

    expect(lookupMany).toHaveBeenCalledTimes(1)
    expect(lookupMany).toHaveBeenCalledWith('repo-1', [{ owner: null, repo: null, number: 2 }])
    pending.resolve({ ok: true, value: [cardOf(5)] })
    await vi.waitFor(() => expect(peekCard(target(5))).toEqual(cardOf(5)))
  })

  it('calls nothing when every reference is cached or none has a Project', async () => {
    await cachedCard(1)
    prefetchCards([target(1)])
    prefetchCards([noProject(2)])
    prefetchCards([])
    expect(lookupMany).not.toHaveBeenCalled()
  })

  it('fetches a card again once its five minutes are up', async () => {
    await cachedCard(1)
    vi.advanceTimersByTime(FIVE_MINUTES_MS + 1)
    prefetchCards([target(1)])
    expect(lookupMany).toHaveBeenCalledTimes(1)
    await vi.runAllTimersAsync()
  })

  it('asks for at most 20 references, the backend limit', async () => {
    prefetchCards(Array.from({ length: 25 }, (_, index) => target(index + 1)))
    await vi.waitFor(() => expect(peekCard(target(20))).toEqual(cardOf(20)))

    const refs = lookupMany.mock.calls[0]?.[1] as Array<{ number: number }>
    expect(refs.map((ref) => ref.number)).toEqual(Array.from({ length: 20 }, (_, index) => index + 1))
    expect(peekCard(target(21))).toBeUndefined()
  })

  it('caches the references that resolved and leaves a null one to be looked up on hover', async () => {
    lookupMany.mockResolvedValueOnce({ ok: true, value: [cardOf(1), null] })
    prefetchCards([target(1), target(2)])
    await vi.waitFor(() => expect(peekCard(target(1))).toEqual(cardOf(1)))

    expect(peekCard(target(2))).toBeUndefined()
    lookup.mockResolvedValueOnce({ ok: true, value: cardOf(2) })
    await expect(lookupCard(target(2))).resolves.toEqual(cardOf(2))
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('caches nothing and rejects nothing when the batch fails', async () => {
    for (const failure of [
      () => Promise.resolve({ ok: false, error: 'offline' }),
      () => Promise.reject(new Error('ipc down'))
    ]) {
      lookupMany.mockImplementationOnce(failure)
      prefetchCards([target(1)])
      await vi.runAllTimersAsync()
      expect(peekCard(target(1))).toBeUndefined()
    }
    lookup.mockResolvedValueOnce({ ok: true, value: cardOf(1) })
    await expect(lookupCard(target(1))).resolves.toEqual(cardOf(1))
  })

  it('runs two batches at a time and starts the next as one finishes', async () => {
    const batches: Array<Deferred<ItemCard[]>> = []
    lookupMany.mockImplementation(() => {
      const batch = deferred<ItemCard[]>()
      batches.push(batch)
      return batch.promise
    })
    prefetchCards([target(1)])
    prefetchCards([target(2)])
    prefetchCards([target(3)])
    expect(lookupMany).toHaveBeenCalledTimes(2)

    batches[0]?.resolve({ ok: true, value: [cardOf(1)] })
    await vi.waitFor(() => expect(lookupMany).toHaveBeenCalledTimes(3))
    expect(peekCard(target(1))).toEqual(cardOf(1))
    expect(peekCard(target(3))).toBeUndefined()

    batches[1]?.resolve({ ok: true, value: [cardOf(2)] })
    batches[2]?.resolve({ ok: true, value: [cardOf(3)] })
    await vi.waitFor(() => expect(peekCard(target(3))).toEqual(cardOf(3)))
  })

  it('frees the slot of a batch that failed', async () => {
    lookupMany.mockRejectedValueOnce(new Error('ipc down'))
    lookupMany.mockRejectedValueOnce(new Error('ipc down'))
    prefetchCards([target(1)])
    prefetchCards([target(2)])
    prefetchCards([target(3)])
    await vi.waitFor(() => expect(peekCard(target(3))).toEqual(cardOf(3)))

    expect(lookupMany).toHaveBeenCalledTimes(3)
    expect(peekCard(target(3))).toEqual(cardOf(3))
  })
})

describe('prefetched messages', () => {
  it('remembers a marked message and no other', () => {
    expect(hasPrefetched('repo-1|m1')).toBe(false)
    markPrefetched('repo-1|m1')
    expect(hasPrefetched('repo-1|m1')).toBe(true)
    expect(hasPrefetched('repo-1|m2')).toBe(false)
    expect(hasPrefetched('repo-2|m1')).toBe(false)
  })

  it('forgets the oldest message past 500 and keeps a re-marked one', () => {
    for (let id = 1; id <= 500; id++) markPrefetched(`repo-1|m${id}`)
    markPrefetched('repo-1|m1')
    markPrefetched('repo-1|m501')

    expect(hasPrefetched('repo-1|m1')).toBe(true)
    expect(hasPrefetched('repo-1|m2')).toBe(false)
    expect(hasPrefetched('repo-1|m3')).toBe(true)
    expect(hasPrefetched('repo-1|m501')).toBe(true)
  })

  it('forgets every message when the cache is cleared', () => {
    markPrefetched('repo-1|m1')
    clearCardCache()
    expect(hasPrefetched('repo-1|m1')).toBe(false)
  })
})
