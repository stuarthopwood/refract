// Images in the Rendered view (FR-045): nothing loads, local or remote, so each shows its alt text in a placeholder, as the
// chat does. The source `![alt](url)` shows again while the caret is on it.
import { syntaxTree } from '@codemirror/language'
import { EditorState, StateField, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { lockedRanges } from './lockedBlocks'

export interface ImageRef {
  from: number
  to: number
  alt: string
}

/** Every image outside the locked blocks, with the alt text from between its first two link marks. */
export function findImages(state: EditorState): ImageRef[] {
  const skip = lockedRanges(state)
  const images: ImageRef[] = []
  syntaxTree(state).iterate({
    enter: (node) => {
      if (skip.some((s) => s.from <= node.from && s.to >= node.to)) return false
      if (node.name !== 'Image') return
      const [open, close] = node.node.getChildren('LinkMark')
      if (open && close) images.push({ from: node.from, to: node.to, alt: state.sliceDoc(open.to, close.from).trim() })
      return false
    }
  })
  return images
}

class ImageWidget extends WidgetType {
  constructor(private readonly alt: string) {
    super()
  }

  eq(other: ImageWidget): boolean {
    return other.alt === this.alt
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-md-image'
    el.setAttribute('role', 'img')
    el.setAttribute('aria-label', this.alt ? `Image: ${this.alt}` : 'Image')
    el.textContent = this.alt ? `Image: ${this.alt}` : 'Image'
    return el
  }
}

function decorationsFor(state: EditorState): DecorationSet {
  const ranges: Range<Decoration>[] = []
  for (const image of findImages(state)) {
    if (state.selection.ranges.some((r) => r.from <= image.to && r.to >= image.from)) continue
    ranges.push(Decoration.replace({ widget: new ImageWidget(image.alt) }).range(image.from, image.to))
  }
  return Decoration.set(ranges)
}

const imageField = StateField.define<DecorationSet>({
  create: decorationsFor,
  update: (value, tr) => (tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? decorationsFor(tr.state) : value),
  provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))]
})

export const imagePlaceholders = imageField
