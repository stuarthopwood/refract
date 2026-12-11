import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DefaultWorkingModeGroup } from './DefaultWorkingModeGroup'

const state = vi.hoisted(() => ({
  settings: {} as { defaultWorkingMode?: string },
  setDefaultWorkingMode: vi.fn()
}))
vi.mock('@/state', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) => select(state)
}))

const render = () => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(DefaultWorkingModeGroup)))

/** The group's own element tree (the store hook is a plain function), to reach the handler a click or arrow key calls. */
function onChange(): ((value: string) => void) | undefined {
  let found: ((value: string) => void) | undefined
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const element = node as ReactElement<{ onChange?: (value: string) => void; children?: unknown }>
    if (element.props?.onChange) found = element.props.onChange
    const children = element.props?.children
    for (const child of Array.isArray(children) ? children : [children]) walk(child)
  }
  walk(DefaultWorkingModeGroup())
  return found
}

const checked = (html: string, mode: string) =>
  new RegExp(`id="default-working-mode-${mode}"[^>]*aria-checked="true"|aria-checked="true"[^>]*id="default-working-mode-${mode}"`).test(html)

beforeEach(() => {
  state.settings = {}
  state.setDefaultWorkingMode.mockClear()
})

describe('Default mode for new Sessions (FR-936, AC114)', () => {
  it('offers Interactive, Plan, Grill and Director in that order and never Away', () => {
    const html = render()
    const ids = [...html.matchAll(/role="radio"[^>]*id="default-working-mode-([a-z]+)"|id="default-working-mode-([a-z]+)"[^>]*role="radio"/g)].map((match) => match[1] ?? match[2])
    expect(ids).toEqual(['interactive', 'plan', 'grill', 'director'])
    expect(html).toContain('Default mode for new Sessions')
    expect(html).not.toMatch(/Away/i)
  })

  it('Given the picker was never written, Then Director is the checked choice', () => {
    const html = render()
    expect(checked(html, 'director')).toBe(true)
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1)
  })

  it('Given a stored default, Then that choice is checked', () => {
    state.settings = { defaultWorkingMode: 'grill' }
    const html = render()
    expect(checked(html, 'grill')).toBe(true)
    expect(checked(html, 'director')).toBe(false)
  })

  it('When a choice is made, Then the setter gets exactly that mode', () => {
    onChange()?.('plan')
    expect(state.setDefaultWorkingMode).toHaveBeenCalledTimes(1)
    expect(state.setDefaultWorkingMode).toHaveBeenCalledWith('plan')
  })
})
