// No jsdom: `useState` is replaced by a one-slot store so the component runs as a plain function, and the toggle's
// own handler is driven. The reveal flip is the behaviour: it must change the input type and the pressed state together.
import type * as React from 'react'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const stand = vi.hoisted(() => ({ value: false as unknown }))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: <T>(initial: T) => [stand.value === false ? initial : stand.value, (next: (current: T) => T) => (stand.value = next(stand.value as T))] as const
}))

import { SecretInput } from './SecretInput'

interface Found {
  [key: string]: unknown
  onClick?: () => void
}

function findProps(node: ReactNode, match: (props: Found) => boolean): Found | undefined {
  if (!isValidElement(node)) return undefined
  const props = (node as ReactElement<Found>).props
  if (match(props)) return props
  for (const child of Children.toArray(props.children as ReactNode)) {
    const hit = findProps(child, match)
    if (hit) return hit
  }
  return undefined
}

function view() {
  const tree = SecretInput({ id: 'key' }) as ReactElement<Found>
  return { input: tree.props, toggle: findProps(tree, (props) => 'aria-pressed' in props)! }
}

describe('SecretInput reveal toggle (#2931, FR-003)', () => {
  beforeEach(() => {
    stand.value = false
  })

  it('starts_masked_with_a_labelled_unpressed_toggle', () => {
    const { input, toggle } = view()
    expect(input.type).toBe('password')
    expect(toggle['aria-pressed']).toBe(false)
    expect(toggle['aria-label']).toBe('Show secret')
  })

  it('pressing_it_reveals_the_text_and_reports_pressed_then_pressing_again_masks_it', () => {
    view().toggle.onClick?.()
    const revealed = view()
    expect(revealed.input.type).toBe('text')
    expect(revealed.toggle['aria-pressed']).toBe(true)
    revealed.toggle.onClick?.()
    expect(view().input.type).toBe('password')
    expect(view().toggle['aria-pressed']).toBe(false)
  })

  it('never_lets_the_browser_or_a_password_manager_keep_the_value', () => {
    const { input } = view()
    expect(input).toMatchObject({ autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false, 'data-1p-ignore': true })
  })
})
