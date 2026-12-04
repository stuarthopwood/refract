import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorSelection, type EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'

// The real module draws React cards, which pull the app's stores (and `window`) into a node run; the ranges are what matter here.
vi.mock('./lockedBlocks', () => ({
  lockedBlocks: [],
  lockedRanges: (state: EditorState) => findLockedBlocks(state).map(({ from, to }) => ({ from, to }))
}))

import { findLockedBlocks } from './findLocked'
import { livePreview, previewEntries, type PreviewEntry } from './livePreview'
import { createDocState, serializeDoc } from './serializeDoc'

const TEXT = '# Title\n\nSome **bold** and *it* and [link](https://x.io) and `code`.\n'
const START_OF_LAST_LINE = TEXT.length - 1

function stateWith(text: string, caret: number, extra: Extension[] = []): EditorState {
  const state = createDocState(text, [markdown({ base: markdownLanguage }), ...extra])
  ensureSyntaxTree(state, state.doc.length, 1000)
  return state.update({ selection: EditorSelection.cursor(caret) }).state
}

const at = (needle: string, from = 0) => TEXT.indexOf(needle, from)
const hides = (entries: PreviewEntry[]) => entries.flatMap((e) => (e.kind === 'hide' ? [[e.from, e.to]] : []))
const marks = (entries: PreviewEntry[]) => entries.filter((e): e is Extract<PreviewEntry, { kind: 'mark' }> => e.kind === 'mark')

describe('previewEntries', () => {
  describe('heading', () => {
    it('draws the line as a level-1 heading with its role and level', () => {
      const entries = previewEntries(stateWith(TEXT, START_OF_LAST_LINE))
      expect(entries).toContainEqual({ kind: 'line', from: 0, className: 'cm-md-h1', attributes: { role: 'heading', 'aria-level': '1' } })
    })

    it('hides the `#` marker and the space after it while the caret is elsewhere', () => {
      expect(hides(previewEntries(stateWith(TEXT, START_OF_LAST_LINE)))).toContainEqual([0, 2])
    })

    it('shows the marker while the caret is on the heading line', () => {
      expect(hides(previewEntries(stateWith(TEXT, 3)))).not.toContainEqual([0, 2])
    })

    it('levels follow the number of hashes', () => {
      const entries = previewEntries(stateWith('### Third\n\ntext', 12))
      expect(entries).toContainEqual(expect.objectContaining({ kind: 'line', className: 'cm-md-h3', attributes: { role: 'heading', 'aria-level': '3' } }))
    })
  })

  describe('emphasis', () => {
    const boldFrom = at('**bold**')
    const italicFrom = at('*it*')

    it('marks bold and italic and hides their delimiters off the caret', () => {
      const entries = previewEntries(stateWith(TEXT, START_OF_LAST_LINE))
      expect(marks(entries)).toContainEqual({ kind: 'mark', from: boldFrom, to: boldFrom + 8, className: 'cm-md-StrongEmphasis' })
      expect(marks(entries)).toContainEqual({ kind: 'mark', from: italicFrom, to: italicFrom + 4, className: 'cm-md-Emphasis' })
      expect(hides(entries)).toEqual(expect.arrayContaining([[boldFrom, boldFrom + 2], [boldFrom + 6, boldFrom + 8], [italicFrom, italicFrom + 1], [italicFrom + 3, italicFrom + 4]]))
    })

    it('shows the delimiters of the emphasis the caret is inside', () => {
      const entries = previewEntries(stateWith(TEXT, boldFrom + 4))
      expect(hides(entries)).not.toContainEqual([boldFrom, boldFrom + 2])
      expect(hides(entries)).toContainEqual([italicFrom, italicFrom + 1])
    })
  })

  describe('link', () => {
    const from = at('[link]')
    const label = [from + 1, from + 5]
    const end = from + '[link](https://x.io)'.length

    it('styles the label and hides the brackets and the URL off the caret', () => {
      const entries = previewEntries(stateWith(TEXT, START_OF_LAST_LINE))
      expect(marks(entries)).toContainEqual({ kind: 'mark', from: label[0], to: label[1], className: 'cm-md-link' })
      expect(hides(entries)).toEqual(expect.arrayContaining([[from, from + 1], [label[1], end]]))
    })

    it('shows the whole link source while the caret is inside it', () => {
      const entries = previewEntries(stateWith(TEXT, from + 8))
      expect(hides(entries)).not.toContainEqual([from, from + 1])
      expect(marks(entries)).toContainEqual(expect.objectContaining({ className: 'cm-md-link' }))
    })
  })

  describe('inline code', () => {
    const from = at('`code`')

    it('marks the span and hides the backticks off the caret', () => {
      const entries = previewEntries(stateWith(TEXT, START_OF_LAST_LINE))
      expect(marks(entries)).toContainEqual({ kind: 'mark', from, to: from + 6, className: 'cm-md-InlineCode' })
      expect(hides(entries)).toEqual(expect.arrayContaining([[from, from + 1], [from + 5, from + 6]]))
    })

    it('shows the backticks while the caret is in the span', () => {
      expect(hides(previewEntries(stateWith(TEXT, from + 2)))).not.toContainEqual([from, from + 1])
    })
  })

  describe('fenced code', () => {
    const FENCED = '```typescript\nconst a = 1\n```\n\nafter'
    const lines = (entries: PreviewEntry[]) => entries.flatMap((e) => (e.kind === 'line' && e.className.startsWith('cm-md-codeblock') ? [[e.from, e.className]] : []))
    const fences = (entries: PreviewEntry[]) => entries.filter((e): e is Extract<PreviewEntry, { kind: 'fence' }> => e.kind === 'fence')

    it('draws every line of the block as one card, rounded at the first and last line', () => {
      expect(lines(previewEntries(stateWith('```\na\n```\n\nafter', 14)))).toEqual([
        [0, 'cm-md-codeblock cm-md-codeblock-top'],
        [4, 'cm-md-codeblock'],
        [6, 'cm-md-codeblock cm-md-codeblock-bottom']
      ])
    })

    it('hides both fences off the caret and labels the card with the fence language', () => {
      const entries = previewEntries(stateWith(FENCED, FENCED.length))
      expect(fences(entries)).toEqual([{ kind: 'fence', from: 0, to: 13, label: 'typescript' }])
      expect(hides(entries)).toEqual([[26, 29]])
    })

    it('draws an unnamed fence with an empty label', () => {
      expect(fences(previewEntries(stateWith('```\na\n```\n\nafter', 14)))).toEqual([{ kind: 'fence', from: 0, to: 3, label: '' }])
    })

    it('shows the fences while the caret is inside the block', () => {
      const entries = previewEntries(stateWith(FENCED, 20))
      expect(fences(entries)).toEqual([])
      expect(hides(entries)).toEqual([])
    })

    it('keeps the last line of an unclosed fence as code', () => {
      const entries = previewEntries(stateWith('text\n\n```js\nconst a = 1', 0))
      expect(hides(entries)).toEqual([])
      expect(fences(entries)).toEqual([{ kind: 'fence', from: 6, to: 11, label: 'js' }])
    })
  })

  it('draws nothing inside the ranges it is told to skip', () => {
    const entries = previewEntries(stateWith(TEXT, START_OF_LAST_LINE), [{ from: 0, to: 7 }])
    expect(entries.some((e) => e.from < 7)).toBe(false)
  })
})

