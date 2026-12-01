// The five-minute per-repository-and-number cache behind the chat `#123` hover card and type icon
// (#1155, #1950). Render only reads (`peekCard`, #610); hover, focus and click call `lookupCard`; the
// idle prefetch (`prefetchCards`) and the refresh on open (`refreshCard`) fill and update it (#1947).
import type { ItemCard } from '../../shared/ipc-item-refs'
import type { ItemRefTarget } from './itemRefs'

const CACHE_MS = 5 * 60 * 1000
const CACHE_MAX = 200
/** A card this fresh is already current, so opening it neither refreshes nor spawns a `gh` call. */
const REFRESH_AFTER_MS = 10 * 1000
/** The backend's batch limit; references beyond it keep their lookup on hover. */
const PREFETCH_MAX = 20
/** Batches in flight at once: a transcript opening with many references must not spawn a `gh` pile-up. */
const PREFETCH_CONCURRENCY = 2
/** Messages remembered as prefetched; a message scrolled away and back is not fetched again. */
const PREFETCHED_MAX = 500

interface CacheEntry {
  /** When the card was fetched; a successful refresh restarts it. */
  at: number
  card: Promise<ItemCard | null>
  /** Set once the lookup resolves with a card, so render can read it without a lookup of its own. */
  value?: ItemCard
  /** The refresh in flight, shared by every hover until it settles. */
  refreshing?: Promise<ItemCard | null>
}
// Insertion order is recency order: a hit is deleted and re-inserted, so the first key is the oldest.
const cache = new Map<string, CacheEntry>()

// Links read the cache while rendering, so a card arriving later (prefetch, refresh) must re-render them;
// listeners are per key, so a batch re-renders only the links whose card changed.
const listeners = new Map<string, Set<() => void>>()

function changed(key: string): void {
  const subscribed = listeners.get(key)
  if (subscribed) for (const listener of [...subscribed]) listener()
}

/** For `useSyncExternalStore`: `listener` runs when the card under `key` is added or replaced. */
export function subscribeCard(key: string, listener: () => void): () => void {
  let subscribed = listeners.get(key)
  if (!subscribed) listeners.set(key, (subscribed = new Set()))
  subscribed.add(listener)
  return () => {
    subscribed.delete(listener)
    if (subscribed.size === 0 && listeners.get(key) === subscribed) listeners.delete(key)
  }
}

/** The cache key of a reference, or null when it has no Project to look it up in. */
export function cardKeyOf(target: ItemRefTarget): string | null {
  return target.repositoryId === null ? null : cacheKey(target.repositoryId, target)
}

function cacheKey(repositoryId: string, target: ItemRefTarget): string {
  return `${repositoryId}|${target.owner ?? ''}/${target.repo ?? ''}#${target.number}`
}

function isFresh(entry: CacheEntry): boolean {
  return Date.now() - entry.at < CACHE_MS
}

/** The card a lookup already resolved, or undefined; never starts a lookup. */
export function peekCardByKey(key: string): ItemCard | undefined {
  const hit = cache.get(key)
  return hit && isFresh(hit) ? hit.value : undefined
}

export function peekCard(target: ItemRefTarget): ItemCard | undefined {
  const key = cardKeyOf(target)
  return key === null ? undefined : peekCardByKey(key)
}

/** Stores a pending lookup; a null result is dropped so a failure (offline, no access) never sticks. */
function track(key: string, card: Promise<ItemCard | null>): void {
  const entry: CacheEntry = { at: Date.now(), card }
  // Delete first so a re-tracked key moves to the newest slot instead of keeping its old one.
  cache.delete(key)
  cache.set(key, entry)
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  void card.then((value) => {
    if (cache.get(key) !== entry) return
    if (value) {
      entry.value = value
      changed(key)
    } else cache.delete(key)
  })
}

/** No Project means no clone to look the item up in: null, as for a failed lookup. */
export function lookupCard(target: ItemRefTarget): Promise<ItemCard | null> {
  if (target.repositoryId === null) return Promise.resolve(null)
  const key = cacheKey(target.repositoryId, target)
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    if (isFresh(hit)) {
      cache.set(key, hit)
      return hit.card
    }
  }
  const card = window.refract.itemRefs
    .lookup(target.repositoryId, target.owner, target.repo, target.number)
    .then((result) => (result.ok ? result.value : null))
    .catch(() => null)
  track(key, card)
  return card
}

