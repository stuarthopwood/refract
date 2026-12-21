// Settings > Personal Agent > Character (#2514, FR-067 to FR-071): what is wrong with the user's packs, and the way to fix it.
import { ExternalLink } from '@/components/ExternalLink'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import type { RejectedCharacterPack } from '../../../shared/ipc-avatar'

export const CHARACTER_PACKS_DOCS_URL = 'https://github.com/stuarthopwood/refract/blob/main/docs/design/character-packs.md'

export interface CharacterPickerFooterProps {
  rejected: readonly RejectedCharacterPack[]
  /** The stored character is a pack that is no longer in the list, so the default is shown. */
  missingId?: string
  /** The backend's reason the characters folder could not be opened. */
  folderError?: string
  showingFolder?: boolean
  onShowFolder(): void
}

/** One line per rejected pack: the folder, then the rule it broke, with the file added when the rule does not name it. */
export function rejectedPackText({ folder, file, reason }: RejectedCharacterPack): string {
  return file === null || reason.includes(file) ? `${folder}: ${reason}` : `${folder}: ${reason} (${file})`
}

const ROW_CLASS = 'px-0 [overflow-wrap:anywhere]'

/** Rejected packs, a missing-pack note, the folder button and the guide link, under the tiles. */
export function CharacterPickerFooter({ rejected, missingId, folderError, showingFolder = false, onShowFolder }: CharacterPickerFooterProps) {
  return (
    <div className="mt-2 flex flex-col gap-1">
      {rejected.map((pack) => (
        <InlineStatus key={`${pack.folder}/${pack.file ?? ''}`} tone="error" density="compact" className={ROW_CLASS}>
          {rejectedPackText(pack)}
        </InlineStatus>
      ))}
      {missingId !== undefined && (
        <InlineStatus tone="notice" density="compact" className={ROW_CLASS}>
          Your character pack {missingId} is missing, so the default is shown.
        </InlineStatus>
      )}
      {folderError !== undefined && (
        <InlineStatus tone="error" density="compact" className={ROW_CLASS}>
          Could not open the characters folder: {folderError}
        </InlineStatus>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Button type="button" variant="ghost" size="sm" loading={showingFolder} onClick={onShowFolder}>
          Show characters folder
        </Button>
        <ExternalLink href={CHARACTER_PACKS_DOCS_URL} className="text-xs underline">
          How to make a character pack
        </ExternalLink>
      </div>
    </div>
  )
}
