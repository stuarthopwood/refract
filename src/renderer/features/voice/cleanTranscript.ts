// A hyphen or apostrophe on either side keeps real words such as "uh-huh" intact; the model already supplies punctuation and casing.
const FILLER = /(?<![\p{L}\p{N}_'’-])(?:uhm|um|uh|erm|er)(?![\p{L}\p{N}_'’-])(?:\s*,)?/giu

const SENTENCE_START = /(?:^|[.!?])\s*$/

function capitalizeFirstLetter(chunk: string): string {
  return chunk.replace(/^([^\p{L}\p{N}]*)(\p{L})/u, (_all, lead: string, letter: string) => lead + letter.toUpperCase())
}

/** Drops spoken fillers (um, uh, uhm, erm, er) and collapses whitespace; '' when nothing speakable is left. */
export function cleanTranscript(raw: string): string {
  let out = ''
  let last = 0
  let removed = false
  // A removed sentence-initial filler leaves the next word lower-case, so it is raised once real text follows.
  let capitalizeNext = false
  const append = (chunk: string): void => {
    if (capitalizeNext && chunk.trim() !== '') {
      chunk = capitalizeFirstLetter(chunk)
      capitalizeNext = false
    }
    out += chunk
  }
  for (const match of raw.matchAll(FILLER)) {
    append(raw.slice(last, match.index))
    if (SENTENCE_START.test(out)) capitalizeNext = true
    removed = true
    last = match.index + match[0].length
  }
  append(raw.slice(last))

  let text = out.replace(/\s+/g, ' ')
  if (removed) {
    // A removed filler can strand its neighbours' punctuation: "works, um." and a leading ". Hello".
    text = text
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/,+\s*([.!?])/g, '$1')
      .replace(/^[\s,.;:!?]+/, '')
  }
  text = text.trim()
  return /[\p{L}\p{N}]/u.test(text) ? text : ''
}
