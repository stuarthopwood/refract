import type { Result } from '../../../shared/ipc'
import { freedMessage } from './conversationDelete'

export interface DeleteNotice {
  tone: 'error' | 'notice'
  text: string
}

export interface ConversationDeleteRun {
  title: string
  remove(): Promise<Result<{ bytesFreed: number }>>
  /** Runs once the file is gone, just before the row leaves the list. */
  onRemoved(): void
  /** Called from the failure branch itself, so the report survives the list (and its popover) unmounting mid-delete. */
  onFailure?(message: string): void
  onFreed?(message: string): void
}

/** Deletes one Conversation and reports the outcome to the caller's callbacks; the returned notice feeds the page's own live regions. */
export async function runConversationDelete(run: ConversationDeleteRun): Promise<DeleteNotice> {
  const result = await run.remove()
  if (!result.ok) {
    run.onFailure?.(result.error.message)
    return { tone: 'error', text: result.error.message }
  }
  run.onRemoved()
  const text = freedMessage(run.title, result.value.bytesFreed)
  run.onFreed?.(text)
  return { tone: 'notice', text }
}
