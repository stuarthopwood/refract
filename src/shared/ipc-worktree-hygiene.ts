// Worktree hygiene wire types (#657, FR-557): what a Session delete could not finish.

export const IPC_WORKTREE_HYGIENE_REQUESTS = {
  SESSIONS_DELETE_RESIDUE: 'sessions.deleteResidue',
  WORKTREES_LEFTOVER_LIST: 'worktrees.leftoverList',
  WORKTREES_LEFTOVER_REMOVE: 'worktrees.leftoverRemove'
} as const

/** `needs-confirm`: more to lose than confirmed; `held`: a named program holds a file. */
export type DeleteResidue = 'worktree' | 'branch' | 'conversation' | 'needs-confirm' | 'held'

export interface DeleteResidueRow {
  id: string
  residue: DeleteResidue[]
}

/** The counts the Delete dialog showed; a retry sends them so only shown counts can be confirmed. */
export interface DeleteConfirmedCounts {
  uncommittedFiles: number
  unpushedCommits: number
}

const RESIDUE_WORDS: Record<DeleteResidue, string> = {
  worktree: 'worktree folder',
  branch: 'branch',
  conversation: 'conversation files',
  'needs-confirm': 'uncommitted work to confirm',
  held: 'files held open by a program'
}

/** The words the row uses to name what is left, in the order the delete runs. */
export function describeResidue(residue: readonly DeleteResidue[]): string {
  return residue.map((r) => RESIDUE_WORDS[r]).join(', ')
}

/** A `folder` is a worktree folder no Session owns; a `branch` is a generated-name branch none owns. */
export type LeftoverKind = 'folder' | 'branch'

/** One row of the Leftover worktrees list; `path` and `sizeBytes` are null for a branch, and `sizeBytes` for a folder too big or slow to measure. */
export interface LeftoverWorktree {
  projectId: string
  projectName: string
  kind: LeftoverKind
  name: string
  path: string | null
  sizeBytes: number | null
  hasUncommittedWork: boolean
  hasUnpushedWork: boolean
}

/** A Project whose scan failed, so its rows are missing from the list rather than clean. */
export interface LeftoverScanFailure {
  projectId: string
  message: string
}

/** What `worktrees.leftoverList` answers: the rows found and the Projects that could not be scanned. */
export interface LeftoverList {
  rows: LeftoverWorktree[]
  failedProjects: LeftoverScanFailure[]
}

/** `confirmed` must be true to remove one that holds uncommitted or unpushed work; without it Remove refuses with `confirm-required`. */
export interface LeftoverRemoveRequest {
  projectId: string
  kind: LeftoverKind
  name: string
  confirmed: boolean
}
