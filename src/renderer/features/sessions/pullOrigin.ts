import { toast } from 'sonner'
import { notify, notifyPersistentError, notifyQuiet } from '@/state'
import type { PullOriginResult } from '../../../shared/ipc-repositories-pull'
import type { Repository, RepositoryRemote } from '../../../shared/model'

/** Whether the Project's menu offers "Pull from origin", and whether a pull is already running. */
export type PullOriginMenuState = 'hidden' | 'idle' | 'running'

/** Only a Project with a remote named `origin` can pull from it. */
export function pullOriginMenuState(remote: RepositoryRemote | undefined, running: boolean): PullOriginMenuState {
  if (remote?.kind !== 'has' || !remote.hasOriginRemote) return 'hidden'
  return running ? 'running' : 'idle'
}

export interface PullOriginNotice {
  /** `warning` is a refusal and stays until dismissed; `quiet` times out. */
  tone: 'quiet' | 'warning'
  text: string
  /** Per Project, so two Projects pulling at once never share one toast. */
  id: string
}

/** The toast a finished pull shows, naming the Project; a refusal carries its own explanation. */
export function pullOriginNotice(result: PullOriginResult, repository: Pick<Repository, 'id' | 'name'>): PullOriginNotice {
  const id = `pull-origin:${repository.id}`
  switch (result.outcome) {
    case 'pulled':
      return {
        tone: 'quiet',
        id,
        text: `Pulled ${result.commits} ${result.commits === 1 ? 'commit' : 'commits'} into ${result.branch} for ${repository.name}`
      }
    case 'upToDate':
      return { tone: 'quiet', id, text: `${repository.name} is already up to date` }
    case 'refused':
      return { tone: 'warning', id, text: `Couldn't pull ${repository.name}: ${result.message}` }
  }
}

/** Pulls the Project's main checkout from origin and reports the outcome; a thrown failure is shown, never silent. */
export async function pullProjectFromOrigin(repository: Pick<Repository, 'id' | 'name'>): Promise<void> {
  try {
    const result = await window.refract.repositories.pullOrigin(repository.id)
    if (!result.ok) {
      notify(result.error)
      return
    }
    const notice = pullOriginNotice(result.value, repository)
    if (notice.tone === 'quiet') notifyQuiet(notice.text, notice.id)
    else toast.warning(notice.text, { id: notice.id, duration: Infinity, closeButton: true })
  } catch (error) {
    notifyPersistentError(`Couldn't pull ${repository.name}: ${error instanceof Error ? error.message : String(error)}`, {
      id: `pull-origin-error:${repository.id}`
    })
  }
}
