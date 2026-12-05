import { describe, expect, it } from 'vitest'
import { parsePrewalkNotice } from './prewalkNotice'

// OMP 19.4.1's literal strings; the dash is the real em dash.
const ARMED = 'Prewalk: armed for anthropic/claude-sonnet-4-5 \u2014 will switch at the first edit/write once the todo list exists.'

describe('parsePrewalkNotice', () => {
  it('reads an armed notice with its target model', () => {
    expect(parsePrewalkNotice(ARMED)).toEqual({ outcome: 'armed', target: 'anthropic/claude-sonnet-4-5' })
  })

  it.each([
    ['direct', 'Auto-prewalk: direct (prewalk 0.35)', 0.35],
    ['primary', 'Auto-prewalk: primary (prewalk 0.5)', 0.5]
  ] as const)('reads a %s route with its score', (outcome, text, score) => {
    expect(parsePrewalkNotice(text)).toEqual({ outcome, score })
  })

  it('reads a suggestion, with and without the escalate target', () => {
    expect(parsePrewalkNotice('Auto-prewalk: prewalk 0.82')).toEqual({ outcome: 'suggested', score: 0.82 })
    expect(parsePrewalkNotice('Auto-prewalk: prewalk 0.82; escalate would plan on openai/gpt-5')).toEqual({
      outcome: 'suggested',
      score: 0.82,
      escalateTarget: 'openai/gpt-5'
    })
  })

  it('tells a below-threshold score from a suggestion', () => {
    expect(parsePrewalkNotice('Auto-prewalk: prewalk 0.4 (below threshold)')).toEqual({ outcome: 'below-threshold', score: 0.4 })
  })

  it('accepts the whole 0 to 1 range, including the ends', () => {
    expect(parsePrewalkNotice('Auto-prewalk: prewalk 0')).toEqual({ outcome: 'suggested', score: 0 })
    expect(parsePrewalkNotice('Auto-prewalk: prewalk 1')).toEqual({ outcome: 'suggested', score: 1 })
  })

  it('ignores surrounding and repeated whitespace', () => {
    expect(parsePrewalkNotice('  Auto-prewalk:   direct (prewalk 0.35) \n')).toEqual({ outcome: 'direct', score: 0.35 })
  })

  it.each([
    ['an already-armed notice', 'Prewalk: already armed'],
    ['an unknown route', 'Auto-prewalk: maybe (prewalk 0.5)'],
    ['a score above 1', 'Auto-prewalk: prewalk 1.5'],
    ['a malformed score', 'Auto-prewalk: prewalk 0.7.1'],
    ['a negative score', 'Auto-prewalk: prewalk -0.2'],
    ['a missing score', 'Auto-prewalk: prewalk'],
    ['an armed notice with no target', 'Prewalk: armed for \u2014 will switch at the first edit/write once the todo list exists.'],
    ['an armed notice with a plain hyphen', ARMED.replace('\u2014', '-')],
    ['text with trailing words', 'Auto-prewalk: prewalk 0.8 and more'],
    ['the empty string', '']
  ])('returns null for %s', (_name, text) => {
    expect(parsePrewalkNotice(text)).toBeNull()
  })

  it('returns null for a non-string instead of throwing', () => {
    expect(parsePrewalkNotice(undefined)).toBeNull()
    expect(parsePrewalkNotice({ message: ARMED })).toBeNull()
  })
})
