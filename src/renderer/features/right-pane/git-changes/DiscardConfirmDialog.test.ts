// #1135 FR-323: the wording of the one discard confirmation. Renders to a string (no jsdom); Radix portals render nothing on the
// server, so `ConfirmAlertDialog` is a stand-in that prints the props it was given.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/components/ConfirmAlertDialog', () => ({
  ConfirmAlertDialog: (props: {
    open: boolean
    busy: boolean
    tone: string
    title: string
    description: string
    confirmLabel: string
    busyLabel: string
    error: string | null
  }) =>
    createElement(
      'dialog',
      { 'data-open': String(props.open), 'data-busy': String(props.busy), 'data-tone': props.tone },
      createElement('h2', null, props.title),
      createElement('p', null, props.description),
      createElement('output', null, props.error),
      createElement('button', null, props.busy ? props.busyLabel : props.confirmLabel)
    )
}))

import type { DiscardRequest } from './discard-request'
import { DiscardConfirmDialog, discardCopy } from './DiscardConfirmDialog'

const render = (pending: DiscardRequest | null, over: { busy?: boolean; error?: string | null } = {}): string =>
  renderToStaticMarkup(
    createElement(DiscardConfirmDialog, { pending, busy: false, error: null, onCancel: () => undefined, onConfirm: () => undefined, onCloseAutoFocus: () => undefined, ...over })
  )

describe('discardCopy', () => {
  it('Given one edited file, When confirming, Then it names the file and says edits are dropped', () => {
    expect(discardCopy({ group: 'changes', paths: ['src/a.ts'] })).toEqual({
      title: 'Discard changes to src/a.ts?',
      description: 'This drops your edits and restores it to the last committed version. This cannot be undone.',
      confirmLabel: 'Discard',
      busyLabel: 'Discarding…'
    })
  })

  it('Given several edited files, When confirming, Then the title counts them in the plural', () => {
    const copy = discardCopy({ group: 'changes', paths: ['a', 'b'] })
    expect(copy.title).toBe('Discard 2 files?')
    expect(copy.description).toContain('restores them')
  })

  it('Given one staged file, When confirming, Then it says the file is unstaged and reset', () => {
    const copy = discardCopy({ group: 'staged', paths: ['a.ts'] })
    expect(copy.title).toBe('Discard staged changes to a.ts?')
    expect(copy.description).toContain('unstages it and resets it to the last commit')
  })

  it('Given one untracked file, When confirming, Then it says Delete and names the file', () => {
    expect(discardCopy({ group: 'untracked', paths: ['new.ts'] })).toEqual({
      title: 'Delete untracked file new.ts?',
      description: 'This deletes it from disk. This cannot be undone.',
      confirmLabel: 'Delete',
      busyLabel: 'Deleting…'
    })
  })

  it('Given only untracked files, When confirming, Then it says Delete N untracked files', () => {
    const copy = discardCopy({ group: 'untracked', paths: ['a', 'b', 'c'] })
    expect(copy.title).toBe('Delete 3 untracked files?')
    expect(copy.confirmLabel).toBe('Delete')
  })

  it('Given edited and untracked files together, When confirming, Then the counts are stated separately and the button says Discard', () => {
    const copy = discardCopy({ group: 'changes', paths: ['a', 'b'], rest: [{ group: 'untracked', paths: ['c'] }] })
    expect(copy.title).toBe('Discard 3 files?')
    expect(copy.description).toBe('This drops your edits to 2 files and deletes 1 untracked file from disk. This cannot be undone.')
    expect(copy.confirmLabel).toBe('Discard')
  })

  it('Given staged and untracked files together, When confirming, Then the staged files count as edited', () => {
    const copy = discardCopy({ group: 'staged', paths: ['a'], rest: [{ group: 'untracked', paths: ['b', 'c'] }] })
    expect(copy.description).toBe('This drops your edits to 1 file and deletes 2 untracked files from disk. This cannot be undone.')
  })

  it('Given an empty leading part, When confirming, Then the copy is for the populated part alone', () => {
    expect(discardCopy({ group: 'changes', paths: [], rest: [{ group: 'untracked', paths: ['new.ts'] }] }).title).toBe('Delete untracked file new.ts?')
  })
})

describe('DiscardConfirmDialog', () => {
  it('Given no pending request, When rendered, Then the dialog is closed', () => {
    expect(render(null)).toContain('data-open="false"')
  })

  it('Given a pending request, When rendered, Then the dialog is open, destructive and carries the copy', () => {
    const html = render({ group: 'changes', paths: ['a.ts'] })
    expect(html).toContain('data-open="true"')
    expect(html).toContain('data-tone="destructive"')
    expect(html).toContain('Discard changes to a.ts?')
    expect(html).toContain('<button>Discard</button>')
  })

  it('Given a failure message, When rendered, Then it reaches the dialog error line', () => {
    expect(render({ group: 'changes', paths: ['a.ts'] }, { error: "Couldn't discard: index is locked" })).toContain(
      "<output>Couldn&#x27;t discard: index is locked</output>"
    )
  })

  it('Given a Discard in flight, When rendered, Then the button reads the busy label', () => {
    expect(render({ group: 'untracked', paths: ['a.ts'] }, { busy: true })).toContain('<button>Deleting…</button>')
  })
})
