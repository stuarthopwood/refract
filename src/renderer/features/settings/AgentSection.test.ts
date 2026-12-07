// No jsdom: the section renders to a string with the store hook stubbed, because zustand's server
// snapshot ignores `setState` (the PersonalAgentSection.test.ts pattern).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OmpSettingInfo, OmpSettingRow } from '../../../shared/ompSettings'
import { markupText } from './markupText'
import { AgentSection } from './AgentSection'

const mocks = vi.hoisted(() => ({
  state: {} as Record<string, unknown>
}))

vi.mock('@/state/omp-settings-store', () => ({ useOmpSettingsStore: () => mocks.state }))
vi.mock('@/lib/defaultRepository', () => ({ useDefaultRepositoryId: () => 'repo-1' }))

const EAGER: OmpSettingInfo = { key: 'task.eager', label: 'Eager tasks', group: 'Tasks', kind: 'toggle', description: 'Delegates early.' }
const ROW: OmpSettingRow = { value: true, default: false, guarded: false }

function render(catalogue: readonly OmpSettingInfo[] = [EAGER]): string {
  return markupText(renderToStaticMarkup(createElement(AgentSection, { catalogue })))
}

beforeEach(() => {
  mocks.state = { rows: {}, projectOverrides: {}, warnings: [], loaded: false, error: null, saves: {}, load: vi.fn(), set: vi.fn(), reset: vi.fn() }
})

describe('AgentSection', () => {
  it('says it is loading until the first snapshot arrives', () => {
    const text = render()
    expect(text).toContain('Loading agent features')
    expect(text).not.toContain('No agent features')
  })

  it('shows the error instead of the loading line when the read failed', () => {
    mocks.state.error = 'omp missing'
    const text = render()
    expect(text).toContain('omp missing')
    expect(text).not.toContain('Loading agent features')
  })

  it('says there is nothing to show when the installed agent lists none of the catalogue', () => {
    mocks.state.loaded = true
    const text = render()
    expect(text).toContain('No agent features to show')
    expect(text).not.toContain('Loading agent features')
  })

  it('shows the grouped rows, and no empty line, once the agent lists a key', () => {
    Object.assign(mocks.state, { loaded: true, rows: { [EAGER.key]: ROW } })
    const text = render()
    expect(text).toContain('Eager tasks')
    expect(text).not.toContain('No agent features')
  })
})
