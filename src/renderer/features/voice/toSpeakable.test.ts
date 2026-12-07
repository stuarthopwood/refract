import { describe, expect, it } from 'vitest'
import { toSpeakable } from './toSpeakable'

const CASES: Array<[string, string, string]> = [
  ['a closed fence is dropped silently', 'Run this:\n```ts\nconst a = 1\n```\nThen stop.', 'Run this: Then stop.'],
  ['an unclosed fence holds back everything after it', 'Run this:\n```ts\nconst a = 1\nmore code', 'Run this:'],
  ['a tilde fence is dropped', 'Before\n~~~\ncode\n~~~\nAfter', 'Before After'],
  ['a longer fence is not closed by a shorter one', '````\n```\ninner\n```\n````\nDone', 'Done'],
  ['inline code keeps its text', 'Call `getStatus` now.', 'Call getStatus now.'],
  ['a link speaks its label', 'See [the docs](https://x.test/a) first.', 'See the docs first.'],
  ['an image is dropped', 'Look ![diagram](https://x.test/d.png) here.', 'Look here.'],
  ['a bare url is dropped', 'Open https://x.test/a?b=1 now.', 'Open now.'],
  ['a heading loses its marks and ends as a sentence', '# Heading\n', 'Heading.'],
  ['a bullet loses its mark and ends as a sentence', '- item\n', 'item.'],
  ['a star bullet loses its mark', '* item\n', 'item.'],
  ['an ordered item loses its mark', '1. item\n', 'item.'],
  ['a quote loses its mark', '> quote', 'quote'],
  ['bold loses its marks', 'This is **bold** text', 'This is bold text'],
  ['emphasis with underscores loses its marks', 'This is _em_ text', 'This is em text'],
  ['snake_case identifiers keep their underscores', 'Use read_file_sync here', 'Use read_file_sync here'],
  ['a markdown table is dropped', 'Before\n| a | b |\n| --- | --- |\n| 1 | 2 |\nAfter', 'Before After'],
  ['a table row still arriving is dropped', 'Before\n| a | b', 'Before'],
  ['a horizontal rule is dropped', 'One\n---\nTwo', 'One Two'],
  ['html tags are dropped', 'A <b>bold</b> move<br/>', 'A bold move'],
  ['a less-than sign in prose stays', 'If a < b then go', 'If a < b then go'],
  ['crlf and runs of spaces collapse', 'One   two\r\nthree\t\tfour', 'One two three four'],
  ['an all-code reply is empty', '```\nonly code\n```', ''],
  ['emoji pass through', 'Done \u{1F389} nicely', 'Done \u{1F389} nicely'],
  ['a link still being typed is held back', 'Read [the do', 'Read'],
  ['a link url still being typed is held back', 'Read [the docs](https://x.te', 'Read'],
  ['a task checkbox loses its mark', '- [x] shipped\n', 'shipped.'],
  ['a heading and the list under it are separate sentences', '## Steps\n- first\n- second\n', 'Steps. first. second.'],
  ['a list item that already ends a sentence gets no second stop', '- Done.\n- Really?', 'Done. Really?'],
  ['a list item ending in a colon is left as written', '- Run:\n- Then\n', 'Run: Then.'],
  ['a quoted list item loses both marks', '> - item\n', 'item.'],
  ['nested emphasis loses all its marks', '**bold _em_**', 'bold em'],
  ['inline code with a star keeps its text', 'Pass `*args` through', 'Pass args through'],
  ['a closed checkbox-like bracket in prose stays', 'The [x] box', 'The [x] box']
]

describe('toSpeakable', () => {
  it.each(CASES)('%s', (_name, input, expected) => {
    expect(toSpeakable(input)).toBe(expected)
  })

  it('leaves the list item still being typed unterminated until the text is final', () => {
    expect(toSpeakable('- item')).toBe('item')
    expect(toSpeakable('- item', true)).toBe('item.')
  })

  it('keeps a trailing bracket once the text is final, and holds it back while it may still be a link', () => {
    expect(toSpeakable('Read array[0', true)).toBe('Read array[0')
    expect(toSpeakable('Read array[0', false)).toBe('Read array')
    expect(toSpeakable('Use <T', true)).toBe('Use <T')
    expect(toSpeakable('Use <T', false)).toBe('Use')
  })

  it('never throws and never returns a fence or a url across mixed samples', () => {
    const parts = ['```', '\n', '| a |', '[x](', 'https://u.test', '**', '_', '`', '<b>', '# ', '- ', '> ', 'word', '. ', '\u{1F600}', '\r\n', '  ']
    let seed = 7
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed % n
    }
    for (let i = 0; i < 50; i += 1) {
      let sample = ''
      for (let j = 0; j < 12; j += 1) sample += parts[next(parts.length)]
      const out = toSpeakable(sample)
      expect(typeof out).toBe('string')
      expect(out).not.toContain('```')
      expect(out).not.toContain('https://')
      expect(out).toBe(out.trim())
      expect(out).not.toMatch(/\s{2}/)
    }
  })
})
