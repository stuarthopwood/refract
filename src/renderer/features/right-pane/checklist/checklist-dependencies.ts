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
  const byId = new Map(items.map((entry) => [entry.id, entry]))
  return dependenciesOf(item).filter((id) => {
    const dependency = byId.get(id)
    return dependency !== undefined && dependency.status !== 'complete'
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
