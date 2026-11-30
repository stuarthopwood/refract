// Finds the agent's literal `[INFERENCE]` marker in Markdown prose (#2044) so it can render as an icon.
// The token is the one exact, case-sensitive string; the word "inference" and code are never touched.
import type { HastNode } from '@/components/itemRefs'

export const INFERENCE_TAG = 'inference-tag'
const INFERENCE_TOKEN = '[INFERENCE]'

// Code keeps its raw text; a link must not nest a second focusable element.
const SKIPPED_TAGS = new Set(['code', 'pre', 'a', INFERENCE_TAG])

function markChildren(parent: HastNode): void {
  if (!parent.children || (parent.tagName && SKIPPED_TAGS.has(parent.tagName))) return
  const next: HastNode[] = []
  for (const child of parent.children) {
    if (child.type !== 'text' || !child.value?.includes(INFERENCE_TOKEN)) {
      markChildren(child)
      next.push(child)
      continue
    }
    child.value.split(INFERENCE_TOKEN).forEach((piece, index) => {
      if (index > 0) next.push({ type: 'element', tagName: INFERENCE_TAG, properties: {}, children: [] })
      if (piece) next.push({ type: 'text', value: piece })
    })
  }
  parent.children = next
}

/** Runs after `rehype-sanitize`, so the custom tag it adds is never stripped. */
export function rehypeInferenceTags() {
  return (tree: HastNode): void => markChildren(tree)
}
