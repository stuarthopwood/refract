import { ClipboardPasteIcon, ClipboardTypeIcon, CopyIcon, ScissorsIcon, TextSelectIcon } from 'lucide-react'
import { ContextMenuItem, ContextMenuSeparator, ContextMenuShortcut } from '@/components/ui/context-menu'
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut } from '@/components/ui/dropdown-menu'
import { chordText, findAction, isActionEnabled } from './actionRegistry'

export type MenuKind = 'context' | 'dropdown'

interface ActionMenuItemOptions {
  kind?: MenuKind
  /** Overrides the registry label for this menu. */
  label?: string
  /** Runs the action; defaults to `action.run`. A menu that must defer it until close passes its own. */
  onSelect?: () => void
  /** Turns the item off on top of the registry's own `when`, for state only the caller knows. */
  disabled?: boolean
  /** Why the item is off, shown under its label and read as its description. */
  description?: string
}

/** A separator for the given menu kind. */
export function menuSeparator(kind: MenuKind = 'context') {
  return kind === 'dropdown' ? <DropdownMenuSeparator /> : <ContextMenuSeparator />
}

/** A menu item for a registered action: label, icon, chord hint, disabled from `when`, runs on select. Null for an unknown id. */
export function actionMenuItem(id: string, options: ActionMenuItemOptions = {}) {
  const action = findAction(id)
  if (!action) return null
  const { kind = 'context', label = action.label, onSelect = action.run, disabled: forcedOff = false, description } = options
  const disabled = forcedOff || !isActionEnabled(action)
  const hint = action.chord ? chordText(action.chord) : undefined
  const text = description ? (
    <span className="flex flex-col">
      {label}
      <span className="text-xs text-muted-foreground">{description}</span>
    </span>
  ) : (
    label
  )
  if (kind === 'dropdown') {
    return (
      <DropdownMenuItem key={id} icon={action.icon} disabled={disabled} onSelect={onSelect}>
        {text}
        {hint && <DropdownMenuShortcut>{hint}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    )
  }
  return (
    <ContextMenuItem key={id} icon={action.icon} disabled={disabled} onSelect={onSelect}>
      {text}
      {hint && <ContextMenuShortcut>{hint}</ContextMenuShortcut>}
    </ContextMenuItem>
  )
}

export type TextEditAction = 'cut' | 'copy' | 'paste' | 'paste-text' | 'select-all'

interface TextEditItemsOptions {
  editable: boolean
  hasSelection: boolean
  hasText: boolean
  onSelect: (action: TextEditAction) => void
}

/** The text-field items, defined once: Cut, Copy, Paste, Paste as plain text, then Select all. */
export function textEditItems({ editable, hasSelection, hasText, onSelect }: TextEditItemsOptions) {
  return (
    <>
      <ContextMenuItem icon={ScissorsIcon} disabled={!editable || !hasSelection} onSelect={() => onSelect('cut')} aria-keyshortcuts="Control+X">
        Cut
        <ContextMenuShortcut aria-hidden>Ctrl+X</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuItem icon={CopyIcon} disabled={!hasSelection} onSelect={() => onSelect('copy')} aria-keyshortcuts="Control+C">
        Copy
        <ContextMenuShortcut aria-hidden>Ctrl+C</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuItem icon={ClipboardPasteIcon} disabled={!editable} onSelect={() => onSelect('paste')} aria-keyshortcuts="Control+V">
        Paste
        <ContextMenuShortcut aria-hidden>Ctrl+V</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuItem icon={ClipboardTypeIcon} disabled={!editable} onSelect={() => onSelect('paste-text')}>
        Paste as plain text
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem icon={TextSelectIcon} disabled={!hasText} onSelect={() => onSelect('select-all')} aria-keyshortcuts="Control+A">
        Select all
        <ContextMenuShortcut aria-hidden>Ctrl+A</ContextMenuShortcut>
      </ContextMenuItem>
    </>
  )
}
