// The repo has no jsdom, so the dialog is mounted on a tiny hook runtime (state, refs and effects that survive a
// re-render) and its returned element tree is read and driven through the props it gave each child.
import type { MutableRefObject, ReactElement, ReactNode } from 'react'
import { Children, isValidElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DialogError } from '@/components/DialogError'
import { InlineStatus } from '@/components/InlineStatus'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { IconButton } from '@/components/IconButton'
import type { ConversationInfo } from '../../../shared/model'
import { ConversationRow } from './ConversationRow'
import { ConversationTreePane } from './ConversationTreePane'
import { ConversationsDialog } from './ConversationsDialog'
import { RewindConfirmDialog } from './RewindConfirmDialog'
import { switchToConversation } from './conversationActions'

const runtime = vi.hoisted(() => {
  const state = {
    active: false,
    index: 0,
    cells: [] as unknown[],
    deps: [] as (readonly unknown[] | undefined)[],
    effects: [] as (() => void)[]
  }
  const slot = (make: () => unknown): number => {
    const i = state.index++
    if (!(i in state.cells)) state.cells[i] = make()
    return i
  }
  return {
    state,
    useState(initial: unknown): [unknown, (next: unknown) => void] {
      const i = slot(() => (typeof initial === 'function' ? (initial as () => unknown)() : initial))
      const set = (next: unknown) => {
        state.cells[i] = typeof next === 'function' ? (next as (previous: unknown) => unknown)(state.cells[i]) : next
      }
      return [state.cells[i], set]
    },
    useRef(initial: unknown): { current: unknown } {
      return state.cells[slot(() => ({ current: initial }))] as { current: unknown }
    },
    useEffect(effect: () => void, deps?: readonly unknown[]): void {
      const i = state.index++
      const previous = state.deps[i]
      if (!deps || !previous || deps.some((dep, k) => !Object.is(dep, previous[k]))) state.effects.push(effect)
      state.deps[i] = deps
    }
  }
})

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const live = <T extends (...args: never[]) => unknown>(mounted: T, fallback: T) => ((...args: Parameters<T>) => (runtime.state.active ? mounted(...args) : fallback(...args))) as T
  return {
    ...actual,
    useState: live(runtime.useState as typeof actual.useState, actual.useState),
    useRef: live(runtime.useRef as typeof actual.useRef, actual.useRef),
    useEffect: live(runtime.useEffect as typeof actual.useEffect, actual.useEffect),
    useCallback: live(((fn: unknown) => fn) as typeof actual.useCallback, actual.useCallback)
  }
})

const fakes = vi.hoisted(() => ({
  actions: {} as Record<string, unknown>,
  remove: {} as Record<string, unknown>,
  tree: {} as Record<string, unknown>,
  onDone: undefined as ((kind: 'fork' | 'rewind') => void) | undefined,
  setConversations: undefined as ((update: (previous: unknown[]) => unknown[]) => void) | undefined,
  selectedCalls: [] as ({ file: string; isCurrent: boolean } | null)[]
}))

vi.mock('./useConversationActions', () => ({
  useConversationActions: (_sessionId: string, onDone: (kind: 'fork' | 'rewind') => void) => {
    fakes.onDone = onDone
    return fakes.actions
  }
}))
vi.mock('./useConversationDelete', () => ({
  useConversationDelete: (_sessionId: string, _idle: boolean, setConversations: typeof fakes.setConversations) => {
    fakes.setConversations = setConversations
    return fakes.remove
  }
}))
vi.mock('./useSelectedConversationTree', () => ({
  useSelectedConversationTree: (_sessionId: string, selected: { file: string; isCurrent: boolean } | null) => {
    fakes.selectedCalls.push(selected)
    return fakes.tree
  }
}))
vi.mock('./conversationActions', () => ({ switchToConversation: vi.fn() }))
vi.mock('@/features/sessions/sessionDisplay', () => ({ formatRelativeTime: () => 'just now' }))

type AnyElement = ReactElement<Record<string, unknown>>
type DialogProps = Parameters<typeof ConversationsDialog>[0]

const OLDER: ConversationInfo = { file: '/s/older.jsonl', id: 'older', createdAt: '2026-11-01T10:00:00Z', title: 'Older', preview: '', isCurrent: false, sizeBytes: 100 }
const CURRENT: ConversationInfo = { file: '/s/current.jsonl', id: 'current', createdAt: '2026-11-02T10:00:00Z', title: 'Current one', preview: '', isCurrent: true, sizeBytes: 200 }

const list = vi.fn()

