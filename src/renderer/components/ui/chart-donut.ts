// Pure geometry and tooltip text for the `Donut` chart (#2036), so slice angles, the one-slice ring
// and the tooltip lines are tested without rendering. Coordinates are in a 100 x 100 viewBox.
import type { ChartTooltipEntry } from '@/components/ui/chart-tooltip'

const CENTRE = 50
const OUTER = 48
const INNER = 28
const START = -Math.PI / 2
// Past this share the two arc ends meet and an SVG arc between identical points draws nothing.
const FULL_RING = 0.9999

export interface DonutArc {
  /** Position of the slice in the input array; zero-value slices get no arc. */
  index: number
  path: string
  /** 0 to 1 of the positive total. */
  share: number
  /** Centre of the slice's band, as a percentage of the chart box, where the tooltip anchors. */
  midX: number
  midY: number
}

const point = (radius: number, angle: number): string => `${(CENTRE + radius * Math.cos(angle)).toFixed(3)} ${(CENTRE + radius * Math.sin(angle)).toFixed(3)}`

// A full circle needs two arcs per edge, and the even-odd fill leaves the inner one as the hole.
const FULL_RING_PATH =
  `M ${CENTRE} ${CENTRE - OUTER} A ${OUTER} ${OUTER} 0 1 1 ${CENTRE} ${CENTRE + OUTER} A ${OUTER} ${OUTER} 0 1 1 ${CENTRE} ${CENTRE - OUTER} Z ` +
  `M ${CENTRE} ${CENTRE - INNER} A ${INNER} ${INNER} 0 1 0 ${CENTRE} ${CENTRE + INNER} A ${INNER} ${INNER} 0 1 0 ${CENTRE} ${CENTRE - INNER} Z`

/** One arc per positive value, clockwise from twelve o'clock. Empty when nothing is positive. */
export function donutArcs(values: number[]): DonutArc[] {
  const total = values.reduce((sum, v) => (v > 0 ? sum + v : sum), 0)
  if (total <= 0) return []
  const middle = (OUTER + INNER) / 2
  const arcs: DonutArc[] = []
  let angle = START
  values.forEach((value, index) => {
    if (!(value > 0)) return
    const share = value / total
    const sweep = share * 2 * Math.PI
    const end = angle + sweep
    const mid = angle + sweep / 2
    const large = sweep > Math.PI ? 1 : 0
    const path =
      share >= FULL_RING
        ? FULL_RING_PATH
        : `M ${point(OUTER, angle)} A ${OUTER} ${OUTER} 0 ${large} 1 ${point(OUTER, end)} L ${point(INNER, end)} A ${INNER} ${INNER} 0 ${large} 0 ${point(INNER, angle)} Z`
    arcs.push({ index, path, share, midX: CENTRE + middle * Math.cos(mid), midY: CENTRE + middle * Math.sin(mid) })
    angle = end
  })
  return arcs
}

/** One slice: its amount, then its share of the whole. */
export function donutEntry(label: string, value: number, share: number, formatValue: (value: number) => string, formatShare: (share: number) => string): ChartTooltipEntry {
  return { heading: label, lines: [{ label: '', value: formatValue(value) }, { label: '', value: formatShare(share) }] }
}
