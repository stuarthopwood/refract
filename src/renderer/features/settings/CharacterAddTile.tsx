// Settings > Personal Agent > Character: the last cell of the tile grid, which opens the import menu.
import { FileArchiveIcon, FolderOpenIcon, PlusIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { CharacterTileWell } from '@/components/character-tile-well'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { CharacterImportKind } from '../../../shared/ipc-avatar'

export interface CharacterAddTileProps {
  /** An import is running: the label reads "Adding…" and the menu cannot open. */
  loading: boolean
  /** The id of the import-error note, when one is showing. */
  describedBy?: string
  onImport(kind: CharacterImportKind): void
}

/** A quiet dashed tile, outside the radio group because it is an action, with a menu of the two pack sources. It stays usable while no placement is on, since importing needs none. */
export function CharacterAddTile({ loading, describedBy, onImport }: CharacterAddTileProps) {
  const [open, setOpen] = useState(false)
  const tileRef = useRef<HTMLButtonElement>(null)
  return (
    // A request made while busy is dropped, not latched: otherwise the menu would pop open when the import ends.
    <DropdownMenu open={open} onOpenChange={(next) => setOpen(next && !loading)}>
      <DropdownMenuTrigger asChild>
        {/* The busy spinner takes the radio mark's corner so the tile never grows. */}
        <Button ref={tileRef} type="button" variant="ghost-muted" size="tile" loading={loading} spinnerPlacement="corner" aria-describedby={describedBy}>
          <CharacterTileWell>
            <PlusIcon aria-hidden className="size-6 text-muted-foreground" />
          </CharacterTileWell>
          <span className="min-h-8 w-full [overflow-wrap:anywhere]">{loading ? 'Adding…' : 'Add avatar'}</span>
        </Button>
      </DropdownMenuTrigger>
      {/* A native file dialog follows a pick; focus must come back to this tile, not to the body. */}
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          tileRef.current?.focus()
        }}
      >
        <DropdownMenuItem icon={FolderOpenIcon} onSelect={() => onImport('folder')}>
          Import folder…
        </DropdownMenuItem>
        <DropdownMenuItem icon={FileArchiveIcon} onSelect={() => onImport('zip')}>
          Import zip…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
