import { describe, expect, it } from 'vitest';
import { DARK_HC_PAIRS } from './dark-hc-contrast-pairs.mjs';
import { PAIRS } from './theme-contrast-pairs.mjs';
import { HIGH_CONTRAST_THEMES, STANDARD_THEMES } from './theme-groups.mjs';
import { themes } from './theme-tokens.mjs';

// Written out independently of dark-hc-contrast-pairs.mjs: dropping or loosening a foreground x surface row must fail here.
const HC_TABLE = [
  [7, 'foreground', ['background', 'card', 'popover', 'muted', 'sidebar', 'sidebar-right', 'composer-background', 'sidebar-border']],
  [7, 'muted-foreground', ['background', 'card', 'popover', 'muted', 'sidebar', 'sidebar-right', 'composer-background', 'sidebar-accent', 'sidebar-border']],
  [7, 'chat-foreground', ['background', 'card']],
  [7, 'card-foreground', ['card']],
  [7, 'popover-foreground', ['popover']],
  [7, 'sidebar-foreground', ['sidebar', 'sidebar-accent']],
  ...['accent-text', 'severity-success', 'severity-warning', 'severity-error', 'severity-info'].map((fg) => [7, fg, ['background', 'card', 'popover']]),
  ...['border', 'divider', 'border-strong'].map((fg) => [4.5, fg, ['background', 'card', 'popover', 'muted', 'sidebar', 'sidebar-right', 'titlebar', 'composer-background']]),
  [4.5, 'input', ['background', 'card', 'popover', 'muted']],
  [4.5, 'ring', ['background', 'card', 'popover', 'muted', 'sidebar', 'sidebar-accent', 'accent', 'composer-background']],
  [4.5, 'sidebar-ring', ['sidebar', 'sidebar-accent']],
  [4.5, 'composer-ring', ['background', 'composer-background']],
  [4.5, 'composer-border', ['background', 'composer-background']],
  [4.5, 'composer-control-border', ['background', 'composer-background']],
  [4.5, 'composer-focus', ['background', 'composer-background']],
  [4.5, 'field-border', ['background', 'card', 'popover']],
  [4.5, 'ghost-edge', ['background', 'card', 'popover']],
  [4.5, 'pane-focused-edge', ['background']],
];

const onRightPane = (fg) => PAIRS.filter((pair) => pair.fg === fg && pair.bg === 'sidebar-right');

describe('theme contrast pairs', () => {
  it('pairs_include_checklist_tokens', () => {
    expect(onRightPane('severity-success').map((p) => p.min)).toEqual([4.5]);
    expect(onRightPane('state-working').map((p) => p.min)).toEqual([4.5]);
    expect(onRightPane('severity-warning').map((p) => p.min)).toEqual([4.5]);
    expect(onRightPane('ring').map((p) => p.min)).toEqual([3]);
  });

  it('pairs_include_menu_ring_checked_mark_and_no_stale_accent_foreground', () => {
    const find = (fg, bg) => PAIRS.find((p) => p.fg === fg && p.bg === bg);
    expect(find('ring', 'menu-surface')).toMatchObject({ min: 3 });
    expect(find('ring', 'menu-hover')).toMatchObject({ min: 3, on: 'menu-surface' });
    expect(find('accent-text', 'menu-hover')).toMatchObject({ min: 3, on: 'menu-surface' });
    expect(find('accent-foreground', 'menu-hover')).toBeUndefined();
  });

  it('pairs_gate_the_history_popover_row_text_and_delete_icon_on_the_menu_hover_wash_at_4_5', () => {
    const find = (fg, bg) => PAIRS.find((p) => p.fg === fg && p.bg === bg);
    for (const fg of ['foreground', 'muted-foreground', 'destructive']) expect(find(fg, 'menu-hover')).toMatchObject({ min: 4.5, on: 'menu-surface' });
    expect(find('destructive', 'row-hover-bg')).toBeUndefined();
  });

  it('dark_high_contrast_pairs_hold_text_to_7_and_edges_to_4_5_for_that_theme_only', () => {
    const hc = PAIRS.filter((p) => p.onlyThemes && p.onlyThemes.length === 1 && p.onlyThemes[0] === 'dark-high-contrast');
    const min = (fg, bg) => hc.find((p) => p.fg === fg && p.bg === bg)?.min;
    expect(min('foreground', 'muted')).toBe(7);
    expect(min('muted-foreground', 'sidebar-border')).toBe(7);
    expect(min('severity-error', 'card')).toBe(7);
    expect(min('border', 'muted')).toBe(4.5);
    expect(min('divider', 'background')).toBe(4.5);
    expect(min('input', 'background')).toBe(4.5);
    expect(min('ring', 'muted')).toBe(4.5);
  });

  it('pairs_hold_the_composer_banner_detail_text_to_4_5_on_each_tint_over_the_pane', () => {
    for (const severity of ['warning', 'error', 'info']) {
      const pair = PAIRS.find((p) => p.fg === 'muted-foreground' && p.bg === `severity-${severity}-bg`);
      expect(pair, severity).toMatchObject({ min: 4.5, on: 'background' });
    }
  });

  it('pairs_hold_the_error_tone_icon_and_the_paused_hover_fill', () => {
    expect(PAIRS.find((p) => p.fg === 'destructive' && p.bg === 'severity-error-bg')).toMatchObject({ min: 3, on: 'background' });
    // The paused Cancel pause button hovers to `bg-background`, since `--accent` equals `--muted`, the paused frame.
    expect(PAIRS.find((p) => p.fg === 'foreground' && p.bg === 'background')).toMatchObject({ min: 4.5 });
    expect(PAIRS.find((p) => p.fg === 'muted-foreground' && p.bg === 'background')).toMatchObject({ min: 4.5 });
  });
});

