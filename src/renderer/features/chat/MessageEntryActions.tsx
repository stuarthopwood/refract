import { GitForkIcon, PencilIcon, Undo2Icon, type LucideIcon } from 'lucide-react'
import { IconButton } from '@/components/IconButton'
import { actionMenuItem, type MenuKind } from '@/features/palette/menuItems'
import { cn } from '@/lib/utils'
import type { MessageActionState } from './MessageActions'

/** `full` is a plain user message (Rewind, Fork, Edit and resend); `fork` is an agent reply or a turn with a source (Fork only). Copy is always there. */
export type EntryActionSet = 'full' | 'fork'

interface EntryAction {
  id: 'rewind' | 'fork' | 'edit'
  menuId: string
  label: string
  icon: LucideIcon
  run: (actions: MessageActionState, opener?: HTMLElement | null) => void
}

const REWIND: EntryAction = { id: 'rewind', menuId: 'transcript.rewind-here', label: 'Rewind to here', icon: Undo2Icon, run: (a, opener) => a.rewindToHere(opener) }
const FORK: EntryAction = { id: 'fork', menuId: 'transcript.fork-here', label: 'Fork from here', icon: GitForkIcon, run: (a) => a.fork() }
const EDIT: EntryAction = { id: 'edit', menuId: 'transcript.edit-resend', label: 'Edit and resend', icon: PencilIcon, run: (a, opener) => a.editAndResend(opener) }

const ACTIONS: Record<EntryActionSet, readonly EntryAction[]> = { full: [EDIT, REWIND, FORK], fork: [FORK] }

/** The Rewind, Fork and Edit and resend buttons that sit beside Copy. A working agent leaves them in place but off, with the reason as their description. */
export function EntryActionButtons({ actions, set, snippet, className }: { actions: MessageActionState; set: EntryActionSet; snippet: string; className?: string }) {
  const off = actions.reason !== null || actions.busy
  return (
    <>
      {ACTIONS[set].map((action) => (
        <IconButton
          key={action.id}
          label={snippet ? `${action.label}: ${snippet}` : action.label}
          description={actions.reason ?? undefined}
          size="icon-xs"
          data-action={action.id}
          aria-disabled={off || undefined}
          className={cn('shrink-0 aria-disabled:cursor-not-allowed aria-disabled:[&_svg]:opacity-50', className)}
          onClick={() => {
            if (!off) action.run(actions)
          }}
        >
          <action.icon aria-hidden />
        </IconButton>
      ))}
    </>
  )
}

/** The same actions as menu items for the kebab and the right-click menu; `opener` finds the element that gets focus back from a cancelled Rewind. */
export function entryActionItems(kind: MenuKind, actions: MessageActionState, set: EntryActionSet, opener: () => HTMLElement | null) {
  const off = actions.reason !== null || actions.busy
  return ACTIONS[set].map((action) =>
    actionMenuItem(action.menuId, { kind, disabled: off, description: actions.reason ?? undefined, onSelect: () => action.run(actions, opener()) })
  )
}
