import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIN_CHROMA, MIN_HUE_DELTA_DEG, accentSecondaryDistinctRows, hueDeltaDegrees, linearToOklch } from './accent-secondary-contrast.mjs';
import { oklabToLinearSrgb } from './contrast-math.mjs';
import { themes } from './theme-tokens.mjs';

const oklch = (L, C, h) => ({ linear: oklabToLinearSrgb(L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)) });
const rowFor = (accent, error = oklch(0.7, 0.15, 20)) => accentSecondaryDistinctRows({ t: { 'accent-secondary': accent, 'severity-error': error } })[0];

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

describe('accentSecondaryDistinctRows', () => {
  it('passes_a_chromatic_token_far_enough_from_error_and_prints_the_gap_in_degrees', () => {
    const row = rowFor(oklch(0.75, 0.12, 200));
    expect(row).toMatchObject({ pass: true, unit: 'deg', min: MIN_HUE_DELTA_DEG });
    expect(row.ratio).toBeGreaterThanOrEqual(MIN_HUE_DELTA_DEG);
  });

  it('fails_a_hue_gap_under_the_limit_even_when_it_wraps_past_360', () => {
    const row = rowFor(oklch(0.75, 0.12, 350), oklch(0.7, 0.15, 20));
    expect(row.pass).toBe(false);
    expect(row.ratio).toBeCloseTo(30, 0);
  });

  it('fails_a_near_grey_token_whose_hue_is_far_from_error', () => {
    const row = rowFor(oklch(0.75, MIN_CHROMA / 2, 200));
    expect(row.pass).toBe(false);
    expect(row.ratio).toBeGreaterThanOrEqual(MIN_HUE_DELTA_DEG);
  });

  it('fails_a_theme_missing_the_token_instead_of_skipping_it', () => {
    const [row] = accentSecondaryDistinctRows({ t: { 'severity-error': oklch(0.7, 0.15, 20) } });
    expect(row).toMatchObject({ themeId: 't', pass: false, ratio: null, note: 'token missing' });
  });
});

describe('custom theme fallback to the base preset', () => {
  const bases = JSON.parse(readFileSync(new URL('../src/shared/theme.schema.json', import.meta.url), 'utf8')).properties.base.enum;

  it('has_a_value_in_every_preset_a_custom_theme_can_be_based_on', () => {
    for (const base of bases) expect(themes[base]?.['accent-secondary'], base).toBeDefined();
  });

  it('gives_every_base_preset_a_value_distinct_from_error', () => {
    const rows = accentSecondaryDistinctRows(Object.fromEntries(bases.map((base) => [base, themes[base]])));
    expect(rows.filter((row) => !row.pass).map((row) => `${row.themeId}: ${row.note}`)).toEqual([]);
  });
});
