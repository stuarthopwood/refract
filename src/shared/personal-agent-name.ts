// The Personal Agent's name rule. Keep in sync with the Rust `validate_personal_agent_name`, which enforces the same
// rule on `sessions.rename`; both sides share one fixture table.

/** The longest name, in Unicode code points after trimming. */
export const PERSONAL_AGENT_NAME_MAX = 40

/** The name shown before the Personal Agent Session exists; mirrors the Rust default. */
export const DEFAULT_PERSONAL_AGENT_NAME = 'My Agent'

export type PersonalAgentNameError = 'empty' | 'too_long' | 'control_character'

export type PersonalAgentNameResult = { ok: true; name: string } | { ok: false; error: PersonalAgentNameError }

// `\p{White_Space}` is what Rust's `str::trim` strips; JS `trim` differs at U+0085 and U+FEFF.
const EDGE_WHITESPACE = /^\p{White_Space}+|\p{White_Space}+$/gu
// `\p{Cc}` equals Rust's `char::is_control`; `\p{Cf}` adds invisible format characters (zero-width, bidi overrides)
// that would let two names look identical or reorder the text around them.
const CONTROL_CHARACTER = /[\p{Cc}\p{Cf}]/u

/** Trims, then rejects an empty, over-long (by code points) or control- or format-character-bearing name; checked in that order. */
export function validatePersonalAgentName(input: string): PersonalAgentNameResult {
  const name = input.replace(EDGE_WHITESPACE, '')
  if (name.length === 0) return { ok: false, error: 'empty' }
  if ([...name].length > PERSONAL_AGENT_NAME_MAX) return { ok: false, error: 'too_long' }
  if (CONTROL_CHARACTER.test(name)) return { ok: false, error: 'control_character' }
  return { ok: true, name }
}

/** The sentence under the Name field for a rejected name. */
export function personalAgentNameErrorText(error: PersonalAgentNameError): string {
  switch (error) {
    case 'empty':
      return 'Enter a name.'
    case 'too_long':
      return `Use ${PERSONAL_AGENT_NAME_MAX} characters or fewer.`
    case 'control_character':
      return "Use letters, numbers and punctuation only; line breaks and other control characters aren't allowed."
  }
}
