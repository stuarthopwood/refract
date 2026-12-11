import { countsAsText, type TextAncestor } from '../chat-nav/search/findDom'

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" }
const VOID: Record<string, true> = { img: true, br: true, hr: true, input: true, path: true, circle: true, line: true, rect: true }

function attributes(source: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const [, name, value] of source.matchAll(/([a-zA-Z_:][-\w:.]*)(?:="([^"]*)")?/g)) found.set(name!, value ?? '')
  return found
}

/** The words Find's DOM walk would read from this markup, in order; `separator` follows each text node. */
export function searchableText(html: string, separator = ''): string {
  const stack: TextAncestor[] = []
  let text = ''
  for (const [, closing, tag, rawAttributes, selfClosing, data] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g)) {
    if (data !== undefined) {
      if (countsAsText(stack.toReversed())) text += data.replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity] ?? entity) + separator
    } else if (closing) {
      // A void tag was never pushed, so its explicit close must not pop an ancestor.
      if (!VOID[tag!]) stack.pop()
    } else if (!selfClosing && !VOID[tag!]) {
      const attrs = attributes(rawAttributes ?? '')
      stack.push({ tag: tag!, attr: (name) => attrs.get(name) ?? null })
    }
  }
  return text
}
