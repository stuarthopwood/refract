import { useEffect, useState } from 'react'
import { spellTargetOf, type SpellTarget } from '@/features/menus/fieldSpelling'
import type { TextField, TextFieldMenuAction } from '@/features/menus/textFieldActions'
import { spellingItems, textEditItems } from '@/features/palette/menuItems'

export interface TextFieldMenuState {
  hasSelection: boolean
  editable: boolean
  hasText: boolean
}

type Spelling = SpellTarget & { misspelt: boolean; suggestions: string[] }

/**
 * The one text-field context menu body (#1851): spelling suggestions and "Add to dictionary" for
 * the word at the caret, then Cut, Copy, Paste, Paste as plain text and Select all. `AppContextMenu`
 * renders it for every editable `Input` and `Textarea`, composer included. Mounted when the menu opens, so each
 * open asks the Rust spell checker afresh; a field with `spellCheck={false}` gets no spelling items.
 */
export function TextFieldMenuItems({ field, state, onPick }: { field: TextField; state: TextFieldMenuState; onPick: (action: TextFieldMenuAction) => void }) {
  const [spelling, setSpelling] = useState<Spelling | null>(null)

  useEffect(() => {
    setSpelling(null)
    const target = spellTargetOf(field)
    if (!target) return
    let current = true
    void window.refract.spellcheck
      .suggest(target.word, navigator.language)
      .then((result) => {
        if (result.ok && current) setSpelling({ ...target, ...result.value })
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [field])

  return (
    <>
      {spelling &&
        spellingItems({
          ...spelling,
          onReplace: (replace) => onPick({ replace, word: spelling.word, start: spelling.start, end: spelling.end }),
          onAdd: () => onPick({ addWord: spelling.word })
        })}
      {textEditItems({ ...state, onSelect: onPick })}
    </>
  )
}
