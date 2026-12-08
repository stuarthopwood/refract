// The repo has no jsdom: the wired controls render once to a string, and their handlers then run against stand-in focus targets.
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ButtonModule from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { draftKey, useChecklistDraftsStore } from '@/state/checklist-drafts'
import { sendItemAction } from '@/state/checklist-item-send'
import type { ChecklistItem } from '../../../../shared/checklist'
import { ChecklistItemControls, ChecklistItemControlsView } from './ChecklistItemControls'
import { makeItem } from './checklist-fixtures'
import type * as DraftsModule from '@/state/checklist-drafts'
import type * as ItemFormModule from './ItemForm'

const captured = vi.hoisted(() => ({
  disclosureRef: null as { current: unknown } | null,
  onSend: null as (() => void) | null
}))

vi.mock('@/state/checklist-item-send', () => ({ sendItemAction: vi.fn() }))

// zustand's server snapshot is the initial state, so SSR would never see the open form; read the live state instead.
vi.mock('@/state/checklist-drafts', async (importOriginal) => {
  const actual = await importOriginal<typeof DraftsModule>()
  const useLive = Object.assign((selector: Parameters<typeof actual.useChecklistDraftsStore>[0]) => selector(actual.useChecklistDraftsStore.getState()), actual.useChecklistDraftsStore)
  return { ...actual, useChecklistDraftsStore: useLive }
})

// Records the ref each disclosure control receives, then renders it for real.
vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof ButtonModule>()
  return {
    ...actual,
    Button: (props: Parameters<typeof ButtonModule.Button>[0] & { ref?: { current: unknown } }) => {
      if (props['aria-expanded'] !== undefined && props.ref) captured.disclosureRef = props.ref
      return actual.Button(props)
    }
  }
})

vi.mock('./ItemForm', async (importOriginal) => {
  const actual = await importOriginal<typeof ItemFormModule>()
  return {
    ...actual,
    ItemForm: (props: { onSend: () => void }) => {
      captured.onSend = props.onSend
      return null
    }
  }
})

type Props = Parameters<typeof ChecklistItemControlsView>[0]

const collect = (node: ReactNode, match: (props: Record<string, unknown>) => boolean, found: ReactElement<Record<string, unknown>>[] = []) => {
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return
    if (match(child.props)) found.push(child)
    collect(child.props.children as ReactNode, match, found)
  })
  return found
}

describe('Value set toggle', () => {
  const baseProps = (item: ChecklistItem, overrides: Partial<Props>): Props => ({
    item,
    open: false,
    mode: 'ask',
    text: '',
    agentRunning: true,
    inFlight: false,
    note: undefined,
    focused: false,
    onToggle: () => {},
    onNeedsValue: () => {},
    onDoItem: () => {},
    onModeChange: () => {},
    onTextChange: () => {},
    onSend: () => {},
    onClose: () => {},
    ...overrides
  })

  it('clicking_value_set_while_its_form_is_expanded_closes_the_form', () => {
    const onToggle = vi.fn()
    const onNeedsValue = vi.fn()
    const item = makeItem({ id: 'a', text: 'Write the spec', value: 'v' })
    const rail = collect(ChecklistItemControlsView(baseProps(item, { open: true, onToggle, onNeedsValue })), (props) => 'metadata' in props)[0]
    const valueSet = collect(createElement('div', null, rail?.props.metadata as ReactNode), (props) => props['aria-label'] === 'Value set for Write the spec')[0]

    expect(valueSet?.props['aria-expanded']).toBe(true)
    ;(valueSet?.props.onClick as () => void)()

    expect(onToggle).toHaveBeenCalledOnce()
    expect(onNeedsValue).not.toHaveBeenCalled()
  })
})

describe('focus after a value is sent', () => {
  const needsValue = makeItem({ id: 'a', text: 'Write the spec', requiresValue: true })
  const key = draftKey({ sessionId: 's1', checklistId: 'p1', itemId: 'a' })

  beforeEach(() => {
    captured.disclosureRef = null
    captured.onSend = null
    useChecklistDraftsStore.setState({ openKey: null, drafts: {}, inFlight: {}, notes: {} })
  })

  it('a_successful_send_focuses_the_disclosure_control_that_is_mounted_by_then_not_the_one_clicked_from', async () => {
    useChecklistDraftsStore.getState().open(key, 'value')
    useChecklistDraftsStore.getState().setText(key, '1.2.3')
    renderToStaticMarkup(createElement(TooltipProvider, null, createElement(ChecklistItemControls, { sessionId: 's1', checklistId: 'p1', item: needsValue, agentRunning: true })))

    const ref = captured.disclosureRef
    const send = captured.onSend
    expect(ref).not.toBeNull()
    expect(send).not.toBeNull()

    // Sending the value ends "awaiting input", so the "Needs a value" button is replaced by a different control under the same ref.
    const clickedFrom = { focus: vi.fn() }
    const remounted = { focus: vi.fn() }
    let mounted = clickedFrom
    if (ref) ref.current = clickedFrom
    const body = {}
    vi.stubGlobal('document', { body, activeElement: body, getElementById: () => mounted })
    vi.mocked(sendItemAction).mockImplementation(async () => {
      mounted = remounted
      if (ref) ref.current = remounted
      return true
    })

    try {
      send?.()
      await vi.waitFor(() => expect(sendItemAction).toHaveBeenCalledOnce())
      await vi.waitFor(() => expect(remounted.focus).toHaveBeenCalledOnce())
      expect(clickedFrom.focus).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
