import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, expect, test } from 'vitest'
import { OptionSelect, type OptionSelectProps } from './OptionSelect'
import { SelectGroup, SelectItem, SelectLabel } from '@/components/ui/select'

// The Radix portal is closed in static markup, so the element tree the component returns is what is inspected.
function collect(node: ReactNode, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((child) => collect(child, found))
  else if (isValidElement(node)) {
    found.push(node)
    collect((node.props as { children?: ReactNode }).children, found)
  }
  return found
}

const base: OptionSelectProps = { label: 'Voice', anyLabel: 'Default', value: null, options: [], onChange: () => undefined }
const tree = (props: Partial<OptionSelectProps>) => collect(OptionSelect({ ...base, ...props }))
const items = (props: Partial<OptionSelectProps>) =>
  tree(props)
    .filter((element) => element.type === SelectItem)
    .map((element) => element.props as { value: string; children: ReactNode; description?: string })

describe('OptionSelect groups', () => {
  const groups = [
    { label: 'Prebuilt', options: ['Kore', 'Puck'] },
    { label: 'No voices', options: [] },
    { label: 'Custom', options: ['Mine'] }
  ]

  test('Given grouped options, Then each non-empty group renders its label and its items', () => {
    const elements = tree({ groups })
    const labels = elements.filter((element) => element.type === SelectLabel).map((element) => (element.props as { children: ReactNode }).children)
    expect(labels).toEqual(['Prebuilt', 'Custom'])
    expect(elements.filter((element) => element.type === SelectGroup)).toHaveLength(2)
    expect(items({ groups }).map((item) => item.value)).toEqual(['__any__', 'Kore', 'Puck', 'Mine'])
  })

  test('Given an empty group, Then neither its label nor a group wrapper renders', () => {
    const elements = tree({ groups: [{ label: 'No voices', options: [] }] })
    expect(elements.some((element) => element.type === SelectLabel)).toBe(false)
    expect(elements.some((element) => element.type === SelectGroup)).toBe(false)
  })

  test('Given no groups, Then the flat list renders exactly as before with no group chrome', () => {
    const elements = tree({ options: ['a', 'b'], optionLabel: (option) => option.toUpperCase() })
    expect(elements.some((element) => element.type === SelectGroup || element.type === SelectLabel)).toBe(false)
    expect(items({ options: ['a', 'b'], optionLabel: (option) => option.toUpperCase() }).map((item) => [item.value, item.children])).toEqual([
      ['__any__', 'Default'],
      ['a', 'A'],
      ['b', 'B']
    ])
  })
})

describe('OptionSelect without an any item', () => {
  test('Given no anyLabel, Then the menu holds only the real options and no sentinel item', () => {
    const rows = items({ anyLabel: undefined, options: ['Kore'], groups: [{ label: 'Custom', options: ['Mine'] }] })
    expect(rows.map((row) => row.value)).toEqual(['Kore', 'Mine'])
  })
})

describe('OptionSelect descriptions', () => {
  test('Given a describer, Then an option it describes carries the text and the rest and the any item carry none', () => {
    const rows = items({ options: ['Kore', 'Puck'], optionDescription: (option) => (option === 'Kore' ? 'Firm' : undefined) })
    expect(rows.map((row) => [row.value, row.description])).toEqual([
      ['__any__', undefined],
      ['Kore', 'Firm'],
      ['Puck', undefined]
    ])
  })

  test('Given a describer and groups, Then grouped options are described too', () => {
    const rows = items({ groups: [{ label: 'Prebuilt', options: ['Kore'] }], optionDescription: () => 'Firm' })
    expect(rows.find((row) => row.value === 'Kore')?.description).toBe('Firm')
  })
})

describe('OptionSelect markers', () => {
  const badge = createElement('em', null, 'Latest')
  const childrenOf = (props: Partial<OptionSelectProps>, value: string) => items(props).find((item) => item.value === value)?.children
  const partsOf = (node: ReactNode) => (node as ReactElement<{ children: ReactNode[] }>).props.children

  test('Given a marker for one option, Then it follows that option text only', () => {
    const props = { options: ['a', 'b'], optionLabel: (option: string) => `Name ${option}`, optionMarker: (option: string) => (option === 'b' ? badge : null) }
    expect(childrenOf(props, 'a')).toBe('Name a')
    expect(partsOf(childrenOf(props, 'b'))).toEqual(['Name b', badge])
  })

  test('Given a marker and groups, Then grouped options are marked too', () => {
    expect(partsOf(childrenOf({ groups: [{ label: 'More', options: ['c'] }], optionMarker: () => badge }, 'c'))).toEqual(['c', badge])
  })
})
