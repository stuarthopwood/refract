// Distinguishes one row's controls from the next by the message's opening words.
const SNIPPET_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** The message's opening words on one line, at most 32 graphemes and ending in an ellipsis when cut. */
export function messageSnippet(text: string): string {
  const source = text.trimStart()
  // 256 UTF-16 units usually cover 32 graphemes, so segmenting the whole message is wasted work; the window only
  // grows when collapsing whitespace or wide clusters leave too few graphemes to tell whether the message was cut.
  for (let end = 256; ; end *= 2) {
    const flat = source.slice(0, end).replace(/\s+/g, ' ').trim()
    const graphemes: string[] = []
    for (const { segment } of SNIPPET_SEGMENTER.segment(flat)) {
      graphemes.push(segment)
      if (graphemes.length > 32) break
    }
    if (graphemes.length > 32) return `${graphemes.slice(0, 32).join('').trimEnd()}…`
    if (end >= source.length) return flat
  }
}
