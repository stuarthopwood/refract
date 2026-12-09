import type { Checklist } from '../../shared/checklist'
import type { ChecklistItemAction } from '../../shared/ipc-checklist'
import { itemTargetSession, refusalLine, type NoteStamp } from '../features/right-pane/checklist/item-controls'
import { draftKey, useChecklistDraftsStore } from './checklist-drafts'
import { selectSessionChecklist, useChecklistStore } from './checklist-store'

export interface ItemSend {
  sessionId: string
  itemId: string
  action: ChecklistItemAction
  /** The textarea's text; "Run with agent" has none. */
  text?: string
  agentRunning: boolean
  /** Sends the turn as "Run now" (`checklist.runNow`, delivered as a steer) instead of "Do this item"; the action is `complete`. */
  runNow?: boolean
}

// `by: 'developer'` keeps the store from announcing the developer's own change as an agent's.
const adopt = (sessionId: string, checklist: Checklist | null): void => {
  if (checklist !== null) useChecklistStore.getState().applyUpdate({ sessionId, checklist, by: 'developer' })
}

// A refused send changed the item twice in Rust (prepare, then undo), and those `checklist:update` events can land after this
// response; adopting the current checklist first stops a note stamped on the old rev from being hidden as stale.
// A failed or empty `get` is ignored and the refusal still records: its note may later read as stale, which beats losing the refusal.
const resync = async (sessionId: string, code: string): Promise<void> => {
  if (code !== 'prompt-failed' && code !== 'restore-failed') return
  const current = await window.refract.checklist.get(sessionId)
  if (current.ok) adopt(sessionId, current.value.checklist)
}

/** Sends one item action and records the outcome; true only when it went. A draft is cleared only by a send that came from the form. */
export async function sendItemAction({ sessionId, itemId, action, text, agentRunning, runNow = false }: ItemSend): Promise<boolean> {
  const checklist = selectSessionChecklist(useChecklistStore.getState(), sessionId).checklist
  if (checklist === null) return false
  const drafts = useChecklistDraftsStore.getState()
  const key = draftKey({ sessionId, checklistId: checklist.id, itemId })
  if (drafts.inFlight[key]) return false
  drafts.beginSend(key)
  const fromForm = action !== 'complete'
  const stamp = (): NoteStamp => {
    const item = selectSessionChecklist(useChecklistStore.getState(), sessionId).checklist?.items.find((candidate) => candidate.id === itemId)
    return { rev: item?.rev ?? 0, status: item?.status ?? 'upcoming' }
  }
  const finish = (note: Parameters<typeof drafts.succeed>[1]): boolean => {
    const store = useChecklistDraftsStore.getState()
    if (fromForm) store.succeed(key, note, stamp())
    else store.settle(key, note, stamp())
    return true
  }
  const refuse = (message: string): boolean => {
    useChecklistDraftsStore.getState().refuse(key, message, stamp())
    return false
  }

  // With no agent a value is only saved: `itemMessage` would refuse it, and the value is the developer's own.
  if (action === 'value' && !agentRunning) {
    const result = await window.refract.checklist.mutate(sessionId, checklist.id, checklist.rev, null, { op: 'setValue', id: itemId, value: text ?? '' })
    if (!result.ok) return refuse(`Not saved. ${result.error.message}`)
    if ('error' in result.value) {
      adopt(sessionId, result.value.checklist)
      return refuse(`Not saved. ${result.value.error.message}`)
    }
    adopt(sessionId, result.value)
    return finish({ kind: 'delivery', delivery: 'saved' })
  }

  // The list is shared in a Director tree, so the turn goes to the step's Manager; the panel's own session still keys the drafts and the store.
  const target = itemTargetSession(checklist.items.find((candidate) => candidate.id === itemId) ?? {}, sessionId)
  const result = runNow
    ? await window.refract.checklist.runNow(target, checklist.id, itemId, checklist.rev)
    : await window.refract.checklist.itemMessage(target, checklist.id, itemId, checklist.rev, action, text)
  // The Session refused the send after Rust stored a value, so a value stays saved only on this branch.
  if (!result.ok) {
    await resync(sessionId, result.error.code)
    return refuse(refusalLine(action, result.error))
  }
  if ('error' in result.value) {
    adopt(sessionId, result.value.checklist)
    return refuse(refusalLine(action, result.value.error))
  }
  adopt(sessionId, result.value.checklist)
  return finish({ kind: 'delivery', delivery: result.value.delivery })
}

/** "Run now": the scheduled turn sent at once, with the same refusal path as "Do this item". */
export const runItemNow = (send: Pick<ItemSend, 'sessionId' | 'itemId' | 'agentRunning'>): Promise<boolean> => sendItemAction({ ...send, action: 'complete', runNow: true })
