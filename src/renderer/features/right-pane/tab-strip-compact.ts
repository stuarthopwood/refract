/** Width one panel tab needs for its icon and a whole-word label ("Git changes"), so a label never shrinks to "Gi...". */
export const PANEL_TAB_FULL_PX = 130
/** The document group's share of the strip when it exists: the separator, its 96 px floor and the gaps around them. */
export const DOCUMENT_GROUP_FLOOR_PX = 124

export interface StripCompactInput {
  /** The tablist's width; 0 while the strip is hidden or not laid out, which is not a reason to hide labels. */
  widthPx: number
  panelCount: number
  hasDocuments: boolean
}

/** Whether the open panels' labels cannot each keep `PANEL_TAB_FULL_PX`, so panel tabs go icon-only. */
export function isStripCompact({ widthPx, panelCount, hasDocuments }: StripCompactInput): boolean {
  if (widthPx <= 0) return false
  return widthPx < panelCount * PANEL_TAB_FULL_PX + (hasDocuments ? DOCUMENT_GROUP_FLOOR_PX : 0)
}