function find(node: ReactNode, type: unknown, found: AnyElement[] = []): AnyElement[] {
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return
    if (child.type === type) found.push(child)
    find(child.props.children as ReactNode, type, found)
  })
  return found
}

function mount(over: Partial<DialogProps> = {}) {
  const props: DialogProps = { sessionId: 's1', idle: true, canSwitch: true, switching: false, onSwitchingChange: vi.fn(), ...over }
  const mounted = {
    props,
    tree: null as unknown as ReactElement,
    render(): ReactElement {
      runtime.state.index = 0
      runtime.state.effects = []
      runtime.state.active = true
      try {
        mounted.tree = ConversationsDialog(props) as ReactElement
      } finally {
        runtime.state.active = false
      }
      runtime.state.effects.forEach((effect) => effect())
      return mounted.tree
    },
    dialog: () => find(mounted.tree, Dialog)[0] as AnyElement,
    content: () => find(mounted.tree, DialogContent)[0] as AnyElement,
    rows: () => find(mounted.tree, ConversationRow),
    pane: () => find(mounted.tree, ConversationTreePane)[0] as AnyElement,
    isOpen: () => mounted.dialog().props.open === true,
    async setOpen(next: boolean) {
      await (mounted.dialog().props.onOpenChange as (open: boolean) => unknown)(next)
      mounted.render()
    },
    select(file: string) {
      ;(mounted.rows().find((row) => (row.props.conversation as ConversationInfo).file === file)?.props.onSelect as (file: string) => void)(file)
      mounted.render()
    }
  }
  mounted.render()
  return mounted
}

const selectedFlags = (rows: AnyElement[]) => rows.map((row) => row.props.selected)
const focusComposerAfterClose = vi.fn<(event: unknown) => boolean>()

beforeEach(() => {
  runtime.state.cells = []
  runtime.state.deps = []
  runtime.state.index = 0
  fakes.selectedCalls = []
  fakes.actions = {
    busy: false,
    setActionError: vi.fn(),
    setNotice: vi.fn(),
    clearComposerFocus: vi.fn(),
    focusComposerAfterClose
  }
  fakes.remove = { deleting: new Set<string>(), status: '', failure: '', ask: vi.fn(), clearNotice: vi.fn() }
  fakes.tree = { tree: null, loading: false, error: null, setTree: vi.fn() }
  focusComposerAfterClose.mockReset().mockReturnValue(false)
  list.mockReset().mockResolvedValue({ ok: true, value: [OLDER, CURRENT] })
  vi.mocked(switchToConversation).mockReset().mockResolvedValue(true)
  vi.stubGlobal('window', { refract: { conversations: { list } } })
})

afterEach(() => vi.unstubAllGlobals())

describe('Conversations dialog structure (FR-880, FR-885, SC-232)', () => {
  it('Given the dialog, When it renders, Then it is the one dialog, opened by the Conversation history button and titled Conversations', () => {
    const view = mount()
    expect(find(view.tree, Dialog)).toHaveLength(1)
    expect(find(view.tree, IconButton).map((button) => button.props.label)).toEqual(['Conversation history'])
    expect(find(view.tree, DialogTitle)[0]?.props.children).toBe('Conversations')
    expect(JSON.stringify(view.tree, (_key, value) => (typeof value === 'function' ? undefined : value))).not.toContain('Conversation tree"')
  })

  it('Given a closed dialog, When it renders, Then it lists nothing and reads no tree', () => {
    const view = mount()
    expect(view.isOpen()).toBe(false)
    expect(view.rows()).toHaveLength(0)
    expect(fakes.selectedCalls.at(-1)).toBeNull()
    expect(list).not.toHaveBeenCalled()
  })
})

