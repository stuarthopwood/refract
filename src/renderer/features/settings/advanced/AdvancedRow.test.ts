// The repo has no jsdom, so rows render to a string (see `GhStackNotice.test.ts`).
import { createElement, Fragment } from 'react'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TOKEN_GUARD_KEYS } from '../../../../shared/tokenGuard'
import type { TokenGuardKeyInfo } from '../../../../shared/tokenGuard'
import type { KeySave } from '@/state/token-guard-store'
import { markupText } from '../markupText'
import { AdvancedRow, focusCheckedOrFirstControl } from './AdvancedRow'

// The real `@/state` wires stores to `window` at import time, which this node-environment suite lacks;
// only the per-model table reads it, and no row here renders that.
vi.mock('@/state', () => ({ useModelRolesStore: vi.fn() }))

const TOGGLE: TokenGuardKeyInfo = { key: 'snapcompact.toolResults', label: 'Compress tool results', kind: 'toggle', live: true, group: 'Image compression', description: 'Shrinks tool output.' }
const COUNT: TokenGuardKeyInfo = { key: 'grep.contextBefore', label: 'Lines before a match', kind: 'count', live: true, unit: 'lines', group: 'Tool output', description: 'Context above a match.' }

function row(info: TokenGuardKeyInfo, value: boolean | number, save?: KeySave): ReactElement {
  return createElement(AdvancedRow, {
    key: info.key,
    info,
    value,
    defaultValue: value,
    seedPercent: 50,
    defaultWindow: null,
    catalogLoading: false,
    save,
    onChange: async () => true,
    onReset: async () => {}
  })
}

const render = (...rows: ReactElement[]): string => renderToStaticMarkup(createElement(Fragment, null, ...rows))

/** The opening tag of the element with this id, so one control's `disabled` is not read off another's. */
function openingTag(html: string, id: string): string {
  return html.match(new RegExp(`<[^>]*\\bid="${id}"[^>]*>`))?.[0] ?? ''
}

/** The text (icons stripped) inside each live region with this role, in document order. */
function liveTexts(html: string, role: 'status' | 'alert'): string[] {
  return [...html.matchAll(new RegExp(`<(\\w+)\\b[^>]*role="${role}"[^>]*>(.*?)</\\1>`, 'g'))].map((m) => markupText(m[2] ?? ''))
}

const isDisabled = (tag: string): boolean => /\bdisabled(=|\s|>)/.test(tag)

