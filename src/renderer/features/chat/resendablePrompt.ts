import type { TranscriptItem } from '../../../shared/model'

export type UserItem = Extract<TranscriptItem, { kind: 'user' }>

export function hasAttachments(user: UserItem): boolean {
  return (user.images?.length ?? 0) > 0 || (user.fileAttachments?.length ?? 0) > 0
}

/** The text a resend can send unchanged: null when the message carried attachments (a resend would drop them) or had no text. */
export function resendableText(user: UserItem): string | null {
  if (hasAttachments(user)) return null
  return user.text.trim() === '' ? null : user.text
}

/** The user message the item at `index` answers: the nearest `user` item before it. */
export function precedingUser(items: readonly TranscriptItem[], index: number): UserItem | null {
  for (let i = index - 1; i >= 0; i--) {
    const candidate = items[i]
    if (candidate?.kind === 'user') return candidate
  }
  return null
}
