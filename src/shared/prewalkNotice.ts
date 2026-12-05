// Reads the notices OMP sends with `source: "prewalk"` (#2563). The wording is OMP 19.4.1's, pinned
// string by string: a newer OMP that rewords one parses to null and renders as OMP's own text.

/** The score at or above which OMP arms prewalk on its own (FR-596). */
export const PREWALK_ARM_THRESHOLD = 0.7

export type PrewalkNotice =
  | { outcome: 'armed'; target: string }
  | { outcome: 'direct' | 'primary'; score: number }
  | { outcome: 'suggested'; score: number; escalateTarget?: string }
  | { outcome: 'below-threshold'; score: number }

// `<provider>/<id>`; the id is whatever OMP prints, so only the slash is required.
const TARGET = String.raw`([^\s/]+/\S+)`
const SCORE = String.raw`(\d+(?:\.\d+)?)`

const ARMED = new RegExp(String.raw`^Prewalk: armed for ${TARGET} \u2014 will switch at the first edit/write once the todo list exists\.$`)
const ROUTED = new RegExp(String.raw`^Auto-prewalk: (direct|primary) \(prewalk ${SCORE}\)$`)
const BELOW_THRESHOLD = new RegExp(String.raw`^Auto-prewalk: prewalk ${SCORE} \(below threshold\)$`)
const SUGGESTED = new RegExp(String.raw`^Auto-prewalk: prewalk ${SCORE}(?:; escalate would plan on ${TARGET})?$`)

/** A score is a number from 0 to 1; the regex already rejects signs, exponents and a second dot. */
function toScore(text: string | undefined): number | null {
  const score = Number(text)
  return text !== undefined && score >= 0 && score <= 1 ? score : null
}

/** The outcome a prewalk-source notice reports, or null for any other text. Never throws. */
export function parsePrewalkNotice(text: unknown): PrewalkNotice | null {
  if (typeof text !== 'string') return null
  const line = text.trim().replace(/\s+/g, ' ')

  const armed = ARMED.exec(line)
  if (armed?.[1]) return { outcome: 'armed', target: armed[1] }

  const routed = ROUTED.exec(line)
  if (routed) {
    const score = toScore(routed[2])
    return score === null ? null : { outcome: routed[1] === 'direct' ? 'direct' : 'primary', score }
  }

  const below = BELOW_THRESHOLD.exec(line)
  if (below) {
    const score = toScore(below[1])
    return score === null ? null : { outcome: 'below-threshold', score }
  }

  const suggested = SUGGESTED.exec(line)
  if (suggested) {
    const score = toScore(suggested[1])
    if (score === null) return null
    return suggested[2] ? { outcome: 'suggested', score, escalateTarget: suggested[2] } : { outcome: 'suggested', score }
  }
  return null
}
