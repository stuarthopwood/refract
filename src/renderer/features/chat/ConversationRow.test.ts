// The repo has no jsdom, so the row is checked as markup (what the browser would expose) and by calling its
// handlers on the element tree it returns, rendered inside a probe so its hooks have a dispatcher.
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { IconButton } from '@/components/IconButton'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ConversationInfo } from '../../../shared/model'
import { ConversationRow } from './ConversationRow'

type RowProps = Parameters<typeof ConversationRow>[0]
type AnyElement = ReactElement<Record<string, unknown>>

const INFO: ConversationInfo = { file: 'a.jsonl', id: 'a', createdAt: '2026-11-01T10:00:00Z', title: 'Fix the build', preview: '', isCurrent: false, sizeBytes: 2048 }

function rowProps(over: Partial<RowProps> = {}): RowProps {
  return { conversation: INFO, openDisabled: false, deleting: false, selected: false, onOpen: vi.fn(), onSelect: vi.fn(), onDelete: vi.fn(), ...over }
}

function markup(props: RowProps): string {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ConversationRow, props)))
}

function treeOf(props: RowProps): ReactElement {
  let tree: ReactElement | null = null
  function Probe() {
    tree = ConversationRow.type(props)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  if (!tree) throw new Error('the row rendered nothing')
  return tree
}

function find(node: ReactNode, match: (element: AnyElement) => boolean, found: AnyElement[] = []): AnyElement[] {
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return
    if (match(child)) found.push(child)
    find(child.props.children as ReactNode, match, found)
  })
  return found
}

function controls(props: RowProps): { open: AnyElement; select: AnyElement; remove: AnyElement } {
  const tree = treeOf(props)
  const open = find(tree, (e) => e.type === Button)[0]
  const iconButtons = find(tree, (e) => e.type === IconButton)
  const select = iconButtons.find((e) => String(e.props.label).startsWith('Show tree of'))
  const remove = iconButtons.find((e) => String(e.props.label).startsWith('Delete'))
  if (!open || !select || !remove) throw new Error('the row is missing a control')
  return { open, select, remove }
}

function selectTag(html: string): string {
  const tag = html.match(/<button[^>]*aria-label="Show tree of[^"]*"[^>]*>/)
  if (!tag) throw new Error('no select control in the markup')
  return tag[0]
}

const click = (element: AnyElement) => (element.props.onClick as () => void)()

describe('Conversation row select control (FR-881, FR-884, SC-232)', () => {
  it('Given the selected row, When it renders, Then its select control is pressed and its open control carries a non-colour marker', () => {
    const html = markup(rowProps({ selected: true }))
    expect(selectTag(html)).toContain('aria-pressed="true"')
    expect(html).toContain('data-selected=""')
  })

  it('Given a row that is not selected, When it renders, Then its select control is not pressed and nothing marks it', () => {
    const html = markup(rowProps({ selected: false }))
    expect(html).toContain('aria-pressed="false"')
    expect(html).not.toContain('aria-pressed="true"')
    expect(html).not.toContain('data-selected=""')
  })

  it('Given a row, When its select control is activated, Then onSelect gets the file and nothing opens or deletes', () => {
    const props = rowProps()
    click(controls(props).select)
    expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('a.jsonl')
    expect(props.onOpen).not.toHaveBeenCalled()
    expect(props.onDelete).not.toHaveBeenCalled()
  })

  it('Given a row the agent blocks opening, When its select control is activated, Then it still selects', () => {
    const props = rowProps({ openDisabled: true })
    click(controls(props).select)
    expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('a.jsonl')
  })

  it('Given a row, When it renders, Then the select control is named for its title and time', () => {
    const created = new Date(INFO.createdAt).toLocaleString()
    expect(markup(rowProps())).toContain(`aria-label="Show tree of Fix the build, ${created}"`)
  })
})

describe('Conversation row open and delete (FR-885)', () => {
  it('Given an idle row, When open is activated, Then onOpen gets the file and select is not called', () => {
    const props = rowProps()
    click(controls(props).open)
    expect(props.onOpen).toHaveBeenCalledExactlyOnceWith('a.jsonl')
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it.each([
    ['opening is blocked', { openDisabled: true }],
    ['a delete is in flight', { deleting: true }]
  ] as const)('Given %s, When open is activated, Then nothing opens and it reads aria-disabled', (_name, over) => {
    const props = rowProps(over)
    const { open } = controls(props)
    click(open)
    expect(props.onOpen).not.toHaveBeenCalled()
    expect(open.props['aria-disabled']).toBe(true)
  })

  it('Given a row, When delete is activated, Then onDelete gets the Conversation and select is not called', () => {
    const props = rowProps()
    click(controls(props).remove)
    expect(props.onDelete).toHaveBeenCalledExactlyOnceWith(INFO)
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it('Given a delete in flight, When delete is activated again, Then it is ignored', () => {
    const props = rowProps({ deleting: true })
    click(controls(props).remove)
    expect(props.onDelete).not.toHaveBeenCalled()
  })

  it('Given the current Conversation, When the row renders, Then it is marked current whether or not it is selected', () => {
    const html = markup(rowProps({ conversation: { ...INFO, isCurrent: true }, selected: false }))
    expect(html).toContain('aria-current="true"')
    expect(html).toContain('Current')
  })
})
