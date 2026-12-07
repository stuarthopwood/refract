export interface OrderNode {
  id: string
  dependsOn?: readonly string[]
}

export interface ParallelGroup {
  layer: number
  ids: readonly string[]
}

interface Analysis {
  layerOf: Map<string, number>
  /** Ids on a dependency loop, or waiting on one; their layers are arbitrary, so ordering parks them last. */
  tainted: Set<string>
}

function analyse(items: readonly OrderNode[]): Analysis {
  const byId = new Map(items.map((item) => [item.id, item]))
  const layerOf = new Map<string, number>()
  const looped = new Set<string>()
  // A dependency loop is refused upstream; the guard only keeps a bad snapshot from recursing forever.
  const resolve = (id: string, trail: ReadonlySet<string>): number => {
    const known = layerOf.get(id)
    if (known !== undefined) return known
    const parents = (byId.get(id)?.dependsOn ?? []).filter((parent) => byId.has(parent))
    const free = parents.filter((parent) => !trail.has(parent))
    for (const parent of parents) {
      if (trail.has(parent)) [...trail].slice([...trail].indexOf(parent)).forEach((member) => looped.add(member))
    }
    const next = new Set(trail).add(id)
    const layer = free.length === 0 ? 0 : 1 + Math.max(...free.map((parent) => resolve(parent, next)))
    layerOf.set(id, layer)
    return layer
  }
  for (const item of items) resolve(item.id, new Set())

  const tainted = new Set(looped)
  let grew = tainted.size > 0
  while (grew) {
    grew = false
    for (const item of items) {
      if (tainted.has(item.id) || !(item.dependsOn ?? []).some((parent) => tainted.has(parent))) continue
      tainted.add(item.id)
      grew = true
    }
  }
  return { layerOf, tainted }
}

/** Longest path from a root for every id; an unknown dependency is ignored and a loop still ends. */
export function dependencyLayers(items: readonly OrderNode[]): Map<string, number> {
  return analyse(items).layerOf
}

/** Ids per layer, in the order given inside a layer. */
export function layoutLayers(items: readonly OrderNode[]): string[][] {
  const layerOf = dependencyLayers(items)
  const layers: string[][] = []
  for (const item of items) (layers[layerOf.get(item.id) ?? 0] ??= []).push(item.id)
  return layers.map((layer) => layer ?? [])
}

/** Each item's lowest rank among itself and everything that waits on it, so a dependency is never ranked after its dependent. */
export function effectiveRanks<T extends OrderNode>(items: readonly T[], layerOf: ReadonlyMap<string, number>, rank: (item: T) => number): number[] {
  const indexOf = new Map(items.map((item, index) => [item.id, index]))
  const effective = items.map(rank)
  const deepestFirst = items.map((item, index) => ({ item, index, layer: layerOf.get(item.id) ?? 0 })).sort((a, b) => b.layer - a.layer)
  for (const { item, index } of deepestFirst) {
    const mine = effective[index] ?? 0
    for (const parent of item.dependsOn ?? []) {
      const at = indexOf.get(parent)
      if (at !== undefined && at !== index) effective[at] = Math.min(effective[at] ?? mine, mine)
    }
  }
  return effective
}

/** Every item once, dependencies first: sorted by (effective rank, layer, creation index). */
export function dependencyOrder<T extends OrderNode>(items: readonly T[], rank?: (item: T) => number): T[] {
  const { layerOf, tainted } = analyse(items)
  const ranks = rank === undefined ? null : effectiveRanks(items, layerOf, rank)
  const keyed = items.map((item, index) => ({ item, index, rank: ranks?.[index] ?? 0, parked: tainted.has(item.id) ? 1 : 0, layer: layerOf.get(item.id) ?? 0 }))
  keyed.sort((a, b) => a.rank - b.rank || a.parked - b.parked || a.layer - b.layer || a.index - b.index)
  return keyed.map((entry) => entry.item)
}

/** Runs of two or more adjacent `shown` items in one layer and one break key; none when no item in `all` has a dependency. A looped step, or one waiting on one, has no real layer and is never grouped. */
export function parallelGroups<T extends OrderNode>(all: readonly T[], shown: readonly T[], breakKey: (item: T) => string = () => ''): ParallelGroup[] {
  const known = new Set(all.map((item) => item.id))
  if (!all.some((item) => (item.dependsOn ?? []).some((parent) => known.has(parent)))) return []
  const { layerOf, tainted } = analyse(all)
  const runs: { layer: number; key: string; ids: string[] }[] = []
  for (const item of shown) {
    const layer = tainted.has(item.id) ? undefined : layerOf.get(item.id)
    // An item missing from `all`, or without a trustworthy layer, ends the run instead of joining it.
    if (layer === undefined) {
      runs.push({ layer: -1, key: '', ids: [] })
      continue
    }
    const key = breakKey(item)
    const last = runs.at(-1)
    if (last !== undefined && last.layer === layer && last.key === key) last.ids.push(item.id)
    else runs.push({ layer, key, ids: [item.id] })
  }
  return runs.filter((run) => run.ids.length > 1).map(({ layer, ids }) => ({ layer, ids }))
}

/** "Can run in parallel: #i5, #i6": the only builder of the group's accessible name and text line. */
export function parallelGroupName(ids: readonly string[]): string {
  return `Can run in parallel: ${ids.map((id) => `#${id}`).join(', ')}`
}
