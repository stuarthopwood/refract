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
