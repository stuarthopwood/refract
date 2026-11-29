import { TransientCue } from '@/components/TransientCue'

/**
 * The visible "Draft cleared" cue, only while the composer is still empty. It sits in the composer's top padding (the nearest
 * positioned ancestor must be the composer root), so showing or hiding it never moves the composer.
 */
export function DraftClearedCue({ active, text }: { active: boolean; text: string }) {
  return (
    <TransientCue show={active && text === ''} className="pointer-events-none absolute left-4 top-0 leading-4">
      Draft cleared. Undo (Ctrl+Z)
    </TransientCue>
  )
}
