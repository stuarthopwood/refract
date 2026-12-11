import { ConfirmAlertDialog } from '@/components/ConfirmAlertDialog'
import { Button } from '@/components/ui/button'
import { CHECKBOX_BOX_ONLY_CLASS, CheckboxIndicator, CheckboxItem } from '@/components/ui/checkbox'
import type { ConversationTreeEntry } from '../../../shared/model'
import { FILES_NOT_CHANGED } from './conversationTree'

/** The part of `useConversationActions` the confirmation reads; the hook's result satisfies it as is. */
export interface RewindDialogState {
  rewindEntry: ConversationTreeEntry | null
  working: 'rewind' | 'fork' | null
  busy: boolean
  summarize: boolean
  setSummarize: (next: boolean) => void
  actionError: { entryId: string; message: string } | null
  cancelRewind: () => void
  confirmRewind: () => Promise<void>
}

interface RewindConfirmDialogProps {
  sessionId: string
  actions: RewindDialogState
  /** Where focus goes when the dialog closes: return false to let Radix restore it, anything else means the caller moved it. */
  onCloseAutoFocus: (event: Event) => boolean | void
}

/** The Rewind confirmation, with the Summarise choice, shared by the Conversations dialog and the chat log's message actions. */
export function RewindConfirmDialog({ sessionId, actions, onCloseAutoFocus }: RewindConfirmDialogProps) {
  const { rewindEntry, working, busy, summarize, setSummarize, actionError, cancelRewind, confirmRewind } = actions
  return (
    <ConfirmAlertDialog
      open={rewindEntry !== null}
      busy={working === 'rewind'}
      title="Rewind to here?"
      description={`The Conversation continues from this message and the messages after it leave the transcript. ${FILES_NOT_CHANGED}`}
      confirmLabel="Rewind"
      busyLabel={summarize ? 'Rewinding and summarising…' : 'Rewinding…'}
      error={actionError && actionError.entryId === rewindEntry?.id ? actionError.message : null}
      bodyLabel="Rewind options"
      onCancel={cancelRewind}
      onConfirm={() => void confirmRewind()}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <label className="flex items-center gap-2 text-sm">
        <CheckboxItem checked={summarize} aria-disabled={working === 'rewind'} className={CHECKBOX_BOX_ONLY_CLASS} onCheckedChange={(next) => !busy && setSummarize(next === true)}>
          <CheckboxIndicator />
        </CheckboxItem>
        Summarise the abandoned branch
      </label>
      {working === 'rewind' && summarize && (
        <Button variant="outline" size="sm" className="justify-self-start" onClick={() => void window.refract.conversations.abortSummary(sessionId)}>
          Cancel summary
        </Button>
      )}
    </ConfirmAlertDialog>
  )
}
