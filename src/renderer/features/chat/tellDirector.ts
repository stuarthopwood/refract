// Tell the Director (FR-715, FR-716): the Manager's draft goes to its Director as an instruction, and the
// draft is cleared only when the Director took it, so a refusal never costs the developer their text.
import { toast } from 'sonner'
import { notify, useDraftStore, useSessionsStore, useSplitStore } from '@/state'

function openDirector(directorId: string): void {
  useSplitStore.getState().replaceFocused(directorId)
  void useSessionsStore.getState().open(directorId, true)
}

export async function tellDirector(managerId: string, directorId: string | null | undefined, text: string): Promise<boolean> {
  const result = await window.refract.sessions.tellDirector(managerId, text)
  if (!result.ok) {
    notify(result.error, managerId)
    return false
  }
  // Only cleared if the developer has not kept typing during the await.
  if (useDraftStore.getState().bySession[managerId]?.text === text) useDraftStore.getState().clear(managerId)
  toast.success('Sent to the Director.', {
    duration: Infinity,
    closeButton: true,
    action: directorId ? { label: 'Open Director', onClick: () => openDirector(directorId) } : undefined
  })
  return true
}
