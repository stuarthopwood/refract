// A Manager's composer takes side questions only (FR-712, FR-718): one pure function of the Session
// picks the mode, so the composer, its label and its refusals never disagree about it.
import type { SessionSummary } from '../../../shared/ipc'
import { parseSlashCommand } from '../../../shared/slash-commands'

export type ComposerMode = 'message' | 'side-question'

export function composerModeFor(session: Pick<SessionSummary, 'manager'> | null | undefined): ComposerMode {
  return session?.manager === true ? 'side-question' : 'message'
}

/** The visible label, accessible name and placeholder of the side-question composer (FR-713). */
export const SIDE_QUESTION_LABEL = 'Ask without steering'

/** Shown when a slash command or an attachment is tried in the side-question composer (FR-714). */
export const SIDE_QUESTION_REFUSAL = 'Managers take side questions only. Use Tell the Director to give an instruction.'

export const TELL_DIRECTOR_LABEL = 'Tell the Director'

/** The refusal for what the side-question composer cannot carry, or undefined when the draft may be asked (FR-714). */
export function sideQuestionRefusal(text: string, hasAttachments: boolean): string | undefined {
  return hasAttachments || parseSlashCommand(text) !== undefined ? SIDE_QUESTION_REFUSAL : undefined
}

/** The screen-reader-only hint under an empty composer; slash commands are only offered where they are accepted (FR-714). */
export function composerSrHint(sideQuestion: boolean, enterQueuedFollowUp: boolean): string {
  const slash = sideQuestion ? '' : ' Type slash for commands.'
  return `${enterQueuedFollowUp ? 'Enter sends the next queued message. ' : ''}Esc clears the draft. Markdown is supported.${slash}`
}
