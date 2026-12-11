import type { NodeState } from '@/components/NodeStatusIcon'
import type { StepCardRow } from '@/components/StepCard'
import { checklistParallelGroups, dependencyOrder, parallelGroupName, parallelGroups, type OrderNode, type ParallelGroup } from '@/lib/dependency-order'
import type { ChecklistItem } from '../../../../shared/checklist'
import { graphNodeState } from './checklist-graph-status'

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

/** Names of the parallel groups no card can bracket because their steps sit in different cards, so the words stay on the page. */
export function splitGroupNames<T extends CardNode>(items: readonly T[], cards: readonly GraphCard<T>[]): string[] {
  const bracketed = new Set(cards.flatMap((card) => card.groups.map((group) => group.ids.join())))
  return checklistParallelGroups(items)
    .filter((group) => !bracketed.has(group.ids.join()))
    .map((group) => parallelGroupName(group.ids))
}

export interface GraphView {
  /** Each step's state, for the node icons. */
  states: ReadonlyMap<string, NodeState>
  cards: { heading: string | null; rows: StepCardRow[]; groups: ParallelGroup[] }[]
  splitGroups: string[]
}

/** Everything the Graph branch draws, computed once per snapshot: node states, the cards' rows and the group names the cards cannot bracket. `isRunning` says whether the Session a step's turn goes to is running. */
export function graphView(items: readonly ChecklistItem[], isRunning: (item: ChecklistItem) => boolean, nextId: string | null): GraphView {
  const byId = new Map(items.map((item) => [item.id, item]))
  const states = new Map(items.map((item) => [item.id, graphNodeState(item, isRunning(item))]))
  const cards = graphCards(items)
  const rowOf = (item: ChecklistItem): StepCardRow => ({
    id: item.id,
    text: item.text,
    state: states.get(item.id) ?? 'open',
    waitsOn: shortWait(item, byId),
    isNext: item.id === nextId
  })
  return {
    states,
    cards: cards.map((card) => ({ heading: card.heading, rows: card.items.map(rowOf), groups: card.groups })),
    splitGroups: splitGroupNames(items, cards)
  }
}
