// `--accent-secondary` must read as a different colour from `--severity-error`: luminance cannot separate them (both sit at 4.5:1+
// on the same surfaces), so the gate is an OKLCH hue gap plus a chroma floor (a near-grey has no meaningful hue).

import { clamp01, linearToHex } from './contrast-math.mjs'

export const MIN_HUE_DELTA_DEG = 60
export const MIN_CHROMA = 0.05

/** OKLCH of a linear-sRGB triple; out-of-gamut channels are clipped like a display would. */
export function linearToOklch(linear) {
  const [r, g, b] = linear.map(clamp01)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, C: Math.hypot(a, bb), h: ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360 }
}

/** Shortest angular distance between two hues, 0 to 180. */
export function hueDeltaDegrees(h1, h2) {
  const d = Math.abs(h1 - h2) % 360
  return d > 180 ? 360 - d : d
}

/** One row per theme: `ratio` carries the hue gap in degrees (`unit: 'deg'`); a missing token fails as `token missing`. */
export function accentSecondaryDistinctRows(themes) {
  const rows = []
  for (const [themeId, props] of Object.entries(themes)) {
    const accent = props['accent-secondary']
    const error = props['severity-error']
    if (!accent || !error) {
      rows.push({ themeId, fg: 'accent-secondary', bg: 'severity-error (hue)', min: MIN_HUE_DELTA_DEG, ratio: null, pass: false, note: 'token missing' })
      continue
    }
    const a = linearToOklch(accent.linear)
    const e = linearToOklch(error.linear)
    const delta = hueDeltaDegrees(a.h, e.h)
    rows.push({
      themeId,
      fg: 'accent-secondary',
      bg: 'severity-error (hue)',
      min: MIN_HUE_DELTA_DEG,
      ratio: delta,
      unit: 'deg',
      pass: delta >= MIN_HUE_DELTA_DEG && a.C >= MIN_CHROMA,
      fgHex: linearToHex(accent.linear),
      bgHex: linearToHex(error.linear),
      note: `chroma ${a.C.toFixed(3)}, needs ${MIN_CHROMA}`,
    })
  }
  return rows
}
