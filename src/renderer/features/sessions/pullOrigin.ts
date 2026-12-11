import { notify, notifyInfo, notifyPersistentError } from '@/state'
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
  /** `error` stays until dismissed; `info` times out. */
  tone: 'info' | 'error'
  text: string
}

/** The toast a finished pull shows; a refusal carries its own explanation. */
export function pullOriginNotice(result: PullOriginResult): PullOriginNotice {
  switch (result.outcome) {
    case 'pulled':
      return { tone: 'info', text: `Pulled ${result.commits} ${result.commits === 1 ? 'commit' : 'commits'} into ${result.branch}` }
    case 'upToDate':
      return { tone: 'info', text: 'Already up to date' }
    case 'refused':
      return { tone: 'error', text: result.message }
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
    const notice = pullOriginNotice(result.value)
    if (notice.tone === 'info') notifyInfo(notice.text)
    else notifyPersistentError(notice.text)
  } catch (error) {
    notifyPersistentError(`Couldn't pull ${repository.name} from origin: ${error instanceof Error ? error.message : String(error)}`)
  }
}
