// The repo has no jsdom, so the pill renders to a string and the markup is asserted on.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
// `@/state` registers dev handles and listeners on `window` as it loads, so the stub must land before the imports run.
vi.hoisted(() => {
  const noop = (): void => undefined
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }) })
})

import { EMPTY_READOUT, useReadoutStore } from '@/state/readout-store'
import type { SessionReadout, SubagentSummary } from '../../../../shared/model'
import { subagentSummary } from '../../subagents/viewModel/testFixtures'
import type { SubagentCount } from './subagentDerive'
import { useReadoutCard } from './useReadoutCard'
import { SubagentsReadout } from './Readouts'
import { UsageLimitReadout, usageLimitResetText, usageLimitText } from './UsageLimitReadout'

// The real hook, wrapped so a test can read the `disabled` option the pill passes it.
vi.mock('./useReadoutCard', async (importOriginal) => {
  const actual = await importOriginal<{ useReadoutCard: typeof useReadoutCard }>()
  return { ...actual, useReadoutCard: vi.fn(actual.useReadoutCard) }
})

const SESSION = 's1'

// The pill counts the Session's registry list, so a test states its counts as one Stage of agents with those statuses.
function setCount(subagentCount: SubagentCount | null): void {
  const subagents = Object.entries(subagentCount ?? {}).flatMap(([status, count]) =>
    Array.from({ length: count }, (_, index) => subagentSummary({ id: `${status}-${index}`, nameOrTask: `${status}-${index}`, specIndex: index, status: status as SubagentSummary['status'] }))
  )
  const bySession = { [SESSION]: { readout: EMPTY_READOUT, subagents } }
  useReadoutStore.setState({ bySession })
  Object.assign(useReadoutStore.getInitialState(), { bySession })
}

const render = (): string => renderToStaticMarkup(createElement(SubagentsReadout, { sessionId: SESSION }))
const counts = (overrides: Partial<SubagentCount>): SubagentCount => ({ running: 0, finished: 0, exited: 0, failed: 0, cancelled: 0, ...overrides })
const cardDisabled = (): boolean | undefined => vi.mocked(useReadoutCard).mock.calls.at(-1)?.[0]?.disabled

beforeEach(() => {
  vi.mocked(useReadoutCard).mockClear()
  setCount(null)
})

describe('SubagentsReadout wording', () => {
  it('shows "N running" with no failure icon while an agent runs', () => {
    setCount(counts({ running: 2, finished: 1, failed: 1 }))
    const html = render()
    expect(html).toContain('aria-label="Open subagents panel (2 running)"')
    expect(html).toContain('2 running')
    expect(html).not.toContain('data-readout-warning')
  })

  it('shows "N failed" with the warning icon once the Stage settled with a failure', () => {
    setCount(counts({ failed: 2, finished: 3 }))
    const html = render()
    expect(html).toContain('aria-label="Open subagents panel (2 failed)"')
    expect(html).toContain('data-readout-warning')
  })

  it('shows "N exited" with the warning icon', () => {
    setCount(counts({ exited: 1 }))
    const html = render()
    expect(html).toContain('aria-label="Open subagents panel (1 exited)"')
    expect(html).toContain('data-readout-warning')
  })

  it('never says finished or shows a parked count', () => {
    setCount(counts({ running: 1, finished: 4 }))
    expect(render()).not.toMatch(/finished|parked/i)
    setCount(counts({ failed: 1, finished: 4 }))
    expect(render()).not.toMatch(/finished|parked/i)
  })

  it('renders no pill when only finished or cancelled agents remain, or there is no count', () => {
    for (const c of [null, counts({}), counts({ finished: 3 }), counts({ cancelled: 2 }), counts({ finished: 1, cancelled: 1 })]) {
      setCount(c)
      expect(render()).toBe('')
    }
  })
})

