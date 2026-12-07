import { describe, expect, it } from 'vitest'
import { insertAtCaret } from './insertAtCaret'

const at = (index: number) => ({ start: index, end: index })

describe('insertAtCaret', () => {
  it.each([
    ['empty draft gets no leading space', '', at(0), 'hello', 'hello', 5],
    ['append after a word adds one leading space', 'fix the', at(7), 'bug', 'fix the bug', 11],
    ['no extra space after a space', 'fix the ', at(8), 'bug', 'fix the bug', 11],
    ['no extra space after a newline', 'fix\n', at(4), 'bug', 'fix\nbug', 7],
    ['mid-text insertion gets spaces on both sides', 'fixbug', at(3), 'the', 'fix the bug', 8],
    ['no space added where whitespace already sits', 'fix  bug', at(4), 'the', 'fix the bug', 7],
    ['a selection is replaced', 'fix old bug', { start: 4, end: 7 }, 'the', 'fix the bug', 7],
    ['a reversed selection is replaced too', 'fix old bug', { start: 7, end: 4 }, 'the', 'fix the bug', 7],
    ['an out-of-range selection is clamped to the ends', 'abc', { start: -5, end: 99 }, 'x', 'x', 1],
    ['a caret past the end appends', 'abc', at(40), 'x', 'abc x', 5],
    ['an empty insert changes nothing', 'abc', at(1), '', 'abc', 1]
  ])('%s', (_name, text, selection, insert, expectedText, expectedCaret) => {
    expect(insertAtCaret(text, selection, insert)).toEqual({ text: expectedText, caret: expectedCaret })
  })
})
