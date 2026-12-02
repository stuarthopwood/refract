// #1135 FR-323: every discard waits for one Confirm, runs its parts in order, and says what failed. The repo has no jsdom,
// so `useState`/`useRef` are the render-less stand-ins from the fixtures and the dialog element's props are the observable output.
import type { ComponentProps } from 'react'
import type * as ReactModule from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>()
  // Dynamic: `vi.mock` is hoisted above every static import, so the fixture can only be reached from inside the factory.
  const { stateHarness } = await import('./git-changes-test-fixtures')
  return { ...actual, useState: (initial: unknown) => stateHarness.useState(initial), useRef: (initial: unknown) => stateHarness.useRef(initial) }
})

const mocks = vi.hoisted(() => ({ discard: vi.fn(), announce: vi.fn() }))
vi.mock('@/state', () => ({ useGitChangesStore: { getState: () => ({ discard: mocks.discard }) } }))
vi.mock('@/features/chat/chatAreaAnnouncer', () => ({ useChatAreaAnnouncer: { getState: () => ({ announce: mocks.announce }) } }))

import type { DiscardConfirmDialog } from './DiscardConfirmDialog'
import type { DiscardRequest } from './discard-request'
import { stateHarness } from './git-changes-test-fixtures'
import { useDiscardConfirm } from './useDiscardConfirm'

type DialogProps = ComponentProps<typeof DiscardConfirmDialog>

const OK = { ok: true, value: undefined }
const fail = (message: string) => ({ ok: false, error: { code: 'git', message } })

/** Drains the microtasks a mocked discard chain needs to settle; no timers, so nothing waits on the clock. */
async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
}

/** One render: the hook's dialog props plus its `requestDiscard`. Call again after any state change to see the next render. */
function render() {
  stateHarness.beginRender()
  const { requestDiscard, dialog } = useDiscardConfirm('s1')
  return { requestDiscard, props: dialog.props as DialogProps }
}

/** Opens the dialog for `request`, then returns the render that shows it. */
function open(request: DiscardRequest, returnFocus: () => void = () => undefined) {
  render().requestDiscard(request, returnFocus)
  return render()
}

/** Clicks Confirm in the current render and lets the discards settle. */
async function confirm(): Promise<DialogProps> {
  render().props.onConfirm()
  await flush()
  return render().props
}

const EDITED: DiscardRequest = { group: 'changes', paths: ['a.ts'] }

