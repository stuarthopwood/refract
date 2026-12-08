import { useId, type ReactNode, type Ref } from 'react'
import { InlineStatus } from '@/components/InlineStatus'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { ItemNote } from '@/state/checklist-drafts'
import { type ItemFormMode, byteLength, capFor, deliveryLine, handleFormKey, sendBlock, sendLabel } from './item-controls'

const PLAIN_TEXT = 'whitespace-pre-wrap break-words'

/** Where the last send went or why it did not. The polite status wrapper is always mounted so a delivery line is announced as a change; a refusal is its own sibling alert, never nested in it. Both collapse out of layout when empty so the idle row has no extra gap. */
export function ItemNoteLine({ note }: { note: ItemNote | undefined }) {
  const delivery = note?.kind === 'delivery' ? deliveryLine(note.delivery) : null
  return (
    <div data-slot="checklist-item-note" className="contents">
      <div role="status" className={delivery === null ? 'sr-only' : undefined}>
        {delivery !== null && (
          <InlineStatus tone="info" density="compact" className="p-0">
            {delivery}
          </InlineStatus>
        )}
      </div>
      {note?.kind === 'refusal' && (
        <InlineStatus tone="error" density="compact" className={`p-0 ${PLAIN_TEXT}`}>
          {note.message}
        </InlineStatus>
      )}
    </div>
  )
}

export interface ItemFormProps {
  itemText: string
  mode: ItemFormMode
  text: string
  agentRunning: boolean
  /** A send for this item is in flight. */
  inFlight: boolean
  textareaRef?: Ref<HTMLTextAreaElement>
  /** The mode control, placed above the composer. */
  modeControl?: ReactNode
  onTextChange: (text: string) => void
  onSend: () => void
  onClose: () => void
}

/** The composer for one mode: the text, the byte count, the plain-text warning and the send button. */
export function ItemForm({ itemText, mode, text, agentRunning, inFlight, textareaRef, modeControl, onTextChange, onSend, onClose }: ItemFormProps) {
  const id = useId()
  const noteId = `${id}-note`
  const counterId = `${id}-counter`
  const blockId = `${id}-block`
  const bytes = byteLength(text)
  const cap = capFor(mode)
  const tooLong = bytes > cap
  const block = sendBlock(mode, text, agentRunning, bytes)
  const send = () => {
    if (block === null && !inFlight) onSend()
  }

  return (
    <form
      data-slot="checklist-item-form"
      className="flex flex-col gap-2 pt-1"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
      onKeyDown={(event) => handleFormKey(event, { send, close: onClose })}
    >
      {modeControl}
      <Textarea
        ref={textareaRef}
        aria-label={`${mode === 'ask' ? 'Question' : 'Value'} for ${itemText}`}
        aria-describedby={`${noteId} ${counterId}`}
        aria-invalid={tooLong || undefined}
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        className="min-h-16 text-sm"
      />
      <p id={noteId} className="text-xs text-muted-foreground">
        Plain text, stored in the checklist and sent to the agent. Do not put secrets here.
      </p>
      <span role="status" className="sr-only">
        {tooLong ? 'Too long to send.' : ''}
      </span>
      {block !== null && (
        <p id={blockId} className="text-xs text-muted-foreground">
          {block}
        </p>
      )}
      <div data-slot="checklist-item-form-footer" className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p id={counterId} className={`text-xs ${tooLong ? 'text-destructive' : 'text-muted-foreground'}`}>
          {bytes} of {cap} bytes
        </p>
        <Button
          type="submit"
          size="sm"
          className="ml-auto"
          loading={inFlight}
          aria-disabled={block !== null || inFlight || undefined}
          aria-describedby={block === null ? undefined : blockId}
        >
          {sendLabel(mode, agentRunning)}
        </Button>
      </div>
    </form>
  )
}
