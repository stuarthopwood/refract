import { notifyPersistentError, useRepositoriesStore } from '@/state'

/**
 * Saves the developer's trust decision for a Project and shows a failed save as `<failureMessage>: <reason>`.
 * Resolves to whether it saved, so a caller that must not carry on after a failed save can stop.
 */
export async function saveProjectTrust(repositoryId: string, trusted: boolean, failureMessage: string): Promise<boolean> {
  const failure = await useRepositoriesStore.getState().setTrusted(repositoryId, trusted)
  if (failure === null) return true
  notifyPersistentError(`${failureMessage}: ${failure}`)
  return false
}
