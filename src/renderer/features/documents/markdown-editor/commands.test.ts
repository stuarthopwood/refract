import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorSelection, type EditorState, type Transaction } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import {
  activeFormats,
  insertLink,
  insertTable,
  lineKind,
  setHeading,
  toggleBold,
  toggleBulletedList,
  toggleCodeBlock,
  toggleInlineCode,
  toggleItalic,
  toggleNumberedList,
  toggleQuote,
  toggleTaskList,
  type EditorCommand
} from './commands'
import { createDocState, serializeDoc } from './serializeDoc'

const withBreaks = (text: string, lineBreak: string) => text.replace(/\n/g, lineBreak)

function stateOf(text: string, from: number, to = from, lineBreak = '\n'): EditorState {
  const state = createDocState(withBreaks(text, lineBreak), markdown({ base: markdownLanguage }))
  ensureSyntaxTree(state, state.doc.length, 1000)
  return state.update({ selection: EditorSelection.range(from, to) }).state
}

// Offsets are document offsets, where a line break is one character in either file format.
function run(command: EditorCommand, text: string, from: number, to = from, lineBreak = '\n') {
  let transaction: Transaction | undefined
  const handled = command({ state: stateOf(text, from, to, lineBreak), dispatch: (tr) => (transaction = tr) })
  const next = transaction?.state
  return { handled, saved: next ? serializeDoc(next) : null, selection: next?.selection.main }
}

describe('inline commands', () => {
  it('bold wraps the selection and keeps it selected', () => {
    const result = run(toggleBold, 'hello world', 6, 11)
    expect(result.saved).toBe('hello **world**')
    expect([result.selection?.from, result.selection?.to]).toEqual([8, 13])
  })

  it('bold on an empty selection inserts a pair with the caret between', () => {
    const result = run(toggleBold, 'ab', 1)
    expect(result.saved).toBe('a****b')
    expect(result.selection?.head).toBe(3)
  })

  it('bold unwraps when the markers surround the selection', () => {
    expect(run(toggleBold, 'hello **world**', 8, 13).saved).toBe('hello world')
  })

  it('bold unwraps when the selection includes the markers', () => {
    expect(run(toggleBold, 'hello **world**', 6, 15).saved).toBe('hello world')
  })

  it('italic wraps and unwraps with a single asterisk', () => {
    expect(run(toggleItalic, 'a word', 2, 6).saved).toBe('a *word*')
    expect(run(toggleItalic, 'a *word*', 3, 7).saved).toBe('a word')
  })

  it('italic does not strip one asterisk off a bold span', () => {
    expect(run(toggleItalic, '**bold**', 2, 6).saved).toBe('***bold***')
  })

  it('inline code wraps the selection in backticks', () => {
    expect(run(toggleInlineCode, 'run npm test now', 4, 12).saved).toBe('run `npm test` now')
  })
})

describe('heading', () => {
  it('sets the level on the caret line', () => {
    expect(run(setHeading(2), 'Title', 2).saved).toBe('## Title')
  })

  it('replaces a different level instead of stacking hashes', () => {
    expect(run(setHeading(3), '# Title', 3).saved).toBe('### Title')
  })

  it('the same level again turns it back into a paragraph', () => {
    expect(run(setHeading(1), '# Title', 3).saved).toBe('Title')
  })

  it('applies to every selected line', () => {
    expect(run(setHeading(2), 'one\ntwo\nthree', 0, 7).saved).toBe('## one\n## two\nthree')
  })
})

describe('lists and quotes', () => {
  it('makes a bulleted list of every selected line and removes it on the second press', () => {
    expect(run(toggleBulletedList, 'a\nb', 0, 3).saved).toBe('- a\n- b')
    expect(run(toggleBulletedList, '- a\n- b', 0, 7).saved).toBe('a\nb')
  })

  it('numbers lines in order', () => {
    expect(run(toggleNumberedList, 'a\nb\nc', 0, 5).saved).toBe('1. a\n2. b\n3. c')
  })

  it('replaces another list kind rather than stacking markers', () => {
    expect(run(toggleNumberedList, '- a\n- b', 0, 7).saved).toBe('1. a\n2. b')
    expect(run(toggleTaskList, '- a', 1).saved).toBe('- [ ] a')
  })

  it('keeps indentation and leaves a blank line among several alone', () => {
    expect(run(toggleBulletedList, '  a\n\n  b', 0, 8).saved).toBe('  - a\n\n  - b')
  })

  it('quotes and unquotes lines', () => {
    expect(run(toggleQuote, 'a\nb', 0, 3).saved).toBe('> a\n> b')
    expect(run(toggleQuote, '> a\n> b', 0, 7).saved).toBe('a\nb')
  })

  it('does not include the next line when the selection ends at its start', () => {
    expect(run(toggleBulletedList, 'a\nb', 0, 2).saved).toBe('- a\nb')
  })
})

