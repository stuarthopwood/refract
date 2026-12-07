// The one place CodeMirror enters the app (FR-046, SC-008): a dynamic `import()` the first time a Markdown tab mounts.
// A static import is impossible here by design, since it would pull the editor into the startup chunk.
import type * as MarkdownEditorPaneModule from './MarkdownEditorPane'

export type MarkdownEditorModule = typeof MarkdownEditorPaneModule

let loading: Promise<MarkdownEditorModule> | null = null

/** Resolves once per session; a failed load is forgotten so the next Markdown tab retries. */
export function loadEditor(): Promise<MarkdownEditorModule> {
  loading ??= import('./MarkdownEditorPane').catch((error: unknown) => {
    loading = null
    throw error
  })
  return loading
}
