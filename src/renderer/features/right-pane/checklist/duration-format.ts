const MINUTES_PER_HOUR = 60
const MINUTES_PER_DAY = 1440

/** Minutes as the largest two non-zero units of days, hours and minutes (`2d 8h`, `1h 35m`, `1h`); under an hour it stays `N min`. */
export function formatDuration(minutes: number): string {
  const total = Math.max(0, Math.floor(minutes))
  if (total < MINUTES_PER_HOUR) return `${total} min`
  const units: [number, string][] = [
    [Math.floor(total / MINUTES_PER_DAY), 'd'],
    [Math.floor((total % MINUTES_PER_DAY) / MINUTES_PER_HOUR), 'h'],
    [total % MINUTES_PER_HOUR, 'm']
  ]
  return units
    .filter(([count]) => count > 0)
    .slice(0, 2)
    .map(([count, unit]) => `${count}${unit}`)
    .join(' ')
}

/** The exact figure for a tooltip, so a coarse label never hides it: `3381 minutes overdue`, `1 minute left`. */
export function exactMinutesTitle(minutes: number, kind: 'overdue' | 'left'): string {
  const total = Math.max(0, Math.floor(minutes))
  return `${total} ${total === 1 ? 'minute' : 'minutes'} ${kind}`
}