describe('link', () => {
  it('wraps the selection and selects the placeholder URL', () => {
    const result = run(insertLink, 'see docs here', 4, 8)
    expect(result.saved).toBe('see [docs](url) here')
    expect([result.selection?.from, result.selection?.to]).toEqual([11, 14])
  })

  it('an empty selection inserts a labelled link with the label selected', () => {
    const result = run(insertLink, '', 0)
    expect(result.saved).toBe('[text](url)')
    expect([result.selection?.from, result.selection?.to]).toEqual([1, 5])
  })

  it('a selected URL becomes the target of an empty label', () => {
    const result = run(insertLink, 'https://example.com', 0, 19)
    expect(result.saved).toBe('[](https://example.com)')
    expect(result.selection?.head).toBe(1)
  })
})

describe('code block and table', () => {
  it('fences the selected lines', () => {
    expect(run(toggleCodeBlock, 'a\nb\nc', 2, 3).saved).toBe('a\n```\nb\n```\nc')
  })

  it('removes the fences when the caret is inside a fenced block', () => {
    expect(run(toggleCodeBlock, '```\ncode\n```', 6).saved).toBe('code')
  })

  it('inserts a table skeleton after the caret line', () => {
    expect(run(insertTable, 'Intro', 5).saved).toBe('Intro\n\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |')
  })
})

describe('CRLF documents keep their line breaks (FR-038)', () => {
  const cases: [string, EditorCommand, string, number, number][] = [
    ['bold', toggleBold, 'one\ntwo', 4, 7],
    ['italic', toggleItalic, 'one\ntwo', 0, 3],
    ['inline code', toggleInlineCode, 'one\ntwo', 4, 7],
    ['heading', setHeading(2), 'one\ntwo', 0, 7],
    ['bulleted list', toggleBulletedList, 'one\ntwo', 0, 7],
    ['numbered list', toggleNumberedList, 'one\ntwo', 0, 7],
    ['task list', toggleTaskList, 'one\ntwo', 0, 7],
    ['quote', toggleQuote, 'one\ntwo', 0, 7],
    ['link', insertLink, 'one\ntwo', 4, 7],
    ['code block', toggleCodeBlock, 'one\ntwo', 0, 7],
    ['table', insertTable, 'one\ntwo', 7, 7]
  ]

  it.each(cases)('%s gives the same text as in an LF file, with CRLF throughout', (_name, command, text, from, to) => {
    const lf = run(command, text, from, to, '\n').saved ?? ''
    const crlf = run(command, text, from, to, '\r\n').saved ?? ''
    expect(crlf).toBe(withBreaks(lf, '\r\n'))
    expect(crlf.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/)
  })
})

describe('lineKind', () => {
  it.each([
    ['- [ ] todo', 'task'],
    ['  * [x] done', 'task'],
    ['- item', 'bullet'],
    ['1. first', 'number'],
    ['2) second', 'number'],
    ['> quoted', 'quote'],
    ['plain', 'none']
  ])('%j is %s', (text, kind) => {
    expect(lineKind(text)).toBe(kind)
  })
})

describe('activeFormats', () => {
  it('reads bold and italic from the syntax tree at the caret', () => {
    expect(activeFormats(stateOf('a **b** c', 4))).toMatchObject({ bold: true, italic: false })
    expect(activeFormats(stateOf('a *b* c', 3))).toMatchObject({ bold: false, italic: true })
    expect(activeFormats(stateOf('plain', 2))).toEqual({ bold: false, italic: false, bulletedList: false, numberedList: false, taskList: false })
  })

  it('tells bulleted, numbered and task lists apart', () => {
    expect(activeFormats(stateOf('- item', 3))).toMatchObject({ bulletedList: true, taskList: false })
    expect(activeFormats(stateOf('1. item', 4))).toMatchObject({ numberedList: true, bulletedList: false })
    expect(activeFormats(stateOf('- [ ] item', 8))).toMatchObject({ taskList: true, bulletedList: false })
  })
})
