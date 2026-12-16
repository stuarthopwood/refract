// No jsdom: markup is checked with `renderToStaticMarkup`; the Remove handlers are driven by calling the component as a function with a stable ref.
import type * as React from 'react'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/button'
import type { CustomVoice } from '../../../shared/gemini-voice'

const stand = vi.hoisted(() => ({ buttons: new Map<string, unknown>() }))
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useRef: () => ({ current: stand.buttons })
}))

import { CustomVoiceList } from './CustomVoiceList'

const voices: CustomVoice[] = [
  { id: 'voice_aaa', displayName: 'Mum', status: 'checked' },
  { id: 'voice_bbb', displayName: 'Dad', status: 'notChecked' }
]

interface RemoveProps {
  'aria-label': string
  'aria-disabled'?: boolean
  onClick(): void
  ref(element: { focus(): void } | null): void
}

function removeButtons(node: ReactNode): RemoveProps[] {
  if (!isValidElement<{ children?: ReactNode }>(node)) return []
  const own = node.type === Button ? [node.props as unknown as RemoveProps] : []
  return [...own, ...Children.toArray(node.props.children).flatMap(removeButtons)]
}

function render(props: Partial<Parameters<typeof CustomVoiceList>[0]> = {}) {
  const onRemove = vi.fn(() => Promise.resolve(true))
  const focusIdField = vi.fn()
  const element = CustomVoiceList({ voices, disabled: false, describedBy: undefined, onRemove, focusIdField, ...props }) as ReactElement
  return { onRemove, focusIdField, buttons: removeButtons(element) }
}

beforeEach(() => stand.buttons.clear())

describe('CustomVoiceList markup', () => {
  const html = () => renderToStaticMarkup(CustomVoiceList({ voices, disabled: false, describedBy: undefined, onRemove: vi.fn(), focusIdField: vi.fn() }) as ReactElement)

  it('names each voice, then shows its ID in mono beside its status', () => {
    const markup = html()
    expect(markup).toContain('Mum')
    expect(markup).toMatch(/<span class="font-mono[^"]*">voice_aaa<\/span> · Checked/)
    expect(markup).toMatch(/voice_bbb<\/span> · Not checked/)
  })

  it('labels the list with a tabular-nums count and each Remove with the voice name', () => {
    const markup = html()
    expect(markup).toMatch(/Custom voices <span class="tabular-nums">\(2\)<\/span>/)
    expect(markup).toContain('aria-label="Remove voice Mum"')
    expect(markup).toContain('aria-label="Remove voice Dad"')
  })

  it('shows a zero count and no empty list when there are none', () => {
    const markup = renderToStaticMarkup(CustomVoiceList({ voices: [], disabled: false, describedBy: undefined, onRemove: vi.fn(), focusIdField: vi.fn() }) as ReactElement)
    expect(markup).toContain('(0)')
    expect(markup).not.toContain('<ul')
  })

  it('marks Remove aria-disabled, never disabled, and points it at the reason', () => {
    const markup = renderToStaticMarkup(CustomVoiceList({ voices, disabled: true, describedBy: 'why', onRemove: vi.fn(), focusIdField: vi.fn() }) as ReactElement)
    expect(markup).toContain('aria-disabled="true"')
    expect(markup).toContain('aria-describedby="why"')
    expect(markup).not.toMatch(/<button[^>]* disabled(?:=|>| )/)
  })
})

describe('CustomVoiceList removal', () => {
  it('removes the voice and moves focus to the next Remove button', async () => {
    const view = render()
    const next = { focus: vi.fn() }
    view.buttons[1]!.ref(next)
    view.buttons[0]!.onClick()
    await Promise.resolve()
    await Promise.resolve()
    expect(view.onRemove).toHaveBeenCalledExactlyOnceWith(voices[0]!)
    expect(next.focus).toHaveBeenCalledOnce()
    expect(view.focusIdField).not.toHaveBeenCalled()
  })

  it('moves focus to the ID field when the last voice goes', async () => {
    const view = render({ voices: [voices[0]!] })
    view.buttons[0]!.onClick()
    await Promise.resolve()
    await Promise.resolve()
    expect(view.focusIdField).toHaveBeenCalledOnce()
  })

  it('moves focus nowhere when the removal fails, so the button that was pressed keeps it', async () => {
    const view = render({ onRemove: vi.fn(() => Promise.resolve(false)) })
    const next = { focus: vi.fn() }
    view.buttons[1]!.ref(next)
    view.buttons[0]!.onClick()
    await Promise.resolve()
    await Promise.resolve()
    expect(next.focus).not.toHaveBeenCalled()
    expect(view.focusIdField).not.toHaveBeenCalled()
  })

  it('does nothing while aria-disabled', () => {
    const view = render({ disabled: true })
    view.buttons[0]!.onClick()
    expect(view.onRemove).not.toHaveBeenCalled()
  })
})
