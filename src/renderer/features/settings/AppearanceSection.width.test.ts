// #2311 (FR-350): three 14rem theme columns and their gaps need ~704px, so the Appearance page must use the wide
// Settings page width; the default `max-w-2xl` (640px) wraps the Custom column under Light.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { AppearanceSection } from './AppearanceSection'

vi.mock('@/state', () => ({
  useSettingsStore: (select: (state: object) => unknown) =>
    select({
      settings: {},
      setReduceMotion: vi.fn(),
      setWatermarkEnabled: vi.fn(),
      setHolidayTouches: vi.fn(),
      setActivityText: vi.fn(),
      setAnimatedStatusText: vi.fn()
    })
}))
vi.mock('./ThemePicker', () => ({ ThemePicker: () => null }))
vi.mock('./ChatWidthPicker', () => ({ ChatWidthPicker: () => null }))
vi.mock('./TextSizeGroup', () => ({ TextSizeGroup: () => null }))
vi.mock('./ChatRowSpacingGroup', () => ({ ChatRowSpacingGroup: () => null }))
vi.mock('./StatusStylePicker', () => ({ StatusStylePicker: () => null }))
vi.mock('@/features/chat/BrandWatermark', () => ({ BrandWatermark: () => null }))

describe('Settings > Appearance page width (#2311, FR-350)', () => {
  it('uses_the_wide_page_width_so_three_theme_columns_fit_in_one_row', () => {
    const html = renderToStaticMarkup(createElement(AppearanceSection))
    expect(html).toContain('max-w-3xl')
    expect(html).not.toContain('max-w-2xl')
  })
})