describe('livePreview', () => {
  const classesOf = (state: EditorState): string[] => {
    const found: string[] = []
    for (const source of state.facet(EditorView.decorations)) {
      if (typeof source === 'function') continue
      source.between(0, state.doc.length, (_from, _to, value) => {
        const spec: { class?: string; widget?: unknown } = value.spec
        found.push(spec.class ?? (spec.widget ? 'widget' : 'replace'))
      })
    }
    return found
  }

  it('adds decorations for heading, emphasis, link and code', () => {
    const classes = classesOf(stateWith(TEXT, START_OF_LAST_LINE, [livePreview()]))
    expect(classes).toEqual(expect.arrayContaining(['cm-md-h1', 'cm-md-StrongEmphasis', 'cm-md-Emphasis', 'cm-md-link', 'cm-md-InlineCode', 'replace']))
  })

  it('never changes the document: the bytes saved are the bytes loaded', () => {
    const crlf = TEXT.replace(/\n/g, '\r\n')
    const state = stateWith(crlf, 0, [livePreview()])
    expect(serializeDoc(state)).toBe(crlf)
    const moved = state.update({ selection: EditorSelection.cursor(20) }).state
    expect(serializeDoc(moved)).toBe(crlf)
  })

  it('redraws when the caret moves: the heading marker hides once the caret leaves its line', () => {
    const onHeading = stateWith(TEXT, 3, [livePreview()])
    const away = onHeading.update({ selection: EditorSelection.cursor(START_OF_LAST_LINE) }).state
    expect(classesOf(away).filter((c) => c === 'replace').length).toBeGreaterThan(classesOf(onHeading).filter((c) => c === 'replace').length)
  })
})
