// Median and worst of repeated measured runs, shared by the #2341 perf scripts (startup phases, transcript render).

/** Median of a non-empty list of numbers (mean of the middle two for an even count). */
export function median(values) {
  if (values.length === 0) throw new Error('median of an empty list');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const worst = (values) => Math.max(...values);

/** `{ key: { median, worst, runs } }` for each numeric field named in `keys`, over `runs` (an array of objects). */
export function summarise(runs, keys) {
  return Object.fromEntries(
    keys.map((key) => {
      const values = runs.map((r) => r[key]);
      return [key, { median: median(values), worst: worst(values), runs: values }];
    })
  );
}

export const round1 = (n) => Math.round(n * 10) / 10;
