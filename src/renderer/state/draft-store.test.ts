import { beforeEach, describe, expect, it } from 'vitest'
import type { PendingTextChip } from '../features/chat/attachments'
import { useDraftStore } from './draft-store'

const chip: PendingTextChip = { kind: 'text-chip', id: 'c1', text: 'long pasted text', label: '[Pasted text #1]' }
const store = () => useDraftStore.getState()
const draft = () => store().bySession.s1!

beforeEach(() => useDraftStore.setState({ bySession: {} }))

describe('Esc clear and restore (#71)', () => {
  it('clears the text and text chips and restores both', () => {
    // Mutation: restore the text but leave the chips dropped, or drop the stash on clear.
    store().setText('s1', 'hello [Pasted text #1]')
    store().setAttachments('s1', (prev) => ({ ...prev, textChips: [chip] }))
    expect(store().clearForEscape('s1')).toBe(true)
    expect(draft().text).toBe('')
    expect(draft().attachments.textChips).toEqual([])
    expect(store().restoreEscapeCleared('s1')).toBe('hello [Pasted text #1]')
    expect(draft().text).toBe('hello [Pasted text #1]')
    expect(draft().attachments.textChips).toEqual([chip])
  })

  it('does nothing and keeps an earlier stash when there is nothing to clear', () => {
    // Mutation: overwrite the stash with an empty draft on a second Esc.
    store().setText('s1', 'draft')
    store().clearForEscape('s1')
    expect(store().clearForEscape('s1')).toBe(false)
    expect(store().restoreEscapeCleared('s1')).toBe('draft')
  })

  it('keeps images and files out of the clear', () => {
    const file = { kind: 'file', id: 'f1', name: 'a.txt', byteLength: 1, sentAs: 'inline', isDirectory: false } as const
    store().setText('s1', 'draft')
    store().setAttachments('s1', (prev) => ({ ...prev, files: [file] }))
    store().clearForEscape('s1')
    expect(draft().attachments.files).toEqual([file])
  })

  it('restores nothing once new text was typed or after a send', () => {
    // Mutation: keep the stash across new typing or across clear().
    store().setText('s1', 'draft')
    store().clearForEscape('s1')
    store().setText('s1', 'x')
    store().setText('s1', '')
    expect(store().restoreEscapeCleared('s1')).toBeNull()
    store().setText('s1', 'draft')
    store().clearForEscape('s1')
    store().clear('s1')
    expect(store().restoreEscapeCleared('s1')).toBeNull()
  })

  it('refuses to restore over a non-empty composer', () => {
    store().setText('s1', 'draft')
    store().clearForEscape('s1')
    useDraftStore.setState({ bySession: { s1: { ...draft(), text: 'typed' } } })
    expect(store().restoreEscapeCleared('s1')).toBeNull()
  })

  it('keeps each Session\'s stash apart', () => {
    store().setText('s1', 'one')
    store().setText('s2', 'two')
    store().clearForEscape('s1')
    expect(store().restoreEscapeCleared('s2')).toBeNull()
    expect(store().restoreEscapeCleared('s1')).toBe('one')
  })
})

describe('Esc stash against later edits (#71)', () => {
  const chip2: PendingTextChip = { kind: 'text-chip', id: 'c2', text: 'second paste', label: '[Pasted text #2]' }

  it('restores a chips-only draft, and keeps the empty text', () => {
    store().setAttachments('s1', (prev) => ({ ...prev, textChips: [chip] }))
    expect(store().clearForEscape('s1')).toBe(true)
    expect(store().restoreEscapeCleared('s1')).toBe('')
    expect(draft().attachments.textChips).toEqual([chip])
  })

  it('keeps the stash when the composer is emptied again by setText(\'\') after Esc', () => {
    store().setText('s1', 'draft')
    store().clearForEscape('s1')
    store().setText('s1', '')
    expect(store().restoreEscapeCleared('s1')).toBe('draft')
  })

  it('keeps a chip added after Esc alongside the restored ones', () => {
    // Mutation: overwrite the chips with the stash, which drops the chip pasted after Esc.
    store().setText('s1', 'hello')
    store().setAttachments('s1', (prev) => ({ ...prev, textChips: [chip] }))
    store().clearForEscape('s1')
    store().setAttachments('s1', (prev) => ({ ...prev, textChips: [chip2] }))
    expect(store().restoreEscapeCleared('s1')).toBe('hello')
    expect(draft().attachments.textChips).toEqual([chip, chip2])
  })

  it('does not duplicate a chip that is in both the stash and the live draft', () => {
    store().setAttachments('s1', (prev) => ({ ...prev, textChips: [chip] }))
    store().clearForEscape('s1')
    store().setAttachments('s1', (prev) => ({ ...prev, textChips: [chip] }))
    store().restoreEscapeCleared('s1')
    expect(draft().attachments.textChips).toEqual([chip])
  })

  it('keeps images and files added after Esc when it restores', () => {
    const file = { kind: 'file', id: 'f1', name: 'a.txt', byteLength: 1, sentAs: 'inline', isDirectory: false } as const
    store().setText('s1', 'hello')
    store().clearForEscape('s1')
    store().setAttachments('s1', (prev) => ({ ...prev, files: [file] }))
    store().restoreEscapeCleared('s1')
    expect(draft().attachments.files).toEqual([file])
  })

  it('drops the stash on discard, so a Session switch cannot revive it', () => {
    store().setText('s1', 'draft')
    store().clearForEscape('s1')
    store().discardEscapeCleared('s1')
    expect(store().restoreEscapeCleared('s1')).toBeNull()
  })

  it('ignores a discard for a Session with no stash', () => {
    store().discardEscapeCleared('nope')
    expect(store().bySession.nope).toBeUndefined()
  })
})

describe('insertText for dictation (#2500)', () => {
  it('splices into the draft at the selection and returns the caret after it', () => {
    store().setText('s1', 'fix bug')
    const caret = store().insertText('s1', { start: 3, end: 3 }, 'the')
    expect(draft().text).toBe('fix the bug')
    expect(caret).toBe(7)
  })

  it('creates the draft for a Session with none', () => {
    expect(store().insertText('s1', { start: 0, end: 0 }, 'hello')).toBe(5)
    expect(draft().text).toBe('hello')
  })

  it('supersedes the Esc stash like any typing', () => {
    // Mutation: write the text without going through setText, leaving a stale Esc stash to resurrect.
    store().setText('s1', 'old')
    store().clearForEscape('s1')
    store().insertText('s1', { start: 0, end: 0 }, 'spoken')
    expect(store().restoreEscapeCleared('s1')).toBeNull()
  })
})

describe('prompts in flight', () => {
  it('survives clear(), so sending and clearing the draft cannot release the Conversation tree hold', () => {
    store().setText('s1', 'hello')
    store().incrementPromptsInFlight('s1')

    store().clear('s1')

    expect(draft().text).toBe('')
    expect(draft().promptsInFlight).toBe(1)
  })

  it('never counts below zero when a decrement has no matching increment', () => {
    store().decrementPromptsInFlight('s1')
    expect(draft().promptsInFlight).toBe(0)

    store().incrementPromptsInFlight('s1')
    store().decrementPromptsInFlight('s1')
    store().decrementPromptsInFlight('s1')
    expect(draft().promptsInFlight).toBe(0)

    store().incrementPromptsInFlight('s1')
    expect(draft().promptsInFlight).toBe(1)
  })
})