describe('useDiscardConfirm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    stateHarness.reset()
    mocks.discard.mockResolvedValue(OK)
  })

  it('Given a discard request, When no one has confirmed, Then nothing is discarded and the dialog is open on it', () => {
    const { props } = open(EDITED)
    expect(mocks.discard).not.toHaveBeenCalled()
    expect(props.pending).toEqual(EDITED)
  })

  it('Given an open dialog, When it is cancelled, Then nothing is discarded and the dialog closes', async () => {
    open(EDITED).props.onCancel()
    await flush()
    expect(mocks.discard).not.toHaveBeenCalled()
    expect(render().props.pending).toBeNull()
  })

  it('Given an open dialog, When Confirm is chosen, Then the Session discards exactly those paths and the dialog closes', async () => {
    open(EDITED)
    const props = await confirm()
    expect(mocks.discard).toHaveBeenCalledExactlyOnceWith('s1', 'changes', ['a.ts'])
    expect(props.pending).toBeNull()
    expect(props.error).toBeNull()
  })

  it('Given a request with further groups, When Confirm is chosen, Then every group is discarded in order under the one confirmation', async () => {
    open({
      group: 'changes',
      paths: ['a.ts'],
      rest: [
        { group: 'staged', paths: ['b.ts'] },
        { group: 'untracked', paths: ['c.ts', 'd.ts'] }
      ]
    })
    await confirm()
    expect(mocks.discard.mock.calls).toEqual([
      ['s1', 'changes', ['a.ts']],
      ['s1', 'staged', ['b.ts']],
      ['s1', 'untracked', ['c.ts', 'd.ts']]
    ])
  })

  it('Given a request with no paths at all, When it is requested, Then no dialog opens', () => {
    const { props } = open({ group: 'changes', paths: [], rest: [{ group: 'staged', paths: [] }] })
    expect(props.pending).toBeNull()
    expect(mocks.discard).not.toHaveBeenCalled()
  })

  it('Given an empty leading part and a populated one, When Confirm is chosen, Then only the populated part is sent', async () => {
    open({ group: 'changes', paths: [], rest: [{ group: 'staged', paths: ['b.ts'] }] })
    await confirm()
    expect(mocks.discard.mock.calls).toEqual([['s1', 'staged', ['b.ts']]])
  })

  it('Given a Confirm already in flight, When Confirm is chosen again, Then the discard is not repeated', async () => {
    // `Promise.withResolvers` is not in this project's TypeScript lib, so the resolver is captured by hand.
    let finish: (value: typeof OK) => void = () => undefined
    mocks.discard.mockReturnValueOnce(new Promise<typeof OK>((resolve) => (finish = resolve)))
    open(EDITED)
    render().props.onConfirm()
    expect(render().props.busy).toBe(true)
    render().props.onConfirm()
    finish(OK)
    await flush()
    expect(mocks.discard).toHaveBeenCalledTimes(1)
    expect(render().props.busy).toBe(false)
  })

  it('Given the second part fails, When Confirm is chosen, Then the dialog stays open on the unrun parts with the message', async () => {
    mocks.discard.mockResolvedValueOnce(OK).mockResolvedValueOnce(fail('index is locked'))
    open({
      group: 'changes',
      paths: ['a.ts'],
      rest: [
        { group: 'staged', paths: ['b.ts'] },
        { group: 'untracked', paths: ['c.ts'] }
      ]
    })
    const props = await confirm()
    expect(props.pending).toEqual({ group: 'staged', paths: ['b.ts'], rest: [{ group: 'untracked', paths: ['c.ts'] }] })
    expect(props.error).toBe("Discarded 1 file, but couldn't discard the 1 staged file: index is locked")
    expect(props.busy).toBe(false)
    expect(mocks.announce).toHaveBeenLastCalledWith(props.error)
  })

  it('Given a failed part, When Confirm is chosen again, Then only the parts that had not run are retried', async () => {
    mocks.discard.mockResolvedValueOnce(OK).mockResolvedValueOnce(fail('locked')).mockResolvedValue(OK)
    open({ group: 'changes', paths: ['a.ts'], rest: [{ group: 'staged', paths: ['b.ts'] }] })
    await confirm()
    const props = await confirm()
    expect(mocks.discard.mock.calls).toEqual([
      ['s1', 'changes', ['a.ts']],
      ['s1', 'staged', ['b.ts']],
      ['s1', 'staged', ['b.ts']]
    ])
    expect(props.pending).toBeNull()
    expect(props.error).toBeNull()
  })

  it('Given a single-part failure, When Confirm is chosen, Then the message is the plain reason and the dialog stays open', async () => {
    mocks.discard.mockResolvedValueOnce(fail('permission denied'))
    open(EDITED)
    const props = await confirm()
    expect(props.error).toBe("Couldn't discard: permission denied")
    expect(props.pending).toEqual({ group: 'changes', paths: ['a.ts'], rest: [] })
  })

  it('Given a failure shown, When the dialog is cancelled, Then the error clears with it', async () => {
    mocks.discard.mockResolvedValueOnce(fail('permission denied'))
    open(EDITED)
    ;(await confirm()).onCancel()
    const props = render().props
    expect(props.pending).toBeNull()
    expect(props.error).toBeNull()
  })

  it('Given one file, When discarded, Then it announces the start and the result in the singular', async () => {
    open(EDITED)
    await confirm()
    expect(mocks.announce.mock.calls).toEqual([['Discarding 1 file…'], ['Discarded 1 file']])
  })

  it('Given several files across parts, When discarded, Then it announces the total in the plural', async () => {
    open({ group: 'changes', paths: ['a.ts', 'b.ts'], rest: [{ group: 'untracked', paths: ['c.ts'] }] })
    await confirm()
    expect(mocks.announce.mock.calls).toEqual([['Discarding 3 files…'], ['Discarded 3 files']])
  })

  it('Given a failure, When discarded, Then it never announces success', async () => {
    mocks.discard.mockResolvedValueOnce(fail('permission denied'))
    open(EDITED)
    await confirm()
    expect(mocks.announce.mock.calls.map((call) => call[0])).not.toContain('Discarded 1 file')
  })

  it('Given the dialog closes, When Radix hands focus back, Then the opener-supplied returnFocus runs', () => {
    const returnFocus = vi.fn()
    open(EDITED, returnFocus).props.onCloseAutoFocus()
    expect(returnFocus).toHaveBeenCalledTimes(1)
  })
})
