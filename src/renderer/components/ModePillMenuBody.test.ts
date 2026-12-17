// A closed Radix menu renders no items and the repo has no jsdom, so the menu primitives are replaced by plain elements; the radio groups record their change handlers so the tests can pick an item.
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BanIcon, TargetIcon } from 'lucide-react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ModePillMenuBody, type ModePillItem } from './ModePill'

const groups = vi.hoisted(() => [] as { label: string | undefined; onValueChange: (next: string) => void }[])

vi.mock('@/components/ui/dropdown-menu', () => {
  const el = (tag: string, extra: Record<string, unknown> = {}) => (props: { children?: ReactNode; id?: string }) =>
    createElement(tag, { id: props.id, ...extra }, props.children)
  return {
    DropdownMenu: el('div'),
    DropdownMenuContent: el('div'),
    DropdownMenuTrigger: el('div'),
    DropdownMenuLabel: el('div', { 'data-slot': 'label' }),
    DropdownMenuSeparator: el('hr'),
    DropdownMenuRadioGroup: (props: { children?: ReactNode; value: string; onValueChange: (next: string) => void; 'aria-labelledby'?: string }) => {
      groups.push({ label: props['aria-labelledby'], onValueChange: props.onValueChange })
      return createElement('div', { role: 'radiogroup', 'aria-labelledby': props['aria-labelledby'], 'data-value': props.value }, props.children)
    },
    DropdownMenuRadioItem: (props: { children?: ReactNode; value: string; disabled?: boolean; 'aria-disabled'?: boolean; 'aria-describedby'?: string }) =>
      createElement('div', { role: 'menuitemradio', 'data-value': props.value, 'aria-disabled': props['aria-disabled'], 'aria-describedby': props['aria-describedby'], 'data-native-disabled': props.disabled }, props.children)
  }
})

type Pick = 'a' | 'b'

const MAIN: ModePillItem<Pick>[] = [
  { value: 'a', label: 'Alpha', hint: 'First.', icon: BanIcon },
  { value: 'b', label: 'Bravo', hint: 'Second.', icon: TargetIcon }
]
const SECTION_ITEMS: ModePillItem<'x' | 'y'>[] = [
  { value: 'x', label: 'Ex', hint: 'Ex hint.', icon: BanIcon },
  { value: 'y', label: 'Why', hint: 'Why hint.', icon: TargetIcon, disabled: true, disabledReason: 'Not in this mode.' }
]

function render(props: Partial<Parameters<typeof ModePillMenuBody<Pick>>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(ModePillMenuBody<Pick>, { items: MAIN, value: 'a', onSelect: () => undefined, idPrefix: 'p', ...props }))
  )
}

describe('ModePillMenuBody', () => {
  beforeEach(() => {
    groups.length = 0
  })

  it('renders the single group with no label or separator when no sections are given', () => {
    const html = render()
    expect(html).not.toContain('<hr')
    expect(html).not.toContain('data-slot="label"')
    expect(html.match(/role="radiogroup"/g)).toHaveLength(1)
    expect(html).not.toContain('aria-labelledby')
  })

  it('renders each section under its label, separated from the one before, as its own labelled radio group', () => {
    const html = render({
      menuLabel: 'Mode',
      sections: [
        { label: 'Approval', items: SECTION_ITEMS, value: 'x', onSelect: () => undefined },
        { label: 'Goal', items: SECTION_ITEMS, value: 'x', onSelect: () => undefined }
      ]
    })
    expect(html.match(/<hr/g)).toHaveLength(2)
    expect(html.match(/role="radiogroup"/g)).toHaveLength(3)
    expect(html.indexOf('>Mode<')).toBeLessThan(html.indexOf('>Approval<'))
    expect(html.indexOf('>Approval<')).toBeLessThan(html.indexOf('>Goal<'))
    expect(groups.map((group) => group.label)).toEqual(['p-main-label', 'p-s0-label', 'p-s1-label'])
    expect(html).toContain('id="p-s0-label"')
  })

  it('sends a choice to the group it was made in, and ignores a disabled item', () => {
    const main = vi.fn()
    const approval = vi.fn()
    render({ onSelect: main, sections: [{ label: 'Approval', items: SECTION_ITEMS, value: 'x', onSelect: approval }] })
    groups[1]!.onValueChange('y')
    expect(approval).not.toHaveBeenCalled()
    groups[1]!.onValueChange('x')
    groups[0]!.onValueChange('b')
    expect(approval).toHaveBeenCalledExactlyOnceWith('x')
    expect(main).toHaveBeenCalledExactlyOnceWith('b')
  })

  it('keeps a section item\'s disabled reason readable by assistive tech', () => {
    const html = render({ sections: [{ label: 'Approval', items: SECTION_ITEMS, value: 'x', onSelect: () => undefined }] })
    expect(html).toContain('aria-describedby="p-s0-y-reason"')
    expect(html).toContain('id="p-s0-y-reason" class="sr-only">Not in this mode.</span>')
  })

  it('draws a custom section\'s body inside a labelled group', () => {
    const html = render({ sections: [{ label: 'Role', render: () => createElement('input', { 'aria-label': 'Filter models' }) }] })
    expect(html).toContain('role="group" aria-labelledby="p-s0-label"')
    expect(html).toContain('aria-label="Filter models"')
    expect(html).toContain('>Role<')
  })
})
