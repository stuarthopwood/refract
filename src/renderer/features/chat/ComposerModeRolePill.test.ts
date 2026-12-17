// The menu primitives are replaced by plain elements so an open menu renders in a static, jsdom-free render. The real stores carry the seeded state, written to their initial snapshots because a server render reads nothing else.
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Store modules touch `window`/`document` at import time, so the stubs must exist before the imports run.
vi.hoisted(() => {
  const noop = (): undefined => undefined
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }), refract: {}, setTimeout: () => 0, clearTimeout: noop })
  vi.stubGlobal('document', { addEventListener: noop, removeEventListener: noop, hidden: false, visibilityState: 'visible', activeElement: null, body: {}, querySelector: () => null, getElementById: () => null, createElement: () => ({ style: {}, setAttribute: noop }), documentElement: { dataset: {}, style: { setProperty: noop, removeProperty: noop }, classList: { toggle: noop, add: noop, remove: noop } } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop })
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  vi.stubGlobal('requestAnimationFrame', () => 0)
})
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn(), success: vi.fn() }) }))
vi.mock('@/components/ui/dropdown-menu', () => {
  const el = (tag: string, extra: Record<string, unknown> = {}) => (props: { children?: ReactNode; id?: string }) => createElement(tag, { id: props.id, ...extra }, props.children)
  return {
    DropdownMenu: el('div'),
    DropdownMenuContent: el('div', { role: 'menu' }),
    DropdownMenuTrigger: (props: { children?: ReactNode }) => props.children,
    DropdownMenuLabel: el('div', { 'data-slot': 'label' }),
    DropdownMenuSeparator: el('hr'),
    DropdownMenuItem: el('div', { role: 'menuitem' }),
    DropdownMenuRadioGroup: (props: { children?: ReactNode; value: string }) => createElement('div', { role: 'radiogroup', 'data-value': props.value }, props.children),
    DropdownMenuRadioItem: (props: { children?: ReactNode; value: string }) => createElement('div', { role: 'menuitemradio', 'data-value': props.value }, props.children)
  }
})

import { TooltipProvider } from '@/components/ui/tooltip'
import { useSessionsStore, useSettingsStore } from '@/state'
import { useRoleCycleStore } from './roleCycleStore'
import { ComposerModeRolePill } from './ComposerModeRolePill'

const SESSION = {
  id: 's1',
  status: 'idle',
  workingMode: 'plan',
  launchedMode: 'ask',
  pendingMode: null,
  currentRole: 'slow',
  pinned: false,
  lastModel: { provider: 'p', id: 'opus', name: 'Claude Opus 5.5' },
  lastThinkingLevel: 'medium'
}

function render(session: Record<string, unknown> = {}, directorStrict = false): string {
  const sessions = { sessions: [{ ...SESSION, ...session }] }
  useSessionsStore.setState(sessions as never)
  Object.assign(useSessionsStore.getInitialState(), sessions)
  const settings = { settings: { ...useSettingsStore.getInitialState().settings, approvalMode: 'ask', directorStrict } }
  Object.assign(useSettingsStore.getInitialState(), settings)
  const roles = { rolesBySession: { s1: [{ role: 'default', model: null }, { role: 'slow', model: 'p/opus' }] } }
  Object.assign(useRoleCycleStore.getInitialState(), roles)
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ComposerModeRolePill, { sessionId: 's1' })))
}

const triggerOf = (html: string): string => html.slice(0, html.indexOf('</button>'))
const menuOf = (html: string): string => html.slice(html.indexOf('</button>'))

beforeEach(() => {
  Object.assign(useSessionsStore.getInitialState(), { sessions: [] })
})

