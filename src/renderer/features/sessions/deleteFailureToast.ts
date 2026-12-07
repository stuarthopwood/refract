import type { IpcErrorCode } from '../../../shared/ipc'
import { notifyPersistentError } from '@/state/notify'
import { useSessionsStore } from '@/state/sessions-store'

/** Raises the persistent "Could not delete" toast; a repeat failure for the same Session replaces it (same id). */
export function showDeleteFailureToast(
  session: { id: string; name: string },
  error: { code: IpcErrorCode; message: string }
): void {
  const { id, name } = session
  notifyPersistentError(`Could not delete ${name}`, {
    id: `delete-failed:${id}`,
    description: error.message,
    action: { label: 'Retry', onClick: () => void retryDelete(id, error.message) },
    cancel: { label: 'Details', onClick: () => useSessionsStore.getState().openDeleteDetails(id, error.message) }
  })
}

// The user already confirmed once, so Retry skips the dialog; a synchronous refusal goes to Details with its message.
// A confirm-required refusal means the worktree holds work that confirm did not show, so Details asks again.
async function retryDelete(id: string, previousMessage: string): Promise<void> {
  const store = useSessionsStore.getState()
  store.markDeleting(id)
  const response = await window.refract.sessions.delete(id, { confirmed: true })
  if (response.ok) {
    useSessionsStore.getState().confirmDeleting(id)
    return
  }
  useSessionsStore.getState().clearDeleting(id)
  useSessionsStore.getState().openDeleteDetails(id, response.error.message || previousMessage, response.error.code === 'confirm-required')
}
