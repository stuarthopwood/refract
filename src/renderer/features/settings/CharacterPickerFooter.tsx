// Settings > Personal Agent > Character: the way to fix the user's packs, then what is wrong with them.
import { ExternalLink } from '@/components/ExternalLink'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import type { RejectedCharacterPack } from '../../../shared/ipc-avatar'

export const CHARACTER_PACKS_DOCS_URL = 'https://github.com/stuarthopwood/refract/blob/main/docs/design/character-packs.md'

const MAX_LISTED_PACKS = 5

/** The id of the import-error note, so the Add avatar tile can describe itself with it while it shows. */
export const CHARACTER_IMPORT_ERROR_ID = 'personal-agent-character-import-error'

export interface CharacterPickerFooterProps {
  rejected: readonly RejectedCharacterPack[]
  /** The stored character is a pack that is no longer in the list, so the default is shown. */
  missingId?: string
  /** The id the missing-pack note carries, so the radio group can describe itself with it. */
  missingNoteId?: string
  /** The backend's reason the characters folder could not be opened. */
  folderError?: string
  showingFolder?: boolean
  /** Why the last avatar import was refused; separate from the folder error, which the focus rescan clears and this does not. */
  importError?: string
  /** The catalogue is still loading: the folder button is disabled and the status rows wait for the scan. */
  loading?: boolean
  onShowFolder(): void
}

/** One line per rejected pack: `folder: file: reason`, `folder: reason` when the whole pack failed, or the bare reason for the overflow row (empty folder). */
export function rejectedPackText({ folder, file, reason }: RejectedCharacterPack): string {
  if (folder === '') return reason
  return file === null ? `${folder}: ${reason}` : `${folder}: ${file}: ${reason}`
}

const ROW_CLASS = 'px-2 [overflow-wrap:anywhere]'
const LIST_CLASS = 'flex list-disc flex-col gap-1 pr-2 pl-6 text-xs text-muted-foreground [overflow-wrap:anywhere]'

/** One alert with the count, then a plain list of the first few rows; the overflow row always stays in view. */
function RejectedPacks({ rejected }: { rejected: readonly RejectedCharacterPack[] }) {
  const packs = rejected.filter((pack) => pack.folder !== '')
  const notes = rejected.filter((pack) => pack.folder === '').map(rejectedPackText)
  if (packs.length === 0 && notes.length === 0) return null
  const listed = packs.slice(0, MAX_LISTED_PACKS)
  const hidden = packs.length - listed.length
  return (
    <>
      <InlineStatus tone="error" density="compact" className={ROW_CLASS}>
        {packs.length > 0 ? `${packs.length} character ${packs.length === 1 ? 'pack' : 'packs'} could not load` : notes[0]}
      </InlineStatus>
      {packs.length > 0 && (
        <ul className={LIST_CLASS}>
          {listed.map((pack) => (
            <li key={`${pack.folder}/${pack.file ?? ''}`}>{rejectedPackText(pack)}</li>
          ))}
          {hidden > 0 && <li className="list-none">and {hidden} more</li>}
          {notes.map((note) => (
            <li key={note} className="list-none">
              {note}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** The folder button and guide link under the tiles, then the rejected packs, a missing-pack note and a folder error. */
export function CharacterPickerFooter({ rejected, missingId, missingNoteId, folderError, importError, showingFolder = false, loading = false, onShowFolder }: CharacterPickerFooterProps) {
  return (
    <div className="mt-2 flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Button type="button" variant="ghost" size="sm" loading={showingFolder} disabled={loading} onClick={onShowFolder}>
          Show characters folder
        </Button>
        <ExternalLink href={CHARACTER_PACKS_DOCS_URL} className="min-h-6 px-2 text-compact underline">
          How to make a character pack
        </ExternalLink>
      </div>
      {!loading && (
        <>
          {importError !== undefined && (
            <InlineStatus id={CHARACTER_IMPORT_ERROR_ID} tone="error" density="compact" className={ROW_CLASS}>
              {importError}
            </InlineStatus>
          )}
          <RejectedPacks rejected={rejected} />
          {missingId !== undefined && (
            <InlineStatus id={missingNoteId} tone="notice" density="compact" className={ROW_CLASS}>
              Your character pack {missingId} is missing, so the default is shown.
            </InlineStatus>
          )}
          {folderError !== undefined && (
            <InlineStatus tone="error" density="compact" className={ROW_CLASS}>
              Could not open the characters folder: {folderError}
            </InlineStatus>
          )}
        </>
      )}
    </div>
  )
}
