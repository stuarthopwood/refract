// #1839 FR-321: the selection bar offers Stage/Unstage, Discard and Clear for Changes, Staged and Untracked, never for Conflicts, and clears
// the selection only after a successful Stage or Unstage. `useState`/`useRef` are the fixtures' render-less stand-ins (no jsdom), so the
// component renders to a string and its handlers are reached through the element tree it returns.
import { Children, createElement, isValidElement, type ComponentProps, type ReactNode } from 'react'
import type * as ReactModule from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>()
  // Dynamic: `vi.mock` is hoisted above every static import, so the fixture can only be reached from inside the factory.
  const { stateHarness } = await import('./git-changes-test-fixtures')
  return { ...actual, useState: (initial: unknown) => stateHarness.useState(initial), useRef: (initial: unknown) => stateHarness.useRef(initial) }
})

const mocks = vi.hoisted(() => ({ runPathAction: vi.fn(), focusNearestGroupTrigger: vi.fn() }))
vi.mock('./git-path-actions', () => ({ runPathAction: mocks.runPathAction }))
vi.mock('./focus', () => ({ focusNearestGroupTrigger: mocks.focusNearestGroupTrigger }))

import { TooltipProvider } from '@/components/ui/tooltip'
import { stateHarness } from './git-changes-test-fixtures'
import { GitSelectionBar } from './GitSelectionBar'

type Props = ComponentProps<typeof GitSelectionBar>

const PATHS = ['a.ts', 'b.ts', 'c.ts']
const baseProps = (over: Partial<Props> = {}): Props => ({ sessionId: 's1', group: 'changes', paths: PATHS, onClear: vi.fn(), onDiscard: vi.fn(), ...over })
const markup = (props: Props): string => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(GitSelectionBar, props)))

/** The element carrying `aria-label`, found in the unrendered tree the component returned. */
function byLabel(node: ReactNode, label: string): { onClick(): void } {
  const found = find(node, label)
  if (!found) throw new Error(`no element labelled ${label}`)
  return found
}
function find(node: ReactNode, label: string): { onClick(): void } | null {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ 'aria-label'?: string; onClick?(): void; children?: ReactNode }>(child)) continue
    if (child.props['aria-label'] === label && child.props.onClick) return { onClick: child.props.onClick }
    const nested = find(child.props.children, label)
    if (nested) return nested
  }
  return null
}
const tree = (props: Props): ReactNode => {
  stateHarness.beginRender()
  return GitSelectionBar(props)
}

describe('GitSelectionBar markup', () => {
  beforeEach(() => stateHarness.reset())

  it('Given the Conflicts group, When rendered, Then no bar is shown', () => {
    expect(markup(baseProps({ group: 'conflicts' }))).toBe('')
  })

  it.each(['changes', 'untracked'] as const)('Given a %s selection, When rendered, Then it offers Stage, Discard and Clear with the count in each name', (group) => {
    const html = markup(baseProps({ group }))
    expect(html).toContain('3 selected')
    expect(html).toContain('aria-label="Stage 3 files"')
    expect(html).toContain('aria-label="Discard 3 files"')
    expect(html).toContain('aria-label="Clear selection"')
    expect(html).not.toContain('Unstage')
  })

  it('Given a Staged selection, When rendered, Then Stage becomes Unstage', () => {
    const html = markup(baseProps({ group: 'staged' }))
    expect(html).toContain('aria-label="Unstage 3 files"')
    expect(html).not.toContain('aria-label="Stage 3 files"')
  })

  it('Given one selected file, When rendered, Then the names are singular', () => {
    const html = markup(baseProps({ paths: ['a.ts'] }))
    expect(html).toContain('aria-label="Stage 1 file"')
    expect(html).toContain('aria-label="Discard 1 file"')
  })

  it('Given a selection, When rendered, Then the bar is a labelled toolbar and not a live region', () => {
    const html = markup(baseProps())
    expect(html).toContain('role="toolbar"')
    expect(html).not.toContain('role="status"')
  })
})

describe('GitSelectionBar actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    stateHarness.reset()
    mocks.runPathAction.mockResolvedValue(true)
  })

  it('Given a successful Stage, When chosen, Then the paths are staged and the selection clears', async () => {
    const props = baseProps()
    byLabel(tree(props), 'Stage 3 files').onClick()
    await vi.waitFor(() => expect(props.onClear).toHaveBeenCalledExactlyOnceWith(PATHS))
    expect(mocks.runPathAction).toHaveBeenCalledExactlyOnceWith('s1', 'stage', PATHS, 'changes')
  })

  it('Given a failed Stage, When chosen, Then the selection is kept', async () => {
    mocks.runPathAction.mockResolvedValueOnce(false)
    const props = baseProps()
    byLabel(tree(props), 'Stage 3 files').onClick()
    await vi.waitFor(() => expect(mocks.runPathAction).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(props.onClear).not.toHaveBeenCalled()
  })

  it('Given a Staged selection, When Unstage is chosen, Then the paths are unstaged', async () => {
    const props = baseProps({ group: 'staged' })
    byLabel(tree(props), 'Unstage 3 files').onClick()
    await vi.waitFor(() => expect(props.onClear).toHaveBeenCalledTimes(1))
    expect(mocks.runPathAction).toHaveBeenCalledExactlyOnceWith('s1', 'unstage', PATHS, 'staged')
  })

  it('Given a Stage in flight, When chosen again, Then it is not repeated', async () => {
    // `Promise.withResolvers` is not in this project's TypeScript lib, so the resolver is captured by hand.
    let finish: (value: boolean) => void = () => undefined
    mocks.runPathAction.mockReturnValueOnce(new Promise<boolean>((resolve) => (finish = resolve)))
    const props = baseProps()
    byLabel(tree(props), 'Stage 3 files').onClick()
    byLabel(tree(props), 'Stage 3 files').onClick()
    finish(true)
    await vi.waitFor(() => expect(props.onClear).toHaveBeenCalledTimes(1))
    expect(mocks.runPathAction).toHaveBeenCalledTimes(1)
  })

  it('Given a selection, When Discard is chosen, Then it asks for confirmation for exactly those paths and discards nothing itself', () => {
    const props = baseProps({ group: 'untracked' })
    byLabel(tree(props), 'Discard 3 files').onClick()
    expect(props.onDiscard).toHaveBeenCalledExactlyOnceWith({ group: 'untracked', paths: PATHS }, expect.any(Function))
    expect(mocks.runPathAction).not.toHaveBeenCalled()
  })

  it('Given the Discard button is gone when the dialog closes, When focus returns, Then it falls to the nearest group trigger', () => {
    const props = baseProps()
    byLabel(tree(props), 'Discard 3 files').onClick()
    const returnFocus = vi.mocked(props.onDiscard).mock.calls[0]?.[1]
    returnFocus?.()
    expect(mocks.focusNearestGroupTrigger).toHaveBeenCalledExactlyOnceWith('s1', 'changes')
  })
})
