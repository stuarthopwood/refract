import { create } from 'zustand'
import { notifyPersistentError, useRepositoriesStore, useSplitStore, useViewStore } from '@/state'
import { isProjectTrusted } from '@/lib/project-trust'
import { createSessionFromItem, findExistingSession, type ItemRef } from './startSessionFromItem'
import type { Session } from '../../../shared/model'

type UntrustedProject = { kind: 'untrusted-project'; repositoryId: string; start: () => void | Promise<void> }

type Pending =
  | { kind: 'existing'; ref: ItemRef; existing: Session }
  | { kind: 'fork'; ref: ItemRef; owner: string | null }
  | UntrustedProject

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

// Projects the developer has already been asked about since the app started; the prompt shows once each.
const askedRepositoryIds = new Set<string>()

/** Records the developer's trust in the Project, then starts the Session; a failed save stops the start. */
export async function trustProjectAndStart({ repositoryId, start }: UntrustedProject): Promise<void> {
  askedRepositoryIds.add(repositoryId)
  const failure = await useRepositoriesStore.getState().setTrusted(repositoryId, true)
  if (failure) {
    notifyPersistentError(`Couldn't trust the Project: ${failure}`)
    return
  }
  await start()
}

/** Starts the Session with the Project left untrusted (FR-612); it will not be asked again this run. */
export async function startWithoutTrusting({ repositoryId, start }: UntrustedProject): Promise<void> {
  askedRepositoryIds.add(repositoryId)
  await start()
}

/**
 * Entry point for every Session start in a Project (the quick create, the branch picker, the
 * palette and issue or pull request starts): the first start in a Project that is not trusted
 * asks for trust before it runs (FR-605); every other start runs at once.
 */
export function requestProjectSessionStart(repositoryId: string, start: () => void | Promise<void>): void {
  const repository = useRepositoriesStore.getState().repositories.find((candidate) => candidate.id === repositoryId)
  if (!repository || isProjectTrusted(repository) || askedRepositoryIds.has(repositoryId)) {
    void start()
    return
  }
  useStartSessionRequestStore.setState({ pending: { kind: 'untrusted-project', repositoryId, start } })
}

/** Entry point for every issue or pull request start: asks first when an open Session already covers the item, the pull request is from a fork, or the Project is untrusted, else creates one. */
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
    if (isFork) {
      useStartSessionRequestStore.setState({ pending: { kind: 'fork', ref, owner: detail.ok ? (detail.value.headRepositoryOwner ?? null) : null } })
      return
    }
  }
  requestProjectSessionStart(ref.repositoryId, () => startSessionNow(ref))
}

export function openExistingSession(session: Session): void {
  useSplitStore.getState().replaceFocused(session.id)
  useViewStore.getState().openChat()
}