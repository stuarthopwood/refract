// Sends a Side chat `<inject>` block straight to the main session: a steer while the agent works, else a new turn.
import { notify } from '@/state'
import { startsAsSlashCommand } from '../../../../shared/side-chat-inject'

export type InjectOutcome = 'sent' | 'steered' | 'queued'

/** Announcement for each outcome; a queued message is promoted to a steer when OMP still holds it. */
export const INJECT_ANNOUNCEMENT: Record<InjectOutcome, string> = {
  sent: 'Sent to the main chat',
  steered: 'Steering the main chat',
  queued: 'Queued for the main chat'
}

/**
 * `'blocked'` when the text is empty or would run as a slash command: nothing is sent.
 * `null` when the send failed; the failure is already surfaced and the block stays unsent.
 */
export async function injectIntoMainSession(sessionId: string, text: string): Promise<InjectOutcome | 'blocked' | null> {
  // Checked here, not only in the panel, so no caller can turn a block into a command.
  if (text.trim() === '' || startsAsSlashCommand(text)) return 'blocked'
  // Straight to `chat.send`, never the composer's slash handling.
  const sent = await window.refract.chat.send(sessionId, text)
  if (!sent.ok) {
    notify(sent.error, sessionId)
    return null
  }
  if (!sent.value.queued) return 'sent'
  // `send` queued it behind a running turn; promoting it makes it a steer that lands at the next step.
  const promoted = await window.refract.chat.sendNow(sessionId, text)
  return promoted.ok && promoted.value.promoted ? 'steered' : 'queued'
}