/**
 * Re-fetches a cached card older than ten seconds, replacing it in the cache. Resolves with the fresh
 * card, or null when nothing was replaced (no entry, still current, or the lookup failed), so the
 * stale card stays. Concurrent callers share one lookup.
 */
export function refreshCard(target: ItemRefTarget): Promise<ItemCard | null> {
  if (target.repositoryId === null) return Promise.resolve(null)
  const { repositoryId } = target
  const key = cacheKey(repositoryId, target)
  const entry = cache.get(key)
  if (!entry?.value || !isFresh(entry)) return Promise.resolve(null)
  if (entry.refreshing) return entry.refreshing
  if (Date.now() - entry.at < REFRESH_AFTER_MS) return Promise.resolve(null)
  const refreshing = window.refract.itemRefs
    .lookup(repositoryId, target.owner, target.repo, target.number)
    .then((result) => (result.ok ? result.value : null))
    .catch(() => null)
    .then((fresh) => {
      if (entry.refreshing === refreshing) entry.refreshing = undefined
      if (!fresh || cache.get(key) !== entry) return null
      entry.value = fresh
      entry.card = Promise.resolve(fresh)
      entry.at = Date.now()
      cache.delete(key)
      cache.set(key, entry)
      changed(key)
      return fresh
    })
  entry.refreshing = refreshing
  return refreshing
}

const prefetchWaiting: Array<() => void> = []
let prefetchActive = 0

/** Runs `job` once fewer than `PREFETCH_CONCURRENCY` jobs are in flight; `job` must not reject. */
function enqueuePrefetch<T>(job: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve) => {
    const start = (): void => {
      prefetchActive += 1
      void job().then((value) => {
        prefetchActive -= 1
        prefetchWaiting.shift()?.()
        resolve(value)
      })
    }
    if (prefetchActive < PREFETCH_CONCURRENCY) start()
    else prefetchWaiting.push(start)
  })
}

// Insertion order is recency order, like `cache`.
const prefetched = new Set<string>()

export function hasPrefetched(key: string): boolean {
  return prefetched.has(key)
}

/** Records that the references of the message under `key` (`repositoryId|messageId`) were prefetched. */
export function markPrefetched(key: string): void {
  prefetched.delete(key)
  prefetched.add(key)
  if (prefetched.size > PREFETCHED_MAX) {
    const oldest = prefetched.values().next().value
    if (oldest !== undefined) prefetched.delete(oldest)
  }
}

/**
 * Warms the cache for references of one Project with a single `itemRefs.lookupMany` call. Skips ones
 * with a live entry (also a pending one), duplicates and any beyond the batch limit. Silent on
 * failure: a reference that comes back null is simply not cached and is looked up on hover.
 */
export function prefetchCards(targets: ItemRefTarget[]): void {
  const repositoryId = targets.find((target) => target.repositoryId !== null)?.repositoryId
  if (!repositoryId) return
  const wanted = new Map<string, ItemRefTarget>()
  for (const target of targets) {
    if (target.repositoryId !== repositoryId || wanted.size >= PREFETCH_MAX) continue
    const key = cacheKey(repositoryId, target)
    const hit = cache.get(key)
    if (!wanted.has(key) && !(hit && isFresh(hit))) wanted.set(key, target)
  }
  if (wanted.size === 0) return
  const refs = [...wanted.values()].map(({ owner, repo, number }) => ({ owner, repo, number }))
  const batch = enqueuePrefetch(() =>
    window.refract.itemRefs
      .lookupMany(repositoryId, refs)
      .then((result) => (result.ok ? result.value : []))
      .catch(() => [])
  )
  let index = 0
  for (const key of wanted.keys()) {
    const position = index++
    // Each reference tracks its own slot, so a hover during the call waits for it instead of looking up again.
    track(key, batch.then((cards) => cards[position] ?? null))
  }
}

/** Test seam: drops every entry. */
export function clearCardCache(): void {
  cache.clear()
  prefetched.clear()
}
