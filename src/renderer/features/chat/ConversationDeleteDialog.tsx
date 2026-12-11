import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { formatFullDateTime } from '@/components/relative-time'
import { formatByteSize } from '@/lib/formatBytes'
import { conversationTitle } from './conversationDelete'
import type { ConversationDelete } from './useConversationDelete'

/** The sentence under the title: when the Conversation was created (so two with one title can be told apart), what goes with it, and that it cannot be undone. */
export function deleteDescription(target: { createdAt: string; sizeBytes: number }): string {
  return `Created ${formatFullDateTime(target.createdAt)}. This removes the Conversation's history file and its attachments (${formatByteSize(target.sizeBytes)}). It cannot be undone.`
}

/** Confirm, or explain why the picked Conversation cannot be deleted; shared by the header switcher and the Session row's list. */
export function ConversationDeleteDialog({
  remove,
  onCloseAutoFocus = () => false
}: {
  remove: ConversationDelete
  /** Returning false lets Radix hand focus back to the element that opened the dialog. */
  onCloseAutoFocus?(event: Event): boolean | void
}) {
  return (
    <ConfirmAlertDialog
      open={remove.target !== null}
      busy={false}
      title={remove.refusal ? 'This Conversation cannot be deleted' : `Delete “${remove.target ? conversationTitle(remove.target) : ''}”?`}
      description={
        remove.refusal ?? (remove.target ? deleteDescription(remove.target) : '')
      }
      confirmLabel={remove.refusal ? undefined : 'Delete'}
      tone="destructive"
      onCancel={remove.cancel}
      onConfirm={() => void remove.confirm()}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
