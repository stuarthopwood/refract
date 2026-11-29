import { BookPlusIcon, SpellCheckIcon } from 'lucide-react'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'

/** The disabled placeholder shown while the spell checker answers, so the group above Cut/Copy/Paste already has a row. */
export function spellingPendingItem() {
  return (
    <>
      <ContextMenuItem key="spelling-pending" aria-disabled disabled icon={SpellCheckIcon} onSelect={(event) => event.preventDefault()}>
        Checking spelling…
      </ContextMenuItem>
      <ContextMenuSeparator />
    </>
  )
}

/** Takes the pending row's place when the word is spelt correctly, so Cut/Copy/Paste do not move when the answer lands. */
export function spellingNoneItem() {
  return (
    <>
      <ContextMenuItem key="spelling-none" aria-disabled disabled icon={SpellCheckIcon} onSelect={(event) => event.preventDefault()}>
        No spelling suggestions
      </ContextMenuItem>
      <ContextMenuSeparator />
    </>
  )
}

/** Spelling suggestions for the word at the caret (#1431) plus "Add to dictionary", shown above the text-edit items. A misspelt word with no suggestions still offers Add. */
export function spellingItems({ misspelt, suggestions, word, onReplace, onAdd }: { misspelt: boolean; suggestions: string[]; word: string; onReplace: (text: string) => void; onAdd: () => void }) {
  if (!misspelt) return spellingNoneItem()
  return (
    <>
      {suggestions.length === 0 && (
        <ContextMenuItem aria-disabled inset onSelect={(event) => event.preventDefault()}>
          <span className="opacity-50">No suggestions</span>
        </ContextMenuItem>
      )}
      {suggestions.map((suggestion) => (
        <ContextMenuItem key={suggestion} icon={SpellCheckIcon} onSelect={() => onReplace(suggestion)}>
          {suggestion}
        </ContextMenuItem>
      ))}
      <ContextMenuItem icon={BookPlusIcon} onSelect={onAdd}>
        Add “{word}” to dictionary
      </ContextMenuItem>
      <ContextMenuSeparator />
    </>
  )
}
