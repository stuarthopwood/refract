// Pull from origin (FR-942, #2717). Split out of `ipc.ts` (over its line cap): `RefractApi`'s
// `repositories` member intersects this.
import type { Result } from './ipc'

export const IPC_REPOSITORIES_PULL_REQUESTS = {
  REPOSITORIES_PULL_ORIGIN: 'repositories.pullOrigin'
} as const

export interface PullOriginRequest {
  repositoryId: string
}

/** Why a pull changed nothing: each is a state the developer fixes, not an error. */
export type PullOriginRefusal = 'dirty' | 'detached' | 'noUpstream' | 'diverged' | 'sessionWorking' | 'noOrigin'

export type PullOriginResult =
  | { outcome: 'pulled'; branch: string; commits: number }
  | { outcome: 'upToDate'; branch: string }
  | { outcome: 'refused'; reason: PullOriginRefusal; message: string }

export interface RepositoriesPullApi {
  /** Fast-forwards the Project's main checkout (never a Session worktree) from its current branch's `origin` counterpart. */
  pullOrigin(repositoryId: string): Promise<Result<PullOriginResult>>
}
