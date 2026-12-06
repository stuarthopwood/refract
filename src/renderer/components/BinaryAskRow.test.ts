// The repo has no jsdom: the row is rendered to a string and the guard rules are tested as pure helpers.
// Button is replaced by a recorder so the rendered onClick props can be called, and useState is stubbed because a server render has no live state.
import { createElement } from 'react'
import type * as ReactModule from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BinaryAskRow, type BinaryAskRowProps } from './BinaryAskRow'
import { answeredText, focusInsideAfter, runOnce, shouldTakeFocus } from './binaryAskGuard'

const { buttons } = vi.hoisted(() => ({ buttons: [] as { children: string; onClick(): void }[] }))

vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<{ Button: (props: { children: string; onClick(): void }) => unknown }>()
  return {
    Button: (props: { children: string; onClick(): void }) => {
      buttons.push(props)
      return actual.Button(props)
    }
  }
})
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>()
  return { ...actual, useState: (initial: unknown) => [initial, () => undefined] }
})

const noop = () => undefined

function render(props: Partial<BinaryAskRowProps> = {}): string {
  return renderToStaticMarkup(createElement(BinaryAskRow, { question: 'Plan it first?', onYes: noop, onNo: noop, ...props }))
}

describe('BinaryAskRow markup', () => {
  it('names the group by its question and shows both buttons', () => {
    const html = render()
    expect(html).toMatch(/role="group"[^>]*aria-labelledby="([^"]+)"/)
    const id = html.match(/aria-labelledby="([^"]+)"/)?.[1]
    expect(html).toContain(`id="${id}"`)
    expect(html).toContain('>Yes</button>')
    expect(html).toContain('>No</button>')
    expect(html).not.toContain('aria-live')
  })

  it('renders the lead before the question and custom labels on the buttons', () => {
    const html = render({ lead: createElement('b', null, 'CHIPS'), yesLabel: 'Plan', noLabel: 'Skip' })
    expect(html.indexOf('CHIPS')).toBeLessThan(html.indexOf('Plan it first?'))
    expect(html).toContain('>Plan</button>')
    expect(html).toContain('>Skip</button>')
  })

  it('marks both buttons aria-disabled and shows the reason as text they are described by', () => {
    const html = render({ disabledReason: 'That turn has already finished.' })
    const buttons = html.match(/<button[^>]*>/g) ?? []
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button).toContain('aria-disabled="true"')
      expect(button).not.toMatch(/\sdisabled(=|\s|>)/)
    }
    const reasonId = buttons[0]?.match(/aria-describedby="([^"]+)"/)?.[1]
    expect(html).toContain(`id="${reasonId}"`)
    expect(html).toContain('That turn has already finished.')
  })

  it('replaces the buttons with the answer and drops the reason', () => {
    const html = render({ answer: 'no', disabledReason: 'ignored once answered' })
    expect(html).toContain('You chose No')
    expect(html).toMatch(/role="status"[^>]*>You chose No/)
    expect(html).toContain('tabindex="-1"')
    expect(html).not.toContain('<button')
    expect(html).not.toContain('ignored once answered')
  })
})

describe('BinaryAskRow clicks', () => {
  beforeEach(() => {
    buttons.length = 0
  })
  const click = async (label: string) => {
    buttons.find((button) => button.children === label)?.onClick()
    await Promise.resolve()
  }

  it('runs the Yes and No handlers from their own buttons', async () => {
    const onYes = vi.fn()
    const onNo = vi.fn()
    render({ onYes, onNo })
    await click('Yes')
    expect(onYes).toHaveBeenCalledOnce()
    expect(onNo).not.toHaveBeenCalled()
    await click('No')
    expect(onNo).toHaveBeenCalledOnce()
  })

  it('ignores a click on an aria-disabled button', async () => {
    const onYes = vi.fn()
    const onNo = vi.fn()
    render({ onYes, onNo, disabledReason: 'finished' })
    await click('Yes')
    await click('No')
    expect(onYes).not.toHaveBeenCalled()
    expect(onNo).not.toHaveBeenCalled()
  })
})

describe('answeredText', () => {
  it('uses the label of the chosen button', () => {
    expect(answeredText('yes', 'Plan', 'Skip')).toBe('You chose Plan')
    expect(answeredText('no', 'Plan', 'Skip')).toBe('You chose Skip')
  })
})

describe('runOnce', () => {
  it('ignores a second click while the first handler is still running', async () => {
    const flag = { current: false }
    let calls = 0
    let release: () => void = noop
    const gate = { promise: new Promise<void>((resolve) => (release = resolve)), resolve: () => release() }
    const slow = () => {
      calls++
      return gate.promise
    }
    const first = runOnce(flag, false, slow, noop)
    expect(await runOnce(flag, false, slow, noop)).toBe(false)
    gate.resolve()
    expect(await first).toBe(true)
    expect(calls).toBe(1)
    expect(flag.current).toBe(false)
  })

  it('never runs while disabled and reports busy around a run, even when the handler throws', async () => {
    const flag = { current: false }
    const busy: boolean[] = []
    expect(await runOnce(flag, true, () => Promise.reject(new Error('no')), (b) => busy.push(b))).toBe(false)
    expect(busy).toEqual([])
    await expect(runOnce(flag, false, () => Promise.reject(new Error('boom')), (b) => busy.push(b))).rejects.toThrow('boom')
    expect(busy).toEqual([true, false])
    expect(flag.current).toBe(false)
  })
})

describe('focus handoff', () => {
  it('stays inside across a blur caused by removal or a move between the row controls, and leaves on a real blur', () => {
    expect(focusInsideAfter(false, { kind: 'focus' })).toBe(true)
    expect(focusInsideAfter(true, { kind: 'blur', targetConnected: false, movedWithin: false })).toBe(true)
    expect(focusInsideAfter(true, { kind: 'blur', targetConnected: true, movedWithin: true })).toBe(true)
    expect(focusInsideAfter(true, { kind: 'blur', targetConnected: true, movedWithin: false })).toBe(false)
  })

  it('takes focus only when it was inside the row and nothing else holds it', () => {
    expect(shouldTakeFocus(true, true)).toBe(true)
    expect(shouldTakeFocus(true, false)).toBe(false)
    expect(shouldTakeFocus(false, true)).toBe(false)
  })
})
