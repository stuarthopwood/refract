import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HUE_GAP_TOKENS, MIN_CHROMA, MIN_HUE_DELTA_DEG, MIN_STATUS_HUE_DELTA_DEG, accentSecondaryDistinctRows, cvdDeltaE, hueDeltaDegrees } from './accent-secondary-contrast.mjs';
import { linearToOklab, linearToOklch, oklabToLinearSrgb } from './contrast-math.mjs';
import { themes } from './theme-tokens.mjs';

const oklch = (L, C, h) => ({ linear: oklabToLinearSrgb(L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)) });

// Statuses sit at hues the accent under test is placed relative to: error 20, others spread far from the test hues.
const STATUS_HUES = { 'severity-error': 20, 'severity-success': 145, 'severity-warning': 85, 'severity-info': 250, 'state-working': 300, 'pr-merged': 330, 'accent-text': 280 };
const statuses = (overrides = {}) => Object.fromEntries(Object.entries(STATUS_HUES).map(([token, h]) => [token, overrides[token] ?? oklch(0.7, 0.15, h)]));
const rowsFor = (accent, overrides) => accentSecondaryDistinctRows({ t: { 'accent-secondary': accent, ...statuses(overrides) } });
const hueRow = (rows, token) => rows.find((row) => row.bg === `${token} (hue)`);

describe('hueDeltaDegrees', () => {
  it('wraps_around_360_so_350_and_20_are_30_degrees_apart', () => {
    expect(hueDeltaDegrees(350, 20)).toBe(30);
    expect(hueDeltaDegrees(20, 350)).toBe(30);
  });

  it('never_exceeds_180', () => {
    expect(hueDeltaDegrees(0, 180)).toBe(180);
    expect(hueDeltaDegrees(10, 300)).toBe(70);
  });
});

describe('linearToOklch', () => {
  it('round_trips_the_hue_and_chroma_it_was_built_from', () => {
    const { C, h } = linearToOklch(oklch(0.7, 0.12, 250).linear);
    expect(C).toBeCloseTo(0.12, 2);
    expect(h).toBeCloseTo(250, 0);
  });
});

describe('cvdDeltaE', () => {
  it('equals_the_plain_oklab_distance_for_greys_because_the_simulation_keeps_neutral_axes', () => {
    const dark = [0.05, 0.05, 0.05];
    const light = [0.5, 0.5, 0.5];
    const a = linearToOklab(dark);
    const b = linearToOklab(light);
    const plain = Math.hypot(a.L - b.L, a.a - b.a, a.b - b.b);
    for (const kind of ['protan', 'deutan']) expect(cvdDeltaE(dark, light, kind), kind).toBeCloseTo(plain, 3);
  });

  it('computes_a_known_value_for_pure_red_against_pure_green', () => {
    expect(cvdDeltaE([1, 0, 0], [0, 1, 0], 'protan')).toBeCloseTo(0.4409, 3);
    expect(cvdDeltaE([1, 0, 0], [0, 1, 0], 'deutan')).toBeCloseTo(0.2222, 3);
  });

  it('collapses_a_colour_pair_that_only_differs_along_the_red_green_axis', () => {
    expect(cvdDeltaE([1, 0, 0], [1, 0, 0], 'protan')).toBe(0);
  });
});

