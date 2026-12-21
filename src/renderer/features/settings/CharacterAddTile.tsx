// Settings > Personal Agent > Character: the last cell of the tile grid, which opens the import menu.
import { FileArchiveIcon, FolderOpenIcon, PlusIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { CharacterImportKind } from '../../../shared/ipc-avatar'

export interface CharacterAddTileProps {
  /** An import is running: the label reads "Adding…" and the menu cannot open. */
  loading: boolean
  /** The tile cannot be used at all (for example while the character list is loading). */
  disabled: boolean
  /** The id of the import-error note, when one is showing. */
  describedBy?: string
  onImport(kind: CharacterImportKind): void
}

// The same square picture well the character tiles use, so every cell of the grid has one footprint.
const WELL_CLASS = 'aspect-square h-auto w-14 max-w-full'

/** A quiet dashed tile, outside the radio group because it is an action, with a menu of the two pack sources. */
export function CharacterAddTile({ loading, disabled, describedBy, onImport }: CharacterAddTileProps) {
  const [open, setOpen] = useState(false)
  const tileRef = useRef<HTMLButtonElement>(null)
  return (
    <DropdownMenu open={open && !loading && !disabled} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        {/* The busy spinner takes the radio mark's corner so the tile never grows. */}
        <Button
          ref={tileRef}
          type="button"
          variant="ghost-muted"
          size="tile"
          loading={loading}
          disabled={disabled}
          aria-describedby={describedBy}
          className="relative [&>svg]:absolute [&>svg]:top-1 [&>svg]:left-1"
        >
          <span className={`flex items-center justify-center rounded-md bg-muted ${WELL_CLASS}`}>
            <PlusIcon aria-hidden className="size-6 text-muted-foreground" />
          </span>
          <span className="line-clamp-2 min-h-8 w-full [overflow-wrap:anywhere]">{loading ? 'Adding…' : 'Add avatar'}</span>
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
