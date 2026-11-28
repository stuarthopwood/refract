import { describe, expect, it } from 'vitest'
import type { FilePreview } from '../../../../shared/model'
import { diskChangeFor } from './disk-change'

const md = (hash: string): FilePreview => ({ path: 'a.md', kind: 'markdown', content: 'x', hash })
const buffer = { hash: 'h1' }

describe('diskChangeFor', () => {
  it('raises nothing for a clean tab, which reloads quietly', () => {
    expect(diskChangeFor({ preview: md('h2'), buffer, dirty: false, conflict: undefined })).toBeNull()
  })

  it('raises nothing while the disk still holds the text the edits are based on', () => {
    expect(diskChangeFor({ preview: md('h1'), buffer, dirty: true, conflict: undefined })).toBeNull()
  })

  it('raises the changed bar when a dirty tab sees a different disk hash', () => {
    expect(diskChangeFor({ preview: md('h2'), buffer, dirty: true, conflict: undefined })).toEqual({ kind: 'changed', diskHash: 'h2' })
  })

  it('raises the changed bar for a save that lost to a newer disk version', () => {
    expect(diskChangeFor({ preview: md('h1'), buffer, dirty: true, conflict: { diskHash: 'h3' } })).toEqual({ kind: 'changed', diskHash: 'h3' })
  })

  it('raises the deleted state and keeps the text for a dirty tab whose file is gone', () => {
    expect(diskChangeFor({ preview: { path: 'a.md', kind: 'deleted' }, buffer, dirty: true, conflict: undefined })).toEqual({ kind: 'deleted' })
  })

  it('raises nothing without a buffer to protect', () => {
    expect(diskChangeFor({ preview: md('h2'), buffer: undefined, dirty: true, conflict: undefined })).toBeNull()
  })
})
