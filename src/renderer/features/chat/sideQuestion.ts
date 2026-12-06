// The one way a composer turns text into a side question: `/btw` in the normal composer and Enter in a
// Manager's composer both end here, so the side chat store, panel and records stay the only pipeline (FR-718).
import { toast } from 'sonner'
import { SIDE_CHAT_LOADING_HINT, useDraftStore, useRightPaneStore, useSideChatStore } from '@/state'

interface AskSideQuestionInput {
  sessionId: string
  /** Empty only for a bare `/btw`, which opens the panel and asks nothing. */
  question: string
  status: string
  /** Frees the composer's send guard once the question is on its way; `ask` runs for the whole reply. */
  releaseSendGuard: () => void
  /** Called after the draft is cleared, so a shown word suggestion cannot outlive it. */
  onAsked: () => void
}

export async function askSideQuestion({ sessionId, question, status, releaseSendGuard, onAsked }: AskSideQuestionInput): Promise<void> {
  // Single-flight, as on the panel's own Send button.
  if (useSideChatStore.getState().bySession[sessionId]?.running) {
    toast.error('A side question is already running for this Session.')
    return
  }
  // A bare `/btw` only opens the panel, so it sits above the `!loaded` gate.
  if (question.length === 0) {
    useRightPaneStore.getState().openPanel('side-chat')
    useDraftStore.getState().clear(sessionId)
    onAsked()
    return
  }
  // Asking before `loadHistory` finishes would start a fresh topic; open the panel without stealing focus.
  // The toast appends its own retry guidance (WCAG 3.3.3) to the shared hint.
  if (!useSideChatStore.getState().bySession[sessionId]?.loaded) {
    useRightPaneStore.getState().openPanel('side-chat', { focus: false })
    const sideChatState = useSideChatStore.getState().bySession[sessionId]
    const toastMessage = sideChatState?.loadError
      ? 'Side chat history could not be loaded.'
      : status === 'stopped'
        ? 'Side chat is available once the Session is running.'
        : `${SIDE_CHAT_LOADING_HINT} Try again in a moment.`
    toast.error(toastMessage)
    return
  }
  useRightPaneStore.getState().openPanel('side-chat')
  // Clear only after `ask` resolves so a failed RPC doesn't lose the typed text.
  releaseSendGuard()
  try {
    await useSideChatStore.getState().ask(sessionId, question)
    useDraftStore.getState().clear(sessionId)
    onAsked()
  } catch {
    // `ask` already surfaced the failure via toast; keep the draft so the question is not lost.
  }
}
