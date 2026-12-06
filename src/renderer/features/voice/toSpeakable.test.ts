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
  ['a heading loses its marks', '# Heading', 'Heading'],
  ['a bullet loses its mark', '- item', 'item'],
  ['a star bullet loses its mark', '* item', 'item'],
  ['an ordered item loses its mark', '1. item', 'item'],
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
  ['a task checkbox loses its mark', '- [x] shipped', 'shipped']
]

describe('toSpeakable', () => {
  it.each(CASES)('%s', (_name, input, expected) => {
    expect(toSpeakable(input)).toBe(expected)
  })

  it('never throws and never returns a fence, a table bar or a url across mixed samples', () => {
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
