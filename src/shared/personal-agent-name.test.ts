import { describe, expect, it } from 'vitest'
import { PERSONAL_AGENT_NAME_MAX, personalAgentNameErrorText, validatePersonalAgentName, type PersonalAgentNameError } from './personal-agent-name'

// The same table sits in the Rust tests for `validate_personal_agent_name`.
const FIXTURES: [string, string, string | PersonalAgentNameError][] = [
  ['a plain name', 'Skippy', 'ok:Skippy'],
  ['surrounding spaces', '  Skippy  ', 'ok:Skippy'],
  ['only spaces', '   ', 'empty'],
  ['the empty string', '', 'empty'],
  ['40 characters', 'a'.repeat(40), `ok:${'a'.repeat(40)}`],
  ['41 characters', 'a'.repeat(41), 'too_long'],
  ['a newline inside', 'Sk\nippy', 'control_character'],
  ['a zero-width space inside', 'Sk\u200Bippy', 'control_character'],
  ['a right-to-left override at the edge', 'Skippy\u202E', 'control_character'],
  ['markup characters', 'Sk"<&>ippy', 'ok:Sk"<&>ippy']
]

describe('validatePersonalAgentName', () => {
  it.each(FIXTURES)('Given %s, When validated, Then the contract result comes back', (_label, input, expected) => {
    const result = validatePersonalAgentName(input)
    expect(result.ok ? `ok:${result.name}` : result.error).toBe(expected)
  })

  it('counts code points, so 40 astral characters fit and 41 do not', () => {
    expect(validatePersonalAgentName('😀'.repeat(PERSONAL_AGENT_NAME_MAX)).ok).toBe(true)
    expect(validatePersonalAgentName('😀'.repeat(PERSONAL_AGENT_NAME_MAX + 1)).ok).toBe(false)
  })

  it('trims U+0085 like Rust and rejects a control character that is not at an edge', () => {
    expect(validatePersonalAgentName('\u0085Skippy')).toEqual({ ok: true, name: 'Skippy' })
    expect(validatePersonalAgentName('Sk\u007fippy')).toEqual({ ok: false, error: 'control_character' })
  })

  it('names the length error before the control error, as Rust does', () => {
    expect(validatePersonalAgentName(`${'a'.repeat(41)}\u0001`)).toEqual({ ok: false, error: 'too_long' })
  })
})

describe('personalAgentNameErrorText', () => {
  it('gives each code its own sentence', () => {
    const texts = (['empty', 'too_long', 'control_character'] as const).map(personalAgentNameErrorText)
    expect(new Set(texts).size).toBe(3)
  })
})
