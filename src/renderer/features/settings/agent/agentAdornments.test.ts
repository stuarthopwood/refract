// The repo has no jsdom, so the click handler is read off the rendered element rather than dispatched.
import { isValidElement } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useViewStore } from '@/state/view-store'
import { OMP_SETTINGS_CATALOGUE } from '../ompSettingsCatalogue'
import { AGENT_ADORNMENTS, AdvisorModelLink } from './agentAdornments'

describe('AdvisorModelLink', () => {
  beforeEach(() => {
    useViewStore.setState({ view: 'settings', settingsSection: 'agent' })
  })

  it('opens Settings > Models, where the Advisor role is chosen', () => {
    const link = AdvisorModelLink()
    expect(isValidElement<{ onClick: () => void }>(link)).toBe(true)
    link.props.onClick()
    expect(useViewStore.getState().settingsSection).toBe('models')
  })
})

describe('AGENT_ADORNMENTS', () => {
  it('has a control for every adornment the catalogue names, so a row never loses its link silently', () => {
    const named = OMP_SETTINGS_CATALOGUE.flatMap((info) => (info.adornmentId === undefined ? [] : [info.adornmentId]))
    expect(named).toContain('advisor-model')
    for (const id of named) expect(AGENT_ADORNMENTS[id], id).toBeDefined()
  })
})
