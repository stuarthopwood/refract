import { describe, expect, it } from 'vitest'
import { createDocState, detectLineSeparator, serializeDoc } from './serializeDoc'

const LINES = [
  '# Title',
  '',
  'First paragraph line one,',
  'line two of the same paragraph.',
  '',
  '- item a',
  '- item b',
  '',
  'Last paragraph.'
]

function join(separators: string[] | string, trailing = true): string {
  const parts = LINES.map((line, i) => line + (i < LINES.length - 1 || trailing ? (Array.isArray(separators) ? separators[i % separators.length] : separators) : ''))
  return parts.join('')
}

const FIXTURES: Record<string, string> = {
  LF: join('\n'),
  CRLF: join('\r\n'),
  // Every third break is a CRLF, so the file has both and `\n` is the majority.
  mixed: join(['\n', '\n', '\r\n']),
  // A mostly-CRLF file with one stray LF.
  'mostly CRLF': join(['\r\n', '\r\n', '\r\n', '\n']),
  BOM: '\uFEFF' + join('\r\n'),
  'no trailing newline': join('\r\n', false),
  'lone CR': join('\r'),
  empty: ''
}

describe('serializeDoc', () => {
  for (const [name, text] of Object.entries(FIXTURES)) {
    it(`loads then saves ${name} byte-identically`, () => {
      expect(serializeDoc(createDocState(text))).toBe(text)
    })
  }

  // Document offsets count a line break as one character, so they come from the document, not the file's bytes.
  it('changes only the edited paragraph in a CRLF file', () => {
    const text = FIXTURES.CRLF
    const state = createDocState(text)
    const at = text.indexOf('one,')
    const from = state.doc.toString().indexOf('one,')
    const saved = serializeDoc(state.update({ changes: { from, to: from + 3, insert: 'EDITED' } }).state)
    expect(saved).toBe(text.slice(0, at) + 'EDITED' + text.slice(at + 3))
    expect((saved.match(/\r\n/g) ?? []).length).toBe((text.match(/\r\n/g) ?? []).length)
    expect(saved.replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('keeps a minority line break where it was after an edit in a mixed file', () => {
    const text = FIXTURES.mixed
    const state = createDocState(text)
    const at = text.indexOf('Last')
    const from = state.doc.toString().indexOf('Last')
    const saved = serializeDoc(state.update({ changes: { from, insert: '> ' } }).state)
    expect(saved).toBe(text.slice(0, at) + '> ' + text.slice(at))
  })

  it('keeps a minority CRLF as a trailing carriage return inside the line', () => {
    expect(createDocState(FIXTURES.mixed).doc.line(3).text).toBe('First paragraph line one,\r')
    expect(createDocState(FIXTURES.CRLF).doc.line(3).text).toBe('First paragraph line one,')
  })

  // The hazard this helper exists for: the default string join normalises every break to `\n`.
  it('is not what doc.toString() would produce for a CRLF file', () => {
    const text = FIXTURES.CRLF
    const state = createDocState(text)
    expect(state.doc.toString()).not.toBe(text)
    expect(serializeDoc(state)).toBe(text)
  })
})

describe('detectLineSeparator', () => {
  it.each([
    ['', '\n'],
    ['no breaks', '\n'],
    ['a\r\nb\r\nc\n', '\r\n'],
    ['a\nb\nc\r\n', '\n'],
    ['a\rb\rc', '\r'],
    ['a\r\nb\n', '\n']
  ])('%j -> %j', (text, expected) => {
    expect(detectLineSeparator(text)).toBe(expected)
  })
})
