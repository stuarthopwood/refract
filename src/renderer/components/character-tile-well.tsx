import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** The square picture well's footprint, shared with the loading skeleton so every cell of the character grid is one size. */
export const CHARACTER_TILE_WELL_CLASS = 'aspect-square h-auto w-14 max-w-full'

/** The muted square that holds a character's idle frame (or the Add avatar plus) on a picker tile. */
export function CharacterTileWell({ className, children }: { className?: string; children?: ReactNode }) {
  return <span className={cn('flex items-center justify-center rounded-md bg-muted', CHARACTER_TILE_WELL_CLASS, className)}>{children}</span>
}
