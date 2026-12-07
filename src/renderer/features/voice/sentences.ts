/** The longest text one `voice.speak` carries (the v2 contract). */
export const MAX_SENTENCE_CHARS = 600

const ABBREVIATIONS: Record<string, true> = { 'e.g': true, 'i.e': true, dr: true, mr: true, mrs: true, ms: true, vs: true, prof: true }
// Whitespace after the terminator is required, so `3.5`, `v1.2.3` and `foo.ts` can never split.
const TERMINATOR = /[.!?]+["'\u201d\u2019)\]]*\s/g

export interface TakenSentences {
  sentences: string[]
  /** The unfinished tail to prepend to the next chunk of text. */
  rest: string
}

function endsAbbreviation(text: string, dotIndex: number): boolean {
  let start = dotIndex
  while (start > 0 && /[A-Za-z.]/.test(text.charAt(start - 1))) start -= 1
  return Object.hasOwn(ABBREVIATIONS, text.slice(start, dotIndex).toLowerCase())
}

// Cutting at the last space keeps words whole; a run with no space is cut hard so a chunk is never empty or over the cap.
function cutPoint(text: string): number {
  for (let i = MAX_SENTENCE_CHARS; i > 0; i -= 1) if (/\s/.test(text.charAt(i))) return i
  return MAX_SENTENCE_CHARS
}

function drainLong(text: string, out: string[]): string {
  let remaining = text.trimStart()
  if (remaining.length <= MAX_SENTENCE_CHARS) return text
  while (remaining.length > MAX_SENTENCE_CHARS) {
    const cut = cutPoint(remaining)
    out.push(remaining.slice(0, cut).trimEnd())
    remaining = remaining.slice(cut).trimStart()
  }
  return remaining
}

function pushSentence(raw: string, out: string[]): void {
  const text = drainLong(raw.trim(), out).trim()
  if (text) out.push(text)
}

/**
 * Splits growing reply text into finished sentences. A boundary is `.`, `!` or `?` (with closing quotes or brackets) followed by
 * whitespace; abbreviations and ellipses do not end a sentence. With `final` the tail is a sentence too.
 */
export function takeSentences(buffer: string, final: boolean): TakenSentences {
  const sentences: string[] = []
  let start = 0
  for (const match of buffer.matchAll(TERMINATOR)) {
    const run = /^[.!?]+/.exec(match[0])![0]
    const lastDot = match.index + run.length - 1
    if (run.endsWith('..') || (run.length === 1 && run === '.' && endsAbbreviation(buffer, lastDot))) continue
    pushSentence(buffer.slice(start, match.index + match[0].length - 1), sentences)
    start = match.index + match[0].length
  }
  let rest = buffer.slice(start)
  if (final) {
    pushSentence(rest, sentences)
    return { sentences, rest: '' }
  }
  // An unterminated run past the cap goes out now, cut where it would be cut once complete.
  rest = drainLong(rest, sentences)
  return { sentences, rest }
}
