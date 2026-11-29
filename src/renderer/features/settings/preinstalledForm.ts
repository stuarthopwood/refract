// Pure handlers for the inline command form (#2049, FR-315, FR-316), testable without a DOM.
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

/** The polite status text: constant while over the limit, so it is announced only when the state flips, not on each keystroke. */
export function overLimitStatus(prompt: string): string {
  return promptCount(prompt) > PROMPT_LIMIT ? `The prompt is over the ${PROMPT_LIMIT} character limit` : ''
}

/** Save needs a name and a prompt; the description is optional. */
export function canSubmit(draft: CommandDraft): boolean {
  return draft.name.trim() !== '' && draft.prompt.trim() !== ''
}

/** The empty field or fields that blocked Save, or null. */
export function missingFieldsText(draft: CommandDraft): string | null {
  const missing = [draft.name.trim() === '' ? 'a name' : null, draft.prompt.trim() === '' ? 'a prompt' : null].filter((field) => field !== null)
  return missing.length === 0 ? null : `Enter ${missing.join(' and ')} first.`
}

export function toInput(draft: CommandDraft): PreinstalledCommandInput {
  return { name: draft.name.trim(), description: draft.description.trim(), prompt: draft.prompt }
}

export type FormKeyAction = 'submit' | 'cancel' | null

/** Escape cancels anywhere; Enter saves from an input, Ctrl or Cmd with Enter from the prompt. A composition keeps its own keys. */
export function formKeyAction(event: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; isComposing: boolean; target: 'input' | 'textarea' | 'other' }): FormKeyAction {
  if (event.isComposing) return null
  if (event.key === 'Escape') return 'cancel'
  if (event.key !== 'Enter' || event.shiftKey) return null
  if (event.target === 'input') return 'submit'
  return event.target === 'textarea' && (event.ctrlKey || event.metaKey) ? 'submit' : null
}