describe('accentSecondaryDistinctRows', () => {
  it('emits_one_hue_row_per_status_token_and_two_informational_cvd_rows', () => {
    const rows = rowsFor(oklch(0.75, 0.12, 200));
    expect(HUE_GAP_TOKENS.map(([token]) => token)).toEqual(Object.keys(STATUS_HUES));
    expect(rows.filter((row) => row.unit === 'deg')).toHaveLength(HUE_GAP_TOKENS.length);
    expect(rows.filter((row) => row.informational).map((row) => row.bg)).toEqual(['severity-error (protan dE)', 'severity-error (deutan dE)']);
  });

  it('passes_a_chromatic_token_far_enough_from_error_and_prints_the_gap_in_degrees', () => {
    const row = hueRow(rowsFor(oklch(0.75, 0.12, 200)), 'severity-error');
    expect(row).toMatchObject({ pass: true, unit: 'deg', min: MIN_HUE_DELTA_DEG });
    expect(row.ratio).toBeGreaterThanOrEqual(MIN_HUE_DELTA_DEG);
  });

  it('holds_the_error_gap_at_60_degrees_so_55_fails_and_65_passes', () => {
    const error = oklch(0.7, 0.15, 20);
    // 20 + 55 and 20 + 65: both clear every other status, so only the error limit decides.
    const at55 = hueRow(rowsFor(oklch(0.75, 0.12, 75), { 'severity-error': error, 'severity-warning': oklch(0.7, 0.15, 160) }), 'severity-error');
    const at65 = hueRow(rowsFor(oklch(0.75, 0.12, 85), { 'severity-error': error, 'severity-warning': oklch(0.7, 0.15, 160) }), 'severity-error');
    expect(at55.ratio).toBeCloseTo(55, 0);
    expect(at55.pass).toBe(false);
    expect(at65.ratio).toBeCloseTo(65, 0);
    expect(at65.pass).toBe(true);
  });

  it('holds_every_other_status_gap_at_30_degrees', () => {
    expect(MIN_STATUS_HUE_DELTA_DEG).toBe(30);
    expect(HUE_GAP_TOKENS).toContainEqual(['pr-merged', 30]);
    expect(HUE_GAP_TOKENS).toContainEqual(['accent-text', 30]);
    for (const token of Object.keys(STATUS_HUES).filter((t) => t !== 'severity-error')) {
      const status = oklch(0.7, 0.15, 200);
      const near = hueRow(rowsFor(oklch(0.75, 0.12, 200 + 25), { [token]: status }), token);
      const far = hueRow(rowsFor(oklch(0.75, 0.12, 200 + 35), { [token]: status }), token);
      expect(near.pass, `${token} at 25 degrees`).toBe(false);
      expect(far.pass, `${token} at 35 degrees`).toBe(true);
    }
  });

  it('fails_a_green_token_sitting_next_to_the_success_colour', () => {
    const rows = rowsFor(oklch(0.75, 0.12, 150), { 'severity-success': oklch(0.7, 0.15, 145) });
    expect(hueRow(rows, 'severity-success')).toMatchObject({ pass: false, unit: 'deg' });
    expect(hueRow(rows, 'severity-error').pass).toBe(true);
  });

  it('fails_a_hue_gap_under_the_limit_even_when_it_wraps_past_360', () => {
    const row = hueRow(rowsFor(oklch(0.75, 0.12, 350)), 'severity-error');
    expect(row.pass).toBe(false);
    expect(row.ratio).toBeCloseTo(30, 0);
  });

  it('fails_a_near_grey_token_whose_hue_is_far_from_error', () => {
    const row = hueRow(rowsFor(oklch(0.75, MIN_CHROMA / 2, 200)), 'severity-error');
    expect(row.pass).toBe(false);
    expect(row.ratio).toBeGreaterThanOrEqual(MIN_HUE_DELTA_DEG);
  });

  it('fails_a_theme_missing_the_token_instead_of_skipping_it', () => {
    const rows = accentSecondaryDistinctRows({ t: statuses() });
    expect(rows).toHaveLength(HUE_GAP_TOKENS.length);
    for (const row of rows) expect(row).toMatchObject({ themeId: 't', pass: false, ratio: null, note: 'token missing' });
  });

  it('fails_a_theme_missing_severity_error_and_still_checks_the_other_statuses', () => {
    const { 'severity-error': _error, ...rest } = statuses();
    const rows = accentSecondaryDistinctRows({ t: { 'accent-secondary': oklch(0.75, 0.12, 200), ...rest } });
    expect(hueRow(rows, 'severity-error')).toMatchObject({ pass: false, ratio: null, note: 'token missing' });
    expect(hueRow(rows, 'severity-success')).toMatchObject({ pass: true, unit: 'deg' });
    expect(rows.some((row) => row.informational)).toBe(false);
  });

  it('fails_a_theme_missing_any_other_compared_status', () => {
    for (const token of Object.keys(STATUS_HUES).filter((t) => t !== 'severity-error')) {
      const { [token]: _gone, ...rest } = statuses();
      const rows = accentSecondaryDistinctRows({ t: { 'accent-secondary': oklch(0.75, 0.12, 200), ...rest } });
      expect(hueRow(rows, token), token).toMatchObject({ pass: false, ratio: null, note: 'token missing' });
    }
  });

  it('reports_cvd_separation_for_information_and_never_fails_even_at_zero', () => {
    const same = oklch(0.7, 0.15, 20);
    const rows = rowsFor(same, { 'severity-error': same });
    const cvd = rows.filter((row) => row.unit === 'dE');
    expect(cvd).toHaveLength(2);
    for (const row of cvd) expect(row).toMatchObject({ informational: true, pass: true });
    expect(cvd.map((row) => row.ratio)).toEqual([0, 0]);
  });
});

describe('custom theme fallback to the base preset', () => {
  const bases = JSON.parse(readFileSync(new URL('../src/shared/theme.schema.json', import.meta.url), 'utf8')).properties.base.enum;

  it('has_a_value_in_every_preset_a_custom_theme_can_be_based_on', () => {
    for (const base of bases) expect(themes[base]?.['accent-secondary'], base).toBeDefined();
  });

  it('resolves_every_compared_status_token_in_every_base_preset', () => {
    const rows = accentSecondaryDistinctRows(Object.fromEntries(bases.map((base) => [base, themes[base]])));
    expect(rows.filter((row) => row.note === 'token missing').map((row) => `${row.themeId}: ${row.bg}`)).toEqual([]);
  });
});
