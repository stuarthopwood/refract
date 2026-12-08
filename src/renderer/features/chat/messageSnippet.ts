// Distinguishes one row's controls from the next by the message's opening words.
const SNIPPET_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** The message's opening words on one line, at most 32 graphemes and ending in an ellipsis when cut. */
export function messageSnippet(text: string): string {
  // 256 UTF-16 units cover 32 graphemes of real text; segmenting the whole message is wasted work.
  const source = text.trimStart()
  const cut = source.length > 256 && source.slice(256).trim() !== ''
  const flat = source.slice(0, 256).replace(/\s+/g, ' ').trim()
  const graphemes: string[] = []
  for (const { segment } of SNIPPET_SEGMENTER.segment(flat)) {
    graphemes.push(segment)
    if (graphemes.length > 32) break
  }
  // A cut slice may end mid-cluster, so its last grapheme is dropped before the ellipsis.
  if (graphemes.length > 32) return `${graphemes.slice(0, 32).join('').trimEnd()}…`
  const kept = graphemes.slice(0, -1).join('').trimEnd()
  return cut && kept ? `${kept}…` : flat
}
