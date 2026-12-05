import type { ChecklistItem, ItemStatus } from '../../../../shared/checklist'
import { dependencyOrder } from '@/lib/dependency-order'

/** The one step the Checklist shows as Next, or null. The renderer works it out per snapshot; nothing is stored. */
export function computeNextId(items: readonly ChecklistItem[]): string | null {
  const statusOf = new Map(items.map((item) => [item.id, item.status]))
  let firstUpcoming: string | null = null
  for (const item of dependencyOrder(items)) {
    // An unknown dependency id is ignored, as `waitingOn` does.
    if (!(item.dependsOn ?? []).every((id) => statusOf.get(id) === undefined || statusOf.get(id) === 'complete')) continue
    if (item.status === 'next') return item.id
    if (item.status === 'upcoming' && firstUpcoming === null) firstUpcoming = item.id
  }
  return firstUpcoming
}

/** The status a row shows: a stored `next` that does not hold the badge reads as Upcoming. */
export function displayStatus(item: Pick<ChecklistItem, 'id' | 'status'>, nextId: string | null): ItemStatus {
  return item.status === 'next' && item.id !== nextId ? 'upcoming' : item.status
}
