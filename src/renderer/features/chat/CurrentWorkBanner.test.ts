// The repo has no jsdom, so the banner renders to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Store modules touch `window` at import time, so the stub must land before the imports run.
vi.hoisted(() => {
  const noop = (): undefined => undefined
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) })
})

import { TooltipProvider } from '@/components/ui/tooltip'
import { EMPTY_READOUT, useReadoutStore, useSessionsStore, useSettingsStore } from '@/state'
import type { SessionReadout } from '../../../shared/model'
import { CurrentWorkBanner } from './CurrentWorkBanner'

vi.mock('@/hooks/useWindowVisible', () => ({ useWindowVisible: () => true }))

const SESSION = 's1'

// A server render reads only the stores' initial snapshots, and `setState` would run the settings store's DOM side effects.
function seed(readout: SessionReadout): void {
  const settings = useSettingsStore.getInitialState().settings
  Object.assign(useSessionsStore.getInitialState(), { sessions: [{ id: SESSION, status: 'working' }] })
  Object.assign(useReadoutStore.getInitialState(), { bySession: { [SESSION]: { readout, subagents: [] } } })
  Object.assign(useSettingsStore.getInitialState(), { settings: { ...settings, sessionReadout: { ...settings.sessionReadout, 'current-work': true } } })
}

const render = (): string => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(CurrentWorkBanner, { sessionId: SESSION })))

beforeEach(() => seed(EMPTY_READOUT))

describe('CurrentWorkBanner', () => {
  it('shows the latest intent, never a "Task n of m" line, while the agent has a todo list', () => {
    seed({
      ...EMPTY_READOUT,
      latestIntent: 'Reading config: to find the port',
      todoPhases: [{ name: 'Build', pendingCount: 2 }],
      todoTree: [{ name: 'Build', tasks: [{ content: 'Write the parser', status: 'in_progress' }, { content: 'Ship it', status: 'pending' }] }]
    })
    const html = render()
    expect(html).toContain('Reading config')
    expect(html).not.toMatch(/Task \d+ of \d+/)
    expect(html).not.toContain('Write the parser')
  })
})
