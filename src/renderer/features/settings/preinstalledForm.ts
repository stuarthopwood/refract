// Pure handlers for the inline command form (#2049, FR-315, FR-316): the prompt counter, what Save
// sends and which key does what, so keyboard operation is testable without a DOM.
import type { PreinstalledCommandInput } from '../../../shared/ipc-preinstalled'

/** The longest prompt the backend accepts, in characters; the backend refuses a longer one with its own text. */
export const PROMPT_LIMIT = 4000

export interface CommandDraft {
  name: string
  description: string
  prompt: string
}

/** Counts code points, as the backend does, so an emoji is one character. */
export function promptCount(prompt: string): number {
  return Array.from(prompt).length
}

export function promptCounterText(prompt: string): string {
  const count = promptCount(prompt)
  return count > PROMPT_LIMIT ? `${count} of ${PROMPT_LIMIT} characters, ${count - PROMPT_LIMIT} too many` : `${count} of ${PROMPT_LIMIT} characters`
}

/** Save needs a name and a prompt; the description is optional. The backend's refusal text covers anything else. */
export function canSubmit(draft: CommandDraft): boolean {
  return draft.name.trim() !== '' && draft.prompt.trim() !== ''
}

export function toInput(draft: CommandDraft): PreinstalledCommandInput {
  return { name: draft.name.trim(), description: draft.description.trim(), prompt: draft.prompt }
}

export type FormKeyAction = 'submit' | 'cancel' | null

/** Enter saves from a single-line field, Ctrl or Cmd with Enter from the prompt, where plain Enter is a newline; Escape cancels. */
export function formKeyAction(event: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; target: 'input' | 'textarea' }): FormKeyAction {
  if (event.key === 'Escape') return 'cancel'
  if (event.key !== 'Enter' || event.shiftKey) return null
  if (event.target === 'input') return 'submit'
  return event.ctrlKey || event.metaKey ? 'submit' : null
}
