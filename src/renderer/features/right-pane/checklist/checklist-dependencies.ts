/** The facts about an item that dependencies need; a `ChecklistItem` satisfies it. */
export interface DependencyNode {
  id: string
  status: string
  dependsOn?: readonly string[]
}

const dependenciesOf = (item: DependencyNode): readonly string[] => item.dependsOn ?? []

/** The ids this item still waits on: its incomplete dependencies, none once it is complete. Mirrors Rust `waiting_on`. */
export function waitingOn(item: DependencyNode, items: readonly DependencyNode[]): string[] {
  if (item.status === 'complete') return []
  return openDependencies(item, new Map(items.map((entry) => [entry.id, entry.status])))
}

/** The item's dependencies not yet complete, given each item's status by id; an id with no item is ignored. */
export function openDependencies(item: DependencyNode, statusOf: ReadonlyMap<string, string>): string[] {
  return dependenciesOf(item).filter((id) => {
    const status = statusOf.get(id)
    return status !== undefined && status !== 'complete'
  })
}

/** Whether the item still has an incomplete dependency, as Rust derived it for this snapshot. */
export const isWaiting = (item: { waitingOn?: readonly string[] }): boolean => (item.waitingOn?.length ?? 0) > 0

/** The ids of the items that list `itemId` as a dependency, in list order. */
export const blockedBy = (items: readonly DependencyNode[], itemId: string): string[] =>
  items.filter((entry) => dependenciesOf(entry).includes(itemId)).map((entry) => entry.id)

/** Whether making `itemId` depend on `dependencyId` would close a loop (itself, or a chain back to it). */
export function wouldCycle(items: readonly DependencyNode[], itemId: string, dependencyId: string): boolean {
  if (itemId === dependencyId) return true
  const byId = new Map(items.map((entry) => [entry.id, entry]))
  const seen = new Set<string>()
  const stack = [dependencyId]
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (id === itemId) return true
    if (seen.has(id)) continue
    seen.add(id)
    const entry = byId.get(id)
    if (entry !== undefined) stack.push(...dependenciesOf(entry))
  }
  return false
}

/** Which items the hovered or focused row highlights: what it waits on and what waits on it. */
export interface DependencyHighlight {
  dependsOn: ReadonlySet<string>
  blocks: ReadonlySet<string>
}

export const NO_HIGHLIGHT: DependencyHighlight = { dependsOn: new Set(), blocks: new Set() }

export function highlightFor(items: readonly DependencyNode[], itemId: string): DependencyHighlight {
  const item = items.find((entry) => entry.id === itemId)
  if (item === undefined) return NO_HIGHLIGHT
  const known = new Set(items.map((entry) => entry.id))
  return { dependsOn: new Set(dependenciesOf(item).filter((id) => known.has(id))), blocks: new Set(blockedBy(items, itemId)) }
}

/** "Waiting on #2, #3": the item ids shown with a leading hash, as the row's link line reads. */
export const waitingLabel = (ids: readonly string[]): string => `Waiting on ${ids.map((id) => `#${id}`).join(', ')}`

/** The trigger's visible text: the first open dependency, then `+N` for the rest ("Waiting on #17 +1"); the full list stays in the name and tooltip. */
export const waitingChipText = (ids: readonly string[]): string => (ids.length > 1 ? `Waiting on #${ids[0]} +${ids.length - 1}` : `Waiting on #${ids[0]}`)

/** One choice in an item's "Depends on" list. */
export interface DependencyOption {
  id: string
  text: string
  selected: boolean
  /** Why it cannot be added, shown as text beside it; null when it can be toggled. A chosen option can always be removed. */
  disabledReason: string | null
}

/** Every other item as a choice for `itemId`'s dependencies; one that would close a loop, or exceed the cap, is disabled with its reason. */
export function dependencyOptions(items: readonly (DependencyNode & { text: string })[], itemId: string, maxDependsOn: number): DependencyOption[] {
  const chosen = new Set(dependenciesOf(items.find((entry) => entry.id === itemId) ?? { id: itemId, status: '' }))
  return items
    .filter((entry) => entry.id !== itemId)
    .map((entry) => {
      const selected = chosen.has(entry.id)
      let disabledReason: string | null = null
      if (!selected && wouldCycle(items, itemId, entry.id)) disabledReason = `Would make a loop: #${entry.id} already depends on #${itemId}.`
      else if (!selected && chosen.size >= maxDependsOn) disabledReason = `An item can depend on at most ${maxDependsOn} others.`
      return { id: entry.id, text: entry.text, selected, disabledReason }
    })
}
