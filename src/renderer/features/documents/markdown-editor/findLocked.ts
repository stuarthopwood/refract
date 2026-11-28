// Finding the locked blocks (FR-044): Mermaid, YAML front matter, raw HTML and footnotes. Pure state in, ranges out, so
// it is tested without a DOM and shared by the live preview, the image placeholders and the cards.
import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import type { LockedKind } from './lockedKinds'

export interface LockedBlock {
  kind: LockedKind
  from: number
  to: number
  /** What the card shows under its title: the diagram source, the footnote's first line, or empty. */
  text: string
}

const FOOTNOTE = /^\[\^[^\]]+\]:/
const FRONT_MATTER_FENCE = /^(---|\.\.\.)\s*$/

function frontMatter(state: EditorState): LockedBlock | null {
  const first = state.doc.line(1)
  if (first.text.replace(/^\uFEFF/, '').trimEnd() !== '---') return null
  for (let n = 2; n <= state.doc.lines; n++) {
    const line = state.doc.line(n)
    if (FRONT_MATTER_FENCE.test(line.text)) return { kind: 'front-matter', from: 0, to: line.to, text: '' }
  }
  return null
}

/** A footnote definition runs to the last following line that is indented, blank lines between included. */
function footnoteEnd(state: EditorState, start: number): number {
  let end = start
  for (let n = start + 1; n <= state.doc.lines; n++) {
    const text = state.doc.line(n).text
    if (/^(\t| {2,})\S/.test(text)) end = n
    else if (text.trim() !== '') break
  }
  return end
}

/** Every locked block of the document, in order and without overlaps. */
export function findLockedBlocks(state: EditorState): LockedBlock[] {
  const blocks: LockedBlock[] = []
  const fenced: { from: number; to: number }[] = []
  const front = frontMatter(state)
  if (front) blocks.push(front)
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === 'FencedCode') {
        fenced.push({ from: node.from, to: node.to })
        const info = node.node.getChild('CodeInfo')
        if (info && state.sliceDoc(info.from, info.to).trim().toLowerCase() === 'mermaid') {
          const open = state.doc.lineAt(node.from)
          const close = state.doc.lineAt(node.to)
          // Document offsets count a line break as 1 whatever its width; the body spans the first body line's start to the last body line's end.
          const body = close.number > open.number + 1 ? state.sliceDoc(state.doc.line(open.number + 1).from, state.doc.line(close.number - 1).to) : ''
          // An unclosed fence has no closing line to cut off.
          const closed = /^\s*(`{3,}|~{3,})\s*$/.test(close.text) && close.number > open.number
          blocks.push({ kind: 'mermaid', from: node.from, to: node.to, text: closed ? body : state.sliceDoc(open.to, node.to) })
        }
        return false
      }
      if (node.name === 'HTMLBlock' || node.name === 'CommentBlock' || node.name === 'ProcessingInstructionBlock') {
        blocks.push({ kind: 'html', from: node.from, to: node.to, text: '' })
        return false
      }
    }
  })
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n)
    if (!FOOTNOTE.test(line.text) || fenced.some((f) => f.from <= line.from && f.to >= line.from)) continue
    const last = footnoteEnd(state, n)
    blocks.push({ kind: 'footnote', from: line.from, to: state.doc.line(last).to, text: line.text })
    n = last
  }
  blocks.sort((a, b) => a.from - b.from)
  const kept: LockedBlock[] = []
  for (const block of blocks) if (kept.length === 0 || block.from > (kept.at(-1)?.to ?? -1)) kept.push(block)
  return kept
}
