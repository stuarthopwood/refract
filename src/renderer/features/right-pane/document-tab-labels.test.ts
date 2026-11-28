import { describe, expect, it } from 'vitest'
import { documentTabAccessibleName, documentTabLabels } from './document-tab-labels'

const file = (path: string) => ({ kind: 'file' as const, path })

describe('documentTabLabels', () => {
  it('uses the bare file name when it is unique', () => {
    expect(documentTabLabels([file('src/a.ts'), file('src/b.ts')])).toEqual(['a.ts', 'b.ts'])
  })

  it('extends same-named files until they differ', () => {
    expect(documentTabLabels([file('a/src/index.ts'), file('b/src/index.ts')])).toEqual(['a/src/index.ts', 'b/src/index.ts'])
    expect(documentTabLabels([file('a/index.ts'), file('b/index.ts'), file('c.ts')])).toEqual(['a/index.ts', 'b/index.ts', 'c.ts'])
  })

  it('does not extend a file and its diff, which share one path', () => {
    expect(documentTabLabels([file('src/Button.tsx'), { kind: 'diff', group: 'staged', path: 'src/Button.tsx' }])).toEqual(['Button.tsx', 'Button.tsx'])
  })

  it('stops at the full path when one path is a suffix of another', () => {
    expect(documentTabLabels([file('index.ts'), file('src/index.ts')])).toEqual(['index.ts', 'src/index.ts'])
  })
})

describe('documentTabAccessibleName', () => {
  it('names a file by type and label', () => {
    expect(documentTabAccessibleName(file('src/index.ts'), 'index.ts')).toBe('File, index.ts')
  })

  it('names a diff by type, group and counts', () => {
    expect(documentTabAccessibleName({ kind: 'diff', group: 'staged', path: 'src/Button.tsx' }, 'Button.tsx', { additions: 12, deletions: 3 })).toBe(
      'Diff, Button.tsx, staged, +12 \u22123'
    )
  })

  it('leaves the counts out when none are known', () => {
    expect(documentTabAccessibleName({ kind: 'diff', group: 'changes', path: 'a.ts' }, 'a.ts')).toBe('Diff, a.ts, unstaged')
  })

  it('ends a no-longer-changed diff with that fact, after the counts', () => {
    expect(documentTabAccessibleName({ kind: 'diff', group: 'staged', path: 'a.ts', dead: true }, 'a.ts', { additions: 1, deletions: 2 })).toBe(
      'Diff, a.ts, staged, +1 \u22122, no longer changed'
    )
    expect(documentTabAccessibleName({ kind: 'diff', group: 'changes', path: 'a.ts', dead: true }, 'a.ts')).toBe('Diff, a.ts, unstaged, no longer changed')
  })

  it('does not call a live tab stale', () => {
    expect(documentTabAccessibleName({ kind: 'diff', group: 'changes', path: 'a.ts', dead: false }, 'a.ts')).not.toContain('no longer changed')
  })

  it('says a tab with unsaved edits is unsaved, before the stale note', () => {
    expect(documentTabAccessibleName({ ...file('notes/a.md'), dirty: true }, 'a.md')).toBe('File, a.md, unsaved')
    expect(documentTabAccessibleName({ ...file('notes/a.md'), dirty: true, dead: true }, 'a.md')).toBe('File, a.md, unsaved, no longer changed')
  })

  it('does not call a clean tab unsaved', () => {
    expect(documentTabAccessibleName({ ...file('notes/a.md'), dirty: false }, 'a.md')).not.toContain('unsaved')
  })
})
