import type { FilePreview } from '../../../../shared/model'
import type { DiskConflict, EditorBuffer } from './editor-buffers'

/** What the disk did to a tab that holds unsaved edits (FR-035, FR-042). A clean tab never has one: it reloads quietly. */
export type DiskChange = { kind: 'changed'; diskHash: string | null } | { kind: 'deleted' }

interface DiskChangeInput {
  preview: FilePreview | null
  buffer: Pick<EditorBuffer, 'hash'> | undefined
  dirty: boolean
  /** A `writeFile` that lost to a newer disk version. */
  conflict: DiskConflict | undefined
}

export function diskChangeFor({ preview, buffer, dirty, conflict }: DiskChangeInput): DiskChange | null {
  if (!dirty || !buffer) return null
  if (preview?.kind === 'deleted') return { kind: 'deleted' }
  if (conflict) return { kind: 'changed', diskHash: conflict.diskHash }
  // A reload that read a hash other than the one the text is based on means someone else wrote the file.
  if (preview?.kind === 'markdown' && preview.hash !== undefined && preview.hash !== buffer.hash) return { kind: 'changed', diskHash: preview.hash }
  return null
}
