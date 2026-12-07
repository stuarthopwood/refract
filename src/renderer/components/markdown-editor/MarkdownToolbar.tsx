import * as React from 'react'
import { Toolbar as ToolbarPrimitive } from 'radix-ui'
import {
  Bold,
  Code,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Quote,
  SquareCode,
  Table,
  type LucideIcon
} from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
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

/** The Tab key indents, so the way out is stated where Indent is offered and again to a screen reader in the editor (FR-047). */
export const ESCAPE_HINT = 'Press Escape, then Tab within two seconds, to leave the editor.'

/** One toolbar button. `A` is the type of the entries of its `menu`: a button with a menu opens it instead of acting. */
interface ToolbarAction<A> {
  id: string
  label: string
  Icon: LucideIcon
  shortcut?: string
  /** Sentence under the label in the tooltip, for a hint the name cannot carry. */
  hint?: string
  menu?: readonly A[]
}

/** An action of the textarea editor: it transforms the text itself. */
export interface MarkdownAction extends ToolbarAction<never> {
  apply: (state: EditState) => EditState
}

/** An action of the CodeMirror editor: the pane maps its `id` to a state-to-transaction command. */
export interface EditorAction extends ToolbarAction<EditorAction> {}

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

/** The toolbar of FR-043, in its order. Outdent and Indent are the Tab keys, so Indent says how to leave the editor. */
export const EDITOR_ACTIONS: readonly EditorAction[] = [
  {
    id: 'heading',
    label: 'Heading',
    Icon: Heading,
    menu: [
      { id: 'heading-1', label: 'Heading 1', Icon: Heading1 },
      { id: 'heading-2', label: 'Heading 2', Icon: Heading2 },
      { id: 'heading-3', label: 'Heading 3', Icon: Heading3 }
    ]
  },
  { id: 'bold', label: 'Bold', Icon: Bold, shortcut: 'Ctrl+B' },
  { id: 'italic', label: 'Italic', Icon: Italic, shortcut: 'Ctrl+I' },
  { id: 'quote', label: 'Quote', Icon: Quote },
  { id: 'code', label: 'Inline code', Icon: Code },
  { id: 'code-block', label: 'Code block', Icon: SquareCode },
  { id: 'link', label: 'Link', Icon: Link, shortcut: 'Ctrl+K' },
  { id: 'bulleted-list', label: 'Bulleted list', Icon: List },
  { id: 'numbered-list', label: 'Numbered list', Icon: ListOrdered },
  { id: 'task-list', label: 'Task list', Icon: ListChecks },
  { id: 'outdent', label: 'Outdent', Icon: IndentDecrease, shortcut: 'Shift+Tab' },
  { id: 'indent', label: 'Indent', Icon: IndentIncrease, shortcut: 'Tab', hint: ESCAPE_HINT },
  { id: 'table', label: 'Table', Icon: Table }
]

interface ActionStripProps<A extends ToolbarAction<A>> {
  label: string
  actions: readonly A[]
  onAction: (action: A) => void
  disabled?: boolean
  /** `aria-pressed` per action id for the toggles the caret sits in; an id left out is a plain action. */
  pressed?: Readonly<Record<string, boolean>>
}

// The menu trigger opens on pointer down and on keys, so its button's own press has nothing to do.
const NO_PRESS = () => {}

interface MenuButtonProps<A extends ToolbarAction<A>> {
  action: A
  disabled?: boolean
  onAction: (action: A) => void
}

function MenuButton<A extends ToolbarAction<A>>({ action, disabled, onAction }: MenuButtonProps<A>) {
  // A choice hands focus to the editor through `onAction`; the menu must not take it back to its trigger on close.
  const chosen = React.useRef(false)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ToolbarIconButton label={action.label} Icon={action.Icon} shortcut={action.shortcut} hint={action.hint} disabled={disabled} onPress={NO_PRESS} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(event) => {
          if (chosen.current) event.preventDefault()
          chosen.current = false
        }}
      >
        {action.menu?.map((choice) => (
          <DropdownMenuItem
            key={choice.id}
            icon={choice.Icon}
            onSelect={() => {
              chosen.current = true
              onAction(choice)
            }}
          >
            {choice.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A `role="toolbar"`: one Tab stop, Arrow keys between its buttons. */
function ActionStrip<A extends ToolbarAction<A>>({ label, actions, onAction, disabled, pressed }: ActionStripProps<A>) {
  return (
    <ToolbarPrimitive.Root aria-label={label} className="flex flex-wrap items-center gap-1">
      {actions.map((action) =>
        action.menu ? (
          <MenuButton key={action.id} action={action} disabled={disabled} onAction={onAction} />
        ) : (
          <ToolbarIconButton
            key={action.id}
            label={action.label}
            Icon={action.Icon}
            shortcut={action.shortcut}
            hint={action.hint}
            disabled={disabled}
            pressed={pressed?.[action.id]}
            onPress={() => onAction(action)}
          />
        )
      )}
    </ToolbarPrimitive.Root>
  )
}

interface MarkdownToolbarProps {
  onAction: (action: MarkdownAction) => void
  disabled?: boolean
  pressed?: Readonly<Record<string, boolean>>
}

export function MarkdownToolbar({ onAction, disabled, pressed }: MarkdownToolbarProps) {
  return <ActionStrip label="Markdown formatting" actions={MARKDOWN_ACTIONS} onAction={onAction} disabled={disabled} pressed={pressed} />
}

interface MarkdownEditorToolbarProps {
  onAction: (action: EditorAction) => void
  disabled?: boolean
  pressed?: Readonly<Record<string, boolean>>
}

export function MarkdownEditorToolbar({ onAction, disabled, pressed }: MarkdownEditorToolbarProps) {
  return <ActionStrip label="Markdown formatting" actions={EDITOR_ACTIONS} onAction={onAction} disabled={disabled} pressed={pressed} />
}