describe('SubagentsReadout announcement', () => {
  it('carries no live region, so a count change is never announced', () => {
    for (const c of [counts({ running: 1 }), counts({ failed: 1 })]) {
      setCount(c)
      expect(render()).not.toMatch(/aria-live|role="(?:status|alert)"/)
    }
  })

  it('hides the visible phrase from assistive tech and names the pill on the button, with the failure as text', () => {
    setCount(counts({ failed: 1 }))
    const html = render()
    expect(html).toMatch(/<button[^>]*aria-label="Open subagents panel \(1 failed\)"/)
    expect(html).toContain('<span aria-hidden="true">1 failed</span>')
  })
})

describe('SubagentsReadout hover card', () => {
  it('is enabled only while an agent runs', () => {
    setCount(counts({ running: 1 }))
    render()
    expect(cardDisabled()).toBe(false)
  })

  it('stays disabled for a failure-only pill, so hovering it opens nothing', () => {
    setCount(counts({ failed: 2 }))
    render()
    expect(cardDisabled()).toBe(true)
  })
})

describe('UsageLimitReadout', () => {
  const now = new Date(2026, 11, 3, 9, 0)
  const secs = (date: Date): number => date.getTime() / 1000
  const showLimit = (usageLimit: SessionReadout['usageLimit']): string => {
    const bySession = { [SESSION]: { readout: { ...EMPTY_READOUT, usageLimit }, subagents: [] } }
    useReadoutStore.setState({ bySession })
    Object.assign(useReadoutStore.getInitialState(), { bySession })
    return renderToStaticMarkup(createElement(UsageLimitReadout, { sessionId: SESSION }))
  }

  it('renders no chip but keeps an empty status region when the Session has no usage limit', () => {
    for (const none of [null, undefined]) {
      const html = showLimit(none)
      expect(html).not.toContain('data-slot="readout-chip"')
      expect(html).toMatch(/<span role="status" aria-live="polite" class="sr-only"><\/span>/)
    }
  })

  it('puts the stage and reset text in the accessibility tree rather than hiding it behind an aria-label', () => {
    const html = showLimit({ stage: 'wrap_up', resetsAtSec: secs(new Date(2026, 11, 3, 15, 0)) })
    expect(html).not.toContain('aria-hidden="true">Usage limit')
    expect(html).not.toContain('aria-label=')
    expect(html).toContain('<span>Usage limit: wrap-up, resets at ')
  })

  it('announces the stage only, so a percent change leaves the status text unchanged', () => {
    const at = secs(new Date(2026, 11, 3, 15, 0))
    const status = (html: string): string => /role="status"[^>]*>([^<]*)</.exec(html)?.[1] ?? ''
    const first = status(showLimit({ stage: 'low_priority', resetsAtSec: at, allowanceLeftPercent: 61 }))
    expect(status(showLimit({ stage: 'low_priority', resetsAtSec: at, allowanceLeftPercent: 60 }))).toBe(first)
    expect(first).toBe('Usage limit: low priority')
    expect(status(showLimit({ stage: 'wrap_up', resetsAtSec: at }))).toBe('Usage limit: wrap-up')
  })

  it('says how much allowance is left only when OMP reports it', () => {
    const at = secs(new Date(2026, 11, 3, 15, 0))
    expect(usageLimitText({ stage: 'low_priority', resetsAtSec: at, allowanceLeftPercent: 61.6 }, now)).toContain('Usage limit: low priority, 62% left, resets at ')
    expect(usageLimitText({ stage: 'low_priority', resetsAtSec: at }, now)).not.toContain('left')
  })

  it('adds the date to a reset that is not today, so a bare time is never read as today', () => {
    const today = usageLimitResetText(secs(new Date(2026, 11, 3, 15, 0)), now)
    const tomorrow = usageLimitResetText(secs(new Date(2026, 11, 4, 15, 0)), now)
    expect(tomorrow.length).toBeGreaterThan(today.length)
    expect(tomorrow.endsWith(today)).toBe(true)
  })
})
