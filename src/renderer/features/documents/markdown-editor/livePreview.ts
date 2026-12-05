// The Rendered view's decoration layer (FR-036): syntax hidden off the caret, formatting drawn over the source text. Only
// decorations are added; the document is never changed, so Source view and saving see the same bytes (FR-038).
// `previewEntries` is the pure part (state in, entries out); `livePreview` turns them into CodeMirror decorations.
import { syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { EditorState, StateField, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { codeHighlight } from './editorTheme'
import { imagePlaceholders } from './imagePlaceholder'
import { lockedBlocks, lockedRanges } from './lockedBlocks'

export type PreviewEntry =
  | { kind: 'line'; from: number; className: string; attributes?: Record<string, string> }
  | { kind: 'mark'; from: number; to: number; className: string }
  | { kind: 'hide'; from: number; to: number }
  | { kind: 'bullet'; from: number; to: number }
  | { kind: 'rule'; from: number; to: number }
  | { kind: 'fence'; from: number; to: number; label: string }

interface Span {
  from: number
  to: number
}

type SyntaxNodeRef = Parameters<NonNullable<Parameters<ReturnType<typeof syntaxTree>['iterate']>[0]['enter']>>[0]
type SyntaxNode = SyntaxNodeRef['node']

const ATX = /^ATXHeading([1-6])$/
const SETEXT = /^SetextHeading([12])$/

const touches = (spans: readonly Span[], from: number, to: number): boolean => spans.some((span) => span.from <= to && span.to >= from)

/** The caret's own lines: a block-level marker (`#`, `>`, `-`) shows while the caret is on its line. */
function caretLines(state: EditorState): Span[] {
  return state.selection.ranges.map((range) => ({ from: state.doc.lineAt(range.from).from, to: state.doc.lineAt(range.to).to }))
}

function listDepth(node: SyntaxNodeRef): number {
  let depth = 0
  for (let parent = node.node.parent; parent; parent = parent.parent) if (parent.name === 'BulletList' || parent.name === 'OrderedList') depth++
  return depth
}

function addLines(state: EditorState, entries: PreviewEntry[], from: number, to: number, className: string, attributes?: Record<string, string>): void {
  for (let n = state.doc.lineAt(from).number, last = state.doc.lineAt(to).number; n <= last; n++) {
    entries.push({ kind: 'line', from: state.doc.line(n).from, className, attributes })
  }
}

/** Every decoration the Rendered view draws, in document order, minus anything inside `skip` (locked blocks draw themselves). */
export function previewEntries(state: EditorState, skip: readonly Span[] = []): PreviewEntry[] {
  const entries: PreviewEntry[] = []
  const carets = state.selection.ranges
  const caretRows = caretLines(state)
  const marked = (inside: Span): boolean => touches(carets, inside.from, inside.to)
  const line = (n: SyntaxNodeRef): boolean => touches(caretRows, n.from, n.to)

  syntaxTree(state).iterate({
    enter: (node) => {
      if (skip.some((s) => s.from <= node.from && s.to >= node.to)) return false
      const name = node.name
      const heading = ATX.exec(name) ?? SETEXT.exec(name)
      if (heading) {
        const level = Number(heading[1])
        addLines(state, entries, node.from, node.to, `cm-md-h${level}`, { role: 'heading', 'aria-level': String(level) })
        return
      }
      switch (name) {
        case 'HeaderMark':
          if (ATX.test(node.node.parent?.name ?? '') && !line(node)) {
            // The space after the marker goes with it, or the title would start indented.
            const space = /[ \t]/.test(state.sliceDoc(node.to, node.to + 1)) ? 1 : 0
            entries.push({ kind: 'hide', from: node.from, to: node.to + space })
          }
          return
        case 'StrongEmphasis':
        case 'Emphasis':
        case 'Strikethrough':
        case 'InlineCode':
          entries.push({ kind: 'mark', from: node.from, to: node.to, className: `cm-md-${name}` })
          return
        case 'EmphasisMark':
        case 'StrikethroughMark':
        case 'CodeMark': {
          const parent = node.node.parent
          if (parent && !marked(parent)) entries.push({ kind: 'hide', from: node.from, to: node.to })
          return
        }
        case 'Link': {
          const [open, close] = node.node.getChildren('LinkMark')
          if (!open || !close) return
          entries.push({ kind: 'mark', from: open.to, to: close.from, className: 'cm-md-link' })
          if (!marked(node)) {
            entries.push({ kind: 'hide', from: open.from, to: open.to })
            entries.push({ kind: 'hide', from: close.from, to: node.to })
          }
          return
        }
        case 'Blockquote':
          addLines(state, entries, node.from, node.to, 'cm-md-quote')
          return
        case 'QuoteMark':
          if (!line(node)) entries.push({ kind: 'hide', from: node.from, to: node.to + (state.sliceDoc(node.to, node.to + 1) === ' ' ? 1 : 0) })
          return
        case 'ListItem': {
          const depth = listDepth(node)
          addLines(state, entries, node.from, node.from, 'cm-md-li', { role: 'listitem', 'aria-level': String(depth) })
          return
        }
        case 'ListMark':
          if (node.node.parent?.parent?.name === 'BulletList' && !line(node)) entries.push({ kind: 'bullet', from: node.from, to: node.to })
          return
        case 'TaskMarker': {
          const done = /x/i.test(state.sliceDoc(node.from, node.to))
          entries.push({ kind: 'mark', from: node.from, to: node.to, className: done ? 'cm-md-task cm-md-task-done' : 'cm-md-task' })
          return
        }
        case 'HorizontalRule':
          if (!line(node)) entries.push({ kind: 'rule', from: node.from, to: node.to })
          else addLines(state, entries, node.from, node.to, 'cm-md-rule-line')
          return
        case 'FencedCode':
          addCodeCard(state, entries, node.node, marked(node))
          // The code is not Markdown: a nested language's own nodes must not be drawn as if it were.
          return false
        case 'Table':
          addLines(state, entries, node.from, node.to, 'cm-md-table')
          return
      }
    }
  })
  return entries
}

/** A fenced block is a card: its lines keep the code surface, and the fence lines hide (the opening one becomes the language label) unless the caret is inside. */
function addCodeCard(state: EditorState, entries: PreviewEntry[], node: SyntaxNode, showFences: boolean): void {
  const first = state.doc.lineAt(node.from).number
  const last = state.doc.lineAt(node.to).number
  const [open, close] = node.getChildren('CodeMark')
  const info = node.getChild('CodeInfo')
  // Only the language is the label: the rest of the info string is attributes (`js {1}`).
  const label = info ? (state.sliceDoc(info.from, info.to).trim().split(/\s+/)[0] ?? '') : ''
  // Screen readers get the language once, on the card's first line, because the drawn label is hidden from them.
  const announce = !showFences && open && label ? { role: 'group', 'aria-label': `${label} code block` } : undefined
  for (let n = first; n <= last; n++) {
    const edge = (n === first ? ' cm-md-codeblock-top' : '') + (n === last ? ' cm-md-codeblock-bottom' : '')
    entries.push({ kind: 'line', from: state.doc.line(n).from, className: `cm-md-codeblock${edge}`, attributes: n === first ? announce : undefined })
  }
  if (showFences) return
  if (open) entries.push({ kind: 'fence', from: open.from, to: state.doc.lineAt(open.from).to, label })
  // An unclosed fence has no second mark; its last line is code, not a fence.
  if (close && state.doc.lineAt(close.from).number !== first) entries.push({ kind: 'hide', from: close.from, to: state.doc.lineAt(close.to).to })
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-md-bullet'
    el.textContent = '\u2022'
    el.setAttribute('aria-hidden', 'true')
    return el
  }
}

class FenceLabelWidget extends WidgetType {
  constructor(private readonly label: string) {
    super()
  }
  eq(other: FenceLabelWidget): boolean {
    return other.label === this.label
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-md-codelabel'
    el.textContent = this.label
    el.setAttribute('aria-hidden', 'true')
    return el
  }
}

class RuleWidget extends WidgetType {
  eq(): boolean {
    return true
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-md-rule'
    el.setAttribute('role', 'separator')
    return el
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() })
const rule = Decoration.replace({ widget: new RuleWidget() })
const hide = Decoration.replace({})

function decorationsFor(state: EditorState): DecorationSet {
  const skip = lockedRanges(state)
  const ranges: Range<Decoration>[] = []
  for (const entry of previewEntries(state, skip)) {
    if (skip.some((s) => entry.from >= s.from && entry.from <= s.to)) continue
    if (entry.kind === 'line') ranges.push(Decoration.line({ class: entry.className, attributes: entry.attributes }).range(entry.from))
    else if (entry.to <= entry.from) continue
    else if (entry.kind === 'mark') ranges.push(Decoration.mark({ class: entry.className }).range(entry.from, entry.to))
    else if (entry.kind === 'fence') ranges.push(Decoration.replace({ widget: new FenceLabelWidget(entry.label) }).range(entry.from, entry.to))
    else ranges.push((entry.kind === 'hide' ? hide : entry.kind === 'bullet' ? bullet : rule).range(entry.from, entry.to))
  }
  // `true` sorts them: entries come in tree order, which is not start-side order.
  return Decoration.set(ranges, true)
}

const previewField = StateField.define<DecorationSet>({
  create: decorationsFor,
  update: (value, tr) =>
    tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? decorationsFor(tr.state) : value,
  provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))]
})

/** The Rendered view's whole layer: live preview, locked blocks and image placeholders. */
export function livePreview(): Extension {
  return [lockedBlocks, previewField, imagePlaceholders, syntaxHighlighting(codeHighlight)]
}
