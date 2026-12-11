// The `chat.send` round trip behind the composer's Send, plain so it tests without mounting the composer (FR-939).
import { useChatScrollStore } from '@/state/scroll-store'
import { useDraftStore } from '@/state/draft-store'
import { dismissSlashCommandRefusalToast, notify } from '@/state/notify'
import { useQueueStore } from '@/state/queue-store'
import type { ImageContent } from '../../../shared/frames'
import type { AttachmentsState } from './attachments'
import { draftUnchangedSinceSend, sendFailureRecovery } from './newPromptCommand'

export interface SubmitPromptInput {
  sessionId: string
  /** What was in the composer when Send ran: the draft is cleared only while the store still holds exactly this. */
  draftText: string
  attachments: AttachmentsState
  /** The text that goes to `chat.send`, chips and file attachments already expanded. */
  outgoingMessage: string
  images: ImageContent[] | undefined
  newConversation: boolean
  imageOnly: boolean
  /** Image names to show on the queued chip, for an image-only send that queued. */
  imageNames: () => string[]
}

/** True when the prompt was accepted; on a failure the draft stays and the error is shown. */
export async function submitPrompt(input: SubmitPromptInput): Promise<boolean> {
  const { sessionId, draftText, attachments, newConversation } = input
  const drafts = useDraftStore.getState()
  const scroll = useChatScrollStore.getState()
  const previousScroll = newConversation ? scroll.bySession[sessionId] : undefined
  if (newConversation) {
    scroll.clear(sessionId)
    // `inFlight` blocks `record()` until send settles so the old Conversation's scroll isn't inherited by the new one.
    scroll.setInFlight(sessionId, true)
  }
  // Holds the automatic Conversation tree read so it never overlaps this prompt on the agent's stdio.
  drafts.incrementPromptsInFlight(sessionId)
  let result
  try {
    result = await window.refract.chat.send(sessionId, input.outgoingMessage, input.images)
  } finally {
    useDraftStore.getState().decrementPromptsInFlight(sessionId)
    if (newConversation) useChatScrollStore.getState().setInFlight(sessionId, false)
  }
  if (!result.ok) {
    const recovery = sendFailureRecovery({
      code: result.error.code,
      newConversation,
      draftText,
      draftUnchanged: draftUnchangedSinceSend(useDraftStore.getState().bySession[sessionId], { text: draftText, attachments })
    })
    if (recovery.kind === 'restore-prompt') useDraftStore.getState().setText(sessionId, recovery.text)
    else if (recovery.kind === 'restore-scroll') useChatScrollStore.getState().restoreIfAbsent(sessionId, previousScroll)
    notify(result.error, sessionId)
    return false
  }
  dismissSlashCommandRefusalToast(sessionId)
  if (input.imageOnly) useQueueStore.getState().setImageOnly(sessionId, result.value.queued ? input.imageNames() : null)
  // Clear only if the store still holds what this send captured; the user may have kept typing during the await.
  if (draftUnchangedSinceSend(useDraftStore.getState().bySession[sessionId], { text: draftText, attachments })) {
    useDraftStore.getState().clear(sessionId)
  }
  return true
}
