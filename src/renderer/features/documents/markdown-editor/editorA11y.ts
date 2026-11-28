// What a screen reader and a keyboard-only user get from the editor (FR-047, SC-009): the textbox name, the Tab-escape hint
// and a scroll margin so the caret never sits under the sticky toolbar.
import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import { fileName } from '@/components/document-path'

export function editorLabel(path: string, showSource: boolean): string {
  return `${fileName(path)}, ${showSource ? 'Source' : 'Rendered'} view, editable`
}

/** What to say when an edit flips the tab's dirty state; null when it did not flip, so typing is silent after the first character. */
export function dirtyAnnouncement(wasDirty: boolean, dirty: boolean, name: string): string | null {
  if (dirty === wasDirty) return null
  return dirty ? `Unsaved changes in ${name}` : `No unsaved changes in ${name}`
}

/** The editable region is one multi-line `textbox` (CodeMirror's own role, kept explicit so a library change cannot drop it). */
export function contentAttributes(path: string, showSource: boolean, hintId: string): Record<string, string> {
  return { role: 'textbox', 'aria-multiline': 'true', 'aria-label': editorLabel(path, showSource), 'aria-describedby': hintId }
}

/** Keeps a caret scrolled into view clear of the pane's sticky header (WCAG 2.4.11); `height` is read at scroll time because the toolbar wraps. */
export function stickyHeaderMargin(height: () => number): Extension {
  return EditorView.scrollMargins.of(() => ({ top: height() }))
}
