// The repo has no jsdom and Radix menu items need a menu context, so the menu item is a recorder and the two hooks are
// fixed: what is under test is what the row does when it is selected and what it draws around the menu item.
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  version: undefined as string | undefined,
  copy: vi.fn(),
  announcement: vi.fn(),
  live: { copied: false, polite: '', assertive: '' },
  menuItem: { onSelect: undefined as undefined | ((event: { preventDefault(): void }) => void) }
}))

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenuItem: ({ onSelect, children }: { onSelect: typeof mocks.menuItem.onSelect; children?: ReactNode }) => {
    mocks.menuItem.onSelect = onSelect
    return createElement('div', { 'data-testid': 'menu-item' }, children)
  },
  DropdownMenuPortal: ({ children }: { children?: ReactNode }) => createElement('div', { 'data-testid': 'menu-portal' }, children)
}))
vi.mock('@/lib/use-copy-to-clipboard', () => ({
  useCopyToClipboard: (announcement: string) => {
    mocks.announcement(announcement)
    return { ...mocks.live, copy: mocks.copy }
  }
}))
vi.mock('./appVersion', () => ({ useAppVersion: () => mocks.version }))

import { ProfileVersionItem } from './ProfileVersionItem'

const render = () => renderToStaticMarkup(createElement(ProfileVersionItem))

/** Selects the rendered menu item the way Radix does and returns the event it was handed. */
function select() {
  const event = { preventDefault: vi.fn() }
  mocks.menuItem.onSelect?.(event)
  return event
}

beforeEach(() => {
  mocks.version = '0.39.0'
  mocks.live = { copied: false, polite: '', assertive: '' }
  mocks.menuItem.onSelect = undefined
  mocks.copy.mockReset()
  mocks.announcement.mockReset()
})

describe('ProfileVersionItem', () => {
  it('renders_nothing_without_a_version', () => {
    mocks.version = undefined
    expect(render()).toBe('')
    expect(mocks.menuItem.onSelect).toBeUndefined()
  })

  it('shows_the_version_inside_the_menu_item', () => {
    const html = render()
    expect(html).toContain('data-testid="menu-item"')
    expect(html).toContain('Version 0.39.0')
  })

  it('copies_exactly_the_version_string_when_selected', () => {
    render()
    select()
    expect(mocks.copy).toHaveBeenCalledOnce()
    const source = mocks.copy.mock.calls[0]?.[0] as { getText: () => string; onCopy?: unknown }
    expect(source.getText()).toBe('0.39.0')
    expect(source.onCopy).toBeUndefined()
  })

  it('keeps_the_menu_open_when_selected_so_the_confirmation_is_seen', () => {
    render()
    expect(select().preventDefault).toHaveBeenCalledOnce()
  })

  it('announces_version_copied_on_success', () => {
    render()
    expect(mocks.announcement).toHaveBeenCalledWith('Version copied')
  })

  it('reflects_the_copied_state_and_both_announcements_in_the_row', () => {
    mocks.live = { copied: true, polite: 'Version copied', assertive: 'Could not copy' }
    const html = render()
    expect(html).toContain('data-testid="version-copied-icon"')
    expect(html).toMatch(/aria-live="polite"[^>]*>Version copied</)
    expect(html).toMatch(/aria-live="assertive"[^>]*>Could not copy</)
  })

  it('portals_the_live_regions_out_of_the_menus_children', () => {
    const html = render()
    const versionText = html.indexOf('Version 0.39.0')
    const portal = html.indexOf('data-testid="menu-portal"')
    const polite = html.indexOf('aria-live="polite"')
    const assertive = html.indexOf('aria-live="assertive"')
    expect(versionText).toBeGreaterThanOrEqual(0)
    expect(portal).toBeGreaterThanOrEqual(0)
    expect(polite).toBeGreaterThanOrEqual(0)
    expect(assertive).toBeGreaterThanOrEqual(0)
    expect(portal).toBeGreaterThan(versionText)
    expect(polite).toBeGreaterThan(portal)
    expect(assertive).toBeGreaterThan(polite)
    expect(html).not.toContain('role="none"')
  })
})