describe('Conversations dialog selection (FR-881, FR-883, FR-885, Scenario 105)', () => {
  it('Given a history, When the dialog opens, Then the current Conversation is selected and its tree is read', async () => {
    const view = mount()
    await view.setOpen(true)
    expect(list).toHaveBeenCalledExactlyOnceWith('s1')
    expect(view.rows()).toHaveLength(2)
    expect(selectedFlags(view.rows())).toEqual([false, true])
    expect(fakes.selectedCalls.at(-1)?.file).toBe(CURRENT.file)
    expect(view.pane().props.isCurrent).toBe(true)
    expect(view.pane().props.title).toBe('Current one')
  })

  it('Given the list is still loading, When the dialog has just opened, Then no tree is read yet', async () => {
    const view = mount()
    const opening = (view.dialog().props.onOpenChange as (open: boolean) => Promise<void>)(true)
    view.render()
    expect(fakes.selectedCalls.at(-1)).toBeNull()
    await opening
  })

  it('Given the dialog is open, When another Conversation is selected, Then its tree shows read-only and the Session does not switch', async () => {
    const view = mount()
    await view.setOpen(true)
    view.select(OLDER.file)
    expect(selectedFlags(view.rows())).toEqual([true, false])
    expect(fakes.selectedCalls.at(-1)?.file).toBe(OLDER.file)
    expect(view.pane().props.isCurrent).toBe(false)
    expect(switchToConversation).not.toHaveBeenCalled()
    expect(view.isOpen()).toBe(true)
  })

  it('Given another Conversation was selected, When the dialog is reopened, Then the current one is selected again', async () => {
    const view = mount()
    await view.setOpen(true)
    view.select(OLDER.file)
    await view.setOpen(false)
    await view.setOpen(true)
    expect(selectedFlags(view.rows())).toEqual([false, true])
  })

  it('Given the selected Conversation is deleted, When the list updates, Then the current one is selected again', async () => {
    const view = mount()
    await view.setOpen(true)
    view.select(OLDER.file)
    fakes.setConversations?.((previous) => (previous as ConversationInfo[]).filter((c) => c.file !== OLDER.file))
    view.render()
    expect(selectedFlags(view.rows())).toEqual([true])
    expect(fakes.selectedCalls.at(-1)?.file).toBe(CURRENT.file)
  })

  it('Given the dialog opens, When it starts reading, Then earlier notices and failures are cleared', async () => {
    const view = mount()
    await view.setOpen(true)
    expect(fakes.remove.clearNotice).toHaveBeenCalledOnce()
    expect(fakes.actions.setActionError).toHaveBeenCalledWith(null)
    expect(fakes.actions.setNotice).toHaveBeenCalledWith(null)
    expect(fakes.actions.clearComposerFocus).toHaveBeenCalledOnce()
  })

  it('Given a history, When the list read fails, Then the failure is shown as an error, not as an empty history, and no tree is read', async () => {
    list.mockResolvedValue({ ok: false, error: { code: 'internal', message: 'No history.' } })
    const view = mount()
    await view.setOpen(true)
    expect(view.rows()).toHaveLength(0)
    expect(fakes.selectedCalls.at(-1)).toBeNull()
    expect(find(view.tree, DialogError).map((error) => error.props.message)).toContain('No history.')
    const texts = find(view.tree, InlineStatus).map((status) => status.props.children)
    expect(texts).not.toContain('No earlier Conversations.')
  })

  it('Given a read that failed, When the dialog is reopened and the read succeeds, Then the failure is gone', async () => {
    list.mockResolvedValueOnce({ ok: false, error: { code: 'internal', message: 'No history.' } })
    const view = mount()
    await view.setOpen(true)
    await view.setOpen(false)
    await view.setOpen(true)
    expect(find(view.tree, DialogError).map((error) => error.props.message)).not.toContain('No history.')
    expect(view.rows()).toHaveLength(2)
  })

  it('Given a history with nothing to list, When the dialog opens, Then it says so and shows no error', async () => {
    list.mockResolvedValue({ ok: true, value: [] })
    const view = mount()
    await view.setOpen(true)
    expect(find(view.tree, InlineStatus).map((status) => status.props.children)).toContain('No earlier Conversations.')
    expect(find(view.tree, DialogError).map((error) => error.props.message)).not.toContain('No history.')
  })
})

describe('Conversations dialog rows (FR-885)', () => {
  it('Given a row, When its open action runs, Then the Session switches to that Conversation and the dialog closes', async () => {
    const view = mount()
    await view.setOpen(true)
    await (view.rows()[0]?.props.onOpen as (file: string) => Promise<void>)(OLDER.file)
    view.render()
    expect(switchToConversation).toHaveBeenCalledExactlyOnceWith('s1', OLDER.file)
    expect(vi.mocked(view.props.onSwitchingChange).mock.calls).toEqual([[true], [false]])
    expect(view.isOpen()).toBe(false)
  })

  it('Given a switch that fails, When open runs, Then the dialog stays open', async () => {
    vi.mocked(switchToConversation).mockResolvedValue(false)
    const view = mount()
    await view.setOpen(true)
    await (view.rows()[0]?.props.onOpen as (file: string) => Promise<void>)(OLDER.file)
    view.render()
    expect(view.isOpen()).toBe(true)
    expect(vi.mocked(view.props.onSwitchingChange).mock.calls).toEqual([[true], [false]])
  })

  it.each([
    ['the Session cannot switch', { canSwitch: false }, [true, true]],
    ['a switch is running', { switching: true }, [true, true]],
    ['it can switch', {}, [false, false]]
  ] as const)('Given %s, When rows render, Then opening is blocked as expected for every row, current included (the row hides Open itself)', async (_name, over, expected) => {
    const view = mount(over)
    await view.setOpen(true)
    expect(view.rows().map((row) => row.props.openDisabled)).toEqual(expected)
  })

  it('Given a delete in flight, When rows render, Then only that row reads as deleting', async () => {
    fakes.remove.deleting = new Set([OLDER.file])
    const view = mount()
    await view.setOpen(true)
    expect(view.rows().map((row) => row.props.deleting)).toEqual([true, false])
  })
})