describe('AdvancedRow save state (#2002)', () => {
  it('disables only the row whose key is saving and leaves its sibling editable', () => {
    const html = render(row(TOGGLE, true, { state: 'saving', pendingValue: false }), row(COUNT, 3))
    expect(isDisabled(openingTag(html, 'advanced-snapcompact.toolResults'))).toBe(true)
    expect(isDisabled(openingTag(html, 'advanced-grep.contextBefore'))).toBe(false)
  })

  it('leaves the control editable when its key has no save entry', () => {
    expect(isDisabled(openingTag(render(row(TOGGLE, true)), 'advanced-snapcompact.toolResults'))).toBe(false)
  })

  it('shows the pending value while saving', () => {
    const html = render(row(TOGGLE, true, { state: 'saving', pendingValue: false }))
    expect(openingTag(html, 'advanced-snapcompact.toolResults')).toContain('aria-checked="false"')
  })

  it('keeps one status region whose text goes Saving… then Saved then empty', () => {
    const states: Array<KeySave | undefined> = [{ state: 'saving', pendingValue: false }, { state: 'saved' }, undefined]
    const texts = states.map((save) => liveTexts(render(row(TOGGLE, true, save)), 'status'))
    expect(texts).toEqual([['Saving…'], ['Saved'], ['']])
  })

  it('renders a failure as an alert beside the persistent status region and leaves the control editable', () => {
    const html = render(row(TOGGLE, true, { state: 'error', error: 'omp config set failed' }))
    expect(liveTexts(html, 'status')).toEqual([''])
    const alerts = liveTexts(html, 'alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toContain('Could not save: omp config set failed')
    expect(isDisabled(openingTag(html, 'advanced-snapcompact.toolResults'))).toBe(false)
  })

  it('locks a number field while it saves and not its sibling', () => {
    const html = render(row(COUNT, 3, { state: 'saving', pendingValue: 5 }), row(TOGGLE, true))
    expect(isDisabled(openingTag(html, 'advanced-grep.contextBefore'))).toBe(true)
    expect(isDisabled(openingTag(html, 'advanced-snapcompact.toolResults'))).toBe(false)
  })
})

// #1701 (FR-347): omp runs no idle compaction for an RPC Session, so no idle key may claim it does.
describe('AdvancedRow idle compaction keys (#1701)', () => {
  const IDLE_KEYS = ['compaction.idleEnabled', 'compaction.idleThresholdTokens', 'compaction.idleTimeoutSeconds']

  it.each(IDLE_KEYS)('says %s has no effect in a Session and never claims Refract paused omp', (key) => {
    const info = TOKEN_GUARD_KEYS.find((candidate) => candidate.key === key)
    if (info === undefined) throw new Error(`missing ${key}`)
    const text = markupText(render(row(info, info.kind === 'toggle' ? true : 1)))
    expect(text).toContain('No effect in a Refract Session')
    expect(text).not.toMatch(/paused|while the Session waits for you/i)
  })
})

function keyInfo(key: string): TokenGuardKeyInfo {
  const info = TOKEN_GUARD_KEYS.find((candidate) => candidate.key === key)
  if (info === undefined) throw new Error(`missing ${key}`)
  return info
}

// #2527 (FR-543): the strategy rows say what each choice does.
describe('AdvancedRow cache warming rows (#2527)', () => {
  it.each(['providers.cacheWarming', 'providers.cacheWarmingStrategy'])('names and explains every choice of %s', (key) => {
    const info = keyInfo(key)
    const first = info.options?.[0]?.value
    const text = markupText(render(createElement(AdvancedRow, { key, info, value: first, defaultValue: first, seedPercent: 50, defaultWindow: null, catalogLoading: false, onChange: async () => true, onReset: async () => {} })))
    for (const option of info.options ?? []) {
      const sentence = `${option.label} `
      expect(info.description, option.value).toContain(sentence)
      expect(text).toContain(sentence)
    }
  })

  it('shows the units of the two compaction thresholds', () => {
    const percent = markupText(render(row(keyInfo('providers.cacheWarmingCompactPercent'), 60)))
    const tokens = markupText(render(row(keyInfo('providers.cacheWarmingCompactTokens'), 150000)))
    expect(percent).toContain('%')
    expect(tokens).toContain('tokens')
  })
})

// #2523 (FR-545): the spend limits are USD amount rows, unset by default.
describe('AdvancedRow spend limit rows (#2523)', () => {
  const cap = keyInfo('session.maxCost')
  const usdRow = (value: number | undefined): string =>
    render(createElement(AdvancedRow, { key: cap.key, info: cap, value, defaultValue: undefined, seedPercent: 50, defaultWindow: null, catalogLoading: false, onChange: async () => true, onReset: async () => {} }))

  it('shows an unset limit as an empty field with its US dollars unit and the memory-extraction note', () => {
    const html = usdRow(undefined)
    expect(html).toContain('placeholder="No limit"')
    expect(markupText(html)).toContain('US dollars')
    expect(markupText(html)).toContain('Memory extraction is neither counted nor refused')
  })

  it('offers Reset only while a limit is set', () => {
    const resetTag = (html: string): string => html.match(/<button[^>]*data-reset[^>]*>/)?.[0] ?? ''
    expect(isDisabled(resetTag(usdRow(undefined)))).toBe(true)
    expect(isDisabled(resetTag(usdRow(5)))).toBe(false)
  })
})

// #2631: after Save or Reset, focus returns to the checked radio, not option 0. There is no jsdom, so a minimal
// selector matcher over a flat list stands in for the row's DOM; it implements document order across a comma list.
interface FakeControl {
  tag: string
  attrs: Record<string, string>
  disabled?: boolean
  focus: () => void
}

function matchesSimple(el: FakeControl, simple: string): boolean {
  const tag = /^[a-z]+/.exec(simple)?.[0]
  if (tag !== undefined && tag !== el.tag) return false
  for (const [, name, value] of simple.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
    if (name === undefined || el.attrs[name] === undefined || (value !== undefined && el.attrs[name] !== value)) return false
  }
  return !simple.includes(':disabled') || el.disabled === true
}

function matchesPart(el: FakeControl, part: string): boolean {
  const negated = [...part.matchAll(/:not\(([^)]*)\)/g)].map((m) => m[1] ?? '')
  return matchesSimple(el, part.replace(/:not\([^)]*\)/g, '')) && !negated.some((n) => matchesSimple(el, n))
}

function fakeRow(controls: FakeControl[]): ParentNode {
  return { querySelector: (selector: string) => controls.find((el) => selector.split(',').some((part) => matchesPart(el, part.trim()))) ?? null } as unknown as ParentNode
}

function radio(checked: boolean, focus: () => void): FakeControl {
  return { tag: 'button', attrs: { role: 'radio', 'aria-checked': String(checked) }, focus }
}

describe('focusCheckedOrFirstControl (#2631)', () => {
  const resetButton = (focus: () => void): FakeControl => ({ tag: 'button', attrs: { 'data-reset': '' }, focus })

  it('focuses the checked radio when it is not the first option', () => {
    const focused: number[] = []
    const radios = [0, 1, 2].map((i) => radio(i === 1, () => focused.push(i)))
    focusCheckedOrFirstControl(fakeRow([...radios, resetButton(() => focused.push(-1))]))
    expect(focused).toEqual([1])
  })

  it('falls back to the first option when no radio is checked, never the Reset button', () => {
    const focused: number[] = []
    const radios = [0, 1].map((i) => radio(false, () => focused.push(i)))
    focusCheckedOrFirstControl(fakeRow([...radios, resetButton(() => focused.push(-1))]))
    expect(focused).toEqual([0])
  })

  it('skips a disabled checked radio and focuses the first enabled control', () => {
    const focused: number[] = []
    const radios = [0, 1].map((i) => radio(i === 1, () => focused.push(i)))
    const checked = radios[1]
    if (checked !== undefined) checked.disabled = true
    focusCheckedOrFirstControl(fakeRow(radios))
    expect(focused).toEqual([0])
  })

  it('focuses a switch row control', () => {
    const focus = vi.fn()
    focusCheckedOrFirstControl(fakeRow([{ tag: 'button', attrs: { role: 'switch' }, focus }, resetButton(vi.fn())]))
    expect(focus).toHaveBeenCalledOnce()
  })

  it('does nothing without a row', () => {
    expect(() => focusCheckedOrFirstControl(null)).not.toThrow()
  })
})
