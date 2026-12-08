// The repo has no jsdom, so the row is checked as markup (what the browser would expose) and by calling its
// handlers on the element tree it returns, rendered inside a probe so its hooks have a dispatcher.
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { IconButton } from '@/components/IconButton'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ConversationInfo } from '../../../shared/model'
import { formatFullDateTime } from '@/components/relative-time'
import { ConversationRow, SWITCH_BLOCKED_REASON } from './ConversationRow'

vi.mock('@/features/sessions/sessionDisplay', () => ({ formatRelativeTime: () => 'just now' }))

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

function controls(props: RowProps): { select: AnyElement; open: AnyElement | undefined; remove: AnyElement } {
  const tree = treeOf(props)
  const buttons = find(tree, (e) => e.type === Button)
  const select = buttons.find((e) => e.props['data-choice-item'] !== undefined)
  const open = buttons.find((e) => e.props['data-action'] === 'open')
  const remove = find(tree, (e) => e.type === IconButton).find((e) => String(e.props.label).startsWith('Delete'))
  if (!select || !remove) throw new Error('the row is missing a control')
  return { select, open, remove }
}

const click = (element: AnyElement) => (element.props.onClick as () => void)()

describe('Conversation row select control (FR-881, FR-884, SC-232)', () => {
  it('Given the selected row, When it renders, Then its select control is pressed and the active indicator bar marks it', () => {
    const html = markup(rowProps({ selected: true }))
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('bg-active-indicator')
  })

  it('Given a row that is not selected, When it renders, Then its select control is not pressed and no bar marks it', () => {
    const html = markup(rowProps({ selected: false }))
    expect(html).toContain('aria-pressed="false"')
    expect(html).not.toContain('aria-pressed="true"')
    expect(html).not.toContain('bg-active-indicator')
  })

  it('Given a row, When its main control is activated, Then onSelect gets the file and the Session does not switch or delete', () => {
    const props = rowProps()
    click(controls(props).select)
    expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('a.jsonl')
    expect(props.onOpen).not.toHaveBeenCalled()
    expect(props.onDelete).not.toHaveBeenCalled()
  })

  it('Given a row the agent blocks opening, When its main control is activated, Then it still selects', () => {
    const props = rowProps({ openDisabled: true })
    click(controls(props).select)
    expect(props.onSelect).toHaveBeenCalledExactlyOnceWith('a.jsonl')
  })

  it('Given a row, When it renders, Then there is no separate tree icon button', () => {
    expect(markup(rowProps())).not.toContain('Show tree of')
  })

  it('Given a row with a preview, When it renders, Then the title and relative time share line one and the size and preview line two', () => {
    const html = markup(rowProps({ conversation: { ...INFO, preview: 'Run the tests' } }))
    expect(html).toContain('tabular-nums')
    expect(html).toContain('2.0 KB')
    expect(html).toContain('Run the tests')
    expect(html).toContain('just now')
  })
})

describe('Conversation row open and delete (FR-885)', () => {
  it('Given a non-current row, When Open is activated, Then onOpen gets the file and select is not called', () => {
    const props = rowProps()
    const { open } = controls(props)
    if (!open) throw new Error('no Open button')
    click(open)
    expect(props.onOpen).toHaveBeenCalledExactlyOnceWith('a.jsonl')
    expect(props.onSelect).not.toHaveBeenCalled()
  })

  it('Given a non-current row, When it renders, Then Open is a named ghost button', () => {
    const created = formatFullDateTime(INFO.createdAt)
    const html = markup(rowProps())
    expect(html).toContain(`aria-label="Open Fix the build, ${created}"`)
    expect(html).not.toContain('aria-disabled="true"')
  })

  it.each([
    ['opening is blocked', { openDisabled: true }],
    ['a delete is in flight', { deleting: true }]
  ] as const)('Given %s, When Open is activated, Then nothing opens and it reads aria-disabled', (_name, over) => {
    const props = rowProps(over)
    const { open } = controls(props)
    if (!open) throw new Error('no Open button')
    click(open)
    expect(props.onOpen).not.toHaveBeenCalled()
    expect(open.props['aria-disabled']).toBe(true)
  })

  it('Given opening is blocked, When the row renders, Then Open is described by the reason it is blocked', () => {
    const html = markup(rowProps({ openDisabled: true }))
    const describedBy = html.match(/data-action="open"[^>]*aria-describedby="([^"]+)"|aria-describedby="([^"]+)"[^>]*data-action="open"/)
    const id = describedBy?.[1] ?? describedBy?.[2]
    expect(id).toBeTruthy()
    expect(html).toContain(`id="${id}"`)
    expect(html).toContain(SWITCH_BLOCKED_REASON)
  })

  it('Given opening is not blocked, When the row renders, Then no reason is attached', () => {
    const html = markup(rowProps())
    expect(html).not.toContain(SWITCH_BLOCKED_REASON)
  })

  it('Given the current Conversation, When the row renders, Then it has no Open button and is marked current', () => {
    const props = rowProps({ conversation: { ...INFO, isCurrent: true }, selected: false })
    const html = markup(props)
    expect(controls(props).open).toBeUndefined()
    expect(html).toContain('aria-current="true"')
    expect(html).toContain('Current')
    expect(html).not.toContain('data-action="open"')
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
})