describe('Conversations dialog keyboard (FR-881, FR-885)', () => {
  const THIRD: ConversationInfo = { file: '/s/third.jsonl', id: 'third', createdAt: '2026-10-30T10:00:00Z', title: 'Third', preview: '', isCurrent: false, sizeBytes: 300 }
  const focused = vi.fn<(file: string) => void>()

  // Stands in for the list element: the dialog finds a row by its file and focuses its select control.
  function attachList(view: ReturnType<typeof mount>, files: string[]) {
    const ul = find(view.tree, 'ul' as never)[0] as AnyElement
    const listRef = ul.props.ref as { current: unknown }
    listRef.current = {
      children: files.map((file) => ({
        dataset: { conversationFile: file },
        querySelector: (selector: string) => {
          expect(selector).toBe('[data-choice-item]')
          return { focus: () => focused(file) }
        }
      }))
    }
  }

  async function openThree() {
    list.mockResolvedValue({ ok: true, value: [OLDER, THIRD, CURRENT] })
    const view = mount()
    await view.setOpen(true)
    attachList(view, [OLDER.file, THIRD.file, CURRENT.file])
    return view
  }

  const step = (view: ReturnType<typeof mount>, file: string, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End') => {
    ;(view.rows()[0]?.props.onStep as (file: string, key: string) => void)(file, key)
    view.render()
  }

  beforeEach(() => focused.mockReset())

  it.each([
    ['ArrowDown', OLDER.file, THIRD.file],
    ['ArrowUp', CURRENT.file, THIRD.file],
    ['End', OLDER.file, CURRENT.file],
    ['Home', CURRENT.file, OLDER.file]
  ] as const)('Given a row, When %s steps from %s, Then %s is selected, its tree is read and focus follows', async (key, from, to) => {
    const view = await openThree()
    step(view, from, key)
    expect(fakes.selectedCalls.at(-1)?.file).toBe(to)
    expect(view.rows().filter((row) => row.props.selected).map((row) => (row.props.conversation as ConversationInfo).file)).toEqual([to])
    expect(view.pane().props.isCurrent).toBe(to === CURRENT.file)
    expect(focused).toHaveBeenCalledExactlyOnceWith(to)
  })

  it('Given the first and last rows, When the selection is stepped past them, Then it stays on the edge row', async () => {
    const view = await openThree()
    step(view, OLDER.file, 'ArrowUp')
    expect(fakes.selectedCalls.at(-1)?.file).toBe(OLDER.file)
    step(view, CURRENT.file, 'ArrowDown')
    expect(fakes.selectedCalls.at(-1)?.file).toBe(CURRENT.file)
  })

  it('Given the dialog, When the selection is stepped by keyboard, Then the Session does not switch and the dialog stays open', async () => {
    const view = await openThree()
    step(view, OLDER.file, 'ArrowDown')
    step(view, THIRD.file, 'End')
    expect(switchToConversation).not.toHaveBeenCalled()
    expect(view.props.onSwitchingChange).not.toHaveBeenCalled()
    expect(view.isOpen()).toBe(true)
  })

  it('Given a keyboard selection, When Open runs from that row, Then it is the only call that switches', async () => {
    const view = await openThree()
    step(view, OLDER.file, 'ArrowDown')
    await (view.rows()[0]?.props.onOpen as (file: string) => Promise<void>)(THIRD.file)
    expect(switchToConversation).toHaveBeenCalledExactlyOnceWith('s1', THIRD.file)
  })
})

describe('Conversations dialog list status (R4, R10)', () => {
  it('Given the list is loading, When the dialog has just opened, Then a loading InlineStatus says so and no row shows', async () => {
    const view = mount()
    const opening = (view.dialog().props.onOpenChange as (open: boolean) => Promise<void>)(true)
    view.render()
    const loading = find(view.tree, InlineStatus).find((status) => status.props.tone === 'loading')
    expect(loading?.props.children).toBe('Loading…')
    expect(view.rows()).toHaveLength(0)
    await opening
  })
})