describe('dark high contrast pair table', () => {
  const key = ({ fg, bg, min }) => `${fg}|${bg}|${min}`;
  const expected = HC_TABLE.flatMap(([min, fg, surfaces]) => surfaces.map((bg) => key({ fg, bg, min }))).sort();

  it('holds_exactly_the_expected_fg_by_surface_rows_at_the_right_minimum', () => {
    expect(expected).toHaveLength(91);
    expect(DARK_HC_PAIRS.map(key).sort()).toEqual(expected);
  });

  it('feeds_every_row_into_PAIRS_scoped_to_dark_high_contrast_only', () => {
    for (const row of DARK_HC_PAIRS) {
      const merged = PAIRS.find((pair) => key(pair) === key(row) && pair.onlyThemes?.join() === 'dark-high-contrast');
      expect(merged, key(row)).toBeDefined();
    }
  });
});

describe('accent-secondary pair rows', () => {
  const rows = PAIRS.filter((pair) => pair.fg === 'accent-secondary');
  const minFor = (bg, theme) => rows.filter((pair) => pair.bg === bg && pair.onlyThemes.includes(theme)).map((pair) => pair.min).sort();

  it('requires_4_5_text_and_3_non_text_in_every_standard_preset_on_background_and_card', () => {
    for (const bg of ['background', 'card']) {
      for (const theme of STANDARD_THEMES) expect(minFor(bg, theme), `${theme} on ${bg}`).toEqual([3, 4.5]);
    }
  });

  it('applies_the_stricter_7_text_and_4_5_non_text_limits_in_every_high_contrast_preset', () => {
    for (const bg of ['background', 'card']) {
      for (const theme of HIGH_CONTRAST_THEMES) expect(minFor(bg, theme), `${theme} on ${bg}`).toEqual([4.5, 7]);
    }
  });

  it('gates_the_label_text_on_every_surface_a_consumer_paints_it_on', () => {
    const surfaces = ['background', 'card', 'sidebar', 'session-row-hover-bg', 'session-row-selected-bg', 'sidebar-right', 'chat-card-bg', 'approval-card-bg', 'popover', 'composer-control-hover-bg'];
    const textBgs = new Set(rows.filter((row) => row.min === 4.5 || row.min === 7).map((row) => row.bg));
    expect([...textBgs].sort()).toEqual([...surfaces, 'composer-background', 'state-working-tint', 'surface-1'].sort());
    for (const bg of surfaces) {
      for (const theme of STANDARD_THEMES) expect(minFor(bg, theme), `${theme} on ${bg}`).toContain(4.5);
      for (const theme of HIGH_CONTRAST_THEMES) expect(minFor(bg, theme), `${theme} on ${bg}`).toContain(7);
    }
  });

  it('composites_the_translucent_chat_card_fills_over_the_page', () => {
    for (const pair of rows.filter((row) => row.bg === 'chat-card-bg' || row.bg === 'approval-card-bg')) expect(pair.on).toBe('background');
  });

  it('measures_the_composer_fill_only_where_it_is_opaque_so_the_high_contrast_presets_alone', () => {
    const composer = rows.filter((row) => row.bg === 'composer-background');
    expect(composer.map((row) => row.min)).toEqual([7]);
    expect(composer[0].onlyThemes).toEqual(HIGH_CONTRAST_THEMES);
  });

  it('scopes_the_standard_and_high_contrast_groups_so_together_they_cover_every_theme_exactly_once', () => {
    const grouped = [...STANDARD_THEMES, ...HIGH_CONTRAST_THEMES];
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual(Object.keys(themes).sort());
  });
});
