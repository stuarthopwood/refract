import { create } from 'zustand'
import { EMPTY_ATTACHMENTS } from '../features/chat/attachments'
import { insertAtCaret, type CaretSelection } from '../features/voice/insertAtCaret'
import type { AttachmentsState, PendingTextChip } from '../features/chat/attachments'

// The in-progress message draft and pending attachments, held here so unmounting (a Session switch or
// Settings view-swap) never discards them. Nothing is pushed from main, so init-stores has no entry. (#010)

export interface Draft {
  text: string
  attachments: AttachmentsState
  // Shared between MessageInput and ChatPane's drag-and-drop; `seq` forces a fresh DOM node for a repeated message. (#514, #598)
  attachmentAnnouncement: { seq: number; message: string } | null
  // Background image reads aren't awaited, so `handleSend` refuses while this is above 0 or the image lands on the next draft. (#723)
  pendingAttachmentReads: number
  // Prompts handed to `chat.send` and not yet answered; the Conversation tree fetch waits on it so the two requests never overlap. (#2824)
  promptsInFlight: number
  // What Esc cleared, kept until the next non-empty edit, a send, or a restore, so Ctrl+Z can undo the clear. (#71)
  escCleared: { text: string; textChips: PendingTextChip[] } | null
}

// Stable reference so a selector never returns a fresh object (which would loop useSyncExternalStore).
export const EMPTY_DRAFT: Draft = { text: '', attachments: EMPTY_ATTACHMENTS, attachmentAnnouncement: null, pendingAttachmentReads: 0, promptsInFlight: 0, escCleared: null }

interface DraftState {
  bySession: Record<string, Draft>
  setText(sessionId: string, text: string): void
  /** Dictation: puts `insert` over `selection` (spaced from its neighbours) and returns the caret index after it, for the composer to restore. */
  insertText(sessionId: string, selection: CaretSelection, insert: string): number
  setAttachments(sessionId: string, updater: AttachmentsState | ((prev: AttachmentsState) => AttachmentsState)): void
  /** Esc: empties the text and text chips but keeps them for `restoreEscapeCleared`. Returns false (and changes nothing) when there is nothing to clear. */
  clearForEscape(sessionId: string): boolean
  /** Ctrl+Z in the emptied composer: puts the Esc-cleared text and chips back. Returns the restored text, or null when there is nothing to restore or the composer is no longer empty. */
  restoreEscapeCleared(sessionId: string): string | null
  /** Drops the Esc stash without restoring it, for a Session switch: Ctrl+Z there must not bring back a draft the developer left behind. */
  discardEscapeCleared(sessionId: string): void
  /** Resets text and attachments to empty in one atomic update (send success). */
  clear(sessionId: string): void
  /** Announces an attachment event via the shared live region; monotonic `seq` forces a fresh DOM node. */
  announceAttachment(sessionId: string, message: string): void
  /** See `Draft.pendingAttachmentReads`. */
  incrementPendingAttachmentReads(sessionId: string): void
  decrementPendingAttachmentReads(sessionId: string): void
  /** See `Draft.promptsInFlight`. */
  incrementPromptsInFlight(sessionId: string): void
  decrementPromptsInFlight(sessionId: string): void
}

export const useDraftStore = create<DraftState>((set, get) => ({
  bySession: {},
  setText: (sessionId, text) => {
    const current = get().bySession[sessionId] ?? EMPTY_DRAFT
    // New typing supersedes the stash: Ctrl+Z in an emptied-by-hand composer must not resurrect an older draft.
    const escCleared = text === '' ? current.escCleared : null
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, text, escCleared } } })
  },
  insertText: (sessionId, selection, insert) => {
    const { text, caret } = insertAtCaret((get().bySession[sessionId] ?? EMPTY_DRAFT).text, selection, insert)
    get().setText(sessionId, text)
    return caret
  },
  clearForEscape: (sessionId) => {
    const current = get().bySession[sessionId] ?? EMPTY_DRAFT
    const { textChips } = current.attachments
    if (current.text === '' && textChips.length === 0) return false
    const attachments = { ...current.attachments, textChips: [] }
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, text: '', attachments, escCleared: { text: current.text, textChips } } } })
    return true
  },
  restoreEscapeCleared: (sessionId) => {
    const current = get().bySession[sessionId] ?? EMPTY_DRAFT
    const stash = current.escCleared
    if (!stash || current.text !== '') return null
    // Chips added after Esc are kept: the stashed ones go first, the new ones follow, and none is dropped.
    const stashedIds = new Set(stash.textChips.map((chip) => chip.id))
    const added = current.attachments.textChips.filter((chip) => !stashedIds.has(chip.id))
    const attachments = { ...current.attachments, textChips: [...stash.textChips, ...added] }
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, text: stash.text, attachments, escCleared: null } } })
    return stash.text
  },
  discardEscapeCleared: (sessionId) => {
    const current = get().bySession[sessionId]
    if (!current?.escCleared) return
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, escCleared: null } } })
  },
  setAttachments: (sessionId, updater) => {
    const current = get().bySession[sessionId] ?? EMPTY_DRAFT
    const attachments = typeof updater === 'function' ? updater(current.attachments) : updater
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, attachments } } })
  },
  // Both in-flight counters survive a clear; resetting either would reopen the Enter-mid-read race (#723) or release the tree hold early.
  clear: (sessionId) => {
    const current = get().bySession[sessionId]
    set({ bySession: { ...get().bySession, [sessionId]: { ...EMPTY_DRAFT, pendingAttachmentReads: current?.pendingAttachmentReads ?? 0, promptsInFlight: current?.promptsInFlight ?? 0 } } })
  },
  announceAttachment: (sessionId, message) => {
    const current = get().bySession[sessionId] ?? EMPTY_DRAFT
    const seq = (current.attachmentAnnouncement?.seq ?? 0) + 1
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, attachmentAnnouncement: { seq, message } } } })
  },
  incrementPendingAttachmentReads: (sessionId) => {
    const current = get().bySession[sessionId] ?? EMPTY_DRAFT
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, pendingAttachmentReads: current.pendingAttachmentReads + 1 } } })
  },
  decrementPendingAttachmentReads: (sessionId) => {
    const current = get().bySession[sessionId] ?? EMPTY_DRAFT
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, pendingAttachmentReads: Math.max(0, current.pendingAttachmentReads - 1) } } })
  },
  incrementPromptsInFlight: (sessionId) => {
    const current = get().bySession[sessionId] ?? EMPTY_DRAFT
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, promptsInFlight: current.promptsInFlight + 1 } } })
  },
  decrementPromptsInFlight: (sessionId) => {
    const current = get().bySession[sessionId] ?? EMPTY_DRAFT
    set({ bySession: { ...get().bySession, [sessionId]: { ...current, promptsInFlight: Math.max(0, current.promptsInFlight - 1) } } })
  }
}))
