// `--accent-secondary` must read as a different colour from every status colour: luminance cannot separate it from
// `--severity-error` (both sit at 4.5:1+ on the same surfaces), so the gate is an OKLCH hue gap plus a chroma floor
// (a near-grey has no meaningful hue). Colour-vision-deficiency separation is reported for information only.

import { clamp01, linearToHex, linearToOklab, linearToOklch } from './contrast-math.mjs'

export const MIN_HUE_DELTA_DEG = 60
export const MIN_STATUS_HUE_DELTA_DEG = 30
export const MIN_CHROMA = 0.05

/** Status tokens the accent must keep a hue gap from, with the gap each needs. */
export const HUE_GAP_TOKENS = [
  ['severity-error', MIN_HUE_DELTA_DEG],
  ['severity-success', MIN_STATUS_HUE_DELTA_DEG],
  ['severity-warning', MIN_STATUS_HUE_DELTA_DEG],
  ['severity-info', MIN_STATUS_HUE_DELTA_DEG],
  ['state-working', MIN_STATUS_HUE_DELTA_DEG],
  ['pr-merged', MIN_STATUS_HUE_DELTA_DEG],
  ['accent-text', MIN_STATUS_HUE_DELTA_DEG]
]

// Machado, Oliveira & Fernandes 2009, full severity, applied to linear sRGB.
const CVD_MATRICES = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998]
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881]
  ]
}

/** Shortest angular distance between two hues, 0 to 180. */
export function hueDeltaDegrees(h1, h2) {
  const d = Math.abs(h1 - h2) % 360
  return d > 180 ? 360 - d : d
}

/** OKLab distance between two linear-sRGB colours after simulating `kind` ('protan' or 'deutan') on both. */
export function cvdDeltaE(linearA, linearB, kind) {
  const simulate = (linear) => CVD_MATRICES[kind].map((row) => clamp01(row[0] * linear[0] + row[1] * linear[1] + row[2] * linear[2]))
  const x = linearToOklab(simulate(linearA))
  const y = linearToOklab(simulate(linearB))
  return Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b)
}

/**
 * Per theme: one hue-gap row per status token (`ratio` in degrees, `unit: 'deg'`), then two informational CVD rows against
 * `--severity-error` (`unit: 'dE'`, never counted). A missing token fails its hue row as `token missing`.
 */
export function accentSecondaryDistinctRows(themes) {
  const rows = []
  for (const [themeId, props] of Object.entries(themes)) {
    const accent = props['accent-secondary']
    const a = accent && linearToOklch(accent.linear)
    for (const [token, min] of HUE_GAP_TOKENS) {
      const other = props[token]
      if (!accent || !other) {
        rows.push({ themeId, fg: 'accent-secondary', bg: `${token} (hue)`, min, ratio: null, pass: false, note: 'token missing' })
        continue
      }
      const delta = hueDeltaDegrees(a.h, linearToOklch(other.linear).h)
      const isError = token === 'severity-error'
      rows.push({
        themeId,
        fg: 'accent-secondary',
        bg: `${token} (hue)`,
        min,
        ratio: delta,
        unit: 'deg',
        pass: delta >= min && (!isError || a.C >= MIN_CHROMA),
        fgHex: linearToHex(accent.linear),
        bgHex: linearToHex(other.linear),
        note: isError ? `chroma ${a.C.toFixed(3)}, needs ${MIN_CHROMA}` : undefined
      })
    }
    const error = props['severity-error']
    if (!accent || !error) continue
    for (const kind of ['protan', 'deutan']) {
      rows.push({
        themeId,
        fg: 'accent-secondary',
        bg: `severity-error (${kind} dE)`,
        min: '-',
        ratio: cvdDeltaE(accent.linear, error.linear, kind),
        unit: 'dE',
        pass: true,
        informational: true,
        fgHex: linearToHex(accent.linear),
        bgHex: linearToHex(error.linear),
        note: 'informational, not enforced'
      })
    }
  }
  return rows
}
