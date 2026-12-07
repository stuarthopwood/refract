// Radix portals render nothing on the server, so the alert-dialog parts are swapped for plain
// elements and the radio group is read from the static markup.
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { MergeMethod } from '../../../shared/github'
import { MergeDialog } from './MergeDialog'

vi.mock('@/components/ui/alert-dialog', () => {
  const passthrough = (tag: string) => ({ children }: { children?: ReactNode }) => createElement(tag, null, children)
  return {
    AlertDialog: passthrough('div'),
    AlertDialogContent: passthrough('div'),
    AlertDialogHeader: passthrough('div'),
    AlertDialogFooter: passthrough('div'),
    AlertDialogTitle: passthrough('h2'),
    AlertDialogDescription: passthrough('p'),
    AlertDialogCancel: passthrough('button'),
    AlertDialogAction: passthrough('button')
  }
})
vi.mock('@/state', () => ({
  useSettingsStore: Object.assign((select: (s: { settings: object }) => unknown) => select({ settings: {} }), {
    getState: () => ({ settings: {} })
  })
}))
vi.mock('@/state/gh-stack-store', () => ({
  useGhStackStore: Object.assign((select: (s: { state: null }) => unknown) => select({ state: null }), {
    getState: () => ({ state: null })
  })
}))

function checkedMethods(allowed: MergeMethod[], viewerDefault: MergeMethod | null, initialMethod?: MergeMethod): string[] {
  const html = renderToStaticMarkup(
    createElement(MergeDialog, {
      repositoryId: 'r',
      number: 1,
      title: 'T',
      headSha: 'abc',
      headBranch: 'feat',
      stack: null,
      allowedMergeMethods: allowed,
      viewerDefaultMergeMethod: viewerDefault,
      initialMethod,
      open: true,
      onOpenChange: () => undefined,
      onMerged: () => undefined,
      restoreFocusTo: { current: null },
      restoreFocusFallbackTo: { current: null }
    })
  )
  return [...html.matchAll(/<button[^>]*aria-checked="true"[^>]*aria-labelledby="merge-method-(\w+)-label"/g)].map(
    (match) => match[1] ?? ''
  )
}

describe('MergeDialog default merge method', () => {
  it('opens with squash checked when the default is SQUASH and squash is allowed', () => {
    expect(checkedMethods(['merge', 'squash', 'rebase'], 'squash')).toEqual(['squash'])
  })

  it('opens with the first allowed method when the default is not allowed', () => {
    expect(checkedMethods(['rebase', 'merge'], 'squash')).toEqual(['rebase'])
  })

  it('should open with the method chosen in the card menu when it is allowed', () => {
    expect(checkedMethods(['merge', 'squash', 'rebase'], 'squash', 'rebase')).toEqual(['rebase'])
  })

  it('should fall back to the default when the chosen method is not allowed', () => {
    expect(checkedMethods(['merge', 'squash'], 'squash', 'rebase')).toEqual(['squash'])
  })
})
