/** Longest name or tool a live-region message will quote; a longer one is cut so a pathological title cannot become a wall of speech. */
export const ANNOUNCEMENT_PART_MAX = 80

// Control characters (including newlines, tabs and the Unicode line separators) would split or garble what a screen reader speaks.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g

/**
 * A Session or tool name made safe to interpolate into an announcement: control characters and newlines
 * collapse to single spaces, and the result is cut to `ANNOUNCEMENT_PART_MAX` characters with an ellipsis.
 */
export function sanitizeAnnouncementPart(text: string): string {
  const flat = text.replace(CONTROL_CHARACTERS, ' ').replace(/\s+/g, ' ').trim()
  const characters = Array.from(flat)
  return characters.length > ANNOUNCEMENT_PART_MAX ? `${characters.slice(0, ANNOUNCEMENT_PART_MAX - 1).join('').trimEnd()}…` : flat
}
