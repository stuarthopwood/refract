// The repo has no jsdom, so the pill renders to a string and the menu's selection rule is tested as a pure helper (a closed Radix menu renders no items).
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BanIcon, TargetIcon } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ModePill, choosableItem, type ModePillItem } from './ModePill'

type Pick = 'a' | 'b' | 'c'

const ITEMS: ModePillItem<Pick>[] = [
  { value: 'a', label: 'Alpha', hint: 'First.', icon: BanIcon },
  { value: 'b', label: 'Bravo', hint: 'Second.', icon: TargetIcon, disabled: true, disabledReason: 'Not right now.' },
  { value: 'c', label: 'Charlie', hint: 'Third.', icon: TargetIcon, disabled: true }
]

function render(props: Partial<Parameters<typeof ModePill<Pick>>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(ModePill<Pick>, { scope: 's1', noun: 'test mode', items: ITEMS, value: 'a', onSelect: () => undefined, ...props }))
  )
}

describe('choosableItem', () => {
  it('returns an enabled item', () => {
    expect(choosableItem(ITEMS, 'a')?.label).toBe('Alpha')
  })

  it('refuses an item disabled with a reason, which Radix still reports as chosen', () => {
    expect(choosableItem(ITEMS, 'b')).toBeUndefined()
  })

  it('refuses an item disabled without a reason', () => {
    expect(choosableItem(ITEMS, 'c')).toBeUndefined()
  })

  it('refuses a value that is not an item', () => {
    expect(choosableItem(ITEMS, 'z')).toBeUndefined()
  })
})

describe('ModePill', () => {
  it('shows the current item name and names the control as before', () => {
    const html = render()
    expect(html).toContain('aria-label="Alpha, test mode"')
    expect(html).toContain('Alpha')
  })

  it('shows the pending switch after the label and announces it', () => {
    const html = render({ pendingLabel: 'Bravo after this turn' })
    expect(html).toContain('aria-label="Alpha, test mode. Bravo after this turn"')
    expect(html).toContain('role="status" class="sr-only">Bravo after this turn</span>')
  })

  it('replaces the trigger text with triggerLabel and keeps it as the accessible name', () => {
    const html = render({ triggerLabel: 'Alpha: ship the thing' })
    expect(html).toContain('aria-label="Alpha: ship the thing, test mode"')
    expect(html).toContain('Alpha: ship the thing')
    expect(html).toContain('truncate')
  })

  it('announces an explicit announcement instead of the pending text', () => {
    expect(render({ announcement: 'Goal paused' })).toContain('role="status" class="sr-only">Goal paused</span>')
  })

  // The trigger is a Button, whose base class is `outline-none`; without an explicit solid style the focus outline's width and colour draw nothing.
  it('gives the trigger a visible solid focus-visible outline over the Button base', () => {
    const html = render()
    expect(html).toContain('outline-none')
    expect(html).toContain('focus-visible:outline-solid')
    expect(html.indexOf('focus-visible:outline-solid')).toBeGreaterThan(html.indexOf('outline-none'))
  })

  it('renders the trigger without any accent colour unless asked', () => {
    expect(render()).not.toContain('accent-secondary')
    expect(render({ triggerLabel: 'Alpha: ship the thing' })).not.toContain('accent-secondary')
  })

  it('marks the icon and the label with the secondary accent when `marker` is set, keeping the name in the text', () => {
    const html = render({ marker: true })
    expect(html.match(/text-accent-secondary/g)).toHaveLength(2)
    expect(html).toContain('aria-label="Alpha, test mode"')
    expect(html).toContain('>Alpha<')
  })
})
