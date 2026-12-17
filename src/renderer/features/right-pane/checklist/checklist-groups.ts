const OTHER_STEPS_HEADING = 'Other steps'

/** One run of steps under a checklist group label; `heading` is null when no step in the checklist has a label. */
export interface LabelGroup<T> {
  heading: string | null
  items: T[]
}

const labelOf = (item: { group?: string }): string | undefined => {
  const label = item.group?.trim()
  return label === undefined || label === '' ? undefined : label
}

/**
 * The one grouping rule the Graph's cards and the list tabs share: one group per label in order of first appearance in
 * `items`, steps without a label last under "Other steps", and a single headless group when no step has a label.
 * `ordered` holds the same steps in the order each group should list them.
 */
export function groupByLabel<T extends { group?: string }>(items: readonly T[], ordered: readonly T[]): LabelGroup<T>[] {
  const byLabel = new Map<string, T[]>()
  for (const item of items) {
    const label = labelOf(item)
    if (label !== undefined && !byLabel.has(label)) byLabel.set(label, [])
  }
  const others: T[] = []
  for (const item of ordered) {
    const label = labelOf(item)
    if (label === undefined) others.push(item)
    else byLabel.get(label)?.push(item)
  }
  if (byLabel.size === 0) return items.length === 0 ? [] : [{ heading: null, items: others }]
  const groups = [...byLabel].map(([heading, groupItems]): LabelGroup<T> => ({ heading, items: groupItems }))
  return others.length === 0 ? groups : [...groups, { heading: OTHER_STEPS_HEADING, items: others }]
}
