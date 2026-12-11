import { Fragment, useId, type ReactNode } from 'react'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { blurredIntoTextFieldMenu } from '@/features/menus/textFieldActions'
import type { SessionRowAction } from './sessionActions'
import type { useSessionRowActions } from './useSessionRowActions'
import { RefText } from '@/components/RefText'
import type { Repository } from '../../../shared/model'

type RowState = ReturnType<typeof useSessionRowActions>

/** A Session's branch in its row: the row is one button, so a reference in the name stays a non-focusable span (FR-258). */
export function RowBranchText({ branch, repository, sessionId }: { branch: string; repository: Repository | undefined; sessionId: string }) {
  return <RefText text={branch} repository={repository} sessionId={sessionId} nested />
}

/** What the row's two menus share on open: a previous New conversation or restore whose Radix close-autofocus
 *  never fired (superseded by this open) is settled first, before `menuOriginRef` is overwritten,
 *  so the stashed finish still resolves the origin it belongs to. */
function settlePreviousActions(row: RowState): void {
  const settled = row.settledConversationRef.current
  row.settledConversationRef.current = null
  row.conversationRequestedRef.current = false
  settled?.()
  const settledRestore = row.settledRestoreRef.current
  row.settledRestoreRef.current = null
  row.restoreRequestedRef.current = false
  settledRestore?.()
}

export function onDropdownOpenChange(row: RowState, open: boolean): void {
  if (!open) return
  settlePreviousActions(row)
  row.menuOriginRef.current = 'dropdown'
}

export function onContextMenuOpenChange(row: RowState, open: boolean): void {
  if (!open) return
  settlePreviousActions(row)
  row.menuOriginRef.current = 'context'
  // Shift+F10 and the Menu key open this menu from whatever already has focus (for example the
  // "..." trigger), not always the open button: prefer that element when it is inside this row.
  const active = document.activeElement
  row.contextMenuOpenerRef.current = active instanceof HTMLElement && row.rowRef.current?.contains(active) ? active : null
}

/** The row's rename field, identical on every screen that renders the shared Session row. */
export function SessionRenameInput({ row }: { row: RowState }) {
  return (
    <Input
      ref={row.renameInputRef}
      autoFocus
      value={row.draftName}
      onChange={(event) => row.setDraftName(event.target.value)}
      onBlur={(event) => {
        if (!blurredIntoTextFieldMenu(event)) void row.commitRename()
      }}
      onKeyDown={row.handleNameKeyDown}
      aria-label="Session name"
      className="flex-1 border-ring px-2 py-1 text-sm"
    />
  )
}

type ActionItem = Extract<SessionRowAction, { kind: 'item' }>

const REASON_ITEM_CLASS = 'aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:forced-colors:text-[GrayText]'

/** What an action item needs to be unavailable and still selectable by the menu's own machinery. */
interface ItemAvailability {
  disabled: boolean | undefined
  'aria-disabled': true | undefined
  'aria-describedby': string | undefined
  className: string | undefined
  onSelect: (event: Event) => void
}

/** A reason keeps the item focusable (`aria-disabled` plus a guarded `onSelect`, as in `ContextShakeMenu`) so keyboard
 * users reach it and hear why; without one the item is natively disabled when `disabled`. */
function availability(action: ActionItem, reasonId: string | undefined): ItemAvailability {
  return {
    disabled: action.reason ? undefined : action.disabled,
    'aria-disabled': action.reason ? true : undefined,
    'aria-describedby': reasonId,
    className: action.reason ? REASON_ITEM_CLASS : undefined,
    onSelect: (event) => {
      if (action.reason) event.preventDefault()
      else action.onSelect()
    }
  }
}

/** The label, plus the reason as the item's accessible description (kept out of its name) and a tooltip on hover and keyboard focus. */
function withReason(action: ActionItem, idPrefix: string, item: (props: ItemAvailability, label: ReactNode) => ReactNode): ReactNode {
  const label = <span className="min-w-0 whitespace-normal break-words">{action.label}</span>
  if (!action.reason) return item(availability(action, undefined), label)
  const reasonId = `${idPrefix}-${action.key}`
  return (
    <Fragment key={action.key}>
      <Tooltip>
        <TooltipTrigger asChild>{item(availability(action, reasonId), label)}</TooltipTrigger>
        <TooltipContent side="right">{action.reason}</TooltipContent>
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {action.reason}
      </span>
    </Fragment>
  )
}

/** One action list, two menus (the "..." dropdown and the right-click context menu). */
export function DropdownActionItems({ actions }: { actions: SessionRowAction[] }) {
  const idPrefix = useId()
  return actions.map((action, index) =>
    action.kind === 'separator' ? (
      <DropdownMenuSeparator key={`sep-${index}`} />
    ) : (
      withReason(action, idPrefix, (props, label) => (
        <DropdownMenuItem key={action.key} variant={action.variant} icon={action.icon} busy={action.busy} {...props}>
          {label}
        </DropdownMenuItem>
      ))
    )
  )
}

export function ContextActionItems({ actions }: { actions: SessionRowAction[] }) {
  const idPrefix = useId()
  return actions.map((action, index) =>
    action.kind === 'separator' ? (
      <ContextMenuSeparator key={`sep-${index}`} />
    ) : (
      withReason(action, idPrefix, (props, label) => (
        <ContextMenuItem key={action.key} variant={action.variant} icon={action.icon} busy={action.busy} {...props}>
          {label}
        </ContextMenuItem>
      ))
    )
  )
}