describe('the merged Mode · Role · Reasoning trigger', () => {
  it('is one button naming mode, role and reasoning, and is the focus target when a sibling pill hides', () => {
    const html = render()
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(triggerOf(html)).toContain('data-composer-mode-trigger=""')
    expect(triggerOf(html)).toContain('aria-label="Plan · Slow · Medium, mode, role and reasoning"')
  })

  it('carries the accent marker on its icon and label, and nowhere in the menu', () => {
    const html = render()
    expect(triggerOf(html)).toContain('text-accent-secondary')
    expect(menuOf(html)).not.toContain('text-accent-secondary')
  })

  it('spells Strict out beside Director so colour is never the only cue', () => {
    const html = render({ workingMode: 'director' }, true)
    expect(triggerOf(html)).toContain('Director · Strict · Slow · Medium')
  })

  it('drops the role and reasoning parts a Session has none of', () => {
    const html = render({ currentRole: null, pinned: false, lastModel: null, lastThinkingLevel: null })
    expect(triggerOf(html)).toContain('aria-label="Plan, mode, role and reasoning"')
  })

  it('shows the pinned model in place of a role, and says so with the pin glyph', () => {
    const html = render({ pinned: true })
    expect(triggerOf(html)).toContain('Plan · Opus 5.5 · Medium')
    expect(triggerOf(html)).toContain('data-pinned-glyph')
  })

  it('names a pinned model in the accessible name, since the pin glyph is hidden from assistive tech', () => {
    expect(triggerOf(render({ pinned: true }))).toContain('aria-label="Plan · Opus 5.5 · Medium, mode, role and reasoning. Pinned model"')
    expect(triggerOf(render({ pinned: false }))).not.toContain('Pinned model')
  })

  it('can shrink and truncate in a narrow row instead of holding a fixed width', () => {
    const classes = (/<button[^>]*class="([^"]*)"/.exec(triggerOf(render())) ?? [])[1]?.split(' ') ?? []
    expect(classes).toEqual(expect.arrayContaining(['min-w-0', 'max-w-full', 'shrink']))
    expect(classes).not.toContain('shrink-0')
    expect(classes).not.toContain('max-w-64')
    expect(classes).not.toContain('max-w-80')
  })

  it('shows the clock glyph and says so while a change waits for the next turn', () => {
    const html = render({ pendingSelection: { thinkingLevel: 'high' } })
    expect(triggerOf(html)).toContain('Plan · Slow · High')
    expect(triggerOf(html)).toContain('A change applies next turn')
    expect(triggerOf(html)).toContain('data-pending-glyph')
  })
})

describe('the merged menu', () => {
  it.each(['director', 'away'])('has Mode, Role and Reasoning only in %s mode', (workingMode) => {
    const menu = menuOf(render({ workingMode }))
    expect(menu).toContain('>Mode<')
    expect(menu).toContain('>Role and model<')
    expect(menu).toContain('>Reasoning<')
    expect(menu).not.toContain('>Approval (all sessions)<')
    expect(menu).not.toContain('>Goal / Prewalk<')
  })

  it.each(['interactive', 'plan', 'grill'])('adds Approval and Goal / Prewalk in %s mode', (workingMode) => {
    const menu = menuOf(render({ workingMode }))
    for (const label of ['>Mode<', '>Role and model<', '>Reasoning<', '>Approval (all sessions)<', '>Goal / Prewalk<']) expect(menu).toContain(label)
    expect(menu.indexOf('>Reasoning<')).toBeLessThan(menu.indexOf('>Approval (all sessions)<'))
    expect(menu.indexOf('>Approval (all sessions)<')).toBeLessThan(menu.indexOf('>Goal / Prewalk<'))
  })

  it('offers all five modes, with the current one selected', () => {
    const menu = menuOf(render({ workingMode: 'grill' }))
    for (const mode of ['interactive', 'plan', 'grill', 'away', 'director']) expect(menu).toContain(`role="menuitemradio" data-value="${mode}"`)
    expect(menu).toContain('role="radiogroup" data-value="grill"')
  })

  it('leaves Director out of a Manager\'s modes', () => {
    const menu = menuOf(render({ manager: true }))
    expect(menu).not.toContain('data-value="director"')
    expect(menu).toContain('data-value="away"')
  })

  it('lists every Reasoning level and marks the one in force', () => {
    const menu = menuOf(render())
    for (const level of ['inherit', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) expect(menu).toContain(`role="menuitemradio" data-value="${level}"`)
    expect(menu).toContain('role="radiogroup" data-value="medium"')
  })

  it('says a queued Reasoning level applies next turn', () => {
    expect(menuOf(render({ pendingSelection: { thinkingLevel: 'high' } }))).toContain('Applies next turn')
  })

  it('puts Reasoning above the tall model list so the levels are not buried', () => {
    const menu = menuOf(render())
    expect(menu.indexOf('>Reasoning<')).toBeLessThan(menu.indexOf('>Role and model<'))
  })
})

describe('the Role section the /role command focuses', () => {
  it('holds a focusable, named role row with one option per role, and the model filter', () => {
    const menu = menuOf(render())
    expect(menu).toContain('role="listbox" tabindex="0" aria-label="Roles"')
    expect(menu).toContain('aria-label="Filter models"')
    const roleRow = menu.slice(menu.indexOf('aria-label="Roles"'), menu.indexOf('aria-label="Filter models"'))
    expect(roleRow.match(/role="option"/g)).toHaveLength(2)
    expect(roleRow).toContain('>Slow<')
  })

  it('has a keyboard entry above the body, since arrow keys rove past it', () => {
    expect(menuOf(render())).toContain('Choose role or model…')
  })
})

describe('the polite status region', () => {
  const statusOf = (html: string): string => /<span role="status" class="sr-only">([^<]*)<\/span>/.exec(html)?.[1] ?? 'missing'

  it('is empty while nothing waits, then names the mode change that waits for the end of the turn', () => {
    expect(statusOf(render())).toBe('')
    expect(statusOf(render({ workingModePending: 'grill' }))).toMatch(/^Grill.* after this turn$/)
  })
})
