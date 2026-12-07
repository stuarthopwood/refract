// Locked blocks (FR-044): Mermaid, YAML front matter, raw HTML and footnotes show in the Rendered view as one card that
// keeps its bytes. The card replaces the block visually only; the document still holds every byte, and Edit in Source
// jumps to the block in the Source view. Raw HTML is never rendered, so nothing in a block can run (FR-045).
import { syntaxTree } from '@codemirror/language'
import { EditorState, Facet, StateField, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { findLockedBlocks, type LockedBlock } from './findLocked'
import { LockedBlockCard } from './LockedBlockCard'
import type { LockedKind } from './lockedKinds'

/** Called with the document position of a card when its Edit in Source button is pressed; the pane switches view. */
export const editInSource = Facet.define<(pos: number) => void, ((pos: number) => void) | null>({ combine: (values) => values[0] ?? null })

class LockedWidget extends WidgetType {
  private root: Root | null = null

  constructor(
    private readonly kind: LockedKind,
    private readonly text: string
  ) {
    super()
  }

  eq(other: LockedWidget): boolean {
    return other.kind === this.kind && other.text === this.text
  }

  toDOM(view: EditorView): HTMLElement {
    const dom = document.createElement('div')
    dom.className = 'cm-md-locked'
    this.root = createRoot(dom)
    this.root.render(
      createElement(LockedBlockCard, {
        kind: this.kind,
        text: this.text,
        onEdit: () => view.state.facet(editInSource)?.(view.posAtDOM(dom))
      })
    )
    return dom
  }

  destroy(): void {
    const root = this.root
    // Unmounting while CodeMirror is mid-update can land inside a React render; defer it a tick.
    if (root) queueMicrotask(() => root.unmount())
  }

  // The card owns its events: its button and focus ring must not be taken as editor input.
  ignoreEvent(): boolean {
    return true
  }
}

function decorationsFor(blocks: readonly LockedBlock[]): DecorationSet {
  const ranges: Range<Decoration>[] = blocks.map((block) =>
    Decoration.replace({ widget: new LockedWidget(block.kind, block.text), block: true }).range(block.from, block.to)
  )
  return Decoration.set(ranges)
}

interface LockedValue {
  blocks: LockedBlock[]
  decorations: DecorationSet
}

const lockedField = StateField.define<LockedValue>({
  create: (state) => {
    const blocks = findLockedBlocks(state)
    return { blocks, decorations: decorationsFor(blocks) }
  },
  update: (value, tr) => {
    if (!tr.docChanged && syntaxTree(tr.state) === syntaxTree(tr.startState)) return value
    const blocks = findLockedBlocks(tr.state)
    return { blocks, decorations: decorationsFor(blocks) }
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).decorations)
  ]
})

/** Must come before the other Rendered view fields: they read `lockedRanges` while they build. */
export const lockedBlocks = lockedField

/** The ranges the Rendered view leaves to locked cards. Empty when the layer is off (Source view). */
export function lockedRanges(state: EditorState): { from: number; to: number }[] {
  return state.field(lockedField, false)?.blocks ?? []
}
