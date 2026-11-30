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

// Links read the cache while rendering, so a card arriving later (prefetch, refresh) must re-render them.
const listeners = new Set<() => void>()
let version = 0

function changed(): void {
  version += 1
  for (const listener of listeners) listener()
}

/** For `useSyncExternalStore`: the snapshot changes whenever a card is added or replaced. */
export function subscribeCards(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function cardsVersion(): number {
  return version
}

function cacheKey(repositoryId: string, target: ItemRefTarget): string {
  return `${repositoryId}|${target.owner ?? ''}/${target.repo ?? ''}#${target.number}`
}

function isFresh(entry: CacheEntry): boolean {
  return Date.now() - entry.at < CACHE_MS
}

/** The card a lookup already resolved, or undefined; never starts a lookup. */
export function peekCard(target: ItemRefTarget): ItemCard | undefined {
  if (target.repositoryId === null) return undefined
  const hit = cache.get(cacheKey(target.repositoryId, target))
  return hit && isFresh(hit) ? hit.value : undefined
}

/** Stores a pending lookup; a null result is dropped so a failure (offline, no access) never sticks. */
function track(key: string, card: Promise<ItemCard | null>): void {
  const entry: CacheEntry = { at: Date.now(), card }
  cache.set(key, entry)
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  void card.then((value) => {
    if (cache.get(key) !== entry) return
    if (value) {
      entry.value = value
      changed()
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
      changed()
      return fresh
    })
  entry.refreshing = refreshing
  return refreshing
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
  const batch = window.refract.itemRefs
    .lookupMany(repositoryId, refs)
    .then((result) => (result.ok ? result.value : []))
    .catch(() => [])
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
}
