import type { GitChangesFileEntry } from '../../../../shared/model'

export interface FolderBucket {
  /** POSIX-relative folder; `''` is the worktree root, whose files get no header. */
  folder: string
  entries: GitChangesFileEntry[]
}

/** Buckets a group's rows by their own folder, root files first, then folders in path order (#1839, FR-322). */
export function groupByFolder(entries: readonly GitChangesFileEntry[]): FolderBucket[] {
  const byFolder = new Map<string, GitChangesFileEntry[]>()
  for (const entry of entries) {
    const bucket = byFolder.get(entry.folder)
    if (bucket) bucket.push(entry)
    else byFolder.set(entry.folder, [entry])
  }
  return [...byFolder.entries()]
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a < b ? -1 : a > b ? 1 : 0))
    .map(([folder, bucket]) => ({ folder, entries: bucket }))
}

/** One key per group and folder, for the open state the store keeps beside `groupOpenBySession`. */
export const folderKey = (group: string, folder: string): string => `${group}\0${folder}`
