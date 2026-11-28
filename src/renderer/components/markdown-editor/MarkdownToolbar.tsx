import * as React from 'react'
import { Toolbar as ToolbarPrimitive } from 'radix-ui'
import { Bold, Code, Heading, Italic, Link, List, ListChecks, ListOrdered, Quote, type LucideIcon } from 'lucide-react'
import { ToolbarIconButton } from './ToolbarIconButton'
import {
  applyBold,
  applyBulletedList,
  applyCode,
  applyHeading,
  applyItalic,
  applyLink,
  applyNumberedList,
  applyQuote,
  applyTaskList,
  type EditState
} from './markdownFormat'

export interface MarkdownAction {
  id: string
  label: string
  Icon: LucideIcon
  shortcut?: string
  apply: (state: EditState) => EditState
}

export const MARKDOWN_ACTIONS: readonly MarkdownAction[] = [
  { id: 'heading', label: 'Heading', Icon: Heading, apply: applyHeading },
  { id: 'bold', label: 'Bold', Icon: Bold, shortcut: 'Ctrl+B', apply: applyBold },
  { id: 'italic', label: 'Italic', Icon: Italic, shortcut: 'Ctrl+I', apply: applyItalic },
  { id: 'quote', label: 'Quote', Icon: Quote, apply: applyQuote },
  { id: 'code', label: 'Code', Icon: Code, apply: applyCode },
  { id: 'link', label: 'Link', Icon: Link, shortcut: 'Ctrl+K', apply: applyLink },
  { id: 'bulleted-list', label: 'Bulleted list', Icon: List, apply: applyBulletedList },
  { id: 'numbered-list', label: 'Numbered list', Icon: ListOrdered, apply: applyNumberedList },
  { id: 'task-list', label: 'Task list', Icon: ListChecks, apply: applyTaskList }
]

interface MarkdownToolbarProps {
  onAction: (action: MarkdownAction) => void
  disabled?: boolean
  /** `aria-pressed` per action id for the toggles the caret sits in; an id left out is a plain action. */
  pressed?: Readonly<Record<string, boolean>>
}

export function MarkdownToolbar({ onAction, disabled, pressed }: MarkdownToolbarProps) {
  return (
    <ToolbarPrimitive.Root aria-label="Markdown formatting" className="flex items-center gap-1">
      {MARKDOWN_ACTIONS.map((action) => (
        <ToolbarIconButton
          key={action.id}
          label={action.label}
          Icon={action.Icon}
          shortcut={action.shortcut}
          disabled={disabled}
          pressed={pressed?.[action.id]}
          onPress={() => onAction(action)}
        />
      ))}
    </ToolbarPrimitive.Root>
  )
}
