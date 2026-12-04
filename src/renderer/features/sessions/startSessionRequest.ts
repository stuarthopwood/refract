import { create } from 'zustand'
import { notifyPersistentError, useRepositoriesStore, useSplitStore, useViewStore } from '@/state'
import { isProjectTrusted, startPromptFor } from '@/lib/project-trust'
import { createSessionFromItem, findExistingSession, type ItemRef } from './startSessionFromItem'
import type { Session } from '../../../shared/model'

type Pending =
  | { kind: 'existing'; ref: ItemRef; existing: Session }
  | { kind: 'fork'; ref: ItemRef; owner: string | null }
  | { kind: 'untrusted-project'; ref: ItemRef }

interface StartSessionRequestState {
  pending: Pending | null
  clear(): void
}

export const useStartSessionRequestStore = create<StartSessionRequestState>((set) => ({
  pending: null,
  clear: () => set({ pending: null })
}))

/** Creates the Session and reports a failure as a toast. */
export async function startSessionNow(ref: ItemRef): Promise<void> {
  const message = await createSessionFromItem(ref)
  if (message) notifyPersistentError(message)
}

/** Records the developer's trust in the Project, then starts the Session; a failed save stops the start. */
export async function trustProjectAndStart(ref: ItemRef): Promise<void> {
  const failure = await useRepositoriesStore.getState().setTrusted(ref.repositoryId, true)
  if (failure) {
    notifyPersistentError(`Couldn't trust the project: ${failure}`)
    return
  }
  await startSessionNow(ref)
}

/** Entry point for every surface: asks first when an open Session already covers the item or the pull request is from a fork, else creates one. */
export async function requestSessionFromItem(ref: ItemRef): Promise<void> {
  const existing = findExistingSession(ref)
  if (existing) {
    useStartSessionRequestStore.setState({ pending: { kind: 'existing', ref, existing } })
    return
  }
  if (ref.kind === 'pull-request') {
    const detail = await window.refract.pullRequests.detail(ref.repositoryId, ref.number)
    // Fail closed: an unverifiable pull request gets the untrusted-code warning.
    const isFork = !detail.ok || detail.value.isFork
    const repository = useRepositoriesStore.getState().repositories.find((candidate) => candidate.id === ref.repositoryId)
    const prompt = startPromptFor({ isFork, projectTrusted: isProjectTrusted(repository) })
    if (prompt === 'fork') {
      useStartSessionRequestStore.setState({ pending: { kind: 'fork', ref, owner: detail.ok ? (detail.value.headRepositoryOwner ?? null) : null } })
      return
    }
    if (prompt === 'untrusted-project') {
      useStartSessionRequestStore.setState({ pending: { kind: 'untrusted-project', ref } })
      return
    }
  }
  await startSessionNow(ref)
}

export function openExistingSession(session: Session): void {
  useSplitStore.getState().replaceFocused(session.id)
  useViewStore.getState().openChat()
}