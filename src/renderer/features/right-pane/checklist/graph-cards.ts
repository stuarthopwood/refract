import { dependencyOrder, parallelGroups, type OrderNode, type ParallelGroup } from '@/lib/dependency-order'

export const OTHER_STEPS_HEADING = 'Other steps'

/** The longest title a "Waits on" link shows; the full text stays on the step's own line and its tooltip. */
const SHORT_TITLE_LIMIT = 24

type CardNode = OrderNode & { group?: string }

export interface GraphCard<T extends CardNode> {
  /** The checklist's group label, "Other steps" for steps without one, or none when no step has a label at all. */
  heading: string | null
  /** The card's steps in dependency order. */
  items: T[]
  /** Parallel groups inside this card only: a pair split across two cards is bracketed in neither. */
  groups: ParallelGroup[]
}

const labelOf = (item: CardNode): string | undefined => {
  const label = item.group?.trim()
  return label === undefined || label === '' ? undefined : label
}

/** One card per group label in order of first appearance, steps without a label in a last "Other steps" card, steps in a card in dependency order. */
export function graphCards<T extends CardNode>(items: readonly T[]): GraphCard<T>[] {
  const ordered = dependencyOrder(items)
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
  const card = (heading: string | null, cardItems: T[]): GraphCard<T> => ({ heading, items: cardItems, groups: parallelGroups(items, cardItems) })
  if (byLabel.size === 0) return items.length === 0 ? [] : [card(null, others)]
  const cards = [...byLabel].map(([label, cardItems]) => card(label, cardItems))
  return others.length === 0 ? cards : [...cards, card(OTHER_STEPS_HEADING, others)]
}

export interface ShortWait {
  id: string
  /** The dependency's text cut to the short-form limit. */
  title: string
  complete: boolean
}

const shorten = (text: string): string => {
  const letters = [...text]
  return letters.length <= SHORT_TITLE_LIMIT ? text : `${letters.slice(0, SHORT_TITLE_LIMIT - 1).join('').trimEnd()}…`
}

/** What a step waits on in the "#i1 Build" short form, in the step's own order; a dependency id with no step is left out. */
export function shortWait(item: CardNode, byId: ReadonlyMap<string, { id: string; text: string; status: string }>): ShortWait[] {
  return (item.dependsOn ?? []).flatMap((id) => {
    const dependency = byId.get(id)
    return dependency === undefined ? [] : [{ id, title: shorten(dependency.text), complete: dependency.status === 'complete' }]
  })
}
