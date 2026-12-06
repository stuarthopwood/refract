const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const TABLE_LINE = /^\s*\|/
const RULE_LINE = /^\s*([-*_])(\s*\1){2,}\s*$/
const QUOTE_MARKS = /^\s{0,3}(?:>\s?)+\s*/
const LIST_OR_HEADING_MARKS = /^\s{0,3}(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,9}[.)]\s+)/
const IMAGE = /!\[[^\]]*\]\([^)]*\)/g
const LINK = /\[([^\]]*)\]\([^)]*\)/g
const URL = /https?:\/\/\S+/g
const HTML_TAG = /<\/?[A-Za-z][^>]*>/g
// A link or tag still being typed would otherwise be spoken as raw punctuation until it closes; a finished reply has nothing more coming.
const PARTIAL_TAIL = /(?:\[[^\]\n]*|\[[^\]\n]*\]\([^)\s]*|<\/?[A-Za-z][^>\n]*)$/
const ENDS_SENTENCE = /[.!?:;,]["'\u201d\u2019)\]]*$/
const EMPHASIS_PAIR = /(^|\s)(_{1,2})(\S(?:.*?\S)?)\2(?=\s|[.,;:!?)]|$)/g

// A single pass can leave a new tag behind when removal joins its halves ("<<b>script>"), so strip until nothing changes.
function stripTags(text: string): string {
  let previous = text
  for (;;) {
    const next = previous.replace(HTML_TAG, '')
    if (next === previous) return next
    previous = next
  }
}

function inlineToText(line: string, final: boolean): string {
  const complete = final ? line : line.replace(PARTIAL_TAIL, '')
  return stripTags(complete.replace(IMAGE, '').replace(LINK, '$1'))
    .replace(URL, '')
    .replace(/[*`]+/g, '')
    .replace(EMPHASIS_PAIR, '$1$3')
}

/**
 * Reduces markdown reply text to what is worth reading aloud. A code fence that is still open drops everything after it,
 * so streaming text never speaks code that has not finished arriving. A heading or list item gets a sentence break, since
 * it ends without punctuation. With `final` nothing more is coming, so a trailing `[` or `<` is kept as written.
 */
export function toSpeakable(text: string, final = false): string {
  const spoken: string[] = []
  let fence: string | null = null
  const lines = text.split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    const marker = FENCE.exec(line)?.[1]
    if (fence !== null) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    if (TABLE_LINE.test(line) || RULE_LINE.test(line)) continue
    const unquoted = line.replace(QUOTE_MARKS, '')
    const body = unquoted.replace(LIST_OR_HEADING_MARKS, '')
    const text = inlineToText(body, final)
    // The line still being typed is left alone: stopping it early would speak half an item and then the rest as a second sentence.
    const closed = final || index < lines.length - 1
    spoken.push(closed && body !== unquoted && text !== '' && !ENDS_SENTENCE.test(text) ? `${text}.` : text)
  }
  return spoken.join(' ').replace(/\s+/g, ' ').trim()
}
