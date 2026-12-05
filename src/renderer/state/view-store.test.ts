// The Settings section ids are a closed list (#2049, FR-314): the nav, the palette and `openSettings` all read it.
import { beforeEach, describe, expect, it } from 'vitest'
import { SETTINGS_SECTIONS } from '@/features/settings/SettingsNav'
import { SETTINGS_SECTION_IDS, useViewStore } from './view-store'

describe('settings sections', () => {
  beforeEach(() => {
    useViewStore.setState({ view: 'chat', settingsSection: null })
  })

  it('lists the Commands, skills and hooks section', () => {
    expect(SETTINGS_SECTION_IDS).toContain('preinstalled')
  })

  it('gives every section id a nav entry, with the preinstalled one labelled Commands, skills and hooks', () => {
    expect(SETTINGS_SECTIONS.map((section) => section.id)).toEqual([...SETTINGS_SECTION_IDS])
    expect(SETTINGS_SECTIONS.find((section) => section.id === 'preinstalled')?.label).toBe('Commands, skills and hooks')
  })

  it('lists the Voice section straight after Notifications', () => {
    const ids = SETTINGS_SECTIONS.map((section) => section.id)
    expect(ids.indexOf('voice')).toBe(ids.indexOf('notifications') + 1)
    expect(SETTINGS_SECTIONS.find((section) => section.id === 'voice')?.label).toBe('Voice')
  })

  it('opens the preinstalled section when asked and falls back to Appearance for an unknown id', () => {
    useViewStore.getState().openSettings('preinstalled')
    expect(useViewStore.getState().settingsSection).toBe('preinstalled')
    useViewStore.getState().openSettings('nope' as never)
    expect(useViewStore.getState().settingsSection).toBe('appearance')
  })
})
