// A disk-change answer removes the bar, and the button that was pressed with it, so keyboard focus would fall
// to the document body. It goes back to the editor, or to Save when no editor is mounted (a deleted file's
// text is shown in the preview, and a reload is still loading).

/** The one multi-line `textbox` the editor exposes (`contentAttributes`). */
const EDITOR_SELECTOR = '[role="textbox"][aria-multiline="true"]'
/** Marks the Save button so the fallback does not depend on its label. */
export const SAVE_FOCUS_ATTRIBUTE = 'data-save-focus'

interface FocusRoot {
  querySelector(selector: string): { focus(): void } | null
}

export function focusAfterAnswer(root: FocusRoot | null): void {
  const target = root?.querySelector(EDITOR_SELECTOR) ?? root?.querySelector(`[${SAVE_FOCUS_ATTRIBUTE}]`)
  target?.focus()
}
