import { describe, expect, it } from 'vitest'
import { MAX_SENTENCE_CHARS, takeSentences } from './sentences'

const whole = (text: string): string[] => takeSentences(text, true).sentences

describe('takeSentences', () => {
  it.each<[string, string, string[]]>([
    ['two plain sentences', 'One is here. Two is here!', ['One is here.', 'Two is here!']],
    ['a question', 'Is it ready? Yes.', ['Is it ready?', 'Yes.']],
    ['e.g. stays inside', 'Use a tool, e.g. the parser, today. Next.', ['Use a tool, e.g. the parser, today.', 'Next.']],
    ['i.e. stays inside', 'It is fast, i.e. quick. Next.', ['It is fast, i.e. quick.', 'Next.']],
    ['Dr. stays inside', 'Dr. Smith agreed. Done.', ['Dr. Smith agreed.', 'Done.']],
    ['Mr. stays inside', 'Mr. Jones left. Done.', ['Mr. Jones left.', 'Done.']],
    ['vs. stays inside', 'Tabs vs. spaces is old. Done.', ['Tabs vs. spaces is old.', 'Done.']],
    ['a decimal stays inside', 'It took 3.5 seconds. Done.', ['It took 3.5 seconds.', 'Done.']],
    ['a version stays inside', 'Upgrade to v1.2.3 now. Done.', ['Upgrade to v1.2.3 now.', 'Done.']],
    ['a file name stays inside', 'Edit foo.ts first. Done.', ['Edit foo.ts first.', 'Done.']],
    ['an ellipsis does not end a sentence', 'Well... it works. Done.', ['Well... it works.', 'Done.']],
    ['a closing quote after the full stop stays with its sentence', 'He said "go." Then left.', ['He said "go."', 'Then left.']],
    ['a closing bracket after the full stop stays with its sentence', 'It works (mostly.) Then stops.', ['It works (mostly.)', 'Then stops.']],
    ['an interrobang run ends one sentence', 'Really?! Yes.', ['Really?!', 'Yes.']],
    ['Prof. stays inside', 'Prof. Lee agreed. Done.', ['Prof. Lee agreed.', 'Done.']],
    ['Mrs. stays inside', 'Mrs. Kay left. Done.', ['Mrs. Kay left.', 'Done.']],
    ['a closing curly quote after the full stop stays with its sentence', 'He said \u201cgo.\u201d Then left.', ['He said \u201cgo.\u201d', 'Then left.']],
    ['an emoji before the full stop stays with its sentence', 'Done \u{1F389}. Next.', ['Done \u{1F389}.', 'Next.']]
  ])('%s', (_name, input, expected) => {
    expect(whole(input)).toEqual(expected)
  })

  it('returns no sentences and keeps the buffer when nothing has terminated', () => {
    expect(takeSentences('Still typing the first', false)).toEqual({ sentences: [], rest: 'Still typing the first' })
  })

  it('keeps an unfinished tail as the rest and flushes it only when final', () => {
    expect(takeSentences('One. Tw', false)).toEqual({ sentences: ['One.'], rest: 'Tw' })
    expect(takeSentences('One. Tw', true)).toEqual({ sentences: ['One.', 'Tw'], rest: '' })
  })

  it('holds back a sentence whose terminator has no whitespace after it yet, and sends it once the next character arrives', () => {
    expect(takeSentences('One.', false)).toEqual({ sentences: [], rest: 'One.' })
    expect(takeSentences('One. ', false)).toEqual({ sentences: ['One.'], rest: '' })
  })

  it('yields the same sentences when the text arrives one character at a time', () => {
    const text = 'Dr. Smith said "go." It took 3.5 seconds... maybe! Is foo.ts ready? Yes, e.g. now. ' + 'x'.repeat(700) + '. Last one'
    const streamed: string[] = []
    let buffer = ''
    for (const char of text) {
      buffer += char
      const taken = takeSentences(buffer, false)
      streamed.push(...taken.sentences)
      buffer = taken.rest
    }
    streamed.push(...takeSentences(buffer, true).sentences)
    expect(streamed).toEqual(whole(text))
  })

  it('cuts a 1,300-character sentence into non-empty chunks of at most 600 characters at spaces', () => {
    const text = `${'word '.repeat(259).trim()}.`
    expect(text.length).toBeGreaterThan(1290)
    const chunks = whole(text)
    expect(chunks.length).toBeGreaterThanOrEqual(3)
    for (const chunk of chunks) {
      expect(chunk.length).toBeGreaterThan(0)
      expect(chunk.length).toBeLessThanOrEqual(MAX_SENTENCE_CHARS)
    }
    expect(chunks.join(' ')).toBe(text)
  })

  it('hard-cuts a run with no space and never returns an empty chunk', () => {
    const chunks = whole('a'.repeat(1300))
    expect(chunks.map((c) => c.length)).toEqual([600, 600, 100])
  })
})
