// The repo has no jsdom: the picker is rendered to a string with a stubbed theme store. Keyboard moves are covered by
// themeNavTarget; a server render has no layout, so stacking, clipping and scroll position are live-checked (T1098).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BUILTINS } from '@/lib/themeGroups'

const mocks = vi.hoisted(() => ({
  state: { customId: null as string | null, customThemes: [] as { id: string; name: string; base: string; tokens: Record<string, string> }[], rejected: [], refreshCustomThemes: () => Promise.resolve() },
  active: 'dark'
}))

vi.mock('@/state', () => ({
  useThemeStore: (select: (state: object) => unknown) => select(mocks.state),
  useActiveThemeId: () => mocks.active
}))
vi.mock('./useThemeFileActions', () => ({
  useThemeFileActions: () => ({
    importTheme: vi.fn(),
    importing: false,
    importError: null,
    exportCustom: vi.fn(),
    exportBuiltin: vi.fn(),
    showInFolder: vi.fn(),
    pendingRemove: null,
    setPendingRemove: vi.fn(),
    confirmRemove: vi.fn(),
    removeError: null,
    busy: false,
    removed: { current: false }
  })
}))
vi.mock('@/lib/themeContrast', () => ({ checkThemeContrast: () => [], describeWarning: () => '' }))
import { THEME_COLUMN_MAX_HEIGHT_CLASS, THEME_GRID_CLASS } from './ThemeColumn'
import { ThemePicker } from './ThemePicker'

const render = (): string => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ThemePicker, { labelledBy: 'appearance-theme', describedBy: 'appearance-theme-hint' })))

/** The markup of one radiogroup, from its opening tag to the next radiogroup or the end of the grid. */
function column(html: string, headingId: string): string {
  const start = html.indexOf(`aria-labelledby="${headingId}"`)
  expect(start, `radiogroup ${headingId}`).toBeGreaterThan(-1)
  const next = html.indexOf('role="radiogroup"', start)
  return html.slice(start, next === -1 ? undefined : next)
}

describe('ThemePicker columns (FR-350, FR-351, FR-354)', () => {
  beforeEach(() => {
    mocks.state.customThemes = []
    mocks.state.customId = null
    mocks.active = 'dark'
  })

  it('renders_a_labelled_radiogroup_for_light_and_dark_only_when_there_is_no_custom_theme', () => {
    const html = render()
    expect(html.match(/role="radiogroup"/g)).toHaveLength(2)
    expect(column(html, 'theme-group-light')).toContain('>Light</p>')
    expect(column(html, 'theme-group-dark')).toContain('>Dark</p>')
    expect(html).not.toContain('theme-group-custom')
  })

  it('adds_a_third_custom_column_when_a_custom_theme_exists', () => {
    mocks.state.customThemes = [{ id: 'mine', name: 'Mine', base: 'dark', tokens: {} }]
    const html = render()
    expect(html.match(/role="radiogroup"/g)).toHaveLength(3)
    expect(column(html, 'theme-group-custom')).toContain('Mine')
  })

  it('keeps_each_heading_outside_its_scroll_area_and_the_rows_inside_it', () => {
    const group = column(render(), 'theme-group-dark')
    const scrollArea = group.indexOf('data-slot="scroll-area"')
    expect(group.indexOf('id="theme-group-dark"')).toBeLessThan(scrollArea)
    expect(group.indexOf('role="radio"')).toBeGreaterThan(scrollArea)
  })

  it('lays_the_columns_out_in_an_auto_fit_grid_and_caps_each_columns_height_with_one_constant', () => {
    const html = render()
    expect(html.match(/<div role="group"[^>]*>/)?.[0]).toContain(THEME_GRID_CLASS)
    expect(THEME_GRID_CLASS).toContain('repeat(auto-fit,minmax(14rem,1fr))')
    const escaped = THEME_COLUMN_MAX_HEIGHT_CLASS.replaceAll('&', '&amp;').replaceAll('>', '&gt;')
    expect(html.split(escaped)).toHaveLength(3)
  })

  it('gives_the_scroll_viewport_no_tab_stop_so_the_picker_is_one_tab_stop', () => {
    expect(render()).not.toMatch(/data-slot="scroll-area-viewport"[^>]*tabindex/)
  })

  it('makes_exactly_one_row_the_tab_stop', () => {
    const html = render()
    expect(html.match(/role="radio"[^>]*tabindex="0"/g)).toHaveLength(1)
    expect(html.match(/role="radio"/g)).toHaveLength(BUILTINS.length)
  })

  it('places_the_import_and_folder_buttons_after_the_columns', () => {
    const html = render()
    const lastRow = html.lastIndexOf('role="radio"')
    expect(html.indexOf('Import theme')).toBeGreaterThan(lastRow)
    expect(html.indexOf('Show themes folder')).toBeGreaterThan(lastRow)
  })
})
