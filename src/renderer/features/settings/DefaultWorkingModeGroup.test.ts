// No jsdom: the group is rendered to a string for the markup and called directly for the segmented control's handler.
import { createElement, isValidElement } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ToggleGroup } from '@/components/ui/toggle-group'
import { DefaultWorkingModeGroup } from './DefaultWorkingModeGroup'

const state = vi.hoisted(() => ({
  settings: {} as { defaultWorkingMode?: string },
  setDefaultWorkingMode: vi.fn()
}))
vi.mock('@/state', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) => select(state)
}))

type GroupElement = ReactElement<{ onValueChange: (value: string) => void }>

function findGroup(node: ReactNode): GroupElement | undefined {
  if (!isValidElement(node)) return undefined
  if (node.type === ToggleGroup) return node as GroupElement
  const { props } = node
  if (typeof props !== 'object' || props === null || !('children' in props)) return undefined
  const children = props.children as ReactNode
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findGroup(child)
    if (found) return found
  }
  return undefined
}

const render = () => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(DefaultWorkingModeGroup)))
const radios = (html: string) => [...html.matchAll(/<button[^>]*role="radio"[^>]*>[^<]*<\/button>/g)].map((m) => m[0])
const valueOf = (tag: string) => tag.match(/id="default-working-mode-([a-z]+)"/)?.[1]
const checkedValues = (html: string) => radios(html).filter((tag) => tag.includes('aria-checked="true"')).map(valueOf)

beforeEach(() => {
  state.settings = {}
  state.setDefaultWorkingMode.mockClear()
})

describe('Default mode for new Sessions (FR-936, AC114)', () => {
  it('offers Interactive, Plan, Grill and Director in that order and never Away', () => {
    const html = render()
    expect(radios(html).map(valueOf)).toEqual(['interactive', 'plan', 'grill', 'director'])
    const labels = [...html.matchAll(/<button[^>]*role="radio"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])
    expect(labels).toEqual(['Interactive', 'Plan mode', 'Grill mode', 'Director mode'])
    expect(html).toContain('Working mode')
    expect(html).toContain('Default mode')
    expect(html).not.toMatch(/Away/i)
  })

  it('Given the picker was never written, Then Director is the only checked choice', () => {
    expect(checkedValues(render())).toEqual(['director'])
  })

  it('Given a stored default, Then that choice is the only checked one', () => {
    state.settings = { defaultWorkingMode: 'grill' }
    expect(checkedValues(render())).toEqual(['grill'])
  })

  it('When a choice is made, Then the setter gets exactly that mode', () => {
    findGroup(DefaultWorkingModeGroup())!.props.onValueChange('plan')
    expect(state.setDefaultWorkingMode).toHaveBeenCalledExactlyOnceWith('plan')
  })

  it.each([[''], ['away'], ['nope']])('When the control reports %j, Then nothing is written', (value) => {
    findGroup(DefaultWorkingModeGroup())!.props.onValueChange(value)
    expect(state.setDefaultWorkingMode).not.toHaveBeenCalled()
  })
})
