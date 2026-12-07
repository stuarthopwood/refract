import type { GitChangesFileEntry, GitChangesSnapshot } from '../../../../shared/model'

export const gitEntry = (path: string, over: Partial<GitChangesFileEntry> = {}): GitChangesFileEntry => ({
  path,
  folder: '',
  mark: 'modified',
  additions: 1,
  deletions: 2,
  partial: false,
  ...over
})

export const gitGroups = (groups: Partial<GitChangesSnapshot['groups']>): GitChangesSnapshot['groups'] => ({
  conflicts: [],
  staged: [],
  changes: [],
  untracked: [],
  ...groups
})

/**
 * A render-less stand-in for `useState` and `useRef` (the repo has no jsdom): state lives in cells numbered by call order,
 * so calling the hook or component again after `beginRender()` reads whatever the handlers last set.
 */
export const stateHarness = {
  cells: [] as unknown[],
  index: 0,
  reset(): void {
    this.cells = []
    this.index = 0
  },
  beginRender(): void {
    this.index = 0
  },
  useState<T>(initial: T): [T, (next: T) => void] {
    const slot = this.index++
    if (!(slot in this.cells)) this.cells[slot] = initial
    return [this.cells[slot] as T, (next) => void (this.cells[slot] = next)]
  },
  useRef<T>(initial: T): { current: T } {
    const slot = this.index++
    if (!(slot in this.cells)) this.cells[slot] = { current: initial }
    return this.cells[slot] as { current: T }
  }
}
