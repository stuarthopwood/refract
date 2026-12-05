// Pure rules for which Side chat `<inject>` block can be sent, kept out of the panel so they are testable without rendering it.
import { splitInject, startsAsSlashCommand } from '../../../../shared/side-chat-inject'
import type { SideChatRecord } from '../../../../shared/frames'

export const INJECTING_REASON = 'Sending to the main chat…'
export const SLASH_REASON = 'This prompt starts with a slash, so it would run as a command. Edit it in the main chat instead.'
export const EMPTY_REASON = 'This steering prompt is empty, so there is nothing to send.'

/** The finished answer's closed `<inject>` text (possibly empty), or undefined when the record has no block that could be sent. */
export function injectableBlock(record: Pick<SideChatRecord, 'status' | 'answer'>): string | undefined {
  if (record.status !== 'complete' || !record.answer) return undefined
  const split = splitInject(record.answer)
  return split?.closed ? split.block : undefined
}

/** Why a block cannot be sent right now, or undefined when it can; the button shows it and the shortcut announces it. */
export function injectBlockedReason(block: string, injecting: boolean): string | undefined {
  if (injecting) return INJECTING_REASON
  if (block.trim() === '') return EMPTY_REASON
  if (startsAsSlashCommand(block)) return SLASH_REASON
  return undefined
}

/** The newest block not yet sent; blocked ones count, so the shortcut can say why it did nothing. */
export function shortcutTarget(records: readonly SideChatRecord[], injectedIds: readonly string[]): SideChatRecord | undefined {
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i]
    if (record && injectableBlock(record) !== undefined && !injectedIds.includes(record.id)) return record
  }
  return undefined
}

interface ShortcutKeys {
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  code: string
  isComposing: boolean
}

/** Alt+I by `code`, since Alt changes the typed character on some layouts; never while an IME composition is open. */
export function isInjectShortcut(event: ShortcutKeys): boolean {
  if (event.isComposing) return false
  return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyI'
}