describe('Conversations dialog closing and focus (FR-884)', () => {
  class FakeElement {
    constructor(private readonly insideLabelForm: boolean) {}
    closest(selector: string): unknown {
      return this.insideLabelForm && selector === '[data-slot="conversation-tree-label-form"]' ? {} : null
    }
  }

  function escape(view: ReturnType<typeof mount>, target: unknown): boolean {
    let prevented = false
    ;(view.content().props.onEscapeKeyDown as (event: unknown) => void)({ target, preventDefault: () => (prevented = true) })
    return prevented
  }

  it('Given Escape inside a label field, When it reaches the dialog, Then the dialog is told to stay open', async () => {
    vi.stubGlobal('Element', FakeElement)
    const view = mount()
    await view.setOpen(true)
    expect(escape(view, new FakeElement(true))).toBe(true)
  })

  it('Given Escape anywhere else, When it reaches the dialog, Then the dialog closes as usual', async () => {
    vi.stubGlobal('Element', FakeElement)
    const view = mount()
    await view.setOpen(true)
    expect(escape(view, new FakeElement(false))).toBe(false)
    expect(escape(view, null)).toBe(false)
  })

  it('Given a Rewind or Fork running, When a close is requested, Then the dialog stays open', async () => {
    const view = mount()
    await view.setOpen(true)
    fakes.actions.busy = true
    view.render()
    await view.setOpen(false)
    expect(view.isOpen()).toBe(true)
  })

  it('Given nothing is running, When a close is requested, Then the dialog closes', async () => {
    const view = mount()
    await view.setOpen(true)
    await view.setOpen(false)
    expect(view.isOpen()).toBe(false)
  })

  it('Given a Rewind or Fork that took effect, When it reports done, Then the dialog closes', async () => {
    const view = mount()
    await view.setOpen(true)
    fakes.onDone?.('rewind')
    view.render()
    expect(view.isOpen()).toBe(false)
  })

  it('Given the dialog closes, When Radix restores focus, Then the composer gets first refusal', async () => {
    const view = mount()
    await view.setOpen(true)
    const event = { preventDefault: vi.fn() }
    ;(view.content().props.onCloseAutoFocus as (event: unknown) => void)(event)
    expect(focusComposerAfterClose).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('Given a Rewind confirmation closes, When focus is restored, Then the invoking message\u2019s Rewind button takes it', async () => {
    const focus = vi.fn()
    const querySelector = vi.fn().mockReturnValue({ focus })
    vi.stubGlobal('document', { querySelector })
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    const view = mount()
    await view.setOpen(true)
    const invoker = view.pane().props.rewindInvokerId as MutableRefObject<string | null>
    invoker.current = 'e2'
    const confirm = find(view.tree, RewindConfirmDialog)[0] as AnyElement
    expect((confirm.props.onCloseAutoFocus as (event: unknown) => boolean)({ preventDefault: vi.fn() })).toBe(true)
    expect(querySelector).toHaveBeenCalledWith('[data-entry-id="e2"] [data-action="rewind"]')
    expect(focus).toHaveBeenCalledOnce()
    expect(confirm.props.actions).toBe(fakes.actions)
  })

  it('Given the composer takes focus after the Rewind confirmation closes, When focus is restored, Then the invoking button is not consulted', async () => {
    // No `document` is stubbed: reaching for the invoking button would throw.
    focusComposerAfterClose.mockReturnValue(true)
    const view = mount()
    await view.setOpen(true)
    const invoker = view.pane().props.rewindInvokerId as MutableRefObject<string | null>
    invoker.current = 'e2'
    const confirm = find(view.tree, RewindConfirmDialog)[0] as AnyElement
    const event = { preventDefault: vi.fn() }
    expect((confirm.props.onCloseAutoFocus as (event: unknown) => boolean)(event)).toBe(true)
    expect(focusComposerAfterClose).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('Given the invoking message is gone, When focus is restored, Then Radix is told nothing moved', async () => {
    vi.stubGlobal('document', { querySelector: vi.fn().mockReturnValue(null) })
    vi.stubGlobal('CSS', { escape: (value: string) => value })
    const view = mount()
    await view.setOpen(true)
    const confirm = find(view.tree, RewindConfirmDialog)[0] as AnyElement
    expect((confirm.props.onCloseAutoFocus as (event: unknown) => boolean)({ preventDefault: vi.fn() })).toBe(false)
  })
})
