import { describe, expect, it } from 'vitest'
import type { GitChangesFileEntry } from '../../../../shared/model'
import { folderKey, groupByFolder } from './group-by-folder'

const file = (path: string): GitChangesFileEntry => ({
  path,
  folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
  mark: 'modified',
  additions: 1,
  deletions: 0,
  partial: false
})

describe('groupByFolder', () => {
  it('puts_root_files_first_then_folders_in_path_order_keeping_each_files_own_order', () => {
    const buckets = groupByFolder([file('src/b.ts'), file('README.md'), file('src/a.ts'), file('docs/x.md'), file('src/ui/c.ts')])
    expect(buckets.map((b) => [b.folder, b.entries.map((e) => e.path)])).toEqual([
      ['', ['README.md']],
      ['docs', ['docs/x.md']],
      ['src', ['src/b.ts', 'src/a.ts']],
      ['src/ui', ['src/ui/c.ts']]
    ])
  })

  it('returns_nothing_for_an_empty_group', () => {
    expect(groupByFolder([])).toEqual([])
  })

  it('keys_a_folder_per_group_so_the_same_folder_in_two_groups_opens_independently', () => {
    expect(folderKey('staged', 'src')).not.toBe(folderKey('changes', 'src'))
  })
})
