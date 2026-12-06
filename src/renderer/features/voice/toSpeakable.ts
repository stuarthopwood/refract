const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const TABLE_LINE = /^\s*\|/
const RULE_LINE = /^\s*([-*_])(\s*\1){2,}\s*$/
const BLOCK_MARKS = /^\s{0,3}(?:#{1,6}\s+|(?:>\s?)+\s*|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,9}[.)]\s+)/
const IMAGE = /!\[[^\]]*\]\([^)]*\)/g
const LINK = /\[([^\]]*)\]\([^)]*\)/g
const URL = /https?:\/\/\S+/g
const HTML_TAG = /<\/?[A-Za-z][^>]*>/g
// A link or tag still being typed would otherwise be spoken as raw punctuation until it closes.
const PARTIAL_TAIL = /(?:\[[^\]\n]*|\[[^\]\n]*\]\([^)\s]*|<\/?[A-Za-z][^>\n]*)$/
const EMPHASIS_PAIR = /(^|\s)(_{1,2})(\S(?:.*?\S)?)\2(?=\s|[.,;:!?)]|$)/g

function inlineToText(line: string): string {
  return line
    .replace(PARTIAL_TAIL, '')
    .replace(IMAGE, '')
    .replace(LINK, '$1')
    .replace(HTML_TAG, '')
    .replace(URL, '')
    .replace(EMPHASIS_PAIR, '$1$3')
    .replace(/[*`]+/g, '')
}

/**
 * Reduces markdown reply text to what is worth reading aloud. A code fence that is still open drops everything after it,
 * so streaming text never speaks code that has not finished arriving.
 */
export function toSpeakable(text: string): string {
  const spoken: string[] = []
  let fence: string | null = null
  for (const line of text.split(/\r?\n/)) {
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
    spoken.push(inlineToText(line.replace(BLOCK_MARKS, '')))
  }
  return spoken.join(' ').replace(/\s+/g, ' ').trim()
}
