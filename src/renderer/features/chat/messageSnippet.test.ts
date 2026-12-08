import { describe, expect, it } from 'vitest'
import { messageSnippet } from './messageSnippet'

const FAMILY = '👩‍👩‍👧‍👦'

describe('messageSnippet', () => {
  it('Given exactly 32 graphemes, When snipped, Then the text is whole with no ellipsis', () => {
    expect(messageSnippet('a'.repeat(32))).toBe('a'.repeat(32))
  })

  it('Given 33 graphemes, When snipped, Then the first 32 stay and an ellipsis marks the cut', () => {
    expect(messageSnippet('a'.repeat(33))).toBe(`${'a'.repeat(32)}…`)
  })

  it('Given an emoji sequence ending exactly on the 32nd grapheme, When snipped, Then it is kept whole', () => {
    expect(messageSnippet(`${'a'.repeat(31)}${FAMILY}more text`)).toBe(`${'a'.repeat(31)}${FAMILY}…`)
  })

  it('Given an emoji sequence that would be the 33rd grapheme, When snipped, Then it is dropped, never split', () => {
    expect(messageSnippet(`${'a'.repeat(32)}${FAMILY}more text`)).toBe(`${'a'.repeat(32)}…`)
  })

  it('Given an emoji sequence inside the 32 graphemes, When snipped, Then it is kept whole', () => {
    expect(messageSnippet(`${'a'.repeat(30)}${FAMILY}more text`)).toBe(`${'a'.repeat(30)}${FAMILY}m…`)
  })

  it('Given a combining mark on the 32nd grapheme, When the text goes on, Then base and mark stay together', () => {
    expect(messageSnippet(`${'a'.repeat(31)}e\u0301xyz`)).toBe(`${'a'.repeat(31)}e\u0301…`)
  })

  it('Given a combining mark on the 32nd grapheme and nothing after, When snipped, Then there is no ellipsis', () => {
    expect(messageSnippet(`${'a'.repeat(31)}e\u0301`)).toBe(`${'a'.repeat(31)}e\u0301`)
  })

  it('Given a message past the internal window whose window ends inside an emoji sequence, When it is short in graphemes, Then it is whole', () => {
    // 25 sequences are 275 UTF-16 units but 25 graphemes: a 256-unit slice would end inside the 24th.
    const text = `${FAMILY.repeat(25)} tail`
    expect(messageSnippet(text)).toBe(text)
  })

  it('Given a message past the internal window whose window ends inside an emoji sequence, When it is long in graphemes, Then it ends on a whole sequence', () => {
    expect(messageSnippet(FAMILY.repeat(40))).toBe(`${FAMILY.repeat(32)}…`)
  })

  it.each([[''], ['   '], ['\n\t \n']])('Given %j, When snipped, Then it is empty', (text) => {
    expect(messageSnippet(text)).toBe('')
  })

  it('Given whitespace inside the cut, When snipped, Then the ellipsis follows the last visible character', () => {
    expect(messageSnippet(`${'a'.repeat(31)} bcd`)).toBe(`${'a'.repeat(31)}…`)
  })

  it('Given lines and runs of spaces, When snipped, Then they read as single spaces', () => {
    expect(messageSnippet('  Fix\n\n the   build ')).toBe('Fix the build')
  })

  it('Given a whitespace run longer than the internal window, When a real character follows it, Then that character is kept', () => {
    expect(messageSnippet(`abc${' '.repeat(300)}x`)).toBe('abc x')
  })

  it('Given a trailing whitespace run longer than the internal window, When snipped, Then it is trimmed and nothing is cut', () => {
    expect(messageSnippet(`abc${' '.repeat(300)}`)).toBe('abc')
  })

  it('Given a very long message, When snipped, Then only 32 graphemes and an ellipsis come back', () => {
    expect(messageSnippet('word '.repeat(5000))).toBe('word word word word word word wo…')
  })
})
