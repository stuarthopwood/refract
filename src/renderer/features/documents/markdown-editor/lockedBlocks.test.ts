import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import { editInSource, lockedBlocks, lockedRanges } from './lockedBlocks'
import { createDocState } from './serializeDoc'

// The card reaches the Mermaid renderer and the whole store barrel, which need a `window`; these tests cover the field, not the card.
vi.mock('./LockedBlockCard', () => ({ LockedBlockCard: () => null }))

const FENCE = '```mermaid\ngraph TD\n```'

function stateOf(text: string, ...extra: Extension[]): EditorState {
  const state = createDocState(text, [markdown({ base: markdownLanguage }), lockedBlocks, ...extra])
  ensureSyntaxTree(state, state.doc.length, 1000)
  return state
}

/** Applies one change, then parses the new text to its end the way the editor's parse worker does. */
function edit(state: EditorState, from: number, insert: string, to = from): EditorState {
  const next = state.update({ changes: { from, to, insert } }).state
  ensureSyntaxTree(next, next.doc.length, 1000)
  return next.update({}).state
}

function replaced(state: EditorState): { from: number; to: number; block: boolean }[] {
  const out: { from: number; to: number; block: boolean }[] = []
  const cursor = state.field(lockedBlocks).decorations.iter()
  while (cursor.value) {
    out.push({ from: cursor.from, to: cursor.to, block: cursor.value.spec.block === true })
    cursor.next()
  }
  return out
}

describe('lockedRanges', () => {
  it('is empty when the layer is off, as in the Source view', () => {
    const state = createDocState(FENCE, markdown({ base: markdownLanguage }))
    expect(lockedRanges(state)).toEqual([])
  })

  it('is empty for a document with nothing to lock', () => {
    expect(lockedRanges(stateOf('# Title\n\nPlain text.'))).toEqual([])
  })

  it('lists each block by its document range, in order', () => {
    const text = '---\na: 1\n---\n\n' + FENCE + '\n\n[^1]: note'
    const ranges = lockedRanges(stateOf(text)).map((range) => text.slice(range.from, range.to))
    expect(ranges).toEqual(['---\na: 1\n---', FENCE, '[^1]: note'])
  })
})

describe('the locked decorations', () => {
  it('replace each block with a block-level widget over exactly its bytes', () => {
    const text = 'Intro\n\n' + FENCE + '\n\nOutro'
    expect(replaced(stateOf(text))).toEqual([{ from: 7, to: 7 + FENCE.length, block: true }])
  })

  it('leave the document text untouched: a card hides bytes, it never edits them', () => {
    const text = '<div>\nraw\n</div>\n\nAfter'
    expect(stateOf(text).doc.toString()).toBe(text)
  })

  it('are atomic, so the caret skips a card instead of landing inside it', () => {
    const state = stateOf(FENCE)
    const view = { state } as unknown as EditorView
    const atomic = state.facet(EditorView.atomicRanges).map((provider) => provider(view))
    expect(atomic.some((set) => set.size > 0)).toBe(true)
  })
})

describe('keeping the blocks current while editing', () => {
  it('moves a block with the text typed before it', () => {
    const after = edit(stateOf('Intro\n\n' + FENCE), 0, 'New line\n')
    const [range] = lockedRanges(after)
    expect(after.sliceDoc(range?.from, range?.to)).toBe(FENCE)
    expect(range?.from).toBe(16)
  })

  it('finds a block once the user types its closing fence', () => {
    const before = stateOf('```mermaid\ngraph TD\n')
    expect(lockedRanges(edit(before, before.doc.length, '```'))).toHaveLength(1)
  })

  it('drops a card when the block is edited out of being one', () => {
    expect(lockedRanges(edit(stateOf(FENCE), 3, 'x', 10))).toEqual([])
  })

  it('keeps the same value for a transaction that changes neither text nor tree', () => {
    const state = stateOf(FENCE)
    const same = state.update({ selection: { anchor: 0 } }).state
    expect(same.field(lockedBlocks)).toBe(state.field(lockedBlocks))
  })
})

describe('editInSource', () => {
  it('is null when nothing provides it', () => {
    expect(stateOf(FENCE).facet(editInSource)).toBeNull()
  })

  it('returns the first provider, which the pane uses to switch to the Source view', () => {
    const calls: number[] = []
    const state = stateOf(FENCE, editInSource.of((pos) => calls.push(pos)))
    state.facet(editInSource)?.(7)
    expect(calls).toEqual([7])
  })
})
