// Pure readers for the message `content` of a chat-completions request, used by the live-check mock model.
// Why: the installed omp sends user content as an ARRAY of parts (a `<system-reminder>` text part, then the real text), not a string.

const CHECKLIST_MARKER = 'CHECKLIST_JSON:';

/** The text of each text part of `content`, in order; a string is one part, anything else with no text parts is none. */
export function textParts(content) {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter((p) => typeof p === 'string' || (p?.type === 'text' && typeof p.text === 'string')).map((p) => (typeof p === 'string' ? p : p.text));
}

/** All text of `content` joined with newlines; never a JSON dump of the parts. */
export const messageText = (content) => textParts(content).join('\n');

/** The parsed JSON after `CHECKLIST_JSON:` in the one part that carries it, or null when no part does. */
export function checklistJsonArgs(content) {
  for (const part of textParts(content)) {
    const at = part.indexOf(CHECKLIST_MARKER);
    if (at >= 0) return JSON.parse(part.slice(at + CHECKLIST_MARKER.length));
  }
  return null;
}
