/**
 * Whether a Session row's context-menu trigger stands down. While the rename field is open the trigger must
 * not claim the event, so the field's own text menu (cut, copy, paste, spelling) opens instead of the row actions.
 */
export function isRowContextMenuDisabled(state: { deleting: boolean; renaming: boolean }): boolean {
  return state.deleting || state.renaming
}
