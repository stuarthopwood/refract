import { useEffect, useState } from 'react'
import { lookupSpelling, type SpellingResult } from '@/features/menus/fieldSpelling'
import type { TextField, TextFieldMenuAction } from '@/features/menus/textFieldActions'
import { spellingItems, spellingPendingItem } from '@/features/menus/spellingMenuItems'
import { textEditItems } from '@/features/palette/menuItems'

export interface TextFieldMenuState {
  hasSelection: boolean
  editable: boolean
  hasText: boolean
}

type Spelling = SpellingResult | 'checking' | null

/**
 * The one text-field context menu body (#1851): spelling suggestions and "Add to dictionary" for the word at the caret,
 * then Cut, Copy, Paste, Paste as plain text and Select all. Mounted when the menu opens, so each open asks the Rust
 * spell checker afresh; `spellCheck={false}` fields get none. While the answer is pending a disabled "Checking
 * spelling..." row holds the group's place so Cut/Copy/Paste do not jump under the pointer.
 */
export function TextFieldMenuItems({ field, state, onPick }: { field: TextField; state: TextFieldMenuState; onPick: (action: TextFieldMenuAction) => void }) {
  const [spelling, setSpelling] = useState<Spelling>(null)

  useEffect(() => {
    const cancel = lookupSpelling(field, (word) => window.refract.spellcheck.suggest(word, navigator.language), setSpelling)
    setSpelling(cancel ? 'checking' : null)
    return cancel ?? undefined
  }, [field])

  return (
    <>
      {spelling === 'checking' && spellingPendingItem()}
      {spelling && spelling !== 'checking' &&
        spellingItems({
          ...spelling,
          onReplace: (replace) => onPick({ replace, word: spelling.word, start: spelling.start, end: spelling.end }),
          onAdd: () => onPick({ addWord: spelling.word })
        })}
      {textEditItems({ ...state, onSelect: onPick })}
    </>
  )
}
